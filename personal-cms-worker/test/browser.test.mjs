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
const rawBase = 'https://raw.githubusercontent.com/iamcheyan/iamcheyan.github.io/main/';
const paths = { ja: 'data/content_jp.json', 'zh-cn': 'data/content_zh.json' };
const source = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([id, path]) => [id, await readFile(new URL(`../../${path}`, import.meta.url), 'utf8')])));
const originals = Object.fromEntries(Object.entries(source).map(([id, text]) => [id, JSON.parse(text)]));
const revision = (id, text) => `${id}:${createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex')}`;
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json' };
const contentType = path => `${mime[path.split('.').at(-1)]}; charset=utf-8`;
const field = (page, name) => page.getByRole('textbox', { name, exact: true });
const library = page => page.getByRole('navigation', { name: 'Content sections' });
const nav = (page, name) => library(page).getByRole('button', { name, exact: true });
async function openSection(page, name) {
  await page.getByRole('tabpanel').waitFor();
  const back = page.getByRole('button', { name: '← Back to content' });
  if (await back.isVisible()) await back.click();
  await nav(page, name).click();
}
const activate = (page, id) => page.locator(`#tab-${id}`).click();
const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
const urlState = page => Object.fromEntries(new URL(page.url()).searchParams);

for (const browserType of [chromium, webkit]) test(`${browserType.name()}: preview, live single-locale save, and conflict recovery`, { timeout: 45000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'personal-cms-browser-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const preview = join(dir, 'preview');
  const live = join(dir, 'live');
  await buildAdmin(preview);
  await buildAdmin(live, origin);
  assert.deepEqual((await readdir(live)).sort(), ['_headers', 'admin.css', 'admin.js', 'cds-tokens.css', 'editor-views.js', 'index.html']);
  for (const [id, path] of Object.entries(paths)) assert.equal(await readFile(join(preview, 'preview', path.split('/').at(-1)), 'utf8'), source[id]);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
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
  await page.route('https://iamcheyan.com/static/**', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
  }));

  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const search = page.getByRole('searchbox', { name: 'Search content' });
  await search.waitFor();
  assert.deepEqual(urlState(page), { lang: 'ja' });
  await page.getByRole('heading', { name: 'Website content' }).getByRole('link').click();
  assert.equal(new URL(page.url()).hash, '#website-library');
  assert.ok(await page.locator('#website-library').evaluate(node => node === document.activeElement));
  assert.equal(await library(page).getByRole('heading').count(), 2);
  const historyBeforeSearch = await page.evaluate(() => history.length);
  await search.fill('書');
  await search.fill('書籍');
  await page.waitForURL(url => url.searchParams.get('q') === '書籍');
  assert.deepEqual(urlState(page), { lang: 'ja', q: '書籍' });
  assert.equal(await page.evaluate(() => history.length), historyBeforeSearch);
  await nav(page, 'Books').waitFor();
  assert.equal(await page.locator('.website-item').count(), 1);
  await page.getByRole('button', { name: 'Profile & site', exact: true }).click();
  assert.deepEqual(urlState(page), { lang: 'ja', category: 'profile', q: '書籍' });
  await page.getByText('No matching sections.').waitFor();
  await search.fill('');
  assert.equal(await page.locator('.website-item').count(), 6);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await openSection(page, 'About');
  assert.deepEqual(urlState(page), { lang: 'ja', section: 'about' });
  assert.ok(await page.getByRole('heading', { name: 'About', exact: true }).evaluate(node => node === document.activeElement));
  await field(page, 'Biography (legacy HTML)').waitFor();
  assert.equal(await field(page, 'Biography (legacy HTML)').inputValue(), originals.ja.about.me_content);
  assert.equal(await page.locator('#fields .field-section').count(), 2);
  assert.equal(await page.locator('#fields a, #fields script, #fields #profile, #fields #skills').count(), 0);
  await noOverflow(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await noOverflow(page);
  await page.locator('#tab-ja').press('ArrowRight');
  await page.waitForFunction(value => document.querySelector('#fields textarea')?.value === value, originals['zh-cn'].about.title);
  assert.deepEqual(urlState(page), { lang: 'zh-cn', section: 'about' });
  await openSection(page, 'Other projects');
  await page.getByRole('heading', { name: `Project images (${originals['zh-cn'].projects.imgs.length})` }).waitFor();
  await openSection(page, 'Web projects');
  const project = originals['zh-cn'].web_project_list[0];
  await page.getByRole('link', { name: project.title, exact: true }).waitFor();
  const projectSwitch = page.getByRole('switch', { name: `Show on website: ${project.title}`, exact: true });
  assert.ok(await projectSwitch.isChecked());
  await projectSwitch.press('Space');
  assert.ok(!(await projectSwitch.isChecked()));
  assert.equal(urlState(page).item, undefined);
  await page.getByText('Hidden', { exact: true }).waitFor();
  assert.equal(await page.locator('#fields details, #fields textarea').count(), 0);
  assert.equal(await page.locator('.catalog-list .catalog-entry').count(), originals['zh-cn'].web_project_list.length);
  await page.getByRole('link', { name: project.title, exact: true }).click();
  assert.deepEqual(urlState(page), { lang: 'zh-cn', section: 'web-projects', item: '1' });
  assert.equal(await field(page, 'Title').inputValue(), project.title);
  assert.ok(!(await projectSwitch.isChecked()));
  await projectSwitch.check();
  await page.goBack();
  await page.getByRole('link', { name: project.title, exact: true }).waitFor();
  await page.goForward();
  await field(page, 'Title').waitFor();
  assert.equal(await field(page, 'Title').inputValue(), project.title);
  await page.getByRole('link', { name: 'Back to records' }).click();
  await page.getByRole('button', { name: 'Add web project' }).click();
  await field(page, 'Title').fill(originals['zh-cn'].web_project_list[0].title);
  await page.getByRole('button', { name: 'Move up' }).click();
  assert.equal(urlState(page).item, String(originals['zh-cn'].web_project_list.length));
  assert.equal(await field(page, 'Title').inputValue(), project.title);
  await page.getByRole('button', { name: 'Remove web project' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await field(page, 'Title').inputValue(), project.title);
  await page.getByRole('button', { name: 'Remove web project' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  assert.equal(urlState(page).item, undefined);
  assert.equal(await page.locator('.catalog-link').count(), originals['zh-cn'].web_project_list.length);
  assert.ok(!(await page.locator('#save-actions').isVisible()));
  await openSection(page, 'Media & events');
  const firstYear = originals['zh-cn'].events.years[0];
  await page.getByRole('link', { name: firstYear.year, exact: true }).click();
  assert.equal(urlState(page).year, '1');
  assert.equal(await field(page, 'Year').inputValue(), firstYear.year);
  await page.getByRole('link', { name: firstYear.items[0].text.trim(), exact: true }).click();
  assert.equal(urlState(page).item, '1');
  assert.equal(await field(page, 'Event text').inputValue(), firstYear.items[0].text);
  await page.getByRole('link', { name: 'Back to records' }).click();
  await page.getByRole('button', { name: 'Add event' }).click();
  await field(page, 'Event text').fill('A temporary event');
  assert.equal(urlState(page).item, String(firstYear.items.length + 1));
  await page.getByRole('button', { name: 'Remove event' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  assert.equal(await page.locator('.catalog-events .catalog-entry').count(), firstYear.items.length);
  await openSection(page, 'Resume');
  await field(page, 'Download button text').fill(originals.ja.resume_download_text);
  await page.getByRole('button', { name: 'Save preview ZH-CN' }).click();
  await page.getByText('Saved ZH-CN in this preview tab only.', { exact: false }).waitFor();
  assert.deepEqual(urlState(page), { lang: 'zh-cn', section: 'resume' });
  await page.reload();
  await field(page, 'Download button text').waitFor();
  assert.equal(await field(page, 'Download button text').inputValue(), originals['zh-cn'].resume_download_text);
  const previewBase = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(`${previewBase}?lang=zh-cn&category=works&q=書籍`);
  await nav(page, 'Books').waitFor();
  assert.equal(await search.inputValue(), '書籍');
  assert.equal(await page.getByRole('button', { name: 'Projects & media', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.goto(`${previewBase}?lang=unknown&section=missing&category=missing`);
  await library(page).waitFor();
  assert.deepEqual(urlState(page), { lang: 'ja' });

  const docs = { ...source };
  const puts = [];
  const reads = [];
  const fixtureErrors = [];
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.rawFetchModes = [];
    window.fetch = (url, options) => {
      if (String(url).startsWith('https://raw.githubusercontent.com/')) {
        window.rawFetchModes.push({ cache: options?.cache, credentials: options?.credentials, referrerPolicy: options?.referrerPolicy });
      }
      return fetch(url, options);
    };
  });
  await page.route(`${rawBase}**`, async route => {
    try {
      const req = route.request();
      const id = Object.keys(paths).find(id => req.url() === rawBase + paths[id]);
      assert.ok(id, req.url());
      assert.equal(req.method(), 'GET');
      const headers = await req.allHeaders();
      for (const name of ['authorization', 'cf-access-jwt-assertion', 'referer', 'cookie']) assert.equal(headers[name], undefined);
      reads.push(id);
      await route.fulfill({ body: docs[id], headers: { 'access-control-allow-origin': '*', 'content-type': 'text/plain; charset=utf-8' } });
    } catch (error) {
      fixtureErrors.push(error.message);
      await route.abort();
    }
  });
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
      assert.equal(req.method(), 'PUT');
      assert.equal(url.pathname, '/api/admin/content/document');
      assert.ok(Object.hasOwn(paths, id));
      assert.equal(headers.origin, origin);
      const payload = req.postDataJSON();
      puts.push({ id, payload });
      if (payload.revision !== revision(id, docs[id])) {
        await route.fulfill({ status: 409, json: { error: 'conflict' } });
        return;
      }
      docs[id] = payload.text;
      await route.fulfill({ json: { id, revision: revision(id, docs[id]), commit: 'a'.repeat(40) } });
    } catch (error) {
      fixtureErrors.push(error.message);
      await route.abort();
    }
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(origin);
  await openSection(page, 'About');
  await field(page, 'Title').waitFor();
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  assert.equal(await breadcrumb.getByRole('link', { name: 'Iam Cheyan' }).getAttribute('href'), 'https://iamcheyan.com/');
  assert.equal(await page.getByRole('banner').getByRole('link', { name: 'GitHub' }).getAttribute('href'), 'https://github.com/iamcheyan/iamcheyan.github.io');
  assert.equal(await breadcrumb.locator('[aria-current="page"]').textContent(), 'About');
  const published = page.getByRole('heading', { name: 'About', exact: true }).getByRole('link');
  assert.equal(await published.getAttribute('href'), 'https://iamcheyan.com/#about-me-title');
  assert.equal(await published.getAttribute('target'), '_blank');
  const editorURL = page.url();
  await field(page, 'Title').fill('Unpublished draft');
  assert.equal(page.url(), editorURL);
  await breadcrumb.getByRole('link', { name: 'Content Studio' }).press('Enter');
  await library(page).waitFor();
  assert.deepEqual(urlState(page), { lang: 'ja' });
  await page.goBack();
  await field(page, 'Title').waitFor();
  assert.deepEqual(urlState(page), { lang: 'ja', section: 'about' });
  assert.equal(await field(page, 'Title').inputValue(), 'Unpublished draft');
  await page.goForward();
  await library(page).waitFor();
  assert.deepEqual(urlState(page), { lang: 'ja' });
  await openSection(page, 'About');
  assert.equal(await field(page, 'Title').inputValue(), 'Unpublished draft');
  await field(page, 'Title').fill(originals.ja.about.title);
  assert.equal(puts.length, 0);
  await noOverflow(page);
  await activate(page, 'zh-cn');
  await field(page, 'Title').waitFor();
  assert.equal(await published.getAttribute('href'), 'https://iamcheyan.com/index.zh-cn.html#about-me-title');
  assert.equal(await page.locator('#document-path').getAttribute('href'), 'https://github.com/iamcheyan/iamcheyan.github.io/blob/main/data/content_zh.json');
  await page.locator('.sidebar-brand').click();
  await library(page).waitFor();
  await openSection(page, 'Resume');
  await field(page, 'Download button text').fill(originals.ja.resume_download_text);
  await activate(page, 'ja');
  await openSection(page, 'Books');
  const book = originals.ja.books.list[0];
  await page.getByRole('switch', { name: `Show on website: ${book.title}`, exact: true }).uncheck();
  await openSection(page, 'Titles');
  await field(page, 'Site title').fill(originals['zh-cn'].site_title);
  await page.getByRole('button', { name: 'Save JA' }).click();
  await page.getByText('Saved JA to GitHub / main', { exact: false }).waitFor();
  const expected = structuredClone(originals.ja);
  expected.site_title = originals['zh-cn'].site_title;
  expected.books.list[0].visible = false;
  assert.deepEqual(JSON.parse(puts[0].payload.text), expected);
  assert.equal(puts[0].payload.revision, revision('ja', source.ja));
  assert.equal(puts[0].id, 'ja');
  assert.equal(docs['zh-cn'], source['zh-cn']);

  const draft = 'Unsaved editor draft 編集稿';
  const previousRevision = revision('ja', docs.ja);
  await field(page, 'Site title').fill(draft);
  const remote = { ...originals.ja, site_title: 'Remote update 変更' };
  // Use CRLF and trailing whitespace so the revision must hash exact bytes.
  docs.ja = JSON.stringify(remote, null, 2).replaceAll('\n', '\r\n') + '\r\n ';
  await page.getByRole('button', { name: 'Save JA' }).click();
  await page.getByText('Conflict: your draft is still here.').waitFor();
  assert.equal(await field(page, 'Site title').inputValue(), draft);
  assert.equal(puts[1].payload.revision, previousRevision);
  await page.getByRole('button', { name: 'Load latest for comparison' }).click();
  assert.deepEqual(JSON.parse(await field(page, 'Latest version (read-only JSON)').inputValue()), remote);
  assert.equal(await field(page, 'Site title').inputValue(), draft);
  await page.getByRole('button', { name: 'Replace this draft with latest' }).click();
  assert.equal(await field(page, 'Site title').inputValue(), remote.site_title);
  await field(page, 'Site title').fill(draft);
  const latestRevision = revision('ja', docs.ja);
  await page.getByRole('button', { name: 'Save JA' }).click();
  await page.getByText('Saved JA to GitHub / main', { exact: false }).waitFor();
  assert.equal(puts[2].payload.revision, latestRevision);
  await activate(page, 'zh-cn');
  await openSection(page, 'Resume');
  assert.equal(await field(page, 'Download button text').inputValue(), originals.ja.resume_download_text);
  assert.equal(puts.length, 3);
  assert.deepEqual(reads, ['ja', 'zh-cn', 'ja']);
  assert.deepEqual(await page.evaluate(() => window.rawFetchModes), ['no-cache', 'no-cache', 'reload'].map(cache => ({ cache, credentials: 'omit', referrerPolicy: 'no-referrer' })));
  assert.deepEqual(fixtureErrors, []);
  // Chromium logs the intentional HTTP 409 as a resource error.
  assert.deepEqual(errors.filter(message => !message.includes('409')), []);
});
