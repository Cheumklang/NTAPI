'use strict';

/*
 * After a compaction the request must still carry what the person typed.
 * Run: node scripts/selftest-compaction-memory.js
 */

const assert = require('assert');
const { recallUserMessages, MAX_TOTAL } = require('../src/compaction-memory');

const user = (id, text) => ({
  type: 'message',
  id,
  timestamp: '2026-11-30T10:00:00Z',
  message: { role: 'user', content: [{ type: 'text', text }] },
});
const compaction = (firstKeptEntryId) => ({ type: 'compaction', id: 'c', firstKeptEntryId });
const sent = [
  { role: 'compactionSummary', summary: 'SUMMARY' },
  { role: 'user', content: 'kept' },
];

// summarized words come back, kept ones are not repeated, input is untouched
const branch = [user('a', 'credit 147.26'), user('b', 'second'), user('k', 'kept'), compaction('k')];
const out = recallUserMessages(sent, branch);
assert.match(out[0].summary, /^SUMMARY\n\n## [\s\S]*\[2026-11-30\] credit 147\.26\n- .*second$/);
assert.strictEqual(out[1], sent[1]);
assert.strictEqual(sent[0].summary, 'SUMMARY');

// no compaction, nothing summarized, or no summary in the request: unchanged
assert.strictEqual(recallUserMessages(sent, [user('a', 'x')]), sent);
assert.strictEqual(recallUserMessages(sent, [user('k', 'x'), compaction('k')]), sent);
const plain = [{ role: 'user', content: 'x' }];
assert.strictEqual(recallUserMessages(plain, branch), plain);

// a long history stays bounded and keeps the first and the newest message
const many = Array.from({ length: 100 }, (_, i) => user(`u${i}`, `msg${i} ${'y'.repeat(1000)}`));
const big = recallUserMessages(sent, [...many, user('k', 'kept'), compaction('k')])[0].summary;
assert.ok(big.length < MAX_TOTAL + 600, `too long: ${big.length}`);
assert.match(big, /msg0 /);
assert.match(big, /msg99 /);
assert.match(big, /older messages not listed/);

console.log('PASS compaction memory');
