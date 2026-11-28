const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const base = new URL(process.env.CMS_BASE_URL || 'http://127.0.0.1:8000/');
const admin = new URL('staff-admin/', base).href;
const source = name => readFile(join(__dirname, '..', 'data', name), 'utf8').then(JSON.parse);

async function download(page, filename) {
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Download JSON' }).click(),
  ]);
  assert.equal(file.suggestedFilename(), filename);
  return JSON.parse(await readFile(await file.path(), 'utf8'));
}

test('both real locales round-trip; edits survive navigation, reload, and export', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(3000);
    const errors = [];
    const external = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base.origin && route.request().method() === 'GET') return route.continue();
      external.push(url.href);
      return route.abort();
    });
    await page.goto(admin);
    const section = page.getByLabel('Section', { exact: true });
    const locale = page.getByLabel('Content language');
    const editor = page.getByLabel('Section JSON');
    const status = page.getByRole('status');
    const [ja, zh] = await Promise.all([source('content_jp.json'), source('content_zh.json')]);

    assert.deepEqual(await download(page, 'content_jp.json'), ja);
    await locale.selectOption('zh-cn');
    assert.deepEqual(await download(page, 'content_zh.json'), zh);
    assert.equal(await page.getByRole('link', { name: 'Open last built page' }).getAttribute('href'), '../index.zh-cn.html');
    for (const [id, field] of Object.entries({ about: 'about', contact: 'contact', documentary: 'video', web: 'web_project_list', books: 'books', projects: 'projects', events: 'events', footer: 'footer', language: 'titles' })) {
      await section.selectOption(id);
      const value = JSON.parse(await editor.inputValue());
      assert.deepEqual(value[field], id === 'language' ? { about_title: zh.titles.about_title } : zh[field]);
    }
    await section.selectOption('web');
    const original = JSON.parse(await editor.inputValue());
    await editor.fill('{');
    await page.getByRole('button', { name: 'Validate JSON' }).click();
    await page.getByRole('status').filter({ hasText: 'invalid JSON' }).waitFor();
    await editor.fill(JSON.stringify({ ...original, web_project_list: {} }));
    await page.getByRole('button', { name: 'Validate JSON' }).click();
    await page.getByRole('status').filter({ hasText: 'web_project_list must be an array' }).waitFor();
    const edited = structuredClone(original);
    edited.web_project_list[0].title += '（校对）';
    await editor.fill(JSON.stringify(edited));
    await section.selectOption('documentary');
    const video = JSON.parse(await editor.inputValue());
    assert.deepEqual(video, { video: zh.video });
    await locale.selectOption('ja');
    assert.deepEqual(JSON.parse(await editor.inputValue()), { video: ja.video });
    await locale.selectOption('zh-cn');
    await page.getByRole('button', { name: 'Save browser draft' }).click();
    await status.filter({ hasText: 'Saved browser draft' }).waitFor();
    await page.reload();
    await locale.selectOption('zh-cn');
    const expected = { ...zh, ...edited, titles: { ...zh.titles, ...edited.titles } };
    assert.deepEqual(await download(page, 'content_zh.json'), expected);
    const theme = page.getByRole('button', { name: 'Dark theme' });
    await theme.click();
    assert.equal(await theme.getAttribute('aria-pressed'), 'true');
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    const reset = page.getByRole('button', { name: 'Reset this language' });
    await reset.click();
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await reset.waitFor();
    assert.deepEqual(await download(page, 'content_zh.json'), zh);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
