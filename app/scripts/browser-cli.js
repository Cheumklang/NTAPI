/**
 * ntapi-browser — browser tabs for other agents on this computer.
 *
 * Meant for other agents on the same computer (a coding CLI, a script, an IDE).
 * It talks to the door published in `browser-gateway.json`, so it needs no
 * Electron, no extension and no key beyond that file. Reads come straight back.
 * If no door answers, it starts the browser daemon (scripts/browser-daemon.js)
 * in the background. While NTAPI itself holds browser control, a change asks the
 * person in NTAPI first, each time. The daemon has no window, so there a change
 * runs as soon as it is asked for; each one is written to browser-audit.log.
 *
 *   ntapi-browser health
 *   ntapi-browser tabs
 *   ntapi-browser find <text>
 *   ntapi-browser snapshot --tab <id>
 *   ntapi-browser read --tab <id> [--selector "#ssid"] [--max-chars 4000]
 *   ntapi-browser open <url>
 *   ntapi-browser upload --tab <id> --file <path> [--file <path>] [--text "Upload" | --selector <css> | --ref <ref>]
 *   ntapi-browser download --tab <id> (--url <url> | --text <link> | --selector <css> | --ref <ref>) [--timeout-ms <n>]
 *   ntapi-browser call <browser_tool> [json-args]
 *
 * Exit codes: 0 ok · 1 refused/error · 2 no gateway (no door answers and the
 * browser daemon could not start).
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const browserOwner = require('../src/browser-owner');

const CLIENT = process.env.NTAPI_CLIENT_NAME || 'ntapi-browser';

/** Every descriptor that parses, newest first. A stale one is skipped by asking it. */
function descriptorCandidates() {
  const out = [];
  if (process.env.NTAPI_GATEWAY_FILE) out.push(process.env.NTAPI_GATEWAY_FILE);
  // The shared folder first; on Windows also the folder an older build used.
  const bases = [browserOwner.defaultDataRoot()];
  if (process.platform === 'win32') bases.push(path.join(process.env.LOCALAPPDATA || os.homedir(), 'NTAPI'));
  for (const base of [...new Set(bases)]) {
    out.push(path.join(base, 'browser-gateway.json'));
    // Profiles live one level down; each running profile publishes its own door.
    try {
      for (const name of fs.readdirSync(path.join(base, 'profiles'))) {
        out.push(path.join(base, 'profiles', name, 'browser-gateway.json'));
      }
    } catch {}
  }
  const found = [];
  for (const file of out) {
    try {
      const info = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (info && info.port && info.token) found.push({ file, info });
    } catch {}
  }
  found.sort((a, b) => String(b.info.startedAt || '').localeCompare(String(a.info.startedAt || '')));
  return found;
}

function request(info, method, pathname, body, waitMs = 40000) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const req = http.request(
      {
        host: info.host || '127.0.0.1',
        port: info.port,
        method,
        path: pathname,
        headers: {
          authorization: `Bearer ${info.token}`,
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
          resolve({ status: res.statusCode, body: parsed, raw: data });
        });
      }
    );
    req.setTimeout(waitMs, () => req.destroy(new Error(`the app did not answer in ${Math.round(waitMs / 1000)}s`)));
    req.on('error', reject);
    if (text) req.write(text);
    req.end();
  });
}

function usage() {
  console.error(
    [
      'ntapi-browser — browser tabs for other agents on this computer',
      '',
      '  ntapi-browser health',
      '  ntapi-browser tabs',
      '  ntapi-browser find <text>',
      '  ntapi-browser snapshot --tab <id>',
      '  ntapi-browser read --tab <id> [--selector <css>] [--max-chars <n>]',
      '  ntapi-browser console --tab <id> [--errors] [--limit <n>]',
      '  ntapi-browser network --tab <id> [--failed] [--limit <n>]',
      '  ntapi-browser open <url>',
      '  ntapi-browser upload --tab <id> --file <path> [--file <path>] [--text <button> | --selector <css> | --ref <ref>]',
      '  ntapi-browser download --tab <id> (--url <url> | --text <link> | --selector <css> | --ref <ref>) [--timeout-ms <n>]',
      '  ntapi-browser call <browser_tool> [json-args]',
      '',
      'While NTAPI holds browser control, a change asks the person first. The daemon runs what it is asked.',
    ].join('\n')
  );
}

/** Every value given for a repeated flag, e.g. several `--file` options. */
function manyFlags(argv, name) {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === `--${name}` && argv[i + 1] !== undefined) {
      out.push(argv[i + 1]);
      i += 1;
    } else if (argv[i].startsWith(`--${name}=`)) {
      out.push(argv[i].slice(name.length + 3));
    }
  }
  return out;
}

/** `--flag value`, `--flag=value`, and bare `--flag`. */
function parseFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[name] = next;
      i += 1;
    } else {
      flags[name] = true;
    }
  }
  return { flags, rest };
}

function numberFlag(flags, name) {
  if (flags[name] === undefined) return undefined;
  const value = Number(flags[name]);
  return Number.isFinite(value) ? value : undefined;
}

/** The first descriptor whose door answers. A stale one (its app has quit) is skipped. */
async function findLiveGateway(candidates) {
  for (const candidate of candidates) {
    try {
      await request(candidate.info, 'GET', '/health', undefined, 4000);
      return candidate;
    } catch {}
  }
  return null;
}

