/**
 * Browser control without the app window.
 *
 * `startBrowserDaemon` serves the extension's port and the `browser-gateway.json`
 * door the same way the app does, so a program reading the door sees the same
 * tools either way. The difference is who says yes to a change. There is no
 * window here, so a change asked for through the door runs as soon as it
 * arrives, and each one is written to browser-audit.log. Whenever the app is
 * running it keeps its own dialog and holds control instead.
 *
 * Run it with `node scripts/browser-daemon.js` (from app/), or let the
 * `ntapi-browser` CLI start it when no door answers.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BROWSER_TOOLS, DEFAULT_PORT, EXTENSION_ID, checkUploadFiles, createBrowserBridge } = require('./browser-bridge');
const { createBrowserGateway } = require('./browser-gateway');
const { placeDownload } = require('./browser-download');
const browserOwner = require('./browser-owner');

const CLICK_WAIT_MS = 30000;
const UPLOAD_WAIT_MS = 120000;
const DOWNLOAD_WAIT_MS = 16 * 60 * 1000;

function refusal(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * The write path with no approval step. It makes the same checks the app makes
 * (a tab is named, an upload is a real absolute file) and then runs the command.
 */
function fullAccessWriter({ bridge, dataRoot, log = () => {} }) {
  return async ({ tool, cmd, args, client }) => {
    const spec = BROWSER_TOOLS[tool];
    if (!spec || !spec.write) throw refusal('UNKNOWN_TOOL', `Not a changing tool: ${tool}`);
    const input = args && typeof args === 'object' ? { ...args } : {};
    if (tool !== 'browser_open' && !Number.isInteger(input.tab)) {
      throw refusal('BAD_ARGS', 'Name the tab with `tab`. browser_tabs lists the open tabs.');
    }
    if (tool === 'browser_upload') {
      const checked = checkUploadFiles(input.files);
      if (!checked.ok) throw refusal(checked.code, checked.message);
      input.files = checked.files;
    }
    const folder = tool === 'browser_download'
      ? path.join(dataRoot, 'outputs', 'downloads', 'external', new Date().toISOString().replace(/[:.]/g, '-'))
      : null;
    const timeoutMs = tool === 'browser_download' ? DOWNLOAD_WAIT_MS : tool === 'browser_upload' ? UPLOAD_WAIT_MS : CLICK_WAIT_MS;
    log(`${client || 'external'} -> ${tool}${Number.isInteger(input.tab) ? ` (tab ${input.tab})` : ''}`);
    const result = await bridge.call(cmd, input, { timeoutMs });
    return folder ? placeDownload(result, folder) : result;
  };
}

/**
 * Start the daemon in `dataRoot`. Throws with code OWNED when the app or another
 * daemon holds browser control, and PORT_BUSY when the extension port is taken.
 * Resolves to { port, status(), stop() }.
 */
async function startBrowserDaemon({
  dataRoot,
  port = DEFAULT_PORT,
  extensionId = EXTENSION_ID,
  bundledVersion = '',
  version = '',
  log = () => {},
} = {}) {
  if (!dataRoot) throw new Error('dataRoot is required');
  const holder = browserOwner.liveOwner(dataRoot);
  if (holder) {
    throw refusal(
      'OWNED',
      holder.kind === 'app'
        ? 'NTAPI is open and already has browser control. Use NTAPI, or close it first.'
        : `A browser daemon is already running (pid ${holder.pid}).`
    );
  }

  const auditPath = path.join(dataRoot, 'browser-audit.log');
  const bridge = createBrowserBridge({
    port,
    extensionId,
    auditPath,
    bundledVersion,
    log: (line) => log(`[bridge] ${line}`),
  });
  const gateway = createBrowserGateway({
    descriptorPath: path.join(dataRoot, 'browser-gateway.json'),
    version,
    tools: BROWSER_TOOLS,
    confirmedWrite: fullAccessWriter({ bridge, dataRoot, log }),
    writesAllowed: () => true,
    log: (line) => log(`[gateway] ${line}`),
    call: (cmd, args, opts) => bridge.call(cmd === 'tabs' ? 'tabs-real' : cmd, args, opts),
    callable: () =>
      bridge.status().connected
        ? { ok: true }
        : { ok: false, code: 'NOT_CONNECTED', message: 'The browser extension is not connected.' },
    audit: (entry) => {
      try {
        fs.appendFileSync(
          auditPath,
          `${JSON.stringify({ ts: new Date().toISOString(), via: 'external', mode: 'daemon', ...entry })}\n`
        );
      } catch {}
    },
  });

  try {
    await bridge.start();
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      throw refusal('PORT_BUSY', `Port ${port} is used by another program, so the browser daemon cannot listen.`);
    }
    throw err;
  }
  let door;
  try {
    door = await gateway.start();
  } catch (err) {
    door = { ok: false, error: err.message };
  }
  if (!door.ok) {
    await bridge.stop();
    throw new Error(`the door could not open: ${door.error || 'unknown error'}`);
  }

  browserOwner.claimOwner(dataRoot, { kind: 'daemon', port: bridge.status().port });
  log(`listening on 127.0.0.1:${bridge.status().port}; the door is published in ${dataRoot}`);

  let stopped = false;
  return {
    get port() {
      return bridge.status().port;
    },
    status: () => ({ ...bridge.status(), door: gateway.status() }),
    async stop() {
      if (stopped) return;
      stopped = true;
      await gateway.stop();
      await bridge.stop();
      browserOwner.releaseOwner(dataRoot, process.pid);
    },
  };
}

module.exports = { startBrowserDaemon, fullAccessWriter };
