'use strict';

/** How a reminder starts; the chat hides it, since it is a note to the model. */
const REMINDER_PREFIX = "[Plan reminder: ";

/** A tool result's content without the reminder, for drawing in the chat. */
function withoutTodoReminder(content) {
  if (!Array.isArray(content)) return content;
  return content.filter((c) => !(c && c.type === 'text' && typeof c.text === 'string' && c.text.startsWith(REMINDER_PREFIX)));
}

/**
 * Keeps the plan panel moving.
 *
 * Models write the plan once and tick it all at the very end: one session set
 * it at its 7th tool call and touched it next at its 60th, so the panel above
 * the composer sat frozen on step one while the work went on (2026-11-29). The
 * app redraws on every `todo` call; the model simply was not making them.
 *
 * After `every` tool results in a row with steps still open and no `todo` call,
 * the next result gets a one-line reminder appended. Works the same for every
 * provider, since it rides on the tool result rather than on a system prompt.
 */
function createTodoNudger({ every = 4 } = {}) {
  let since = 0;

  function reminder(items) {
    const current = items.find((it) => it.status === 'in_progress');
    return (
      `${REMINDER_PREFIX}the user's plan panel still shows ` +
      (current ? `"${current.text}" as the current step` : 'no step in progress') +
      `. If a step is finished or a new one has started, call todo now with the full list (done / in_progress) before continuing.]`
    );
  }

  return {
    /** A new prompt from the user starts the count again. */
    reset() {
      since = 0;
    },
    /**
     * Returns the changed result (`{ content }`, plus `structuredContent` when the
     * tool had one) when a reminder is due, otherwise undefined.
     */
    onToolResult(event, items) {
      if (!event || event.parentToolCallId) return undefined;
      if (event.toolName === 'todo') {
        since = 0;
        return undefined;
      }
      const list = Array.isArray(items) ? items : [];
      if (!list.some((it) => it && it.status !== 'done')) {
        since = 0;
        return undefined;
      }
      since += 1;
      if (since < every) return undefined;
      since = 0;
      const content = [...(Array.isArray(event.content) ? event.content : []), { type: 'text', text: reminder(list) }];
      return event.structuredContent === undefined ? { content } : { content, structuredContent: event.structuredContent };
    },
  };
}

module.exports = { createTodoNudger, withoutTodoReminder, REMINDER_PREFIX };
