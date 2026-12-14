'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const u = require('../src/model-usable');
const { friendlyProviderError } = require('../src/provider-errors');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const catalog = [
  { id: 'ok', contextWindow: 128000, functionCalling: true },
  { id: 'small', contextWindow: 24000, functionCalling: true },
  { id: 'notools', contextWindow: 128000, functionCalling: false },
  { id: 'notools2', capabilities: { tools: false } },
  { id: 'unknown' },
  { id: '@cf/openai/gpt-oss-120b', contextWindow: 128000 },
];
const entries = catalog.map((m) => ({ provider: 'cloudflare', id: m.id }));
const ids = (list) => list.map((e) => e.id);
const out = u.usableEntries(entries, { cloudflare: catalog });
check('models that cannot work are hidden', ids(out).join() === '@cf/openai/gpt-oss-120b,ok,unknown');
check('the tested one is first and marked', out[0].recommended === true && !out[1].recommended);
check('a remembered failure is hidden', !ids(u.usableEntries(entries, {}, new Map([['cloudflare||ok', 1]]))).includes('ok'));
check('the local model is never judged', u.usableEntries([{ provider: 'me', id: 'x' }], { me: [{ id: 'x', contextWindow: 4000 }] }, new Map(), ['me']).length === 1);

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-usable-')), 'u.json');
u.saveBroken(file, new Map([['a||b', Date.now()], ['a||old', 0]]));
check('failures are remembered for a week only', [...u.loadBroken(file).keys()].join() === 'a||b');
fs.rmSync(path.dirname(file), { recursive: true, force: true });

const said = (raw) => friendlyProviderError(raw, { provider: 'cloudflare' }).key;
check('a spent quota says so and keeps the model', said('429: you have used up your daily free allocation of 10,000 neurons') === 'model.quota' && !u.BROKEN_RE.test('daily free allocation of 10,000 neurons'));
for (const [raw, key] of [
  ["403: AiError: Model Agreement: Prior to using this model, you must submit the prompt 'agree'.", 'model.agreement'],
  ['403: AiError: This account is not allowed to access @cf/x.', 'model.denied'],
  ['400: "auto" tool choice requires --enable-auto-tool-choice', 'model.unsupported'],
  ['400: AiError: AI model does not have config', 'model.unsupported'],
]) {
  check(`${key} is explained and remembered`, said(raw) === key && u.BROKEN_RE.test(raw));
}

if (failed) process.exit(1);
console.log('\nAll usable model checks passed');
