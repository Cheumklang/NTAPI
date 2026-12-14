'use strict';

/**
 * Pollinations.ai (pollinations.ai) provider — OpenAI-compatible, billed in Pollen.
 *
 * Uses `gen.pollinations.ai`, the API that keys from enter.pollinations.ai work
 * on. The old `text.pollinations.ai/openai` address is the keyless "Classic API":
 * it takes 16,000 characters at most, which this app's system prompt and tools
 * exceed by themselves, so every message failed there with 413 (2026-12-15).
 *
 * The list is read from `/v1/models` with the key, so it carries only what that
 * key may use. The hand row below only shapes the provider config.
 */

const { fallback } = require('./catalog-facts');

const POLLINATIONS_PROVIDER = 'pollinations';
const POLLINATIONS_HOST = 'https://gen.pollinations.ai';
const POLLINATIONS_BASE_URL = `${POLLINATIONS_HOST}/v1`;
const REQUEST_TIMEOUT_MS = 12000;

const POLLINATIONS_MODEL_CANDIDATES = [
  {
    id: 'openai/gpt-5.4-nano',
    name: 'GPT-5.4 Nano',
    contextWindow: 128000,
    maxTokens: 4096,
    vision: true,
    plan: 'paid',
    cost: { input: 0.15, output: 0.9375, cacheRead: 0.015, cacheWrite: 0 },
  },
];

function pollinationsProviderConfig({ apiKey, models }) {
  const list =
    Array.isArray(models) && models.length ? models : POLLINATIONS_MODEL_CANDIDATES.slice(0, 1);
  return {
    name: 'Pollinations',
    baseUrl: POLLINATIONS_BASE_URL,
    api: 'openai-completions',
    apiKey,
    models: list.map((m) => ({
      id: m.id,
      name: m.name,
      compat: { supportsDeveloperRole: false },
      input: m.vision ? ['text', 'image'] : ['text'],
      reasoning: false,
      cost: m.cost || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: m.contextWindow || 128000,
      maxTokens: m.maxTokens || 4096,
    })),
  };
}

function pollinationsModelEntries(models) {
  const list = Array.isArray(models) ? models : [];
  return list.map((m) => ({
    provider: POLLINATIONS_PROVIDER,
    id: m.id,
    name: m.name,
    plan: m.plan || 'unknown',
    planNote: m.planNote || '',
    cost: m.cost || null,
  }));
}

async function checkPollinationsKey(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return { ok: false, status: 0, error: 'Enter a Pollinations API key first.' };

  const doFetch = fetchImpl || fetch;
  const init = { headers: { accept: 'application/json', authorization: `Bearer ${key}` } };
  if (doFetch === fetch) init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  const offline = (err) => ({
    ok: false,
    offline: true,
    status: 0,
    error: `Could not reach Pollinations — check your connection (${err instanceof Error ? err.message : String(err)}).`,
  });
  const refused = async (res) => {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = body?.error?.message || body?.message || message;
    } catch {}
    return { ok: false, status: res.status, error: String(message).split(key).join('[key]') };
  };

  // The model list answers anybody, so only `/account/key` can prove the key.
  try {
    const who = await doFetch(`${POLLINATIONS_HOST}/account/key`, init);
    if (!who.ok) return refused(who);
    const info = await who.json().catch(() => null);
    if (info?.valid === false) return { ok: false, status: 401, error: 'Pollinations says this key is not valid.' };
    const res = await doFetch(`${POLLINATIONS_BASE_URL}/models`, init);
    if (!res.ok) return refused(res);
    const body = await res.json().catch(() => null);
    const models = Array.isArray(body?.data) ? body.data : [];
    return { ok: true, status: res.status, ids: models.map((m) => m?.id).filter(Boolean), models };
  } catch (err) {
    return offline(err);
  }
}

/** A row the chat endpoint answers in text. Pictures, sound and video are other APIs. */
function isChatRow(row) {
  const out = row?.output_modalities;
  return (
    Boolean(row?.id) &&
    (row.supported_endpoints || []).includes('/v1/chat/completions') &&
    (!Array.isArray(out) || (out.length === 1 && out[0] === 'text'))
  );
}

/** Pollen is priced in US dollars per token; the picker shows dollars per million. */
function toModel(row) {
  const pricing = row.pricing || {};
  const perMillion = (v) => Math.round((Number(v) || 0) * 1e12) / 1e6;
  const priced = Object.entries(pricing).filter(([k]) => k !== 'currency');
  const free = !row.paid_only && priced.length > 0 && priced.every(([, v]) => Number(v) === 0);
  const cost = {
    input: perMillion(pricing.promptTextTokens),
    output: perMillion(pricing.completionTextTokens),
    cacheRead: perMillion(pricing.promptCachedTokens),
    cacheWrite: 0,
  };
  const title = row.title || row.id;
  const has = (name) => (row.capabilities || []).includes(name);
  return {
    id: row.id,
    // Community rows are run by other users and often reuse an official name.
    name: row.community ? `${title} (community: ${String(row.id).split('/')[1]})` : title,
    community: Boolean(row.community),
    contextWindow: Number(row.context_length) > 0 ? Number(row.context_length) : 128000,
    maxTokens: Number(row.top_provider?.max_completion_tokens) || 4096,
    vision: (row.input_modalities || []).includes('image'),
    capabilities: {
      tools: has('tool_calling') || (row.supported_parameters || []).includes('tools'),
      reasoning: has('reasoning'),
    },
    plan: free ? 'free' : 'paid',
    planNote: free || !priced.length ? '' : `$${cost.input.toFixed(2)}/$${cost.output.toFixed(2)}`,
    cost,
  };
}

async function resolvePollinationsModels(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return [];

  const check = await checkPollinationsKey(key, { fetchImpl });
  if (!check.ok) return fallback(check.offline ? [POLLINATIONS_MODEL_CANDIDATES[0]] : [], check.error);
  const rows = (check.models || []).filter(isChatRow).map(toModel);
  // Official models first; the API's own order is kept inside each group.
  rows.sort((a, b) => Number(a.community) - Number(b.community));
  return rows.length ? rows : fallback([], 'the list was empty');
}

module.exports = {
  POLLINATIONS_PROVIDER,
  POLLINATIONS_BASE_URL,
  POLLINATIONS_MODEL_CANDIDATES,
  pollinationsProviderConfig,
  pollinationsModelEntries,
  checkPollinationsKey,
  resolvePollinationsModels,
};