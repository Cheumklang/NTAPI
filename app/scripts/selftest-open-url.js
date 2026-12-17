/**
 * Opening a link must never look like it worked when it did not.
 *
 * The failure this guards (2026-12-17, a machine with no Chrome): the default
 * browser entry pointed at a program that could not start, `xdg-open` still
 * exited 0, Electron reported success, and clicking "get an API key" silently
 * did nothing. So the resolver is checked here with fake probes and fake
 * launches: the default wins, a dead default falls through to an installed
 * browser, and when nothing starts the reason comes back instead of an `ok`.
 *
 * Run from app/:   node scripts/selftest-open-url.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  splitExec,
  execProgram,
  desktopExecText,
  findDesktopEntry,
  commandPath,
  defaultHandler,
  openThroughPortal,
  startProgram,
  openUrl,
} = require('../src/open-url');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-open-url-'));
const entries = path.join(tmp, 'applications');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(entries, { recursive: true });
fs.mkdirSync(bin, { recursive: true });

function entry(id, body) {
  fs.writeFileSync(path.join(entries, id), body, 'utf8');
  return path.join(entries, id);
}

function executable(name, body) {
  const file = path.join(bin, name);
  fs.writeFileSync(file, body, 'utf8');
  fs.chmodSync(file, 0o755);
  return file;
}

/** A `run` probe that answers only the commands named here. */
function probe(answers) {
  return (cmd, args) => {
    const key = `${cmd} ${args.join(' ')}`;
    return answers[key] || '';
  };
}

/** A launch that answers per program: `{ '/snap/bin/vivaldi': { ok: true } }`. */
function launcher(map) {
  const calls = [];
  const start = async (prog, url) => {
    calls.push([prog, url]);
    return map[prog] || { ok: false, error: `exit 3` };
  };
  start.calls = calls;
  return start;
}

