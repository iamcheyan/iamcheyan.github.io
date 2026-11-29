import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { ApiError, DOCUMENTS, encoder, isRecord, readEnvelope, validateDocument } from './content.mjs';

const ROUTE = '/api/admin/content/document';
const CONTENTS_API = 'https://api.github.com/repos/iamcheyan/iamcheyan.github.io/contents/';
const isOid = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const RESPONSE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const conflict = () => new ApiError(409, 'conflict', 'The content or branch changed. Review the latest version before saving again.');
const upstream = () => new ApiError(502, 'github_error', 'GitHub could not complete the request. Check the latest version before retrying a save.');
const configuration = () => new ApiError(503, 'not_configured', 'The CMS is not configured.');

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...RESPONSE_HEADERS, ...extra } });
}

function requireOrigin(request, url, origin) {
  const site = request.headers.get('Sec-Fetch-Site');
  if (url.origin !== origin || request.headers.get('Origin') !== origin || (site !== null && site !== 'same-origin')) {
    throw new ApiError(403, 'origin', 'Use the configured staff origin.');
  }
}

async function writeDocument(fetcher, token, id, sha, bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  let response;
  try {
    response = await fetcher(`${CONTENTS_API}${DOCUMENTS[id]}`, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
        'User-Agent': 'personal-site-cms', 'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ message: `content: update ${id} personal site`, branch: 'main', sha, content: btoa(binary) }),
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
  } catch { throw upstream(); }
  if (response.status === 409) throw conflict();
  if (response.status !== 200) throw upstream();
  const result = await response.json().catch(() => null);
  const blob = result?.content?.sha;
  const commit = result?.commit?.sha;
  if (!isOid(blob) || !isOid(commit)) throw upstream();
  return { id, revision: `${id}:${blob}`, commit };
}

export function createHandler(fetcher = (...args) => fetch(...args)) {
  let keys, keyIssuer;
  async function authorize(request, env) {
    const { ACCESS_ISSUER: issuer, ACCESS_AUD: audience, PERSONAL_EDITOR_EMAIL: editor } = env;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editor)) throw configuration();
    if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience || /\s/.test(audience) || audience.startsWith('REPLACE_')) throw configuration();
    const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
    const unauthorized = () => new ApiError(401, 'access_required', 'Cloudflare Access sign-in is required.');
    if (!assertion || assertion.length > 16384) throw unauthorized();
    if (keyIssuer !== issuer) {
      keyIssuer = issuer;
      keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), {
        [customFetch]: async (url, options) => {
          try {
            const response = await fetcher(url, { ...options, redirect: 'manual' });
            if (response.status !== 200) throw new Error();
            return response;
          } catch { throw new ApiError(503, 'access_unavailable', 'Cloudflare Access signing keys are unavailable.'); }
        },
      });
    }
    let payload;
    try {
      ({ payload } = await jwtVerify(assertion, keys, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp'] }));
    } catch (error) { throw error instanceof ApiError ? error : unauthorized(); }
    if (payload.type !== 'app' || !Number.isSafeInteger(payload.exp)) throw unauthorized();
    if (payload.email !== editor) throw new ApiError(403, 'editor_required', 'This Access identity is not the site editor.');
  }

  return async function handle(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname !== ROUTE) return json({ error: 'not_found', message: 'Not found.' }, 404);
      if (request.method !== 'PUT') return json({ error: 'method', message: 'Method not allowed.' }, 405, { Allow: 'PUT' });
      if (!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/.test(env.STAFF_ORIGIN) || new URL(env.STAFF_ORIGIN).origin !== env.STAFF_ORIGIN) throw configuration();
      requireOrigin(request, url, env.STAFF_ORIGIN);
      const id = url.searchParams.get('id');
      if (url.searchParams.size !== 1 || !Object.hasOwn(DOCUMENTS, id)) {
        throw new ApiError(400, 'document_id', 'Expected a valid locale ID (ja or zh-cn).');
      }
      await authorize(request, env);
      if (!env.PERSONAL_GITHUB_TOKEN?.trim()) throw configuration();
      const body = await readEnvelope(request);
      const sha = typeof body?.revision === 'string' && body.revision.startsWith(`${id}:`) ? body.revision.slice(id.length + 1) : null;
      if (!isRecord(body) || Object.keys(body).length !== 2 || typeof body.text !== 'string' || !isOid(sha)) {
        throw new ApiError(400, 'invalid_request', 'Expected text and the Git blob revision for this locale.');
      }
      validateDocument(body.text);
      return json(await writeDocument(fetcher, env.PERSONAL_GITHUB_TOKEN, id, sha, encoder.encode(body.text)));
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.code, message: error.message }, error.status);
      return json({ error: 'internal_error', message: 'The CMS could not complete the request.' }, 500);
    }
  };
}

export default { fetch: createHandler() };
