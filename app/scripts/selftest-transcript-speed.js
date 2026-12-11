'use strict';

/**
 * The rules that keep a repaint cheap, checked without a window.
 *
 * The behaviour is measured in scripts/check-transcript-speed.js. What a string
 * check adds is permanence: the drawing loop is the kind of code that grows a
 * "just draw everything" line back later, and the symptom (a chat that takes
 * seconds to appear) is invisible in a small test conversation.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const app = read('src/renderer/app.js');
const mainJs = read('src/main.js');

let pass = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
  } catch (err) {
    console.error(`FAIL ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

const render = app.slice(app.indexOf('function renderActiveTab()'), app.indexOf('/** How much of a conversation has to be on screen'));
assert.ok(render.length > 1000, 'renderActiveTab() not found');

check('the end of the chat is drawn before anything above it', () => {
  const tail = render.indexOf('drawRange(tailFrom, total);');
  const keep = render.indexOf('olderHistory = loader;');
  assert.ok(tail > 0, 'no tail-first draw');
  assert.ok(keep > tail, 'the older history must be set up only after the tail');
});

check('nothing above the tail is drawn up front, so opening a chat stays cheap', () => {
  assert.doesNotMatch(render, /setTimeout\(paintNext/);
  assert.match(app, /const RENDER_TAIL_MESSAGES = 24;/);
  assert.match(app, /async function fetchOlderChunk\(view, before\)/);
  assert.match(app, /api\.sessionHistoryRange\(view\.tabId, before\)/);
  assert.match(render, /RENDER_TAIL_MESSAGES \* 2/);
});

check('older history is drawn in chunks when the reader reaches the top', () => {
  assert.match(app, /async function maybeLoadOlder\(\)/);
  assert.match(app, /transcript\.scrollTop <= transcript\.clientHeight/);
  assert.match(app, /transcript\.addEventListener\('scroll', maybeLoadOlder, \{ passive: true \}\);/);
  assert.match(render, /fetchOlderChunk\(view, end\)/);
  assert.match(app, /function loadOlderChunk\(h\)[\s\S]*?h\.inflight/);
});

check('a newer repaint cancels the older chunks that are still pending', () => {
  assert.match(render, /const generation = \+\+renderGeneration;/);
  assert.match(render, /if \(generation !== renderGeneration \|\| loader\.loadedFrom <= 0\) return false;/);
  assert.match(app, /let renderGeneration = 0;/);
});

check('inserting above the view does not move the text being read', () => {
  assert.match(render, /if \(!wasAtBottom\) transcript\.scrollTop \+= Math\.max\(0, transcript\.scrollHeight - heightBefore\);/);
  assert.match(render, /else scrollToBottom\(\);/);
});

check('a chunk never starts mid-turn, which would split a bubble', () => {
  assert.match(app, /function alignChunk\(messages, index\)/);
  assert.match(app, /messages\[at\]\.kind !== 'user'\) at -= 1;/);
  assert.match(render, /alignChunk\(messages, total - RENDER_TAIL_MESSAGES\)/);
});

check('the window is usable before the history is finished', () => {
  const busy = render.indexOf('setBusy(Boolean(view.busy));');
  const keep = render.indexOf('olderHistory = loader;');
  assert.ok(busy > 0 && keep > busy, 'busy/scroll must run with the tail, not after the older history');
});

check('search and "My messages" can reach history that is not drawn yet', () => {
  assert.match(app, /function runFind\(\)[\s\S]*?loadAllOlder\(\);/);
  assert.match(app, /async function undrawnUserEntries\(\)/);
  assert.match(app, /await loadOlderUntil\(row\.index\);/);
  assert.match(app, /userWrap\.dataset\.msgIndex = String\(index\);/);
});

check('opening sends only the newest window; older chunks come from main on request', () => {
  assert.match(mainJs, /const windowFrom = historyWindowStart\(messages, HISTORY_WINDOW\);/);
  assert.match(mainJs, /messages: messages\.slice\(windowFrom\)/);
  assert.match(mainJs, /ipcMain\.handle\('session:history-range'/);
  assert.match(mainJs, /ipcMain\.handle\('session:user-index'/);
  assert.match(app, /messagesFrom/);
});

check('each reply is labelled by the model recorded on it, not the picker', () => {
  // Session replies carry the provider and model that wrote them.
  assert.match(mainJs, /model: m\.provider && m\.model \? \{ provider: m\.provider, id: m\.model \} : null,/);
  // Drawing a stored reply uses its own stamp.
  assert.match(app, /addMessage\('assistant', m\.ts, modelStamp\(m\.model, view\.models\)\)/);
  assert.match(app, /function addMessage\(kind, ts, model = null\)/);
  // Changing the picker must not rewrite replies that are already on screen.
  assert.doesNotMatch(app, /refreshMessageAuthors/);
});

check('replay refreshes each tool group after drawing its cards', () => {
  assert.match(app, /replayToolSummaries\.add\(container\)/);
  assert.match(render, /for \(const tools of summaries\) refreshToolsSummary\(tools\);/);
});

check('a gap is still reported, once the drawing is done', () => {
  assert.match(render, /if \(chunk\.from <= 0 && gaps\.length\) reportTranscriptGaps\(view, gaps, total, drawn\);/);
});

console.log(`${pass} checks passed`);
