'use strict';

/**
 * Where a chat stands after an undo or a redo.
 *
 * pi keeps the current position of a chat (its leaf) in memory only. Undo moves it
 * back to the message before, but the file still ends with the undone message, and
 * the next start opens on the last entry of the file: the undone message comes back.
 * A small entry written after the move makes the position the last entry of the
 * file. It is not a message, so the model never sees it.
 */
const UNDO_ENTRY = 'ntapi-undo';

function persistLeaf(sessionManager, detail) {
  sessionManager.appendCustomEntry(UNDO_ENTRY, detail);
}

module.exports = { UNDO_ENTRY, persistLeaf };
