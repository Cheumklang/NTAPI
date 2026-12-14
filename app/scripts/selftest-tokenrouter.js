/**
 * TokenRouter is a paid gateway whose free routes are marked in the id. What
 * has to hold:
 *
 *   1. `-free` / `:free` is the only free signal — the catalog publishes no
 *      prices, so a route without the marker must never be shown as free.
 *   2. The free routes lead the catalog: they are the reason to pick this
 *      provider, and a 161-id catalog would bury them.
 *   3. A network failure keeps a documented route (the provider stays), a bad
 *      key does not.
 *   4. Nothing but a picture-capable route gets the image part.
 *
 * Run: node scripts/selftest-tokenrouter.js
 */
'use strict';

const {
  TOKENROUTER_PROVIDER,
  TOKENROUTER_BASE_URL,
  TOKENROUTER_MODEL_CANDIDATES,
  isFreeId,
  tokenrouterProviderConfig,
  tokenrouterModelEntries,
  checkTokenRouterKey,
  resolveTokenRouterModels,
} = require('../src/tokenrouter');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

const KEY = 'sk-test';
const FREE_ID = TOKENROUTER_MODEL_CANDIDATES[0].id;

function fake(status, body) {
  return async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
}

async function main() {
  check('provider id', TOKENROUTER_PROVIDER === 'tokenrouter');
  check('base url', TOKENROUTER_BASE_URL === 'https://api.tokenrouter.com/v1');
  check('every documented candidate is free', TOKENROUTER_MODEL_CANDIDATES.every((m) => m.plan === 'free'));

  check('a -free id is free', isFreeId('deepseek/deepseek-v4.1-flash-1017-free') === true);
  check('a :free id is free', isFreeId('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free') === true);
  check('a plain id is paid', isFreeId('deepseek/deepseek-v4.1-flash-1017') === false);
  check('"free" in the middle is not a marker', isFreeId('acme/free-trial-pro') === false);

  const listed = await resolveTokenRouterModels(KEY, {
    fetchImpl: fake(200, {
      data: [
        { id: 'deepseek/deepseek-v4.1-flash-1017', tags: 'Text' },
        { id: 'acme/vision-1', tags: 'Text, Vision' },
        { id: FREE_ID, tags: 'Text' },
      ],
    }),
  });
  const ids = listed.map((m) => m.id);
  check('the documented free route leads', ids[0] === FREE_ID, ids.join(','));
  check('a discovered -free id is free', listed.find((m) => m.id === 'acme/vision-1').plan === 'paid');
  check('a paid route says so', listed.find((m) => m.id === 'deepseek/deepseek-v4.1-flash-1017').planNote === 'wallet');
  check(
    'only a vision tag gets the image part',
    listed.find((m) => m.id === 'acme/vision-1').vision === true &&
      listed.find((m) => m.id === 'deepseek/deepseek-v4.1-flash-1017').vision === false
  );

  const big = Array.from({ length: 200 }, (_, i) => ({ id: `vendor/model-${i}` }));
  const capped = await resolveTokenRouterModels(KEY, { fetchImpl: fake(200, { data: big }) });
  check('every id the account lists is offered', capped.length === 200, String(capped.length));
  const mixed = await resolveTokenRouterModels(KEY, {
    fetchImpl: fake(200, {
      data: [
        { id: 'a/chat', tags: 'Text', supported_endpoint_types: ['openai'] },
        { id: 'a/responses', tags: 'Text', supported_endpoint_types: ['openai-response'] },
        { id: 'a/undescribed' },
        { id: 'a/picture', tags: 'Image', supported_endpoint_types: ['image-generation'] },
        { id: 'a/clip', tags: 'Video', supported_endpoint_types: ['openai'] },
        { id: 'a/decider', tags: 'Text', supported_endpoint_types: ['system-one'] },
      ],
    }),
  });
  const mixedIds = mixed.map((m) => m.id).sort().join();
  check('only what the gateway says is not chat stays out', mixedIds === 'a/chat,a/responses,a/undescribed', mixedIds);

  const unmatchedFree = await resolveTokenRouterModels(KEY, {
    fetchImpl: fake(200, { data: [{ id: 'vendor/some-new-free' }, { id: 'vendor/paid' }] }),
  });
  const freeFirst = unmatchedFree.map((m) => `${m.id}:${m.plan}`);
  check('a new -free id is free and comes first', freeFirst[0] === 'vendor/some-new-free:free', freeFirst.join(','));

  const bad = await checkTokenRouterKey(KEY, { fetchImpl: fake(401, { error: { message: 'Unauthorized.' } }) });
  check('a 401 is a rejected key', bad.ok === false && bad.offline !== true);
  check('the refused key is not echoed', !String(bad.error).includes(KEY));
  check('a rejected key yields no catalog', (await resolveTokenRouterModels(KEY, { fetchImpl: fake(401, {}) })).length === 0);

  const offline = await resolveTokenRouterModels(KEY, {
    fetchImpl: async () => {
      throw new Error('ENOTFOUND');
    },
  });
  check('offline keeps a documented route', offline.length === 1 && offline[0].id === FREE_ID);
  check('no key means no catalog', (await resolveTokenRouterModels('')).length === 0);

  const config = tokenrouterProviderConfig({ apiKey: KEY, models: listed });
  check('the config is named for the product', config.name === 'TokenRouter');
  check('the config speaks chat completions', config.api === 'openai-completions');
  check('every row is free of charge in the SDK', config.models.every((m) => m.cost.input === 0 && m.cost.output === 0));
  check('a text route carries text only', config.models.find((m) => m.id === 'deepseek/deepseek-v4.1-flash-1017').input.join(',') === 'text');
  const entries = tokenrouterModelEntries(listed);
  check('an entry names the provider', entries.every((e) => e.provider === 'tokenrouter'));
  check('an entry keeps the plan', entries[0].plan === 'free' && entries[1].plan === 'paid', JSON.stringify(entries.map((e) => e.plan)));

  console.log(failures === 0 ? '\nAll TokenRouter checks passed.' : `\n${failures} TokenRouter check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
