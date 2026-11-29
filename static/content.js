/* Refresh the homepage from published JSON; never show stale visibility-controlled sections. */
(() => {
    'use strict';

    const root = document.documentElement;
    const japanese = root.lang.toLowerCase() === 'ja';
    const filename = japanese ? 'content_jp.json' : 'content_zh.json';
    const source = 'https://raw.githubusercontent.com/iamcheyan/iamcheyan.github.io/main/data/' + filename;
    const parser = new DOMParser();
    const get = id => document.getElementById(id);
    const text = value => {
        if (typeof value !== 'string') throw new TypeError('Expected text');
        return value;
    };

    function node(tag, attributes = {}, ...children) {
        const element = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes)) {
            if (value !== null) element.setAttribute(name, value);
        }
        element.append(...children);
        return element;
    }

    function url(value, options = {}) {
        value = text(value);
        if (value === '#') return options.image ? null : value;
        if (!value || /[\s<>"`\\\u0000-\u001f\u007f]/u.test(value)) return null;
        if (options.email && /^mailto:[^:]+$/i.test(value)) return value;
        if (!/^(?:https?:\/\/|\/(?!\/)|(?:static|app)\/|#)/i.test(value)) return null;
        try {
            const parsed = new URL(value, window.location.href);
            return ['https:', 'http:'].includes(parsed.protocol) ? value : null;
        } catch { return null; }
    }

    const yearToken = '<script>document.write(new Date().getFullYear())</script>';
    // This exact historical fixture contains an ICP link that was never rendered
    // by the static site. Preserve the built footer until this field is edited.
    const historicalFooter = '© 2010 - ' + yearToken + '&nbsp;<a href="http://iamcheyan.com/">Cheyan</a> All Rights Reserved&nbsp;<a href="https://beian.miit.gov.cn/" target="_blank">京ICP备19045254号-1</a>';
    const permittedTag = /<(?:\/?(?:p|b|h4|section|a)|br\s*\/?|section id="(?:profile|skills)"|a href="https?:\/\/[^"<>\s]+"(?: target="_blank")?)>/i;
    const permittedElements = new Set(['p', 'b', 'h4', 'section', 'a', 'br']);

    function markup(value, footer = false) {
        let html = text(value);
        if (footer) html = html.replace(yearToken, String(new Date().getFullYear()));
        // Reject other tags or attributes before the browser parses anything.
        // Use a sliced match so malformed input cannot leave a sticky regexp
        // at the same offset and loop forever.
        for (let offset = html.indexOf('<'); offset !== -1; offset = html.indexOf('<', offset + 1)) {
            if (!permittedTag.test(html.slice(offset))) throw new TypeError('Unsupported legacy markup');
        }
        // Match the whitespace in the shipped, minified static HTML.
        html = html.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').replace(/[\n\r\t]/g, '');
        const fragment = document.createDocumentFragment();
        function copy(source, target) {
            for (const child of source.childNodes) {
                if (child.nodeType === Node.TEXT_NODE) target.append(child.data);
                else if (child.nodeType === Node.ELEMENT_NODE && permittedElements.has(child.localName)) {
                    const safe = node(child.localName);
                    if (child.localName === 'a' && child.hasAttribute('href')) {
                        const href = url(child.getAttribute('href'));
                        if (href) safe.setAttribute('href', href);
                        if (child.getAttribute('target') === '_blank') {
                            safe.target = '_blank';
                            safe.rel = 'noopener';
                        }
                    }
                    if (child.localName === 'section' && ['profile', 'skills'].includes(child.id)) safe.id = child.id;
                    target.append(safe);
                    copy(child, safe);
                }
            }
        }
        copy(parser.parseFromString('<!doctype html><body>' + html, 'text/html').body, fragment);
        return fragment;
    }

    function link(value, attrs, ...children) {
        return node('a', { href: url(value), target: '_blank', rel: 'noopener', ...attrs }, ...children);
    }

    function card(item, book = false) {
        const title = text(item.title);
        const cover = node('img', { src: url(item.img, { image: true }), class: 'img-responsive center-block', alt: title });
        const details = node('span', { class: 'link' });
        if (book) details.append(text(item.publisher), node('br'), 'ISBN: ' + text(item.isbn), node('br'), '出版时间：' + text(item.date), node('br'));
        details.append(markup(item.extra));
        return node('div', { class: 'b' }, link(item.link, { class: 'img', title }, cover),
            node('div', { class: 'i' }, node('h5', {}, link(item.link, { title }, title)), details));
    }

    function project(item) {
        const title = text(item.title);
        const name = text(item.year) + '\u00a0\u00a0' + title;
        return node('li', { class: 'l link' }, node('span', { class: 'w0' }, item.link ? link(item.link, { title }, name) : name),
            node('i', {}, node('span', { class: 'w1' }, text(item.info)), node('span', { class: 'w2' }, text(item.role))));
    }

    function projectImage(item) {
        return node('li', {}, link(item.link, {}, node('img', {
            class: 'img', src: url(item.img, { image: true }), alt: text(item.alt), title: text(item.title),
        })));
    }

    function eventRow(item) {
        const title = text(item.text);
        const date = text(item.date);
        const row = node('li');
        const photo = item.photo ? url(item.photo, { image: true }) : null;
        if (photo && item.caption) {
            const caption = text(item.caption);
            row.append(node('figure', {
                class: 'event-photo-figure', role: 'button', tabindex: '0', 'data-photo': photo,
                'data-caption': caption, 'data-title': title, 'data-date': date,
            }, node('img', { class: 'event-photo-img', src: photo, alt: caption }),
            node('figcaption', { class: 'event-photo-caption' }, caption)));
        }
        row.append(item.link ? link(item.link, {}, title) : title, `（${date}）`);
        return row;
    }

    const isShown = item => item.visible !== false;
    function isGalleryShown(image, credits) {
        if (!isShown(image)) return false;
        // Existing gallery alt text identifies the work even when credits share a URL.
        const alt = image.alt?.trim();
        const byTitle = alt ? credits.filter(credit => credit.title?.trim() === alt) : [];
        const link = image.link?.trim();
        const matches = byTitle.length ? byTitle : link && link !== '#' ? credits.filter(credit => credit.link?.trim() === link) : [];
        return !matches.length || matches.some(isShown);
    }

    function eventYears(years) {
        return years.filter(isShown).flatMap(group => {
            const items = group.items.filter(isShown).sort((a, b) => Number(Boolean(b.photo)) - Number(Boolean(a.photo)));
            if (!items.length) return [];
            const list = node('ul', { class: 'link' });
            list.append(...items.map(eventRow));
            return [node('h5', {}, text(group.year)), list];
        });
    }

    function render(data) {
        const { about, titles, contact, video, books, projects, events, footer } = data;
        const title = text(data.site_title);
        const web = data.web_project_list.filter(isShown);
        const publications = books.list.filter(isShown);
        const credits = projects.list.filter(isShown);
        const images = projects.imgs.filter(item => isGalleryShown(item, projects.list));
        const timeline = eventYears(events.years);
        // Construct all replacement nodes before touching the existing content.
        const replacements = {
            'about-me-title': [markup(about.me_title)],
            'about-me-content': [markup(about.me_content)],
            'contact-title': [markup(titles.contact_title)],
            'projects-books-title': [markup(titles.projects_books_title)],
            'books-title': [markup(titles.books_title)],
            'projects-title': [markup(titles.projects_title)],
            'events-title': [markup(titles.events_title)],
            'video-title': [markup(video.title)],
            'contact-twitter-label': [text(contact.twitter_label)],
            'contact-twitter': [text(contact.twitter)],
            'contact-email-label': [text(contact.email_label)],
            'contact-email': [text(contact.email)],
            'resume-download-btn': [text(data.resume_download_text)],
            'github-project-link': [text(data.github_project_link)],
            'web-project-items': web.map(item => card(item)),
            'project-items': publications.map(item => card(item, true)),
            'books-platforms': [text(books.platforms ?? '')],
            'projects-list': credits.map(project),
            'projects-img-list': images.map(projectImage),
            'events-list': timeline,
        };
        if (text(footer.links)) replacements['footer-links'] = [markup(footer.links)];
        if (text(footer.icp) !== historicalFooter) replacements['footer-copyright'] = [markup(footer.icp, true)];
        const attributes = [
            ['video-alt', 'alt', text(video.alt)],
            ['contact-twitter', 'href', url(contact.twitter_link)],
            ['contact-email', 'href', url(contact.email_link, { email: true })],
            ['github-project-link', 'href', url(data.github_project_url)],
        ];
        for (const [id, children] of Object.entries(replacements)) get(id).replaceChildren(...children);
        for (const [id, name, value] of attributes) {
            if (value === null) get(id).removeAttribute(name);
            else get(id).setAttribute(name, value);
        }
        get('video-title').closest('[data-live-visibility]').hidden = !isShown(video);
        get('web-project-list').hidden = !web.length;
        get('book-list').hidden = !publications.length;
        get('other-projects-section').hidden = !credits.length && !images.length;
        get('events-section').hidden = !timeline.length;
        document.title = title;
    }

    async function refresh() {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
            const response = await fetch(source, { credentials: 'omit', redirect: 'error', signal: controller.signal });
            if (!response.ok) throw new Error('Could not read content');
            render(await response.json());
            root.dataset.contentState = 'ready';
        } catch {
            const status = get('content-status');
            status.textContent = japanese
                ? '最新の内容を読み込めませんでした。作品・出版物・メディア情報を表示するには再読み込みしてください。'
                : '无法加载最新内容。请刷新页面查看作品、出版物和媒体信息。';
            status.hidden = false;
            root.dataset.contentState = 'fallback';
        } finally {
            clearTimeout(timeout);
        }
    }

    refresh();
})();
