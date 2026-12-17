/**
 * The door other programs read through must leak nothing and open nothing.
 *
 * What this guards: the app publishes a port and a token in the data root, and
 * a local process of another program reads tabs with it. The failure worth
 * testing is not "it works" but the three refusals that make it safe — a request
 * with no token, a request a web page could make, and anything that would
 * change the page — plus the scoping that keeps the person's other tabs out of
 * an answer.
 *
 * Run from app/:   node scripts/selftest-browser-gateway.js
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createBrowserGateway, looksLikeBrowser, pickArgs, sameSecret } = require('../src/browser-gateway');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const TOOLS = {
  browser_tabs: { write: false, cmd: 'tabs' },
  browser_find_tab: { write: false, cmd: 'tabs-real' },
  browser_read: { write: false, cmd: 'read' },
  browser_snapshot: { write: false, cmd: 'snapshot' },
  browser_click: { write: true, cmd: 'click' },
  browser_eval: { write: true, cmd: 'eval' },
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-gateway-'));
const descriptorPath = path.join(tmp, 'browser-gateway.json');

const calls = [];
const audits = [];
let allowed = { ok: true };

const TABLES = {
  tabs: {
    // The door asks for the annotated listing, which is what `main.js` maps
    // `tabs` to; rows carry `claimed`/`owned` and no markers means "not yours".
    tabs: [
      { id: 11, title: 'handed over', url: 'http://router/', claimed: true, owned: false },
      { id: 12, title: 'the person\u2019s own', url: 'https://mail.example/', claimed: false, owned: false },
      { id: 13, title: 'agent tab', url: 'https://example.com/', claimed: false, owned: true },
    ],
    handedOver: [11],
    openedByAgent: [13],
  },
  'tabs-real': {
    windowId: 1,
    tabs: [
      { id: 11, title: 'handed over', claimed: true, owned: false },
      { id: 12, title: 'the person\u2019s own', claimed: false, owned: false },
    ],
    handedOver: [11],
    openedByAgent: [],
    total: 2,
  },
  read: { tabId: 11, url: 'http://router/', title: 'T626ProV2', text: 'SSID: secret' },
};

/** The app's own scope rule, repeated here so the test checks a real narrowing. */
function scope(tool, result) {
  if (!result || !Array.isArray(result.tabs)) return result;
  if (tool !== 'browser_tabs' && tool !== 'browser_find_tab') return result;
  const tabs = result.tabs.filter((tab) => tab.claimed || tab.owned);
  const ids = new Set(tabs.map((tab) => tab.id));
  const out = { ...result, tabs };
  if (Array.isArray(result.handedOver)) out.handedOver = result.handedOver.filter((id) => ids.has(id));
  if (Array.isArray(result.openedByAgent)) out.openedByAgent = result.openedByAgent.filter((id) => ids.has(id));
  return out;
}

function fakeCall(cmd, args) {
  calls.push({ cmd, args });
  if (cmd === 'read' && Number(args && args.tab) === 99) {
    const err = new Error('That tab belongs to the person and was not handed over.');
    err.code = 'NOT_CLAIMED';
    return Promise.reject(err);
  }
  return Promise.resolve(TABLES[cmd] || {});
}

function request(port, { method = 'GET', path: p = '/health', token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: p,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}),
          ...headers,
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
    req.on('error', reject);
    if (text) req.write(text);
    req.end();
  });
}

