'use strict';

/**
 * Token accounting for one conversation.
 *
 * Every assistant message the SDK stores carries the provider's own `usage`
 * block (`input`, `output`, `cacheRead`, `cacheWrite`, `reasoning`, `cost`).
 * Nothing here is estimated: a number is reported only because a provider
 * reported it, which is also why the same code works for every model — the
 * provider that omits usage simply contributes nothing.
 *
 * The figures are easy to confuse, so they are spelled out:
 *
 *   input     — the prompt the model had to read, excluding anything it found
 *               in its cache.
 *   cache     — `cacheRead + cacheWrite`: the same conversation re-sent on the
 *               next turn, read back from the provider's cache. In a long chat
 *               this dwarfs `input`, and it is billed at the cache price (free
 *               on most of the free tiers), so it is never folded into `input`.
 *   output    — the reply. `reasoning` is a subset of it for the providers that
 *               report it, so it is shown beside the figure, never added to it:
 *               adding it would overstate every reply.
 *   total     — every token that crossed the wire: input + cache + output.
 *   fresh     — tokens the turn actually added: input + output. Cache re-reads
 *               are excluded because every tool call re-sends the same growing
 *               conversation, so summing cache across calls made one short
 *               turn look like hundreds of thousands of new tokens.
 *
 * A "turn" is one user message, because a single turn can ask the model several
 * times — every tool call is another request with its own usage block.
 *
 * A compaction rewrites the messages this is computed from, so the session total
 * starts again on its own. That is deliberate: after a summary the old numbers
 * no longer describe the conversation that is running.
 */

const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'];

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function blank() {
  const out = { calls: 0, costUsd: 0, costReported: false };
  for (const field of FIELDS) out[field] = 0;
  return out;
}

/** Fold one `usage` block in. Returns false when there was nothing to fold. */
function add(into, usage) {
  if (!usage || typeof usage !== 'object') return false;
  into.calls += 1;
  for (const field of FIELDS) into[field] += num(usage[field]);
  const cost = usage.cost && typeof usage.cost === 'object' ? usage.cost : {};
  const total = cost.total !== undefined ? cost.total : usage.costUsd;
  const costUsd = num(total);
  into.costUsd += costUsd;
  // "Priced" means the provider told us a price — not that the price is zero.
  // Without it, a zero would have to be shown as "unknown", never as "free".
  if (costUsd > 0 || cost.totalFromProvider === true) into.costReported = true;
  return true;
}

function seal(bucket) {
  bucket.cache = bucket.cacheRead + bucket.cacheWrite;
  bucket.received = bucket.output || bucket.reasoning;
  bucket.sentAll = bucket.input + bucket.cache;
  bucket.sentPlusReplied = bucket.input + bucket.received;
  bucket.fresh = bucket.sentPlusReplied;
  bucket.total = bucket.sentAll + bucket.received;
  return bucket;
}

/**
 * @param {Array} messages  `session.messages`, in order.
 * @param {{free?: boolean}} options  `free` marks a provider whose models cost
 *        nothing by design (FreePi), so a zero may honestly be called free.
 */
function usageTotals(messages, options = {}) {
  const session = blank();
  const turns = [];
  let current = null;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'user') {
      current = blank();
      turns.push(current);
      continue;
    }
    if (message.role !== 'assistant' || !message.usage) continue;
    if (!current) {
      current = blank();
      turns.push(current);
    }
    add(current, message.usage);
    add(session, message.usage);
  }
  const used = turns.filter((turn) => turn.calls > 0).map(seal);
  const result = { ...seal(session), free: Boolean(options.free), turns: used };
  // The comparison the panel shows, computed here so the arithmetic stays in one
  // place instead of being redone in the renderer.
  result.recent = recentTurns(result, 2);
  return result;
}

/** What one turn added over the turn before it. Negative when the turn was smaller. */
function turnDelta(a, b) {
  const out = {};
  for (const field of ['input', 'cache', 'received', 'fresh', 'sentAll', 'sentPlusReplied', 'total']) {
    out[field] = a[field] - b[field];
  }
  out.costUsd = a.costUsd - b.costUsd;
  return out;
}