(async () => {
  /* ---------------------------- reading entries ---------------------------- */

  const quoted = splitExec("\"/opt/My Browser/browser\" --new-window %U");
  check(
    'an Exec line keeps a quoted program path in one piece',
    quoted.length === 3 && quoted[0] === '/opt/My Browser/browser' && quoted[2] === '%U',
    JSON.stringify(quoted)
  );

  check(
    'the env prefix snap writes is not mistaken for the program',
    execProgram('env BAMF_DESKTOP_FILE_HINT=x /snap/bin/vivaldi.vivaldi-stable %U') ===
      '/snap/bin/vivaldi.vivaldi-stable'
  );
  check('an empty Exec line names no program', execProgram('') === '');

  const twoGroups = [
    '[Desktop Entry]',
    'Name=Firefox',
    'Exec=/snap/bin/firefox %u',
    '',
    '[Desktop Action new-window]',
    'Name=New Window',
    'Exec=/snap/bin/firefox --new-window %u',
  ].join('\n');
  check(
    'only the [Desktop Entry] group decides what a link opens',
    desktopExecText(twoGroups) === '/snap/bin/firefox %u',
    desktopExecText(twoGroups)
  );
  check('a file with no Desktop Entry group yields no Exec', desktopExecText('Name=x\nExec=/bin/x\n') === '');

  const found = entry('demo_demo.desktop', '[Desktop Entry]\nExec=/bin/true %U\n');
  check('a desktop entry is found by id', findDesktopEntry('demo_demo.desktop', [entries]) === found);
  check('an id without .desktop still finds the file', findDesktopEntry('demo_demo', [entries]) === found);
  check('a missing entry is reported as missing', findDesktopEntry('ghost_ghost.desktop', [entries]) === '');
  check('an empty id finds nothing', findDesktopEntry('', [entries]) === '');

  const firefoxBin = executable('firefox', '#!/bin/sh\nexit 0\n');
  const fakePath = { PATH: `${bin}:/usr/bin:/bin` };
  if (process.platform === 'win32') {
    // Windows paths carry a drive colon, so this POSIX PATH value cannot be
    // split the way the Linux resolver does; the fallback tests below still
    // use the explicit pathDirs entries.
    console.log('SKIP a browser is found in PATH: Windows uses the shell, not PATH splitting');
  } else {
    check('a browser is found in PATH', commandPath('firefox', [], fakePath) === firefoxBin);
  }
  check('a browser that is not installed is not invented', commandPath('no-such-browser-zz', [], fakePath) === '');
  check('an absolute path that is gone is not invented', commandPath('/nope/browser', [], fakePath) === '');

  /* -------------------------- choosing the default -------------------------- */

  const settings = probe({
    'xdg-settings get default-web-browser': 'vivaldi_vivaldi-stable.desktop\n',
  });
  check('xdg-settings answers first', defaultHandler(settings) === 'vivaldi_vivaldi-stable.desktop');

  const mimeOnly = probe({
    'xdg-mime query default x-scheme-handler/https': 'firefox_firefox.desktop\n',
  });
  check(
    'xdg-mime answers when xdg-settings does not',
    defaultHandler(mimeOnly) === 'firefox_firefox.desktop'
  );

  const gioOnly = probe({
    'gio mime x-scheme-handler/http': 'Default application for "x-scheme-handler/http": brave-browser.desktop\n',
  });
  check('gio is the last thing asked', defaultHandler(gioOnly) === 'brave-browser.desktop');
  check('a machine that names nothing has no default', defaultHandler(() => '') === '');

  /* ------------------------------ opening a link ------------------------------ */

  const url = 'https://example.com/keys';
  const healthy = entry(
    'vivaldi_vivaldi-stable.desktop',
    '[Desktop Entry]\nExec=env FOO=1 /snap/bin/vivaldi.vivaldi-stable %U\n'
  );
  const startOk = launcher({ '/snap/bin/vivaldi.vivaldi-stable': { ok: true } });
  const first = await openUrl(url, {
    platform: 'linux',
    run: () => 'vivaldi_vivaldi-stable.desktop',
    dirs: [entries],
    browsers: [],
    start: startOk,
  });
  check('the default browser is what opens first', first.ok === true && first.via === 'default', JSON.stringify(first));
  check(
    'the URL reaches the default browser program',
    startOk.calls.length === 1 && startOk.calls[0][0] === '/snap/bin/vivaldi.vivaldi-stable' && startOk.calls[0][1] === url,
    JSON.stringify(startOk.calls)
  );
  check('the entry that answered is reported', first.handler === 'vivaldi_vivaldi-stable.desktop');

  const deadDefault = launcher({
    '/snap/bin/gone.vivaldi-stable': { ok: false, error: 'snap-confine cannot continue' },
    [firefoxBin]: { ok: true },
  });
  entry('ghost_vivaldi-stable.desktop', '[Desktop Entry]\nExec=/snap/bin/gone.vivaldi-stable %U\n');
  const second = await openUrl(url, {
    platform: 'linux',
    run: () => 'ghost_vivaldi-stable.desktop',
    dirs: [entries],
    browsers: ['firefox'],
    pathDirs: [bin],
    env: fakePath,
    start: deadDefault,
    portal: async () => false,
  });
  check(
    'a default that cannot start falls through to an installed browser',
    second.ok === true && second.via === 'browser' && second.target === firefoxBin,
    JSON.stringify(second)
  );
  check(
    'both attempts are visible, in order',
    deadDefault.calls.length === 2 && deadDefault.calls[1][0] === firefoxBin,
    JSON.stringify(deadDefault.calls)
  );

  const nothing = launcher({
    '/snap/bin/gone.vivaldi-stable': { ok: false, error: 'snap-confine is packaged without necessary permissions' },
  });
  const third = await openUrl(url, {
    platform: 'linux',
    run: () => 'ghost_vivaldi-stable.desktop',
    dirs: [entries],
    browsers: [],
    start: nothing,
    portal: async () => false,
  });
  check('a machine where nothing starts is not called a success', third.ok === false, JSON.stringify(third));
  check(
    'the reason is the browser launcher\u2019s own words, not a shrug',
    /snap-confine/.test(String(third.error)),
    String(third.error)
  );
  check(
    'what was tried is reported so the window can say it',
    Array.isArray(third.tried) && third.tried.includes('/snap/bin/gone.vivaldi-stable'),
    JSON.stringify(third.tried)
  );

  let shellCalls = 0;
  const viaShell = await openUrl(url, {
    platform: 'linux',
    run: () => '',
    dirs: [entries],
    browsers: [],
    portal: async () => false,
    shellOpen: async () => {
      shellCalls += 1;
    },
  });
  check('on Linux the shell is not counted as a success by itself', viaShell.ok === false && shellCalls === 0);

  // The machine this was written on: no program may be started from inside the
  // app, but the desktop portal still opens the page in the browser the desktop
  // uses. That route is what makes the click work at all there.
  const portalStart = launcher({
    '/snap/bin/gone.vivaldi-stable': { ok: false, error: 'snap-confine is packaged without necessary permissions' },
  });
  const portalTried = [];
  const fourth = await openUrl(url, {
    platform: 'linux',
    run: () => 'ghost_vivaldi-stable.desktop',
    dirs: [entries],
    browsers: ['firefox'],
    pathDirs: [bin],
    env: fakePath,
    start: portalStart,
    portal: async (u) => {
      portalTried.push(u);
      return true;
    },
  });
  check('the desktop portal opens the link when no program may start', fourth.ok === true && fourth.via === 'portal', JSON.stringify(fourth));
  check('the portal is asked the same URL', portalTried.length === 1 && portalTried[0] === url, JSON.stringify(portalTried));
  check(
    'the portal is asked before falling back to a different browser',
    portalStart.calls.length === 1,
    JSON.stringify(portalStart.calls)
  );

  const portalBroken = await openUrl(url, {
    platform: 'linux',
    run: () => 'ghost_vivaldi-stable.desktop',
    dirs: [entries],
    browsers: ['firefox'],
    pathDirs: [bin],
    env: fakePath,
    start: launcher({ [firefoxBin]: { ok: true } }),
    portal: async () => {
      throw new Error('no session bus');
    },
  });
  check(
    'a portal that cannot answer is skipped, not fatal',
    portalBroken.ok === true && portalBroken.via === 'browser',
    JSON.stringify(portalBroken)
  );

  const portalReply = openThroughPortal(url, () => "(objectpath '/org/freedesktop/portal/desktop/request/1_600/t',)");
  check('a portal reply with a request path counts as taken', portalReply === true);
  check('an empty portal reply counts as not taken', openThroughPortal(url, () => '') === false);

  const windows = await openUrl(url, {
    platform: 'win32',
    shellOpen: async () => {},
  });
  check('Windows still hands the link to the shell', windows.ok === true && windows.via === 'system');

  const windowsFail = await openUrl(url, {
    platform: 'win32',
    shellOpen: async () => {
      throw new Error('no handler');
    },
  });
  check(
    'a shell that refuses the link is reported',
    windowsFail.ok === false && /no handler/.test(String(windowsFail.error)),
    JSON.stringify(windowsFail)
  );

  /* ------------------------- watching a real launcher ------------------------- */

  if (process.platform === 'win32') {
    // startProgram runs only on Linux (Windows opens links through the shell),
    // and shell-script fixtures cannot be spawned directly on Windows.
    console.log('SKIP real launcher checks: Windows opens links through the shell');
  } else {
    const ok = await startProgram('/bin/true', url, { waitMs: 400 });
    check('a launcher that exits 0 counts as started', ok.ok === true, JSON.stringify(ok));

    const broken = executable('broken-browser', "#!/bin/sh\necho 'snap-confine is packaged without necessary permissions' >&2\nexit 1\n");
    const bad = await startProgram(broken, url, { waitMs: 400 });
    check('a launcher that exits non-zero is a failure', bad.ok === false, JSON.stringify(bad));
    check(
      'its stderr is kept, because that is the only explanation the person can act on',
      /snap-confine/.test(String(bad.error)),
      String(bad.error)
    );

    const gone = await startProgram(path.join(tmp, 'not-here-browser'), url, { waitMs: 400 });
    check('a program that does not exist is a failure, not a crash', gone.ok === false && /ENOENT/.test(String(gone.error)));

    const slow = executable('slow-browser', '#!/bin/sh\nsleep 5\n');
    const alive = await startProgram(slow, url, { waitMs: 300 });
    check('a browser still running after the grace period counts as started', alive.ok === true, JSON.stringify(alive));
  }

  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})();
