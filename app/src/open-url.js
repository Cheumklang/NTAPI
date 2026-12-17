/**
 * Open a link in the browser this computer actually uses.
 *
 * `shell.openExternal` hands the URL to `xdg-open` on Linux, and xdg-open only
 * promises that it *started*: a desktop entry whose program is gone still exits
 * 0, so Electron reports success and the window never appears. That is what a
 * machine whose default entry pointed at a browser that could not launch showed
 * (2026-12-17) — the person clicked "get an API key" and nothing happened at all.
 *
 * So on Linux the default is resolved here (xdg-settings, then xdg-mime, then
 * gio), its desktop entry is read, and its program is started directly with the
 * URL and watched: an error or a non-zero exit means try the next browser that
 * is actually installed, and when none works the reason travels back to the
 * caller instead of turning into silence. Windows and macOS keep using the
 * shell, where the OS owns the association and reports a real failure.
 *
 * Run from app/:   node scripts/selftest-open-url.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

/** Where desktop entries live, snap and flatpak included. */
const DESKTOP_DIRS = [
  '~/.local/share/applications',
  '/usr/local/share/applications',
  '/usr/share/applications',
  '/var/lib/snapd/desktop/applications',
  '/var/lib/flatpak/exports/share/applications',
  '~/.local/share/flatpak/exports/share/applications',
];

/** Browsers worth trying when the configured default cannot start, best first. */
const KNOWN_BROWSERS = [
  'vivaldi-stable',
  'vivaldi',
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'brave-browser',
  'microsoft-edge',
  'microsoft-edge-stable',
  'opera',
  'firefox',
  'epiphany',
  'falkon',
];

/** Extra directories a browser wrapper can hide in but PATH may not list. */
const EXTRA_BIN_DIRS = ['/snap/bin', '/usr/local/bin', '/usr/bin', '/bin'];

/** A place that may hold desktop entries, with `~` expanded. */
function desktopDirs(home = os.homedir()) {
  return DESKTOP_DIRS.map((dir) => (dir.startsWith('~/') ? path.join(home, dir.slice(2)) : dir));
}

/** Split an `Exec=` line into argv, honouring the quotes freedesktop allows. */
function splitExec(line) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m = re.exec(String(line || ''));
  while (m) {
    out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
    m = re.exec(String(line || ''));
  }
  return out;
}

/**
 * The program a desktop entry runs, or '' when the line has none.
 *
 * `Exec=env FOO=1 /snap/bin/browser %U` is what snap writes, so a leading
 * `env` and its assignments are skipped rather than mistaken for the program.
 */
function execProgram(line) {
  const argv = splitExec(line);
  let i = 0;
  if (argv[i] === 'env') {
    i += 1;
    while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i])) i += 1;
  }
  return argv[i] ? String(argv[i]) : '';
}

/**
 * The `Exec=` line of the entry's own `[Desktop Entry]` group.
 *
 * A file can carry extra groups (New Window, Private Window …); only the first
 * group describes what "open this link" means.
 */
function desktopExecText(text) {
  const lines = String(text || '').split('\n');
  let inGroup = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      if (inGroup) break;
      if (line === '[Desktop Entry]') {
        inGroup = true;
        continue;
      }
      continue;
    }
    if (!inGroup) continue;
    if (line.startsWith('Exec=')) return line.slice(5).trim();
  }
  return '';
}

/** The full path of a desktop entry id (`firefox_firefox.desktop`), or ''. */
function findDesktopEntry(id, dirs = desktopDirs(), exists = fs.existsSync) {
  const name = String(id || '').trim();
  if (!name) return '';
  const names = name.endsWith('.desktop') ? [name] : [`${name}.desktop`, name];
  for (const dir of dirs) {
    for (const candidate of names) {
      const file = path.join(dir, candidate);
      if (exists(file)) return file;
    }
  }
  return '';
}

/** Resolve a program name the way a shell would: absolute path or PATH lookup. */
function commandPath(prog, dirs, env = process.env) {
  const name = String(prog || '').trim();
  if (!name) return '';
  if (name.includes('/')) return fs.existsSync(name) ? name : '';
  const pathDirs = String((env && env.PATH) || '').split(path.posix.delimiter).filter(Boolean);
  for (const dir of [...pathDirs, ...(dirs || EXTRA_BIN_DIRS)]) {
    const file = path.join(dir, name);
    try {
      if (fs.existsSync(file)) return file;
    } catch {}
  }
  return '';
}

/** Run a probe and keep its first non-empty line, or '' when it is not there. */
function defaultRun(cmd, args) {
  try {
    const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 4000 });
    return String((res && res.stdout) || '').trim();
  } catch {
    return '';
  }
}

/**
 * The desktop entry id this machine opens web pages with, or ''.
 *
 * Three answers are possible and they disagree on real machines: xdg-settings
 * reads the settings file, xdg-mime reads the mimeapps lists, and gio reads the
 * registered handlers. The first that names something wins.
 */