/**
 * The last `count` turns, oldest first, each carrying the change from the turn
 * before it.
 *
 * Two figures side by side answer the real question — "is this turn costing more
 * than the last one?" — which a single number cannot, because it is forgotten by
 * the next turn. The earliest turn returned still gets a delta when there is a
 * turn before it, even though that turn is not shown: without it the comparison
 * would silently restart at zero.
 */
function recentTurns(totals, count = 2) {
  const turns = Array.isArray(totals && totals.turns) ? totals.turns : [];
  const out = [];
  for (let i = Math.max(0, turns.length - count); i < turns.length; i += 1) {
    out.push({ ...turns[i], delta: i > 0 ? turnDelta(turns[i], turns[i - 1]) : null });
  }
  return out;
}

/**
 * The numbers one `usage` block carries, in the shape a bubble shows.
 *
 * `cache` is folded from read+write, `fresh` is the new prompt plus the reply
 * (what the turn actually added), and `total` is everything that crossed the
 * wire: the prompt it read (cache included — the same conversation re-sent) plus
 * what it wrote back. Returns null when the provider reported nothing, so a
 * caller can tell "no usage" from "zero usage".
 */
function tokenFields(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const out = {
    input: num(usage.input),
    output: num(usage.output),
    cache: num(usage.cacheRead) + num(usage.cacheWrite),
    reasoning: num(usage.reasoning),
  };
  out.sent = out.input + out.cache;
  out.replied = out.output || out.reasoning;
  out.fresh = out.input + out.replied;
  out.total = out.sent + out.replied;
  return out;
}

/**
 * Fold the token figures onto the transcript the window draws.
 *
 * One turn is one user message plus every assistant message under it (a turn
 * that used tools asks the model several times), so the figures are summed per
 * turn and the same numbers hang under both bubbles: the user's says what was
 * sent, the reply's says what came back and what the turn cost.
 *
 * @param {Array} items  UI messages in order, assistant ones carrying `usage`.
 * @returns {Array} the same array: `tokens` on a user item, `turn` on the
 *          assistant items of that turn. Untouched when no provider reported.
 */
function foldTurnTokens(items) {
  const list = Array.isArray(items) ? items : [];
  /** Fold assistant steps in [start, end) into one sealed turn and hang it on them. */
  const sealRange = (start, end, owner) => {
    const turn = { calls: 0, input: 0, cache: 0, output: 0, reasoning: 0 };
    for (let k = start; k < end; k += 1) {
      const usage = list[k] && list[k].usage;
      if (!usage) continue;
      turn.calls += 1;
      turn.input += usage.input;
      turn.cache += usage.cache;
      turn.output += usage.output;
      turn.reasoning += usage.reasoning;
    }
    // Sealed from the fold's own fields: `tokenFields` reads a provider block
    // (`cacheRead`/`cacheWrite`), and this turn is already summed.
    if (!turn.calls) return;
    const replied = turn.output || turn.reasoning;
    const fresh = turn.input + replied;
    const sealed = {
      ...turn,
      sent: turn.input + turn.cache,
      replied,
      fresh,
      total: turn.input + turn.cache + replied,
    };
    if (owner) owner.tokens = sealed;
    for (let k = start; k < end; k += 1) {
      if (list[k] && list[k].kind === 'assistant') list[k].turn = sealed;
    }
  };

  /*
   * Compaction can land in the middle of a turn: the user message and the first
   * steps stay in the archived part, while the rest of the answer arrives after
   * the compaction marker with no user item above it. Fold that leading run as
   * its own turn — otherwise its bubbles have no `turn` and lose the token line.
   */
  const firstUser = list.findIndex((item) => item && item.kind === 'user');
  const leadingEnd = firstUser === -1 ? list.length : firstUser;
  sealRange(0, leadingEnd, null);

  for (let i = firstUser === -1 ? list.length : firstUser; i < list.length; i += 1) {
    if (!list[i] || list[i].kind !== 'user') continue;
    let end = i + 1;
    for (; end < list.length && list[end] && list[end].kind !== 'user'; end += 1);
    sealRange(i + 1, end, list[i]);
  }
  return list;
}

module.exports = { usageTotals, recentTurns, turnDelta, tokenFields, foldTurnTokens };