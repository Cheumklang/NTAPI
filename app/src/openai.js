'use strict';

/**
 * OpenAI (ChatGPT) provider — first party, paid per token.
 *
 * `https://api.openai.com/v1` is OpenAI-compatible in the direction this app
 * needs: one key, a `/models` list, and chat completions. The account's
 * `/models` also carries embedding, speech and image ids, so the catalog is the
 * hand list below intersected with it — a row that is not in both is never
 * offered.
 *
 * Every chat id in the list reads a picture, so `vision` stays true and the
 * picker never has to guess.
 */

const { provisionalRows } = require('./provisional');

const OPENAI_PROVIDER = 'openai';
const OPENAI_BASE_URL = 'https://api.openai.com/v1';
// Not chat routes: /v1/models also lists embeddings, TTS, whisper, images.
const NON_CHAT_ID = /(embed|moderation|tts|whisper|dall|audio|realtime|transcri|image|sora|davinci|babbage)/;
// Real chat ids, but not a general chat route: web search, a specialised
// vertical, the live/voice aliases and the dated snapshots of an alias.
const SPECIAL_ID = /(-search-api$|-healthcare$|^gpt-live|^chatgpt-|-\d{4}-\d{2}-\d{2}$)/;
const REQUEST_TIMEOUT_MS = 12000;

/** gpt-6.2-sol → 6.2 · o3 → 3 · chat-latest → 0 */
function versionOf(id) {
  const m = /^gpt-(\d+(?:\.\d+)?)/.exec(id) || /^o(\d+)/.exec(id);
  return m ? Number(m[1]) : 0;
}

/** Newest id first, so the picker's cap drops the old ids, not the new ones. */
function newestFirst(a, b) {
  return versionOf(b) - versionOf(a) || String(a).localeCompare(String(b));
}

/** A chat id this endpoint can talk to (not an embedding, TTS, image route). */
function chatId(id) {
  return /^(gpt|chat)-|^o\d/.test(id) && !NON_CHAT_ID.test(id) && !SPECIAL_ID.test(id);
}

const OPENAI_MODEL_CANDIDATES = [
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    contextWindow: 128000,
    maxTokens: 16384,
    vision: true,
    reasoning: false,
    cost: { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 0 },
  },
  {
    id: 'gpt-4o-mini',
    name: 'GPT-4o mini',
    contextWindow: 128000,
    maxTokens: 16384,
    vision: true,
    reasoning: false,
    cost: { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite: 0 },
  },
  {
    id: 'gpt-4.1',
    name: 'GPT-4.1',
    contextWindow: 1047576,
    maxTokens: 32768,
    vision: true,
    reasoning: false,
    cost: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
  },
  {
    id: 'gpt-4.1-mini',
    name: 'GPT-4.1 mini',
    contextWindow: 1047576,
    maxTokens: 32768,
    vision: true,
    reasoning: false,
    cost: { input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0 },
  },
  {
    id: 'gpt-5',
    name: 'GPT-5',
    contextWindow: 400000,
    maxTokens: 128000,
    vision: true,
    reasoning: true,
    cost: { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  },
  {
    id: 'gpt-5-mini',
    name: 'GPT-5 mini',
    contextWindow: 400000,
    maxTokens: 128000,
    vision: true,
    reasoning: true,
    cost: { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0 },
  },
  {
    id: 'o4-mini',
    name: 'o4-mini',
    contextWindow: 200000,
    maxTokens: 100000,
    vision: true,
    reasoning: true,
    cost: { input: 1.1, output: 4.4, cacheRead: 0.275, cacheWrite: 0 },
  },
];

/** `$2.50/$10.00` — the paid row's short cost hint, in the picker's format. */
function priceNote(cost) {
  const fmt = (v) => `$${Number(v).toFixed(2)}`;
  if (!cost || (!cost.input && !cost.output)) return '';
  return `${fmt(cost.input)}/${fmt(cost.output)}`;
}

