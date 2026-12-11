/**
 * Opening a chat sends only its newest window; older chunks come on scroll-up
 * (2026-12-08).
 *
 * Checks the cut rules in src/history-window.js and simulates the reader's
 * scroll-up against them:
 * - a short chat is sent whole;
 * - a long chat is sent from a user message, not more than one turn past the window;
 * - walking up from the window to the start yields every message once, in order,
 *   with every chunk starting on a user message (no turn split in two);
 * - each chunk request ends where the previous one began.
 *
 * Run: node scripts/selftest-history-window.js
 */
'use strict';

const path = require('node:path');
const {
  HISTORY_WINDOW,
  HISTORY_CHUNK,
  alignHistoryStart,
  historyWindowStart,
  historyChunkStart,
} = require(path.join(__dirname, '..', 'src', 'history-window.js'));

let failures = 0;
function check(name, condition, detail) {
  if (condition) return console.log(`ok   ${name}`);
  failures += 1;
  console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
}

// A turn as main stores it: the question, one or more tool steps, and the answer.
function chat(turns, stepsPerTurn = 3) {
  const out = [];
  for (let t = 0; t < turns; t += 1) {
    out.push({ kind: 'user', text: `q${t}`, ts: t });
    for (let s = 0; s < stepsPerTurn - 1; s += 1) out.push({ kind: 'assistant', text: '', tools: [{ id: `${t}-${s}` }], ts: t });
    out.push({ kind: 'assistant', text: `a${t}`, tools: [], ts: t });
  }
  return out;
}

// What the renderer does: keep the window, then ask for the chunk above it until
// the start is reached. Returns every chunk it was sent, in the order it was drawn.
function scrollUpFrom(messages, start) {
  const requests = [];
  const chunks = [];
  let loadedFrom = start;
  while (loadedFrom > 0) {
    requests.push(loadedFrom);
    const from = historyChunkStart(messages, loadedFrom, HISTORY_CHUNK);
    chunks.unshift(messages.slice(from, loadedFrom));
    loadedFrom = from;
    if (requests.length > 10000) break; // a stuck loop must fail, not hang
  }
  return { requests, chunks, all: chunks.flat() };
}

// Short chats: nothing is held back.
const short = chat(5);
check('a chat shorter than the window is sent whole', historyWindowStart(short) === 0, { start: historyWindowStart(short) });
check('an empty chat has no window', historyWindowStart([]) === 0);

// Long chats: the window is the newest messages, cut on a question.
const long = chat(200);
const from = historyWindowStart(long);
check('a long chat starts on a user message', long[from].kind === 'user', { at: from, kind: long[from].kind });
check('the window holds the newest messages', long.length - from >= HISTORY_WINDOW, { sent: long.length - from });
check(
  'the window is at most one turn longer than the window size',
  long.length - from < HISTORY_WINDOW + 3,
  { sent: long.length - from, total: long.length }
);
check('the window reaches the last message', from < long.length);

// Alignment never cuts in the middle of a turn, from either side.
for (let i = 1; i < long.length; i += 1) {
  const at = alignHistoryStart(long, i);
  if (long[at] && long[at].kind !== 'user' && at !== 0) {
    check('alignment stops only on a user message or the start', false, { at, index: i });
    break;
  }
}
check('alignment is idempotent on a user message', alignHistoryStart(long, from) === from);

// Scroll-up: every message is fetched exactly once, in order.
const up = scrollUpFrom(long, from);
const expected = long.slice(0, from);
check('scrolling to the start fetches every older message', up.all.length === from, { fetched: up.all.length, expected: from });
check(
  'the fetched history is the stored history, in order',
  up.all.every((m, i) => m === long[i]),
  { first: up.all.length }
);
check(
  'every older chunk starts on a question (or the start of the chat)',
  up.chunks.every((c) => c[0].kind === 'user'),
  { chunks: up.chunks.length }
);
check(
  'each request ends where the previous chunk began',
  up.requests.every((r, i) => i === 0 || r < up.requests[i - 1]),
  { requests: up.requests.slice(0, 5) }
);
check(
  'history is fetched in chunks, not one message at a time',
  up.requests.length <= Math.ceil(from / HISTORY_CHUNK) + 5,
  { requests: up.requests.length, from }
);
check('nothing is fetched when the window already reaches the start', scrollUpFrom(short, historyWindowStart(short)).all.length === 0);
check('an older chunk is never empty', up.chunks.every((c) => c.length > 0));
check('the older history is exactly what lies above the window', expected.length === up.all.length);

// A chat with no questions at all is never cut mid-run, so it stays whole.
const noQuestions = Array.from({ length: 150 }, (_, i) => ({ kind: 'assistant', text: `s${i}`, tools: [], ts: i }));
check('a chat without any question is not cut', historyWindowStart(noQuestions) === 0);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll history window checks passed');
process.exit(failures ? 1 : 0);
