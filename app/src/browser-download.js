'use strict';

/**
 * Where a browser download ends up.
 *
 * The `download` command asks the browser (chrome.downloads) to save a file, and
 * Chrome writes it to its own downloads folder. This module moves that file into
 * the folder the app asked for, so the caller gets one path that it owns.
 * It never touches any other file: only the path Chrome reported is moved.
 */

const fs = require('node:fs');
const path = require('node:path');

/** A name in `folder` that is not taken yet: "name.ext", then "name (1).ext", ... */
function uniquePath(folder, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length) || 'download';
  let candidate = path.join(folder, name);
  for (let n = 1; fs.existsSync(candidate); n += 1) {
    candidate = path.join(folder, `${base} (${n})${ext}`);
  }
  return candidate;
}

/** Rename when both paths share a disk; otherwise copy and then remove the original. */
function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (!err || err.code !== 'EXDEV') throw err;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

/**
 * Move the file of a `download` result into `folder`.
 * Returns the result with `download.file` (new path), `download.folder` and `download.bytes`.
 */
function placeDownload(result, folder) {
  const info = result && result.download;
  const from = info && typeof info.path === 'string' ? info.path : '';
  if (!from || !path.isAbsolute(from)) {
    throw Object.assign(new Error('The browser did not say where it saved the file.'), { code: 'NO_FILE' });
  }
  if (!fs.existsSync(from) || !fs.statSync(from).isFile()) {
    throw Object.assign(new Error(`The saved file is not on disk: ${from}`), { code: 'NO_FILE' });
  }
  fs.mkdirSync(folder, { recursive: true });
  const to = uniquePath(folder, path.basename(from));
  moveFile(from, to);
  const download = { ...info, folder, file: to, bytes: fs.statSync(to).size };
  delete download.path;
  return { ...result, download };
}

module.exports = { placeDownload, uniquePath };
