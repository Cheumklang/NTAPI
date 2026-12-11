'use strict';

/**
 * The rules of the `ask_model` tool, kept apart from the tool wiring so they can
 * be tested without a session.
 *
 * `ask_model` lets the chat's model put a plain question to another provider that
 * the user already has a key for, and read the answer back as text. Each call is
 * one request with no tools, so the model it asks cannot call `ask_model` itself:
 * recursion cannot happen by construction. What is left to enforce is how many
 * calls one user question may spend, and how long one call may wait.
 */

/** Calls one user question may spend. A new user message starts a fresh budget. */
const ASK_MODEL_LIMIT = 3;

/** Longest wait for one answer before the call is given up. */
const ASK_MODEL_TIMEOUT_MS = 60000;

/** Providers whose key does not answer a plain text question here. */
const NOT_TEXT_PROVIDERS = new Set(['pollinations', 'cloudflare']);

/**
 * The provider ids the tool may ask: every provider with a saved key, minus the
 * ones that only make pictures or need an account address first.
 *
 * @param {Array<{provider: string}>} entries the providers the user has keys for
 * @returns {string[]}
 */
function askableProviders(entries) {
  const seen = new Set();
  const ids = [];
  for (const entry of entries || []) {
    const id = String(entry?.provider || '').trim();
    if (!id || NOT_TEXT_PROVIDERS.has(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * A per-question budget. `take()` spends one call and says whether it was allowed;
 * `reset()` starts a fresh question.
 *
 * Calls may run in parallel inside one reply, so the budget counts starts, not
 * calls in flight.
 *
 * @param {{limit?: number}} [options]
 */
function createAskBudget({ limit = ASK_MODEL_LIMIT } = {}) {
  const max = Math.max(1, Math.floor(Number(limit) || ASK_MODEL_LIMIT));
  let used = 0;
  return {
    limit: max,
    take() {
      if (used >= max) return { ok: false, left: 0 };
      used += 1;
      return { ok: true, left: max - used };
    },
    reset() {
      used = 0;
    },
    left() {
      return max - used;
    },
  };
}

/**
 * The provider ids the user ticked in Settings, read from prefs.json.
 *
 * `null` (nothing saved) means every provider with a key. Anything saved is kept
 * only when it is a short plain id, so a hand-edited prefs file cannot push odd
 * strings into the tool.
 *
 * @param {unknown} raw
 * @returns {string[] | null}
 */
function cleanAskModelList(raw) {
  if (!Array.isArray(raw)) return null;
  const ids = [];
  for (const value of raw.slice(0, 64)) {
    if (typeof value !== 'string') continue;
    const id = value.trim();
    if (/^[a-z0-9]{1,32}$/.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

module.exports = { ASK_MODEL_LIMIT, ASK_MODEL_TIMEOUT_MS, askableProviders, createAskBudget, cleanAskModelList };
