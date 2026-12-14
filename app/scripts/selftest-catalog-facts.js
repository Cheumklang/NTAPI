/**
 * One rule for every provider's model list: live facts win, unknown stays
 * unknown, and a list that did not come from the provider says so.
 * Fake fetch only: no network.
 *
 * Run from app/:   node scripts/selftest-catalog-facts.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { liveFacts, fallback } = require('../src/catalog-facts');
const { planOf } = require('../src/model-filter');
require('../src/renderer/provider-ui.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const serve = (routes) => async (url) => {
  const hit = Object.entries(routes).find(([part]) => String(url).includes(part));
  return hit ? reply(hit[1]) : reply({}, 404);
};
const offline = async () => {
  throw new Error('offline');
};

(async () => {
  check('a row with only an id states nothing', Object.keys(liveFacts({ id: 'x', name: 'x' })).length === 0);
  check(
    'each provider\'s spelling of the name is read',
    ['display_name', 'displayName', 'name'].every((k) => liveFacts({ id: 'x', [k]: 'Real Name' }).name === 'Real Name')
  );
  check('a resource path is not a name', !liveFacts({ name: 'models/gemini-9' }).name);

  const mistral = require('../src/mistral');
  const known = mistral.MISTRAL_MODEL_CANDIDATES?.[0]?.id || 'mistral-small-latest';
  const rows = await mistral.resolveMistralModels('k', {
    fetchImpl: serve({ '/models': { data: [{ id: known, name: 'Renamed Upstream' }, { id: 'brand-new-model' }] } }),
  });
  check('the provider\'s new name replaces ours', rows.find((m) => m.id === known)?.name === 'Renamed Upstream', JSON.stringify(rows));
  check('a new Mistral model follows the free tier', mistral.mistralModelEntries(rows).find((m) => m.id === 'brand-new-model')?.plan === 'free');
  check('a live list is not marked stale', !rows.stale);

  const zai = require('../src/zai');
  const glm = await zai.resolveZaiModels('k', { fetchImpl: serve({ '/models': { data: [{ id: 'glm-9' }] } }) });
  check('z.ai new ids are unknown', glm.find((m) => m.id === 'glm-9')?.plan === 'unknown', JSON.stringify(glm));
  check('a row the account list omits is not added', glm.map((m) => m.id).join() === 'glm-9', glm.map((m) => m.id).join());

  for (const [file, fn] of [
    ['openai', 'resolveOpenaiModels'],
    ['deepseek', 'resolveDeepSeekModels'],
    ['mistral', 'resolveMistralModels'],
    ['zai', 'resolveZaiModels'],
    ['grok', 'resolveGrokModels'],
    ['anthropic', 'resolveAnthropicModels'],
    ['google-ai', 'resolveGoogleModels'],
    ['openrouter', 'resolveOpenRouterModels'],
    ['kilo', 'resolveKiloModels'],
    ['nvidia', 'resolveNvidiaModels'],
    ['tokenharbor', 'resolveTokenHarborModels'],
    ['tokenrouter', 'resolveTokenRouterModels'],
    ['pollinations', 'resolvePollinationsModels'],
    ['zro', 'resolveZroModels'],
  ]) {
    const list = await require(`../src/${file}`)[fn]('k', { fetchImpl: offline });
    check(`${file}: an unreachable provider is reported`, Boolean(list.stale), `${list.length} rows, not marked`);
  }
  const table = ['a'];
  fallback(table, 'x');
  check('marking a fallback leaves the hand table alone', !table.stale);

  const pollinations = require('../src/pollinations');
  const row = (id, extra) => ({
    id,
    title: 'Model',
    supported_endpoints: ['/v1/chat/completions'],
    output_modalities: ['text'],
    capabilities: ['tool_calling'],
    pricing: { currency: 'pollen', promptTextTokens: '0.00000015', completionTextTokens: '0.0000009375' },
    ...extra,
  });
  const asked = [];
  const poll = (keyStatus) => async (url) => {
    asked.push(String(url));
    if (String(url).endsWith('/account/key')) return reply({ valid: keyStatus === 200 }, keyStatus);
    return reply({
      data: [
        row('community/ann/free-one', { community: true, pricing: { currency: 'pollen', promptTextTokens: '0', completionTextTokens: '0' } }),
        row('openai/a', { input_modalities: ['text', 'image'] }),
        row('flux', { supported_endpoints: ['/v1/images/generations'], output_modalities: ['image'] }),
      ],
    });
  };
  const rowsP = await pollinations.resolvePollinationsModels('sk_k', { fetchImpl: poll(200) });
  check('Pollinations is read from the current API', asked.every((u) => u.startsWith('https://gen.pollinations.ai/')), asked.join());
  check('chat rows only, official first', rowsP.map((m) => m.id).join() === 'openai/a,community/ann/free-one', rowsP.map((m) => m.id).join());
  check('a priced model says its price, a zero one is free', rowsP[0].plan === 'paid' && rowsP[0].planNote === '$0.15/$0.94' && rowsP[1].plan === 'free', JSON.stringify(rowsP));
  check('a community row says so', rowsP[1].name === 'Model (community: ann)', rowsP[1].name);
  const bad = await pollinations.resolvePollinationsModels('sk_bad', { fetchImpl: poll(401) });
  check('a refused key lists nothing, though the list is public', bad.length === 0 && Boolean(bad.stale));

  const zro = require('../src/zro');
  const rowsZ = await zro.resolveZroModels('k', {
    fetchImpl: serve({ '/models': { data: [{ id: 'deepseek-v4.1-flash' }, { id: 'new-one' }] } }),
  });
  const ids = rowsZ.map((m) => m.id).join();
  check('Zro shows what the account list names and nothing else', ids === 'deepseek-v4.1-flash,new-one', ids);

  /* Unknown is not "no": only a stated false hides a model. */
  const { catalogCapabilities } = require('../src/model-vision');
  const usable = require('../src/model-usable');
  const chatRow = (id, capabilities) => ({ id, max_context_length: 262144, capabilities: { completion_chat: true, ...capabilities } });
  const live = await mistral.resolveMistralModels('k', {
    fetchImpl: serve({
      '/models': {
        data: [
          chatRow('mistral-medium-latest', { function_calling: true, reasoning: true }),
          chatRow('voxtral-small-latest', { function_calling: true }),
          chatRow('mistral-no-tools', { function_calling: false }),
          { id: 'mistral-embed', capabilities: { completion_chat: false } },
        ],
      },
    }),
  });
  const onMenu = usable.usableEntries(live.map((m) => ({ provider: 'mistral', id: m.id })), { mistral: live }).map((m) => m.id).sort().join();
  check('a reasoning model that calls tools is not hidden', onMenu === 'mistral-medium-latest,voxtral-small-latest', onMenu);
  check('a model nobody described is not called toolless', catalogCapabilities({ reasoning: true }).tools === undefined);

  const google = require('../src/google-ai');
  const gem = await google.resolveGoogleModels('k', {
    fetchImpl: serve({
      '/models': {
        models: ['gemma-4-31b-it', 'gemini-flash-latest', 'gemini-2.5-flash-preview-tts', 'lyria-3.5', 'gemini-3-pro-image'].map((n) => ({
          name: `models/${n}`,
          supportedGenerationMethods: ['generateContent'],
        })),
      },
    }),
  });
  const gemIds = gem.map((m) => m.id).sort().join();
  check('Gemma and aliases are offered, media generators are not', gemIds === 'gemini-flash-latest,gemma-4-31b-it', gemIds);

  /* What the refresh button reads is saved; a failed read keeps the last real list. */
  const { cachedCatalog, catalogCache } = require('../src/ntapi-bridge').catalogCacheForTests;
  catalogCache.clear();
  const read = (value, since) => cachedCatalog('t', 'k', async () => value, [], 600000, { since });
  const first = await read(fallback(['built-in'], 'offline'));
  check('a built-in stand-in is neither shown nor saved', first.length === 0 && first.stale === 'offline' && catalogCache.size === 0);
  await read(['real'], Date.now());
  const after = await read(fallback(['built-in'], 'HTTP 503'), Date.now() + 1);
  check('a failed refresh keeps the last real list', after.join() === 'real', after.join());
  check('and says why', /HTTP 503.*kept the last list/.test(after.stale || ''), after.stale);
  check('a refresh reads anew even inside ten minutes', (await read(['newer'], Date.now() + 2)).join() === 'newer');
  check('a chat opened next gets what the refresh read', (await read(['unused'])).join() === 'newer');
  const freepi = await cachedCatalog('f', 'k', async () => ({ model: 'x', models: [{ id: 'x' }] }), {}, 600000, { since: Date.now() });
  const lost = await cachedCatalog('f', 'k', async () => ({ model: undefined, models: undefined }), {}, 600000, { since: Date.now() + 1 });
  check('FreePi keeps its list when the read fails', lost.models === freepi.models && Boolean(lost.error));
  check(
    'every read after a key change goes through the cache',
    !/await (resolve|fetch)[A-Za-z0-9]+Models\(/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'ntapi-bridge.js'), 'utf8'))
  );

  const UI = globalThis.FPProvider;
  check('unknown has its own section', UI.planSections([{ plan: 'unknown' }, { plan: 'free' }]).map((s) => s.plan).join() === 'free,unknown');
  check('unknown never counts as free', planOf({ plan: 'unknown' }) === 'unknown');

  const bridge = fs.readFileSync(path.join(__dirname, '..', 'src', 'ntapi-bridge.js'), 'utf8');
  const listed = [...bridge.matchAll(/^\s*\['([a-z0-9-]+)', [^\n]*\(\) => (?:apply|refresh)/gm)].map((m) => m[1]);
  check('the refresh button covers Zro too', listed.includes('zro'), listed.join());
  check('the button reports a list that was not live', /refreshedCatalogs\[name\]\?\.stale/.test(bridge));

  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall catalog facts checks passed');
})();
