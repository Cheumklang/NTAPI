'use strict';

/*
 * Keep raw binary out of the model context.
 *
 * A command like `strings foo` or `hexdump`, or a stray `cat` of an executable,
 * returns kilobytes of control characters and mojibake. That text is useless to
 * the model and is charged as tokens on every later request in the session, so
 * it is replaced with a one-line note instead.
 */

// Null byte, or more than a tenth of the text being control/odd characters.
const ODD_RATIO = 0.1;

function looksBinary(text) {
  if (typeof text !== 'string' || text.length < 200) return false;
  if (text.includes('\u0000')) return true;
  let odd = 0;
  const step = Math.max(1, Math.floor(text.length / 4000)); // sample long output
  let seen = 0;
  for (let i = 0; i < text.length; i += step) {
    const c = text.charCodeAt(i);
    seen++;
    if ((c < 9 || (c > 13 && c < 32) || c === 0xfffd) || c > 0xfff0) odd++;
  }
  return seen > 0 && odd / seen > ODD_RATIO;
}

/**
 * Replacement note for a tool result whose text is binary, or null when the
 * result should be left alone.
 */
function binaryNote(text) {
  if (!looksBinary(text)) return null;
  return `[binary output, ${text.length} characters — not shown to save context. ` +
    `Use \`file\`, \`grep -a\`, or \`strings | head\` to inspect it.]`;
}

/** Replace any binary part of a tool result; returns null when nothing changed. */
function sanitizeToolResult(content) {
  if (!Array.isArray(content)) return null;
  let changed = false;
  const next = content.map((part) => {
    if (!part || part.type !== 'text' || typeof part.text !== 'string') return part;
    const note = binaryNote(part.text);
    if (!note) return part;
    changed = true;
    return { ...part, text: note };
  });
  return changed ? next : null;
}

module.exports = { looksBinary, binaryNote, sanitizeToolResult, ODD_RATIO };
