/**
 * The number on the taskbar: how many sessions finished work you have not read.
 *
 * The user's wording (2026-12-05): "สั่งงาน 3 session ทำงานเสร็จไป 2 ก็ขึ้น 2
 * แล้วถ้าเปิดอ่านไปแล้ว 1 ก็เหลือ 1" — so the count is per session, not per turn,
 * and reading one takes exactly one away.
 *
 * The real functions are loaded out of main.js and driven with a fake window and
 * a fake badge, because the rule that can go wrong is the bookkeeping, not the
 * drawing: a session that finishes four times is still one unread session, and
 * a session already counted must not jump when it finishes again.
 *
 * Run from app/:   node scripts/selftest-unread-badge.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

/**
 * Whole function text by name, signature included.
 *
 * The parameter list is walked first: a default value such as `info = {}` holds
 * braces of its own, and taking the first `{` after the name stops inside the
 * signature.
 */
function body(name) {
  const start = main.indexOf(`function ${name}(`);
  if (start === -1) return '';
  let pdepth = 0;
  let afterParams = -1;
  for (let i = main.indexOf('(', start); i < main.length; i += 1) {
    if (main[i] === '(') pdepth += 1;
    else if (main[i] === ')') {
      pdepth -= 1;
      if (pdepth === 0) {
        afterParams = i;
        break;
      }
    }
  }
  if (afterParams === -1) return '';
  let depth = 0;
  for (let i = main.indexOf('{', afterParams); i < main.length; i += 1) {
    if (main[i] === '{') depth += 1;
    else if (main[i] === '}') {
      depth -= 1;
      if (depth === 0) return main.slice(start, i + 1);
    }
  }
  return '';
}

const parts = ['paintUnread', 'markUnread', 'markRead', 'settleTab'].map((name) => ({ name, body: body(name) }));
check('all four badge functions exist', parts.every((p) => p.body), JSON.stringify(parts.map((p) => [p.name, p.body.length])));

// eslint-disable-next-line no-new-func
const make = new Function(
  'app',
  'win',
  'sendTab',
  `
  let activeTabId = null;
  const unreadTabs = new Set();
  ${parts[0].body}
  ${parts[1].body}
  ${parts[2].body}
  ${parts[3].body}
  return {
    unread: unreadTabs,
    unreadCount: () => unreadTabs.size,
    markUnread,
    markRead,
    settleTab,
    setActive: (id) => { activeTabId = id; },
  };`
);

function world({ focused = false } = {}) {
  const titles = [];
  const badges = [];
  const sent = [];
  const app = { setBadgeCount: (n) => badges.push(n) };
  const win = {
    isDestroyed: () => false,
    isFocused: () => focused,
    setTitle: (t) => titles.push(t),
  };
  const api = make(app, win, (tabId, info) => sent.push([tabId, info]));
  return { api, titles, badges, sent, win };
}

/* ---------------------------- counting turns ---------------------------- */

const w = world();
w.api.setActive('A');
w.api.settleTab('B', { failed: false });
check('a finish in another session counts one', w.api.unreadCount() === 1, String(w.api.unreadCount()));
check('the badge is painted on the dock', w.badges.at(-1) === 1, JSON.stringify(w.badges));
check('the title carries the number too', w.titles.at(-1) === '(1) NTAPI', w.titles.at(-1));

w.api.settleTab('C', { failed: true });
check('a second session that finished counts two', w.api.unreadCount() === 2, String(w.api.unreadCount()));
check('a failed turn counts as well', w.badges.at(-1) === 2, JSON.stringify(w.badges));

w.api.settleTab('B', { failed: false });
w.api.settleTab('B', { failed: false });
check('the same session finishing again is still one', w.api.unreadCount() === 2, String(w.api.unreadCount()));
check('and nothing is repainted for it', w.badges.at(-1) === 2);

/* ------------------------------- reading ------------------------------ */

w.api.markRead('B');
check('opening one leaves one', w.api.unreadCount() === 1, String(w.api.unreadCount()));
check('the badge follows down', w.badges.at(-1) === 1);
w.api.markRead('B');
check('opening it again does not take another away', w.api.unreadCount() === 1, String(w.api.unreadCount()));

w.api.markRead('C');
check('reading the last one clears the badge', w.badges.at(-1) === 0, JSON.stringify(w.badges));
check('and the title has no number left', w.titles.at(-1) === 'NTAPI', w.titles.at(-1));

/* ----------------------- what must not be counted --------------------- */

const watched = world({ focused: true });
watched.api.setActive('A');
watched.api.settleTab('A', { failed: false });
check('the session on screen does not count', watched.api.unreadCount() === 0, String(watched.api.unreadCount()));
check('and the badge stays untouched', watched.badges.length === 0, JSON.stringify(watched.badges));

watched.api.settleTab('A', { healed: true });
check('a self-repair does not count', watched.api.unreadCount() === 0);
watched.api.settleTab('A', { silent: true });
check('a repaint after undo or compact does not count', watched.api.unreadCount() === 0);

const unfocused = world({ focused: false });
unfocused.api.setActive('A');
unfocused.api.settleTab('A', { failed: false });
check('the same session counts while the window is in the background', unfocused.api.unreadCount() === 1, String(unfocused.api.unreadCount()));

const closed = world();
closed.api.settleTab('B', { failed: false });
closed.api.markRead('B');
check('closing an unread session drops its digit', closed.api.unreadCount() === 0 && closed.badges.at(-1) === 0);

/* ----------------------------- the wiring ----------------------------- */

check('a finish still reaches the window', closed.sent.length === 1 && closed.sent[0][0] === 'B');
check(
  'the only place a finish is sent is settleTab',
  (main.match(/sendTab\([^)]*'agent:settled'/g) || []).length === 1,
  (main.match(/sendTab\([^)]*'agent:settled'[^\n]*/g) || []).join(' | ').slice(0, 200)
);
check('the undo/redo repaint is silent', /settleTab\(tabId, \{ aborted: false, silent: true,/.test(main));
check('opening a session clears its digit', /activeTabId = tabId;\n\s*markRead\(tabId\);/.test(main));
check('focusing the window clears the session on screen', /win\.on\('focus', \(\) => markRead\(activeTabId\)\)/.test(main));
check('the dock number goes through Electron', /app\.setBadgeCount\(count\)/.test(main));

/* ------------------------- opening really clears it -------------------------
 * Switching chat in the renderer goes through `tab:state` with the read flag; a
 * background re-read of state must not take a digit away from a session the
 * reader never looked at.
 */
const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');

check(
  'showing a chat asks for its state as read',
  /async function activateTabDirect[\s\S]{0,600}?api\.readTabState\(tabId\)/.test(renderer),
  (renderer.match(/activateTabDirect[\s\S]{0,400}/) || [''])[0].slice(0, 200)
);
check('the read flag reaches the main process', /opts\.read\)\s*markRead\(tabId\)/.test(main));
check(
  'a plain getTabState does not clear a digit',
  !/getTabState[^\n]*markRead/.test(preload) && /readTabState: [^\n]*read: true/.test(preload)
);

if (failed) {
  console.error(`\n${failed} unread-badge check(s) failed.`);
  process.exit(1);
}
console.log('\nPASS: the taskbar counts unread sessions and forgets them one at a time');
