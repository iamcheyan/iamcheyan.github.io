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
const contentsAPI = 'https://api.github.com/repos/iamcheyan/iamcheyan.github.io/contents/';
function setup({ githubStatus = 200, keysStatus = 200, githubBody = { content: { sha: savedBlob }, commit: { sha: savedHead } } } = {}) {
  const calls = [];
  const handler = createHandler(async (url, options) => {
    assert.equal(options.redirect, 'manual');
    const href = String(url);
    calls.push(href);
    if (href === `${issuer}/cdn-cgi/access/certs`) {
      assert.equal(new Headers(options.headers).has('authorization'), false);
      return Response.json({ keys: [jwk] }, { status: keysStatus });
    }
    assert.ok(href.startsWith(contentsAPI));
    assert.equal(options.method, 'PUT');
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${env.PERSONAL_GITHUB_TOKEN}`);
    calls.push(JSON.parse(options.body));
    return Response.json(githubBody, { status: githubStatus });
  });
  const send = (url = doc, { method = 'PUT', headers = {}, body, bindings = env, omitOrigin = false } = {}) => {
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

test('only the document PUT route remains; GET does not touch any upstream', async () => {
  const { send, calls } = setup();
  assert.equal((await send(path, { method: 'GET' })).status, 404);
  for (const method of ['GET', 'OPTIONS', 'POST', 'DELETE']) {
    const response = await send(doc, { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'PUT');
    noCache(response);
  }
  assert.deepEqual(calls, []);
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
  for (const id of ['ja&id=zh-cn', 'ja&path=foo', 'ja&branch=other', 'constructor', '../data/content_jp.json', 'JP', '']) {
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
    assert.equal((await send(doc, { headers: { 'Cf-Access-Jwt-Assertion': candidate, 'Cf-Access-Authenticated-User-Email': email } })).status, status);
  }
  assert.ok(calls.every(call => call === `${issuer}/cdn-cgi/access/certs`));
  assert.equal((await send(doc, { bindings: { ...env, PERSONAL_EDITOR_EMAIL: undefined } })).status, 503);
  assert.equal((await setup({ keysStatus: 302 }).send()).status, 503);
});

test('PUT updates exactly one allowed path in main with the supplied blob SHA and no GitHub reads', async () => {
  for (const [id, file, source] of [['ja', 'content_jp.json', text], ['zh-cn', 'content_zh.json', zh]]) {
    const { send, calls } = setup();
    const updated = source + '\n';
    const response = await send(`${path}/document?id=${id}`, { body: JSON.stringify({ text: updated, revision: `${id}:${blob}` }) });
    assert.equal(response.status, 200);
    noCache(response);
    assert.deepEqual(await response.json(), { id, revision: `${id}:${savedBlob}`, commit: savedHead });
    assert.deepEqual(calls, [`${issuer}/cdn-cgi/access/certs`, `${contentsAPI}data/${file}`, {
      message: `content: update ${id} personal site`, branch: 'main', sha: blob, content: Buffer.from(updated).toString('base64'),
    }]);
  }
});

test('visibility is optional, boolean, and saved intact on editable records', async () => {
  for (const [id, source] of [['ja', text], ['zh-cn', zh]]) {
    const document = JSON.parse(source);
    const entries = [document.video, document.web_project_list[0], document.books.list[0], document.projects.list[0],
      document.projects.imgs[0], document.events.years[0], document.events.years[0].items[0]];
    for (const entry of entries) {
      entry.visible = 'false';
      assert.throws(() => validateDocument(JSON.stringify(document)), /expected true or false/);
      entry.visible = false;
    }
    entries[2].visible = true;
    const edited = JSON.stringify(document);
    assert.deepEqual(validateDocument(edited), document);
    const { send, calls } = setup();
    const response = await send(`${path}/document?id=${id}`, { body: JSON.stringify({ text: edited, revision: `${id}:${blob}` }) });
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(Buffer.from(calls.at(-1).content, 'base64').toString('utf8')), document);
  }
});

test('GitHub conflict and upstream failures are safe and never retried', async () => {
  const body = JSON.stringify({ text, revision });
  for (const [options, status, code] of [
    [{ githubStatus: 409 }, 409, 'conflict'], [{ githubStatus: 307 }, 502, 'github_error'],
    [{ githubStatus: 422, githubBody: { message: 'upstream-only details' } }, 502, 'github_error'],
    [{ githubStatus: 403 }, 502, 'github_error'], [{ githubBody: { content: { sha: savedBlob } } }, 502, 'github_error'],
  ]) {
    const { send, calls } = setup(options);
    const response = await send(doc, { body });
    assert.equal(response.status, status);
    noCache(response);
    const data = await response.json();
    assert.equal(data.error, code);
    assert.ok(!data.message.includes('upstream-only details'));
    assert.equal(calls.filter(call => typeof call === 'string' && call.startsWith(contentsAPI)).length, 1);
  }
  const { send, calls } = setup();
  assert.equal((await send(doc, { body, bindings: { ...env, PERSONAL_GITHUB_TOKEN: undefined, GITHUB_TOKEN: 'fixture' } })).status, 503);
  assert.deepEqual(calls, [`${issuer}/cdn-cgi/access/certs`]);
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
  for (const badRevision of [`zh-cn:${blob}`, `ja:${blob.slice(1)}`, `ja:${blob}f`, `ja:${blob}\n`, `ja:${'z'.repeat(40)}`]) {
    assert.equal((await put(JSON.stringify({ text, revision: badRevision }))).status, 400);
  }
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
