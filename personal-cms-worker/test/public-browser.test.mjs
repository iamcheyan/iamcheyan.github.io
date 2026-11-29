import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';

const root = new URL('../../', import.meta.url);
const raw = 'https://raw.githubusercontent.com/iamcheyan/iamcheyan.github.io/main/data/';
const locales = { ja: ['index.html', 'content_jp.json'], 'zh-CN': ['index.zh-cn.html', 'content_zh.json'] };
const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', ico: 'image/x-icon' };

for (const engine of [chromium, webkit]) test(`${engine.name()}: public content refresh, parity and static fallback`, { timeout: 60000 }, async t => {
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname.slice(1);
      const baseline = path.startsWith('baseline/');
      const file = path.replace(/^baseline\//, '');
      if (!/^(?:index(?:\.zh-cn)?\.html|static\/[\w.-]+)$/.test(file)) return res.writeHead(404).end();
      const fileBody = await readFile(new URL(file, root));
      let body = fileBody;
      if (baseline && file.endsWith('.html')) body = fileBody.toString('utf8').replace('<script src="static/content.js" defer></script>', '');
      // Dark mode changes the inherited text color. Compare the settled
      // styles, not intermediate frames of WebKit's theme transitions.
      if (file === 'static/che.css') body = fileBody.toString('utf8') + '\n*, *::before, *::after { transition: none !important; }';
      res.writeHead(200, { 'Content-Type': mime[file.split('.').at(-1)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.route(/^(https?:)\/\//, route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let response;
  const requests = [];
  await page.route(`${raw}*`, route => {
    requests.push(route.request().url().slice(raw.length));
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, ...response });
  });
  const data = Object.fromEntries(await Promise.all(Object.values(locales).map(async ([, file]) => [file, JSON.parse(await readFile(new URL(`data/${file}`, root), 'utf8'))])));

  for (const [locale, [path, file]] of Object.entries(locales)) {
    response = { json: data[file] };
    for (const [width, theme] of [[1280, 'light'], [390, 'dark']]) {
      await page.setViewportSize({ width, height: 844 });
      const applyTheme = () => page.evaluate(value => {
        document.documentElement.dataset.theme = value;
        document.querySelector('.theme-icon').textContent = value === 'dark' ? '☀️' : '🌙';
      }, theme);
      const snapshot = async () => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].filter(image => image.getAttribute('src')).map(image => image.decode().catch(() => {})));
        });
        return createHash('sha256').update(await page.screenshot({ fullPage: true, animations: 'disabled' })).digest('hex');
      };
      await page.goto(`${origin}/baseline/${path}`);
      await applyTheme();
      const before = await snapshot();
      await page.goto(`${origin}/${path}`);
      await page.locator('html[data-content-state="ready"]').waitFor();
      await applyTheme();
      assert.equal(await page.locator('html').getAttribute('lang'), locale);
      assert.equal(requests.at(-1), file);
      assert.equal(await page.locator('#web-project-items > .b').count(), data[file].web_project_list.length);
      assert.equal(await snapshot(), before, `${locale} ${width}px ${theme} pixels`);
    }
  }

  const [path, file] = locales.ja;
  const edited = structuredClone(data[file]);
  edited.site_title = 'Live title';
  edited.about.me_title = 'New biography<b>About Me</b>';
  edited.video.alt = 'New documentary';
  edited.contact.email_link = 'mailto:editor@example.com';
  edited.resume_download_text = 'New resume';
  edited.github_project_link = 'New repo link';
  edited.web_project_list[0].title = 'New web project';
  edited.books.list[0].title = 'New book';
  edited.projects.list[0].title = 'New collaboration';
  edited.events.years[0].items[0].text = 'New media item';
  edited.footer.icp = 'New copyright';
  edited.footer.links = '<a href="https://example.test/">New footer link</a>';
  response = { json: edited };
  await page.goto(`${origin}/${path}`);
  await page.locator('html[data-content-state="ready"]').waitFor();
  assert.equal(await page.title(), 'Live title');
  assert.equal(await page.locator('#about-me-title b').textContent(), 'About Me');
  assert.equal(await page.locator('#video-alt').getAttribute('alt'), 'New documentary');
  assert.equal(await page.locator('#contact-email').getAttribute('href'), 'mailto:editor@example.com');
  for (const [selector, content] of Object.entries({ '#resume-download-btn': 'New resume', '#github-project-link': 'New repo link', '#web-project-items': 'New web project', '#project-items': 'New book', '#projects-list': 'New collaboration', '#events-list': 'New media item', '#footer': 'New copyright' })) {
    assert.ok((await page.locator(selector).textContent()).includes(content));
  }
  assert.equal(await page.getByText('New footer link').getAttribute('href'), 'https://example.test/');
  await page.locator('.event-photo-figure').first().click();
  assert.ok(await page.locator('#event-photo-modal.open').isVisible());
  assert.equal(await page.locator('#event-photo-modal-desc > br').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#event-photo-modal.open').count(), 0);

  for (const failure of [{ status: 503, body: 'Unavailable' }, { status: 200, body: 'Not JSON' }, { json: { site_title: 'Partial response' } }]) {
    response = failure;
    await page.goto(`${origin}/${path}`);
    await page.locator('html[data-content-state="fallback"]').waitFor();
    assert.equal(await page.title(), data[file].site_title);
    assert.ok(await page.locator('#content-status').isVisible());
    assert.equal(await page.locator('#web-project-items > .b').count(), data[file].web_project_list.length);
  }
  assert.deepEqual(errors, []);
});