function defaultHandler(run = defaultRun) {
  const probes = [
    ['xdg-settings', ['get', 'default-web-browser']],
    ['xdg-mime', ['query', 'default', 'x-scheme-handler/https']],
    ['xdg-mime', ['query', 'default', 'x-scheme-handler/http']],
  ];
  for (const [cmd, args] of probes) {
    const out = String(run(cmd, args) || '').trim().split('\n')[0].trim();
    if (out && out.endsWith('.desktop')) return out;
  }
  const gio = String(run('gio', ['mime', 'x-scheme-handler/http']) || '');
  const m = gio.match(/([\w.+-]+\.desktop)/);
  return m ? m[1] : '';
}

/**
 * Start `prog` with the URL and say whether it really started.
 *
 * A browser that is already running hands the URL over and exits 0. A launcher
 * that cannot start prints why and exits non-zero — that stderr is the only
 * thing that explains "nothing happened", so it is kept for the caller.
 */
function startProgram(prog, url, opts = {}) {
  const { spawnImpl = spawn, waitMs = 1200 } = opts;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(prog, [url], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, error: (err && err.message) || String(err) });
      return;
    }
    let done = false;
    let said = '';
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        if (child && typeof child.unref === 'function') child.unref();
      } catch {}
      finish({ ok: true });
    }, waitMs);
    if (typeof timer.unref === 'function') timer.unref();
    if (child && child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', (chunk) => {
        if (said.length < 400) said += String(chunk);
      });
    }
    if (child && typeof child.on === 'function') {
      child.on('error', (err) => finish({ ok: false, error: (err && err.message) || String(err) }));
      child.on('exit', (code, signal) => {
        if (code === 0) {
          finish({ ok: true });
          return;
        }
        const first = said.trim().split('\n').find((line) => line.trim()) || '';
        finish({ ok: false, error: first || `exit ${code === null ? signal : code}` });
      });
    }
  });
}

/**
 * Open `url` in the machine's own browser.
 *
 * Returns `{ ok: true, via, target }` on success and `{ ok: false, error,
 * handler, tried }` when nothing could be started — never a silent success,
 * which is the whole point of this module.
 */
async function openUrl(url, opts = {}) {
  const target = String(url || '');
  const {
    platform = process.platform,
    shellOpen = null,
    run = defaultRun,
    start = startProgram,
    dirs = desktopDirs(),
    browsers = KNOWN_BROWSERS,
    pathDirs = [],
    env = process.env,
    portal = (u) => openThroughPortal(u, run),
  } = opts;

  if (platform !== 'linux') {
    if (!shellOpen) return { ok: false, error: 'no-opener' };
    try {
      await shellOpen(target);
      return { ok: true, via: 'system' };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  const tried = [];
  let lastError = '';
  const handler = defaultHandler(run);
  if (handler) {
    const entry = findDesktopEntry(handler, dirs);
    const prog = entry ? execProgram(desktopExecText(safeRead(entry))) : '';
    if (prog) {
      tried.push(prog);
      const res = await start(prog, target);
      if (res.ok) return { ok: true, via: 'default', target: prog, handler };
      lastError = res.error;
    } else {
      // The entry exists but names a program this machine no longer has, or the
      // entry itself is gone: the default is a dead end, keep going.
      tried.push(handler);
    }
  }

  // 2. the same default, through the desktop portal: the route the shell uses,
  //    and the only one left when this process is not allowed to start the app.
  if (portal) {
    let took = false;
    try {
      took = await portal(target);
    } catch {}
    if (took) return { ok: true, via: 'portal', handler };
  }

  for (const name of browsers) {
    const prog = commandPath(name, [...EXTRA_BIN_DIRS, ...pathDirs], env);
    if (!prog || tried.includes(prog)) continue;
    tried.push(prog);
    const res = await start(prog, target);
    if (res.ok) return { ok: true, via: 'browser', target: prog };
    lastError = res.error;
  }

  // On Linux the shell is what silently answered 0 in the first place, so it is
  // not consulted as a success — the caller gets the reason instead.
  return { ok: false, error: lastError || 'no-browser', handler, tried };
}

/**
 * Ask the desktop portal to open the link.
 *
 * This is the route the desktop itself uses, and it is the one that still works
 * when this process cannot start the program: a snap launcher needs privileges
 * the app does not have, while the portal lives in a process that has them
 * (2026-12-17, `snap-confine … cap_dac_override`). The reply names a request
 * object path; anything else means the portal did not take it.
 */
function openThroughPortal(url, run = defaultRun) {
  const out = run('gdbus', [
    'call',
    '--session',
    '--dest',
    'org.freedesktop.portal.Desktop',
    '--object-path',
    '/org/freedesktop/portal/desktop',
    '--method',
    'org.freedesktop.portal.OpenURI.OpenURI',
    '',
    String(url || ''),
    '{}',
  ]);
  return /objectpath/i.test(String(out || ''));
}

/** Read a small text file, or '' — a broken entry must not throw. */
function safeRead(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

module.exports = {
  DESKTOP_DIRS,
  KNOWN_BROWSERS,
  EXTRA_BIN_DIRS,
  desktopDirs,
  splitExec,
  execProgram,
  desktopExecText,
  findDesktopEntry,
  commandPath,
  defaultHandler,
  openThroughPortal,
  startProgram,
  openUrl,
};