(async () => {
  const gateway = createBrowserGateway({
    call: fakeCall,
    tools: TOOLS,
    callable: () => allowed,
    scope,
    audit: (entry) => audits.push(entry),
    log: () => {},
    descriptorPath,
    version: '9.9.9-test',
  });

  const started = await gateway.start();
  check('the door listens on a random loopback port', started.ok === true && started.port > 0, JSON.stringify(started));

  const info = (() => {
    try {
      return JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    } catch {
      return null;
    }
  })();
  check('a descriptor is published for other programs', Boolean(info && info.port === started.port), JSON.stringify(info && { port: info.port }));
  check('the descriptor carries a token', Boolean(info && typeof info.token === 'string' && info.token.length >= 32));
  check('the token string is not the real secret alone', sameSecret(info.token, info.token) && !sameSecret(info.token, `${info.token}x`));
  const mode = (() => {
    try {
      return fs.statSync(descriptorPath).mode & 0o777;
    } catch {
      return -1;
    }
  })();
  if (process.platform === 'win32') {
    console.log('SKIP the descriptor mode check: Windows protects the data folder with ACLs, not POSIX bits');
  } else {
    check('only the person\u2019s own account can read the descriptor', mode === 0o600, `mode ${mode.toString(8)}`);
  }

  const noToken = await request(started.port);
  check('a request without the token is refused', noToken.status === 401 && noToken.body.code === 'UNAUTHORIZED', JSON.stringify(noToken.body));

  const badToken = await request(started.port, { token: 'not-the-token' });
  check('a wrong token is refused', badToken.status === 401);

  const health = await request(started.port, { token: info.token });
  check('health answers with the token', health.status === 200 && health.body.ok === true && health.body.version === '9.9.9-test', JSON.stringify(health.body));
  check('health advertises read-only', health.body.readOnly === true);
  check(
    'health lists no command that changes a page',
    Array.isArray(health.body.tools) && !health.body.tools.includes('browser_click') && health.body.tools.includes('browser_read'),
    JSON.stringify(health.body.tools)
  );

  const fromPage = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_read', args: { tab: 11 }, client: 'a web page' },
    headers: { origin: 'https://evil.example' },
  });
  check('a request a web page made is refused even with the right token', fromPage.status === 403 && fromPage.body.code === 'BROWSER_REQUEST', JSON.stringify(fromPage.body));
  check('looksLikeBrowser spots Origin and Referer', looksLikeBrowser({ headers: { origin: 'x' } }) && looksLikeBrowser({ headers: { referer: 'x' } }) && !looksLikeBrowser({ headers: {} }));

  const read = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_read', args: { tab: 11, maxChars: 100 }, client: 'codex' },
  });
  check('a read-only tool answers through the door', read.status === 200 && read.body.ok === true && read.body.result.text === 'SSID: secret', JSON.stringify(read.body));
  check('the app\u2019s bridge went through the real command', calls.some((call) => call.cmd === 'read' && call.args.tab === 11));

  const write = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_click', args: { tab: 11, ref: 'e1' }, client: 'codex' },
  });
  check('a tool that changes a page is refused', write.status === 403 && write.body.code === 'READ_ONLY', JSON.stringify(write.body));
  check('and it never reached the bridge', !calls.some((call) => call.cmd === 'click'));

  const unknown = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_launch_missiles', args: {}, client: 'codex' },
  });
  check('a tool that does not exist is refused', unknown.status === 404 && unknown.body.code === 'UNKNOWN_TOOL');

  const badJson = await request(started.port, { method: 'POST', path: '/call', token: info.token, body: 'not json' });
  check('a body that is not JSON is refused', badJson.status === 400 && badJson.body.code === 'BAD_ARGS');

  allowed = { ok: false, code: 'DISABLED', message: 'Other programs are not allowed right now.' };
  const disabled = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_read', args: { tab: 11 }, client: 'codex' },
  });
  check('the app\u2019s own switch can close the door', disabled.status === 403 && disabled.body.code === 'DISABLED', JSON.stringify(disabled.body));
  allowed = { ok: true };

  const tabList = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_tabs', args: {}, client: 'codex' },
  });
  const listed = (tabList.body && tabList.body.result && tabList.body.result.tabs) || [];
  check(
    'only handed-over and agent tabs are listed',
    listed.length === 2 && listed.every((tab) => tab.id !== 12),
    JSON.stringify(listed.map((tab) => tab.id))
  );
  check(
    'a row with no claim is dropped even when the extension sent it',
    !listed.some((tab) => tab.title === 'the person\u2019s own')
  );
  check(
    'the id arrays are narrowed with the rows',
    Array.isArray(tabList.body.result.handedOver) &&
      tabList.body.result.handedOver.every((id) => listed.some((tab) => tab.id === id)),
    JSON.stringify(tabList.body.result.handedOver)
  );

  const findTab = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_find_tab', args: { match: 'mail' }, client: 'codex' },
  });
  const found = (findTab.body && findTab.body.result && findTab.body.result.tabs) || [];
  check('a search cannot surface the person\u2019s own tab', found.every((tab) => tab.id !== 12), JSON.stringify(found.map((tab) => tab.id)));

  const refusedTab = await request(started.port, {
    method: 'POST',
    path: '/call',
    token: info.token,
    body: { tool: 'browser_read', args: { tab: 99 }, client: 'codex' },
  });
  check(
    'the bridge\u2019s own claim check still answers, with its code',
    refusedTab.status === 200 && refusedTab.body.ok === false && refusedTab.body.code === 'NOT_CLAIMED',
    JSON.stringify(refusedTab.body)
  );

  check(
    'the audit names the client and the tool',
    audits.some((entry) => entry.client === 'codex' && entry.tool === 'browser_read') &&
      audits.some((entry) => entry.code === 'READ_ONLY'),
    JSON.stringify(audits.slice(0, 2))
  );
  check(
    'the audit keeps no page text and no token',
    audits.every((entry) => !JSON.stringify(entry).includes('SSID') && !JSON.stringify(entry).includes(info.token)),
    JSON.stringify(audits[0])
  );
  check('the audit records only the fields worth keeping', (() => {
    const picked = pickArgs({ tab: 11, maxChars: 100, files: ['/etc/passwd'], text: 'typing' });
    return picked && picked.tab === 11 && picked.maxChars === 100 && !('files' in picked) && !('text' in picked);
  })());

  {
  // Changes: a write asks the app first, and only a yes reaches the bridge.
  const asked = [];
  let mode = 'read-only';
  let answer = 'yes';
  const writeDoor = createBrowserGateway({
    call: fakeCall,
    tools: TOOLS,
    callable: () => ({ ok: true }),
    scope,
    audit: () => {},
    log: () => {},
    descriptorPath: path.join(tmp, 'write-door.json'),
    version: '9.9.9-test',
    writesAllowed: () => mode === 'ask',
    confirmedWrite: async ({ tool, cmd, args, client }) => {
      asked.push({ tool, cmd, args, client });
      if (answer !== 'yes') throw Object.assign(new Error('The person did not approve this.'), { code: 'CANCELLED' });
      return fakeCall(cmd, args, {});
    },
  });
  const writeStarted = await writeDoor.start();
  const writeInfo = JSON.parse(fs.readFileSync(path.join(tmp, 'write-door.json'), 'utf8'));
  const callWrite = (body) => request(writeStarted.port, { method: 'POST', path: '/call', token: writeInfo.token, body });

  const refusedRO = await callWrite({ tool: 'browser_click', args: { tab: 11, ref: 'e1' }, client: 'codex' });
  check('read-only mode refuses a change before anyone is asked', refusedRO.status === 403 && refusedRO.body.code === 'READ_ONLY' && asked.length === 0, JSON.stringify(refusedRO.body));

  mode = 'ask';
  const health2 = await request(writeStarted.port, { method: 'GET', path: '/health', token: writeInfo.token });
  check('ask mode advertises the change tools', health2.body.readOnly === false && health2.body.tools.includes('browser_click'), JSON.stringify(health2.body));

  const approved = await callWrite({ tool: 'browser_click', args: { tab: 11, ref: 'e1' }, client: 'codex' });
  check('an approved change answers through the door', approved.status === 200 && approved.body.ok === true, JSON.stringify(approved.body));
  check('the person was asked for that exact action, with the caller named', asked.length === 1 && asked[0].tool === 'browser_click' && asked[0].cmd === 'click' && asked[0].client === 'codex' && asked[0].args.ref === 'e1', JSON.stringify(asked));
  check('and the approved change reached the bridge', calls.some((call) => call.cmd === 'click' && call.args.ref === 'e1'));

  answer = 'no';
  const declined = await callWrite({ tool: 'browser_click', args: { tab: 11, ref: 'e2' }, client: 'codex' });
  check('a declined change answers with CANCELLED', declined.status === 200 && declined.body.ok === false && declined.body.code === 'CANCELLED', JSON.stringify(declined.body));
  check('a declined change never reached the bridge', !calls.some((call) => call.cmd === 'click' && call.args.ref === 'e2'));
  answer = 'yes';
  await writeDoor.stop();
  }

  await gateway.stop();
  check('closing the door removes its descriptor', fs.existsSync(descriptorPath) === false);
  let alive = true;
  try {
    await request(started.port, { token: info.token });
  } catch {
    alive = false;
  }
  check('nothing answers after it closes', alive === false);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})();
