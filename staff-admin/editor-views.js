const site = new URL('https://iamcheyan.com/');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const labels = {
  about: 'Edit the short introduction and the longer biography shown on the homepage.',
  titles: 'Manage the browser title and the headings that organize the homepage.',
  contact: 'Update the labels and destinations for the two public contact channels.',
  video: 'Update the documentary heading and the description of its cover image.',
  resume: 'Edit the label for the existing résumé link. The PDF is managed separately.',
  'github-link': 'Choose which repository the homepage links to and how the link is labeled.',
  'web-projects': 'Browse the portfolio in homepage order. Open a project to edit its details or move it in the list.',
  books: 'A shelf of published work. Open a book to edit its cover, publication details and links.',
  'other-projects': 'Credits describe your role; gallery images are maintained as a separate list.',
  'media-events': 'Browse media coverage and appearances by year. Open a year to see its timeline.',
  footer: 'Update the small print and optional links at the bottom of the homepage.',
};
export const sectionDescription = id => labels[id];

function visibilityControl(entry, name, ctx, blocked = () => '') {
  const control = el('label', 'visibility-control');
  const input = el('input', 'visibility-switch');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', `Show on website: ${name}`);
  const status = el('span', 'visibility-status');
  status.setAttribute('aria-live', 'polite');
  const reflect = () => {
    input.checked = entry.visible !== false;
    const reason = blocked();
    status.textContent = !input.checked ? 'Hidden' : reason || 'Shown';
    control.toggleAttribute('data-hidden', !input.checked || Boolean(reason));
  };
  ctx.visibilityListeners.push(reflect);
  input.addEventListener('change', () => {
    // The default is represented by an omitted field, keeping old documents unchanged.
    if (input.checked) delete entry.visible;
    else entry.visible = false;
    ctx.changed();
    ctx.visibilityListeners.forEach(listener => listener());
  });
  reflect();
  control.append(input, status);
  return control;
}

function galleryBlocked(data, entry) {
  const alt = entry.alt?.trim();
  const byTitle = alt ? data.projects.list.filter(credit => credit.title?.trim() === alt) : [];
  const link = entry.link?.trim();
  const matches = byTitle.length ? byTitle : link && link !== '#' ? data.projects.list.filter(credit => credit.link?.trim() === link) : [];
  return matches.length && matches.every(credit => credit.visible === false) ? 'Hidden by credit' : '';
}

