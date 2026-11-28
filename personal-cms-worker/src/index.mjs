import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { ApiError, DOCUMENTS, MAX_BYTES, encoder, isRecord, readEnvelope, validateDocument } from './content.mjs';

const ROOT = '/api/admin/content';
const BRANCH = 'feature/personal-site-cms';
const OID = /^[a-f0-9]{40}$/;
const RESPONSE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const conflict = () => new ApiError(409, 'conflict', 'The content or branch changed. Review the latest version before saving again.');
const upstream = () => new ApiError(502, 'github_error', 'GitHub could not complete the request. Check the latest version before retrying a save.');
const configuration = () => new ApiError(503, 'not_configured', 'The CMS is not configured.');
const READ = `query Document($ref: String!, $path: String!) {
  repository(owner: "iamcheyan", name: "iamcheyan.github.io") {
    ref(qualifiedName: $ref) { target { ... on Commit {
      oid file(path: $path) { mode object { ... on Blob { oid isBinary isTruncated byteSize text } } }
    } } }
  }
}`;
const WRITE = `mutation SaveDocument($input: CreateCommitOnBranchInput!, $path: String!) {
  createCommitOnBranch(input: $input) { commit { oid file(path: $path) { object { oid } } } }
}`;

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...RESPONSE_HEADERS, ...extra } });
}

function requireOrigin(request, url, origin) {
  // Browsers omit Origin for ordinary same-origin GETs; the UI sends an
  // origin-only Referer for those. Never fall back from a mismatched Origin.
  const claimed = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  let allowed = claimed === origin;
  if (request.method === 'GET' && claimed === null && !allowed) {
    try { allowed = new URL(request.headers.get('Referer')).origin === origin; } catch { /* deny */ }
  }
  if (url.origin !== origin || !allowed || (site !== null && site !== 'same-origin')) {
    throw new ApiError(403, 'origin', 'Use the configured staff origin.');
  }
}

function github(fetcher, token) {
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'personal-site-cms', 'X-GitHub-Api-Version': '2022-11-28' };
  const send = async (url, options = {}) => {
    try {
      return await fetcher(url, { ...options, headers: { ...headers, ...options.headers }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    } catch { throw upstream(); }
  };
  const gql = async (query, variables) => {
    const response = await send('https://api.github.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
    if (query === WRITE && response.status === 409) throw conflict();
    if (!response.ok) throw upstream();
    let result;
    try { result = await response.json(); } catch { throw upstream(); }
    if (result?.errors?.length) {
      if (query === WRITE && result.errors.some(({ type, message }) => type === 'STALE_DATA' || type === 'CONFLICT' || /^Expected branch to point to\b/i.test(message))) throw conflict();
      throw upstream();
    }
    return result?.data;
  };
  return {
    async read(path) {
      const data = await gql(READ, { ref: `refs/heads/${BRANCH}`, path });
      const commit = data?.repository?.ref?.target;
      const blob = commit?.file?.object;
      if (!OID.test(commit?.oid) || ![33188, 33261].includes(commit?.file?.mode) || !OID.test(blob?.oid) ||
          blob.isBinary !== false || !Number.isInteger(blob.byteSize) || blob.byteSize < 1 || blob.byteSize > MAX_BYTES) throw upstream();
      let text = blob.text;
      if (blob.isTruncated === true) {
        // Large GraphQL blobs can be truncated. Fetch the same immutable blob,
        // never a moving ref or an upstream download URL.
        const response = await send(`https://api.github.com/repos/iamcheyan/iamcheyan.github.io/git/blobs/${blob.oid}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
        if (!response.ok) throw upstream();
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer()); } catch { throw upstream(); }
      }
      if (typeof text !== 'string' || encoder.encode(text).length !== blob.byteSize) throw upstream();
      try { validateDocument(text); } catch { throw upstream(); }
      return { head: commit.oid, blob: blob.oid, text };
    },
    async write(id, path, head, bytes) {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const data = await gql(WRITE, { path, input: {
        branch: { repositoryNameWithOwner: 'iamcheyan/iamcheyan.github.io', branchName: BRANCH },
        expectedHeadOid: head,
        message: { headline: `content: update ${id} personal site` },
        fileChanges: { additions: [{ path, contents: btoa(binary) }] },
      } });
      const commit = data?.createCommitOnBranch?.commit;
      const oid = commit?.file?.object?.oid;
      if (!OID.test(commit?.oid) || !OID.test(oid)) throw upstream();
      return { id, revision: `${id}:${oid}`, commit: commit.oid };
    },
  };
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
      const isList = url.pathname === ROOT;
      if (!isList && url.pathname !== `${ROOT}/document`) return json({ error: 'not_found', message: 'Not found.' }, 404);
      const allow = isList ? 'GET' : 'GET, PUT';
      if (request.method !== 'GET' && (isList || request.method !== 'PUT')) return json({ error: 'method', message: 'Method not allowed.' }, 405, { Allow: allow });
      if (!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/.test(env.STAFF_ORIGIN) || new URL(env.STAFF_ORIGIN).origin !== env.STAFF_ORIGIN) throw configuration();
      requireOrigin(request, url, env.STAFF_ORIGIN);
      const id = url.searchParams.get('id');
      if (isList ? url.search !== '' : (url.searchParams.size !== 1 || !Object.hasOwn(DOCUMENTS, id))) {
        throw new ApiError(400, 'document_id', 'Expected a valid locale ID (ja or zh-cn).');
      }
      await authorize(request, env);
      if (!env.PERSONAL_GITHUB_TOKEN?.trim()) throw configuration();
      if (isList) return json({ documents: Object.entries(DOCUMENTS).map(([id, path]) => ({ id, path })) });
      const path = DOCUMENTS[id];
      const repo = github(fetcher, env.PERSONAL_GITHUB_TOKEN);
      if (request.method === 'GET') {
        const current = await repo.read(path);
        return json({ id, text: current.text, revision: `${id}:${current.blob}` });
      }
      const body = await readEnvelope(request);
      if (!isRecord(body) || Object.keys(body).length !== 2 || typeof body.text !== 'string' ||
          typeof body.revision !== 'string' || !body.revision.startsWith(`${id}:`) || !OID.test(body.revision.slice(id.length + 1))) {
        throw new ApiError(400, 'invalid_request', 'Expected text and the revision for this locale.');
      }
      validateDocument(body.text);
      const current = await repo.read(path);
      if (body.revision !== `${id}:${current.blob}`) throw conflict();
      return json(await repo.write(id, path, current.head, encoder.encode(body.text)));
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.code, message: error.message }, error.status);
      return json({ error: 'internal_error', message: 'The CMS could not complete the request.' }, 500);
    }
  };
}

export default { fetch: createHandler() };
