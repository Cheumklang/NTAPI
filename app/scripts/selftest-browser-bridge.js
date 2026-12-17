/**
 * Browser bridge: protocol, tool catalogue, and WebSocket lifecycle.
 *
 * Everything here runs offline — no Chrome, no network beyond loopback.
 *
 * Run from app/:   node scripts/selftest-browser-bridge.js
 */
'use strict';

const b = require('../src/browser-bridge');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function expectCode(fn) {
  try {
    await fn();
    return '';
  } catch (err) {
    return (err && err.code) || 'ERROR';
  }
}

// --- catalogue ---
check('catalogue has 23 tools', b.browserToolNames().length === 23, b.browserToolNames().join(','));
check('download is a guarded write command', b.BROWSER_TOOLS.browser_download.write === true && b.BROWSER_TOOLS.browser_download.cmd === 'download');
check('write tools are guarded', b.browserGuardedTools().includes('browser_click'));
check('read tools are not guarded', !b.browserGuardedTools().includes('browser_read'));
check('snapshot is a read command', b.BROWSER_TOOLS.browser_snapshot.write === false && b.BROWSER_TOOLS.browser_snapshot.cmd === 'snapshot');
check('dialog is a guarded write command', b.BROWSER_TOOLS.browser_dialog.write === true && b.BROWSER_TOOLS.browser_dialog.cmd === 'dialog');
check('unknown name rejected', b.isBrowserTool('browser_nope') === false);

// --- origin ---
check('origin pinned', b.isAllowedOrigin('chrome-extension://' + b.EXTENSION_ID, b.EXTENSION_ID) === true);
check('foreign origin rejected', b.isAllowedOrigin('chrome-extension://evil', b.EXTENSION_ID) === false);

// --- frames ---
check('parse request', b.parseFrame(JSON.stringify({ id: 1, cmd: 'read', args: { maxChars: 10 } })).cmd === 'read');
check('parse bad json', b.parseFrame('{oops') === null);
check('parse missing id', b.parseFrame(JSON.stringify({ cmd: 'read' })) === null);

async function open(url, origin) {
  const WebSocket = require('ws');
  const ws = new WebSocket(url, { headers: { Origin: origin } });
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });
  return ws;
}

async function hello(ws, extensionVersion) {
  ws.send(JSON.stringify({ type: 'hello', version: 1, extensionVersion }));
  return new Promise((res) => ws.once('message', (d) => res(JSON.parse(d.toString()))));
}

