'use strict';
/*
 * The agent's reaction under a message the user sent: a small emoji chip, such as a
 * 👍 under a question that has been received.
 *
 * A reaction belongs to the turn it answers, which is the user message that started
 * that turn. The session file keeps each message's own time, so a reaction is stored
 * under the session file and that time, in one small file beside the other app data.
 * The same time is read back when the chat is drawn again, so it survives a restart
 * without touching the session file itself.
 */
const fs = require('node:fs');
const path = require('node:path');

/** The only reactions the agent may use. A short list keeps the chat easy to read. */
const REACTIONS = Object.freeze(['👍', '❤️', '😂', '🎉', '🤔', '👀', '✅', '🙏']);

function isReaction(value) {
  return typeof value === 'string' && REACTIONS.includes(value);
}

/** The whole store. A missing or broken file is an empty store, never an error. */
function readReactions(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The reaction a user message carries, or null. `ts` is the message's own time. */
function reactionFor(store, sessionKey, ts) {
  const bySession = store && store[sessionKey];
  if (!bySession || typeof bySession !== 'object') return null;
  const emoji = bySession[String(Number(ts))];
  return isReaction(emoji) ? emoji : null;
}

/**
 * Stores one reaction. A turn holds one reaction, so a later one replaces the earlier.
 * Returns true when it reached the file; a refused value or a failed write returns false.
 */
function writeReaction(file, sessionKey, ts, emoji) {
  if (!isReaction(emoji) || typeof sessionKey !== 'string' || !sessionKey) return false;
  if (!Number.isFinite(Number(ts))) return false;
  const store = readReactions(file);
  const bySession = store[sessionKey] && typeof store[sessionKey] === 'object' ? store[sessionKey] : {};
  bySession[String(Number(ts))] = emoji;
  store[sessionKey] = bySession;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

module.exports = { REACTIONS, isReaction, readReactions, reactionFor, writeReaction };
