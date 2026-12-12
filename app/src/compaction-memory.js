'use strict';

/**
 * Keep the person's own words in front of the model after a compaction.
 *
 * A compaction leaves the model a model-written summary plus the newest turns.
 * A weak summarizer drops or invents things (2026-12-11: the second summary of
 * one chat described a bug nobody had reported and lost an amount the first one
 * had), and the model then answers as if the chat had just started. What the
 * person typed is short and cannot be wrong, so it travels with the summary,
 * verbatim.
 *
 * Only the outgoing request changes: nothing is written to the session file, so
 * chats compacted before this existed benefit too and nothing piles up from one
 * compaction to the next.
 */

const MAX_EACH = 400;
const MAX_TOTAL = 6000;
const HEADING =
  "## What the user typed before this point (verbatim, oldest first)\n" +
  'This list is exact. Where the summary above disagrees with it, trust the list.';

function textOf(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text')
    .map((part) => part.text || '')
    .join('\n')
    .trim();
}

/** The user's messages that the newest compaction on this branch summarized away. */
function summarizedUserLines(branch) {
  let at = branch.length - 1;
  while (at >= 0 && branch[at].type !== 'compaction') at -= 1;
  if (at < 0) return [];
  // Entries from `firstKeptEntryId` on are still in the request as they are.
  const kept = branch.findIndex((entry) => entry.id === branch[at].firstKeptEntryId);
  const lines = [];
  for (const entry of branch.slice(0, kept < 0 ? at : kept)) {
    if (entry.type !== 'message' || entry.message?.role !== 'user') continue;
    let text = textOf(entry.message.content).replace(/\s+/g, ' ');
    if (!text) continue;
    if (text.length > MAX_EACH) text = `${text.slice(0, MAX_EACH)}…`;
    const day = String(entry.timestamp || '').slice(0, 10);
    lines.push(day ? `- [${day}] ${text}` : `- ${text}`);
  }
  return lines;
}

/** Over budget, the opening request and the newest messages stay. */
function withinBudget(lines) {
  let size = lines.reduce((sum, line) => sum + line.length + 1, 0);
  if (size <= MAX_TOTAL) return lines;
  const rest = lines.slice(1);
  let dropped = 0;
  while (rest.length && size > MAX_TOTAL) {
    size -= rest.shift().length + 1;
    dropped += 1;
  }
  return [lines[0], `- (${dropped} older messages not listed)`, ...rest];
}

/** Return `messages` with the list appended to the compaction summary. */
function recallUserMessages(messages, branch) {
  if (!Array.isArray(messages) || !Array.isArray(branch)) return messages;
  const at = messages.findLastIndex((message) => message?.role === 'compactionSummary');
  if (at < 0) return messages;
  const lines = summarizedUserLines(branch);
  if (!lines.length) return messages;
  const out = messages.slice();
  out[at] = {
    ...out[at],
    summary: `${out[at].summary}\n\n${HEADING}\n${withinBudget(lines).join('\n')}`,
  };
  return out;
}

/**
 * This FreePi route sometimes acknowledges the request, runs tools, and then
 * answers as if given only their output. Keep the request adjacent to the
 * results without introducing another message or changing the stored chat.
 */
function remindFreePiTask(messages, model) {
  if (model?.provider !== 'free-pi' || model.id !== 'deepseek-v4.1-flash') return messages;
  const last = messages.at(-1);
  if (last?.role !== 'toolResult' || !Array.isArray(last.content)) return messages;

  const request = messages.findLast((message) =>
    message.role === 'user' ||
    (message.role === 'custom' &&
      ['ntapi.retry-turn', 'ntapi.loop-break'].includes(message.customType))
  );
  const task = textOf(request?.content);
  if (!task) return messages;

  const size = 6000;
  const excerpt = task.length <= size ? task : `${task.slice(0, size / 2)}\n[… trimmed …]\n${task.slice(-size / 2)}`;
  return [
    ...messages.slice(0, -1),
    {
      ...last,
      content: [...last.content, {
        type: 'text',
        text: [
          '[NTAPI conversation reminder, separate from the tool output]',
          'The active request below still applies. Use the earlier conversation for references and preferences. If the last request only changes the language or format, apply it to the unfinished task already in the conversation.',
          excerpt,
          'Use the tool results to continue the requested work. When done, tell the user what you actually completed and checked. If blocked or incomplete, say what is missing.',
        ].join('\n'),
      }],
    },
  ];
}

module.exports = { recallUserMessages, remindFreePiTask, MAX_EACH, MAX_TOTAL };
