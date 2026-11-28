const $ = id => document.getElementById(id);
const API = '/api/admin/content';
const staffOrigin = document.querySelector('meta[name="staff-origin"]').content;
const live = location.protocol === 'https:' && location.origin === staffOrigin;
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const paths = { ja: 'data/content_jp.json', 'zh-cn': 'data/content_zh.json' };
const labels = { ja: 'JA', 'zh-cn': 'ZH-CN' };
const states = Object.fromEntries(Object.keys(paths).map(id => [id, { section: 0 }]));
let locale = 'ja';
let listed = false;
const tabs = [...document.querySelectorAll('[role="tab"]')];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, run) {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}
function error(message, code) { return Object.assign(new Error(message), { code }); }
async function request(path, options) {
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'manual', referrerPolicy: 'origin', ...options });
  } catch { throw error('Network request failed. Your draft has not been discarded.', 'network'); }
  if (res.status === 401 || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    throw error('Cloudflare Access sign-in is required. Sign in, then retry without closing this tab.', 'access');
  }
  const data = await res.json().catch(() => null);
  if (!data && res.status === 403) throw error('Cloudflare Access denied the request. Check the signed-in account and retry.', 'access');
  if (!res.ok || !data) throw error(data?.message || 'Could not load or save the content.', data?.error);
  return data;
}
async function read(id) {
  if (!live) {
    const data = await request(`./preview/${paths[id].split('/').at(-1)}`);
    return { data, revision: null };
  }
  const doc = await request(`${API}/document?id=${id}`);
  if (doc.id !== id || !doc.revision?.startsWith(`${id}:`) || typeof doc.text !== 'string') throw error('Unexpected document response.');
  return { data: JSON.parse(doc.text), revision: doc.revision };
}

const text = (key, name, rows = 1, optional = false) => ({ key, name, rows, optional });
const collection = (key, name, singular, fields, labelKey = 'title') => ({ key, name, singular, fields, labelKey });
const group = (key, fields) => ({ key, fields });
const cardTitle = text('title', 'Title');
const link = text('link', 'Link');
const img = text('img', 'Image path or URL');
const alt = text('alt', 'Alternative text');
const extra = text('extra', 'Description / extra (legacy HTML)', 5);
const section = (name, ja, ...fields) => ({ name, ja, fields });
const sections = [
  section('About', '自己紹介', group('about', [cardTitle, text('subtitle', 'Subtitle'), text('desc', 'Short description', 3), text('me_title', 'About heading (legacy HTML)'), text('me_content', 'Biography (legacy HTML)', 12)])),
  section('Titles', '見出し', text('site_title', 'Site title'), group('titles', [text('about_title', 'About heading'), text('contact_title', 'Contact heading'), text('projects_books_title', 'Work and books heading'), text('books_title', 'Books heading'), text('projects_title', 'Projects heading'), text('events_title', 'Events heading')])),
  section('Contact', '連絡先', group('contact', [text('twitter_label', 'Social label'), text('twitter', 'Social display text'), text('twitter_link', 'Social URL'), text('email_label', 'Email label'), text('email', 'Email display text'), text('email_link', 'Email link')])),
  section('Video', '映像', group('video', [text('title', 'Video title (legacy HTML)'), alt])),
  section('Resume', '履歴書', text('resume_download_text', 'Download button text')),
  section('GitHub link', 'リンク', text('github_project_link', 'GitHub link text'), text('github_project_url', 'GitHub URL')),
  section('Web projects', 'ウェブ制作', collection('web_project_list', 'Web projects', 'web project', [cardTitle, img, link, extra])),
  section('Books', '書籍', group('books', [collection('list', 'Books', 'book', [cardTitle, text('publisher', 'Publisher'), text('isbn', 'ISBN'), text('date', 'Publication date'), link, img, extra])])),
  section('Other projects', 'その他の作品', group('projects', [collection('list', 'Projects', 'project', [text('year', 'Year'), cardTitle, link, text('info', 'Details'), text('role', 'Role')]), collection('imgs', 'Project images', 'image', [img, link, alt, cardTitle])])),
  section('Media & events', 'メディア・イベント', group('events', [collection('years', 'Years', 'year', [text('year', 'Year'), collection('items', 'Events', 'event', [text('text', 'Event text'), text('date', 'Date'), text('link', 'Link (optional)', 1, true), text('photo', 'Photo path or URL (optional)', 1, true), text('caption', 'Photo caption (optional)', 3, true)], 'text')], 'year')])),
  section('Footer', 'フッター', group('footer', [text('links', 'Footer links (legacy HTML)', 4), text('icp', 'Copyright / ICP (legacy HTML)', 4)])),
];

function blank(fields) {
  return Object.fromEntries(fields.filter(field => !field.optional).map(field => [field.key, field.singular ? [] : field.fields ? blank(field.fields) : '']));
}
function dirty(state) { return state.data && JSON.stringify(state.data) !== state.baseline; }
function changed(state) {
  state.notice = '';
  state.problem = null;
  update();
}
function renderFields(parent, obj, fields, state, depth = 0) {
  for (const field of fields) {
    if (field.singular) {
      renderList(parent, obj[field.key], field, state, depth);
    } else if (field.fields) {
      renderFields(parent, obj[field.key], field.fields, state, depth);
    } else {
      const label = element('label', field.name);
      const input = element('textarea');
      input.rows = field.rows;
      input.spellcheck = !/URL|link|path|HTML/i.test(field.name);
      input.lang = locale === 'ja' ? 'ja' : 'zh-CN';
      input.value = obj[field.key] ?? '';
      input.addEventListener('input', () => {
        if (field.optional && input.value === '') delete obj[field.key];
        else obj[field.key] = input.value;
        changed(state);
      });
      label.append(input);
      parent.append(label);
    }
  }
}
function renderList(parent, list, field, state, depth) {
  const box = element('div', undefined, 'collection');
  const heading = element(depth ? 'h4' : 'h3');
  const rows = element('div');
  const add = button(`Add ${field.singular}`, () => {
    list.push(blank(field.fields));
    draw(list.length - 1);
    rows.lastElementChild.querySelector('textarea')?.focus();
    changed(state);
  });
  function draw(open = -1) {
    heading.textContent = `${field.name} (${list.length})`;
    rows.replaceChildren();
    list.forEach((entry, i) => {
      const item = element('details');
      item.open = i === open;
      const summary = element('summary');
      const setSummary = () => { summary.textContent = `${i + 1}. ${entry[field.labelKey]?.trim() || `Untitled ${field.singular}`}`; };
      setSummary();
      const body = element('div', undefined, 'row-body');
      const fields = element('div');
      const tools = element('div', undefined, 'row-tools');
      function move(delta) {
        [list[i], list[i + delta]] = [list[i + delta], list[i]];
        draw(i + delta);
        rows.children[i + delta].querySelector('summary').focus();
        changed(state);
      }
      const up = button('Move up', () => move(-1));
      const down = button('Move down', () => move(1));
      up.disabled = i === 0;
      down.disabled = i === list.length - 1;
      const remove = button(`Remove ${field.singular}`, () => {
        const confirm = element('div', undefined, 'row-tools');
        const cancel = button('Cancel', () => { confirm.remove(); remove.hidden = false; remove.focus(); });
        confirm.append(element('span', `Remove this ${field.singular} from the draft?`), button('Remove', () => {
          list.splice(i, 1);
          draw();
          (rows.children[Math.min(i, list.length - 1)]?.querySelector('summary') ?? add).focus();
          changed(state);
        }), cancel);
        tools.append(confirm);
        remove.hidden = true;
        cancel.focus();
      });
      tools.append(up, down, remove);
      body.append(fields, tools);
      item.append(summary, body);
      function populate() {
        if (!fields.childElementCount) renderFields(fields, entry, field.fields, state, depth + 1);
      }
      item.addEventListener('toggle', () => { if (item.open) populate(); });
      body.addEventListener('input', setSummary);
      if (item.open) populate();
      rows.append(item);
    });
  }
  draw();
  box.append(heading, rows, add);
  parent.append(box);
}

function drawEditor() {
  const state = states[locale];
  $('fields').replaceChildren();
  if (!state.data) return;
  const selected = sections[state.section];
  if (!$('sections').childElementCount) {
    sections.forEach((item, i) => $('sections').append(button(item.name, () => {
      states[locale].section = i;
      drawEditor();
    })));
  }
  [...$('sections').children].forEach((item, i) => item.setAttribute('aria-current', i === state.section ? 'true' : 'false'));
  $('file').textContent = paths[locale];
  $('section-name').textContent = selected.name;
  $('section-label').textContent = selected.ja;
  renderFields($('fields'), state.data, selected.fields, state);
}

