/**
 * NTAPI Browser Bridge — MV3 service worker.
 *
 * Connects to the NTAPI desktop app over a loopback WebSocket, pairs with the
 * 6-digit code the app shows, and runs the commands the app asks for against
 * the browser the user is already signed into (via chrome.debugger, because
 * Chrome 136+ refuses remote debugging on the default profile).
 *
 * The service worker is suspended when idle, so the connection is re-established
 * on wake, on an alarm, and after any close.
 */
'use strict';

const PORT = 51789;
const RECONNECT_MS = 2000;

/** Tabs this extension has attached the debugger to, so it can detach cleanly. */
const attached = new Set();

let socket = null;
let connecting = false;
let wantConnection = true;
/** The tab group the agent's own pages live in (kept so they stay one collapsed
 *  chip in the user's tab strip instead of a second window). */
let agentGroupId = null;

/**
 * True when the user unfolded the group to look inside. While it is true the
 * agent never folds it back — the user opened it on purpose and may be
 * watching. It is cleared the moment the group is collapsed again.
 */
let groupOpenByUser = false;

/**
 * Chrome unfolds a collapsed group by itself whenever a tab inside it becomes
 * active, so an agent-driven activation would otherwise leave the group open
 * among the user's own tabs. Any expansion before this instant is treated as
 * ours (and folded back); after it, as the user's.
 */
let expandCausedByAgentUntil = 0;
const EXPAND_GRACE_MS = 1500;
const AGENT_GROUP_OPEN_KEY = 'agentGroupOpenByUser';

/**
 * The id above lives in memory, and the MV3 service worker is torn down after a
 * few idle seconds. Without a saved copy every restart would create a second
 * NTAPI group. Session storage is wiped when the browser closes, which is
 * exactly the lifetime we want.
 */
const AGENT_GROUP_KEY = 'agentGroupId';

async function readSavedGroupId() {
  try {
    const area = chrome.storage.session || chrome.storage.local;
    const found = await area.get(AGENT_GROUP_KEY);
    const id = found ? found[AGENT_GROUP_KEY] : null;
    return Number.isInteger(id) ? id : null;
  } catch {
    return null;
  }
}

async function saveGroupId(id) {
  agentGroupId = Number.isInteger(id) ? id : null;
  try {
    const area = chrome.storage.session || chrome.storage.local;
    await area.set({ [AGENT_GROUP_KEY]: agentGroupId });
  } catch {}
}

/**
 * The user's "I am looking" flag has the same lifetime as the group id: session
 * storage, so a service-worker restart does not fold the group they opened.
 */
async function readOpenFlag() {
  try {
    const area = chrome.storage.session || chrome.storage.local;
    const found = await area.get(AGENT_GROUP_OPEN_KEY);
    return Boolean(found && found[AGENT_GROUP_OPEN_KEY]);
  } catch {
    return false;
  }
}

async function setOpenFlag(open) {
  groupOpenByUser = Boolean(open);
  try {
    const area = chrome.storage.session || chrome.storage.local;
    await area.set({ [AGENT_GROUP_OPEN_KEY]: groupOpenByUser });
  } catch {}
}

async function ensureOpenFlag() {
  if (groupOpenByUser) return true;
  groupOpenByUser = await readOpenFlag();
  return groupOpenByUser;
}

/**
 * Fold the agent's group away unless the user is the one who opened it. Safe to
 * call after every command: on an already-collapsed group it is a no-op.
 */
async function foldAgentGroup() {
  if (await ensureOpenFlag()) return;
  const gid = agentGroupId ?? (await readSavedGroupId());
  if (!Number.isInteger(gid)) return;
  try {
    await chrome.tabGroups.update(gid, { collapsed: true });
  } catch {}
}

/**
 * Bring one of the agent's own tabs to the front and fold the group back. The
 * grace window covers Chrome's automatic expansion, which arrives after the
 * activation and is pinned on the group's `onUpdated` event.
 */
async function activateAgentTab(tabId) {
  expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  await foldAgentGroup();
}

/* ------------------------------------------------------------------ badge */

function setBadge(text, color, title) {
  try {
    chrome.action.setBadgeText({ text });
    if (color) chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setTitle({ title: title || 'NTAPI Browser Bridge' });
  } catch {}
}

/* -------------------------------------------------------------- connection */

async function connect() {
  if (connecting || socket || !wantConnection) return;

  connecting = true;
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  } catch (err) {
    connecting = false;
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    connecting = false;
    // `extensionVersion` is the manifest version Chrome actually loaded — the
    // only way to tell "app updated, extension never reloaded" from outside.
    let extensionVersion = '';
    try {
      extensionVersion = chrome.runtime.getManifest().version;
    } catch {}
    ws.send(JSON.stringify({ type: 'hello', version: 1, extensionVersion }));
  };

  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === 'hello') {
      if (msg.ok) {
        socket = ws;
        setBadge('', '#2e9e5b', 'NTAPI Browser Bridge — connected');
      } else {
        setBadge('!', '#c0392b', 'NTAPI Browser Bridge — the app refused the connection');
        try {
          ws.close();
        } catch {}
      }
      return;
    }

    if (Number.isInteger(msg.id) && typeof msg.cmd === 'string') {
      runCommand(msg);
    }
  };

  ws.onclose = () => {
    connecting = false;
    if (socket === ws) socket = null;
    detachAll();
    setBadge('·', '#6b7280', 'NTAPI Browser Bridge — not connected');
    scheduleReconnect();
  };

  ws.onerror = () => {
    try {
      ws.close();
    } catch {}
  };
}

function scheduleReconnect() {
  if (!wantConnection) return;
  setTimeout(() => {
    connect();
  }, RECONNECT_MS);
}

function send(frame) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(frame));
    return true;
  } catch {
    return false;
  }
}

/** The app turns the feature off; drop the connection and any debugger session. */
function disconnect() {
  wantConnection = false;
  detachAll();
  try {
    if (socket) socket.close();
  } catch {}
  socket = null;
  setBadge('', '#6b7280', 'NTAPI Browser Bridge — disabled');
}

/* ---------------------------------------------------------------- commands */

async function runCommand(msg) {
  let reply;
  try {
    const result = await handle(msg.cmd, msg.args || {});
    reply = { id: msg.id, ok: true, result: result || {} };
  } catch (err) {
    reply = {
      id: msg.id,
      ok: false,
      error: { code: (err && err.code) || 'EXTENSION_ERROR', message: (err && err.message) || String(err) },
    };
  }
  send(reply);
}

/** Set by the read/write command modules below; unknown cmds are rejected. */
async function dispatch(cmd, args) {
  switch (cmd) {
    case 'tabs':
      return listTabs(args);
    case 'open':
      return openUrl(args);
    case 'upload':
      return uploadFiles(args);
    case 'download':
      return downloadFile(args);
    case 'goto':
      return gotoUrl(args);
    case 'read':
      return readPage(args);
    case 'screenshot':
      return screenshot(args);
    case 'snapshot':
      return snapshotPage(args);
    case 'dialog':
      return answerDialog(args);
    case 'tabs-real':
      return listRealTabs(args);
    case 'detachAll':
      return detachEverything();
    case 'click':
      return click(args);
    case 'type':
      return typeText(args);
    case 'fill':
      return fillFields(args);
    case 'key':
      return pressKey(args);
    case 'scroll':
      return scrollPage(args);
    case 'wait':
      return waitFor(args);
    case 'eval':
      return evaluate(args);
    case 'close':
      return closeTab(args);
    case 'hover':
      return hover(args);
    case 'drag':
      return drag(args);
    case 'history':
      return history(args);
    case 'console':
      return readConsole(args);
    case 'network':
      return readNetwork(args);
    case 'reload':
      // The app ships a newer copy of this extension: restart on it. The
      // reply goes out first; the new worker reconnects on its own.
      setTimeout(() => chrome.runtime.reload(), 150);
      return { reloading: true, version: chrome.runtime.getManifest().version };
    default:
      throw Object.assign(new Error('This command is not implemented yet.'), { code: 'UNSUPPORTED' });
  }
}

/**
 * The service worker's entry point. A page dialog freezes the tab, so every
 * result carries whatever dialog is still waiting on it.
 */
/** Commands that act on the page: the page shows the agent is working. */
const ACTING = new Set(['open', 'goto', 'click', 'type', 'fill', 'key', 'hover', 'drag', 'scroll', 'upload', 'download', 'history', 'eval']);

async function handle(cmd, args) {
  const result = await dispatch(cmd, args);
  if (ACTING.has(cmd) && result && Number.isInteger(result.tabId)) showWorking(result.tabId);
  return withDialog(result);
}

/* -------------------------------------------------------------- cdp layer */

/** The name on the group's chip in the user's tab strip. */
const GROUP_TITLE = 'NTAPI';

/** The window the user is looking at — where every agent tab belongs. */
async function userWindowId() {
  try {
    const last = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (last && Number.isInteger(last.id)) return last.id;
  } catch {}
  try {
    const all = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (all.length) return all[0].id;
  } catch {}
  return null;
}

/**
 * Put one tab in the agent's group, folded away.
 *
 * This is the whole of "the agent works in its own tabs": Chrome cannot make a
 * tab that appears nowhere, so the next best thing is one collapsed chip beside
 * the user's own tabs, which they can expand to watch or collapse to ignore.
 * A group the user has expanded stays expanded — adding a tab must not snap it
 * shut while they are looking inside.
 */
/** Serialised: two opens at once would otherwise each create their own group. */
let groupChain = Promise.resolve();
function placeInGroup(tabId) {
  const run = groupChain.then(() => placeInGroupNow(tabId));
  groupChain = run.catch(() => {});
  return run;
}

async function placeInGroupNow(tabId) {
  let gid = agentGroupId ?? (await readSavedGroupId());
  if (Number.isInteger(gid)) {
    try {
      await chrome.tabGroups.get(gid);
    } catch {
      gid = null;
    }
  }
  const fresh = !Number.isInteger(gid);
  // Grouping a tab makes Chrome unfold the group; that is ours, not the user's.
  expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
  gid = fresh
    ? await chrome.tabs.group({ tabIds: [tabId] })
    : await chrome.tabs.group({ tabIds: [tabId], groupId: gid });
  await saveGroupId(gid);
  // A brand-new group has no "user opened it" history; a surviving one keeps it.
  if (fresh) await setOpenFlag(false);
  const openByUser = await ensureOpenFlag();
  await chrome.tabGroups
    .update(gid, {
      title: GROUP_TITLE,
      color: 'purple',
      ...(openByUser ? {} : { collapsed: true }),
    })
    .catch(() => {});
  // Take it to the far left, so the agent's tabs never sit between the user's
  // own tabs. Pinned tabs are pinned first by Chrome, so start after them.
  try {
    const tab = await chrome.tabs.get(tabId);
    const siblings = await chrome.tabs.query({ windowId: tab.windowId });
    const pinned = siblings.filter((t) => t.pinned).length;
    await chrome.tabGroups.move(gid, { index: pinned });
  } catch {}
  return gid;
}

/** The tab a command targets: explicit id, else whatever the user has in front. */
async function resolveTab(tabId) {
  if (Number.isInteger(tabId)) return tabId;
  const winId = await userWindowId();
  if (winId !== null) {
    const tabs = await chrome.tabs.query({ windowId: winId, active: true });
    if (tabs[0]) return tabs[0].id;
  }
  const anywhere = await chrome.tabs.query({ active: true });
  if (anywhere[0]) return anywhere[0].id;
  throw Object.assign(new Error('No tab is open.'), { code: 'NO_TAB' });
}

/** True when this tab is one the agent opened for itself. */
function isAgentTab(tab) {
  const gid = tab && tab.groupId;
  return Number.isInteger(gid) && gid >= 0 && gid === agentGroupId;
}

/* ALERT-SILENCE-START */
/**
 * Page script for a tab the agent drives: a plain alert() is only news, so it is logged
 * to the console instead of opening a box that stays on screen after it is answered.
 * confirm() and prompt() are left alone: they need an answer, so they still ask.
 */
const ALERT_SILENCER = `(() => {
  if (window.__ntapiAlertSilenced) return;
  window.__ntapiAlertSilenced = true;
  window.alert = function alert(message) {
    try { console.info('[NTAPI] alert (not shown): ' + String(message)); } catch (err) {}
  };
})();`;
/* ALERT-SILENCE-END */

/** Page events (dialogs) only arrive once the domain is enabled. */
async function primeTab(tabId) {
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable');
  } catch {}
  // Install the silencer for every page this session loads, and for the page already open.
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Page.addScriptToEvaluateOnNewDocument', {
      source: ALERT_SILENCER,
      runImmediately: true,
    });
  } catch {}
  // Console and errors are collected from here on, and the page's Stop button
  // reaches us through a binding.
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.enable');
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.addBinding', { name: '__ntapiStop' });
  } catch {}
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Log.enable');
  } catch {}
}

