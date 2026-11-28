import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { buildAdmin } from '../../staff-admin/build.mjs';

const origin = 'https://staff.example.test';
const paths = { ja: 'data/content_jp.json', 'zh-cn': 'data/content_zh.json' };
const source = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([id, path]) => [id, await readFile(new URL(`../../${path}`, import.meta.url), 'utf8')])));
const originals = Object.fromEntries(Object.entries(source).map(([id, text]) => [id, JSON.parse(text)]));
const revision = (id, text) => `${id}:${createHash('sha1').update(text).digest('hex')}`;
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json' };
const contentType = path => `${mime[path.split('.').at(-1)]}; charset=utf-8`;
const field = (page, name) => page.getByRole('textbox', { name, exact: true });
const nav = (page, name) => page.getByRole('navigation', { name: 'Content sections' }).getByRole('button', { name, exact: true });
const activate = (page, id) => page.locator(`#tab-${id}`).click();
const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));

for (const browserType of [chromium, webkit]) test(`${browserType.name()}: preview, live single-locale save, and conflict recovery`, { timeout: 45000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'personal-cms-browser-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const preview = join(dir, 'preview');
  const live = join(dir, 'live');
  await buildAdmin(preview);
  await buildAdmin(live, origin);
  assert.deepEqual((await readdir(live)).sort(), ['admin.css', 'admin.js', 'cds-tokens.css', 'index.html']);
  for (const [id, path] of Object.entries(paths)) assert.equal(await readFile(join(preview, 'preview', path.split('/').at(-1)), 'utf8'), source[id]);
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? 'index.html' : req.url.slice(1);
    try {
      if (!/^(?:preview\/)?[a-z_.-]+$/.test(path)) throw new Error();
      const body = await readFile(join(preview, path));
      res.writeHead(200, { 'content-type': contentType(path) }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await browserType.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await field(page, 'Biography (legacy HTML)').waitFor();
  assert.equal(await field(page, 'Biography (legacy HTML)').inputValue(), originals.ja.about.me_content);
  assert.equal(await page.locator('#fields section, #fields a, #fields script').count(), 0);
  await noOverflow(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await noOverflow(page);
  await page.locator('#tab-ja').press('ArrowRight');
  await page.waitForFunction(value => document.querySelector('#fields textarea')?.value === value, originals['zh-cn'].about.title);
  await nav(page, 'Other projects').click();
  await page.getByRole('heading', { name: `Project images (${originals['zh-cn'].projects.imgs.length})` }).waitFor();
  await nav(page, 'Web projects').click();
  await page.getByText(originals['zh-cn'].web_project_list[0].title, { exact: false }).first().waitFor();
  await page.getByRole('button', { name: 'Add web project' }).click();
  await field(page, 'Title').fill(originals['zh-cn'].web_project_list[0].title);
  await page.getByRole('button', { name: 'Move up' }).last().click();
  await page.getByRole('button', { name: 'Remove web project' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await nav(page, 'Resume').click();
  await field(page, 'Download button text').fill(originals.ja.resume_download_text);
  await page.getByRole('button', { name: 'Save preview ZH-CN' }).click();
  await page.getByText('Saved ZH-CN in this preview tab only.', { exact: false }).waitFor();

  const docs = { ...source };
  const puts = [];
  const fixtureErrors = [];
  await page.route(`${origin}/**`, async route => {
    try {
      const req = route.request();
      const url = new URL(req.url());
      if (!url.pathname.startsWith('/api/')) {
        const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        await route.fulfill({ contentType: contentType(path), body: await readFile(join(live, path)) });
        return;
      }
      const headers = await req.allHeaders();
      assert.equal(headers.authorization, undefined);
      assert.equal(headers['cf-access-jwt-assertion'], undefined);
      assert.equal(new URL(headers.referer).origin, origin);
      const id = url.searchParams.get('id');
      if (req.method() === 'PUT') {
        assert.equal(headers.origin, origin);
        const payload = req.postDataJSON();
        puts.push({ id, payload });
        if (payload.revision !== revision(id, docs[id])) {
          await route.fulfill({ status: 409, json: { error: 'conflict' } });
          return;
        }
        docs[id] = payload.text;
        await route.fulfill({ json: { id, revision: revision(id, docs[id]), commit: 'a'.repeat(40) } });
      } else if (id) {
        await route.fulfill({ json: { id, text: docs[id], revision: revision(id, docs[id]) } });
      } else {
        await route.fulfill({ json: { documents: Object.entries(paths).map(([id, path]) => ({ id, path })) } });
      }
    } catch (error) {
      fixtureErrors.push(error.message);
      await route.abort();
    }
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(origin);
  await field(page, 'Title').waitFor();
  await noOverflow(page);
  await activate(page, 'zh-cn');
  await nav(page, 'Resume').click();
  await field(page, 'Download button text').fill(originals.ja.resume_download_text);
  await activate(page, 'ja');
  await nav(page, 'Titles').click();
  await field(page, 'Site title').fill(originals['zh-cn'].site_title);
  await page.getByRole('button', { name: 'Save JA' }).click();
  await page.getByText('Saved JA to the feature branch', { exact: false }).waitFor();
  assert.deepEqual(JSON.parse(puts[0].payload.text), { ...originals.ja, site_title: originals['zh-cn'].site_title });
  assert.equal(puts[0].payload.revision, revision('ja', source.ja));
  assert.equal(puts[0].id, 'ja');
  assert.equal(docs['zh-cn'], source['zh-cn']);

  await field(page, 'Site title').fill(originals.ja.site_title);
  docs.ja = source.ja; // independently changed after the last save
  await page.getByRole('button', { name: 'Save JA' }).click();
  await page.getByText('Conflict: your draft is still here.').waitFor();
  assert.equal(await field(page, 'Site title').inputValue(), originals.ja.site_title);
  await page.getByRole('button', { name: 'Load latest for comparison' }).click();
  assert.deepEqual(JSON.parse(await field(page, 'Latest version (read-only JSON)').inputValue()), originals.ja);
  await page.getByRole('button', { name: 'Replace this draft with latest' }).click();
  await activate(page, 'zh-cn');
  assert.equal(await field(page, 'Download button text').inputValue(), originals.ja.resume_download_text);
  assert.equal(puts.length, 2);
  assert.deepEqual(fixtureErrors, []);
  // Chromium logs the intentional HTTP 409 as a resource error.
  assert.deepEqual(errors.filter(message => !message.includes('409')), []);
});
