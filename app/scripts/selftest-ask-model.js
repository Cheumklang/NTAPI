/**
 * The `ask_model` tool's rules and the one-question call behind it.
 *
 * Checks the per-question budget, the provider filter, the three request shapes
 * (OpenAI-style, Anthropic, Google), the key never echoed back, empty answers and
 * the timeout. Fake fetch only: no network.
 *
 * Run from app/:   node scripts/selftest-ask-model.js
 */
'use strict';

const { askableProviders, createAskBudget, ASK_MODEL_LIMIT, cleanAskModelList } = require('../src/ask-model');
const { askWithProvider } = require('../src/provider-chat');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

function fakeFetch(status, body, seen) {
  return async (url, init) => {
    seen.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
}

(async () => {
  // Keeps Node alive while the timeout check waits; without it an idle process
  // exits quietly with status 0 before the last check has run.
  const keepAlive = setInterval(() => {}, 1000);
  // Budget: three asks per question, then refused until a new question resets it.
  const budget = createAskBudget();
  check('budget limit is the planned 3', budget.limit === ASK_MODEL_LIMIT && ASK_MODEL_LIMIT === 3);
  const first = [budget.take(), budget.take(), budget.take()];
  check('first three asks allowed', first.every((t) => t.ok), JSON.stringify(first));
  check('fourth ask refused', budget.take().ok === false);
  check('nothing left after the limit', budget.left() === 0);
  budget.reset();
  check('reset starts a fresh question', budget.take().ok === true && budget.left() === 2);

  // Provider filter: keys are kept, picture-only and account-address providers dropped.
  const ids = askableProviders([
    { provider: 'openai' },
    { provider: 'pollinations' },
    { provider: 'cloudflare' },
    { provider: 'openai' },
    { provider: 'deepseek' },
    { provider: '' },
  ]);
  check('filter keeps text providers once', JSON.stringify(ids) === '["openai","deepseek"]', JSON.stringify(ids));

  // OpenAI-style request and answer.
  const seenOpenAI = [];
  const openai = await askWithProvider({
    provider: 'deepseek',
    baseUrl: 'https://api.example.test/v1/',
    apiKey: 'sk-test-123',
    model: 'some-model',
    prompt: 'Two plus two?',
    fetchImpl: fakeFetch(200, { choices: [{ message: { content: '  Four.  ' } }] }, seenOpenAI),
  });
  check('openai shape: answer trimmed', openai.ok && openai.text === 'Four.', JSON.stringify(openai));
  check('openai shape: url is chat/completions', seenOpenAI[0]?.url === 'https://api.example.test/v1/chat/completions');
  check('openai shape: bearer header', seenOpenAI[0]?.init?.headers?.authorization === 'Bearer sk-test-123');
  check('openai shape: prompt is the question', JSON.parse(seenOpenAI[0].init.body).messages[0].content === 'Two plus two?');
  check('openai shape: timeout signal attached', !!seenOpenAI[0]?.init?.signal);

  // Anthropic request and answer.
  const seenAnthropic = [];
  const anthropic = await askWithProvider({
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.test',
    apiKey: 'ak-test',
    model: 'claude-x',
    prompt: 'Hi',
    fetchImpl: fakeFetch(200, { content: [{ type: 'text', text: 'Hello' }] }, seenAnthropic),
  });
  check('anthropic shape: answer read from blocks', anthropic.ok && anthropic.text === 'Hello', JSON.stringify(anthropic));
  check('anthropic shape: url and key header', seenAnthropic[0]?.url === 'https://api.anthropic.test/v1/messages' && seenAnthropic[0]?.init?.headers?.['x-api-key'] === 'ak-test');

  // Google request and answer.
  const seenGoogle = [];
  const google = await askWithProvider({
    provider: 'google',
    baseUrl: 'https://g.test/v1beta',
    apiKey: 'gk-test',
    model: 'gemini-x',
    prompt: 'Hi',
    fetchImpl: fakeFetch(200, { candidates: [{ content: { parts: [{ text: 'Yo' }] } }] }, seenGoogle),
  });
  check('google shape: answer read from parts', google.ok && google.text === 'Yo', JSON.stringify(google));
  check('google shape: model in path, key in query', seenGoogle[0]?.url === 'https://g.test/v1beta/models/gemini-x:generateContent?key=gk-test');

  // Errors: the key is never shown back.
  const refused = await askWithProvider({
    provider: 'deepseek',
    baseUrl: 'https://api.example.test/v1',
    apiKey: 'sk-secret-9',
    model: 'm',
    prompt: 'x',
    fetchImpl: fakeFetch(401, { error: { message: 'bad key sk-secret-9' } }, []),
  });
  check('refusal returned as not ok', refused.ok === false && refused.status === 401);
  check('key is masked in the error', !String(refused.error).includes('sk-secret-9') && String(refused.error).includes('[key]'), refused.error);

  const empty = await askWithProvider({
    provider: 'deepseek',
    baseUrl: 'https://api.example.test/v1',
    apiKey: 'k',
    model: 'm',
    prompt: 'x',
    fetchImpl: fakeFetch(200, { choices: [] }, []),
  });
  check('empty answer is not ok', empty.ok === false && /no text/.test(empty.error), JSON.stringify(empty));

  const noKey = await askWithProvider({ provider: 'deepseek', baseUrl: 'https://x.test', apiKey: '', model: 'm', prompt: 'x' });
  check('missing key refused without a request', noKey.ok === false);

  // Timeout: a fetch that waits until the signal fires.
  const hangs = await askWithProvider({
    provider: 'deepseek',
    baseUrl: 'https://api.example.test/v1',
    apiKey: 'k',
    model: 'm',
    prompt: 'x',
    timeoutMs: 1000,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
  });
  check('hung call gives up with a timeout', hangs.ok === false && hangs.timedOut === true, JSON.stringify(hangs));

  // Settings: nothing saved means every provider; saved ids are kept only when plain.
  check('nothing saved means null (all with a key)', cleanAskModelList(undefined) === null);
  const saved = cleanAskModelList(['openai', 'OpenAI!', 'openai', ' deepseek ', 42]);
  check('saved list keeps plain ids once', JSON.stringify(saved) === '["openai","deepseek"]', JSON.stringify(saved));
  check('an empty saved list means none', JSON.stringify(cleanAskModelList([])) === '[]');

  const src = (f) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', f), 'utf8');
  const ui = src('renderer/app.js');
  check('an ask shows provider and model on its row', /providerLabel\(args\.provider\)\} · \$\{args\.model/.test(ui));
  check('an ask stays visible while tool cards are folded', /paintAskRows\(wrap, toggle, cards\);/.test(ui));
  check('a failed ask is marked failed, live and in history', /const fail = \(text\) => \{\s*throw new Error\(text\);/.test(src('ntapi-bridge.js')));

  require('../src/renderer/provider-ui.js');
  const UI = globalThis.FPProvider;
  const listed = [...ui.match(/const ASK_MODEL_PROVIDERS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['([a-z0-9]+)',/g)].map((m) => m[1]);
  const bare = listed.filter((id) => !require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'src', 'renderer', UI.providerLogoPath(id) || 'none')));
  check('every askable provider has a logo file', listed.length > 10 && bare.length === 0, bare.join(','));

  clearInterval(keepAlive);
  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall ask_model checks passed');
})();
