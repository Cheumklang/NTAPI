/**
 * Compare the app's model lists with what each provider publishes today. Run it
 * before a release: the other tests use fake data and cannot see a stale name.
 *
 *   npm run check:catalogs                 providers with a public list
 *   npm run check:catalogs -- --saved-keys every provider with a saved key
 *   add --ids to print every model with its plan
 *
 * For each provider: what its API sent today, what the picker shows, every id
 * that differs, and why. A row the API did not send is always a bug.
 *
 * `--saved-keys` runs under Electron to read the keys saved in the app, and only
 * calls each provider's model list. Keys are never printed.
 */
'use strict';

const path = require('node:path');
const modelUsable = require('../src/model-usable');

/* Keep what each list call really answered, beside what the app made of it. */
let seen = { rows: [], more: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const res = await realFetch(url, init);
  // text.pollinations.ai only describes the models; it is not the list itself.
  if (/\/models(\/search)?(\?|$)/.test(String(url)) && String(url) !== 'https://text.pollinations.ai/models') {
    const body = await res.clone().json().catch(() => null);
    const rows = Array.isArray(body) ? body : body?.data || body?.result || body?.models;
    if (Array.isArray(rows)) seen.rows.push(...rows);
    const next = body?.has_more || body?.nextPageToken || (body?.result_info?.total_pages > 1 && body.result_info.total_count);
    seen.more.push(next ? String(next).slice(0, 12) : '');
    // Exactly a round hundred can mean a silent page limit: show what else came.
    if (rows?.length && rows.length % 100 === 0) seen.meta = Object.keys(body || {}).join(',');
  }
  return res;
};
const apiId = (provider, row) =>
  provider === 'google'
    ? String(row?.name || '').replace(/^models\//, '')
    : provider === 'cloudflare'
      ? row?.name
      : row?.id;

const PROVIDERS = [
  // id, module, resolver, hand table, has a public list
  ['openrouter', 'openrouter', 'resolveOpenRouterModels', 'OPENROUTER_MODEL_CANDIDATES', true],
  ['kilo', 'kilo', 'resolveKiloModels', 'KILO_MODEL_CANDIDATES', true],
  ['llm7', 'llm7', 'fetchLlm7Models', null, true],
  ['nvidia', 'nvidia', 'resolveNvidiaModels', 'NVIDIA_MODEL_CANDIDATES', true],
  ['pollinations', 'pollinations', 'resolvePollinationsModels', 'POLLINATIONS_MODEL_CANDIDATES'],
  ['openai', 'openai', 'resolveOpenaiModels', 'OPENAI_MODEL_CANDIDATES'],
  ['anthropic', 'anthropic', 'resolveAnthropicModels', 'ANTHROPIC_MODEL_CANDIDATES'],
  ['google', 'google-ai', 'resolveGoogleModels', 'GOOGLE_MODEL_CANDIDATES'],
  ['deepseek', 'deepseek', 'resolveDeepSeekModels', 'DEEPSEEK_MODEL_CANDIDATES'],
  ['grok', 'grok', 'resolveGrokModels', 'GROK_MODEL_CANDIDATES'],
  ['mistral', 'mistral', 'resolveMistralModels', 'MISTRAL_MODEL_CANDIDATES'],
  ['zai', 'zai', 'resolveZaiModels', 'ZAI_MODEL_CANDIDATES'],
  ['zro', 'zro', 'resolveZroModels', 'ZRO_MODELS'],
  ['tokenharbor', 'tokenharbor', 'resolveTokenHarborModels', 'TOKENHARBOR_MODEL_CANDIDATES'],
  ['tokenrouter', 'tokenrouter', 'resolveTokenRouterModels', 'TOKENROUTER_MODEL_CANDIDATES'],
  ['cloudflare', 'cloudflare', 'resolveCloudflareModels', 'CLOUDFLARE_MODEL_CANDIDATES'],
  ['coarena', 'coarena', 'fetchCoarenaModels', null, true],
];

async function run(readKey) {
  const skipped = [];
  for (const [id, file, fn, table, open] of PROVIDERS) {
    const mod = require(path.join('..', 'src', file));
    const saved = readKey ? readKey(id) : null;
    if (!saved && !open) {
      skipped.push(id);
      continue;
    }
    const key = saved || 'public-list-only';
    seen = { rows: [], more: [] };
    let list;
    let why = '';
    try {
      if (fn.startsWith('fetch')) {
        const result = await mod[fn]({ force: true });
        list = result.models;
        why = result.error || '';
      } else {
        list = id === 'cloudflare' ? await mod[fn](key, readKey('cloudflare-account')) : await mod[fn](key);
        why = list.stale || '';
      }
    } catch (err) {
      why = err instanceof Error ? err.message : String(err);
    }
    if (why) {
      console.log(`\n[${id}] COULD NOT READ: ${String(why).slice(0, 160)}`);
      continue;
    }
    // `--dump=<dir>` keeps the raw rows for reading; model lists only, never keys.
    const dump = process.argv.find((arg) => arg.startsWith('--dump='));
    if (dump) require('node:fs').writeFileSync(path.join(dump.slice(7), `${id}.json`), JSON.stringify(seen.rows, null, 1));
    const shown = modelUsable.usableEntries(
      list.map((m) => ({ provider: id, id: m.id })),
      { [id]: list }
    );
    const shownIds = new Set(shown.map((m) => m.id));
    const apiIds = [...new Set(seen.rows.map((row) => apiId(id, row)).filter(Boolean))];
    const resolved = new Set(list.map((m) => m.id));
    const hidden = list.filter((m) => !shownIds.has(m.id)).map((m) => m.id);
    const dropped = apiIds.filter((x) => !resolved.has(x));
    const invented = [...resolved].filter((x) => !apiIds.includes(x));
    const free = list.filter((m) => m.plan === 'free').length;
    const unknown = list.filter((m) => m.plan === 'unknown').length;
    const priced = list.some((m) => m.plan) ? ` · free ${free} · price unknown ${unknown}` : '';
    console.log(`\n[${id}] API sends ${apiIds.length} · app shows ${shown.length}${priced}`);
    if (seen.more.some(Boolean)) console.log(`  the API says there is another page: ${seen.more.join(',')}`);
    if (seen.meta) console.log(`  a round number of rows; the answer's fields: ${seen.meta}`);
    if (dropped.length) console.log(`  sent but left out (${dropped.length}): ${dropped.join(' ')}`);
    if (hidden.length) console.log(`  hidden, no tools or small window (${hidden.length}): ${hidden.join(' ')}`);
    if (invented.length) console.log(`  NOT SENT BY THE API (${invented.length}): ${invented.join(' ')}`);
    if (process.argv.includes('--ids')) {
      for (const m of list) console.log(`  ${m.id}${m.plan ? ` [${m.plan}]` : ''}`);
    }
  }
  if (skipped.length) console.log(`\nnot checked (needs a saved key): ${skipped.join(', ')}`);
}

async function main() {
  if (!process.argv.includes('--saved-keys')) return run(null);
  if (!process.versions.electron) {
    const { spawnSync } = require('node:child_process');
    const done = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exitCode = done.status ?? 1;
    return undefined;
  }
  const { app, safeStorage } = require('electron');
  const os = require('node:os');
  // The same name the app runs under, or the system keyring will not open the keys.
  app.setName('NTAPI');
  await app.whenReady();
  const { createProviderKeyStore } = require('../src/provider-key');
  const dir =
    process.env.NTAPI_DATA_DIR ||
    (process.platform === 'win32'
      ? 'C:\\NTAPI'
      : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'ntapi'));
  await run((id) => {
    return createProviderKeyStore({ dir, safeStorage, fileName: `${id}.json` }).read();
  });
  app.quit();
  return undefined;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