async function main() {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-bridge-'));
  const auditPath = path.join(dir, 'audit.log');
  const bridge = b.createBrowserBridge({ port: 0, extensionId: 'testext', auditPath });
  const { port } = await bridge.start();
  check('server listening on a real port', Number.isInteger(port) && port > 0, `port=${port}`);
  check('audit file created', fs.existsSync(auditPath));

  const readAudit = () => {
    try {
      return fs
        .readFileSync(auditPath, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    } catch {
      return [];
    }
  };

  // Wrong origin: the connection is closed before any handshake.
  const wrong = require('ws');
  const bad = new wrong(`ws://127.0.0.1:${port}`, { headers: { Origin: 'chrome-extension://evil' } });
  await new Promise((res) => bad.once('close', res));
  check('wrong origin leaves us disconnected', bridge.status().connected === false);

  // No pairing code: an allowed origin is enough.
  const w2 = await open(`ws://127.0.0.1:${port}`, 'chrome-extension://testext');
  const r2 = await hello(w2, '0.3.1');
  check('a hello with no code is accepted', r2.ok === true);
  check('status connected', bridge.status().connected === true);
  // Which build Chrome is running cannot be guessed from the app's own files:
  // an app update leaves the old extension loaded until it is reloaded.
  check('the loaded extension version is reported', bridge.status().extensionVersion === '0.3.1', bridge.status().extensionVersion);
  w2.close();
  await delay(60);
  check('disconnect clears status', bridge.status().connected === false);
  check('and forgets the version with it', bridge.status().extensionVersion === '');

  // Request/response round trip with a fake extension.
  const w3 = await open(`ws://127.0.0.1:${port}`, 'chrome-extension://testext');
  await hello(w3, '123456');
  w3.on('message', (raw) => {
    const frame = JSON.parse(raw.toString());
    if (frame.id) w3.send(JSON.stringify({ id: frame.id, ok: true, result: { done: true, cmd: frame.cmd } }));
  });
  const result = await bridge.call('read', { maxChars: 5 });
  check('call resolves result', result.done === true && result.cmd === 'read');

  await bridge.call('click', { selector: '#go', ref: 'e9' });
  const auditLines = readAudit();
  check('audit written for a write command', auditLines.some((l) => l.cmd === 'click' && l.selector === '#go'));
  check('audit covers read commands too', auditLines.some((l) => l.cmd === 'read' && l.ok === true));
  check('audit records the ref that was used', auditLines.some((l) => l.cmd === 'click' && l.ref === 'e9'));
  check('audit always carries a tabId field', auditLines.every((l) => Object.prototype.hasOwnProperty.call(l, 'tabId')));
  w3.close();

  // A connected extension that never answers must time out.
  const w4 = await open(`ws://127.0.0.1:${port}`, 'chrome-extension://testext');
  await hello(w4, '123456');
  let timeoutCode = '';
  try {
    await bridge.call('read', {}, { timeoutMs: 60 });
  } catch (err) {
    timeoutCode = err.code;
  }
  check('silent extension times out', timeoutCode === 'TIMEOUT', `code=${timeoutCode}`);
  check('a timed-out command is audited as a failure', readAudit().some((l) => l.cmd === 'read' && l.ok === false));
  w4.close();

  await bridge.stop();
  check('stop disables', bridge.status().enabled === false);
  let disabledCode = '';
  try {
    await bridge.call('read', {});
  } catch (err) {
    disabledCode = err.code;
  }
  check('call after stop is DISABLED', disabledCode === 'DISABLED', `code=${disabledCode}`);

  // --- every tab the user has open is usable: nothing has to be handed over ---
  const openBridge = b.createBrowserBridge({ port: 0, extensionId: 'testext' });
  const openPort = (await openBridge.start()).port;

  const w5 = await open(`ws://127.0.0.1:${openPort}`, 'chrome-extension://testext');
  await hello(w5, '123456');
  w5.on('message', (raw) => {
    const frame = JSON.parse(raw.toString());
    if (!frame.id) return;
    w5.send(
      JSON.stringify({
        id: frame.id,
        ok: true,
        result: { done: true, cmd: frame.cmd, tabId: frame.args ? frame.args.tab : undefined },
      })
    );
  });

  check('a named tab is used with nothing handed over', (await openBridge.call('read', { tab: 99 })).tabId === 99);
  // No tab named: the extension falls back to the tab the user is looking at.
  check('a call that names no tab goes to the extension', (await openBridge.call('read', {})).tabId === undefined);
  check('a write on any tab is accepted', (await openBridge.call('click', { tab: 99, ref: 'e1' })).tabId === 99);
  check('goto may take any tab to another site', (await openBridge.call('goto', { tab: 7, url: 'https://www.tiktok.com/upload' })).tabId === 7);
  // `open` always makes a tab of its own, so a tab named here is never reused.
  check('open ignores a named tab and opens a new one', (await openBridge.call('open', { url: 'https://youtube.com', tab: 7 })).tabId === undefined);
  check('listing tabs is never refused', (await openBridge.call('tabs-real', {})).done === true);

  const activity = [];
  openBridge.onActivity((entry) => activity.push(entry));
  await openBridge.call('click', { tab: 7, ref: 'e1' });
  check('activity carries the tab and the ref', activity.length === 1 && activity[0].cmd === 'click' && activity[0].tabId === 7 && activity[0].ref === 'e1', JSON.stringify(activity));
  check('activity is stamped', Number.isFinite(Date.parse(activity[0].ts)));

  w5.close();
  await openBridge.stop();
}

main()
  .then(() => {
    if (failed) process.exit(1);
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });