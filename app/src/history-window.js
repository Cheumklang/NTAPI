'use strict';

/**
 * Which part of a chat's history is sent to the renderer at once.
 *
 * Opening a long chat used to send every stored message in one IPC payload.
 * Main now sends only the newest window; the renderer asks for older chunks as
 * the reader scrolls up. Every cut lands on a user message, so a turn is never
 * split between two chunks (tool steps are grouped into the bubble above them).
 */

/** Messages sent with a chat when it opens. */
const HISTORY_WINDOW = 60;
/** Messages fetched each time the reader scrolls past the top of what is drawn. */
const HISTORY_CHUNK = 30;

function clampIndex(index, length) {
  if (!Number.isInteger(index)) return length;
  return Math.max(0, Math.min(index, length));
}

/**
 * Move `index` back to the nearest user message at or before it (index 0 stays
 * put). A cut there starts the chunk with the question that began the turn.
 */
function alignHistoryStart(messages, index) {
  const list = Array.isArray(messages) ? messages : [];
  let at = clampIndex(index, list.length);
  while (at > 0 && at < list.length && list[at] && list[at].kind !== 'user') at -= 1;
  return at;
}

/** Where the newest window starts. Everything from here to the end is sent. */
function historyWindowStart(messages, windowSize = HISTORY_WINDOW) {
  const total = Array.isArray(messages) ? messages.length : 0;
  if (total <= windowSize) return 0;
  return alignHistoryStart(messages, total - windowSize);
}

/**
 * Where the chunk that ends at `before` starts. `before` is exclusive, so the
 * chunk is `messages.slice(start, before)`.
 */
function historyChunkStart(messages, before, chunkSize = HISTORY_CHUNK) {
  const end = clampIndex(before, Array.isArray(messages) ? messages.length : 0);
  if (end <= chunkSize) return 0;
  return alignHistoryStart(messages, end - chunkSize);
}

module.exports = {
  HISTORY_WINDOW,
  HISTORY_CHUNK,
  alignHistoryStart,
  historyWindowStart,
  historyChunkStart,
};
