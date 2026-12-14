/**
 * Every provider has to accept a model the release does not name yet.
 *
 * The rule is the same everywhere (`src/provisional.js`): an id that `/models`
 * lists but the hand list does not gets a row at the provider's floor, no
 * price, and no image part unless the provider passes a vision test. Guessing
 * `vision: true` is what kills a turn — the endpoint answers 400 for an image
 * part it does not accept — so a guess is only made where the naming rule is
 * the provider's own (GLM `v`, `pixtral`, every Claude, every Gemini).
 *
 * What this test pins down:
 *   1. the helper: dedupe, sort, cap, published window wins over the floor;
 *   2. each wired provider keeps an id nobody listed;
 *   3. the ids that are not chat routes stay out.
 *
 * Run from app/:   node scripts/selftest-provisional.js
 */
'use strict';

const { provisionalRows, MAX_PROVISIONAL } = require('../src/provisional');
const { withModelCapabilities } = require('../src/model-vision');
const { resolveDeepSeekModels } = require('../src/deepseek');
const { resolveNvidiaModels } = require('../src/nvidia');
const { resolveAnthropicModels } = require('../src/anthropic');
const { resolveGoogleModels } = require('../src/google-ai');
const { resolveOpenaiModels } = require('../src/openai');
const { resolveZaiModels } = require('../src/zai');
const { resolveMistralModels } = require('../src/mistral');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

/** A `/models` stub answering with the given rows (or raw ids). */
function stub(rows, { status = 200, key = 'data' } = {}) {
  const data = rows.map((row) => (typeof row === 'string' ? { id: row } : row));
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () =>
      status >= 200 && status < 300 ? { [key]: data } : { error: { message: 'no' } },
  });
}

const ids = (list) => list.map((m) => m.id).join(',');

