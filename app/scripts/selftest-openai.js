/**
 * OpenAI (ChatGPT) is a paid first-party route, and the two vision rows added to
 * z.ai / Mistral are the only picture-reading routes those providers have. What
 * has to hold:
 *
 *   1. The provider config pi receives carries `input: ['text', 'image']` for
 *      every vision id and `['text']` for the rest — a wrong flag sends an image
 *      part to an endpoint that refuses it, and the turn dies mid-flight.
 *   2. A catalog row only survives when `/models` lists it, so a retired id
 *      cannot stay in the picker.
 *   3. A paid route never becomes the default while a free lane exists.
 *
 * Run: node scripts/selftest-openai.js
 */
'use strict';

const {
  OPENAI_PROVIDER,
  OPENAI_BASE_URL,
  OPENAI_MODEL_CANDIDATES,
  openaiProviderConfig,
  openaiModelEntries,
  checkOpenaiKey,
  resolveOpenaiModels,
} = require('../src/openai');
const { ZAI_MODEL_CANDIDATES } = require('../src/zai');
const { MISTRAL_MODEL_CANDIDATES } = require('../src/mistral');
const { planProviders } = require('../src/provider-plan');
require('../src/renderer/provider-ui');
const { providerLabel, providerChrome, providerLogoPath } = globalThis.FPProvider;

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

/** A fetch stub that answers `/models` with the given ids. */
function fakeFetch(ids, { status = 200 } = {}) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => (status >= 200 && status < 300 ? { data: ids.map((id) => ({ id })) } : { error: { message: 'nope' } }),
  });
}

