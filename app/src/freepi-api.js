'use strict';

/**
 * FreePi through its own API key (freepi.ai/dashboard/api).
 *
 * The key is the whole sign-in: one OpenAI-compatible base URL and a Bearer
 * header. The account login, guest sessions and the CLI's token file are gone.
 * The first message of a new session needs the terms accepted in the chat; the
 * app does not answer that for the person (see the consent note in the bridge).
 */

const FREEPI_API_BASE = 'https://inference.freepi.ai/v1';
const FREEPI_DEFAULT_MODEL = 'deepseek-v4.1-flash';
const CHECK_TIMEOUT_MS = 8000;

/** The base URL, overridable for tests and for a self-hosted gateway. */
function freePiApiBase(env = process.env) {
  return String(env.FREEPI_API_BASE || FREEPI_API_BASE).replace(/\/+$/, '');
}

/** The model list from `GET /v1/models`, in the shape the picker reads. */
function modelsFromBody(body) {
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  const seen = new Set();
  const out = [];
  for (const m of list) {
    const id = m && typeof m.id === 'string' ? m.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: (typeof m.name === 'string' && m.name) || id, plan: 'free' });
  }
  return out;
}

/** The models this key can use. Throws on refusal or network failure. */
async function fetchFreePiModels(key, { base = freePiApiBase(), timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const res = await fetch(`${base}/models`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 401 || res.status === 403) {
    const err = new Error('FreePi refused this key. Copy it again from freepi.ai/dashboard/api.');
    err.refused = true;
    throw err;
  }
  if (!res.ok) throw new Error(`FreePi answered HTTP ${res.status}.`);
  return modelsFromBody(await res.json().catch(() => null));
}

/**
 * Save-time check. `/models` answers without any key, so it cannot tell a good
 * key from a bad one; the chat route can. One token is asked for, which costs
 * almost nothing. 401 is a refused key. A reply that is not 401 means the key
 * was not refused, so it is saved and marked unverified if the reply was not a
 * success. An unreachable API is not a wrong key either.
 */
async function checkFreePiKey(key, { base = freePiApiBase(), timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: FREEPI_DEFAULT_MODEL,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) {
      return { ok: false, error: 'FreePi refused this key. Copy it again from freepi.ai/dashboard/api.' };
    }
    if (res.ok) return { ok: true };
    return { ok: true, unverified: true, error: `FreePi answered HTTP ${res.status}.` };
  } catch (err) {
    return { ok: false, offline: true, error: err instanceof Error ? err.message : String(err) };
  }
}

module.exports = {
  FREEPI_API_BASE,
  FREEPI_DEFAULT_MODEL,
  freePiApiBase,
  modelsFromBody,
  fetchFreePiModels,
  checkFreePiKey,
};
