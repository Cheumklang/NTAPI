/**
 * Right-click a path in a reply: open, show in folder, copy (2026-11-29).
 *
 * A finished clip said where it went — `/home/nt/Videos/Clips/Renders/…/` — and
 * the reader could only retype it. The path is now a menu, and it works for any
 * place on disk, not just the workspace.
 *
 * Run from app/:   node scripts/selftest-path-menu.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let failed = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`);
  if (!ok) failed += 1;
}

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');

function body(src, name) {
  const found = new RegExp(`(?:async\\s+)?function ${name}\\(`).exec(src);
  if (!found) return '';
  const brace = src.indexOf('{', found.index);
  let depth = 0;
  for (let i = brace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(found.index, i + 1);
    }
  }
  return '';
}

/* ---- which text counts as a path ---- */
const pathFromText = new Function(`return (${body(app, 'pathFromText')});`)();
const yes = [
  '/home/nt/Videos/Clips/Renders/สายที่ไม่มีชื่อ/',
  '/home/nt/Videos/Clips/Renders/สายที่ไม่มีชื่อ/final.mp4',
  '~/Videos/clip.mp4',
  'C:\\NTAPI\\outputs\\a.png',
  './outputs/a.png',
  'src/main.js',
  '/home/my folder/file name.txt',
];
for (const s of yes) check(`a path: ${s}`, pathFromText(s) === s, pathFromText(s));
check('quotes and a trailing comma come off', pathFromText('"/home/nt/a.txt",') === '/home/nt/a.txt');
const no = ['/skill:clip', '/compact', 'npm test', 'rm -rf /tmp/x', 'ls -la /home/nt', 'https://x.com/a/b', 'cat /a/b | grep x', '$HOME/x', 'hello', 'line\n/a/b'];
for (const s of no) check(`not a path: ${JSON.stringify(s)}`, pathFromText(s) === '', pathFromText(s));

/* ---- the renderer wiring ---- */
check('right-click opens the menu over a path', /addEventListener\('contextmenu'[\s\S]{0,200}pathInReply\(e\.target\)[\s\S]{0,200}openPathMenu\(/.test(app));
check('a fenced block stays example text', /code\.closest\('pre'\)/.test(body(app, 'pathInReply')));
const menu = body(app, 'openPathMenu');
check('the menu offers open, folder and copy', /t\('openFile'\)/.test(menu) && /t\('revealFile'\)/.test(menu) && /t\('copyPath'\)/.test(menu));
check('copy writes the full path', /api\.copyText\(res\?\.path \|\| p\)/.test(menu));
check('both languages name the copy entry', (app.match(/copyPath: '/g) || []).length === 2 && (app.match(/pathMissing: '/g) || []).length === 2);
check('preload exposes pathAction', /pathAction: \(cwd, p, action\) => ipcRenderer\.invoke\('fs:pathAction'/.test(preload));
check('main answers whatever happens', /ipcMain\.handle\('fs:pathAction'[\s\S]{0,300}catch \(err\)/.test(main));

/* ---- main: any place on disk, but nothing runs ---- */
const RUNNABLE_EXT = new Function(`return ${/const RUNNABLE_EXT = (\/.*\/i);/.exec(main)[1]};`)();
const resolveAnyPath = new Function('path', 'os', `return (${body(main, 'resolveAnyPath')});`)(path, os);
const calls = [];
const shell = { showItemInFolder: (p) => calls.push(['reveal', p]) };
const openWithSystem = async (p) => {
  calls.push(['open', p]);
  return { ok: true, error: null };
};
const pathAction = new Function(
  'resolveAnyPath', 'fs', 'path', 'shell', 'openWithSystem', 'RUNNABLE_EXT', 'process',
  `return (${body(main, 'pathAction')});`
)(resolveAnyPath, fs, path, shell, openWithSystem, RUNNABLE_EXT, process);

check('~ is the home folder', resolveAnyPath('/w', '~/Videos') === path.join(os.homedir(), 'Videos'));
// Resolved with the platform's own joiner: on Windows the answer is `\w\out\a.mp4`,
// and asserting a POSIX string made this check red on the CI runner (2026-12-04).
check('a relative path is read from the chat folder', resolveAnyPath('/w', 'out/a.mp4') === path.resolve('/w', 'out/a.mp4'));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'path-menu-'));
  const outside = path.join(tmp, 'Videos', 'สายที่ไม่มีชื่อ');
  fs.mkdirSync(outside, { recursive: true });
  const clip = path.join(outside, 'final.mp4');
  fs.writeFileSync(clip, 'x');
  fs.chmodSync(clip, 0o755); // a drive from Windows marks everything runnable
  const script = path.join(outside, 'run.sh');
  fs.writeFileSync(script, 'echo hi');
  const bare = path.join(outside, 'tool');
  fs.writeFileSync(bare, 'x');
  fs.chmodSync(bare, 0o755);

  let r = await pathAction('/somewhere/else', `${outside}/`, 'open');
  check('a folder outside the workspace opens', r.ok && r.isDir && calls.at(-1)[0] === 'open', JSON.stringify(r));
  r = await pathAction('/somewhere/else', clip, 'reveal');
  check('a file outside the workspace shows in its folder', r.ok && calls.at(-1)[0] === 'reveal' && calls.at(-1)[1] === clip);
  r = await pathAction('/w', clip, 'open');
  check('an .mp4 with the exec bit still opens', calls.at(-1)[0] === 'open' && !r.revealed);
  r = await pathAction('/w', script, 'open');
  check('a script is shown, not run', r.revealed === true && calls.at(-1)[0] === 'reveal');
  r = await pathAction('/w', bare, 'open');
  // Windows has no exec bit — it marks every file runnable — so `pathAction`
  // hands a bare file to the system there instead of revealing it (see the
  // RUNNABLE_EXT note in main.js). The platform rule, not a regression.
  if (process.platform === 'win32') {
    check('a bare file on Windows is handed to the system', calls.at(-1)[0] === 'open' && !r.revealed);
  } else {
    check('a bare runnable file is shown, not run', r.revealed === true && calls.at(-1)[0] === 'reveal');
  }
  r = await pathAction('/w', path.join(tmp, 'gone.mp4'), 'open');
  check('a path that is gone says so', !r.ok && r.error === 'missing');
  r = await pathAction(tmp, 'Videos/สายที่ไม่มีชื่อ/final.mp4', 'stat');
  check('stat gives the full path for copy', r.ok && r.path === clip);
  r = await pathAction('/w', clip, 'delete');
  check('an unknown action does nothing', !r.ok && r.error === 'badAction');

  fs.rmSync(tmp, { recursive: true, force: true });
  if (failed) {
    console.error(`\n${failed} failure(s)`);
    process.exit(1);
  }
  console.log('\nPASS: a path in a reply can be opened, shown and copied');
})();
