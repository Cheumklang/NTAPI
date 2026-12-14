/**
 * The in-chat helper, run for real through the SDK against a fake model server:
 * the main agent keeps working while the helper edits a file, a turn that skips
 * the report is reminded, and a refused approval stops the helper's write.
 *
 * Run from app/:   node scripts/selftest-helper-agent.js
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createHelpers, reportMessage, requestMessage, HELPER_TOOL_NAMES } = require('../src/helper-agent');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const call = (name, args) => ({ tool: name, args });
const order = [];
let script = {};

/* One OpenAI-style streaming reply per request, taken from the script of that model. */
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
    const sent = JSON.parse(body);
    const next = script[sent.model].shift() || { text: 'nothing left' };
    order.push(`${sent.model}:${next.tool || 'say'}`);
    if (next.wait) await new Promise((r) => setTimeout(r, next.wait));
    const delta = next.tool
      ? { tool_calls: [{ index: 0, id: `c${order.length}`, type: 'function', function: { name: next.tool, arguments: JSON.stringify(next.args) } }] }
      : { content: next.text };
    const chunk = (d, finish = null) =>
      `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: sent.model, choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`${chunk({ role: 'assistant', ...delta })}${chunk({}, next.tool ? 'tool_calls' : 'stop')}data: [DONE]\n\n`);
  });
});

(async () => {
  const sdk = await import('@earendil-works/pi-coding-agent');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-helper-'));
  const cwd = path.join(root, 'work');
  const agentDir = path.join(root, 'agent');
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });
  const settingsManager = sdk.SettingsManager.inMemory({ packages: [], quietStartup: true }, { projectTrusted: true });

  const states = [];
  const tracked = [];
  let approve = true;

  async function chat() {
    let helpers = null;
    const holder = {
      name: 'holder',
      factory(pi) {
        helpers.extension.factory(pi);
      },
    };
    const services = await sdk.createAgentSessionServices({
      cwd,
      agentDir,
      settingsManager,
      resourceLoaderOptions: { noExtensions: true, noSkills: true, extensionFactories: [holder] },
    });
    const model = (id) => ({
      id,
      name: id,
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 64000,
      maxTokens: 2000,
    });
    services.modelRuntime.registerProvider('mock', {
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      apiKey: 'test-key',
      api: 'openai-completions',
      models: [model('boss'), model('worker')],
    });
    helpers = createHelpers({
      sdk,
      cwd,
      agentDir,
      settingsManager,
      modelRuntime: () => services.modelRuntime,
      providers: () => ['mock'],
      gates: [
        (pi) =>
          pi.on('tool_call', async (event) =>
            approve || event.toolName !== 'write' ? undefined : { block: true, reason: 'not approved' }
          ),
      ],
      trackFile: async (tool, args) => {
        tracked.push(args.path);
        return async () => tracked.push(`done ${args.path}`);
      },
      onState: (s) => states.push(s.state),
    });
    // The holder factory runs at session creation, after `helpers` exists.
    await services.resourceLoader.reload();
    const boss = (await services.modelRuntime.getAvailable()).find((m) => m.provider === 'mock' && m.id === 'boss');
    const { session } = await sdk.createAgentSessionFromServices({
      services,
      model: boss,
      sessionManager: sdk.SessionManager.inMemory(cwd),
      tools: ['read', 'write', ...HELPER_TOOL_NAMES],
    });
    await session.bindExtensions({ mode: 'print' });
    return { session, helpers };
  }

  const startWorker = call('helper_start', { provider: 'mock', model: 'worker', task: 'write b.txt' });
  const results = (session) =>
    session.messages.filter((m) => m.role === 'toolResult').map((m) => `${m.toolName}:${m.isError}:${m.content[0].text}`);

  // 1. Both work; the boss forgets the report once and is reminded.
  script = {
    boss: [startWorker, call('write', { path: 'a.txt', content: 'A' }), { text: 'done early' }, call('helper_result', { id: 'h1' }), { text: 'final' }],
    worker: [{ ...call('write', { path: 'b.txt', content: 'B' }), wait: 300 }, { text: 'wrote b.txt' }],
  };
  const first = await chat();
  await first.session.prompt('split this');
  const read = (f) => (fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f), 'utf8') : null);
  check('both files were written', read('a.txt') === 'A' && read('b.txt') === 'B', JSON.stringify(results(first.session)));
  check('the main agent worked while the helper was still busy', order.indexOf('boss:write') < order.lastIndexOf('worker:say'), order.join(' '));
  check(
    'a skipped report is asked for again and delivered',
    results(first.session).some((r) => r.startsWith('helper_result:false') && r.includes('wrote b.txt') && r.includes('Files it changed: b.txt')),
    JSON.stringify(results(first.session))
  );
  check('the helper change is tracked for review', tracked.join('|') === 'b.txt|done b.txt', tracked.join('|'));
  check('the chat row hears running then done', states[0] === 'running' && states.at(-1) === 'done', states.join(' '));

  // 2. A refused approval reaches the helper's own write.
  fs.rmSync(path.join(cwd, 'b.txt'));
  approve = false;
  script = {
    boss: [startWorker, call('helper_result', { id: 'h1' }), { text: 'final' }],
    worker: [call('write', { path: 'b.txt', content: 'B' }), { text: 'was refused' }],
  };
  const second = await chat();
  await second.session.prompt('again');
  check('a refused write does not happen', read('b.txt') === null);

  // 3. A provider the user did not allow is refused.
  script = { boss: [call('helper_start', { provider: 'free-pi', model: 'x', task: 't' }), { text: 'ok' }], worker: [] };
  const third = await chat();
  await third.session.prompt('use another');
  check('a provider that is not allowed is refused', results(third.session)[0]?.startsWith('helper_start:true'), results(third.session)[0]);

  // 4. Stop reaches a helper that is still working.
  approve = true;
  script = {
    boss: [startWorker, call('helper_result', { id: 'h1' }), { text: 'final' }],
    worker: [{ ...call('write', { path: 'b.txt', content: 'B' }), wait: 1500 }, { text: 'too late' }],
  };
  const fourth = await chat();
  setTimeout(() => fourth.helpers.abortAll(), 500);
  await fourth.session.prompt('then stop');
  check(
    'a stopped helper writes nothing and reports failure',
    read('b.txt') === null && results(fourth.session).some((r) => r.startsWith('helper_result:true')),
    JSON.stringify(results(fourth.session))
  );

  // 5. The person starts one with /helper: no model has to choose to.
  script = {
    boss: [{ text: 'own question' }, { text: 'read the report' }],
    worker: [{ ...call('write', { path: 'd.txt', content: 'D' }), wait: 600 }, { text: 'wrote d.txt' }],
  };
  const fifth = await chat();
  const run = await fifth.helpers.startDirect({ provider: 'mock', model: 'worker', task: 'write d.txt' });
  await fifth.session.prompt('something else');
  const outcome = await run.done;
  check('a new question does not stop a helper the person started', outcome.ok && read('d.txt') === 'D', JSON.stringify(outcome));
  const message = reportMessage(outcome);
  await fifth.session.sendCustomMessage(message, { triggerTurn: true, deliverAs: 'followUp' });
  const roles = fifth.session.messages.map((m) => m.role);
  check('the chat model reads the report and answers', roles.at(-2) === 'custom' && roles.at(-1) === 'assistant', roles.join(' '));
  check('the report is not counted as something the person said', roles.filter((r) => r === 'user').length === 1, roles.join(' '));
  check('the report carries the task and the changed file', message.content.includes('write d.txt') && message.details.files.join() === 'd.txt', message.content);
  const refusedStart = await fifth.helpers.startDirect({ provider: 'free-pi', model: 'x', task: 't' }).then(
    () => false,
    (err) => /No helper on/.test(err.message)
  );
  check('a provider that is not allowed cannot be started by hand either', refusedStart);
  script = { boss: [], worker: [{ text: 'slow', wait: 1500 }] };
  const slow = await fifth.helpers.startDirect({ provider: 'mock', model: 'worker', task: 'wait' });
  setTimeout(() => fifth.helpers.stopDirect(slow.id), 300);
  const stopped = await slow.done;
  check('its Stop button stops it', !stopped.ok && stopped.stopped, JSON.stringify(stopped));
  // No task typed: the chat's model is told who it manages, and it writes the task.
  script = { boss: [call('helper_start', { provider: 'mock', model: 'worker', task: 'from the manager' }), call('helper_result', { id: 'h3' }), { text: 'managed' }], worker: [{ text: 'did it' }] };
  const ask = requestMessage('mock', 'worker');
  await fifth.session.sendCustomMessage(ask, { triggerTurn: true, deliverAs: 'followUp' });
  check(
    'with no task the chat model manages the helper',
    ask.content.includes('provider "mock", model "worker"') && fifth.session.messages.at(-1).content[0].text === 'managed' && results(fifth.session).some((r) => r.includes('did it')),
    JSON.stringify(results(fifth.session))
  );
  fifth.session.dispose();

  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const bridge = src('ntapi-bridge.js');
  check('the helper asks for approval like the main agent', /approvalGate\(pi, ''\)/.test(bridge) && /approvalGate\(pi, 'ผู้ช่วย · '\)/.test(bridge));
  check('the Stop button stops helpers', (src('main.js').match(/tab\.handle\.abortHelpers\?\.\(\);/g) || []).length === 2);
  check('a second approval waits instead of replacing the first', /if \(pendingApprovalId\) \{\s*approvalQueue\.push/.test(src('renderer/app.js')));

  for (const c of [first, second, third, fourth]) c.session.dispose();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall helper checks passed');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
