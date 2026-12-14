/**
 * One rule for every provider's model list: what the provider says about a model
 * wins; the hand-written table only fills what it does not say; when neither
 * knows, the app says so instead of guessing.
 */
'use strict';

const positive = (...values) => values.map(Number).find((n) => Number.isFinite(n) && n > 0);

/** The display name a catalog row carries, or '' when it only carries the id. */
function liveName(row) {
  const id = String(row?.id || '');
  for (const value of [row?.display_name, row?.displayName, row?.title, row?.label, row?.name]) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text && text !== id && !text.startsWith('models/')) return text;
  }
  return '';
}

function liveVision(row) {
  if (typeof row?.capabilities?.vision === 'boolean') return row.capabilities.vision;
  const inputs = row?.architecture?.input_modalities || row?.input_modalities || row?.modalities?.input;
  if (Array.isArray(inputs)) return inputs.includes('image');
  return typeof row?.vision === 'boolean' ? row.vision : undefined;
}

/** Only the facts this row really states, ready to spread over a table entry. */
function liveFacts(row) {
  const out = {};
  const name = liveName(row);
  if (name) out.name = name;
  const vision = liveVision(row);
  if (vision !== undefined) out.vision = vision;
  const contextWindow = positive(
    row?.context_window?.tokens,
    row?.context_window,
    row?.context_length,
    row?.max_context_length,
    row?.inputTokenLimit
  );
  if (contextWindow) out.contextWindow = contextWindow;
  const maxTokens = positive(row?.max_output_tokens, row?.max_completion_tokens, row?.outputTokenLimit);
  if (maxTokens) out.maxTokens = maxTokens;
  return out;
}

const withLive = (entry, row) => ({ ...entry, ...liveFacts(row) });

/**
 * Mark a list that did not come from the provider this time, so the refresh
 * button can say so. A copy: the hand tables themselves are never marked.
 */
function fallback(list, reason) {
  const out = list.slice();
  Object.defineProperty(out, 'stale', { value: String(reason || 'the provider did not answer'), enumerable: false });
  return out;
}

module.exports = { liveFacts, withLive, fallback };
