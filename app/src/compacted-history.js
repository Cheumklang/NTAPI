'use strict';

/**
 * The conversation before a compaction, for the reader only.
 *
 * pi's compaction replaces everything before `firstKeptEntryId` with a summary
 * in `session.messages` — the list the next request is built from. The entries
 * themselves stay in the session file. The window used to draw the transcript
 * from `session.messages` alone, so `/compact` made the chat above the line
 * vanish from the screen too, and the person could no longer scroll back to
 * what was said (2026-11-28).
 *
 * This walks the session's branch (root → leaf) and returns, in pi's message
 * shape, what came before the newest compaction's first kept entry. The caller
 * draws it above `session.messages`; nothing here is ever sent to the model, so
 * the summary still decides what the model sees and costs. Older compactions in
 * that stretch come back as their `compactionSummary` messages, so each one still
 * shows where it happened. `/clear` (a new session) is the way to drop it all.
 */

/** pi's own projection of one entry, kept local so the SDK's ESM is not needed. */
function entryMessages(entry) {
  if (!entry || typeof entry !== 'object') return [];
  if (entry.type === 'message' && entry.message) {
    const m = entry.message;
    if (m.role === 'system') return [];
    if (m.content == null) return [{ ...m, content: m.role === 'user' || m.role === 'assistant' || m.role === 'toolResult' ? [] : '' }];
    return [m];
  }
  if (entry.type === 'custom_message') {
    return [{
      role: 'custom',
      customType: entry.customType,
      content: entry.content ?? [],
      display: entry.display,
      details: entry.details,
      timestamp: new Date(entry.timestamp).getTime(),
    }];
  }
  if (entry.type === 'compaction') {
    return [{
      role: 'compactionSummary',
      summary: entry.summary,
      tokensBefore: entry.tokensBefore,
      timestamp: new Date(entry.timestamp).getTime(),
    }];
  }
  return [];
}

/** Apply a `context_edit` the way pi does: null drops it, otherwise new content. */
function applyEdit(messages, edit) {
  if (!edit) return messages;
  const replacement = edit.replacement;
  if (replacement === null) return [];
  if (!replacement) return messages;
  return messages.map((m) => {
    if (!['user', 'assistant', 'toolResult', 'custom'].includes(m.role)) return m;
    const content = (m.role === 'assistant' || m.role === 'toolResult') && typeof replacement.content === 'string'
      ? [{ type: 'text', text: replacement.content }]
      : replacement.content;
    return { ...m, content };
  });
}

/**
 * Messages hidden from `session.messages` by the newest compaction on `branch`.
 * Returns [] when the branch has no compaction (nothing is hidden).
 */
function messagesBeforeCompaction(branch) {
  const path = Array.isArray(branch) ? branch : [];
  let latestIdx = -1;
  for (let i = 0; i < path.length; i += 1) {
    if (path[i] && path[i].type === 'compaction') latestIdx = i;
  }
  if (latestIdx < 0) return [];
  const firstKept = path[latestIdx].firstKeptEntryId;

  const edits = new Map();
  for (const entry of path) {
    if (entry && entry.type === 'context_edit') edits.set(entry.targetId, entry);
  }
  const out = [];
  for (let i = 0; i < latestIdx; i += 1) {
    const entry = path[i];
    if (!entry || entry.id === firstKept) break;
    out.push(...applyEdit(entryMessages(entry), edits.get(entry.id)));
  }
  return out;
}

module.exports = { messagesBeforeCompaction };
