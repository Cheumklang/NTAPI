/**
 * The words you typed and never sent must still be there tomorrow.
 *
 * The user's ask (2026-12-06): "พิมพ์ไว้ในช่องแชทแต่ละ session แต่ยังไม่กดส่ง
 * เมื่อปิดโปรแกรมไป เปิดมาอีกครั้งข้อความยังอยู่" — per session, because a restart
 * makes fresh tab ids but the conversation file keeps its name.
 *
 * So the draft is keyed by the session file, written on a debounce, and dropped
 * the moment the message is actually sent.
 *
 * The real functions are loaded out of main.js and driven with a fake prefs file,
 * because the rules that can break are bookkeeping ones: only non-empty text
 * kept, one write per burst, and a sent message never coming back.
 *
 * Run from app/:   node scripts/selftest-composer-draft.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

/** Whole function text by name; the parameter list is walked first. */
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

const pieces = ['draftKey', 'loadDrafts', 'saveDraftsSoon', 'dropDraft'].map(body);
check('the draft store exists', pieces.every(Boolean), JSON.stringify(pieces.map((p) => p.length)));

/** A world with a prefs object, an immediate timer, and the real functions. */
function world(stored = {}, files = {}) {
  const writes = [];
  let prefs = { drafts: stored };
  // eslint-disable-next-line no-new-func
  const make = new Function(
    'readPrefs',
    'writePrefs',
    'path',
    'setTimeout',
    'MAX_DRAFT_CHARS',
    `
    const draftsByFile = new Map();
    let draftSaveTimer = null;
    const NEW_DRAFT_KEY = '\\u0000new-chat';
    ${pieces.join('\n')}
    return { draftsByFile, loadDrafts, saveDraftsSoon, dropDraft, draftKey };`
  )(
    () => prefs,
    (patch) => {
      writes.push(patch);
      prefs = { ...prefs, ...patch };
    },
    path,
    (fn) => {
      fn();
      return 0;
    },
    20000
  );
  const tab = (file) => ({ handle: { session: { sessionFile: files[file] || file } } });
  return { ...make, writes, tab, prefsNow: () => prefs };
}

/* ------------------------------- what loads ------------------------------ */

const loaded = world({ '/sessions/a.jsonl': 'half a sentence' });
loaded.loadDrafts();
check('a stored draft comes back', loaded.draftsByFile.get('/sessions/a.jsonl') === 'half a sentence');

const blank = world({ '/sessions/a.jsonl': '   ' });
blank.loadDrafts();
check('whitespace is not a draft', blank.draftsByFile.size === 0);

const junk = world({ '/sessions/a.jsonl': 42 });
junk.loadDrafts();
check('a number is not a draft', junk.draftsByFile.size === 0);

/* ------------------------------ keys and tabs ---------------------------- */

const keyed = world();
check('the key is the resolved session file', keyed.draftKey(keyed.tab('/sessions/b.jsonl')) === path.resolve('/sessions/b.jsonl'));
// A chat that has not sent anything yet still gets the one shared slot, so a
// paragraph typed into a brand-new window is not lost with it.
check('a tab with no file shares the new-chat slot', keyed.draftKey({ handle: { session: {} } }) === '\u0000new-chat');
check('and no tab at all is not a crash', keyed.draftKey(undefined) === null);

/* ------------------------------- writing ------------------------------- */

const writing = world();
const tabA = writing.tab('/sessions/a.jsonl');
writing.draftsByFile.set(writing.draftKey(tabA), 'hello');
writing.saveDraftsSoon();
check('a burst of typing becomes one write', writing.writes.length === 1);
check('the write carries the draft by file', writing.prefsNow().drafts[path.resolve('/sessions/a.jsonl')] === 'hello');

// Stored keys are resolved paths, so on Windows they carry a drive letter.
const fileA = path.resolve('/sessions/a.jsonl');
const emptied = world({ [fileA]: 'gone' });
emptied.loadDrafts();
emptied.dropDraft(emptied.tab('/sessions/a.jsonl'));
check('sending the message drops its draft', emptied.draftsByFile.size === 0);
check('and the empty state is written out', emptied.prefsNow().drafts && !(fileA in emptied.prefsNow().drafts));

const overlong = world();
overlong.draftsByFile.set(path.resolve('/sessions/a.jsonl'), 'x'.repeat(50_000));
overlong.saveDraftsSoon();
check('a huge draft is capped', overlong.prefsNow().drafts[path.resolve('/sessions/a.jsonl')].length === 20000);

/* ------------------------------- the wiring ---------------------------- */

check('the composer state carries the draft', /draft: typeof state\.draft === 'string' \? state\.draft :/.test(renderer));
check('a restored chat hands it to the composer', /input\.value = \(view && \(view\.composerText \|\| view\.draft\)\)/.test(renderer));
check('typing reports it to main', /input\.addEventListener\('input', \(\) => \{\n\s*lastComposerInputAt = performance\.now\(\);\n\s*saveDraftSoon\(\);/.test(renderer));
check('the report is debounced, not per keystroke', /const text = input\.value;\n\s*if \(text === draftSent/.test(renderer));
check('the preload exposes the call', /tabDraft: \(tabId, text\) => ipcRenderer\.invoke\('tab:draft'/.test(preload));
check('main answers it against the session file', /ipcMain\.handle\('tab:draft'/.test(main) && /const key = draftKey\(tabs\.get\(tabId\)\);/.test(main));
check('the tab state returns what was kept', /draft: draftsByFile\.get\(draftKey\(tab\)\) \|\| ''/.test(main));
check(
  'a sent prompt drops the draft',
  /const \{ tab \} = tabFor\(tabId\);\n(?:\s*\/\/[^\n]*\n)*\s*dropDraft\(tab\);/.test(main)
);
check('the store is loaded before any tab is built', /migrateLegacyPrefs\(\);\n\s*\/\/[^\n]*\n\s*loadDrafts\(\);/.test(main));

if (failed) {
  console.error(`\n${failed} draft check(s) failed.`);
  process.exit(1);
}
console.log('\nPASS: an unsent message survives closing the app, per conversation');
