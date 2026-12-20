/**
 * The token line under a message.
 *
 * A provider reports its own `usage` for every request; what a reader wants is
 * the figure under the thing they wrote and the figure under the answer they
 * got. This checks the fold that turns per-request usage into one turn, and that
 * both bubbles paint it.
 *
 * Run: node scripts/selftest-message-tokens.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { tokenFields, foldTurnTokens } = require('../src/usage-totals');

const root = path.join(__dirname, '..', 'src');
const app = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');

let failures = 0;
function check(name, ok) {
  if (ok) {
    console.log(`PASS ${name}`);
  } else {
    console.log(`FAIL ${name}`);
    failures += 1;
  }
}

/* ---------- one request's numbers ---------- */

const one = tokenFields({ input: 100, output: 20, cacheRead: 900, cacheWrite: 5, reasoning: 7 });
check('the prompt is the input', one.input === 100);
check('the reply is the output', one.output === 20);
check('cache read and write are folded together', one.cache === 905);
check('what was sent counts the cache', one.sent === 1005);
check('the total is sent plus replied', one.total === 1025);
check('fresh counts only the new prompt and the reply', one.fresh === 120);
check('a request with no usage reports nothing', tokenFields(undefined) === null);
check('zero usage is not the same as no usage', tokenFields({ input: 0, output: 0 }).total === 0);

/* ---------- one turn, several requests ---------- */

const transcript = [
  { kind: 'user', text: 'hi' },
  { kind: 'assistant', text: 'let me look', usage: tokenFields({ input: 10, output: 5, cacheRead: 100 }) },
  { kind: 'tool', name: 'read' },
  { kind: 'assistant', text: 'done', usage: tokenFields({ input: 20, output: 15, cacheRead: 200 }) },
  { kind: 'user', text: 'thanks' },
  { kind: 'assistant', text: 'welcome', usage: tokenFields({ input: 30, output: 2 }) },
];
foldTurnTokens(transcript);

check('the user message carries the turn it caused', Boolean(transcript[0].tokens));
check('both requests were counted', transcript[0].tokens.calls === 2);
check('the sent figure is the sum of both prompts', transcript[0].tokens.sent === 330);
check('the replied figure is the sum of both replies', transcript[0].tokens.replied === 20);
check('the total covers both', transcript[0].tokens.total === 350);
check('fresh excludes the repeated cache reads', transcript[0].tokens.fresh === 50);
check('one short turn with heavy cache is not a huge fresh figure', (() => {
  const rows = foldTurnTokens([
    { kind: 'user', text: 'hi' },
    { kind: 'assistant', usage: tokenFields({ input: 2220, output: 869, cacheRead: 413184 }) },
  ]);
  return rows[0].tokens.fresh === 3089 && rows[0].tokens.total === 416273;
})());
check('every assistant step of the turn shares the figure', transcript[1].turn === transcript[0].tokens);
check('including the last step', transcript[3].turn === transcript[0].tokens);
check('the next message gets its own figure', transcript[4].tokens.calls === 1 && transcript[4].tokens.sent === 30);

/* ---------- what a provider reported nothing for ---------- */

const bare = foldTurnTokens([{ kind: 'user', text: 'hi' }, { kind: 'assistant', text: 'hi' }]);
check('a message with no usage gets no line', !bare[0].tokens && !bare[1].turn);
const mixed = foldTurnTokens([
  { kind: 'user', text: 'a' },
  { kind: 'assistant', text: 'b' },
  { kind: 'assistant', text: 'c', usage: tokenFields({ input: 5, output: 1 }) },
]);
check('a turn with one reporting step still counts', mixed[0].tokens.sent === 5);
check('its fresh figure is the same as its total without cache', mixed[0].tokens.fresh === 6);
check('the silent step still shares the turn figure', mixed[1].turn === mixed[0].tokens);
check('the reporting step carries it', mixed[2].turn === mixed[0].tokens);
check('no list is not a crash', Array.isArray(foldTurnTokens(null)));

/* ---------- a compaction can split a turn ---------- */

