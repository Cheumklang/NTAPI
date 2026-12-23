'use strict';
/*
 * Undo and redo must survive a restart. pi moves the chat's position in memory
 * only, so without a saved position the file's last message comes back on the
 * next start. This runs the real pi SessionManager through a reopen.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { persistLeaf, UNDO_ENTRY } = require('../src/session-leaf');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const text = (m) => (m && Array.isArray(m.content) ? m.content.map((c) => c.text || '').join('') : '');
const user = (t) => ({ role: 'user', content: [{ type: 'text', text: t }], timestamp: Date.now() });
const answer = (t) => ({
  role: 'assistant',
  content: [{ type: 'text', text: t }],
  api: 'x', provider: 'x', model: 'x',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: 'stop', timestamp: Date.now(),
});

(async () => {
  const sdk = await import(pathToFileURL(path.join(__dirname, '..', 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
  const { SessionManager } = sdk;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-undo-'));

  // Two turns, then undo the second question the way the bridge does.
  const build = (save) => {
    const dir = fs.mkdtempSync(path.join(root, 'chat-'));
    const sm = SessionManager.create(dir, path.join(root, 'sessions'));
    sm.appendMessage(user('first question'));
    sm.appendMessage(answer('first answer'));
    sm.appendMessage(user('second question'));
    const secondId = sm.getLeafId();
    sm.appendMessage(answer('second answer'));
    const parent = sm.getEntry(secondId).parentId;
    sm.branch(parent);
    if (save) persistLeaf(sm, { undone: secondId });
    return { file: sm.getSessionFile(), secondId };
  };
  const texts = (file) => SessionManager.open(file).buildSessionContext().messages.map(text);

  // Control: without the saved position, the restart brings the undone question back.
  const bare = build(false);
  check('without a saved position the undone question returns on restart (the bug)', texts(bare.file).includes('second question'));

  // Fixed: the saved position keeps it gone after a restart.
  const saved = build(true);
  const after = texts(saved.file);
  check('with the saved position the undone question stays gone after restart', !after.includes('second question') && !after.includes('second answer'));
  check('the answer before it is still there', after.join('|') === 'first question|first answer');

  // The saved entry is a plain entry, never a message the model reads.
  const reopened = SessionManager.open(saved.file);
  const last = reopened.getEntries().at(-1);
  check('the saved position is the last entry of the file', last && last.type === 'custom' && last.customType === UNDO_ENTRY);
  check('it is not counted as a message', reopened.buildSessionContext().messages.every((m) => m.role !== undefined && !(m.customType === UNDO_ENTRY)));

  // A new question after the undo continues from the kept position, not from the undone one.
  reopened.appendMessage(user('third question'));
  check('a new question after the undo follows the kept answer', texts(saved.file).join('|') === 'first question|first answer|third question');

  // Redo puts the question back and keeps it back after a restart.
  const redone = build(true);
  const redoFile = SessionManager.open(redone.file);
  redoFile.branch(redone.secondId);
  persistLeaf(redoFile, { redone: redone.secondId });
  check('redo brings the question back after a restart', texts(redone.file).includes('second question'));

  // The app wires it in: the bridge saves the position, and undo/redo forget the drawn failure.
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const bridge = src('ntapi-bridge.js');
  check('undo saves the position in the session file', /persistLeaf\(session\.sessionManager, \{ undone: last\.entryId \}\)/.test(bridge));
  check('redo saves the position in the session file', /persistLeaf\(session\.sessionManager, \{ redone: entryId \}\)/.test(bridge));
  const main = src('main.js');
  check('undo clears the failure the undone turn drew', /const res = await tab\.handle\.undo\(\)[\s\S]*?tab\.limitFailure = null;\s*afterHistoryChange\(tid\);/.test(main));
  check('redo clears the drawn failure too', /tab\.handle\.redo\(entryId\)[\s\S]*?tab\.limitFailure = null;\s*afterHistoryChange\(tid\);/.test(main));

  fs.rmSync(root, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