async function attach(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    attached.add(tabId);
    await primeTab(tabId);
    return;
  } catch (err) {
    const message = (err && err.message) || String(err);
    // A stale session from an earlier run looks exactly like DevTools being
    // open on the tab. Drop ours and try once more before giving up.
    if (!/another debugger|already attached/i.test(message)) throw err;
    try {
      await chrome.debugger.detach({ tabId });
    } catch {}
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      attached.add(tabId);
      await primeTab(tabId);
      return;
    } catch {
      throw Object.assign(
        new Error('Chrome is already debugging this tab. Close DevTools on it and try again.'),
        { code: 'DEBUGGER_BUSY' }
      );
    }
  }
}

/** Send one CDP command to a tab, attaching the debugger first if needed. */
async function cdp(tabId, method, params) {
  await attach(tabId);
  const res = await chrome.debugger.sendCommand({ tabId }, method, params || {});
  return res || {};
}

function waitForLoad(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    function onUpdated(id, info) {
      if (id === tabId && info.status === 'complete') finish();
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    setTimeout(finish, timeoutMs);
  });
}

async function tabSummary(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return { tabId, url: tab ? tab.url : null, title: tab ? tab.title : null };
}

/* ------------------------------------------------- dialogs + network --- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A page dialog freezes the renderer until someone answers it. Chrome tells us
 * about it as an event, so we buffer it per tab and hand it to the agent on the
 * next result instead of leaving it to guess why nothing happens.
 */
const openDialogs = new Map();
/** File pickers the last click opened, per tab, waiting for `upload` to answer. */
const fileChoosers = new Map();
/** Intercepted pickers opened by a click that no upload has answered yet. */
const pendingChoosers = new Map();
/** Nesting depth of file-chooser interception per tab. */
const chooserInterceptDepth = new Map();
/** Requests still in flight per tab, for `wait { networkIdle: true }`. */
const inflight = new Map();
/** Tabs whose Network domain is already enabled. */
const networkOn = new Set();

/* DIALOG-WATCH-START */
/** Click-time watchers: tabId -> Set of callbacks that wake when a dialog opens on that tab. */
const dialogWaiters = new Map();

/** A dialog opened on `tabId`: wake every command still waiting on that page. */
function noteDialogOpened(tabId, info) {
  for (const wake of dialogWaiters.get(tabId) || []) wake(info);
}

/**
 * A page dialog freezes the renderer, so a command to the tab (a click's mouse event,
 * a script run in the page) does not return until someone answers the dialog. Run it;
 * if a dialog opens first, stop waiting and return the dialog. `settled` resolves when
 * the command really finishes, which is after the dialog is answered.
 */
async function untilDialog(tabId, work) {
  let wake = null;
  const opened = new Promise((resolve) => {
    wake = resolve;
  });
  const waiters = dialogWaiters.get(tabId) || new Set();
  waiters.add(wake);
  dialogWaiters.set(tabId, waiters);
  const settled = Promise.resolve().then(work);
  settled.catch(() => {});
  try {
    const winner = await Promise.race([
      settled.then((value) => ({ value })),
      opened.then((dialog) => ({ dialog })),
    ]);
    return Object.assign(winner, { settled });
  } finally {
    waiters.delete(wake);
    if (!waiters.size) dialogWaiters.delete(tabId);
  }
}
/* DIALOG-WATCH-END */

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source && source.tabId;
  if (!Number.isInteger(tabId)) return;

  if (method === 'Page.fileChooserOpened') {
    const opened = params || {};
    const waiting = fileChoosers.get(tabId) || [];
    if (waiting.length) {
      fileChoosers.set(tabId, waiting.slice(1));
      waiting[0](opened);
    } else {
      // A click can open a picker without an upload waiting for it. Hold it
      // here (the native dialog never appears while interception is on) so
      // the next browser_upload can answer it instead of leaving it behind.
      pendingChoosers.set(tabId, opened);
    }
    return;
  }

  if (method === 'Page.javascriptDialogOpening') {
    const info = {
      type: (params && params.type) || 'alert',
      message: (params && params.message) || '',
      defaultPrompt: (params && params.defaultPrompt) || '',
    };
    // A beforeunload prompt would hang the tab until answered, and leaving the
    // page is what the agent asked for. Decline it without bothering anyone.
    if (info.type === 'beforeunload') {
      chrome.debugger.sendCommand({ tabId }, 'Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      return;
    }
    openDialogs.set(tabId, info);
    noteDialogOpened(tabId, info);
    return;
  }

  if (method === 'Page.javascriptDialogClosed') {
    openDialogs.delete(tabId);
    return;
  }

  // The two things that end a hand-over run: the page leaving where it was
  // trusted, and the tab going away. Only the top frame counts — a subframe
  // navigating is normal on any page with an ad or an editor in it.
  if (method === 'Page.frameNavigated') {
    const frame = params && params.frame;
    if (frame && !frame.parentId) {
      pendingChoosers.delete(tabId);
      send({ event: 'navigate', tabId, url: frame.url || '' });
    }
    return;
  }

  if (method === 'Network.requestWillBeSent') {
    inflight.set(tabId, (inflight.get(tabId) || 0) + 1);
    const req = params && params.request;
    if (req) pushLog(networkLog, tabId, { id: params.requestId, method: req.method, url: String(req.url || '').slice(0, 500), type: params.type || '', status: null, failed: false });
    return;
  }

  if (method === 'Network.responseReceived') {
    const row = (networkLog.get(tabId) || []).find((r) => r.id === params.requestId);
    if (row && params.response) {
      row.status = params.response.status;
      row.mimeType = params.response.mimeType || '';
    }
    return;
  }

  if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
    inflight.set(tabId, Math.max(0, (inflight.get(tabId) || 0) - 1));
    if (method === 'Network.loadingFailed') {
      const row = (networkLog.get(tabId) || []).find((r) => r.id === params.requestId);
      if (row) {
        row.failed = true;
        row.error = params.errorText || 'failed';
      }
    }
    return;
  }

  if (method === 'Runtime.consoleAPICalled') {
    const level = params.type === 'error' || params.type === 'assert' ? 'error' : params.type === 'warning' ? 'warning' : params.type || 'log';
    const text = (params.args || []).map(argText).join(' ').slice(0, 2000);
    if (!text.startsWith('LOG __ntapi')) pushLog(consoleLog, tabId, { level, text, ts: Date.now() });
    return;
  }

  if (method === 'Runtime.exceptionThrown') {
    const d = (params && params.exceptionDetails) || {};
    const text = ((d.exception && d.exception.description) || d.text || 'Uncaught exception').slice(0, 2000);
    pushLog(consoleLog, tabId, { level: 'error', text, ts: Date.now(), source: d.url || '' });
    return;
  }

  if (method === 'Log.entryAdded') {
    const e = (params && params.entry) || {};
    pushLog(consoleLog, tabId, { level: e.level === 'error' ? 'error' : e.level || 'log', text: String(e.text || '').slice(0, 2000) + (e.url ? ` (${e.url})` : ''), ts: Date.now(), source: e.source || '' });
    return;
  }

  if (method === 'Runtime.bindingCalled' && params && params.name === '__ntapiStop') {
    // The person pressed Stop in the page.
    send({ event: 'userStop', tabId });
  }
});

/** Every command result carries any dialog still waiting on that tab. */
function withDialog(result) {
  if (!result || typeof result !== 'object') return result;
  const tabId = result.tabId;
  if (!Number.isInteger(tabId)) return result;
  const dialog = openDialogs.get(tabId);
  if (!dialog) return result;
  return Object.assign({}, result, { dialog });
}

async function answerDialog(args = {}) {
  const tabId = await resolveTab(args.tab);
  const dialog = openDialogs.get(tabId) || null;
  const accept = Boolean(args.accept);
  await cdp(
    tabId,
    'Page.handleJavaScriptDialog',
    Object.assign({ accept }, typeof args.promptText === 'string' ? { promptText: args.promptText } : {})
  );
  openDialogs.delete(tabId);
  return Object.assign(
    { handled: Boolean(dialog), type: dialog ? dialog.type : null, message: dialog ? dialog.message : '' },
    await tabSummary(tabId)
  );
}

async function ensureNetwork(tabId) {
  if (networkOn.has(tabId)) return;
  await cdp(tabId, 'Network.enable');
  networkOn.add(tabId);
}

/**
 * Install a short-lived mutation probe before an action. After the action we
 * wait until the DOM stops changing, so a snapshot taken right away does not
 * show the old state and make the model think its click never worked.
 */
async function beginActionProbe(tabId, frameId = '') {
  try {
    const res = await evalInFrame(
      tabId,
      frameId,
      `(() => {
        try {
          const old = window.__ntapiActionProbe;
          if (old && old.observer) { try { old.observer.disconnect(); } catch {} }
          const state = { mutations: 0, last: 0 };
          const observer = new MutationObserver((records) => {
            if (records && records.length) { state.mutations += records.length; state.last = Date.now(); }
          });
          observer.observe(document.documentElement || document, {
            childList: true, subtree: true, attributes: true, characterData: true,
          });
          window.__ntapiActionProbe = { observer, state };
          return true;
        } catch { return false; }
      })()`
    );
    return Boolean(res.result && res.result.value);
  } catch {
    return false;
  }
}

async function readActionProbe(tabId, frameId = '') {
  try {
    const res = await evalInFrame(
      tabId,
      frameId,
      `(() => {
        const p = window.__ntapiActionProbe;
        if (!p || !p.state) return null;
        return { mutations: p.state.mutations, last: p.state.last };
      })()`
    );
    const value = res.result ? res.result.value : null;
    return value && typeof value === 'object' && Number.isFinite(value.mutations) ? value : null;
  } catch {
    return null;
  }
}

async function stopActionProbe(tabId, frameId = '') {
  try {
    await evalInFrame(
      tabId,
      frameId,
      `(() => {
        const p = window.__ntapiActionProbe;
        if (p && p.observer) { try { p.observer.disconnect(); } catch {} }
        try { delete window.__ntapiActionProbe; } catch {}
        return true;
      })()`
    );
  } catch {}
}

/**
 * Give an action time to show its effect. A click may start a navigation, a
 * SPA route change, or a DOM update; wait for the page to go quiet and report
 * what actually changed so the agent knows whether its click landed.
 */
async function settleAfterAction(tabId, beforeUrl, mayNavigate = true, frameId = '') {
  const started = Date.now();
  let tab = null;
  let navigated = false;
  try {
    do {
      await sleep(120);
      tab = await chrome.tabs.get(tabId);
      if (!tab) break;
      if (tab.status === 'loading' || (beforeUrl && tab.url !== beforeUrl)) break;
    } while (Date.now() - started < (mayNavigate ? 1200 : 250));
    if (tab && tab.status === 'loading') {
      await waitForLoad(tabId, 10000);
      navigated = true;
    }
  } catch {
    return { changed: false, urlChanged: false, mutations: 0, navigation: false, networkIdle: true, waitedMs: Date.now() - started };
  }

  // Now watch for SPA/DOM updates. If nothing mutates in the first 400ms,
  // stop early rather than charging every click a full timeout. Once a
  // mutation is seen, wait for the page to stop changing (capped).
  const baseUntil = Date.now() + 400;
  const hardUntil = Date.now() + 1800;
  let mutations = 0;
  let networkIdle = (inflight.get(tabId) || 0) === 0;
  while (Date.now() < hardUntil) {
    let currentTab = null;
    try { currentTab = await chrome.tabs.get(tabId); } catch { break; }
    if (currentTab && currentTab.status === 'loading') {
      await waitForLoad(tabId, 10000);
      navigated = true;
    }
    const probe = await readActionProbe(tabId, frameId);
    const now = Date.now();
    networkIdle = (inflight.get(tabId) || 0) === 0;
    if (probe) {
      if (probe.mutations > mutations) mutations = probe.mutations;
      if (mutations > 0) {
        if (now - (probe.last || now) >= 180 && networkIdle) break;
      } else if (now >= baseUntil) {
        break;
      }
    } else if (now >= baseUntil) {
      break;
    }
    await sleep(100);
  }
  if ((inflight.get(tabId) || 0) > 0) {
    const netStart = Date.now();
    while ((inflight.get(tabId) || 0) > 0 && Date.now() - netStart < 800) await sleep(80);
    networkIdle = (inflight.get(tabId) || 0) === 0;
  }
  let afterUrl = beforeUrl || '';
  try {
    const finalTab = await chrome.tabs.get(tabId);
    if (finalTab) afterUrl = finalTab.url || afterUrl;
  } catch {}
  await stopActionProbe(tabId, frameId);
  const urlChanged = Boolean(beforeUrl && afterUrl && afterUrl !== beforeUrl);
  return {
    changed: Boolean(urlChanged || mutations > 0 || navigated),
    urlChanged,
    mutations,
    navigation: navigated,
    networkIdle,
    waitedMs: Date.now() - started,
  };
}

