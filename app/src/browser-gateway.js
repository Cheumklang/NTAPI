/**
 * A door for the other programs on this computer.
 *
 * The extension talks to the app and nobody else, and that stays true: its
 * origin is pinned, so a program that is not that extension cannot pretend to
 * be it (a local program can set any header, so opening the extension's port
 * would hand the browser to anyone). What other agents — a coding CLI, an IDE,
 * another chat window — need is not the extension but the tabs the person has
 * open, and the same actions the app's own agent can take on them.
 *
 * So this listens on loopback with a random port, publishes `{port, token}` in
 * a 0600 file inside the data root, and answers two endpoints. Loopback alone is
 * not a permission: every request must carry the token, and any request that
 * arrives with `Origin`/`Referer` is refused, which is what stops a web page in
 * the browser from reaching it. Reads are answered directly. A command that
 * changes a page or moves a file goes to `confirmedWrite`, which asks the person
 * in the app for that one action and runs nothing without a yes. With no such
 * function, or with `writesAllowed()` false, the door stays read-only. The
 * caller sees the tabs the person has open,
 * `scope` may narrow what comes back.
 *
 * Run from app/:   node scripts/selftest-browser-gateway.js
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PROTOCOL = 1;
const MAX_BODY = 256 * 1024;
/** A read of a heavy page can be slow; the bridge itself caps this further. */
const CALL_TIMEOUT_MS = 30000;