/**
 * No door answers. Start the browser daemon in the background, unless NTAPI holds
 * browser control (then its door should have answered), and wait for its door.
 */
async function ensureDaemon() {
  const root = browserOwner.defaultDataRoot();
  const holder = browserOwner.liveOwner(root);
  if (holder && holder.kind === 'app') {
    console.error('ntapi-browser: NTAPI holds browser control, but its door does not answer. Restart NTAPI and try again.');
    return null;
  }
  fs.mkdirSync(root, { recursive: true });
  const logFile = path.join(root, 'browser-daemon.log');
  const log = fs.openSync(logFile, 'a');
  let exited = false;
  let spawnError = null;
  const child = spawn(process.execPath, [path.join(__dirname, 'browser-daemon.js')], {
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
    cwd: path.join(__dirname, '..'),
  });
  child.on('error', (err) => {
    spawnError = err;
  });
  child.on('exit', () => {
    exited = true;
  });
  child.unref();
  fs.closeSync(log);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !exited && !spawnError) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const found = await findLiveGateway(descriptorCandidates());
    if (found) return found;
  }
  const reason = spawnError ? ` (${spawnError.message})` : exited ? ' (it exited)' : '';
  console.error(`ntapi-browser: the browser daemon did not answer${reason}. Log: ${logFile}`);
  return null;
}

async function main(argv) {
  const [command, ...others] = argv;
  if (!command || command === 'help' || command === '-h' || command === '--help') {
    usage();
    return 0;
  }

  let found = await findLiveGateway(descriptorCandidates());

  if (command === 'health') {
    if (!found) {
      console.error('ntapi-browser: no gateway answers. Open NTAPI with browser control on, or run `node scripts/browser-daemon.js`.');
      return 2;
    }
    const res = await request(found.info, 'GET', '/health');
    console.log(JSON.stringify({ ...res.body, gateway: found.file }, null, 2));
    return res.body && res.body.ok ? 0 : 1;
  }

  if (!found) {
    found = await ensureDaemon();
    if (!found) return 2;
  }
  const info = found.info;

  const { flags, rest } = parseFlags(others);
  let tool = '';
  let args = {};
  if (command === 'call') {
    tool = String(rest[0] || '');
    if (!tool) {
      usage();
      return 2;
    }
    if (rest[1]) {
      try {
        args = JSON.parse(rest[1]);
      } catch {
        console.error('ntapi-browser: the second argument of `call` must be JSON.');
        return 2;
      }
    }
  } else if (command === 'tabs') {
    tool = 'browser_tabs';
    if (flags.focus) args.focus = true;
  } else if (command === 'find') {
    tool = 'browser_find_tab';
    args.match = String(rest[0] || '');
    const limit = numberFlag(flags, 'limit');
    if (limit) args.limit = limit;
  } else if (command === 'snapshot') {
    tool = 'browser_snapshot';
  } else if (command === 'read') {
    tool = 'browser_read';
    if (flags.selector) args.selector = String(flags.selector);
    const maxChars = numberFlag(flags, 'max-chars');
    if (maxChars) args.maxChars = maxChars;
  } else if (command === 'console') {
    tool = 'browser_console';
    if (flags.errors) args.onlyErrors = true;
    const limit = numberFlag(flags, 'limit');
    if (limit) args.limit = limit;
  } else if (command === 'network') {
    tool = 'browser_network';
    if (flags.failed) args.onlyFailed = true;
    const limit = numberFlag(flags, 'limit');
    if (limit) args.limit = limit;
  } else if (command === 'open') {
    tool = 'browser_open';
    if (!rest[0]) {
      usage();
      return 2;
    }
    args.url = String(rest[0]);
  } else if (command === 'upload') {
    tool = 'browser_upload';
    const files = manyFlags(others, 'file').map((file) => path.resolve(file));
    if (!files.length) {
      console.error('ntapi-browser: upload needs at least one --file <path>.');
      return 2;
    }
    args.files = files;
    if (flags.text) args.text = String(flags.text);
    if (flags.selector) args.selector = String(flags.selector);
    if (flags.ref) args.ref = String(flags.ref);
  } else if (command === 'download') {
    tool = 'browser_download';
    if (flags.url) args.url = String(flags.url);
    if (flags.ref) args.ref = String(flags.ref);
    if (flags.selector) args.selector = String(flags.selector);
    if (flags.text) args.text = String(flags.text);
    const waitMs = numberFlag(flags, 'timeout-ms');
    if (waitMs) args.timeoutMs = waitMs;
  } else {
    usage();
    return 2;
  }

  const tab = numberFlag(flags, 'tab');
  if (tab !== undefined) args.tab = tab;

  // A change waits for the person to answer NTAPI's dialog, so the wait is long.
  const waitMs = tool === 'browser_download' ? 17 * 60 * 1000 : 10 * 60 * 1000;
  const res = await request(info, 'POST', '/call', { tool, args, client: CLIENT }, waitMs);
  const body = res.body || {};
  if (body.ok === true) {
    console.log(JSON.stringify(body.result, null, 2));
    return 0;
  }
  console.error(JSON.stringify({ ok: false, code: body.code || `http-${res.status}`, message: body.message || res.raw }, null, 2));
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`ntapi-browser: ${err && err.message ? err.message : err}`);
    process.exit(1);
  }
);