async function currentUrl(tabId) {
  try {
    return (await chrome.tabs.get(tabId)).url || '';
  } catch {
    return '';
  }
}

/*
 * Did the page actually receive the input?
 *
 * The agent works in a background tab, and Chrome does not deliver trusted
 * mouse or key events to a hidden page: `Input.dispatch*` returns success and
 * nothing happens. A one-shot capture listener tells the two apart, so a click
 * that never landed is redone at the DOM level instead of being reported done.
 */
async function armInputProbe(tabId, frameId, type) {
  try {
    await evalInFrame(
      tabId,
      frameId,
      `(() => { window.__ntapiSeen = false; addEventListener(${JSON.stringify(type)}, () => { window.__ntapiSeen = true; }, { capture: true, once: true }); return true; })()`
    );
    return true;
  } catch {
    return false;
  }
}

async function inputLanded(tabId, frameId, beforeUrl) {
  if (beforeUrl && (await currentUrl(tabId)) !== beforeUrl) return true;
  try {
    const res = await evalInFrame(tabId, frameId, 'window.__ntapiSeen === true');
    return Boolean(res.result && res.result.value);
  } catch {
    // The page went away under the check: something happened.
    return true;
  }
}


/* ------------------------------------------------------------ read commands */

async function listTabs(args) {
  // Listing is read-only: never create a tab or a group to answer it.
  const winId = await userWindowId();
  if (args.focus && Number.isInteger(args.tab)) {
    // Focus, then fold the agent group back so the user's tabs stay separate.
    await activateAgentTab(args.tab);
    if (winId !== null) await chrome.windows.update(winId, { focused: true }).catch(() => {});
  }
  const tabs = winId === null ? [] : await chrome.tabs.query({ windowId: winId });
  return {
    tabs: tabs.map((t) => ({ id: t.id, title: t.title || '', url: t.url || '', active: Boolean(t.active) })),
  };
}

async function openUrl(args) {
  if (typeof args.url !== 'string' || !args.url) {
    throw Object.assign(new Error('`url` is required.'), { code: 'BAD_ARGS' });
  }
  /*
   * A tab already in hand is navigated in place. That is the case the user hit:
   * a page was opened for the agent while a tab had been handed over, and the
   * agent built itself a whole new window instead of using it.
   */
  if (Number.isInteger(args.tab)) {
    if (args.foreground) expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
    const tab = await chrome.tabs.update(args.tab, { url: args.url, active: Boolean(args.foreground) });
    if (args.foreground) await foldAgentGroup();
    await waitForLoad(tab.id);
    return tabSummary(tab.id);
  }
  // Otherwise a scratch tab of its own: in the user's window, in the collapsed
  // NTAPI group, never stealing the tab they are reading.
  const winId = await userWindowId();
  if (args.foreground) expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
  const where = { url: args.url, active: Boolean(args.foreground) };
  if (winId !== null) where.windowId = winId;
  const tab = await chrome.tabs.create(where);
  await placeInGroup(tab.id);
  if (args.foreground) await foldAgentGroup();
  await waitForLoad(tab.id);
  return tabSummary(tab.id);
}

async function gotoUrl(args) {
  if (typeof args.url !== 'string' || !args.url) {
    throw Object.assign(new Error('`url` is required.'), { code: 'BAD_ARGS' });
  }
  const tabId = await resolveTab(args.tab);
  await chrome.tabs.update(tabId, { url: args.url });
  await waitForLoad(tabId);
  return tabSummary(tabId);
}

async function readPage(args) {
  const tabId = await resolveTab(args.tab);
  const maxChars = Number.isInteger(args.maxChars) ? Math.max(20, args.maxChars) : 8000;
  const selector = typeof args.selector === 'string' && args.selector ? args.selector : null;
  const expression = selector
    ? `(document.querySelector(${JSON.stringify(selector)}) || {}).innerText || ''`
    : `document.body ? document.body.innerText : ''`;
  const res = await cdp(tabId, 'Runtime.evaluate', { expression, returnByValue: true });
  const text = String((res.result && res.result.value) || '').slice(0, maxChars);
  const summary = await tabSummary(tabId);
  return { ...summary, text };
}

async function screenshot(args) {
  const tabId = await resolveTab(args.tab);
  // The "working" frame is for the person watching, not part of the page.
  await hideWorking(tabId);
  const capture = () =>
    withTimeout(
      cdp(tabId, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: Boolean(args.fullPage) }),
      10000,
      'Chrome did not draw the page. If its window is minimised, restore it and try again.'
    );
  /*
   * Chrome only paints a tab that is showing, and a capture of a hidden one
   * waits for a frame that never comes. The agent's tab is shown for the
   * moment of the capture, then the tab the user was on comes back.
   */
  const res = (await pageHidden(tabId)) ? await withTabShown(tabId, capture) : await capture();
  if (!res.data) throw Object.assign(new Error('The page produced no image.'), { code: 'NO_IMAGE' });
  return Object.assign({ data: res.data, mimeType: 'image/png' }, await tabSummary(tabId));
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(message), { code: 'TIMEOUT' })), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Show a tab just long enough to run `fn`, then give the user their tab back. */
async function withTabShown(tabId, fn) {
  let tab = null;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {}
  if (!tab || tab.active) return fn();
  const [previous] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  await sleep(150);
  try {
    return await fn();
  } finally {
    if (previous && previous.id !== tabId) {
      expandCausedByAgentUntil = Date.now() + EXPAND_GRACE_MS;
      await chrome.tabs.update(previous.id, { active: true }).catch(() => {});
    }
    await foldAgentGroup();
  }
}

/* --------------------------------------------------------- snapshot --- */

/** In-page ceiling; the app's own table cap is the same number. */
const MAX_SNAPSHOT_NODES = 1500;

/**
 * The one expression injected into a frame's isolated world.
 *
 * It reports facts only — tag, attributes, text, value — never a judgement
 * about what an element is. `src/browser-snapshot.js` makes those calls, so
 * they stay testable without a browser.
 *
 * Refs are frame-local (`e1`, `e2`, …); the app namespaces them per frame.
 */
function collectorSource() {
  return `(() => {
    const MAX = ${MAX_SNAPSHOT_NODES};
    const vw = typeof innerWidth === 'number' ? innerWidth : 1024;
    const vh = typeof innerHeight === 'number' ? innerHeight : 768;
    const BASE = 'a,button,input,select,textarea,summary,label,option,h1,h2,h3,h4,h5,h6,' +
      '[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=menuitem],' +
      '[role=menuitemcheckbox],[role=menuitemradio],[role=switch],[role=combobox],[role=textbox],' +
      '[role=searchbox],[role=heading],[role=option],[role=slider],[role=spinbutton],' +
      '[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"])';
    const clear = (root) => {
      try { root.querySelectorAll('[data-ntapi-ref]').forEach((el) => el.removeAttribute('data-ntapi-ref')); } catch {}
      try { root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) clear(el.shadowRoot); }); } catch {}
    };
    clear(document);
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return null;
      if (el.hidden) return null;
      let style;
      try { style = getComputedStyle(el); } catch { return rect; }
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
      return rect;
    };
    const clickable = (el, rect) => {
      const tag = (el.tagName || '').toLowerCase();
      if (!tag || tag === 'html' || tag === 'body' || tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return false;
      let style;
      try { style = getComputedStyle(el); } catch { return false; }
      if (style.cursor !== 'pointer') return false;
      if (rect.width < 4 || rect.height < 4) return false;
      if (rect.width * rect.height > Math.max(vw * vh * 0.35, 150000)) return false;
      const hint = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || el.getAttribute('alt') || (el.innerText || '').trim().slice(0, 80);
      return Boolean(hint);
    };
    const out = [];
    let n = 0;
    const record = (el, rect, depth) => {
      const ref = 'e' + (++n);
      el.setAttribute('data-ntapi-ref', ref);
      let labelText = '';
      try {
        if (el.labels && el.labels.length) labelText = el.labels[0].innerText || '';
      } catch {}
      if (!labelText) {
        const by = el.getAttribute('aria-labelledby');
        if (by) {
          const root = el.getRootNode ? el.getRootNode() : document;
          const target = root && root.getElementById ? root.getElementById(by) : null;
          if (target) labelText = target.innerText || '';
        }
      }
      let text = '';
      try {
        text = (el.innerText || el.textContent || '').slice(0, 300);
      } catch {}
      out.push({
        ref,
        tag: (el.tagName || '').toLowerCase(),
        type: el.getAttribute('type') || '',
        roleAttr: el.getAttribute('role') || '',
        ariaLabel: el.getAttribute('aria-label') || '',
        title: el.getAttribute('title') || '',
        alt: el.getAttribute('alt') || '',
        labelText,
        placeholder: el.getAttribute('placeholder') || '',
        text,
        value: 'value' in el ? String(el.value == null ? '' : el.value) : '',
        disabled: el.disabled === true,
        href: el.getAttribute('href') || '',
        contentEditable: el.isContentEditable === true,
        depth,
        inViewport: rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw,
      });
    };
    const visit = (el, depth) => {
      if (out.length >= MAX || !el) return;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'html' || tag === 'head' || tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return;
      let rect = null;
      let hit = false;
      try { hit = el.matches(BASE); } catch {}
      if (hit) {
        rect = visible(el);
      } else {
        const r = el.getBoundingClientRect();
        if ((r.width > 0 || r.height > 0) && clickable(el, r)) { rect = r; hit = true; }
      }
      let nextDepth = depth;
      if (hit && rect) {
        record(el, rect, depth);
        nextDepth = depth + 1;
      }
      if (out.length >= MAX) return;
      if (el.shadowRoot) {
        for (const child of el.shadowRoot.children) {
          visit(child, nextDepth);
          if (out.length >= MAX) return;
        }
      }
      for (const child of el.children) {
        visit(child, nextDepth);
        if (out.length >= MAX) return;
      }
    };
    if (document.documentElement) {
      for (const child of document.documentElement.children) {
        visit(child, 0);
        if (out.length >= MAX) break;
      }
    }
    return out;
  })()`;
}

/** Flatten `Page.getFrameTree` into document order. The first entry is the root. */
function flattenFrames(tree, out = []) {
  if (!tree || !tree.frame) return out;
  out.push({ cdpFrameId: tree.frame.id || '', url: tree.frame.url || '' });
  for (const child of tree.childFrames || []) flattenFrames(child, out);
  return out;
}

/**
 * One isolated world per frame, so the collector can run where the elements
 * actually are. The root frame is reported to the app as the main frame (''),
 * which is what keeps its refs bare (`e1` rather than `MAIN:e1`).
 */
async function ensureFrameContexts(tabId) {
  await cdp(tabId, 'Page.enable');
  await cdp(tabId, 'Target.setAutoAttach', { autoAttach: true, flatten: true, waitForDebuggerOnStart: false });
  const tree = await cdp(tabId, 'Page.getFrameTree');
  const all = flattenFrames(tree && tree.frameTree ? tree.frameTree : tree);
  const rootId = all.length ? all[0].cdpFrameId : '';
  const contexts = [];
  for (const frame of all) {
    let contextId = null;
    try {
      const world = await cdp(tabId, 'Page.createIsolatedWorld', { frameId: frame.cdpFrameId, worldName: 'ntapi-snapshot' });
      contextId = world.executionContextId;
    } catch {}
    contexts.push({
      cdpFrameId: frame.cdpFrameId,
      frameId: frame.cdpFrameId === rootId ? '' : frame.cdpFrameId,
      url: frame.url,
      contextId,
    });
  }
  return contexts;
}

async function snapshotPage(args = {}) {
  const tabId = await resolveTab(args.tab);
  const contexts = await ensureFrameContexts(tabId);
  const nodes = [];
  for (const ctx of contexts) {
    if (ctx.contextId === null || ctx.contextId === undefined) continue;
    const res = await cdp(tabId, 'Runtime.evaluate', {
      expression: collectorSource(),
      contextId: ctx.contextId,
      returnByValue: true,
    });
    const list = (res.result && res.result.value) || [];
    for (const node of list) nodes.push(Object.assign({}, node, { frameId: ctx.frameId }));
  }
  // A hidden file input is invisible in the tree and in the snapshot, but it is
  // exactly what an upload needs — so its existence is reported by name.
  let fileInputs = { total: 0, hidden: 0 };
  for (const ctx of contexts) {
    if (ctx.contextId === null || ctx.contextId === undefined) continue;
    try {
      const probe = await cdp(tabId, 'Runtime.evaluate', {
        expression:
          "(() => { const all = Array.from(document.querySelectorAll('input[type=file]')); const hidden = all.filter((el) => { const r = el.getBoundingClientRect(); return r.width === 0 || r.height === 0; }).length; return { total: all.length, hidden }; })()",
        contextId: ctx.contextId,
        returnByValue: true,
      });
      const value = (probe.result && probe.result.value) || null;
      if (value) {
        fileInputs = { total: fileInputs.total + (value.total || 0), hidden: fileInputs.hidden + (value.hidden || 0) };
      }
    } catch {}
  }
  return Object.assign(
    {
      frames: contexts.map((c) => ({ frameId: c.frameId, url: c.url })),
      nodes,
      fileInputs,
      truncated: nodes.length >= MAX_SNAPSHOT_NODES,
    },
    await tabSummary(tabId)
  );
}