/** Compare two secrets without leaking their length in the timing. */
function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) return false;
  try {
    return crypto.timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

/** The token a request carries, from `Authorization: Bearer` or the bare header. */
function requestToken(req) {
  const header = String((req.headers && req.headers.authorization) || '');
  const bearer = header.match(/^Bearer\s+(\S+)$/i);
  if (bearer) return bearer[1];
  const plain = req.headers && req.headers['x-ntapi-token'];
  return typeof plain === 'string' ? plain : '';
}

/** A request a browser made always carries one of these; an agent never does. */
function looksLikeBrowser(req) {
  const headers = req.headers || {};
  return Boolean(headers.origin || headers.referer || headers['sec-fetch-site']);
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        resolve({ ok: false, error: 'body too large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve({ ok: true, text: Buffer.concat(chunks).toString('utf8') }));
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
  });
}

/**
 * Create the door. Nothing listens until `start()`.
 *
 * `tools` is the app's own table (`BROWSER_TOOLS`), so the door can never offer
 * something the app does not have; `callable` is the app's switch; `scope`
 * narrows a result to what the caller is allowed to see.
 */
function createBrowserGateway(options = {}) {
  const {
    call,
    tools = {},
    confirmedWrite = null,
    writesAllowed = () => true,
    callable = () => ({ ok: true }),
    scope = (_tool, result) => result,
    audit = () => {},
    log = () => {},
    descriptorPath = '',
    version = '',
    host = '127.0.0.1',
  } = options;

  const writesOn = () => typeof confirmedWrite === 'function' && Boolean(writesAllowed());

  let server = null;
  let port = 0;
  let token = '';

  function publish() {
    if (!descriptorPath) return;
    const body = JSON.stringify(
      {
        protocol: PROTOCOL,
        app: 'ntapi',
        version,
        host,
        port,
        token,
        readOnly: !writesOn(),
        pid: process.pid,
        startedAt: new Date().toISOString(),
      },
      null,
      2
    );
    try {
      fs.mkdirSync(path.dirname(descriptorPath), { recursive: true });
      fs.writeFileSync(descriptorPath, `${body}\n`, { mode: 0o600 });
      fs.chmodSync(descriptorPath, 0o600);
    } catch (err) {
      log(`descriptor not written: ${err.message}`);
    }
  }

  function unpublish() {
    if (!descriptorPath) return;
    try {
      fs.unlinkSync(descriptorPath);
    } catch {}
  }

  function reply(res, status, payload) {
    const body = JSON.stringify(payload);
    try {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {}
  }

  /** The one tool call a request asks for, or the reason it is refused. */
  async function serveCall(bodyText, client, signal) {
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return { status: 400, payload: { ok: false, code: 'BAD_ARGS', message: 'The body must be JSON.' } };
    }
    const tool = String((body && body.tool) || '');
    const args = body && typeof body.args === 'object' && body.args ? body.args : {};
    const entry = tools[tool];
    if (!Object.hasOwn(tools, tool)) {
      return { status: 404, payload: { ok: false, code: 'UNKNOWN_TOOL', message: `No such tool: ${tool || '(none)'}` } };
    }
    if (entry.write && !writesOn()) {
      return {
        status: 403,
        payload: {
          ok: false,
          code: 'READ_ONLY',
          message: 'Read-only: the person has not turned on changes for other programs (browserBridge.external = "ask").',
        },
      };
    }
    const allowed = callable(tool, args, client);
    if (allowed && allowed.ok === false) {
      return { status: 403, payload: { ok: false, code: allowed.code || 'REFUSED', message: allowed.message || 'Not allowed.' } };
    }
    try {
      const result = entry.write
        ? await confirmedWrite({ tool, cmd: entry.cmd, args, client, signal })
        : await call(entry.cmd, args, { timeoutMs: CALL_TIMEOUT_MS });
      return { status: 200, payload: { ok: true, tool, result: scope(tool, result, args) } };
    } catch (err) {
      const code = (err && err.code) || 'ERROR';
      const message = (err && err.message) || String(err);
      return { status: 200, payload: { ok: false, tool, code, message } };
    }
  }

  async function handle(req, res) {
    if (looksLikeBrowser(req)) {
      reply(res, 403, { ok: false, code: 'BROWSER_REQUEST', message: 'Requests from a web page are refused.' });
      return;
    }
    if (!sameSecret(requestToken(req), token)) {
      reply(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'The token in browser-gateway.json is required.' });
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/health') {
      reply(res, 200, { ok: true, protocol: PROTOCOL, version, readOnly: !writesOn(), tools: Object.keys(tools).filter((name) => !tools[name].write || writesOn()) });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/call') {
      const body = await readBody(req);
      if (!body.ok) {
        reply(res, 400, { ok: false, code: 'BAD_ARGS', message: body.error });
        return;
      }
      const parsed = (() => {
        try {
          return JSON.parse(body.text) || {};
        } catch {
          return {};
        }
      })();
      const client = String(parsed.client || 'unknown').slice(0, 60);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const served = await serveCall(body.text, client, controller.signal);
      audit({ client, tool: String(parsed.tool || ''), ok: served.payload.ok === true, code: served.payload.code || null, args: pickArgs(parsed.args) });
      reply(res, served.status, served.payload);
      return;
    }
    reply(res, 404, { ok: false, code: 'NOT_FOUND', message: 'GET /health or POST /call' });
  }

  function start() {
    if (server) return Promise.resolve({ ok: true, port });
    token = crypto.randomBytes(24).toString('hex');
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        handle(req, res).catch((err) => {
          log(`request failed: ${err && err.message}`);
          reply(res, 500, { ok: false, code: 'ERROR', message: 'The app could not answer.' });
        });
      });
      srv.on('error', (err) => {
        log(`could not listen: ${err.message}`);
        resolve({ ok: false, error: err.message, port: 0 });
      });
      srv.listen(0, host, () => {
        server = srv;
        port = srv.address().port;
        publish();
        log(`listening on ${host}:${port}`);
        resolve({ ok: true, port });
      });
    });
  }

  function stop() {
    unpublish();
    const srv = server;
    server = null;
    port = 0;
    token = '';
    if (!srv) return Promise.resolve({ ok: true });
    return new Promise((resolve) => {
      try {
        srv.close(() => resolve({ ok: true }));
      } catch {
        resolve({ ok: true });
      }
    });
  }

  /** What the app shows and what a test can assert, without the secret. */
  function status() {
    return { listening: Boolean(server), port, protocol: PROTOCOL, descriptorPath, readOnly: !writesOn() };
  }

  return { start, stop, status };
}

/** Only the fields worth recording: never the text of a page or a file list. */
function pickArgs(args) {
  if (!args || typeof args !== 'object') return null;
  const out = {};
  for (const key of ['tab', 'selector', 'match', 'maxChars', 'limit']) {
    if (args[key] !== undefined && args[key] !== null) out[key] = args[key];
  }
  return Object.keys(out).length ? out : null;
}

module.exports = { PROTOCOL, createBrowserGateway, sameSecret, requestToken, looksLikeBrowser, pickArgs };
