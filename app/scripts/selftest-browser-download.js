/**
 * Browser downloads: moving the file Chrome saved into the folder the app asked for.
 *
 * Everything here runs offline on temporary folders — no Chrome, no network.
 *
 * Run from app/:   node scripts/selftest-browser-download.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { placeDownload, uniquePath } = require('../src/browser-download');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

function codeOf(fn) {
  try {
    fn();
    return '';
  } catch (err) {
    return (err && err.code) || 'ERROR';
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-dl-test-'));
try {
  const chromeDir = path.join(root, 'Downloads');
  const target = path.join(root, 'chat', 'downloads');
  fs.mkdirSync(chromeDir, { recursive: true });

  // 1. A plain file moves, keeps its bytes, and the original is gone.
  const odd = 'ntapi test clip (1) [แปลก] ✨.mp4';
  const bytes = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253]);
  const src = path.join(chromeDir, odd);
  fs.writeFileSync(src, bytes);
  const moved = placeDownload({ tabId: 1, download: { name: odd, path: src, state: 'complete' } }, target);
  check('moves the file into the requested folder', moved.download.file === path.join(target, odd), moved.download.file);
  check('keeps the bytes unchanged', fs.readFileSync(moved.download.file).equals(bytes));
  check('reports the byte count', moved.download.bytes === bytes.length, String(moved.download.bytes));
  check('removes the original from the browser folder', !fs.existsSync(src));
  check('drops the browser path from the result', moved.download.path === undefined);
  check('keeps the tab and state', moved.tabId === 1 && moved.download.state === 'complete');

  // 2. A name clash gets a new name and never overwrites the earlier file.
  const src2 = path.join(chromeDir, odd);
  fs.writeFileSync(src2, Buffer.from('second'));
  const second = placeDownload({ download: { name: odd, path: src2 } }, target);
  check('clash gets " (1)" before the extension', second.download.file === path.join(target, 'ntapi test clip (1) [แปลก] ✨ (1).mp4'), second.download.file);
  check('earlier file is untouched', fs.readFileSync(moved.download.file).equals(bytes));

  // 3. A name with no extension keeps working.
  const noExt = path.join(chromeDir, 'noext');
  fs.writeFileSync(noExt, Buffer.alloc(1024, 7));
  const plain = placeDownload({ download: { name: 'noext', path: noExt } }, target);
  check('file without an extension moves', plain.download.file === path.join(target, 'noext') && plain.download.bytes === 1024);

  // 4. Refusals: no path, relative path, missing file, folder instead of file.
  check('refuses a result with no path', codeOf(() => placeDownload({ download: { name: 'x' } }, target)) === 'NO_FILE');
  check('refuses a relative path', codeOf(() => placeDownload({ download: { path: 'x.mp4' } }, target)) === 'NO_FILE');
  check('refuses a missing file', codeOf(() => placeDownload({ download: { path: path.join(chromeDir, 'gone.mp4') } }, target)) === 'NO_FILE');
  check('refuses a folder', codeOf(() => placeDownload({ download: { path: chromeDir } }, target)) === 'NO_FILE');

  // 5. uniquePath counts up past existing names.
  fs.writeFileSync(path.join(target, 'a.txt'), 'x');
  fs.writeFileSync(path.join(target, 'a (1).txt'), 'x');
  check('uniquePath skips taken names', uniquePath(target, 'a.txt') === path.join(target, 'a (2).txt'));
  check('uniquePath keeps a free name', uniquePath(target, 'b.txt') === path.join(target, 'b.txt'));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('all browser download checks passed');