/* --------------------------------------------------------------- lifecycle */

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'reconnect') {
    wantConnection = true;
    try {
      if (socket) socket.close();
    } catch {}
    socket = null;
    connect();
    respond({ ok: true });
    return;
  }
  if (msg.type === 'detach-all') {
    detachAll();
    respond({ ok: true });
    return;
  }
  if (msg.type === 'status') {
    respond({ connected: Boolean(socket) });
  }
});

async function detachAll() {
  for (const tabId of [...attached]) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {}
    attached.delete(tabId);
  }
}

chrome.alarms.create('ntapi-reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ntapi-reconnect') connect();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attached.delete(tabId);
  inflight.delete(tabId);
  networkOn.delete(tabId);
  openDialogs.delete(tabId);
  send({ event: 'tabClosed', tabId });
});

/**
 * Chrome unfolds a collapsed group by itself when a tab inside it becomes
 * active. Fold that back when we caused it; treat any other expansion as the
 * user opening the group to look, and leave it open until they fold it again.
 */
async function onAgentGroupChanged(group) {
  if (!group || !Number.isInteger(group.id)) return;
  const gid = agentGroupId ?? (await readSavedGroupId());
  if (group.id !== gid) return;
  if (group.collapsed) {
    // Folded — nothing of ours is waiting to be folded, so the grace ends here.
    expandCausedByAgentUntil = 0;
    await setOpenFlag(false);
    return;
  }
  if (Date.now() < expandCausedByAgentUntil) {
    // Ours — unless the user is watching: then they opened it and we let it be.
    if (await ensureOpenFlag()) return;
    try {
      await chrome.tabGroups.update(group.id, { collapsed: true });
    } catch {}
    return;
  }
  await setOpenFlag(true);
}

if (chrome.tabGroups && chrome.tabGroups.onUpdated) {
  chrome.tabGroups.onUpdated.addListener((group) => {
    onAgentGroupChanged(group).catch(() => {});
  });
}

chrome.runtime.onStartup.addListener(() => connect());
chrome.runtime.onInstalled.addListener(() => connect());
connect();

/* Exported for the bundled smoke test; harmless in the service worker. */
if (typeof module !== 'undefined') {
  module.exports = { PORT, handle };
}

/**
 * Every tab in the browser, metadata only. The app shows these so the user can
 * pick one to hand over; nothing here reads a page.
 */
async function listRealTabs(args = {}) {
  // The group id lives in session storage; after a service-worker restart this
  // is what puts it back, so `agent: true` keeps meaning the same tab.
  if (agentGroupId === null) agentGroupId = await readSavedGroupId();
  const tabs = await chrome.tabs.query({});
  // Handing a tab over is the moment to bring it to the front, so the user can
  // see what the agent is about to work on.
  if (args.focus && Number.isInteger(args.tab)) {
    try {
      await activateAgentTab(args.tab);
      const target = tabs.find((t) => t.id === args.tab);
      if (target) await chrome.windows.update(target.windowId, { focused: true });
    } catch {}
  }
  // `match` narrows the list to the tabs whose url or title contains it, so the
  // agent can ask "which tab is the TikTok upload?" instead of guessing an id.
  const needle = typeof args.match === 'string' ? args.match.trim().toLowerCase() : '';
  const rows = tabs
    .map((tab) => ({
      id: tab.id,
      windowId: tab.windowId,
      title: tab.title || '',
      url: tab.url || '',
      active: Boolean(tab.active),
      pinned: Boolean(tab.pinned),
      audible: Boolean(tab.audible),
      groupId: Number.isInteger(tab.groupId) ? tab.groupId : -1,
      agent: isAgentTab(tab),
      // A blank tab is a convenience the agent opens for itself, never a page the
      // user chose. Offering one to hand over would be handing over nothing.
      blank: !tab.url || tab.url === 'about:blank',
    }))
    .filter((tab) => {
      if (!needle) return true;
      return `${tab.url} ${tab.title}`.toLowerCase().includes(needle);
    });
  const limit = Number.isInteger(args.limit) && args.limit > 0 ? args.limit : rows.length;
  return { windowId: await userWindowId(), tabs: rows.slice(0, limit), matched: rows.length, total: tabs.length };
}

/** Remove the refs we stamped, so a stale attribute can never be clicked later. */
async function clearRefs(tabId) {
  try {
    const contexts = await ensureFrameContexts(tabId);
    for (const ctx of contexts) {
      if (ctx.contextId === null || ctx.contextId === undefined) continue;
      await cdp(tabId, 'Runtime.evaluate', {
        expression: "document.querySelectorAll('[data-ntapi-ref]').forEach((el) => el.removeAttribute('data-ntapi-ref'))",
        contextId: ctx.contextId,
        returnByValue: true,
      });
    }
  } catch {}
}

/** Drop every debugger session and every ref we left behind. */
async function detachEverything() {
  for (const tabId of [...attached]) await clearRefs(tabId);
  await detachAll();
  return { ok: true };
}

/* ----------------------------------------------------------- write commands */

/**
 * Resolve a target element and describe it in page coordinates.
 *
 * `selector` wins; then `text` (first visible element whose text contains it);
 * then explicit `x`/`y`. Whatever matched is scrolled into view so the caller
 * can dispatch a click at its centre.
 */
/**
 * Resolve a frame's isolated world. The main frame needs none — the tab's own
 * context is it. A named frame sends the command to where the element is.
 */
async function frameContextId(tabId, frameId) {
  if (!frameId) return null;
  try {
    const contexts = await ensureFrameContexts(tabId);
    const found = contexts.find((c) => c.cdpFrameId === frameId || c.frameId === frameId);
    return found ? found.contextId : null;
  } catch {
    return null;
  }
}

/** Evaluate in a named frame when one is given, else in the tab's main frame. */
async function evalInFrame(tabId, frameId, expression, extra) {
  const params = Object.assign({ expression, returnByValue: true }, extra || {});
  const contextId = await frameContextId(tabId, frameId);
  if (contextId !== null && contextId !== undefined) params.contextId = contextId;
  return cdp(tabId, 'Runtime.evaluate', params);
}

async function locate(tabId, args) {
  const expression = `(() => {
    const sel = ${JSON.stringify(args.selector || null)};
    const text = ${JSON.stringify(args.text || null)};
    const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const deepQuery = (root, q) => {
      if (!root) return null;
      let direct = null;
      try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
      if (direct) return direct;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        if (n.shadowRoot) {
          const found = deepQuery(n.shadowRoot, q);
          if (found) return found;
        }
      }
      return null;
    };
    const deepAll = (root, out) => {
      if (!root) return out;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        out.push(n);
        if (n.shadowRoot) deepAll(n.shadowRoot, out);
      }
      return out;
    };
    const INTERACTIVE = 'a,button,input,textarea,select,summary,label,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=menuitem],[role=switch],[role=option],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"])';
    const labelOf = (n) => n.innerText || n.textContent || n.value || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
    let el = null;
    if (sel) el = deepQuery(document, sel);
    else if (text) {
      const wanted = norm(text);
      const all = deepAll(document, []);
      const visible = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 || r.height > 0; };
      const interactive = all.filter((n) => {
        try { if (n.matches(INTERACTIVE)) return true; } catch {}
        try { return getComputedStyle(n).cursor === 'pointer'; } catch { return false; }
      });
      const pool = interactive.length ? interactive : all;
      el = pool.find((n) => {
        if (!visible(n)) return false;
        return norm(labelOf(n)).includes(wanted);
      }) || null;
    }
    if (!el) return { found: false };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return {
      found: true,
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      tag: (el.tagName || '').toLowerCase(),
      label: String(labelOf(el)).trim().slice(0, 80),
    };
  })()`;
  const res = await evalInFrame(tabId, args.frameId, expression);
  return (res.result && res.result.value) || { found: false };
}

/* -------------------------------------------- input that really lands --- */

/** Is the page on screen? A hidden tab gets trusted input late or never. */
async function pageHidden(tabId) {
  try {
    const res = await cdp(tabId, 'Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true });
    return (res.result && res.result.value) === 'hidden';
  } catch {
    return false;
  }
}

/** Click whatever sits at (x, y) through the DOM. */
async function domClickAt(tabId, frameId, x, y, opts = {}) {
  const clickCount = Number(opts.clickCount) || 1;
  const button = opts.button === 'right' ? 2 : opts.button === 'middle' ? 1 : 0;
  const expression = `(() => {
    const hitAt = (px, py) => {
      let hit = document.elementFromPoint(px, py);
      let guard = 0;
      while (hit && hit.shadowRoot && guard++ < 12) {
        let inner = null;
        try { inner = hit.shadowRoot.elementFromPoint ? hit.shadowRoot.elementFromPoint(px, py) : null; } catch {}
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    };
    const hit = hitAt(${x}, ${y});
    if (!hit) return null;
    const el = ${button === 0 ? "hit.closest('a,button,input,label,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[onclick]') || hit" : 'hit'};
    const base = { bubbles: true, cancelable: true, composed: true, clientX: ${x}, clientY: ${y}, button: ${button}, view: window };
    const fire = (type, extra) => { try { el.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, Object.assign({}, base, extra || {}))); } catch {} };
    fire('pointerover'); fire('mouseover'); fire('pointermove'); fire('mousemove');
    for (let i = 1; i <= ${clickCount}; i++) {
      fire('pointerdown', { buttons: ${button === 2 ? 2 : 1}, detail: i }); fire('mousedown', { buttons: ${button === 2 ? 2 : 1}, detail: i });
      if (i === 1 && typeof el.focus === 'function') el.focus();
      fire('pointerup', { detail: i }); fire('mouseup', { detail: i });
      ${button === 0 ? 'if (i === 1) el.click(); else fire("click", { detail: i });' : ''}
    }
    ${clickCount >= 2 && button === 0 ? 'fire("dblclick", { detail: 2 });' : ''}
    ${button === 2 ? 'fire("contextmenu", { buttons: 2 });' : ''}
    return (el.innerText || el.value || el.getAttribute('aria-label') || el.tagName || '').trim().slice(0, 80);
  })()`;
  const res = await evalInFrame(tabId, frameId, expression);
  return res.result ? res.result.value : null;
}

async function click(args) {
  const tabId = await resolveTab(args.tab);
  // A second click supersedes a picker the first one opened.
  pendingChoosers.delete(tabId);
  return withChooserIntercept(tabId, async () => {
    const result = await clickInTab(args, tabId);
    const chooser = pendingChoosers.get(tabId);
    if (chooser) {
      result.fileChooserOpened = true;
      result.chooser = { mode: chooser.mode || '', backendNodeId: chooser.backendNodeId };
      result.nextStep = 'A file picker is open for this tab. Call browser_upload with files to fill it; do not click the upload button again.';
    }
    return result;
  });
}

async function clickInTab(args, tabId) {
  let x = args.x;
  let y = args.y;
  let label = '';
  if (typeof args.selector === 'string' || typeof args.text === 'string') {
    const spot = await locate(tabId, args);
    if (!spot.found) {
      throw Object.assign(new Error('Nothing on the page matched the target. If it lives in a menu, hover its parent first (browser_hover), then snapshot again.'), { code: 'NO_ELEMENT' });
    }
    x = spot.x;
    y = spot.y;
    label = spot.label;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw Object.assign(new Error('Give a selector, text, or x/y coordinates.'), { code: 'BAD_ARGS' });
  }
  const clickCount = Math.max(1, Math.min(3, Number(args.clickCount) || (args.double ? 2 : 1)));
  const button = args.button === 'right' || args.button === 'middle' ? args.button : 'left';
  // A menu held open by browser_hover stays open until the click has landed.
  const beforeUrl = await currentUrl(tabId);
  await beginActionProbe(tabId, args.frameId);
  await showPointer(tabId, args.frameId, x, y, button === 'right' ? 'right' : clickCount > 1 ? 'double' : 'click');
  let via = 'mouse';
  let domTarget;
  /*
   * A background tab is where the agent normally works, and Chrome holds
   * trusted input for a hidden page — a click took six seconds to land, or
   * never did. There the click is made in the page itself, at once. A tab on
   * screen gets the real mouse, verified, with the same fallback.
   */
  // A click that opens an alert, confirm or prompt stops here: the page is frozen until the
  // dialog is answered, so report the click as done and leave the dialog to browser_dialog.
  const stoppedAtDialog = async () =>
    Object.assign({ clicked: label, via, clickCount, button, dialogOpened: true }, await tabSummary(tabId));
  if (await pageHidden(tabId)) {
    const found = await untilDialog(tabId, () => domClickAt(tabId, args.frameId, x, y, { clickCount, button }));
    if (found.dialog) return stoppedAtDialog();
    if (found.value === null) throw Object.assign(new Error('Nothing on the page at that point could be clicked.'), { code: 'NO_ELEMENT' });
    domTarget = found.value;
    if (!label) label = domTarget;
    via = 'dom';
  } else {
    const probed = await armInputProbe(tabId, args.frameId, button === 'right' ? 'contextmenu' : 'mousedown');
    const btn = button;
    const buttons = btn === 'right' ? 2 : btn === 'middle' ? 4 : 1;
    const mouse = (params) => untilDialog(tabId, () => cdp(tabId, 'Input.dispatchMouseEvent', params));
    if ((await mouse({ type: 'mouseMoved', x, y })).dialog) return stoppedAtDialog();
    for (let i = 1; i <= clickCount; i++) {
      const pressed = await mouse({ type: 'mousePressed', x, y, button: btn, buttons, clickCount: i });
      if (pressed.dialog) {
        // The button is still down: let it go once the dialog is answered.
        pressed.settled
          .then(() => cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, buttons: 0, clickCount: i }))
          .catch(() => {});
        return stoppedAtDialog();
      }
      if ((await mouse({ type: 'mouseReleased', x, y, button: btn, buttons: 0, clickCount: i })).dialog) return stoppedAtDialog();
    }
    if (probed && !(await inputLanded(tabId, args.frameId, beforeUrl))) {
      const found = await untilDialog(tabId, () => domClickAt(tabId, args.frameId, x, y, { clickCount, button }));
      if (found.dialog) return stoppedAtDialog();
      if (found.value === null) throw Object.assign(new Error('Nothing on the page at that point could be clicked.'), { code: 'NO_ELEMENT' });
      domTarget = found.value;
      if (!label) label = domTarget;
      via = 'dom';
    }
  }
  await clearForcedHover(tabId);
  // Only a link or a submit button is worth waiting a second on.
  let mayNavigate = button === 'left';
  if (mayNavigate) {
    try {
      const res = await evalInFrame(
        tabId,
        args.frameId,
        `(() => { const el = document.elementFromPoint(${x}, ${y}); if (!el) return true;
          const c = el.closest('a[href],button,input[type=submit],input[type=image],[role=link]');
          if (!c) return false; if (c.tagName === 'BUTTON') return Boolean(c.form) && c.type === 'submit'; return true; })()`
      );
      mayNavigate = res.result ? res.result.value !== false : true;
    } catch {
      mayNavigate = true; // the page went away under us: that was a navigation
    }
  }
  const settled = await settleAfterAction(tabId, beforeUrl, mayNavigate, args.frameId);
  const result = {
    clicked: label,
    via,
    clickCount,
    button,
    changed: settled.changed,
    urlChanged: settled.urlChanged,
    mutations: settled.mutations,
    waitedMs: settled.waitedMs,
  };
  if (via === 'dom') {
    result.actualTarget = domTarget;
    result.outcome = settled.changed ? 'event_dispatched_page_changed' : 'event_dispatched_effect_unverified';
  }
  return Object.assign(result, await tabSummary(tabId));
}

