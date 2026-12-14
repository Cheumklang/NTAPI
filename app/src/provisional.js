'use strict';

const { catalogCapabilities } = require('./model-vision');

/**
 * A catalog row for an id the hand list does not name yet.
 *
 * `/models` says an id exists. It does not say how big the window is, what it
 * costs, or whether it reads a picture. A provisional row therefore takes the
 * provider's floor, carries no price, and is text-only unless the provider
 * passes a `vision` test: a wrong `vision: true` sends an image the endpoint
 * refuses and kills the turn mid-flight, while a wrong `vision: false` only
 * means pictures wait for the next release.
 *
 * The cap matters for a provider whose catalog runs to hundreds of ids
 * (NVIDIA): the picker must not bury the rows someone actually chose. `sort` is
 * off for a provider that hands its ids newest-first, where alphabetical order
 * would let the cap eat the new rows.
 */
const MAX_PROVISIONAL = 20;

function provisionalRows({
  live,
  known,
  rows = [],
  contextWindow,
  maxTokens,
  vision = () => false,
  accept = () => true,
  limit = MAX_PROVISIONAL,
  sort = true,
} = {}) {
  const named = new Set(known || []);
  const out = [];
  const ids = [...(live || [])].map(String);
  for (const id of sort ? ids.sort() : ids) {
    if (!id || named.has(id) || !accept(id)) continue;
    named.add(id);
    if (out.length >= limit) break;
    const listed = (rows || []).find((row) => row && row.id === id) || {};
    // Providers that publish a window do so under different names.
    const ctx = Number(
      listed.context_window ??
        listed.context_length ??
        listed.max_context_length ??
        listed.inputTokenLimit
    );
    const cap = Number(
      listed.max_output_tokens ?? listed.max_completion_tokens ?? listed.outputTokenLimit
    );
    const capabilities = catalogCapabilities(listed);
    out.push({
      id,
      name: id,
      contextWindow: Number.isFinite(ctx) && ctx > 0 ? ctx : contextWindow,
      maxTokens: Number.isFinite(cap) && cap > 0 ? cap : maxTokens,
      vision: Boolean(vision(id)),
      ...(capabilities.tools || capabilities.reasoning ? { capabilities } : {}),
      cost: null,
    });
  }
  return out;
}

module.exports = { provisionalRows, MAX_PROVISIONAL };
