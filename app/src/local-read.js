'use strict';
/**
 * Two read-only tools that run on this computer, so they work with every AI
 * provider: `web_fetch` reads one web page as plain text, and `read_pdf` reads
 * the text of a PDF file. Neither one needs a FreePi account or a backend.
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_CHARS = 20000;
const MAX_CHARS = 60000;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const MAX_PDF_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PDF_PAGES = 300;

/** Cloud metadata services hand out machine credentials. Never read them. */
const METADATA_HOST = /^(metadata\.google\.internal|metadata)$/i;

function clampChars(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_CHARS;
  return Math.min(MAX_CHARS, Math.max(1000, Math.round(n)));
}

function clip(text, maxChars) {
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => safeChar(parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec) => safeChar(parseInt(dec, 10), m))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
}

function safeChar(code, fallback) {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return fallback;
  return String.fromCodePoint(code);
}

/** Turn an HTML page into readable plain text: no scripts, no tags, short lines. */
function htmlToText(html) {
  const text = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|header|footer|h[1-6]|blockquote|pre|tr|table|ul|ol|li)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Only web addresses. Anything else (file:, data:, javascript:) is refused. */
function checkUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    return { ok: false, error: 'That is not a valid web address.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https addresses can be read.' };
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (METADATA_HOST.test(host) || /^169\.254\./.test(host) || /^fe80:/i.test(host)) {
    return { ok: false, error: 'That address is a cloud metadata or link-local address, so it is blocked.' };
  }
  return { ok: true, url };
}

/** Read a response body up to a byte cap, so one huge file cannot fill memory. */
async function readCapped(res, maxBytes) {
  if (!res.body) return { buf: Buffer.alloc(0), truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      chunks.push(Buffer.from(value.subarray(0, value.length - (total - maxBytes))));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(Buffer.from(value));
  }
  return { buf: Buffer.concat(chunks), truncated };
}

let pdfjsLoad = null;
function loadPdfjs() {
  pdfjsLoad ||= import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsLoad;
}

/**
 * The text layer of a PDF, page by page. A scanned PDF has no text layer; the
 * result says so instead of returning nothing.
 */
async function readPdfBuffer(buf, { maxChars = DEFAULT_CHARS } = {}) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buf),
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0,
  }).promise;
  const numPages = doc.numPages;
  const limit = Math.min(numPages, MAX_PDF_PAGES);
  const parts = [];
  let chars = 0;
  let readPages = 0;
  try {
    for (let i = 1; i <= limit; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const line = content.items
        .map((item) => (typeof item.str === 'string' ? item.str : '') + (item.hasEOL ? '\n' : ''))
        .join('')
        .trim();
      readPages = i;
      if (line) parts.push(`--- page ${i} ---\n${line}`);
      chars += line.length;
      page.cleanup();
      if (chars > maxChars) break;
    }
  } finally {
    await doc.destroy();
  }
  const full = parts.join('\n\n');
  return {
    ok: true,
    pages: numPages,
    readPages,
    hasText: parts.length > 0,
    text: clip(full, maxChars),
    truncated: readPages < numPages || full.length > maxChars,
  };
}

/**
 * Fetch one web page. A PDF link is read as a PDF; an HTML page becomes plain
 * text; anything else (images, archives) is refused with its type.
 */
async function fetchPage(rawUrl, { fetchImpl = fetch, timeoutMs = 20000, maxChars = DEFAULT_CHARS } = {}) {
  const check = checkUrl(rawUrl);
  if (!check.ok) return check;
  let res;
  try {
    res = await fetchImpl(check.url.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': 'NTAPI page reader',
        accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5',
      },
    });
  } catch (err) {
    return { ok: false, error: `Could not reach the page: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!res.ok) return { ok: false, error: `The page answered HTTP ${res.status}.` };

  const type = (res.headers.get('content-type') || '').toLowerCase();
  const { buf, truncated: bytesCut } = await readCapped(res, MAX_DOWNLOAD_BYTES);
  const finalUrl = res.url || check.url.href;

  if (type.includes('application/pdf')) {
    const pdf = await readPdfBuffer(buf, { maxChars });
    return { ...pdf, url: finalUrl, title: '', contentType: 'application/pdf', truncated: pdf.truncated || bytesCut };
  }
  if (!/text\/|html|xml|json/.test(type)) {
    return { ok: false, error: `This address is not a readable page (${type || 'unknown type'}).` };
  }

  const raw = buf.toString('utf8');
  const isHtml = /html|xml/.test(type) || /<html|<body/i.test(raw.slice(0, 2000));
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';
  const text = isHtml ? htmlToText(raw) : raw.trim();
  return {
    ok: true,
    url: finalUrl,
    title,
    contentType: type,
    text: clip(text, maxChars),
    truncated: bytesCut || text.length > maxChars,
  };
}

/** Read a PDF file from disk. Relative paths resolve against the project folder. */
async function readPdfFile(filePath, { cwd, maxChars = DEFAULT_CHARS } = {}) {
  const raw = String(filePath || '').trim();
  if (!raw) return { ok: false, error: 'Give the path of a PDF file.' };
  const abs = path.isAbsolute(raw) ? raw : path.join(cwd || process.cwd(), raw);
  let stat;
  try {
    stat = await fs.promises.stat(abs);
  } catch {
    return { ok: false, error: `No file at ${raw}.` };
  }
  if (!stat.isFile()) return { ok: false, error: `${raw} is not a file.` };
  if (stat.size > MAX_PDF_FILE_BYTES) {
    return { ok: false, error: `The PDF is larger than ${MAX_PDF_FILE_BYTES / (1024 * 1024)} MB.` };
  }
  const buf = await fs.promises.readFile(abs);
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return { ok: false, error: `${raw} is not a PDF file.` };
  }
  return readPdfBuffer(buf, { maxChars });
}

/**
 * Docs for a library without FreePi: the package page on npm, then PyPI. This
 * returns the package's own readme, not a search, so `query` is only a hint
 * for the model and is not used to pick a section.
 */
async function lookupLibraryDocs(library, { fetchImpl = fetch, timeoutMs = 15000, maxChars = DEFAULT_CHARS } = {}) {
  const name = String(library || '').trim();
  if (!name || name.length > 120 || /[\s/\\]/.test(name)) {
    return { ok: false, error: 'Give the package name only, for example "electron" or "requests".' };
  }
  const getJson = async (url) => {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };
  const npm = await getJson(`https://registry.npmjs.org/${encodeURIComponent(name)}`);
  if (npm && typeof npm.readme === 'string' && npm.readme.trim()) {
    const version = npm['dist-tags']?.latest || '';
    return {
      ok: true,
      source: 'npm',
      library: name,
      title: `${name}${version ? ` ${version}` : ''}`,
      text: clip(npm.readme.trim(), maxChars),
      truncated: npm.readme.length > maxChars,
    };
  }
  const py = await getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (py?.info && typeof py.info.description === 'string' && py.info.description.trim()) {
    const version = py.info.version || '';
    return {
      ok: true,
      source: 'PyPI',
      library: name,
      title: `${name}${version ? ` ${version}` : ''}`,
      text: clip(py.info.description.trim(), maxChars),
      truncated: py.info.description.length > maxChars,
    };
  }
  return { ok: false, error: `No package named "${name}" was found on npm or PyPI.` };
}

module.exports = {
  DEFAULT_CHARS,
  MAX_CHARS,
  clampChars,
  htmlToText,
  decodeEntities,
  checkUrl,
  fetchPage,
  readPdfBuffer,
  readPdfFile,
  lookupLibraryDocs,
};