/* --------------------------------------------------------------- hover --- */

/** Nodes this extension forced into :hover, per tab, so the next action can undo it. */
const forcedHover = new Map();

async function clearForcedHover(tabId) {
  const ids = forcedHover.get(tabId);
  if (!ids || !ids.length) return;
  forcedHover.delete(tabId);
  for (const nodeId of ids) {
    try {
      await cdp(tabId, 'CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    } catch {}
  }
}

/**
 * Hover: what opens a menu that only shows on mouse-over.
 *
 * On screen the real pointer moves there. A hidden page gets no pointer, so the
 * element and its ancestors are forced into :hover through DevTools — which is
 * what CSS menus (`.menu:hover .sub`) answer to — and the mouse events a script
 * menu listens for are fired too.
 */
async function hover(args) {
  const tabId = await resolveTab(args.tab);
  let x = args.x;
  let y = args.y;
  let label = '';
  if (typeof args.selector === 'string' || typeof args.text === 'string') {
    const spot = await locate(tabId, args);
    if (!spot.found) throw Object.assign(new Error('Nothing on the page matched the target.'), { code: 'NO_ELEMENT' });
    x = spot.x;
    y = spot.y;
    label = spot.label;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw Object.assign(new Error('Give a ref, selector, text, or x/y coordinates.'), { code: 'BAD_ARGS' });
  }
  await clearForcedHover(tabId);
  await showPointer(tabId, args.frameId, x, y, 'hover');
  // A hidden page holds trusted pointer events (the move never returned).
  if (!(await pageHidden(tabId))) await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }).catch(() => {});
  // Script menus: the events a pointer would have produced.
  await evalInFrame(
    tabId,
    args.frameId,
    `(() => { const el = document.elementFromPoint(${x}, ${y}); if (!el) return false;
      const o = { bubbles: true, composed: true, clientX: ${x}, clientY: ${y}, view: window };
      for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
        try { el.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o)); } catch {}
      }
      window.__ntapiHoverChain = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) window.__ntapiHoverChain.push(n);
      return true; })()`
  );
  // CSS menus: force :hover on the element and every ancestor (main frame).
  if (!args.frameId) {
    try {
      await cdp(tabId, 'DOM.enable');
      await cdp(tabId, 'CSS.enable');
      await cdp(tabId, 'DOM.getDocument', { depth: 0 });
      const ids = [];
      for (let i = 0; i < 25; i++) {
        const res = await cdp(tabId, 'Runtime.evaluate', { expression: `window.__ntapiHoverChain && window.__ntapiHoverChain[${i}]` });
        const objectId = res.result && res.result.objectId;
        if (!objectId) break;
        const node = await cdp(tabId, 'DOM.requestNode', { objectId });
        if (!node || !node.nodeId) continue;
        await cdp(tabId, 'CSS.forcePseudoState', { nodeId: node.nodeId, forcedPseudoClasses: ['hover'] });
        ids.push(node.nodeId);
      }
      forcedHover.set(tabId, ids);
    } catch {}
  }
  await sleep(150);
  return Object.assign({ hovered: label }, await tabSummary(tabId));
}

/* ---------------------------------------------------------------- drag --- */

async function drag(args) {
  const tabId = await resolveTab(args.tab);
  const from = await locate(tabId, { selector: args.selector, text: args.text, frameId: args.frameId });
  const to = await locate(tabId, { selector: args.toSelector, text: args.toText, frameId: args.frameId });
  if (!from.found || !to.found) {
    throw Object.assign(new Error(`Could not find the ${from.found ? 'drop target' : 'thing to drag'}.`), { code: 'NO_ELEMENT' });
  }
  await showPointer(tabId, args.frameId, from.x, from.y, 'drag', { x: to.x, y: to.y });
  // HTML5 drag-and-drop through the DOM (works on a hidden tab too), then the
  // plain mouse path for sliders and canvas-style drag that listen to the mouse.
  const res = await evalInFrame(
    tabId,
    args.frameId,
    `(() => {
      const a = document.elementFromPoint(${from.x}, ${from.y});
      const b = document.elementFromPoint(${to.x}, ${to.y});
      if (!a || !b) return 'missing';
      const dt = new DataTransfer();
      const o = (x, y) => ({ bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt });
      a.dispatchEvent(new DragEvent('dragstart', o(${from.x}, ${from.y})));
      b.dispatchEvent(new DragEvent('dragenter', o(${to.x}, ${to.y})));
      b.dispatchEvent(new DragEvent('dragover', o(${to.x}, ${to.y})));
      b.dispatchEvent(new DragEvent('drop', o(${to.x}, ${to.y})));
      a.dispatchEvent(new DragEvent('dragend', o(${to.x}, ${to.y})));
      const m = (t, x, y, el) => el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: t === 'mouseup' ? 0 : 1, view: window }));
      m('mousedown', ${from.x}, ${from.y}, a); m('mousemove', ${(from.x + to.x) / 2}, ${(from.y + to.y) / 2}, a); m('mousemove', ${to.x}, ${to.y}, b); m('mouseup', ${to.x}, ${to.y}, b);
      return 'ok';
    })()`
  );
  if (res.result && res.result.value === 'missing') throw Object.assign(new Error('The drag ends moved away.'), { code: 'NO_ELEMENT' });
  await settleAfterAction(tabId, await currentUrl(tabId), false);
  return Object.assign({ dragged: from.label, onto: to.label }, await tabSummary(tabId));
}

/* -------------------------------------------------------- text and forms --- */

/**
 * Put the caret where typing belongs and say what kind of control this is.
 * `select` and checkboxes are not typed into: they are chosen.
 */
async function prepareField(tabId, selector, clearFirst, frameId) {
  const expression = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { found: false };
    const tag = (el.tagName || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'select') return { found: true, kind: 'select' };
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return { found: true, kind: 'check' };
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
    el.focus();
    if (${clearFirst ? 'true' : 'false'}) {
      if ('value' in el) {
        const proto = Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, ''); else el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (el.isContentEditable) {
        const r = document.createRange(); r.selectNodeContents(el);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.execCommand('delete');
      }
    }
    // Typing continues at the end, as a person clicking into the box would.
    if (typeof el.setSelectionRange === 'function') {
      try { const n = String(el.value || '').length; el.setSelectionRange(n, n); } catch {}
    } else if (el.isContentEditable) {
      const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    const active = document.activeElement;
    const before = 'value' in el ? String(el.value) : String(el.textContent || '');
    return { found: true, kind: 'text', focused: active === el || el.contains(active), before };
  })()`;
  const res = await evalInFrame(tabId, frameId, expression);
  return (res.result && res.result.value) || { found: false };
}

async function chooseOption(tabId, selector, value, frameId) {
  const expression = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { ok: false, error: 'gone' };
    const want = ${JSON.stringify(String(value ?? ''))}.trim().toLowerCase();
    const opts = Array.from(el.options || []);
    const o = opts.find((x) => x.value.toLowerCase() === want) || opts.find((x) => x.text.trim().toLowerCase() === want) || opts.find((x) => x.text.toLowerCase().includes(want));
    if (!o) return { ok: false, options: opts.map((x) => x.text.trim()).filter(Boolean).slice(0, 40) };
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(el, o.value); else el.value = o.value;
    o.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, chosen: o.text.trim() };
  })()`;
  const res = await evalInFrame(tabId, frameId, expression);
  const out = (res.result && res.result.value) || { ok: false };
  if (!out.ok) {
    const list = out.options ? ` Options: ${out.options.join(' | ')}` : '';
    throw Object.assign(new Error(`No option matched "${value}".${list}`), { code: 'NO_OPTION' });
  }
  return out.chosen;
}

async function setChecked(tabId, selector, value, frameId) {
  const want = !/^(false|0|no|off|unchecked|ไม่)$/i.test(String(value ?? 'true').trim());
  const res = await evalInFrame(
    tabId,
    frameId,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      if (el.checked !== ${want}) el.click(); return el.checked; })()`
  );
  return res.result ? res.result.value : null;
}

/**
 * Type text where a person would, and make sure it got there.
 *
 * `Input.insertText` is the real thing (the page's own handlers run, React sees
 * it), but a hidden tab can leave the field unfocused and the text then went
 * into whatever had focus — a dropdown's value once ended up in the name box.
 * So the field must hold focus first, and the result is read back; when it did
 * not land, the text is set through the DOM the way a framework expects.
 */
async function focusAndInsert(tabId, selector, text, clearFirst, frameId) {
  const prep = await prepareField(tabId, selector, clearFirst, frameId);
  if (!prep.found) throw Object.assign(new Error(`No element matched ${selector}.`), { code: 'NO_ELEMENT' });
  if (prep.kind === 'select') return { chosen: await chooseOption(tabId, selector, text, frameId) };
  if (prep.kind === 'check') return { checked: await setChecked(tabId, selector, text, frameId) };
  const value = String(text ?? '');
  if (!value) return {};
  if (prep.focused !== false) await cdp(tabId, 'Input.insertText', { text: value });
  const check = await evalInFrame(
    tabId,
    frameId,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      return 'value' in el ? String(el.value) : String(el.textContent || ''); })()`
  );
  const after = check.result ? check.result.value : null;
  const landed = typeof after === 'string' && after.includes(value) && after !== prep.before;
  if (!landed) {
    await evalInFrame(
      tabId,
      frameId,
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return;
        const text = ${JSON.stringify(value)};
        el.focus();
        if ('value' in el) {
          const next = ${clearFirst ? 'text' : 'String(el.value || "") + text'};
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
          if (setter) setter.call(el, next); else el.value = next;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        } else if (el.isContentEditable) {
          if (!document.execCommand('insertText', false, text)) { el.textContent += text; el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })); }
        } })()`
    );
  }
  // One change event, the way a field reports it when focus moves on.
  await evalInFrame(
    tabId,
    frameId,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el && 'value' in el) el.dispatchEvent(new Event('change', { bubbles: true })); })()`
  );
  return { typed: value.length, via: landed ? 'keyboard' : 'dom' };
}

