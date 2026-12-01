'use strict';
// The plan panel only moves when the model calls `todo`; this reminds it to.
const { createTodoNudger, withoutTodoReminder } = require('../src/todo-nudge');

let failed = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`);
  if (!ok) failed += 1;
}

const open = [
  { text: 'Read the code', status: 'done' },
  { text: 'Fix the bug', status: 'in_progress' },
  { text: 'Run tests', status: 'pending' },
];
const allDone = open.map((it) => ({ ...it, status: 'done' }));
const result = (toolName = 'bash', extra = {}) => ({ toolName, content: [{ type: 'text', text: 'ok' }], ...extra });

const n = createTodoNudger({ every: 3 });
check('no reminder before the threshold', n.onToolResult(result(), open) === undefined && n.onToolResult(result(), open) === undefined);
const third = n.onToolResult(result(), open);
check('a reminder on the third call in a row', Boolean(third) && third.content.length === 2);
check('it keeps the tool output first', third.content[0].text === 'ok');
check('it names the current step', /"Fix the bug"/.test(third.content[1].text));
check('and asks for a todo call', /call todo/.test(third.content[1].text));
check('the count starts again after a reminder', n.onToolResult(result(), open) === undefined);

const m = createTodoNudger({ every: 2 });
m.onToolResult(result(), open);
check('a todo call resets the count', m.onToolResult(result('todo'), open) === undefined && m.onToolResult(result(), open) === undefined);
check('so the reminder waits again', Boolean(m.onToolResult(result(), open)));

const d = createTodoNudger({ every: 1 });
check('no reminder when every step is done', d.onToolResult(result(), allDone) === undefined);
check('no reminder when there is no plan', d.onToolResult(result(), []) === undefined);
check('nested calls do not count', d.onToolResult(result('bash', { parentToolCallId: 'x' }), open) === undefined);
const s = d.onToolResult(result('x', { structuredContent: { a: 1 } }), open);
check('structured output is kept', s && s.structuredContent && s.structuredContent.a === 1);

const r = createTodoNudger({ every: 2 });
r.onToolResult(result(), open);
r.reset();
check('a new user prompt resets the count', r.onToolResult(result(), open) === undefined);

const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/freepi-bridge.js'), 'utf8');
check('every session wires the nudger to tool results', /pi\.on\('tool_result', \(event\) => todoNudger\.onToolResult\(event, todoState\.items\)\)/.test(src));
check('the todo tool asks for updates step by step', /done the moment it is finished/.test(src));

const shown = withoutTodoReminder(third.content);
check('the chat hides the reminder', shown.length === 1 && shown[0].text === 'ok');
const mainSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/main.js'), 'utf8');
check('both chat paths strip it', (mainSrc.match(/withoutTodoReminder\(/g) || []).length >= 2);

if (failed) {
  console.log(`\n${failed} failure(s)`);
  process.exit(1);
}
console.log('\nPASS: the plan reminder');
