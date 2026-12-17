/**
 * Who holds browser control right now: the app window, or the daemon.
 *
 * Only one of them can listen on the extension's port, so the holder writes a
 * record to `browser-owner.json` in the shared data folder. A record whose
 * process has gone is stale and ignored. The app asks a running daemon to stop
 * before it takes over; a daemon refuses to start while the app holds the record.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OWNER_FILE = 'browser-owner.json';
const KINDS = ['app', 'daemon'];

/**
 * The folder shared by the app's door, the daemon and the CLI. NTAPI_DATA_DIR
 * (or FREEPI_DATA_DIR) wins; otherwise the platform's usual per-user folder.
 */
function defaultDataRoot(platform = process.platform, env = process.env, home = os.homedir()) {
  const explicit = env.NTAPI_DATA_DIR || env.FREEPI_DATA_DIR;
  if (explicit) return explicit;
  if (platform === 'win32') return 'C:\\NTAPI';
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'ntapi');
}

function ownerPath(root) {
  return path.join(root, OWNER_FILE);
}

/** True while a process with this pid exists. EPERM means it exists under another user. */
function isAlive(pid, kill = (p, signal) => process.kill(p, signal)) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function readOwner(root) {
  try {
    const value = JSON.parse(fs.readFileSync(ownerPath(root), 'utf8'));
    if (!value || !KINDS.includes(value.kind) || !Number.isInteger(value.pid)) return null;
    return value;
  } catch {
    return null;
  }
}

/** The record, if its process is still running. */
function liveOwner(root, alive = isAlive) {
  const owner = readOwner(root);
  return owner && alive(owner.pid) ? owner : null;
}

function claimOwner(root, { kind, pid = process.pid, port = 0 }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown owner kind: ${kind}`);
  fs.mkdirSync(root, { recursive: true });
  const body = JSON.stringify({ kind, pid, port, startedAt: new Date().toISOString() }, null, 2);
  fs.writeFileSync(ownerPath(root), `${body}\n`, { mode: 0o600 });
}

/** Remove the record only when it still names this process. */
function releaseOwner(root, pid = process.pid) {
  const owner = readOwner(root);
  if (!owner || owner.pid !== pid) return false;
  try {
    fs.unlinkSync(ownerPath(root));
    return true;
  } catch {
    return false;
  }
}

/**
 * Ask a running daemon to stop, then wait until it is gone. Resolves true when
 * no daemon is running afterwards. A record of the app is never touched.
 */
async function stopDaemon(root, {
  waitMs = 8000,
  pollMs = 100,
  alive = isAlive,
  kill = (p, signal) => process.kill(p, signal),
} = {}) {
  const owner = readOwner(root);
  if (!owner || owner.kind !== 'daemon') return true;
  if (!alive(owner.pid)) return true;
  try {
    kill(owner.pid, 'SIGTERM');
  } catch (err) {
    if (err.code !== 'ESRCH') return false;
  }
  const deadline = Date.now() + waitMs;
  while (alive(owner.pid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return true;
}

module.exports = {
  OWNER_FILE,
  defaultDataRoot,
  isAlive,
  readOwner,
  liveOwner,
  claimOwner,
  releaseOwner,
  stopDaemon,
};