async function typeText(args) {
  if (typeof args.selector !== 'string' || !args.selector) {
    throw Object.assign(new Error('`selector` is required.'), { code: 'BAD_ARGS' });
  }
  const tabId = await resolveTab(args.tab);
  const spot = await fieldPoint(tabId, args.selector, args.frameId);
  if (spot) await showPointer(tabId, args.frameId, spot.x, spot.y, 'type');
  const done = await focusAndInsert(tabId, args.selector, args.text, Boolean(args.clear), args.frameId);
  if (args.submit) await pressKey({ tab: tabId, key: 'Enter', frameId: args.frameId });
  return Object.assign({}, done, await tabSummary(tabId));
}

async function fillFields(args) {
  const fields = Array.isArray(args.fields) ? args.fields : [];
  if (!fields.length) throw Object.assign(new Error('`fields` is required.'), { code: 'BAD_ARGS' });
  const tabId = await resolveTab(args.tab);
  const results = [];
  for (const field of fields) {
    if (!field || typeof field.selector !== 'string') continue;
    const spot = await fieldPoint(tabId, field.selector, field.frameId);
    if (spot) await showPointer(tabId, field.frameId, spot.x, spot.y, 'type');
    const done = await focusAndInsert(tabId, field.selector, field.value, true, field.frameId);
    results.push(done.chosen ? `chose "${done.chosen}"` : done.checked !== undefined ? `checked=${done.checked}` : `typed ${done.typed || 0}`);
  }
  return Object.assign({ filled: results.length, results }, await tabSummary(tabId));
}

/**
 * Every `input type=file` the page has, as a backend node id.
 *
 * `DOM.getDocument` with `pierce` walks shadow roots and same-process iframes,
 * which is where the big sites keep this input: invisible, unref-able, and
 * completely unreachable by `document.querySelector`. Setting a file on it needs
 * no user gesture at all, so this is the way that works without the page
 * cooperating.
 */
async function fileInputNodes(tabId) {
  try {
    await cdp(tabId, 'DOM.enable');
  } catch {}
  const doc = await cdp(tabId, 'DOM.getDocument', { depth: -1, pierce: true });
  const root = doc && doc.root;
  if (!root) return [];
  const found = [];
  const attrOf = (node, name) => {
    const flat = node.attributes || [];
    for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i] === name) return String(flat[i + 1]);
    return '';
  };
  const walk = (node) => {
    if (!node || found.length > 8) return;
    const name = String(node.nodeName || '').toLowerCase();
    if (name === 'input' && attrOf(node, 'type').toLowerCase() === 'file') {
      if (Number.isInteger(node.backendNodeId)) found.push(node.backendNodeId);
    }
    for (const child of node.children || []) walk(child);
    for (const shadow of node.shadowRoots || []) walk(shadow);
    if (node.contentDocument) walk(node.contentDocument);
    for (const frame of node.frameOwner || []) walk(frame);
  };
  walk(root);
  return found;
}

/** Take the picker a click opened, if one is still waiting for upload. */
function takePendingChooser(tabId) {
  const chooser = pendingChoosers.get(tabId) || null;
  pendingChoosers.delete(tabId);
  return chooser;
}

/**
 * Enable file-picker interception for one agent action. With this on, Chrome
 * sends Page.fileChooserOpened instead of showing the native OS dialog, so a
 * click on an upload button can never leave a stray picker window behind.
 */
async function withChooserIntercept(tabId, work) {
  const depth = chooserInterceptDepth.get(tabId) || 0;
  if (depth === 0) {
    try {
      await cdp(tabId, 'Page.enable');
      await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
    } catch {}
  }
  chooserInterceptDepth.set(tabId, depth + 1);
  try {
    return await work();
  } finally {
    const left = (chooserInterceptDepth.get(tabId) || 1) - 1;
    if (left <= 0) {
      chooserInterceptDepth.delete(tabId);
      try {
        await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: false });
      } catch {}
    } else {
      chooserInterceptDepth.set(tabId, left);
    }
  }
}

/** Wait for the next file picker a click opens on this tab. */
function nextFileChooser(tabId, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const waiting = fileChoosers.get(tabId) || [];
    let timer = null;
    const settle = (params) => {
      clearTimeout(timer);
      resolve(params);
    };
    timer = setTimeout(() => {
      fileChoosers.set(
        tabId,
        (fileChoosers.get(tabId) || []).filter((entry) => entry !== settle),
      );
      reject(
        Object.assign(new Error('The page did not open a file picker.'), { code: 'NO_FILE_CHOOSER' }),
      );
    }, timeoutMs);
    waiting.push(settle);
    fileChoosers.set(tabId, waiting);
  });
}

/**
 * Press the page's own upload control inside an evaluation that Chrome treats as
 * a user gesture.
 *
 * Sites call `input.click()` or `input.showPicker()` from their handler, and both
 * are refused without transient activation. A pointer event sent over CDP is
 * trusted, but not every page listens for one; `userGesture: true` is the
 * guarantee, and this is the call that carries it.
 */
async function pressWithGesture(tabId, args) {
  const expression = `(() => {
    const sel = ${JSON.stringify(args.selector || null)};
    const text = ${JSON.stringify(args.text || null)};
    const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const deepQuery = (root, q) => {
      if (!root) return null;
      let direct = null;
      try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
      if (direct) return direct;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        if (n.shadowRoot) {
          const found = deepQuery(n.shadowRoot, q);
          if (found) return found;
        }
      }
      return null;
    };
    const deepAll = (root, out) => {
      if (!root) return out;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        out.push(n);
        if (n.shadowRoot) deepAll(n.shadowRoot, out);
      }
      return out;
    };
    let el = null;
    if (sel) el = deepQuery(document, sel);
    else if (text) {
      const wanted = norm(text);
      const all = deepAll(document, []);
      el = all.find((n) => {
        const r = n.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return false;
        const label = n.innerText || n.textContent || n.value || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
        return norm(label).includes(wanted);
      }) || null;
    }
    if (!el) return false;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    if (el.tagName === 'INPUT' && el.type === 'file' && typeof el.showPicker === 'function') el.showPicker();
    else el.click();
    return true;
  })()`;
  const res = await evalInFrame(tabId, args.frameId, expression, { userGesture: true });
  return Boolean(res.result && res.result.value);
}

/**
 * Put local files into a file input.
 *
 * A page can never set its own file input, so this always goes through the
 * debugger. Three ways, in the order that needs least from the page:
 *   1. the `input type=file` the page already has — hidden, in a shadow root, or
 *      inside an iframe all count; no ref, no selector, no gesture needed;
 *   2. the input the caller named with a selector;
 *   3. the picker the upload button opens — click it, answer what it opens
 *      (TikTok builds the input for one click and throws it away).
 */
/**
 * The file input the caller named with `selector`, in the main page.
 *
 * A page can carry several file inputs (Facebook has three on its composer), and
 * the first one in the document is not always the one the named control feeds.
 * Returns null unless the selector matches an actual `input type=file`.
 */
async function namedFileInput(tabId, selector) {
  try {
    await cdp(tabId, 'DOM.enable');
  } catch {}
  const doc = await cdp(tabId, 'DOM.getDocument', { depth: 1 });
  const hit = await cdp(tabId, 'DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  if (!hit || !hit.nodeId) return null;
  const { node } = await cdp(tabId, 'DOM.describeNode', { nodeId: hit.nodeId });
  if (!node || String(node.nodeName || '').toLowerCase() !== 'input') return null;
  const flat = node.attributes || [];
  let type = '';
  for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i] === 'type') type = String(flat[i + 1]).toLowerCase();
  if (type !== 'file' || !Number.isInteger(node.backendNodeId)) return null;
  return node.backendNodeId;
}

/**
 * Reads back the file names the input holds, right after the hand-over.
 *
 * Chrome takes `DOM.setFileInputFiles` without complaint, and a page can drop the
 * file straight after (its own handler, or an input it rebuilt). Reporting
 * "uploaded" then tells the agent something that is not on the page, so the upload
 * only counts when the input really holds the file.
 */
async function confirmAttached(tabId, backendNodeId, files) {
  let names = [];
  try {
    const resolved = await cdp(tabId, 'DOM.resolveNode', { backendNodeId });
    const objectId = resolved && resolved.object && resolved.object.objectId;
    if (objectId) {
      const read = await cdp(tabId, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: 'function () { return this.files ? Array.from(this.files, (f) => f.name) : []; }',
        returnByValue: true,
      });
      const value = read && read.result && read.result.value;
      if (Array.isArray(value)) names = value;
    }
  } catch {}
  if (!names.length) {
    throw Object.assign(
      new Error(
        `None of the ${files.length} file(s) is on the file input: the page dropped them, or the input could not be read back. Pass the \`selector\` of the file input the page really uses.`,
      ),
      { code: 'NOT_ATTACHED' },
    );
  }
  return names;
}

async function uploadFiles(args) {
  const files = Array.isArray(args.files) ? args.files.filter((f) => typeof f === 'string' && f) : [];
  if (!files.length) throw Object.assign(new Error('`files` is required.'), { code: 'BAD_ARGS' });
  const tabId = await resolveTab(args.tab);
  const named = typeof args.selector === 'string' && args.selector ? args.selector : null;

  // A click the agent made on an upload button may have opened a picker that
  // was intercepted and held for this call. Answer it before looking for
  // another input, so the picker is never left hanging.
  const held = takePendingChooser(tabId);
  if (held && Number.isInteger(held.backendNodeId)) {
    try {
      await cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId: held.backendNodeId });
      const attached = await confirmAttached(tabId, held.backendNodeId, files);
      await settleAfterAction(tabId);
      return Object.assign({ uploaded: files, attached, count: files.length, via: 'pending-chooser' }, await tabSummary(tabId));
    } catch {
      // The page may have replaced that input since the click; try the normal paths.
    }
  }

  // 0 — the input the caller named. Only when the selector really is a file input;
  // otherwise the steps below apply as before.
  if (named) {
    const target = await namedFileInput(tabId, named).catch(() => null);
    if (target) {
      await cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId: target });
      const attached = await confirmAttached(tabId, target, files);
      await settleAfterAction(tabId);
      return Object.assign({ uploaded: files, attached, count: files.length, via: 'named-input' }, await tabSummary(tabId));
    }
  }
  // 1 — an input that is already there.
  const nodes = await fileInputNodes(tabId).catch(() => []);
  if (nodes.length) {
    await cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId: nodes[0] });
    const attached = await confirmAttached(tabId, nodes[0], files);
    await settleAfterAction(tabId);
    return Object.assign({ uploaded: files, attached, count: files.length, via: 'input' }, await tabSummary(tabId));
  }

  // 2 — nothing to write into yet: press the control the caller named.
  const text = typeof args.text === 'string' && args.text ? args.text : null;
  if (!named && !text) {
    throw Object.assign(
      new Error(
        'This page has no file input until its upload button is pressed. Call upload again with the `text` or `selector` of that button.',
      ),
      { code: 'NO_FILE_INPUT' },
    );
  }

  return withChooserIntercept(tabId, async () => {
    const answer = (chooser) =>
      cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId: chooser.backendNodeId });
    let chooser = null;
    try {
      // A trusted pointer click first, the way a person would do it.
      const trusted = nextFileChooser(tabId);
      trusted.catch(() => {});
      try {
        await (named ? click({ tab: tabId, selector: named }) : click({ tab: tabId, text }));
      } catch {}
      chooser = await trusted.catch(() => null);

      // Then the same press inside a user gesture, for pages that only react to
      // their own handlers calling `showPicker()`.
      if (!chooser) {
        const gestured = nextFileChooser(tabId);
        gestured.catch(() => {});
        await pressWithGesture(tabId, { selector: named, text, frameId: args.frameId }).catch(() => false);
        chooser = await gestured.catch(() => null);
      }

      if (!chooser) {
        // The button may have created an input instead of opening a picker.
        const late = await fileInputNodes(tabId).catch(() => []);
        if (!late.length) {
          throw Object.assign(
            new Error(
              'The upload control did not open a file picker. Pass the `text` of a different button on the page, or a `selector` for the file input itself.',
            ),
            { code: 'NO_FILE_CHOOSER' },
          );
        }
        await cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId: late[0] });
        const attached = await confirmAttached(tabId, late[0], files);
        await settleAfterAction(tabId);
        return Object.assign({ uploaded: files, attached, count: files.length, via: 'input' }, await tabSummary(tabId));
      }

      await answer(chooser);
      const attached = await confirmAttached(tabId, chooser.backendNodeId, files);
      await settleAfterAction(tabId);
      return Object.assign({ uploaded: files, attached, count: files.length, via: 'file-chooser' }, await tabSummary(tabId));
    } finally {
      pendingChoosers.delete(tabId);
    }
  });
}

