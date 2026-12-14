'use strict';

/**
 * The picker lists only models this app can actually work with.
 *
 * Every turn carries the system prompt and the tools (about 16k tokens) and
 * expects tool calls, so a model without tools or with a small window answers
 * with nothing or an error. Some look fine in a catalog and still refuse at run
 * time; those are remembered for a week. Refreshing the list does not bring
 * them back: seeing a model that just failed reappear is the confusing part.
 */
const fs = require('node:fs');

const MIN_CONTEXT = 30000;
const REMEMBER_MS = 7 * 24 * 60 * 60 * 1000;

/** Refusals that will repeat on every turn. A spent quota is not one of them. */
const BROKEN_RE =
  /not allowed to access|does not have config|enable-auto-tool-choice|model agreement|does not support (?:tools|function)|no endpoints found that support tool use|model[_ ](?:has been )?decommissioned/i;

/** Tested end to end with tools on a free account (2026-12-14). Listed first. */
const RECOMMENDED = new Set([
  'cloudflare||@cf/openai/gpt-oss-120b',
  'cloudflare||@cf/meta/llama-4-scout-17b-16e-instruct',
  'cloudflare||@cf/qwen/qwen3.8-27b',
]);

/** What the catalog itself says. Unknown is not a reason to hide. */
function catalogSaysUnusable(model) {
  if (!model) return false;
  if (model.functionCalling === false || model.capabilities?.tools === false) return true;
  const window = Number(model.contextWindow);
  return window > 0 && window < MIN_CONTEXT;
}

function loadBroken(file, now = Date.now()) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return new Map(Object.entries(saved).filter(([, at]) => now - at < REMEMBER_MS));
  } catch {
    return new Map();
  }
}

function saveBroken(file, broken) {
  if (!file) return;
  try {
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(broken)));
  } catch {}
}

/**
 * Drop the rows that cannot work and put the recommended ones first within their
 * provider. `keep` names providers that are never judged (the local model).
 */
function usableEntries(entries, catalogs, broken = new Map(), keep = []) {
  const bad = new Set(broken.keys());
  for (const [provider, models] of Object.entries(catalogs || {})) {
    for (const m of models || []) if (m?.id && catalogSaysUnusable(m)) bad.add(`${provider}||${m.id}`);
  }
  const rows = (entries || [])
    .filter((e) => keep.includes(e.provider) || !bad.has(`${e.provider}||${e.id}`))
    .map((e) => (RECOMMENDED.has(`${e.provider}||${e.id}`) ? { ...e, recommended: true } : e));
  const order = new Map();
  for (const e of rows) if (!order.has(e.provider)) order.set(e.provider, order.size);
  return rows.sort(
    (a, b) => order.get(a.provider) - order.get(b.provider) || Number(!!b.recommended) - Number(!!a.recommended)
  );
}

module.exports = { MIN_CONTEXT, BROKEN_RE, catalogSaysUnusable, loadBroken, saveBroken, usableEntries };