async function main() {
  /* ------------------------------- helper -------------------------------- */
  const rows = provisionalRows({
    live: ['b', 'a', 'a', 'known'],
    known: ['known'],
    rows: [{ id: 'b', context_window: 1000, max_output_tokens: 200 }],
    contextWindow: 64000,
    maxTokens: 4096,
  });
  check('known ids are skipped', !rows.some((m) => m.id === 'known'));
  check('ids are sorted and deduped', ids(rows) === 'a,b', ids(rows));
  check('a published window wins', rows[1].contextWindow === 1000 && rows[1].maxTokens === 200);
  check('the floor fills the rest', rows[0].contextWindow === 64000 && rows[0].maxTokens === 4096);
  check('a guess is text-only by default', rows.every((m) => m.vision === false));
  check('no invented price', rows.every((m) => m.cost === null));
  const many = provisionalRows({ live: Array.from({ length: 60 }, (_, i) => `m${i}`), contextWindow: 1, maxTokens: 1 });
  check('the list is capped', many.length === MAX_PROVISIONAL, String(many.length));
  const alt = provisionalRows({ live: ['x'], rows: [{ id: 'x', inputTokenLimit: 777, outputTokenLimit: 88 }] });
  check('a provider that names the window its own way is read', alt[0].contextWindow === 777 && alt[0].maxTokens === 88);

  /* ----------------------------- providers ------------------------------- */
  const ds = await resolveDeepSeekModels('k', { fetchImpl: stub([{ id: 'deepseek-chat' }, { id: 'deepseek-v5' }]) });
  check('deepseek keeps an unnamed id', ids(ds) === 'deepseek-chat,deepseek-v5', ids(ds));
  check('deepseek stays text-only', ds.every((m) => m.vision === false));

  const nv = await resolveNvidiaModels('k', {
    fetchImpl: stub(['nvidia/new-a', 'nvidia/new-b', ...Array.from({ length: 40 }, (_, i) => `nvidia/x${i}`)]),
  });
  check('nvidia keeps the newest handful', nv.length === 12, String(nv.length));

  const an = await resolveAnthropicModels('k', { fetchImpl: stub(['claude-3-5-sonnet-20241022', 'claude-6-opus-20270101']) });
  check('anthropic keeps an unnamed claude', an.some((m) => m.id === 'claude-6-opus-20270101'), ids(an));
  check('an unnamed claude still reads a picture', an.find((m) => m.id === 'claude-6-opus-20270101')?.vision === true);

  const go = await resolveGoogleModels('k', {
    fetchImpl: stub(
      [
        { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4-pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      ],
      { key: 'models' }
    ),
  });
  check('google keeps an unnamed gemini', go.some((m) => m.id === 'gemini-4-pro'), ids(go));
  check('google drops an embedding', !go.some((m) => /embedding/.test(m.id)));

  const oa = await resolveOpenaiModels('k', { fetchImpl: stub(['gpt-4o', 'gpt-6', 'text-embedding-3-small', 'gpt-image-1']) });
  check('openai keeps an unnamed gpt', oa.some((m) => m.id === 'gpt-6'), ids(oa));
  check('openai drops embedding and image routes', !oa.some((m) => /embedding|image/.test(m.id)), ids(oa));

  const za = await resolveZaiModels('k', { fetchImpl: stub(['glm-4.6', 'glm-7v', 'cogview-4']) });
  check('z.ai keeps an unnamed V id', za.some((m) => m.id === 'glm-7v' && m.vision === true), ids(za));
  check('z.ai drops a non-GLM id', !za.some((m) => m.id === 'cogview-4'));

  const mi = await resolveMistralModels('k', {
    fetchImpl: stub(['mistral-large-latest', 'mistral-x-latest', 'mistral-embed', 'voxtral-mini']),
  });
  check('mistral keeps an unnamed chat id', mi.some((m) => m.id === 'mistral-x-latest'), ids(mi));
  check('mistral drops embed and audio', !mi.some((m) => /embed|voxtral/.test(m.id)), ids(mi));

  /* --------------------------- the picker badge -------------------------- */
  const marked = withModelCapabilities(
    [
      { provider: 'zai', id: 'glm-4.6v' },
      { provider: 'zai', id: 'glm-4.6' },
      { provider: 'openai', id: 'gpt-4o' },
    ],
    {
      zai: [{ id: 'glm-4.6v', vision: true }, { id: 'glm-4.6', vision: false }],
      openai: [{ id: 'gpt-4o', vision: true }],
    }
  );
  check('a row is marked when its model reads pictures', marked[0].vision === true);
  check('a text row stays unmarked', !marked[1].vision);
  check('the mark follows the provider, not just the id', marked[2].vision === true);
  const crossed = withModelCapabilities([{ provider: 'b', id: 'x' }], { a: [{ id: 'x', vision: true }] });
  check('the same id on another provider is not marked', !crossed[0].vision);
  const unified = withModelCapabilities(
    [{ provider: 'cloudflare', id: 'x' }, { provider: 'grok', id: 'x' }, { provider: 'free-pi', id: 'x' }, { provider: 'nvidia', id: 'x' }],
    {
      cloudflare: [{ id: 'x', functionCalling: true }],
      grok: [{ id: 'x', reasoning: true }],
      'free-pi': [{ id: 'x', capabilities: { tools: true } }],
      nvidia: [{ id: 'x', vision: true }],
    }
  );
  check('the shared picker marks Cloudflare tool support', unified[0].capabilities?.tools === true);
  check('the shared picker marks Grok reasoning', unified[1].capabilities?.reasoning === true);
  check('the shared picker uses metadata from FreePi', unified[2].capabilities?.tools === true);
  check('the shared picker keeps NVIDIA image input and does not guess other flags',
    unified[3].vision === true && !unified[3].capabilities);
  check('an entry with no model stays as it was', !withModelCapabilities([{ provider: 'a', id: 'y' }], {}).at(0).vision);

  console.log(failures === 0 ? '\nAll provisional-model checks passed.' : `\n${failures} provisional check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