/* ------------------------------------------------------------- download --- */

/** How long one `download` may wait for the browser to finish the file. */
const DOWNLOAD_WAIT_MS = 5 * 60 * 1000;
const DOWNLOAD_WAIT_MAX_MS = 15 * 60 * 1000;
/** How long a clicked link may take to start its download. */
const DOWNLOAD_START_MS = 20 * 1000;

const downloadPause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Chrome's own download manager saves the file, so the browser's cookies and sign-in apply.
 * The file lands where Chrome keeps downloads; the app moves it to the folder it asked for.
 * The download folder cannot be set over chrome.debugger: Chrome refuses browser-level
 * commands from a tab session (Page.setDownloadBehavior / Browser.setDownloadBehavior).
 */
async function startDownload(tabId, args) {
  const url = typeof args.url === 'string' ? args.url.trim() : '';
  if (url) {
    const tab = await chrome.tabs.get(tabId);
    let absolute = '';
    try {
      absolute = new URL(url, tab.url).href;
    } catch {
      absolute = '';
    }
    if (!/^https?:\/\//i.test(absolute)) {
      throw Object.assign(new Error('`url` must be a web address (http or https).'), { code: 'BAD_ARGS' });
    }
    return chrome.downloads.download({ url: absolute, saveAs: false, conflictAction: 'uniquify' });
  }
  // A clicked link: take the first download the browser starts after the click.
  let started = null;
  const onCreated = (item) => {
    if (!started) started = item;
  };
  chrome.downloads.onCreated.addListener(onCreated);
  try {
    await click({ tab: tabId, ref: args.ref, selector: args.selector, text: args.text, frameId: args.frameId });
    const deadline = Date.now() + DOWNLOAD_START_MS;
    while (!started && Date.now() < deadline) await downloadPause(200);
  } finally {
    chrome.downloads.onCreated.removeListener(onCreated);
  }
  if (!started) {
    throw Object.assign(new Error('No download started: the page offers no file at that link.'), { code: 'NO_DOWNLOAD' });
  }
  return started.id;
}

/** Wait until the browser has the whole file, or say why it did not. */
async function finishDownload(id, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (!item) throw Object.assign(new Error('The browser lost track of the download.'), { code: 'NO_DOWNLOAD' });
    if (item.state === 'complete') return item;
    if (item.state === 'interrupted') {
      throw Object.assign(
        new Error(`The browser stopped the download${item.error ? ` (${item.error})` : ''}.`),
        { code: 'DOWNLOAD_CANCELED' }
      );
    }
    if (Date.now() >= deadline) {
      throw Object.assign(
        new Error(`The download is still running after ${Math.round(waitMs / 1000)}s.`),
        { code: 'DOWNLOAD_TIMEOUT' }
      );
    }
    await downloadPause(500);
  }
}

/** Save one file the page offers. Give `url`, or the `ref` / `selector` / `text` of the link. */
async function downloadFile(args = {}) {
  const url = typeof args.url === 'string' ? args.url.trim() : '';
  const linked = Boolean(args.ref || args.selector || args.text);
  if (!url && !linked) {
    throw Object.assign(
      new Error('Give `url` of the file, or the `ref`, `selector` or `text` of the link that downloads it.'),
      { code: 'BAD_ARGS' }
    );
  }
  const waitMs = Math.min(Math.max(Number(args.timeoutMs) || DOWNLOAD_WAIT_MS, 5000), DOWNLOAD_WAIT_MAX_MS);
  const tabId = await resolveTab(args.tab);
  const id = await startDownload(tabId, args);
  const item = await finishDownload(id, waitMs);
  const saved = item.filename || '';
  return {
    tabId,
    download: {
      name: saved.split(/[\\/]/).pop() || '',
      url: item.finalUrl || item.url || '',
      state: item.state,
      bytes: item.fileSize || item.bytesReceived || 0,
      total: item.totalBytes || 0,
      path: saved,
      via: 'downloads',
    },
  };
}

/* ---------------------------------------------------------------- keys --- */

const NAMED_KEYS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  del: { key: 'Delete', code: 'Delete', vk: 46 },
  insert: { key: 'Insert', code: 'Insert', vk: 45 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
};
for (let i = 1; i <= 12; i++) NAMED_KEYS[`f${i}`] = { key: `F${i}`, code: `F${i}`, vk: 111 + i };

const MODIFIER_BITS = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, super: 4, shift: 8 };

