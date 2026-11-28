/**
 * After a compaction the old messages stay on screen but are not sent (2026-11-28).
 *
 * Builds a real pi session with two compactions, then checks:
 * - `messagesBeforeCompaction` returns exactly what pi's own context dropped,
 *   in order, with the older compaction's marker in place;
 * - pi's context (what the model is sent) is unchanged by any of this;
 * - main.js draws the archive above `session.messages` and the renderer has a
 *   divider for the `compaction` kind.
 *
 * Run: node scripts/selftest-compacted-history.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { messagesBeforeCompaction } = require('../src/compacted-history');

const root = path.join(__dirname, '..');
let failures = 0;
function check(name, condition, detail) {
  if (condition) return console.log(`ok   ${name}`);
  failures += 1;
  console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
}

const textOf = (m) =>
  m.role === 'compactionSummary' ? `[summary:${m.summary}]`
    : typeof m.content === 'string' ? m.content
      : (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');

(async () => {
  const sdk = await import(pathToFileURL(path.join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
  const { SessionManager } = sdk;

  let n = 0;
  let parent = null;
  const entries = [];
  const t0 = Date.parse('2026-11-28T00:00:00Z');
  const add = (extra) => {
    n += 1;
    const id = `e${n}`;
    entries.push({ id, parentId: parent, timestamp: new Date(t0 + n * 1000).toISOString(), ...extra });
    parent = id;
    return id;
  };
  const user = (text) => add({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }], timestamp: t0 + n * 1000 } });
  const bot = (text) => add({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop', timestamp: t0 + n * 1000 } });

  user('u1'); bot('a1');
  const dropped = user('u2'); bot('a2-failed');
  add({ type: 'context_edit', targetId: `e${n}`, replacement: null });
  const keep1 = user('u3'); bot('a3');
  add({ type: 'compaction', summary: 'S1', firstKeptEntryId: keep1, tokensBefore: 1000 });
  user('u4'); bot('a4');
  const keep2 = user('u5'); bot('a5');
  add({ type: 'compaction', summary: 'S2', firstKeptEntryId: keep2, tokensBefore: 2000 });
  user('u6'); bot('a6');
  void dropped;

  const sm = SessionManager.inMemory('/tmp', undefined, [
    { type: 'session', version: sdk.CURRENT_SESSION_VERSION, id: 'sess', timestamp: new Date(t0).toISOString(), cwd: '/tmp' },
    ...entries,
  ]);
  const branch = sm.getBranch();
  const context = sm.buildSessionContext().messages.map(textOf);
  const archived = messagesBeforeCompaction(branch).map(textOf);

  check('pi context still starts at the newest summary', context.join(',') === '[summary:S2],u5,a5,u6,a6', context.join(','));
  check('archive = everything pi dropped, in order, edits applied',
    archived.join(',') === 'u1,a1,u2,u3,a3,[summary:S1],u4,a4', archived.join(','));
  check('archive + context reads as the whole chat with no duplicates',
    [...archived, ...context].filter((x) => /^[ua]\d/.test(x)).join(',') === 'u1,a1,u2,u3,a3,u4,a4,u5,a5,u6,a6');
  check('no compaction → nothing archived', messagesBeforeCompaction(branch.slice(0, 6)).length === 0);
  check('bad input is harmless', messagesBeforeCompaction(null).length === 0);

  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  check('tabState draws the archive above session.messages',
    /messagesForUi\(archived\)[\s\S]{0,120}messagesForUi\(tab\.handle\.session\.messages\)/.test(main));
  check('the model is still sent session.messages only (usage counts it too)',
    /usageTotals\(tab\.handle\.session\.messages/.test(main));
  check('messagesForUi turns compactionSummary into a compaction line', /role === 'compactionSummary'[\s\S]{0,80}kind: 'compaction'/.test(main));
  check('renderer draws the compaction line', /m\.kind === 'compaction'\)[\s\S]{0,40}renderCompactionMark/.test(app));
  check('automatic compaction repaints the history', /case 'compaction_end':[\s\S]{0,500}agent:history/.test(main));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