/** What pi's registerProvider expects. */
function openaiProviderConfig({ apiKey, models }) {
  const list = Array.isArray(models) && models.length ? models : OPENAI_MODEL_CANDIDATES.slice(0, 1);
  return {
    name: 'ChatGPT',
    baseUrl: OPENAI_BASE_URL,
    api: 'openai-completions',
    apiKey,
    models: list.map((m) => ({
      id: m.id,
      name: m.name,
      compat: { supportsDeveloperRole: false },
      input: m.vision ? ['text', 'image'] : ['text'],
      reasoning: m.reasoning === true,
      cost: m.cost || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: m.contextWindow || 128000,
      maxTokens: m.maxTokens || 16384,
    })),
  };
}

/** Model-dropdown entries, tagged with the provider and its plan. */
function openaiModelEntries(models) {
  const list = Array.isArray(models) ? models : [];
  return list.map((m) => ({
    provider: OPENAI_PROVIDER,
    id: m.id,
    name: m.name,
    plan: 'paid',
    planNote: priceNote(m.cost),
    cost: m.cost || null,
  }));
}

/**
 * Prove a key before saving it. `GET /models` is the cheapest authenticated
 * call and also reports which ids this account can reach.
 */
async function checkOpenaiKey(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return { ok: false, status: 0, error: 'Enter an OpenAI API key first.' };

  const doFetch = fetchImpl || fetch;
  const init = { headers: { accept: 'application/json', authorization: `Bearer ${key}` } };
  if (doFetch === fetch) init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await doFetch(`${OPENAI_BASE_URL}/models`, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      offline: true,
      status: 0,
      error: `Could not reach OpenAI — check your connection (${message}).`,
    };
  }

  if (res.ok) {
    let ids = [];
    let models = [];
    try {
      const body = await res.json();
      const data = Array.isArray(body?.data) ? body.data : [];
      ids = data.map((m) => m?.id).filter(Boolean);
      models = data;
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
 * The catalog this account can call: the hand list, kept only where `/models`
 * lists the id. Unreachable means the first candidate rather than an empty
 * picker, so a flaky network does not hide a provider the user just set up.
 */
async function resolveOpenaiModels(rawKey, { fetchImpl } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) return [];

  const check = await checkOpenaiKey(key, { fetchImpl });
  if (!check.ok) return [OPENAI_MODEL_CANDIDATES[0]];

  const live = new Set(check.ids || []);
  const matched = OPENAI_MODEL_CANDIDATES.filter((m) => live.has(m.id)).map((m) => {
    const listed = (check.models || []).find((row) => row?.id === m.id);
    const contextWindow = Number(listed?.context_window);
    const maxTokens = Number(listed?.max_output_tokens);
    return {
      ...m,
      contextWindow: Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : m.contextWindow,
      maxTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : m.maxTokens,
    };
  });
  // This account lists ~100 ids and adds generations faster than a hand list
  // can follow (`gpt-6.2-sol`, `gpt-5.3-codex`), so every live chat id the hand
  // list does not name joins the picker with the image part — every chat model
  // on this endpoint reads a picture. The hand-listed rows stay first because
  // they carry the price and the default model.
  const fresh = provisionalRows({
    live: [...live].sort(newestFirst),
    sort: false,
    known: OPENAI_MODEL_CANDIDATES.map((m) => m.id),
    rows: check.models,
    contextWindow: OPENAI_MODEL_CANDIDATES[0].contextWindow,
    maxTokens: OPENAI_MODEL_CANDIDATES[0].maxTokens,
    vision: () => true,
    accept: chatId,
  });
  const out = matched.concat(fresh);
  return out.length ? out : [OPENAI_MODEL_CANDIDATES[0]];
}

module.exports = {
  OPENAI_PROVIDER,
  OPENAI_BASE_URL,
  OPENAI_MODEL_CANDIDATES,
  priceNote,
  openaiProviderConfig,
  openaiModelEntries,
  checkOpenaiKey,
  resolveOpenaiModels,
};
