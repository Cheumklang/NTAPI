'use strict';

/**
 * Which models a saved key can actually call.
 *
 * A provider's model list says a model exists, not that this key may use it: a
 * plan, a quota or a missing billing account can refuse one model and accept the
 * next. The person asks for a check, and each model then gets one small request
 * (`ping`, at most PROBE_MAX_TOKENS of answer). The result is kept per provider
 * and per key: a key that changes is a different key, so its old results are not
 * shown. The key itself is never written down, only a short fingerprint of it.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PROBE_MAX_TOKENS = 16;
// Two at a time: a free plan refuses a burst ("runs a limited number of requests at once").
const PROBE_CONCURRENCY = 2;
const PROBE_RETRY_WAITS_MS = [3000, 8000];
const RATE_LIMIT = /\b429\b|rate.?limit|too many requests|at once/i;
const PROBE_TIMEOUT_MS = 45 * 1000;
const ERROR_CHARS = 240;
const MASK = '••••';

/** A short, one-way mark of a key: enough to tell two keys apart, not to recover one. */
function fingerprint(key) {
  const text = String(key || '');
  if (!text) return '';
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** The provider's words, with the key taken out and the length capped. */
function explain(message, key) {
  let text = String(message || 'unknown error');
  if (key) text = text.split(key).join(MASK);
  text = text.replace(/\s+/g, ' ').trim() || 'unknown error';
  return text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS)}…` : text;
}

/**
 * One request to one model. Usable means the model accepted the request and
 * answered, or was cut off by the small token cap: both prove the key works.
 * `error: 'timeout'` is kept as a code so the window can word it in its language.
 */
async function probeOne(runtime, model, { key = '', timeoutMs = PROBE_TIMEOUT_MS, now = Date.now } = {}) {
  const at = now();
  const controller = new AbortController();
  const context = { messages: [{ role: 'user', content: 'ping', timestamp: at }] };
  // The clock is ours, not the provider's: a request that ignores its abort signal
  // still ends here, so the check never waits forever.
  let timer = null;
  const expired = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ timedOut: true });
    }, timeoutMs);
  });
  try {
    const msg = await Promise.race([
      runtime.completeSimple(model, context, { maxTokens: PROBE_MAX_TOKENS, signal: controller.signal }),
      expired,
    ]);
    if (msg?.timedOut) return { ok: false, at, error: 'timeout' };
    if (msg?.stopReason === 'error' || msg?.errorMessage) {
      return { ok: false, at, error: explain(msg.errorMessage || 'the provider returned an error', key) };
    }
    return { ok: true, at };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, at, error: 'timeout' };
    return { ok: false, at, error: explain(err instanceof Error ? err.message : err, key) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Every model in `models`, a few at a time. `keyFor(provider)` gives the key that
 * model is called with; `onResult` is told each result as it lands.
 */
async function runProbes({
  runtime,
  models,
  keyFor,
  concurrency = PROBE_CONCURRENCY,
  retryWaitsMs = PROBE_RETRY_WAITS_MS,
  timeoutMs,
  now,
  onResult,
  onProgress,
}) {
  const queue = [...models];
  const rows = [];
  // Providers with a request in flight right now, so the screen can name them.
  const active = new Map();
  const report = () => {
    if (!onProgress) return;
    onProgress({
      total: models.length,
      done: rows.length,
      active: [...active.keys()],
      last: rows.length ? { provider: rows[rows.length - 1].provider, id: rows[rows.length - 1].id, ok: rows[rows.length - 1].ok } : null,
    });
  };
  async function worker() {
    while (queue.length) {
      const model = queue.shift();
      const key = keyFor(model.provider) || '';
      active.set(model.provider, (active.get(model.provider) || 0) + 1);
      report();
      let result = await probeOne(runtime, model, { key, timeoutMs, now });
      // A free plan caps how many requests run at once: wait and ask again, not "no".
      for (const wait of retryWaitsMs) {
        if (result.ok || !RATE_LIMIT.test(result.error || '')) break;
        await new Promise((resolve) => setTimeout(resolve, wait));
        result = await probeOne(runtime, model, { key, timeoutMs, now });
      }
      const left = active.get(model.provider) - 1;
      if (left > 0) active.set(model.provider, left);
      else active.delete(model.provider);
      const row = { provider: model.provider, id: model.id, fp: fingerprint(key), ...result };
      rows.push(row);
      if (onResult) onResult(row);
      report();
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker());
  await Promise.all(workers);
  return rows;
}

/**
 * Results kept on disk, one file under the data folder. A provider's results are
 * replaced as a whole when a new key is tested, and `status` only returns those
 * made with the key saved now.
 */
function createProbeStore(file) {
  let data = null;

  function load() {
    if (data) return data;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      data = {};
    }
    return data;
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(load(), null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    /** Keep the rows from one run. A provider tested with a new key starts over. */
    record(rows) {
      const all = load();
      for (const row of rows) {
        const entry = all[row.provider] && all[row.provider].fp === row.fp ? all[row.provider] : { fp: row.fp, models: {} };
        entry.models[row.id] = row.ok ? { ok: true, at: row.at } : { ok: false, at: row.at, error: row.error };
        all[row.provider] = entry;
      }
      try {
        save();
      } catch (err) {
        console.log('[model-probe] could not save results:', err instanceof Error ? err.message : err);
      }
    },
    /**
     * `{ "provider||id": { ok, at, error? } }` for the keys saved now. Results made
     * with a key that has since changed are left out.
     */
    status(keyFor) {
      const out = {};
      for (const [provider, entry] of Object.entries(load())) {
        // An empty fingerprint is a result saved with no key: it matches every missing key, so it is never shown.
        const now = fingerprint(keyFor(provider));
        if (!entry || !now || entry.fp !== now) continue;
        for (const [id, result] of Object.entries(entry.models || {})) {
          out[`${provider}||${id}`] = result;
        }
      }
      return out;
    },
  };
}

module.exports = {
  PROBE_MAX_TOKENS,
  PROBE_CONCURRENCY,
  PROBE_TIMEOUT_MS,
  fingerprint,
  explain,
  probeOne,
  runProbes,
  createProbeStore,
};
