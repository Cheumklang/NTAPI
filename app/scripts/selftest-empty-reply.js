'use strict';

/**
 * A provider that answers 200 with no answer at all.
 *
 * FreePi's gateway returned "I could not produce a reply for this turn. Please
 * send your message again." with a `stop` finish reason and 2 output tokens. The
 * app read `stop` as "the turn finished", cleared the pending turn and went idle
 * — the user's job never started and nothing retried (2026-12-14).
 *
 * The detector is pure, so it is tested here; the wiring that acts on it is
 * pinned by reading main.js, the same way the other event-handling tests do.
 */

const fs = require('node:fs');
const path = require('node:path');

const { isDeadEndReply } = require('../src/provider-errors');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });

/* ------------------------------------------------------------- the detector */

check(
  'the canned sentence from the gateway is a dead end',
  isDeadEndReply(text('I could not produce a reply for this turn. Please send your message again.'))
);
check('an answer with no parts is a dead end', isDeadEndReply({ content: [] }));
check('an answer of whitespace only is a dead end', isDeadEndReply(text('   \n ')));
check('thinking with no answer is a dead end', isDeadEndReply({ content: [{ type: 'thinking', thinking: 'hmm' }] }));
check('a missing message is a dead end', isDeadEndReply(null));
check('the sentence is matched case-insensitively', isDeadEndReply(text('PLEASE SEND YOUR MESSAGE AGAIN')));
check('an empty-looking reply is caught', isDeadEndReply(text('failed to generate a response')));

check('a real answer is not a dead end', !isDeadEndReply(text('เสร็จแล้วครับ — ลบให้เรียบร้อย')));
check('an answer that merely mentions retrying is not a dead end', !isDeadEndReply(text('ลองส่งอีกครั้งได้เลยครับ')));
check(
  'a short answer quoting the sentence is not a dead end',
  !isDeadEndReply(text('ข้อความ "please send your message again" มาจากค่ายครับ'))
);
check(
  'a long answer that opens with the sentence is not a dead end',
  !isDeadEndReply(text(`Please send your message again is what the gateway says. ${'x'.repeat(300)}`))
);
check(
  'the canned sentence with an appended notice is still a dead end',
  isDeadEndReply(
    text(`I could not produce a reply for this turn. Please send your message again. \u2063\u2060${'Using free-pi from another tool? '.repeat(8)}`)
  )
);
check(
  'an answer with a tool call is not a dead end',
  !isDeadEndReply({ content: [{ type: 'toolCall', name: 'bash', arguments: {} }] })
);
check(
  'text plus a tool call is not a dead end',
  !isDeadEndReply({ content: [{ type: 'text', text: '' }, { type: 'toolCall', name: 'bash', arguments: {} }] })
);

/* --------------------------------------------------------------- the wiring */

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');

check('main.js uses the shared detector', /isDeadEndReply\(lastMessage\)/.test(main));
check('and imports it', /\{[^}]*\bisDeadEndReply\b[^}]*\} = require\('\.\/provider-errors'\)/.test(main));
check(
  'an empty reply is not counted as a completed turn',
  /const completed =[\s\S]{0,160}!emptyReply/.test(main)
);
check('an empty reply is retried like a truncated one', /\|\| emptyReply \|\|/.test(main));
check('the turn is reported as failed, not finished', /truncated \|\| emptyReply \|\|/.test(main));
check('giving up announces it in the window', /announceEmptyReply\(tabId\)/.test(main));
check('the notice is keyed so both languages own the wording', /key: 'noticeEmptyReply'/.test(main));
check(
  'both languages have the notice',
  (renderer.match(/noticeEmptyReply:/g) || []).length === 2
);

if (failed) {
  console.error(`\n${failed} failure(s)`);
  process.exit(1);
}
console.log('\nPASS: a provider that answers nothing is retried, not treated as done');
