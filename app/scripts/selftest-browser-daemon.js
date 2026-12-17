/**
 * The browser daemon runs browser control without the app window.
 *
 * What this guards: the daemon must never fight the app for the extension port.
 * The checks: the app refuses to share control with a running daemon and a
 * daemon refuses to start while the app holds it; a stale owner record is
 * ignored; the door answers only with its token; a change runs without a prompt
 * but still needs a tab; every change is written to the audit log; stop leaves
 * nothing behind; and the app can take over from a daemon by asking it to stop.
 *
 * Run from app/:   node scripts/selftest-browser-daemon.js
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
const browserOwner = require('../src/browser-owner');
const { startBrowserDaemon } = require('../src/browser-daemon');
const { EXTENSION_ID } = require('../src/browser-bridge');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(50);
  }
  return false;
}

function request(port, token, method, pathname, body) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: pathname,
        headers: {
          authorization: `Bearer ${token}`,
          ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.setTimeout(10000, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    if (text) req.write(text);
    req.end();
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-daemon-'));
  const ownerFile = path.join(tmp, 'browser-owner.json');
  const doorFile = path.join(tmp, 'browser-gateway.json');

  // 1. The owner record is written, read back, and removed only by its own process.
  browserOwner.claimOwner(tmp, { kind: 'app', port: 1 });
  check('a claimed record is read back', browserOwner.liveOwner(tmp)?.kind === 'app');
  browserOwner.releaseOwner(tmp, process.pid + 1);
  check('a release from another pid leaves the record alone', browserOwner.readOwner(tmp) !== null);
  browserOwner.releaseOwner(tmp, process.pid);
  check('a release from the owner removes the record', browserOwner.readOwner(tmp) === null);

  // 2. A record whose process is gone is stale.
  fs.writeFileSync(ownerFile, JSON.stringify({ kind: 'daemon', pid: 2147483646, port: 1 }));
  check('a record of a dead process is ignored', browserOwner.liveOwner(tmp) === null);
  fs.rmSync(ownerFile, { force: true });

  // 3. The app holds control, so the daemon refuses to start on top of it.
  browserOwner.claimOwner(tmp, { kind: 'app', port: 1 });
  let refused = null;
  try {
    await startBrowserDaemon({ dataRoot: tmp, port: 0 });
  } catch (err) {
    refused = err;
  }
  check('a daemon refuses to start while the app holds control', refused && refused.code === 'OWNED', refused && refused.message);
  fs.rmSync(ownerFile, { force: true });

  // 4. A daemon starts, publishes its door, and claims the record.
  const daemon = await startBrowserDaemon({ dataRoot: tmp, port: 0, bundledVersion: '0.6.0', version: 'test' });
  check('the daemon claims the owner record', browserOwner.liveOwner(tmp)?.kind === 'daemon');
  const door = JSON.parse(fs.readFileSync(doorFile, 'utf8'));
  check('the door is published read-write with a token', door.port > 0 && door.token.length > 20 && door.readOnly === false);

  let second = null;
  try {
    await startBrowserDaemon({ dataRoot: tmp, port: 0 });
  } catch (err) {
    second = err;
  }
  check('a second daemon is refused', second && second.code === 'OWNED', second && second.message);

  // 5. A fake extension pairs with the daemon and answers its commands.
  const received = [];
  const extension = new WebSocket(`ws://127.0.0.1:${daemon.port}`, {
    headers: { origin: `chrome-extension://${EXTENSION_ID}` },
  });
  extension.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    if (typeof msg.cmd !== 'string') return;
    received.push(msg);
    extension.send(JSON.stringify({ id: msg.id, ok: true, result: { cmd: msg.cmd, tab: msg.args && msg.args.tab } }));
  });
  await new Promise((resolve, reject) => {
    extension.once('open', resolve);
    extension.once('error', reject);
  });
  extension.send(JSON.stringify({ type: 'hello', extensionVersion: '0.6.0' }));
  check('the extension pairs with the daemon', await waitFor(() => daemon.status().connected));

  const health = await request(door.port, door.token, 'GET', '/health');
  check('health answers with the token', health.body && health.body.ok === true && health.body.readOnly === false, JSON.stringify(health.body));

  const unauth = await request(door.port, 'wrong-token', 'GET', '/health');
  check('a wrong token is refused', unauth.status === 401);

  const read = await request(door.port, door.token, 'POST', '/call', { tool: 'browser_tabs', args: {}, client: 'selftest' });
  check('a read answers through the door', read.body && read.body.ok === true, JSON.stringify(read.body));

  const click = await request(door.port, door.token, 'POST', '/call', {
    tool: 'browser_click',
    args: { tab: 7, ref: 'e1' },
    client: 'selftest',
  });
  check(
    'a change runs with no prompt',
    click.body && click.body.ok === true && received.some((m) => m.cmd === 'click' && m.args.tab === 7),
    JSON.stringify(click.body)
  );

  const noTab = await request(door.port, door.token, 'POST', '/call', {
    tool: 'browser_type',
    args: { text: 'x' },
    client: 'selftest',
  });
  check('a change without a tab is still refused', noTab.body && noTab.body.code === 'BAD_ARGS', JSON.stringify(noTab.body));

  const badUpload = await request(door.port, door.token, 'POST', '/call', {
    tool: 'browser_upload',
    args: { tab: 7, files: ['relative.txt'] },
    client: 'selftest',
  });
  check('an upload with a relative path is refused before Chrome', badUpload.body && badUpload.body.code === 'BAD_ARGS', JSON.stringify(badUpload.body));

  const audit = fs.readFileSync(path.join(tmp, 'browser-audit.log'), 'utf8');
  check('the change is in the audit log', audit.includes('"cmd":"click"'));

  // 6. Stop leaves nothing behind.
  extension.close();
  await daemon.stop();
  check('stop removes the door', !fs.existsSync(doorFile));
  check('stop releases the owner record', browserOwner.readOwner(tmp) === null);
  let answering = true;
  try {
    await request(door.port, door.token, 'GET', '/health');
  } catch {
    answering = false;
  }
  check('nothing answers after stop', answering === false);

  // 7. The app takes over from a daemon by asking it to stop.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  browserOwner.claimOwner(tmp, { kind: 'daemon', pid: child.pid, port: 1 });
  const gone = await browserOwner.stopDaemon(tmp, { waitMs: 8000 });
  await exited;
  check('stopDaemon ends a running daemon', gone === true && browserOwner.liveOwner(tmp) === null);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('FAIL unexpected error', err);
  process.exit(1);
});
