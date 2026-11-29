import { recordView, renderEditor, sectionDescription, validRecordRoute } from './editor-views.js?v=8';

const $ = id => document.getElementById(id);
let fieldId = 0;
const SAVE_API = '/api/admin/content/document';
const RAW_MAIN = 'https://raw.githubusercontent.com/iamcheyan/iamcheyan.github.io/main/';
const PUBLIC_SITE = 'https://iamcheyan.com/';
const SOURCE_MAIN = 'https://github.com/iamcheyan/iamcheyan.github.io/blob/main/';
const publicPage = id => id === 'ja' ? PUBLIC_SITE : `${PUBLIC_SITE}index.zh-cn.html`;
const MAX_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
const isOid = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const staffOrigin = document.querySelector('meta[name="staff-origin"]').content;
const live = location.protocol === 'https:' && location.origin === staffOrigin;
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const paths = { ja: 'data/content_jp.json', 'zh-cn': 'data/content_zh.json' };
const labels = { ja: 'JA', 'zh-cn': 'ZH-CN' };
const states = Object.fromEntries(Object.keys(paths).map(id => [id, {}]));
let locale = 'ja';
let activeSection = null;
let recordRoute = {};
let category = 'all';
const tabs = [...document.querySelectorAll('[role="tab"]')];
const scrollbarRefreshers = new Set();
let scrollbarsScheduled = false;
function refreshScrollbars() {
  if (scrollbarsScheduled) return;
  scrollbarsScheduled = true;
  requestAnimationFrame(() => {
    scrollbarsScheduled = false;
    scrollbarRefreshers.forEach(refresh => refresh());
  });
}
function mountCustomScrollbar(viewport, rail, axis, page = false, content = viewport) {
  const thumb = rail.firstElementChild;
  let drag = null;
  const read = () => {
    const client = page ? window.innerHeight : axis === 'x' ? viewport.clientWidth : viewport.clientHeight;
    const extent = page ? document.documentElement.scrollHeight : axis === 'x' ? viewport.scrollWidth : viewport.scrollHeight;
    const position = page ? window.scrollY : axis === 'x' ? viewport.scrollLeft : viewport.scrollTop;
    const track = axis === 'x' ? rail.clientWidth : rail.clientHeight;
    const maximum = Math.max(0, extent - client);
    const size = extent > 0 ? Math.min(track, Math.max(30, track * client / extent)) : track;
    return {client, extent, position, track, maximum, size, travel:Math.max(0,track-size)};
  };
  const write = value => {
    const metrics = read();
    const position = Math.max(0,Math.min(metrics.maximum,value));
    if(page) window.scrollTo({top:position,behavior:'auto'});
    else if(axis==='x') viewport.scrollLeft=position;
    else viewport.scrollTop=position;
  };
  const refresh = () => {
    let m=read();
    if(m.maximum<2){rail.hidden=true;return;}
    // Hidden rails have zero geometry, so reveal before measuring their track.
    rail.hidden=false;
    m=read();
    if(m.track<2){rail.hidden=true;return;}
    const offset=m.maximum ? m.position/m.maximum*m.travel : 0;
    thumb.style.transform=axis==='x'?`translateX(${offset}px)`:`translateY(${offset}px)`;
    if(axis==='x'){thumb.style.width=`${m.size}px`;thumb.style.height='5px';}
    else{thumb.style.height=`${m.size}px`;thumb.style.width='6px';}
    rail.setAttribute('aria-valuemin','0');rail.setAttribute('aria-valuemax',String(Math.round(m.maximum)));rail.setAttribute('aria-valuenow',String(Math.round(m.position)));
  };
  rail.addEventListener('pointerdown',event=>{
    if(event.target===thumb){event.preventDefault();rail.focus();rail.setPointerCapture(event.pointerId);const m=read();drag={pointer:event.pointerId,start:axis==='x'?event.clientX:event.clientY,position:m.position,travel:m.travel,maximum:m.maximum};}
    else{const rect=rail.getBoundingClientRect(),point=axis==='x'?event.clientX-rect.left:event.clientY-rect.top,m=read();write((point-m.size/2)/Math.max(1,m.travel)*m.maximum);}
  });
  rail.addEventListener('pointermove',event=>{if(!drag||drag.pointer!==event.pointerId)return;const point=axis==='x'?event.clientX:event.clientY;write(drag.position+(point-drag.start)/Math.max(1,drag.travel)*drag.maximum);});
  const release=event=>{if(drag?.pointer===event.pointerId){drag=null;if(rail.hasPointerCapture(event.pointerId))rail.releasePointerCapture(event.pointerId);}};
  rail.addEventListener('pointerup',release);rail.addEventListener('pointercancel',release);
  rail.addEventListener('keydown',event=>{
    const m=read(),step=Math.max(40,m.client*.12);let value;
    if(axis==='y')value={ArrowDown:m.position+step,ArrowUp:m.position-step,PageDown:m.position+m.client*.9,PageUp:m.position-m.client*.9,Home:0,End:m.maximum}[event.key];
    else value={ArrowRight:m.position+step,ArrowLeft:m.position-step,PageDown:m.position+m.client*.9,PageUp:m.position-m.client*.9,Home:0,End:m.maximum}[event.key];
    if(value===undefined)return;event.preventDefault();write(value);
  });
  const update=()=>refresh();
  (page ? window : viewport).addEventListener('scroll',update,{passive:true});
  window.addEventListener('resize',update,{passive:true});
  const observer=new ResizeObserver(update);observer.observe(content);if(viewport!==content&&!page)observer.observe(viewport);observer.observe(rail);
  scrollbarRefreshers.add(refresh);refresh();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, run) {
  const node = element('button', text);
  node.type = 'button';
  node.className = 'back';
  node.addEventListener('click', run);
  return node;
}
function error(message, code) { return Object.assign(new Error(message), { code }); }
async function request(path, options) {
  let res;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    res = await fetch(path, { credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'manual', referrerPolicy: 'origin', signal: controller.signal, ...options });
  } catch {
    if (controller.signal.aborted) throw error('The request timed out. Your draft is still here; check the latest version before retrying.', 'timeout');
    throw error('Network request failed. Your draft has not been discarded.', 'network');
  } finally { clearTimeout(timeout); }
  if (res.status === 401 || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    throw error('Cloudflare Access sign-in is required. Sign in, then retry without closing this tab.', 'access');
  }
  const data = await res.json().catch(() => null);
  if (!data && res.status === 403) throw error('Cloudflare Access denied the request. Check the signed-in account and retry.', 'access');
  if (!res.ok || !data) throw error(data?.message || 'Could not load or save the content.', data?.error);
  return data;
}
async function read(id, cache = 'no-cache') {
  if (!live) {
    const data = await request(`./preview/${paths[id].split('/').at(-1)}`);
    return { data, revision: null };
  }
  let bytes;
  try {
    const res = await fetch(RAW_MAIN + paths[id], {
      cache, mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    if (!res.ok) throw new Error();
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch { throw error('GitHub からコンテンツを読み込めませんでした。下書きはそのままです。', 'network'); }
  let data;
  try {
    if (bytes.length > MAX_BYTES) throw new Error();
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    for (const section of sections) checkFields(data, section.fields);
  } catch { throw error('GitHub のコンテンツが想定された JSON 形式ではありません。'); }

  // Git hashes a NUL-terminated blob header followed by the exact file bytes.
  const header = encoder.encode(`blob ${bytes.length}\0`);
  const blob = new Uint8Array(header.length + bytes.length);
  blob.set(header);
  blob.set(bytes, header.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', blob));
  const sha = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return { data, revision: `${id}:${sha}` };
}

const text = (key, name, rows = 1, optional = false) => ({ key, name, rows, optional });
const collection = (key, name, singular, fields, labelKey = 'title') => ({ key, name, singular, fields, labelKey });
const group = (key, fields) => ({ key, fields });
const cardTitle = text('title', 'Title');
const link = text('link', 'Link');
const img = text('img', 'Image path or URL');
const alt = text('alt', 'Alternative text');
const extra = text('extra', 'Description / extra (legacy HTML)', 5);
const section = (id, name, ja, ...fields) => ({ id, name, ja, fields });
const sections = [
  section('about', 'About', '自己紹介', group('about', [cardTitle, text('subtitle', 'Subtitle'), text('desc', 'Short description', 3), text('me_title', 'About heading (legacy HTML)'), text('me_content', 'Biography (legacy HTML)', 12)])),
  section('titles', 'Titles', '見出し', text('site_title', 'Site title'), group('titles', [text('about_title', 'About heading'), text('contact_title', 'Contact heading'), text('projects_books_title', 'Work and books heading'), text('books_title', 'Books heading'), text('projects_title', 'Projects heading'), text('events_title', 'Events heading')])),
  section('contact', 'Contact', '連絡先', group('contact', [text('twitter_label', 'Social label'), text('twitter', 'Social display text'), text('twitter_link', 'Social URL'), text('email_label', 'Email label'), text('email', 'Email display text'), text('email_link', 'Email link')])),
  section('video', 'Video', '映像', group('video', [text('title', 'Video title (legacy HTML)'), alt])),
  section('resume', 'Resume', '履歴書', text('resume_download_text', 'Download button text')),
  section('github-link', 'GitHub link', 'リンク', text('github_project_link', 'GitHub link text'), text('github_project_url', 'GitHub URL')),
  section('web-projects', 'Web projects', 'ウェブ制作', collection('web_project_list', 'Web projects', 'web project', [cardTitle, img, link, extra])),
  section('books', 'Books', '書籍', group('books', [collection('list', 'Books', 'book', [cardTitle, text('publisher', 'Publisher'), text('isbn', 'ISBN'), text('date', 'Publication date'), link, img, extra])])),
  section('other-projects', 'Other projects', 'その他の作品', group('projects', [collection('list', 'Projects', 'project', [text('year', 'Year'), cardTitle, link, text('info', 'Details'), text('role', 'Role')]), collection('imgs', 'Project images', 'image', [img, link, alt, cardTitle])])),
  section('media-events', 'Media & events', 'メディア・イベント', group('events', [collection('years', 'Years', 'year', [text('year', 'Year'), collection('items', 'Events', 'event', [text('text', 'Event text'), text('date', 'Date'), text('link', 'Link (optional)', 1, true), text('photo', 'Photo path or URL (optional)', 1, true), text('caption', 'Photo caption (optional)', 3, true)], 'text')], 'year')])),
  section('footer', 'Footer', 'フッター', group('footer', [text('links', 'Footer links (legacy HTML)', 4), text('icp', 'Copyright / ICP (legacy HTML)', 4)])),
];

// Stable anchors in both published homepages. Site-wide settings open the homepage.
const publishedAnchors = {
  About: 'about-me-title', Contact: 'contact-title', Video: 'video-title', Resume: 'about-me-title',
  'GitHub link': 'github-project-link', 'Web projects': 'web-project-list', Books: 'book-list',
  'Other projects': 'projects-title', 'Media & events': 'events-title', Footer: 'footer',
};

const groups = [
  { id: 'profile', name: 'Profile & site', caption: 'Profile, navigation and contact details', indexes: [0, 1, 2, 4, 5, 10] },
  { id: 'works', name: 'Projects & media', caption: 'Portfolio, publications and public activities', indexes: [6, 7, 8, 3, 9] },
];

function viewURL({ lang = locale, section = activeSection, record = section === activeSection ? recordRoute : {}, group = category, query = $('content-search').value, hash = '' } = {}) {
  const url = new URL(location.href);
  const { collection, year, item } = section ? record : {};
  for (const [key, value] of Object.entries({ lang, section: section?.id, category: group === 'all' ? '' : group, q: query, collection, year, item })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.hash = hash;
  return url;
}

function restoreView() {
  const { searchParams, hash } = new URL(location.href);
  const lang = searchParams.get('lang');
  const section = sections.find(item => item.id === searchParams.get('section')) ?? null;
  const group = groups.find(item => item.id === searchParams.get('category'))?.id ?? 'all';
  const query = (searchParams.get('q') ?? '').slice(0, $('content-search').maxLength);
  const id = Object.hasOwn(paths, lang) ? lang : 'ja';
  const record = section ? Object.fromEntries(['collection', 'year', 'item'].flatMap(key => {
    const value = searchParams.get(key);
    const allowed = key === 'collection' ? section.id === 'other-projects' && value === 'images'
      : /^[1-9]\d{0,8}$/.test(value ?? '') && (key === 'year' ? section.id === 'media-events' : ['web-projects', 'books', 'other-projects', 'media-events'].includes(section.id));
    return allowed ? [[key, value]] : [];
  })) : {};
  const editorChanged = id !== locale || section !== activeSection || ['collection', 'year', 'item'].some(key => record[key] !== recordRoute[key]);
  category = group;
  activeSection = section;
  recordRoute = record;
  $('content-search').value = query;
  $('search-clear').hidden = !query;
  const canonical = viewURL({ lang: id, hash });
  if (canonical.href !== location.href) history.replaceState(null, '', canonical);
  drawLibrary();
  if (editorChanged || (!states[id].data && !states[id].loading && !states[id].problem)) void select(id);
  else update();
}

function navigate(changes, replace = false) {
  const url = viewURL(changes);
  if (url.href === location.href) return;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  restoreView();
}

function openRecord(record, replace = false) {
  navigate({ record }, replace);
  ($('fields').querySelector('.record-title, .catalog h3') || $('document-title')).focus();
}

function drawSectionLinks() {
  const links = $('section-links');
  links.replaceChildren();
  const state = states[locale];
  for (const item of sections) {
    const link = element('a', item.name);
    link.href = viewURL({ section: item, record: {} }).href;
    link.dataset.section = item.id;
    link.setAttribute('lang', 'en');
    if (item === activeSection) link.setAttribute('aria-current', 'page');
    if (dirty(state) && item === activeSection) {
      const draft = element('span', undefined, 'draft-mark');
      draft.setAttribute('aria-hidden', 'true');
      draft.textContent = '•';
      link.append(draft);
      link.setAttribute('aria-description', 'Unsaved changes in this language');
    }
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate({ section: item, record: {} });
      $('document-title').focus();
    });
    links.append(link);
  }
}

function drawLibrary() {
  const query = $('content-search').value.trim().toLowerCase();
  const library = $('website-library');
  library.replaceChildren();
  for (const filter of $('content-filters').children) filter.setAttribute('aria-pressed', String(filter.dataset.category === category));
  for (const group of groups) {
    if (category !== 'all' && category !== group.id) continue;
    const indexes = group.indexes.filter(i => `${group.name} ${sections[i].name} ${sections[i].ja}`.toLowerCase().includes(query));
    if (!indexes.length) continue;
    const panel = element('section', undefined, 'website-group');
    const header = element('header', undefined, 'section-heading');
    const heading = element('div');
    heading.append(element('h2', group.name), element('p', group.caption, 'section-caption'));
    header.append(heading, element('p', String(indexes.length), 'count-pill'));
    header.classList.add('library-group-heading');
    const rows = element('div', undefined, 'website-items');
    for (const index of indexes) {
      const item = sections[index];
      const row = button('', () => {
        navigate({ section: item });
        $('document-title').focus();
      });
      row.className = 'website-item';
      row.dataset.section = item.id;
      row.setAttribute('aria-label', item.name);
      const title = element('span', item.name, 'website-item-title');
      const subtitle = element('small', item.ja);
      subtitle.lang = 'ja';
      title.append(subtitle);
      const arrow = element('span', '›', 'chevron');
      arrow.setAttribute('aria-hidden', 'true');
      row.append(title, arrow);
      rows.append(row);
    }
    panel.append(header, rows);
    library.append(panel);
  }
  $('content-search-empty').hidden = library.childElementCount > 0;
}

function showLibrary() {
  if (!activeSection) return;
  const previous = activeSection.id;
  navigate({ section: null });
  ($('website-library').querySelector(`[data-section="${previous}"]`) || $('content-search')).focus();
}

function checkFields(obj, fields) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new TypeError();
  if (Object.hasOwn(obj, 'visible') && typeof obj.visible !== 'boolean') throw new TypeError();
  for (const field of fields) {
    if (field.optional && !Object.hasOwn(obj, field.key)) continue;
    const value = obj[field.key];
    if (field.singular) {
      if (!Array.isArray(value)) throw new TypeError();
      for (const entry of value) checkFields(entry, field.fields);
    } else if (field.fields) checkFields(value, field.fields);
    else if (typeof value !== 'string') throw new TypeError();
  }
}

function blank(fields) {
  return Object.fromEntries(fields.filter(field => !field.optional).map(field => [field.key, field.singular ? [] : field.fields ? blank(field.fields) : '']));
}
function dirty(state) { return state.data && JSON.stringify(state.data) !== state.baseline; }
function changed(state) {
  state.notice = '';
  state.problem = null;
  update();
}
function renderField(parent, obj, field, state) {
  const label = element('label', undefined, 'edit-field');
  label.classList.toggle('field-wide', field.rows > 1 || /URL|link|path|title|heading/i.test(field.name));
  label.append(element('span', field.name, 'edit-label'));
  const input = element('textarea');
  input.id = `editor-field-${++fieldId}`;
  input.rows = field.rows;
  input.setAttribute('aria-label', field.name);
  if (field.name.includes('(legacy HTML)')) input.classList.add('markup-field');
  input.spellcheck = !/URL|link|path|HTML/i.test(field.name);
  input.lang = locale === 'ja' ? 'ja' : 'zh-CN';
  input.value = obj[field.key] ?? '';
  input.addEventListener('input', () => {
    if (field.optional && input.value === '') delete obj[field.key];
    else obj[field.key] = input.value;
    changed(state);
  });
  if (field.rows > 1) {
    const control = element('div', undefined, 'textarea-control');
    const grip = button('', () => {});
    grip.className = 'textarea-grip';
    grip.setAttribute('aria-label', `Resize ${field.name}`);
    grip.setAttribute('aria-controls', input.id);
    grip.title = 'Drag or use arrow keys to resize';
    let startY = 0, startHeight = 0;
    grip.addEventListener('pointerdown', event => {
      event.preventDefault();
      startY = event.clientY;
      startHeight = input.getBoundingClientRect().height;
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener('pointermove', event => {
      if (grip.hasPointerCapture(event.pointerId)) input.style.height = `${Math.min(700, Math.max(90, startHeight + event.clientY - startY))}px`;
    });
    grip.addEventListener('pointerup', event => { if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId); });
    grip.addEventListener('keydown', event => {
      const delta = {ArrowDown:24,ArrowRight:24,ArrowUp:-24,ArrowLeft:-24}[event.key];
      if (delta === undefined) return;
      event.preventDefault();
      const height = input.getBoundingClientRect().height;
      input.style.height = `${Math.min(700, Math.max(90, height + delta))}px`;
    });
    control.append(input, grip);
    label.append(control);
  } else label.append(input);
  parent.append(label);
}

function recordLink(name, record, className) {
  const link = element('a', name, className);
  link.href = viewURL({ record }).href;
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openRecord(record);
  });
  return link;
}

function externalLink(name, url) {
  const link = element('a', `${name} ↗`, 'button secondary reference-link');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function drawEditor() {
  const state = states[locale];
  const fields = $('fields');
  fields.replaceChildren();
  if (!state.data || !activeSection) return;
  const selected = activeSection;
  recordRoute = validRecordRoute(recordView(selected, state.data, recordRoute));
  const canonical = viewURL({ hash: location.hash });
  if (canonical.href !== location.href) history.replaceState(null, '', canonical);
  const anchor = publishedAnchors[selected.name];
  $('document-path').textContent = paths[locale];
  $('document-path').href = SOURCE_MAIN + paths[locale];
  $('section-title-text').textContent = selected.name;
  $('published-section').href = publicPage(locale) + (anchor ? `#${anchor}` : '');
  $('editor-description').textContent = sectionDescription(selected.id);
  renderEditor(fields, selected, state.data, recordRoute, {
    field: (parent, obj, field) => renderField(parent, obj, field, state),
    blank, button, link: recordLink, external: externalLink, navigate: openRecord, changed: () => changed(state),
  });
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
  $('save').textContent = state.busy ? `Saving ${labels[locale]}` : state.notice?.startsWith('Saved ') ? `Saved ${labels[locale]}` : `${live ? 'Save' : 'Save preview'} ${labels[locale]}`;
  $('save').disabled = Boolean(!dirty(state) || state.busy || state.conflict);
  $('save').setAttribute('aria-busy', String(state.busy));
  const hasDraft = Boolean(dirty(state));
  const record = state.data && activeSection ? recordView(activeSection, state.data, recordRoute) : null;
  const editableView = activeSection && (!record || record.index >= 0 || record.kind === 'events');
  const saveActions = $('save-actions');
  saveActions.hidden = !state.data || (!editableView && !hasDraft);
  saveActions.toggleAttribute('data-draft', hasDraft);
  $('save-summary').textContent = state.problem ? 'Save needs attention' : state.conflict ? 'Save conflict' : state.busy ? 'Saving changes' : dirty(state) ? `${labels[locale]} has unsaved changes` : state.notice?.startsWith('Saved ') ? 'Changes saved' : 'No unsaved changes';
  $('save-note').textContent = state.problem?.message || (state.conflict ? 'Load the latest version and review your draft before retrying.' : state.busy ? `Writing ${labels[locale]} to GitHub…` : state.notice || (live ? 'Save to publish. Hidden items are still in the public repository.' : 'Preview only · no files are changed.'));
  $('save-actions').toggleAttribute('data-error', Boolean(state.problem || state.conflict));
  $('locale-panel').setAttribute('aria-labelledby', `tab-${locale}`);
  $('locale-panel').hidden = !state.data;
  const documentOpen = Boolean(activeSection && state.data);
  $('website-overview-heading').hidden = documentOpen;
  $('website-intro').hidden = documentOpen;
  $('site-crumb').href = $('view-site').href = publicPage(locale);
  $('section-crumb').hidden = $('section-divider').hidden = !documentOpen;
  $('section-crumb').textContent = documentOpen ? activeSection.name : '';
  if (documentOpen) $('studio-crumb').removeAttribute('aria-current');
  else $('studio-crumb').setAttribute('aria-current', 'page');
  $('website-browser').hidden = documentOpen;
  $('website-document').hidden = !documentOpen;
  if (documentOpen) $('nav-website').removeAttribute('aria-current');
  else $('nav-website').setAttribute('aria-current', 'page');
  drawSectionLinks();
  const libraryURL = viewURL({ section: null });
  for (const link of document.querySelectorAll('[data-library]')) {
    link.href = link.id === 'nav-website' ? viewURL({ section: null, group: 'all', query: '' }).href : libraryURL.href;
  }
  $('sign-in').href = location.href;
  $('status').textContent = state.problem?.message || (state.loading ? `Loading ${labels[locale]}…` : state.busy ? 'Working…' : state.notice ||
    (state.conflict ? 'Conflict: your draft is still here.' : dirty(state) ? `${labels[locale]} has unsaved changes.` : 'No unsaved changes.'));
  $('status').toggleAttribute('data-error', Boolean(state.problem || state.conflict));
  if (state.data && !state.problem && !state.conflict && !state.notice && !state.busy) $('status').textContent = '';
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
    if (encoder.encode(text).length > MAX_BYTES) throw error('The document must be at most 1 MiB in UTF-8.');
    if (live) {
      const result = await request(`${SAVE_API}?id=${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, revision: state.revision }) });
      if (result.id !== id || typeof result.revision !== 'string' || !result.revision.startsWith(`${id}:`) ||
          !isOid(result.revision.slice(id.length + 1)) || !isOid(result.commit)) throw error('Unexpected save response. Check the latest version before retrying.');
      state.revision = result.revision;
      state.notice = `Saved ${labels[id]} to GitHub / main · ${result.commit.slice(0, 7)}. Static build runs separately.`;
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
  state.latest = null;
  update();
  try {
    const latest = await read(id, 'reload');
    if (latest.revision === state.revision) {
      state.conflict = false;
      state.notice = 'GitHub Raw returned the same version. You can retry; if it still conflicts, wait and check again.';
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
  (activeSection ? $('document-title') : $('content-search')).focus();
});
$('retry').addEventListener('click', () => select(locale));
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => navigate({ lang: tab.dataset.locale }));
  tab.addEventListener('keydown', event => {
    const next = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].focus();
    navigate({ lang: tabs[next].dataset.locale });
  });
}
window.addEventListener('beforeunload', event => {
  if (Object.values(states).some(state => dirty(state) || state.busy)) { event.preventDefault(); event.returnValue = ''; }
});

if (live || loopback) {
  $('mode').textContent = live ? 'Live · Cloudflare Access' : 'Local preview · no server writes';
  $('destination').textContent = live ? 'GitHub / main · Saves go straight to the public repository.' : 'Edits stay in this tab. Refresh to restore the source.';
  $('access-note').textContent = live ? 'Cloudflare Access' : 'Local preview';
  $('toolbar').hidden = false;
  mountCustomScrollbar(document.documentElement,$('page-scrollbar'),'y',true,document.body);
  mountCustomScrollbar($('sidebar-scrollport'),$('sidebar-scrollbar'),'y',false,$('section-links'));
  mountCustomScrollbar($('section-links'),$('section-scrollbar'),'x');
  $('nav-website').hidden = false;
  $('section-navigation').hidden = false;
  $('website-back').addEventListener('click', showLibrary);
  for (const link of document.querySelectorAll('[data-library]')) {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (link.id === 'nav-website') {
        category = 'all';
        $('content-search').value = '';
        navigate({ section: null, group: 'all', query: '' });
      } else {
        showLibrary();
      }
      $('studio-title').focus();
      $('website-overview-heading').scrollIntoView({ block: 'start' });
    });
  }
  $('content-search').addEventListener('input', () => {
    const input = $('content-search');
    if (input.value.length > input.maxLength) input.value = input.value.slice(0, input.maxLength);
    $('search-clear').hidden = !input.value;
    const url = viewURL({ hash: location.hash });
    // Keep typing out of the Back/Forward history.
    if (url.href !== location.href) history.replaceState(null, '', url);
    drawLibrary();
    update();
  });
  for (const { id, name } of [{ id: 'all', name: 'All' }, ...groups]) {
    const filter = button(name, () => navigate({ group: id }));
    filter.dataset.category = id;
    $('content-filters').append(filter);
  }
  $('search-clear').addEventListener('click', () => {
    $('content-search').value = '';
    $('content-search').dispatchEvent(new Event('input', { bubbles: true }));
    $('content-search').focus();
  });
  window.addEventListener('popstate', restoreView);
  restoreView();
} else {
  $('status').textContent = 'This editor runs on the configured staff origin or in a loopback preview.';
}