// The user message and first steps are archived above the compaction marker;
// the continuation arrives at the top of the live segment with no user item.
const afterCompaction = foldTurnTokens([
  { kind: 'compaction', summary: 'summary' },
  { kind: 'assistant', usage: tokenFields({ input: 20, output: 5, cacheRead: 1000 }) },
  { kind: 'assistant', usage: tokenFields({ input: 30, output: 7, cacheRead: 2000 }) },
]);
check('steps after a compaction marker still get a turn', Boolean(afterCompaction[1].turn));
check('both continuation steps share it', afterCompaction[1].turn === afterCompaction[2].turn);
check('its fresh figure is the new prompt plus reply', afterCompaction[1].turn.fresh === 62);
check('its total keeps the cache reads', afterCompaction[1].turn.total === 3062);
check('a transcript with no user at all is still folded', foldTurnTokens([
  { kind: 'assistant', usage: tokenFields({ input: 2, output: 3 }) },
])[0].turn.fresh === 5);

/* ---------- it is wired to the reply bubble only ---------- */

check('the transcript folds the turn before drawing it', /return foldTurnTokens\(out\)/.test(main));
check('the stored usage is read from the provider block', /usage: tokenFields\(m\.usage\)/.test(main));
check('the reply bubble is painted', /paintTokens\(wrap, m\.turn\)/.test(app));
check('the bubble headline uses the fresh figure', /tokens\.fresh !== undefined \? tokens\.fresh/.test(app));
check('the question keeps no line of its own', !/paintTokens\([^)]*'user'/.test(app));
check('no "sent" label is left in the dictionary', !/tokensSent/.test(app));
check('the row is updated in place, not stacked', /wrap\.querySelector\(':scope > \.msg-tokens'\)/.test(app));
check('a model that reported nothing paints nothing', /if \(!wrap \|\| !tokens\) return;/.test(app));
// The settle leaves the DOM alone, so the line has to be written onto it there
// or it only appears after the chat is switched away and back (2026-12-01).
check('the settled turn is painted without a repaint', /function paintSettledTokens\(view\)/.test(app));
check('the settle path calls it', /paintSettledTokens\(view\);\n\s*\}\n\s*if \(state\.cwd\) lastWorkspace/.test(app));
check('only the turn that just settled is read', /paintTokens\(bots\[bots\.length - 1\], turn\)/.test(app));
check('the row has its own style', /\.msg-tokens \{/.test(css));

/* ---------- when it was said ---------- */

// The clock beside the name. Both bubbles carry it: the question shows when it
// went out, the answer when it came in (2026-12-03).
const clockBody = (() => {
  const start = app.indexOf('function clockLabel(');
  if (start === -1) return '';
  let depth = 0;
  const open = app.indexOf('{', start);
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === '{') depth += 1;
    else if (app[i] === '}') {
      depth -= 1;
      if (depth === 0) return app.slice(open, i + 1);
    }
  }
  return '';
})();

// The language is a module-level `let` in the renderer, so it goes in as the
// argument the real function reads.
const clockFn = clockBody
  ? (ts, lang = 'en') =>
      // eslint-disable-next-line no-new-func
      new Function('lang', `return (function clockLabel(ts) ${clockBody})`)(lang)(ts)
  : null;

check('the clock exists', typeof clockFn === 'function');
if (typeof clockFn === 'function') {
  const today = clockFn(Date.now(), 'en');
  check('today shows a time and no date', /\d/.test(today) && today.includes(':') && !/[A-Za-z]{3}/.test(today), today);
  const older = clockFn(new Date(2025, 4, 9, 8, 5).getTime(), 'en');
  check('an older message carries its date', /May|9/.test(older) && older.includes(':'), older);
  const thai = clockFn(new Date(2025, 4, 9, 8, 5).getTime(), 'th');
  check('the date follows the window language', /[ก-๙]/.test(thai), thai);
}

check('the stamp is an element of its own', /time\.className = 'msg-time'/.test(app));
check('a replayed question keeps its stored time', /renderUserMessage\(m\.text, .*ts: m\.ts/.test(app));
// The call grew a third argument (the model stamp), so the check only pins the
// stored timestamp, not the whole signature.
check('a replayed answer keeps its stored time', /addMessage\('assistant', m\.ts[,)]/.test(app));
check('the stamp sits beside the name, not inside the text', /role\.appendChild\(time\)/.test(app));
check('the stamp has its own style', /\.msg-time \{/.test(css));

console.log(failures === 0 ? '\nAll message-token checks passed.' : `\n${failures} message-token check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