function stripMarkup(text = '') {
  return text.replace(/<\/?(?:p|br|b|h4|section|a)\b[^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
}

function imageURL(value) {
  if (!value || /[\\\s\u0000-\u001f]/u.test(value)) return null;
  try {
    const url = new URL(value, site);
    // Only show existing site images. Editing a URL must not fetch a third-party tracker.
    if (url.origin === site.origin && !url.username && !url.password && !url.search && !url.hash && url.pathname.startsWith('/static/')) return url.href;
  } catch { /* No inline preview for unsupported paths. */ }
  return null;
}

function image(value, variant) {
  const frame = el('span', `catalog-image ${variant || ''}`);
  const src = imageURL(value);
  if (src) {
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = src;
    frame.append(img);
  }
  return frame;
}

// The JSON has no record IDs. These are one-based positions within a locale and list.
function at(value, list) {
  if (!list || !/^[1-9]\d{0,8}$/.test(value ?? '')) return -1;
  const index = Number(value) - 1;
  return index < list.length ? index : -1;
}

export function recordView(section, data, route) {
  const [first] = section.fields;
  const base = (field, list, kind) => ({ field, list, kind, index: at(route.item, list) });
  switch (section.id) {
    case 'web-projects': return base(first, data.web_project_list, 'web');
    case 'books': return base(first.fields[0], data.books.list, 'books');
    case 'other-projects': return route.collection === 'images'
      ? base(first.fields[1], data.projects.imgs, 'images') : base(first.fields[0], data.projects.list, 'credits');
    case 'media-events': {
      const years = data.events.years;
      const yearField = first.fields[0];
      const year = at(route.year, years);
      return year < 0 ? base(yearField, years, 'years') : {
        ...base(yearField.fields[1], years[year].items, 'events'), year, years, yearField,
      };
    }
    default: return null;
  }
}

export function validRecordRoute(view) {
  if (!view) return {};
  if (view.kind === 'years') return {};
  return {
    ...(view.kind === 'images' && { collection: 'images' }),
    ...(view.kind === 'events' && { year: String(view.year + 1) }),
    ...(view.index >= 0 && { item: String(view.index + 1) }),
  };
}

function appendPanel(target, title, description, fields, ctx) {
  const panel = el('section', 'field-section');
  const header = el('div', 'field-section-heading');
  header.append(el('h3', '', title));
  if (description) header.append(el('p', 'section-caption', description));
  const grid = el('div', 'field-grid');
  for (const [obj, field] of fields) ctx.field(grid, obj, field);
  panel.append(header, grid);
  target.append(panel);
}

function renderSettings(target, section, data, ctx) {
  const fields = section.fields.flatMap(field => field.fields ? field.fields.map(child => [data[field.key], child]) : [[data, field]]);
  const take = (...keys) => keys.map(key => fields.find(([, field]) => field.key === key));
  const panel = (title, copy, ...keys) => appendPanel(target, title, copy, take(...keys), ctx);
  switch (section.id) {
    case 'about': {
      const profile = el('div', 'profile-context');
      const identity = el('div', 'profile-identity');
      identity.append(el('p', 'section-caption', 'Personal profile'), el('h3', '', data.about.title || 'Profile'), el('p', 'section-caption', data.about.subtitle));
      profile.append(image('static/che.png', 'profile-image'), identity);
      target.append(profile);
      panel('Profile summary', 'The short introduction and page metadata.', 'title', 'subtitle', 'desc');
      panel('Homepage biography', 'These two fields use the site’s existing HTML format.', 'me_title', 'me_content');
      break;
    }
    case 'titles':
      panel('Site identity', 'The title shown in the browser tab.', 'site_title');
      panel('Profile & contact', '', 'about_title', 'contact_title');
      panel('Portfolio & coverage', '', 'projects_books_title', 'books_title', 'projects_title', 'events_title');
      break;
    case 'contact':
      panel('Social profile', 'The public social link and its display text.', 'twitter_label', 'twitter', 'twitter_link');
      panel('Email', 'The address visitors see and the link they open.', 'email_label', 'email', 'email_link');
      break;
    case 'video': {
      const preview = el('div', 'video-context');
      preview.append(image('static/video.png', 'video-image'));
      const copy = el('div', 'video-copy');
      copy.append(el('h3', '', stripMarkup(data.video.title) || 'Documentary'), el('p', 'section-caption', data.video.alt || 'Current documentary cover'));
      preview.append(copy, visibilityControl(data.video, 'Documentary', ctx));
      target.append(preview);
      panel('Title & accessibility', 'Describe the existing cover for readers who cannot see it.', 'title', 'alt');
      break;
    }
    case 'resume':
      panel('Download label', 'Change only the text of the existing download button.', 'resume_download_text');
      target.append(ctx.external('Open current PDF', new URL('resume.pdf', site).href));
      break;
    case 'github-link':
      panel('Repository link', 'Use a display label and the full destination URL.', 'github_project_link', 'github_project_url');
      break;
    case 'footer':
      panel('Copyright line', 'Edit the existing markup. Keep the year placeholder if you want it to update automatically.', 'icp');
      panel('Supplementary links', 'Optional legacy HTML. Leave empty to keep the built-in links.', 'links');
      break;
  }
}

function metadata(entry, kind) {
  switch (kind) {
    case 'web': return [stripMarkup(entry.extra), displayDestination(entry.link)];
    case 'books': return [[entry.publisher, entry.date].filter(Boolean).join(' · '), entry.isbn && `ISBN ${entry.isbn}`];
    case 'credits': return [[entry.year, entry.role].filter(Boolean).join(' · '), entry.info];
    case 'images': return [entry.alt, entry.img];
    case 'years': return [`${entry.items.length} ${entry.items.length === 1 ? 'event' : 'events'}`, ''];
    case 'events': return ['', stripMarkup(entry.caption)];
  }
}

function displayDestination(value) {
  if (!value || value === '#') return '';
  try { return new URL(value, site).hostname; } catch { return ''; }
}

function recordName(entry, field) {
  return entry[field.labelKey]?.trim() || `Untitled ${field.singular}`;
}

function blockedByParent(view, ctx, entry) {
  if (view.kind === 'images') return galleryBlocked(ctx.data, entry);
  if (view.kind === 'events' && view.years[view.year].visible === false) return 'Hidden by year';
  return '';
}

function catalog(target, view, ctx, routeFor) {
  const { field, list, kind } = view;
  const wrapper = el('section', `catalog catalog-${kind}`);
  const top = el('div', 'catalog-heading');
  const caption = el('div', 'catalog-caption');
  const title = el('h3', '', `${kind === 'events' ? recordName(view.years[view.year], view.yearField) : field.name} (${list.length})`);
  title.tabIndex = -1;
  caption.append(title);
  const instructions = { web: 'Homepage order', books: 'Publication inventory', credits: 'Project credits', images: 'Homepage gallery', years: 'Media archive', events: 'Media timeline' };
  caption.append(el('p', 'section-caption', instructions[kind]));
  const add = ctx.button(`Add ${field.singular}`, () => {
    list.push(ctx.blank(field.fields));
    ctx.changed();
    ctx.navigate(routeFor(list.length - 1));
  });
  add.className = 'button secondary';
  top.append(caption, add);
  wrapper.append(top);
  if (!list.length) wrapper.append(el('p', 'catalog-empty', `No ${field.name.toLowerCase()} yet.`));
  const rows = el('ul', 'catalog-list');
  list.forEach((entry, i) => {
    const row = el('li', 'catalog-entry');
    const name = recordName(entry, field);
    const open = ctx.link(name, routeFor(i), 'catalog-link');
    open.setAttribute('aria-label', name);
    open.replaceChildren();
    if (['web', 'books', 'images'].includes(kind)) open.append(image(entry.img, kind));
    if (kind === 'credits') open.append(el('span', 'catalog-index', String(i + 1).padStart(2, '0')));
    if (kind === 'events') open.append(el('span', 'catalog-date', entry.date || 'Undated'));
    const copy = el('span', 'catalog-copy');
    copy.append(el('strong', 'catalog-name', name));
    const [primary, secondary] = metadata(entry, kind);
    if (primary) copy.append(el('span', 'catalog-meta', primary));
    if (secondary) copy.append(el('span', 'catalog-meta catalog-secondary', secondary));
    const arrow = el('span', 'chevron', '›');
    arrow.setAttribute('aria-hidden', 'true');
    open.append(copy, arrow);
    row.append(open, visibilityControl(entry, name, ctx, () => blockedByParent(view, ctx, entry)));
    rows.append(row);
  });
  wrapper.append(rows);
  target.append(wrapper);
}

function actions(target, view, ctx, routeFor, backRoute) {
  const { field, list, index } = view;
  const bar = el('div', 'record-actions');
  bar.append(el('span', 'record-position', `Position ${index + 1} of ${list.length}`));
  const move = delta => {
    [list[index], list[index + delta]] = [list[index + delta], list[index]];
    ctx.changed();
    ctx.navigate(routeFor(index + delta), true);
  };
  const up = ctx.button('Move up', () => move(-1));
  const down = ctx.button('Move down', () => move(1));
  up.disabled = index === 0;
  down.disabled = index === list.length - 1;
  const remove = ctx.button(`Remove ${field.singular}`, () => {
    const confirm = el('div', 'record-confirm');
    const cancel = ctx.button('Cancel', () => { confirm.remove(); remove.hidden = false; remove.focus(); });
    const apply = ctx.button('Remove', () => {
      list.splice(index, 1);
      ctx.changed();
      ctx.navigate(backRoute, true);
    });
    apply.classList.add('danger');
    confirm.append(el('p', '', field.singular === 'year' ? 'Remove this year and all its events from the draft?' : `Remove this ${field.singular} from the draft?`), cancel, apply);
    bar.append(confirm);
    remove.hidden = true;
    cancel.focus();
  });
  remove.classList.add('danger');
  bar.append(up, down, remove);
  target.append(bar);
}

function recordEditor(target, view, ctx, routeFor, backRoute) {
  const { field, list, index, kind } = view;
  const entry = list[index];
  const back = ctx.link('Back to records', backRoute, 'back record-back');
  const heading = el('div', 'record-heading');
  const title = el('h3', 'record-title', recordName(entry, field));
  title.tabIndex = -1;
  heading.append(title, visibilityControl(entry, recordName(entry, field), ctx, () => blockedByParent(view, ctx, entry)));
  if (['web', 'books', 'images'].includes(kind)) heading.prepend(image(entry.img, kind));
  if (kind === 'events') {
    if (imageURL(entry.photo)) heading.prepend(image(entry.photo, 'images'));
    if (entry.date) heading.append(el('span', 'catalog-date', entry.date));
  }
  target.append(back, heading);
  const panels = el('div', 'record-fields');
  const take = (...keys) => keys.map(key => [entry, field.fields.find(child => child.key === key)]);
  const panel = (title, copy, ...keys) => appendPanel(panels, title, copy, take(...keys), ctx);
  if (kind === 'web') {
    panel('Project identity', '', 'title', 'link');
    panel('Public presentation', 'The description uses the existing homepage HTML format.', 'img', 'extra');
  } else if (kind === 'books') {
    panel('Publication details', '', 'title', 'publisher', 'date', 'isbn');
    panel('Cover & book page', 'The extra notes use the existing homepage HTML format.', 'img', 'link', 'extra');
  } else if (kind === 'events') {
    panel('Event details', '', 'text', 'date', 'link');
    panel('Photo & caption', 'Both fields are optional.', 'photo', 'caption');
  } else if (kind === 'credits') {
    panel('Project credit', '', 'title', 'year', 'role', 'link', 'info');
  } else {
    panel('Gallery image', '', 'title', 'img', 'alt', 'link');
  }
  panels.addEventListener('input', () => {
    title.textContent = recordName(entry, field);
    heading.querySelector('[role="switch"]').setAttribute('aria-label', `Show on website: ${title.textContent}`);
    ctx.visibilityListeners.forEach(listener => listener());
  });
  target.append(panels);
  actions(target, view, ctx, routeFor, backRoute);
}

export function renderEditor(target, section, data, route, handlers) {
  const ctx = { ...handlers, data, visibilityListeners: [] };
  const view = recordView(section, data, route);
  if (!view) return renderSettings(target, section, data, ctx);
  if (view.kind === 'years') return catalog(target, view, ctx, i => ({ year: String(i + 1) }));
  const baseRoute = validRecordRoute({ ...view, index: -1 });
  const routeFor = i => ({ ...baseRoute, item: String(i + 1) });
  if (view.index >= 0) return recordEditor(target, view, ctx, routeFor, baseRoute);
  if (view.kind === 'events') {
    target.append(ctx.link('Back to years', {}, 'back record-back'));
    const yearView = { field: view.yearField, list: view.years, index: view.year };
    catalog(target, view, ctx, routeFor);
    const year = view.years[view.year];
    appendPanel(target, 'Archive year', '', [[year, view.yearField.fields[0]]], ctx);
    const yearVisibility = visibilityControl(year, recordName(year, view.yearField), ctx);
    yearVisibility.classList.add('year-visibility');
    target.append(yearVisibility);
    actions(target, yearView, ctx, i => ({ year: String(i + 1) }), {});
    return;
  }
  if (section.id === 'other-projects') {
    // The credits and gallery are independent in the published JSON.
    const credits = recordView(section, data, {});
    const gallery = recordView(section, data, { collection: 'images' });
    if (view.kind === 'images') {
      target.append(ctx.link('Back to project credits', {}, 'back record-back'));
      catalog(target, gallery, ctx, i => ({ collection: 'images', item: String(i + 1) }));
    } else {
      catalog(target, credits, ctx, i => ({ item: String(i + 1) }));
      catalog(target, gallery, ctx, i => ({ collection: 'images', item: String(i + 1) }));
    }
    return;
  }
  catalog(target, view, ctx, routeFor);
}
