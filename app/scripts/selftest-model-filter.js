/**
 * Free / paid labelling for every catalog.
 *
 * The picker used to drop anything that was not DeepSeek, and then anything
 * that was not free. It now lists every model each provider serves, so the part
 * that has to be right is the label: a row that spends money must say so, and a
 * row that does not must not.
 *
 * Each provider states its plan differently, which is the whole reason this
 * module exists: FreePi sends `free: false` plus a `usage_x` multiplier, Coarena
 * prices in its own `pricing` block, Token Harbor marks free ids with a `:free`
 * suffix, and Zro / NVIDIA say so outright.
 *
 * Run from app/:   node scripts/selftest-model-filter.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepSeekModel, isFreeModel, planOf, planNote, tagPlans } = require('../src/model-filter');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

// --- what counts as DeepSeek (kept: it picks the default model) ---

check('free-pi slash id is DeepSeek', isDeepSeekModel({ id: 'deepseek/deepseek-v4-flash' }));
check('free-pi dotted id is DeepSeek', isDeepSeekModel({ id: 'deepseek-v4.1-flash' }));
check('coarena numeric id is DeepSeek', isDeepSeekModel({ id: 'deepseek-v4-1-flash-1017' }));
check('a DeepSeek name without the id still counts', isDeepSeekModel({ id: 'dm-7', name: 'DeepSeek V4.1 Flash' }));
check('qwen is not DeepSeek', !isDeepSeekModel({ id: 'qwen3-coder-480b', name: 'Qwen3 Coder 480B' }));

// --- FreePi: `free` flag plus a credit multiplier ---

const freePi = [
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', free: true },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', free: false, usage_x: '18' },
  { id: 'qwen3-coder-480b', name: 'Qwen3 Coder 480B', free: true },
];
const tagged = tagPlans(freePi);
check('every FreePi model is kept', tagged.length === 3, JSON.stringify(tagged));
check('free: true is free', planOf(freePi[0]) === 'free' && isFreeModel(freePi[0]));
check('free: false is paid', planOf(freePi[1]) === 'paid' && !isFreeModel(freePi[1]));
check('the multiplier becomes the note', planNote(freePi[1]) === '18x', planNote(freePi[1]));
check('a free row carries no note', planNote(freePi[0]) === '');
check('a non-DeepSeek model is still listed', tagged.some((m) => m.id === 'qwen3-coder-480b'));

// --- Coarena: priced in its own block ---

const coarenaFree = { id: 'claude-fable-5', name: 'Claude Fable 5', pricing: { prompt: '0', completion: '0' } };
const coarenaPaid = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', pricing: { prompt: '3', completion: '15' } };
check('zero pricing is free', planOf(coarenaFree) === 'free');
check('a priced route is paid', planOf(coarenaPaid) === 'paid');
check('the price becomes the note', planNote(coarenaPaid) === '$3.00/$15.00', planNote(coarenaPaid));
check(
  'a catalog with no pricing is free',
  planOf({ id: 'x' }) === 'free' && planOf(undefined) === 'free'
);

// --- Token Harbor: the `:free` suffix is the marker ---

check('a :free id is free', planOf({ id: 'deepseek-v4.1-flash:free' }) === 'free');
check(
  'a discovered wallet route is paid',
  planOf({ id: 'claude-opus-5-5', plan: 'paid', planNote: 'wallet' }) === 'paid'
);
check('the suffix wins over the missing pricing', isFreeModel({ id: 'mimo-v2.6-flash:free' }));

// --- Zro / NVIDIA: the catalog states the plan outright ---

check('an explicit plan is respected', planOf({ id: 'glm-5.3', plan: 'paid' }) === 'paid');
check('an explicit free plan is respected', planOf({ id: 'deepseek-v4.1-flash', plan: 'free' }) === 'free');
check('the explicit note wins', planNote({ id: 'glm-5.3', plan: 'paid', planNote: '$1.40/$4.20' }) === '$1.40/$4.20');
check('a coded note is passed through', planNote({ id: 'x', plan: 'paid', planNote: 'trial' }) === 'trial');
check('a free row never carries a note', planNote({ id: 'x', plan: 'free', planNote: 'oops' }) === '');

// --- z.ai: the Flash tier is free, the 5.x Flash rows are not ---

const { zaiModelEntries, resolveZaiModels } = require('../src/zai');
const zaiRows = zaiModelEntries([
  { id: 'glm-4.7-flash', name: 'GLM-4.7 Flash', plan: 'free', cost: null },
  { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', cost: { input: 0.15, output: 0.5 } },
]);
check('z.ai free Flash is in the free group', zaiRows[0].plan === 'free', JSON.stringify(zaiRows[0]));
check('a z.ai free row carries no price note', !zaiRows[0].planNote, JSON.stringify(zaiRows[0]));
check('z.ai GLM-5.3 Flash stays paid', zaiRows[1].plan === 'paid', JSON.stringify(zaiRows[1]));
check('a paid z.ai row still shows its price', zaiRows[1].planNote === '$0.15/$0.50', zaiRows[1].planNote);

// A catalog the app has never named is paid by default (no invented free rows).
const zaiUnknown = zaiModelEntries([{ id: 'glm-6', name: 'GLM-6', cost: null }]);
check('an unknown z.ai id is not called free', zaiUnknown[0].plan === 'paid', JSON.stringify(zaiUnknown[0]));

// The row the account can actually call: the free id survives a live /models.
(async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [{ id: 'glm-4.7-flash' }, { id: 'glm-5.3-flash' }] }),
  });
  const live = await resolveZaiModels('x'.repeat(40), { fetchImpl });
  const ids = live.map((m) => m.id);
  const free = live.find((m) => m.id === 'glm-4.7-flash');
  check('the free id reaches the account catalog', ids.includes('glm-4.7-flash'), ids.join(','));
  check('the free id keeps its free plan', free && free.plan === 'free', JSON.stringify(free));
  check('a retired 4.5-flash is not offered', !ids.includes('glm-4.5-flash'), ids.join(','));
  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nPASS: every catalog is tagged free or paid');
})();

// --- tagPlans labels, it does not filter ---

check('nothing in, nothing out', tagPlans([]).length === 0);
check('a missing catalog is not a crash', tagPlans(undefined).length === 0 && tagPlans(null).length === 0);
check('an entry without an id is dropped', tagPlans([{ name: 'no id' }]).length === 0);
check(
  'the original entry is not mutated',
  (() => {
    const one = { id: 'x', free: false };
    tagPlans([one]);
    return one.plan === undefined;
  })()
);

// --- the bridge really uses the tagger, in every path ---

const bridge = fs.readFileSync(path.join(__dirname, '..', 'src', 'ntapi-bridge.js'), 'utf8');
check('the FreePi catalog is tagged', /tagPlans\(catalogModelsFor\(/.test(bridge));
check('the defense catalog is tagged', /tagPlans\(defenseModelsFor\(/.test(bridge));

// free-pi stopped publishing a model list (2026-12: `/client-version` returns 0
// models and only a display name), so the one row it offers must keep a real id
// and take the catalog's name — never send "DeepSeek V4 Flash" as a model id.
const freePiRow = (() => {
  const grab = (name) => {
    const start = bridge.indexOf(`function ${name}(`);
    if (start === -1) return '';
    let depth = 0;
    const open = bridge.indexOf('{', start);
    for (let i = open; i < bridge.length; i += 1) {
      if (bridge[i] === '{') depth += 1;
      else if (bridge[i] === '}') {
        depth -= 1;
        if (depth === 0) return { sig: bridge.slice(start, open), body: bridge.slice(open, i + 1) };
      }
    }
    return '';
  };
  const split = grab('splitCatalogModels');
  const pick = grab('catalogModelsFor');
  const id = (bridge.match(/const MODEL_ID = '([^']+)'/) || [])[1];
  if (!split || !pick || !id) return null;
  // eslint-disable-next-line no-new-func
  const splitModels = new Function(`${split.sig}${split.body}; return splitCatalogModels;`)();
  // eslint-disable-next-line no-new-func
  const pickModels = new Function(
    'MODEL_ID',
    'splitCatalogModels',
    `${pick.sig}${pick.body}; return catalogModelsFor;`
  )(id, splitModels);
  return { id, withName: pickModels(undefined, 'DeepSeek V4 Flash'), without: pickModels(undefined, undefined) };
})();
check('free-pi offers one row when the catalog has no list', Boolean(freePiRow));
check(
  'that row keeps the id this app talks to',
  freePiRow && freePiRow.withName[0].id === 'deepseek/deepseek-v4-flash',
  JSON.stringify(freePiRow && freePiRow.withName)
);
check(
  'and shows the name the catalog publishes',
  freePiRow && freePiRow.withName[0].name === 'DeepSeek V4 Flash',
  JSON.stringify(freePiRow && freePiRow.withName)
);
check(
  'with no name at all the row falls back to the id',
  freePiRow && freePiRow.without[0].name === 'deepseek/deepseek-v4-flash',
  JSON.stringify(freePiRow && freePiRow.without)
);
check('a manual refresh also drops the free-pi catalog memory', /catalogByJwt\.clear\(\);/.test(bridge));
// Coarena's catalog prices every route at zero, so `retagModels` re-applies the
// free-tier list a 402 taught us before the rows are labelled.
check(
  'the Coarena catalog is tagged at start',
  /tagPlans\(retagModels\(coarenaCatalog\.models\)\)/.test(bridge)
);
check('a new Coarena key re-tags the catalog', /tagPlans\(retagModels\(result\.models\)\)/.test(bridge));
check('nothing is filtered out by plan any more', !/onlyDeepSeekFree/.test(bridge));
check('entries carry the plan to the renderer', /function modelEntry\(provider, model\)/.test(bridge));

for (const file of ['coarena.js', 'zro.js', 'nvidia.js', 'tokenharbor.js', 'zai.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
  check(`${file} tags its dropdown entries`, /plan:\s/.test(src) && /planNote/.test(src));
}

// FreePi marks its credit-drawing free routes `free: false`; `access` groups them.
const { planOf: groupOf } = require('../src/model-filter');
check('FreePi access "free" is in the free group', groupOf({ free: false, access: 'free', usage_x: '0.2' }) === 'free');
check('free_unlimited is in the free group', groupOf({ free: true, access: 'free_unlimited' }) === 'free');
check('premium_only stays paid', groupOf({ free: false, access: 'premium_only', usage_x: '24' }) === 'paid');
check('entries carry access and usage to the window', /access: model\.access,[\s\S]{0,60}usageX:/.test(bridge));

