/**
 * Browser engine router.
 *
 * One tool surface (the 23 browser_* tools), two engines:
 *   - internal:  NTAPI's own Electron BrowserWindows (browser-internal.js)
 *   - extension: the user's Chrome driven through the MV3 extension
 *
 * The extension server always stays available; the selected engine answers
 * each call. Keeps result shapes, the activity strip and audit log identical.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const AUDIT_MAX_BYTES = 256 * 1024;
const MODES = new Set(['internal', 'extension']);

function normalizeMode(value) {
  return MODES.has(value) ? value : 'internal';
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return '';
  }
}

function createBrowserRouter(options = {}) {
  const {
    extension = null,
    internal = null,
    mode: initialMode = 'internal',
    auditPath = null,
    log = () => {},
    checkUpload = null,
  } = options;
  if (!extension) throw new Error('extension bridge is required');
  if (!internal) throw new Error('internal browser is required');

  let mode = normalizeMode(typeof initialMode === 'function' ? initialMode() : initialMode);
  const statusListeners = new Set();
  const activityListeners = new Set();
  const eventListeners = new Set();

  function status() {
    const ext = typeof extension.status === 'function' ? extension.status() : {};
    const int = typeof internal.status === 'function' ? internal.status() : {};
    const selected = mode;
    return {
      enabled: selected === 'internal' ? true : Boolean(ext.enabled),
      connected: selected === 'internal' ? Boolean(int.ready !== false) : Boolean(ext.connected),
      port: Number.isInteger(ext.port) ? ext.port : null,
      extensionVersion: ext.extensionVersion || '',
      mode: selected,
      engine: selected,
      extensionConnected: Boolean(ext.connected),
      internalTabs: Number(int.tabs) || 0,
    };
  }

  function emitStatus() {
    const s = status();
    for (const fn of statusListeners) {
      try { fn(s); } catch {}
    }
  }

  function onStatus(fn) {
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  }

  function onActivity(fn) {
    activityListeners.add(fn);
    return () => activityListeners.delete(fn);
  }

  function emitActivity(entry) {
    for (const fn of activityListeners) {
      try { fn(entry); } catch {}
    }
  }

  function onExtensionEvent(fn) {
    eventListeners.add(fn);
    return () => eventListeners.delete(fn);
  }

  function emitEvent(event) {
    for (const fn of eventListeners) {
      try { fn(event); } catch {}
    }
  }

  function prepareAudit() {
    if (!auditPath) return;
    try {
      fs.mkdirSync(path.dirname(auditPath), { recursive: true });
      try {
        if (fs.statSync(auditPath).size > AUDIT_MAX_BYTES) fs.writeFileSync(auditPath, '');
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      if (!fs.existsSync(auditPath)) fs.writeFileSync(auditPath, '');
    } catch (err) {
      log(`audit unavailable: ${err.message}`);
    }
  }

  function appendAudit(entry) {
    if (!auditPath) return;
    try {
      fs.appendFileSync(auditPath, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
    } catch {}
  }

  if (typeof extension.onStatus === 'function') extension.onStatus(() => emitStatus());
  if (typeof internal.onStatus === 'function') internal.onStatus(() => emitStatus());
  if (typeof extension.onActivity === 'function') extension.onActivity((entry) => emitActivity({ ...entry, engine: 'extension' }));
  if (typeof extension.onExtensionEvent === 'function') extension.onExtensionEvent((event) => emitEvent(event));
  if (typeof internal.onEvent === 'function') internal.onEvent((event) => emitEvent(event));

  async function start() {
    try {
      if (typeof extension.start === 'function') await extension.start();
    } catch (err) {
      log(`extension bridge start failed: ${(err && err.message) || err}`);
    }
    emitStatus();
  }

  async function stop() {
    try {
      if (typeof extension.stop === 'function') await extension.stop();
    } finally {
      emitStatus();
    }
  }

  function setMode(next) {
    const normalized = normalizeMode(next);
    if (normalized === mode) return mode;
    mode = normalized;
    emitStatus();
    return mode;
  }

  function targetFor(argsTab) {
    if (mode === 'extension' && typeof extension.targetFor === 'function') return extension.targetFor(argsTab);
    return { ok: true, tabId: Number.isInteger(argsTab) ? argsTab : null };
  }

  async function call(cmd, args, { timeoutMs = 15000 } = {}) {
    if (mode === 'extension') {
      if (!extension) throw Object.assign(new Error('Extension engine is unavailable.'), { code: 'DISABLED' });
      return extension.call(cmd, args, { timeoutMs });
    }
    const input = args && typeof args === 'object' ? { ...args } : {};
    if (cmd === 'open') delete input.tab;
    if (cmd === 'upload' && typeof checkUpload === 'function') {
      const checked = checkUpload(input.files);
      if (!checked.ok) {
        const err = Object.assign(new Error(checked.message), { code: checked.code });
        recordInternal(cmd, input, false, err);
        throw err;
      }
      input.files = checked.files;
    }
    try {
      const result = await internal.call(cmd, input, { timeoutMs });
      recordInternal(cmd, input, true, null);
      return result;
    } catch (err) {
      recordInternal(cmd, input, false, err);
      throw err;
    }
  }

  function recordInternal(cmd, input, ok, err) {
    const tabId = Number.isInteger(input.tab) ? input.tab : (Number.isInteger(input.tabId) ? input.tabId : null);
    appendAudit({
      engine: 'internal',
      cmd,
      tabId,
      url: input.url ?? null,
      ref: input.ref ?? null,
      selector: input.selector ?? null,
      ok,
      ...(ok ? {} : { code: (err && err.code) || null, error: err ? String(err.message || '').slice(0, 200) : null }),
    });
    emitActivity({
      ts: new Date().toISOString(),
      engine: 'internal',
      cmd,
      tabId,
      host: hostOf(input.url || ''),
      ref: input.ref ?? null,
      selector: input.selector ?? null,
      ok,
    });
  }

  prepareAudit();

  return {
    start,
    stop,
    status,
    call,
    targetFor,
    setMode,
    getMode: () => mode,
    onActivity,
    onExtensionEvent,
    onStatus,
  };
}

module.exports = { createBrowserRouter, normalizeMode };