async function main() {
  check('provider id', OPENAI_PROVIDER === 'openai');
  check('base url', OPENAI_BASE_URL === 'https://api.openai.com/v1');

  // 1) the config pi registers
  const config = openaiProviderConfig({ apiKey: 'sk-test', models: OPENAI_MODEL_CANDIDATES });
  const gpt4o = config.models.find((m) => m.id === 'gpt-4o');
  const mini = config.models.find((m) => m.id === 'gpt-4o-mini');
  check('config name is the user-facing label', config.name === 'ChatGPT');
  check('chat ids read a picture', gpt4o.input.join(',') === 'text,image', gpt4o.input);
  check('mini reads a picture too', mini.input.join(',') === 'text,image', mini.input);
  check(
    'every candidate that claims vision gets the image part',
    OPENAI_MODEL_CANDIDATES.every((c) => {
      const row = config.models.find((m) => m.id === c.id);
      return c.vision ? row.input.includes('image') : !row.input.includes('image');
    })
  );
  check('price reaches the entry, not the config', openaiModelEntries(OPENAI_MODEL_CANDIDATES)[0].planNote.startsWith('$'));

  // 2) the catalog follows /models
  const live = await resolveOpenaiModels('sk-test', { fetchImpl: fakeFetch(['gpt-4o', 'gpt-5-mini']) });
  check('only live ids survive', live.map((m) => m.id).join(',') === 'gpt-4o,gpt-5-mini', live.map((m) => m.id).join(','));
  const gone = await resolveOpenaiModels('sk-test', { fetchImpl: fakeFetch(['text-embedding-3-small']) });
  check('no chat id live still yields one usable row', gone.length === 1 && gone[0].id === OPENAI_MODEL_CANDIDATES[0].id);

  // 2b) a real account lists ~100 ids: the chat ones this build has never heard
  // of must reach the picker, and the noise must not.
  const busy = await resolveOpenaiModels('sk-test', {
    fetchImpl: fakeFetch([
      'gpt-4o',
      'gpt-5.3-codex',
      'gpt-6.2-sol',
      'gpt-5.4-mini',
      'gpt-5.4-mini-2026-03-17',
      'gpt-7-dated-only-2027-01-01',
      'gpt-6.2-astra-healthcare',
      'gpt-5-search-api',
      'gpt-live-1',
      'omni-moderation-latest',
      'o3',
    ]),
  });
  const busyIds = busy.map((m) => m.id);
  check('an id this build never heard of joins the picker', busyIds.includes('gpt-5.3-codex'), busyIds.join(','));
  check('a dated snapshot stays out when its alias is listed', !busyIds.includes('gpt-5.4-mini-2026-03-17'), busyIds.join(','));
  check('a model listed only under a date is still offered', busyIds.includes('gpt-7-dated-only-2027-01-01'), busyIds.join(','));
  check(
    'a specialised or non-chat route stays out',
    !busyIds.includes('gpt-6.2-astra-healthcare') && !busyIds.includes('gpt-5-search-api') && !busyIds.includes('gpt-live-1') && !busyIds.includes('omni-moderation-latest'),
    busyIds.join(',')
  );
  check(
    'the newest id sits above the older unknown ones',
    busyIds.indexOf('gpt-6.2-sol') < busyIds.indexOf('gpt-5.3-codex') && busyIds.indexOf('gpt-5.3-codex') < busyIds.indexOf('o3'),
    busyIds.join(',')
  );
  check('a hand-listed row keeps its price above the unknown ones', busy[0].id === 'gpt-4o' && busy[0].cost !== null && busy.find((m) => m.id === 'gpt-5.3-codex').cost === null, busyIds.join(','));
  const offline = await resolveOpenaiModels('sk-test', {
    fetchImpl: async () => {
      throw new Error('ENOTFOUND');
    },
  });
  check('unreachable keeps the first candidate', offline.length === 1 && offline[0].id === OPENAI_MODEL_CANDIDATES[0].id);
  const empty = await resolveOpenaiModels('');
  check('no key, no catalog', empty.length === 0);

  const bad = await checkOpenaiKey('sk-test', { fetchImpl: fakeFetch([], { status: 401 }) });
  check('a 401 is a rejected key', bad.ok === false && bad.offline !== true);
  const unreachable = await checkOpenaiKey('sk-test', {
    fetchImpl: async () => {
      throw new Error('ENOTFOUND');
    },
  });
  check('a network failure is offline, not a bad key', unreachable.offline === true);

  // 3) vision rows on the two providers that had none
  const zaiVision = ZAI_MODEL_CANDIDATES.filter((m) => m.vision);
  check('z.ai offers at least one vision id', zaiVision.length > 0, zaiVision.map((m) => m.id).join(','));
  check('z.ai vision ids are V models', zaiVision.every((m) => /v(-|$)/.test(m.id)), zaiVision.map((m) => m.id).join(','));
  check(
    'z.ai text rows stay text',
    ZAI_MODEL_CANDIDATES.filter((m) => !m.vision).every((m) => !/v$/.test(m.id))
  );
  const mistralVision = MISTRAL_MODEL_CANDIDATES.filter((m) => m.vision);
  check('Mistral offers at least one vision id', mistralVision.length > 0, mistralVision.map((m) => m.id).join(','));
  check('Mistral vision ids are Pixtral', mistralVision.every((m) => /^pixtral/.test(m.id)));

  // 4) UI + plan
  check('label', providerLabel('openai') === 'ChatGPT');
  check('bundled mark', /^assets\/providers\/openai\.png$/.test(providerLogoPath('openai')), providerLogoPath('openai'));
  check(
    'the mark is shipped, not a dead path',
    require('fs').existsSync(require('path').join(__dirname, '..', 'src', 'renderer', providerLogoPath('openai'))),
    providerLogoPath('openai')
  );
  check('meter', providerChrome({ provider: 'openai' }).meter === 'openai');
  const models = OPENAI_MODEL_CANDIDATES.map((m) => ({ id: m.id }));
  const freeFirst = planProviders({ hasFreePiAuth: true, openaiKey: 'sk-test', freePiModels: [{ id: 'x' }], openaiModels: models });
  check('a free lane stays the default', freeFirst.defaultProvider === 'free-pi', freeFirst.defaultProvider);
  const paidOnly = planProviders({ openaiKey: 'sk-test', openaiModels: models });
  check('with only a paid key, ChatGPT is the default', paidOnly.defaultProvider === 'openai');
  const noCatalog = planProviders({ openaiKey: 'sk-test', openaiModels: [] });
  check('a key with no catalog is not available', noCatalog.openai === false && noCatalog.available === false);

  console.log(failures === 0 ? '\nAll ChatGPT checks passed.' : `\n${failures} ChatGPT check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
