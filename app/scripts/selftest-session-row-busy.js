/**
 * Diagnostic: does a sidebar chat row clear its running status when its turn ends?
 *
 * The bug: `refreshSessionBusy()` finds a row by `data-session-id`, but the row
 * was never given that attribute, so every busy/settled repaint missed it. The
 * status then stayed until the list was rebuilt.
 *
 * This loads the real `refreshSessionBusy`, `rowSlotHtml`, `escapeHtml` and
 * `activeView` out of renderer/app.js and runs them against a fake sidebar row.
 * Static checks confirm that `renderSessions()` still sets the attribute.
 *
 * Run from app/:   node scripts/selftest-session-row-busy.js
 * Exit 0 when every check passes, 1 otherwise.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appJs = path.join(__dirname, '..', 'src', 'renderer', 'app.js');
const src = fs.readFileSync(appJs, 'utf8');

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}\n  ${err.message}`);
  }
}

/** Cut one top-level declaration out of app.js, from its first line to the closing brace or semicolon. */
function extract(startNeedle) {
  const start = src.indexOf(startNeedle);
  if (start < 0) throw new Error(`cannot find ${startNeedle}`);
  if (startNeedle.endsWith('{')) {
    // A function declaration ends at the first line that is just "}".
    const end = src.indexOf('\n}\n', start);
    if (end < 0) throw new Error(`no closing brace for ${startNeedle}`);
    return src.slice(start, end + 3);
  }
  // A const arrow ends at the first line that ends in ";". Its own string
  // literals may hold ";" mid-line (e.g. "&amp;"), so only a line end counts.
  const end = src.indexOf(';\n', start);
  if (end < 0) throw new Error(`no end of statement for ${startNeedle}`);
  return src.slice(start, end + 2);
}

/* ------------------------- static: row carries its id -------------------- */

check('renderSessions gives every chat row its session id', () => {
  const block = src.slice(src.indexOf('for (const s of sessions) {'), src.indexOf('/* ------------------------- search saved chats'));
  if (!/btn\.dataset\.sessionId\s*=\s*s\.id\s*;/.test(block)) {
    throw new Error('btn.dataset.sessionId = s.id is missing from the chat row');
  }
});

check('the busy lookup selector matches that attribute', () => {
  if (!src.includes('`.session-item[data-session-id="${CSS.escape(String(view.sessionId))}"]`')) {
    throw new Error('refreshSessionBusy selector changed; keep it in step with dataset.sessionId');
  }
});

/* ------------------------- behaviour: running status clears --------------------- */

// Minimal DOM: one row with classList, dataset, and a `.s-pin-slot` child.
function makeRow(sessionId) {
  const classes = new Set();
  const slot = { innerHTML: '' };
  const row = {
    dataset: { sessionId },
    classList: {
      toggle(name, on) {
        if (on === undefined ? !classes.has(name) : on) classes.add(name);
        else classes.delete(name);
        return on;
      },
      contains: (name) => classes.has(name),
    },
    querySelector(sel) {
      if (sel === '.s-pin-slot') return slot;
      return null; // no badge: the row is not the one on screen
    },
    _slot: slot,
    _classes: classes,
  };
  return row;
}

function loadRuntime(rows) {
  const list = {
    querySelector(sel) {
      const m = sel.match(/^\.session-item\[data-session-id="(.+)"\]$/);
      if (!m) return null;
      return rows.find((r) => r.dataset.sessionId === m[1]) || null;
    },
  };
  const sandbox = {
    console,
    views: new Map(),
    activeTabId: 'tab-on-screen',
    el: (id) => (id === 'sessionList' ? list : null),
    t: (key) => key,
    CSS: { escape: (v) => String(v) },
    document: {},
  };
  vm.createContext(sandbox);
  const code = [
    extract('const escapeHtml = '),
    extract('const activeView = '),
    extract('function refreshSessionBusy() {'),
    extract('function rowSlotHtml(view, pinned) {'),
  ].join('\n');
  vm.runInContext(code + '\nthis.__api = { refreshSessionBusy, rowSlotHtml };', sandbox);
  return sandbox;
}

check('a background chat row marks busy and keeps its pin while the turn runs', () => {
  const row = makeRow('S1');
  const ctx = loadRuntime([row]);
  row._classes.add('pinned');
  ctx.views.set('tab-bg', { tabId: 'tab-bg', sessionId: 'S1', busy: true });
  ctx.__api.refreshSessionBusy();
  if (!row._classes.has('busy')) throw new Error('row lost its busy class');
  if (row._slot.innerHTML !== '📌') throw new Error('the running status replaced the pin');
});

check('the running status clears when the turn settles and a green dot appears', () => {
  const row = makeRow('S1');
  const ctx = loadRuntime([row]);
  const view = { tabId: 'tab-bg', sessionId: 'S1', busy: true };
  ctx.views.set('tab-bg', view);
  ctx.__api.refreshSessionBusy();
  // What agent:settled does for a chat that is not on screen.
  view.busy = false;
  view.doneUnseen = 'done';
  ctx.__api.refreshSessionBusy();
  if (row._classes.has('busy')) throw new Error('row still has the busy class');
  if (!row._slot.innerHTML.includes('s-done-done')) throw new Error('done dot not drawn');
});

check('a settle for one chat does not touch another chat row', () => {
  const rowA = makeRow('S1');
  const rowB = makeRow('S2');
  const ctx = loadRuntime([rowA, rowB]);
  ctx.views.set('tab-a', { tabId: 'tab-a', sessionId: 'S1', busy: true });
  ctx.views.set('tab-b', { tabId: 'tab-b', sessionId: 'S2', busy: true });
  ctx.__api.refreshSessionBusy();
  ctx.views.get('tab-a').busy = false;
  ctx.__api.refreshSessionBusy();
  if (rowA._classes.has('busy')) throw new Error('S1 still busy');
  if (!rowB._classes.has('busy')) throw new Error('S2 wrongly cleared');
});

console.log(failed ? `\nFAILED: ${failed} check(s)` : '\nPASS: a finished chat clears its running status in the sidebar');
process.exit(failed ? 1 : 0);
