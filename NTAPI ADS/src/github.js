'use strict';

/**
 * The GitHub half of publishing, kept pure so it can be tested offline.
 *
 * This tool talks to the Contents API instead of driving `git`: the user does
 * not have to install git, stage anything, or resolve a merge. One file in, one
 * file out. The cost is that every write needs the file's current `sha`, which
 * is why `parseContents()` exists — pushing without it silently fails with a
 * 422 and the user sees nothing change.
 */

const API = 'https://api.github.com';

function encodeBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function decodeBase64(text) {
  return Buffer.from(String(text || '').replace(/\s+/g, ''), 'base64');
}

function contentsUrl({ owner, repo, branch }, filePath) {
  // Encode segment by segment: the slashes are the path, but a space in a file
  // name is not, and `encodeURIComponent` on the whole thing would eat them.
  const clean = String(filePath || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
  const ref = branch ? `?ref=${encodeURIComponent(branch)}` : '';
  return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${clean}${ref}`;
}

function repoUrl({ owner, repo }) {
  return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'NTAPI-ADS',
  };
}

/** A GET that answers 404 is "the file does not exist yet", not an error. */
function parseContents(status, body) {
  if (status === 404) return { exists: false, sha: '', text: '' };
  if (status < 200 || status >= 300) return { exists: false, sha: '', text: '', error: describe(status, body) };
  const data = typeof body === 'string' ? safeJson(body) : body;
  if (!data || typeof data !== 'object') return { exists: false, sha: '', text: '', error: 'empty response' };
  // Directories come back as an array; a file we can publish comes back as an object.
  if (Array.isArray(data) || typeof data.content !== 'string') {
    return { exists: false, sha: '', text: '', error: 'path is a directory' };
  }
  return { exists: true, sha: String(data.sha || ''), text: decodeBase64(data.content).toString('utf8') };
}

/**
 * `sha` is omitted when creating a file and required when replacing one. Sending
 * it when the file is new is also a 422, so the caller passes '' for new paths.
 */
function putPayload({ base64, sha, message, branch }) {
  const body = {
    message: message || 'sponsor: update',
    content: String(base64 || ''),
    ...(branch ? { branch } : {}),
    ...(sha ? { sha } : {}),
  };
  return body;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * GitHub mostly answers with JSON, but a proxy in the way answers with HTML.
 * Echoing that HTML into the UI is how a 5-line dialog becomes unreadable.
 */
function describe(status, body) {
  const data = typeof body === 'string' ? safeJson(body) : body;
  const message = data && typeof data.message === 'string' ? data.message : '';
  if (message) return `HTTP ${status}: ${message}`;
  const flat = String(body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return flat ? `HTTP ${status}: ${flat.slice(0, 160)}` : `HTTP ${status}`;
}

/**
 * A publish is three or four files in a row; there is no transaction, so a
 * failure halfway leaves media uploaded and `sponsor.json` stale. That is the
 * safe order — NTAPI only ever reads `sponsor.json`, so an orphan media file is
 * harmless while a config pointing at missing media is a broken banner.
 */
function publishPlan(feed, files) {
  const steps = [];
  for (const file of files) {
    if (!file || !file.path || !file.base64) continue;
    steps.push({ path: file.path, base64: file.base64, kind: 'media' });
  }
  steps.push({ path: 'sponsor.json', base64: encodeBase64(JSON.stringify(feed, null, 2) + '\n'), kind: 'config' });
  return steps;
}

function parseListing(status, body) {
  // The Contents API answers a directory with an array of entries; a missing
  // folder (no media/ yet) is 404, which is fine — there is nothing to scan.
  if (status === 404) return { ok: true, files: [] };
  if (status < 200 || status >= 300) return { ok: false, files: [], error: describe(status, body) };
  const data = typeof body === 'string' ? safeJson(body) : body;
  if (!Array.isArray(data)) return { ok: false, files: [], error: 'unexpected response' };
  const files = [];
  for (const entry of data) {
    if (!entry || entry.type !== 'file') continue;
    // Submodules and symlinks can look like files but have no downloadable sha.
    files.push({
      path: String(entry.path || ''),
      name: String(entry.name || ''),
      sha: String(entry.sha || ''),
      size: Number(entry.size) || 0,
    });
  }
  return { ok: true, files };
}

/** Strips a leading slash so `/media/a.webp` and `media/a.webp` match the same file. */
function stripRef(ref) {
  return String(ref || '').replace(/^\/+/, '');
}

/**
 * Flags every file in `media/` that no slot still references. A feed may be
 * absent (nothing published yet) and slots may lack media entirely.
 *
 * `missing` is the flip side: paths the feed points at that no longer exist in
 * the repo, so an operator can see dangling references alongside orphans.
 */
function orphanScan(feed, files) {
  const byPath = new Map();
  let totalBytes = 0;
  for (const file of (files || [])) {
    if (!file || !file.path) continue;
    const size = Number(file.size) || 0;
    byPath.set(file.path, { path: file.path, name: file.name || '', sha: file.sha || '', size, used: false });
    totalBytes += size;
  }
  const referenced = new Set();
  const slots = (feed && Array.isArray(feed.slots) ? feed.slots : []);
  for (const slot of slots) {
    if (!slot || !slot.media) continue;
    for (const key of ['file', 'poster']) {
      const ref = stripRef(slot.media && slot.media[key]);
      if (!ref) continue;
      referenced.add(ref);
      const hit = byPath.get(ref);
      if (hit) hit.used = true;
    }
  }
  const missing = [...referenced].filter((ref) => !byPath.has(ref));
  const outFiles = [];
  let usedCount = 0;
  let unusedCount = 0;
  let unusedBytes = 0;
  for (const f of byPath.values()) {
    outFiles.push(f);
    if (f.used) {
      usedCount += 1;
    } else {
      unusedCount += 1;
      unusedBytes += f.size;
    }
  }
  return { files: outFiles, missing, totalBytes, unusedBytes, usedCount, unusedCount, filesCount: outFiles.length };
}

function deletePayload({ sha, message, branch }) {
  // Deleting requires the current sha; it is always sent (unlike putPayload,
  // which omits it for brand-new files).
  const body = {
    message: message || 'sponsor: ลบไฟล์ที่ไม่ได้ใช้',
    sha: String(sha || ''),
    ...(branch ? { branch } : {}),
  };
  return body;
}

module.exports = {
  API,
  encodeBase64,
  decodeBase64,
  contentsUrl,
  repoUrl,
  headers,
  parseContents,
  parseListing,
  orphanScan,
  putPayload,
  deletePayload,
  describe,
  safeJson,
  publishPlan,
};