function update() {
  const state = states[locale];
  for (const tab of tabs) {
    const id = tab.dataset.locale;
    tab.setAttribute('aria-selected', String(id === locale));
    tab.tabIndex = id === locale ? 0 : -1;
    tab.classList.toggle('unsaved', Boolean(dirty(states[id])));
    tab.setAttribute('aria-label', `${labels[id]}${dirty(states[id]) ? ' (unsaved draft)' : ''}`);
  }
  $('save').textContent = `${live ? 'Save' : 'Save preview'} ${labels[locale]}`;
  $('save').disabled = Boolean(!dirty(state) || state.busy || state.conflict);
  $('save').hidden = !!state.loading;
  $('locale-panel').setAttribute('aria-labelledby', `tab-${locale}`);
  $('locale-panel').hidden = !state.data;
  $('workspace').hidden = !state.data;
  $('status').textContent = state.problem?.message || (state.loading ? `Loading ${labels[locale]}…` : state.busy ? 'Working…' : state.notice ||
    (state.conflict ? 'Conflict: your draft is still here.' : dirty(state) ? `${labels[locale]} has unsaved changes.` : 'No unsaved changes.'));
  $('status').dataset.tone = state.problem || state.conflict ? 'error' : state.notice ? 'ok' : 'neutral';
  $('retry').hidden = !state.problem || !!state.data;
  $('sign-in').hidden = !live || state.problem?.code !== 'access';
  $('conflict').hidden = !state.conflict;
  $('read-latest').disabled = Boolean(state.busy);
  $('latest-wrap').hidden = $('use-latest').hidden = !state.latest;
  if (state.latest) $('latest').value = JSON.stringify(state.latest.data, null, 2);
}

async function select(id) {
  locale = id;
  const state = states[id];
  drawEditor();
  if (state.data || state.loading) { update(); return; }
  state.loading = true;
  state.problem = null;
  update();
  try {
    if (live && !listed) {
      const list = await request(API);
      if (!Object.entries(paths).every(([id, path]) => list.documents?.some(doc => doc.id === id && doc.path === path))) throw error('Unexpected document list.');
      listed = true;
    }
    Object.assign(state, await read(id));
    state.baseline = JSON.stringify(state.data);
  } catch (problem) { state.problem = problem; }
  finally {
    state.loading = false;
    if (locale === id) { drawEditor(); update(); }
  }
}

$('save').addEventListener('click', async () => {
  const id = locale;
  const state = states[id];
  if (!dirty(state) || state.busy || state.conflict) return;
  const snapshot = JSON.stringify(state.data);
  const text = JSON.stringify(state.data, null, 2) + '\n';
  state.busy = true;
  state.problem = null;
  state.notice = '';
  update();
  try {
    if (new TextEncoder().encode(text).length > 1024 * 1024) throw error('The document must be at most 1 MiB in UTF-8.');
    if (live) {
      const result = await request(`${API}/document?id=${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, revision: state.revision }) });
      if (result.id !== id || !result.revision?.startsWith(`${id}:`) || !/^[a-f0-9]{40}$/.test(result.commit)) throw error('Unexpected save response. Check the latest version before retrying.');
      state.revision = result.revision;
      state.notice = `Saved ${labels[id]} to the feature branch · ${result.commit.slice(0, 7)}. Public site unchanged.`;
    } else {
      state.notice = `Saved ${labels[id]} in this preview tab only. No files were changed.`;
    }
    state.baseline = snapshot;
    if (dirty(state)) state.notice += ' Newer edits are not saved.';
  } catch (problem) {
    if (problem.code === 'conflict') state.conflict = true;
    else state.problem = problem;
  } finally {
    state.busy = false;
    update();
  }
});

$('read-latest').addEventListener('click', async () => {
  const id = locale;
  const state = states[id];
  state.busy = true;
  state.problem = null;
  update();
  try {
    const latest = await read(id);
    if (latest.revision === state.revision) {
      state.conflict = false;
      state.notice = 'This locale is unchanged on GitHub. You can retry your save.';
    } else {
      state.latest = latest;
    }
  } catch (problem) { state.problem = problem; }
  finally { state.busy = false; update(); }
});
$('use-latest').addEventListener('click', () => {
  const state = states[locale];
  if (!state.latest || state.busy) return;
  Object.assign(state, state.latest, { latest: null, conflict: false, problem: null, notice: 'Loaded latest. Reapply any edits you want to keep.' });
  state.baseline = JSON.stringify(state.data);
  drawEditor();
  update();
  $('section-title').tabIndex = -1;
  $('section-title').focus();
});
$('retry').addEventListener('click', () => select(locale));
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => select(tab.dataset.locale));
  tab.addEventListener('keydown', event => {
    const next = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].focus();
    select(tabs[next].dataset.locale);
  });
}
window.addEventListener('beforeunload', event => {
  if (Object.values(states).some(state => dirty(state) || state.busy)) { event.preventDefault(); event.returnValue = ''; }
});

if (live || loopback) {
  $('mode').textContent = live ? 'Live · Cloudflare Access' : 'Local preview · no server writes';
  $('destination').textContent = live ? 'GitHub / feature/personal-site-cms' : 'Edits stay in this tab. Refresh to restore the source.';
  $('sign-in').href = location.pathname;
  $('toolbar').hidden = false;
  void select(locale);
} else {
  $('status').textContent = 'This editor runs on the configured staff origin or in a loopback preview.';
}
