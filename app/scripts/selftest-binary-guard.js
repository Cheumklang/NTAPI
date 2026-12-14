'use strict';

/*
 * A binary tool result must be replaced with a short note, plain text untouched.
 * Run: node scripts/selftest-binary-guard.js
 */

const assert = require('assert');
const { looksBinary, binaryNote, sanitizeToolResult } = require('../src/binary-guard');

// Real ELF bytes, the shape of output that once ate 58% of a session.
const elf = 'ELF\u0002\u0001\u0001\u0000' + '\u0000\u0000\u0000\u0000'.repeat(2000) + 'x'.repeat(500);
assert.strictEqual(looksBinary(elf), true);
assert.match(binaryNote(elf), /^\[binary output, \d+ characters/);

// Control-character soup without a null byte (hexdump-ish).
assert.strictEqual(looksBinary('\u0001\u0002\u0003\u0004'.repeat(400)), true);

// Ordinary command output survives untouched, including Thai text.
const ok = 'รวม 12 ไฟล์\n' + 'normal stdout line\n'.repeat(500);
assert.strictEqual(looksBinary(ok), false);
assert.strictEqual(sanitizeToolResult([{ type: 'text', text: ok }]), null);

// Short strings are never treated as binary (a tiny echo must stay readable).
assert.strictEqual(looksBinary('\u0000\u0001'), false);

// Mixed parts: only the binary one is swapped, the rest keep their order.
const next = sanitizeToolResult([
  { type: 'text', text: 'stderr from file(1)' },
  { type: 'text', text: elf },
  { type: 'text', text: 'done' },
]);
assert.strictEqual(next.length, 3);
assert.strictEqual(next[0].text, 'stderr from file(1)');
assert.match(next[1].text, /^\[binary output/);
assert.strictEqual(next[2].text, 'done');

// Non-text parts pass through.
assert.strictEqual(sanitizeToolResult([{ type: 'image', data: 'AAA' }]), null);

console.log('PASS: binary tool results are replaced, text is untouched');
