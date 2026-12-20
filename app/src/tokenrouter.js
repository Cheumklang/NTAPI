'use strict';

/**
 * TokenRouter (tokenrouter.com) provider — a paid gateway with a few free routes.
 *
 * OpenAI-compatible: one key, `/models`, chat completions. Unlike Token Harbor
 * it publishes no prices, so the free/paid split comes from the id itself — the
 * gateway marks a route it does not bill with a `-free` or `:free` suffix
 * (`deepseek/deepseek-v4.1-flash-1017-free`). Everything else bills against the
 * account balance, which is $0 for a new account, so a paid row answers 403.
 *
 * A key is not required to list the catalog; `resolveTokenRouterModels` is the
 * only place that asks the account, and a failure keeps the documented free
 * route so a flaky network does not hide the provider.
 */

const { withLive, fallback } = require('./catalog-facts');

const TOKENROUTER_PROVIDER = 'tokenrouter';
const TOKENROUTER_BASE_URL = 'https://api.tokenrouter.com/v1';
const REQUEST_TIMEOUT_MS = 8000;
/** 161 ids is a wall in the picker; the free routes lead and the rest follow. */
// What the gateway itself says a route is for. Anything it does not describe stays.
const CHAT_ENDPOINTS = ['openai', 'openai-response', 'anthropic', 'anthropic-compatible', 'gemini'];

function isChatRow(row) {
  if (/image|video|audio|embedding/i.test(String(row?.tags || ''))) return false;
  const endpoints = row?.supported_endpoint_types;
  return !Array.isArray(endpoints) || !endpoints.length || endpoints.some((e) => CHAT_ENDPOINTS.includes(e));
}

/**
 * Both ceilings come from the gateway, not from a model card: `/models`
 * publishes no context size. Probed 2026-12-01 — an 820k-token prompt answers
 * 200, and output above 65536 is refused unless the request streams
 * (`non_streaming_token_limit`), so 65536 is the size every call shape can use.
 * The old 128k/16k made pi compact a long job about eight times too early.
 */
const DEFAULT_CONTEXT_WINDOW = 1048576;
const DEFAULT_MAX_TOKENS = 65536;

/**
 * The free routes TokenRouter documents, so an offline start still shows the
 * provider. Anything else the key can call is discovered at runtime.
 */
const TOKENROUTER_MODEL_CANDIDATES = [
  {
    id: 'deepseek/deepseek-v4.1-flash-1017-free',
    name: 'DeepSeek V4.1 Flash 1017 (Free)',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    vision: false,
    plan: 'free',
    planNote: '',
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'Nemotron 3 Nano Omni 30B (Free)',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    vision: false,
    plan: 'free',
    planNote: '',
  },
];

/** A route the gateway bills. `-free` / `:free` is the only free marker. */
function isFreeId(id) {
  return /(:free|-free)$/i.test(String(id || ''));
}

/** A discovered route, named from the catalog and labelled by its own id. */
function discoveredModel(listed) {
  const id = typeof listed === 'string' ? listed : listed?.id;
  const tags = typeof listed === 'string' ? '' : String(listed?.tags || '');
  const free = isFreeId(id);
  return {
    id,
    name: id,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    // `tags: "Text"` on every route seen so far; a picture is only sent when
    // the catalog says the route reads one.
    vision: /image|vision|multimodal/i.test(tags),
    plan: free ? 'free' : 'paid',
    planNote: free ? '' : 'wallet',
  };
}

/** What pi's registerProvider expects. */
function tokenrouterProviderConfig({ apiKey, models }) {
  const list =
    Array.isArray(models) && models.length ? models : TOKENROUTER_MODEL_CANDIDATES.slice(0, 1);
  return {
    name: 'TokenRouter',
    baseUrl: TOKENROUTER_BASE_URL,
    api: 'openai-completions',
    apiKey,
    models: list.map((m) => ({
      id: m.id,
      name: m.name,
      reasoning: true,
      compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
      input: m.vision ? ['text', 'image'] : ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: m.contextWindow || DEFAULT_CONTEXT_WINDOW,
      maxTokens: m.maxTokens || DEFAULT_MAX_TOKENS,
    })),
  };
}

/** Model-dropdown entries, tagged with the provider and its plan. */
function tokenrouterModelEntries(models) {
  const list = Array.isArray(models) ? models : [];
  return list.map((m) => ({
    provider: TOKENROUTER_PROVIDER,
    id: m.id,
    name: m.name,
    plan: m.plan || 'free',
    planNote: m.planNote || '',
  }));
}

/**
 * Prove a key before saving it, and learn which ids this account can call.
 * A network failure is reported as `offline`, not as a bad key.
 */
async function checkTokenRouterKey(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return { ok: false, status: 0, error: 'Enter a TokenRouter key first.' };

  const doFetch = fetchImpl || fetch;
  const init = { headers: { accept: 'application/json', authorization: `Bearer ${key}` } };
  if (doFetch === fetch) init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await doFetch(`${TOKENROUTER_BASE_URL}/models`, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      offline: true,
      status: 0,
      error: `Could not reach TokenRouter — check your connection (${message}).`,
    };
  }

  if (res.ok) {
    let ids = [];
    let models = [];
    try {
      const body = await res.json();
      models = Array.isArray(body?.data) ? body.data.filter((m) => m?.id) : [];
      ids = models.map((m) => m.id);
    } catch {}
    return { ok: true, status: res.status, ids, models };
  }

  let message = `HTTP ${res.status}`;
  let code = null;
  try {
    const body = await res.json();
    message = body?.error?.message || body?.message || message;
    code = body?.error?.code || body?.code || null;
  } catch {}
  return {
    ok: false,
    status: res.status,
    code,
    // Defence in depth: a server message must never echo the key back.
    error: String(message).split(key).join('[key]'),
  };
}

/**
 * The catalog this account can call: the documented free routes that are still
 * listed, then every other id the key can reach — free ones first, because the
 * free route is the reason to pick this provider at all.
 */
async function resolveTokenRouterModels(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return [];

  const check = await checkTokenRouterKey(key, { fetchImpl });
  if (!check.ok) return fallback(check.offline ? [TOKENROUTER_MODEL_CANDIDATES[0]] : [], check.error);

  const rows = (check.models || (check.ids || []).map((id) => ({ id }))).filter((row) => row?.id && isChatRow(row));
  const live = [...new Set(rows.map((row) => row.id))];
  const known = TOKENROUTER_MODEL_CANDIDATES.filter((m) => live.includes(m.id)).map((m) =>
    withLive(m, rows.find((row) => row.id === m.id))
  );
  const knownIds = new Set(known.map((m) => m.id));
  const rest = rows
    .filter((row) => !knownIds.has(row.id))
    .map((row) => withLive(discoveredModel(row), row))
    .sort((a, b) => (a.plan === b.plan ? a.id.localeCompare(b.id) : a.plan === 'free' ? -1 : 1));

  const out = [...known, ...rest];
  return out.length ? out : fallback([TOKENROUTER_MODEL_CANDIDATES[0]], 'the list was empty');
}

module.exports = {
  TOKENROUTER_PROVIDER,
  TOKENROUTER_BASE_URL,
  TOKENROUTER_MODEL_CANDIDATES,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_TOKENS,
  isFreeId,
  tokenrouterProviderConfig,
  tokenrouterModelEntries,
  checkTokenRouterKey,
  resolveTokenRouterModels,
};
