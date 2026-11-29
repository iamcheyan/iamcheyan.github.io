export const DOCUMENTS = Object.freeze({ ja: 'data/content_jp.json', 'zh-cn': 'data/content_zh.json' });
export const MAX_BYTES = 1024 * 1024;
export const encoder = new TextEncoder();

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const tooLarge = () => new ApiError(413, 'too_large', 'The document must be at most 1 MiB in UTF-8.');
const badJson = () => new ApiError(400, 'invalid_json', 'Expected valid JSON without duplicate or reserved keys.');

// Validate syntax with the native parser, then inspect every decoded object key
// before returning the value. A reviver alone cannot see duplicate keys.
export function parseStrict(text) {
  try {
    const value = JSON.parse(text);
    const next = /[ \t\r\n]*("(?:[^"\\]|\\[\s\S])*"|[{}\[\],:]|[^ \t\r\n{}\[\],:"]+)/y;
    const token = () => next.exec(text)?.[1];
    function scan(first, depth) {
      if (depth > 24) throw badJson();
      if (first === '{') {
        const seen = new Set();
        for (let key = token(); key !== '}'; key = token()) {
          const decoded = JSON.parse(key);
          if (seen.has(decoded) || ['__proto__', 'constructor', 'prototype'].includes(decoded)) throw badJson();
          seen.add(decoded);
          token(); // colon
          scan(token(), depth + 1);
          if (token() === '}') break;
        }
      } else if (first === '[') {
        for (let item = token(); item !== ']'; item = token()) {
          scan(item, depth + 1);
          if (token() === ']') break;
        }
      }
    }
    scan(token(), 0);
    return value;
  } catch {
    throw badJson();
  }
}

// JSON escaping can expand one document byte into up to six request bytes.
export async function readEnvelope(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new ApiError(415, 'content_type', 'Expected application/json.');
  }
  const max = 6 * MAX_BYTES + 512;
  if (Number(request.headers.get('content-length')) > max) throw tooLarge();
  if (!request.body) throw badJson();
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let length = 0;
  const parts = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) throw tooLarge();
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error instanceof ApiError ? error : badJson();
  } finally {
    reader.releaseLock();
  }
  return parseStrict(parts.join(''));
}

const T = 'text', H = 'markup', L = 'link', M = 'image', E = 'emailLink', F = 'footer';
const optional = (type) => ({ optional: type });
const visible = optional('boolean');
// Missing visibility means shown. Locale is represented by the document ID.
const schema = {
  site_title: T,
  about: { title: T, subtitle: T, desc: T, me_title: H, me_content: H },
  titles: { about_title: T, contact_title: H, projects_books_title: H, books_title: H, projects_title: H, events_title: H },
  contact: { twitter_label: T, twitter: T, twitter_link: L, email_label: T, email: T, email_link: E },
  video: { title: H, alt: T, visible },
  resume_download_text: T,
  github_project_link: T,
  github_project_url: L,
  books: { list: [{ title: T, publisher: T, isbn: T, date: T, link: L, img: M, extra: H, visible }] },
  web_project_list: [{ title: T, img: M, link: L, extra: H, visible }],
  projects: { list: [{ year: T, title: T, link: L, info: T, role: T, visible }], imgs: [{ img: M, link: L, alt: T, title: T, visible }] },
  events: { years: [{ year: T, visible, items: [{ text: T, date: T, link: optional(L), photo: optional(M), caption: optional(T), visible }] }] },
  footer: { links: H, icp: F },
};

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function httpUrl(value) {
  if (!/^https?:\/\//i.test(value)) return false;
  try { return Boolean(new URL(value).hostname); } catch { return false; }
}

function validUrl(value, type) {
  if (!value || value === '#') return true;
  if (/[\s<>"`]/u.test(value)) return false;
  if (httpUrl(value)) return true;
  if (type === E) return /^mailto:[^:]+$/i.test(value);
  return /^(?:\/(?!\/)|(?:app|static)\/|#[^#])/.test(value);
}

// The Python renderer intentionally emits these legacy fields as HTML. Accept
// only the observed inert tags/attributes, not general HTML or new scripts.
const footerYear = '<script>document.write(new Date().getFullYear())</script>';
const tag = /<(?:\/?(?:p|b|h4)|br\s*\/?|section id="(?:profile|skills)"|\/section|\/a|a href="(https?:\/\/[^"<>\s]+)"(?: target="_blank")?)>/iy;
function validMarkup(value) {
  for (let offset = value.indexOf('<'); offset !== -1; offset = value.indexOf('<', tag.lastIndex)) {
    tag.lastIndex = offset;
    const match = tag.exec(value);
    // Entity references in hrefs would be decoded again by the public renderer.
    if (!match || (match[1] && (!httpUrl(match[1]) || /&(?:#|[a-z]+;)/i.test(match[1])))) return false;
  }
  return true;
}

function check(value, shape, path) {
  const invalid = (detail) => { throw new ApiError(400, 'invalid_document', `${path}: ${detail}`); };
  if (shape === 'boolean') {
    if (typeof value !== 'boolean') invalid('expected true or false.');
  } else if (typeof shape === 'string') {
    if (typeof value !== 'string') invalid('expected text.');
    // Python's regex substitution treats backslashes as replacement escapes.
    if (!value.isWellFormed() || /[\\\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) invalid('contains unsupported characters.');
    if ([L, M, E].includes(shape) && !validUrl(value, shape)) invalid('use an HTTP(S) URL or a supported site path.');
    if (shape === H || shape === F) {
      const markup = shape === F ? value.replace(footerYear, '') : value;
      if (!validMarkup(markup)) invalid('contains unsupported legacy markup.');
    }
  } else if (Array.isArray(shape)) {
    if (!Array.isArray(value)) invalid('expected a list.');
    value.forEach((item, i) => check(item, shape[0], `${path}[${i + 1}]`));
  } else {
    if (!isRecord(value) || Object.keys(value).some(key => !Object.hasOwn(shape, key))) invalid('contains unexpected fields or is not an object.');
    for (const [key, field] of Object.entries(shape)) {
      const optionalType = field?.optional;
      if (optionalType && !Object.hasOwn(value, key)) continue;
      check(value[key], optionalType ?? field, `${path}.${key}`);
    }
  }
}

export function validateDocument(text) {
  if (typeof text !== 'string') throw badJson();
  if (text.length > MAX_BYTES || encoder.encode(text).length > MAX_BYTES) throw tooLarge();
  const value = parseStrict(text);
  check(value, schema, 'Content');
  return value;
}