/** "Control+Shift+k", "PageDown", "a" — one key with its modifiers. */
function parseKey(name) {
  const parts = String(name || 'Enter').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) parts.push('Enter');
  let modifiers = 0;
  for (const mod of parts.slice(0, -1)) {
    const bit = MODIFIER_BITS[mod.toLowerCase()];
    if (!bit) throw Object.assign(new Error(`Unknown modifier: ${mod}`), { code: 'BAD_ARGS' });
    modifiers |= bit;
  }
  const last = parts[parts.length - 1];
  const named = NAMED_KEYS[last.toLowerCase()];
  let spec;
  if (named) spec = { ...named };
  else if ([...last].length === 1) {
    const ch = last;
    const upper = ch.toUpperCase();
    const isLetter = /[a-z]/i.test(ch);
    const isDigit = /[0-9]/.test(ch);
    spec = {
      key: modifiers & 8 && isLetter ? upper : ch,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${ch}` : '',
      vk: isLetter || isDigit ? upper.charCodeAt(0) : 0,
      text: ch,
    };
  } else {
    throw Object.assign(new Error(`Unsupported key: ${name}. Use names like Enter, Tab, Escape, PageDown, F5, a letter, or combos like Control+a.`), { code: 'BAD_ARGS' });
  }
  // With Control/Alt/Meta held a key is a shortcut, not text.
  if (modifiers & 7) delete spec.text;
  if (spec.text && modifiers & 8) spec.text = spec.key.length === 1 ? spec.key : spec.text;
  return { ...spec, modifiers };
}

async function pressKey(args) {
  const name = String(args.key || 'Enter');
  const spec = parseKey(name);
  const tabId = await resolveTab(args.tab);
  if (typeof args.selector === 'string' && args.selector) {
    await prepareField(tabId, args.selector, false, args.frameId);
  }
  const beforeUrl = await currentUrl(tabId);
  await beginActionProbe(tabId, args.frameId);
  const repeat = Math.max(1, Math.min(50, Number(args.repeat) || 1));
  const hidden = await pageHidden(tabId);
  let via = 'keyboard';
  const domKey = `(() => {
      const el = document.activeElement || document.body;
      const init = { key: ${JSON.stringify(spec.key)}, code: ${JSON.stringify(spec.code || '')}, keyCode: ${spec.vk || 0}, which: ${spec.vk || 0},
        ctrlKey: ${Boolean(spec.modifiers & 2)}, altKey: ${Boolean(spec.modifiers & 1)}, metaKey: ${Boolean(spec.modifiers & 4)}, shiftKey: ${Boolean(spec.modifiers & 8)},
        bubbles: true, cancelable: true, composed: true };
      const go = el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
      if (!go) return 'handled';
      const key = init.key;
      const tag = (el.tagName || '').toLowerCase();
      const role = el.getAttribute && el.getAttribute('role');
      if (key === 'Enter' && !init.ctrlKey && !init.altKey) {
        if (tag === 'a' || tag === 'button' || role === 'button' || role === 'link') { el.click(); return 'clicked'; }
        if (tag === 'input' && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); return 'submitted'; }
        if (tag === 'textarea' || el.isContentEditable) { document.execCommand('insertLineBreak'); return 'newline'; }
      }
      if (key === ' ' && (tag === 'button' || role === 'button' || role === 'checkbox' || (tag === 'input' && /checkbox|radio/.test(el.type)))) { el.click(); return 'clicked'; }
      if (key === 'Backspace' && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) { document.execCommand('delete'); return 'deleted'; }
      if (key === 'Delete' && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) { document.execCommand('forwardDelete'); return 'deleted'; }
      if (init.ctrlKey && key.toLowerCase() === 'a' && (tag === 'input' || tag === 'textarea')) { el.select(); return 'selected'; }
      if (init.ctrlKey && key.toLowerCase() === 'a') { document.execCommand('selectAll'); return 'selected'; }
      if (key === 'PageDown' || key === 'PageUp' || key === 'Home' || key === 'End') {
        const h = innerHeight * 0.85;
        if (key === 'PageDown') scrollBy(0, h); else if (key === 'PageUp') scrollBy(0, -h); else if (key === 'Home') scrollTo(0, 0); else scrollTo(0, document.body.scrollHeight);
        return 'scrolled';
      }
      if (${JSON.stringify(spec.text || '')} && !init.ctrlKey && !init.altKey && !init.metaKey && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) {
        document.execCommand('insertText', false, ${JSON.stringify(spec.text || '')}); return 'typed';
      }
      return 'dispatched';
    })()`;
  for (let i = 0; i < repeat; i++) {
    if (hidden) {
      // A hidden page gets trusted keys late; do what the key would do, now.
      await evalInFrame(tabId, args.frameId, domKey).catch(() => {});
      via = 'dom';
      continue;
    }
    const probed = await armInputProbe(tabId, args.frameId, 'keydown');
    const base = {
      modifiers: spec.modifiers,
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.vk,
      nativeVirtualKeyCode: spec.vk,
    };
    await cdp(tabId, 'Input.dispatchKeyEvent', Object.assign({ type: spec.text ? 'keyDown' : 'rawKeyDown' }, base, spec.text ? { text: spec.text, unmodifiedText: spec.text } : {}));
    await cdp(tabId, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
    if (probed && !(await inputLanded(tabId, args.frameId, beforeUrl))) {
      await evalInFrame(tabId, args.frameId, domKey).catch(() => {});
      via = 'dom';
    }
  }
  const settled = await settleAfterAction(tabId, beforeUrl, spec.key === 'Enter' || spec.key === 'F5', args.frameId);
  return Object.assign({ pressed: name, repeat, via, changed: settled.changed, urlChanged: settled.urlChanged, mutations: settled.mutations, waitedMs: settled.waitedMs }, await tabSummary(tabId));
}

/* ----------------------------------------------------- history, console --- */

async function history(args) {
  const tabId = await resolveTab(args.tab);
  const action = String(args.action || 'back');
  const beforeUrl = await currentUrl(tabId);
  if (action === 'reload') {
    const loaded = waitForLoad(tabId, 20000);
    await chrome.tabs.reload(tabId, { bypassCache: Boolean(args.hard) });
    await loaded;
  } else if (action === 'back' || action === 'forward') {
    await (action === 'back' ? chrome.tabs.goBack(tabId) : chrome.tabs.goForward(tabId)).catch(() => {
      throw Object.assign(new Error(`There is nothing to go ${action} to.`), { code: 'NO_HISTORY' });
    });
    await settleAfterAction(tabId, beforeUrl);
  } else {
    throw Object.assign(new Error('`action` is back, forward or reload.'), { code: 'BAD_ARGS' });
  }
  return tabSummary(tabId);
}

/** What the page logged and what it fetched, kept per tab while attached. */
const consoleLog = new Map();
const networkLog = new Map();
const LOG_KEEP = 200;

function pushLog(map, tabId, entry) {
  const list = map.get(tabId) || [];
  list.push(entry);
  if (list.length > LOG_KEEP) list.splice(0, list.length - LOG_KEEP);
  map.set(tabId, list);
}

function argText(arg) {
  if (!arg) return '';
  if (arg.value !== undefined) return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  return arg.description || arg.unserializableValue || arg.type || '';
}

async function readConsole(args) {
  const tabId = await resolveTab(args.tab);
  await attach(tabId);
  const onlyErrors = Boolean(args.onlyErrors);
  const pattern = typeof args.pattern === 'string' && args.pattern ? args.pattern.toLowerCase() : '';
  let rows = (consoleLog.get(tabId) || []).filter((r) => (!onlyErrors || r.level === 'error') && (!pattern || r.text.toLowerCase().includes(pattern)));
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
  rows = rows.slice(-limit);
  if (args.clear) consoleLog.delete(tabId);
  return Object.assign({ entries: rows, total: rows.length }, await tabSummary(tabId));
}

async function readNetwork(args) {
  const tabId = await resolveTab(args.tab);
  await attach(tabId);
  await ensureNetwork(tabId);
  const pattern = typeof args.pattern === 'string' && args.pattern ? args.pattern.toLowerCase() : '';
  let rows = (networkLog.get(tabId) || []).filter((r) => !pattern || r.url.toLowerCase().includes(pattern));
  if (args.onlyFailed) rows = rows.filter((r) => r.failed || (r.status && r.status >= 400));
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
  rows = rows.slice(-limit);
  if (args.clear) networkLog.delete(tabId);
  return Object.assign({ requests: rows, total: rows.length }, await tabSummary(tabId));
}

/* ------------------------------------------ the agent, visible in the page --- */

/**
 * While the agent acts in a tab, the page says so: a soft frame round the
 * viewport and one pill with a Stop button. It fades by itself a few seconds
 * after the last action. Stop reaches the app through a DevTools binding and
 * ends the turn there.
 */
const OVERLAY_SOURCE = `(() => {
  const ID = '__ntapi_overlay';
  let host = document.getElementById(ID);
  if (!host) {
    host = document.createElement('div');
    host.id = ID;
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>' +
      '.f{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(150,128,255,.95),inset 0 0 28px rgba(150,128,255,.45);border-radius:2px}' +
      '.p{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:7px 8px 7px 14px;border-radius:999px;background:rgba(28,28,32,.92);color:#f2f2f5;font:500 13px/1.2 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);pointer-events:auto}' +
      '.d{width:8px;height:8px;border-radius:50%;background:#a090ff;animation:k 1.2s ease-in-out infinite}' +
      '@keyframes k{50%{opacity:.35}}' +
      'button{all:unset;cursor:pointer;padding:5px 12px;border-radius:999px;background:#fff;color:#1d1d20;font-weight:600}' +
      'button:hover{background:#e9e6ff}' +
      '.c{position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;opacity:0;transition:transform .45s cubic-bezier(.2,.7,.2,1),opacity .2s;filter:drop-shadow(0 2px 4px rgba(0,0,0,.4));will-change:transform}' +
      '.c svg{display:block}' +
      '.t{position:absolute;left:20px;top:20px;padding:2px 8px;border-radius:999px;background:#6c58f0;color:#fff;font:600 11px/1.5 system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.25)}' +
      '.r{position:fixed;left:0;top:0;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;border:2.5px solid rgba(124,102,245,.95);background:rgba(124,102,245,.18);pointer-events:none;animation:rp .55s ease-out forwards}' +
      '@keyframes rp{from{transform:var(--at) scale(.25);opacity:1}to{transform:var(--at) scale(1.5);opacity:0}}' +
      '</style><div class="f"></div>' +
      '<div class="c"><svg width="24" height="24" viewBox="0 0 24 24"><path d="M3 2.5 L3 19 L7.6 14.8 L10.9 21.6 L14 20.2 L10.8 13.6 L17 13.4 Z" fill="#6c58f0" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="t">NTAPI</span></div>' +
      '<div class="p"><span class="d"></span><span>NTAPI is working in this tab</span><button type="button">Stop</button></div>';
    root.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      try { window.__ntapiStop && window.__ntapiStop('stop'); } catch {}
      host.remove();
    });
    // The agent's own pointer. It never touches the real mouse: it is drawn
    // here, moves to where the agent is about to act, and pulses on a click.
    const c = root.querySelector('.c');
    const start = window.__ntapiPtr || { x: innerWidth / 2, y: innerHeight - 90 };
    c.style.transition = 'none';
    c.style.transform = 'translate(' + start.x + 'px,' + start.y + 'px)';
    void c.offsetWidth;
    c.style.transition = '';
    const ripple = (x, y) => {
      const r = document.createElement('div');
      r.className = 'r';
      r.style.setProperty('--at', 'translate(' + x + 'px,' + y + 'px)');
      r.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      root.appendChild(r);
      setTimeout(() => r.remove(), 600);
    };
    const go = (x, y) => {
      // The arrow's tip sits 3px into its box; aim the tip, not the corner.
      c.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2.5) + 'px)';
      window.__ntapiPtr = { x, y };
    };
    host.__point = (x, y, kind, label, tx, ty) => {
      c.style.opacity = '1';
      c.querySelector('.t').textContent = label || 'NTAPI';
      go(x, y);
      if (kind === 'click' || kind === 'right') setTimeout(() => ripple(x, y), 430);
      if (kind === 'double') { setTimeout(() => ripple(x, y), 430); setTimeout(() => ripple(x, y), 600); }
      if (kind === 'drag' && Number.isFinite(tx)) { setTimeout(() => go(tx, ty), 480); setTimeout(() => ripple(tx, ty), 950); }
    };
    host.__root = root;
    (document.documentElement || document.body).appendChild(host);
  }
  host.style.display = '';
  clearTimeout(host.__timer);
  host.__timer = setTimeout(() => host.remove(), 6000);
  return true;
})()`;

function uiThai() {
  try {
    return /^th/i.test(chrome.i18n.getUILanguage());
  } catch {
    return false;
  }
}

async function showWorking(tabId) {
  try {
    const expression = uiThai()
      ? OVERLAY_SOURCE.replace('NTAPI is working in this tab', 'NTAPI กำลังทำงานในแท็บนี้').replace('>Stop<', '>หยุด<')
      : OVERLAY_SOURCE;
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression });
  } catch {}
}

const POINTER_LABELS = {
  en: { click: 'Click', double: 'Double-click', right: 'Right-click', hover: 'Hover', type: 'Type', drag: 'Drag' },
  th: { click: 'คลิก', double: 'ดับเบิลคลิก', right: 'คลิกขวา', hover: 'ชี้', type: 'พิมพ์', drag: 'ลาก' },
};

/**
 * Show where the agent is about to act, with a pointer of its own drawn in the
 * page — the person's real mouse is never moved. When the tab is on screen the
 * action waits for the pointer to arrive, so the move can be followed by eye;
 * in a background tab nobody is watching, so nothing waits.
 */
async function showPointer(tabId, frameId, x, y, kind, to) {
  // Frame coordinates are not page coordinates; a pointer in the wrong place
  // is worse than none.
  if (frameId || !Number.isFinite(x) || !Number.isFinite(y)) return;
  try {
    await showWorking(tabId);
    const label = (uiThai() ? POINTER_LABELS.th : POINTER_LABELS.en)[kind] || 'NTAPI';
    const tx = to && Number.isFinite(to.x) ? to.x : 'undefined';
    const ty = to && Number.isFinite(to.y) ? to.y : 'undefined';
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: `(() => { const h = document.getElementById('__ntapi_overlay'); if (h && h.__point) h.__point(${x}, ${y}, ${JSON.stringify(kind)}, ${JSON.stringify(label)}, ${tx}, ${ty}); })()`,
    });
    if (!(await pageHidden(tabId))) await sleep(kind === 'drag' ? 950 : 460);
  } catch {}
}

/** Where a field is, for the pointer: centre of the element, scrolled into view. */
async function fieldPoint(tabId, selector, frameId) {
  if (frameId || typeof selector !== 'string' || !selector) return null;
  try {
    const spot = await locate(tabId, { selector });
    return spot && spot.found ? spot : null;
  } catch {
    return null;
  }
}

async function hideWorking(tabId) {
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: "(() => { const h = document.getElementById('__ntapi_overlay'); if (h) h.style.display = 'none'; })()",
    });
  } catch {}
}

async function scrollPage(args) {
  const tabId = await resolveTab(args.tab);
  if (typeof args.selector === 'string' && args.selector) {
    await evalInFrame(
      tabId,
      args.frameId,
      `(() => {
        const q = ${JSON.stringify(args.selector)};
        const deep = (root) => {
          if (!root) return null;
          let direct = null;
          try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
          if (direct) return direct;
          let kids = [];
          try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
          for (const n of kids) { if (n.shadowRoot) { const f = deep(n.shadowRoot); if (f) return f; } }
          return null;
        };
        const el = deep(document);
        if (el) el.scrollIntoView({ block: 'center', inline: 'center' });
      })()`
    );
    return tabSummary(tabId);
  }
  const dy = Number.isFinite(args.dy) ? args.dy : 600;
  await evalInFrame(tabId, args.frameId, `window.scrollBy({ top: ${dy}, behavior: 'instant' })`);
  return tabSummary(tabId);
}

async function waitFor(args) {
  const timeoutMs = Number.isInteger(args.timeoutMs) ? Math.max(200, args.timeoutMs) : 10000;
  const tabId = await resolveTab(args.tab);
  if (args.networkIdle) {
    await ensureNetwork(tabId);
    const startedAt = Date.now();
    let lastPing = startedAt;
    while (Date.now() - startedAt < timeoutMs && (inflight.get(tabId) || 0) > 0) {
      await sleep(100);
      // An MV3 worker is suspended when idle; a long wait keeps it awake.
      if (Date.now() - lastPing > 20000) {
        lastPing = Date.now();
        send({ type: 'ping' });
      }
    }
    return Object.assign(
      { waited: Date.now() - startedAt, idle: (inflight.get(tabId) || 0) === 0 },
      await tabSummary(tabId)
    );
  }
  const expression = `(() => {
    const sel = ${JSON.stringify(args.selector || null)};
    const text = ${JSON.stringify(args.text || null)};
    const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const deepQuery = (root, q) => {
      if (!root) return null;
      let direct = null;
      try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
      if (direct) return direct;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        if (n.shadowRoot) {
          const found = deepQuery(n.shadowRoot, q);
          if (found) return found;
        }
      }
      return null;
    };
    const deepAll = (root, out) => {
      if (!root) return out;
      let kids = [];
      try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
      for (const n of kids) {
        out.push(n);
        if (n.shadowRoot) deepAll(n.shadowRoot, out);
      }
      return out;
    };
    if (sel) return Boolean(document.querySelector(sel) || deepQuery(document, sel));
    if (text) {
      const wanted = norm(text);
      if (document.body && norm(document.body.innerText).includes(wanted)) return true;
      return deepAll(document, []).some((n) => {
        const label = n.innerText || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
        return norm(label).includes(wanted);
      });
    }
    return true;
  })()`;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await evalInFrame(tabId, args.frameId, expression);
    if (res.result && res.result.value) return Object.assign({ waited: Date.now() - started }, await tabSummary(tabId));
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Object.assign(new Error('The page never showed what was asked for.'), { code: 'NO_ELEMENT' });
}

async function evaluate(args) {
  if (typeof args.expression !== 'string' || !args.expression) {
    throw Object.assign(new Error('`expression` is required.'), { code: 'BAD_ARGS' });
  }
  const tabId = await resolveTab(args.tab);
  const res = await cdp(tabId, 'Runtime.evaluate', {
    expression: args.expression,
    awaitPromise: true,
    returnByValue: true,
  });
  const value = res.result ? res.result.value : undefined;
  return Object.assign({ value: typeof value === 'string' ? value.slice(0, 8000) : value }, await tabSummary(tabId));
}

/**
 * Close several of the agent's own tabs in one go.
 *
 * A tab the user handed over is theirs to close, so it is refused here rather
 * than guessed at: this is the one command that destroys something.
 */
async function closeTabs(ids) {
  if (agentGroupId === null) agentGroupId = await readSavedGroupId();
  const list = [...new Set(ids)];
  if (!list.length || list.length > 8 || list.some((id) => !Number.isInteger(id))) {
    throw Object.assign(new Error('`tabs` must be 1 to 8 tab ids.'), { code: 'BAD_ARGS' });
  }
  const closed = [];
  const refused = [];
  for (const id of list) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) continue; // already gone is not a failure
    if (!isAgentTab(tab)) {
      refused.push(id);
      continue;
    }
    const summary = await tabSummary(id);
    try {
      await chrome.debugger.detach({ tabId: id });
    } catch {}
    attached.delete(id);
    await chrome.tabs.remove(id).catch(() => {});
    closed.push(summary);
  }
  if (!closed.length) {
    throw Object.assign(
      new Error('Those tabs were not opened by the agent, so it will not close them. The user closes their own tabs.'),
      { code: 'NOT_OWNED' }
    );
  }
  return { closed, refused, tabId: closed[closed.length - 1].tabId };
}

async function closeTab(args) {
  if (Array.isArray(args.tabs) && args.tabs.length) return closeTabs(args.tabs);
  const tabId = await resolveTab(args.tab);
  const summary = await tabSummary(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
  attached.delete(tabId);
  await chrome.tabs.remove(tabId);
  return summary;
}
