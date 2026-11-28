import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createHandler } from '../src/index.mjs';
import { MAX_BYTES, validateDocument } from '../src/content.mjs';

const origin = 'https://staff.example.test';
const issuer = 'https://test.cloudflareaccess.com';
const email = 'editor@example.com';
const env = { STAFF_ORIGIN: origin, ACCESS_ISSUER: issuer, ACCESS_AUD: 'test-audience', PERSONAL_EDITOR_EMAIL: email, PERSONAL_GITHUB_TOKEN: 'fixture' };
const text = readFileSync(new URL('../../data/content_jp.json', import.meta.url), 'utf8');
const zh = readFileSync(new URL('../../data/content_zh.json', import.meta.url), 'utf8');
const head = 'a'.repeat(40);
const blob = 'b'.repeat(40);
const savedHead = 'c'.repeat(40);
const savedBlob = 'd'.repeat(40);
const revision = `ja:${blob}`;
const path = '/api/admin/content';
const doc = `${path}/document?id=ja`;
let signKey, otherKey, jwk, jwt;
before(async () => {
  const pair = await generateKeyPair('RS256');
  signKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  jwk = { ...await exportJWK(pair.publicKey), kid: 'test-key', alg: 'RS256' };
  jwt = await token();
});
async function token(overrides = {}, key = signKey, alg = 'RS256') {
  return new SignJWT({ iss: issuer, aud: [env.ACCESS_AUD], exp: Math.floor(Date.now()/1000) + 60, type: 'app', email, ...overrides })
    .setProtectedHeader({ alg, kid: 'test-key' }).sign(key);
}
function setup({ stale = false, githubStatus = 200, casError = false, keysStatus = 200, fileOverride = {} } = {}) {
  const calls = [];
  const handler = createHandler(async (url, options) => {
    assert.equal(options.redirect, 'manual');
    const href = String(url);
    calls.push(href);
    if (href === `${issuer}/cdn-cgi/access/certs`) {
      assert.equal(new Headers(options.headers).has('authorization'), false);
      return Response.json({ keys: [jwk] }, { status: keysStatus });
    }
    assert.equal(href, 'https://api.github.com/graphql');
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${env.PERSONAL_GITHUB_TOKEN}`);
    const { query, variables } = JSON.parse(options.body);
    calls.push(variables);
    if (githubStatus !== 200) return new Response(null, { status: githubStatus });
    if (query.includes('mutation')) {
      if (casError) return Response.json({ errors: [{ type: 'STALE_DATA', message: 'Expected branch to point to old head' }] });
      return Response.json({ data: { createCommitOnBranch: { commit: { oid: savedHead, file: { object: { oid: savedBlob } } } } } });
    }
    const selected = variables.path.endsWith('_zh.json') ? zh : text;
    return Response.json({ data: { repository: { ref: { target: { oid: head, file: {
      mode: 33188, object: { oid: stale ? savedBlob : blob, isBinary: false, isTruncated: false, byteSize: Buffer.byteLength(selected), text: selected }, ...fileOverride,
    } } } } } });
  });
  const send = (url = doc, { method = 'GET', headers = {}, body, bindings = env, omitOrigin = false } = {}) => {
    const request = new Request(`${origin}${url}`, { method, headers: {
      'Cf-Access-Jwt-Assertion': jwt, ...(omitOrigin ? {} : { Origin: origin }), 'Content-Type': 'application/json', ...headers,
    }, body, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) });
    return handler(request, bindings);
  };
  return { calls, send };
}

function noCache(response) {
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('location'), null);
}

test('authenticated list is fixed and GET can prove exact origin with same-origin referrer', async () => {
  const { send, calls } = setup();
  const response = await send(path, { omitOrigin: true, headers: { Referer: `${origin}/staff-admin/` } });
  assert.equal(response.status, 200);
  noCache(response);
  assert.deepEqual(await response.json(), { documents: [{ id: 'ja', path: 'data/content_jp.json' }, { id: 'zh-cn', path: 'data/content_zh.json' }] });
  assert.equal(calls.length, 1);
});

test('exact origin, methods, paths and locale confinement', async () => {
  const { send, calls } = setup();
  for (const headers of [{ Origin: '' }, { Origin: 'null', Referer: origin + '/' }, { Origin: origin + '.other.test' }, { Origin: '', Referer: `${origin}.other.test/` }, { 'Sec-Fetch-Site': 'same-site' }]) {
    const response = await send(doc, { headers });
    assert.equal(response.status, 403);
    noCache(response);
  }
  assert.equal((await send(doc, { method: 'PUT', omitOrigin: true, headers: { Referer: origin + '/' } })).status, 403);
  assert.equal((await send(doc, { method: 'OPTIONS' })).status, 405);
  assert.equal((await send(`${path}/other`)).status, 404);
  for (const id of ['ja&id=zh-cn', 'ja&path=foo', 'constructor', '../data/content_jp.json', 'JP', '']) {
    assert.equal((await send(`${path}/document?id=${id}`)).status, 400);
  }
  assert.deepEqual(calls, []);
});

test('only a signed RS256 editor application JWT is accepted', async () => {
  const { send, calls } = setup();
  for (const [candidate, status] of [
    ['', 401], [await token({ exp: undefined }), 401], [await token({ exp: 1 }), 401],
    [await token({ aud: ['other-app'] }), 401], [await token({ iss: 'https://other.cloudflareaccess.com' }), 401],
    [await token({ type: 'org' }), 401], [await token({ type: undefined }), 401],
    [await token({ email: email.toUpperCase() }), 403], [await token({ email: undefined }), 403],
    [await token({}, otherKey), 401], [await token({}, new Uint8Array(32), 'HS256'), 401],
  ]) {
    assert.equal((await send(path, { headers: { 'Cf-Access-Jwt-Assertion': candidate, 'Cf-Access-Authenticated-User-Email': email } })).status, status);
  }
  assert.ok(calls.every(call => call === `${issuer}/cdn-cgi/access/certs`));
  assert.equal((await send(path, { bindings: { ...env, PERSONAL_EDITOR_EMAIL: undefined } })).status, 503);
  assert.equal((await setup({ keysStatus: 302 }).send()).status, 503);
});

test('GET reads only fixed branch and locale, returns verbatim JSON and locale-bound revision', async () => {
  const { send, calls } = setup();
  const response = await send(`${path}/document?id=zh-cn`);
  assert.equal(response.status, 200);
  noCache(response);
  assert.deepEqual(await response.json(), { id: 'zh-cn', text: zh, revision: `zh-cn:${blob}` });
  assert.deepEqual(calls.at(-1), { ref: 'refs/heads/feature/personal-site-cms', path: 'data/content_zh.json' });
  assert.equal((await setup({ fileOverride: { mode: 40960 } }).send()).status, 502);
});

test('PUT commits exactly one base64 UTF-8 file with the current head as CAS, and returns the new revision', async () => {
  const { send, calls } = setup();
  const response = await send(doc, { method: 'PUT', body: JSON.stringify({ text: text + '\n', revision }) });
  assert.equal(response.status, 200);
  noCache(response);
  assert.deepEqual(await response.json(), { id: 'ja', revision: `ja:${savedBlob}`, commit: savedHead });
  assert.equal(calls.filter(call => call === 'https://api.github.com/graphql').length, 2);
  const { input, path: selection } = calls.at(-1);
  assert.equal(selection, 'data/content_jp.json');
  assert.deepEqual(input.branch, { repositoryNameWithOwner: 'iamcheyan/iamcheyan.github.io', branchName: 'feature/personal-site-cms' });
  assert.equal(input.expectedHeadOid, head);
  assert.deepEqual(input.fileChanges, { additions: [{ path: 'data/content_jp.json', contents: Buffer.from(text + '\n').toString('base64') }] });
});

test('stale revisions or a racing branch update conflict; no retries or redirects', async () => {
  const body = JSON.stringify({ text, revision });
  for (const [options, status, count] of [[{ stale: true }, 409, 1], [{ casError: true }, 409, 2], [{ githubStatus: 307 }, 502, 1]]) {
    const { send, calls } = setup(options);
    const response = await send(doc, { method: 'PUT', body });
    assert.equal(response.status, status);
    noCache(response);
    assert.equal(calls.filter(call => call === 'https://api.github.com/graphql').length, count);
  }
  const { send } = setup();
  assert.equal((await send(doc, { method: 'PUT', body, bindings: { ...env, PERSONAL_GITHUB_TOKEN: undefined, GITHUB_TOKEN: 'fixture' } })).status, 503);
});

test('exact public documents, strict JSON, UTF-8 limit, and legacy text constraints', async () => {
  for (const source of [text, zh]) assert.deepEqual(validateDocument(source), JSON.parse(source));
  const { send, calls } = setup();
  const put = (body, headers) => send(doc, { method: 'PUT', body, headers });
  for (const invalid of ['[]', '{}', text.replace('"footer"', '"users"'), text.replace('"footer"', '"locale"'),
    text.replace('"footer": {', '"footer": {"links":"",'), text.replace('"footer": {', '"footer": {"\\u005f_proto__":"",'),
    text.replace('"footer": {', '"footer": {"private":"",'), text.replace('"footer": {', '"footer": {"constructor":"",'),
    JSON.stringify({ ...JSON.parse(text), site_title: 0 }), JSON.stringify({ ...JSON.parse(text), site_title: 'back\\slash' }),
    JSON.stringify({ ...JSON.parse(text), github_project_url: 'javascript:' }),
    JSON.stringify({ ...JSON.parse(text), video: { ...JSON.parse(text).video, title: '<iframe>' } }),
  ]) assert.equal((await put(JSON.stringify({ text: invalid, revision }))).status, 400);
  assert.equal((await put(JSON.stringify({ text, revision: `zh-cn:${blob}` }))).status, 400);
  assert.equal((await put(`{"text":${JSON.stringify(text)},"revision":"${revision}","revision":"${revision}"}`)).status, 400);
  assert.equal((await put(JSON.stringify({ text, revision, path: 'other.json' }))).status, 400);
  assert.equal((await put(JSON.stringify({ text, revision }), { 'Content-Type': 'text/plain' })).status, 415);
  const large = '声'.repeat(Math.ceil((MAX_BYTES + 1) / 3));
  assert.equal((await put(JSON.stringify({ text: large, revision }))).status, 413);
  let count = 0;
  const stream = new ReadableStream({ pull(controller) {
    controller.enqueue(new Uint8Array(1024 * 1024));
    if (++count === 8) controller.close();
  } });
  assert.equal((await put(stream)).status, 413);
  assert.ok(calls.every(call => call === `${issuer}/cdn-cgi/access/certs`));
});
