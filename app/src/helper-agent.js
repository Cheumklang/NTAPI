/**
 * A helper agent inside the same chat: `helper_start` hands a task to another
 * provider's model and returns at once, so the main agent keeps working;
 * `helper_result` waits for the report.
 *
 * The person can set a helper in the app's picker (`chosen`). Each question then
 * carries a hidden note that makes the chat's model its manager, so one message
 * is enough to give the work to both.
 *
 * The helper is a second SDK session held in memory. It can read and change
 * files, and every change goes through the same gates as the main agent's
 * (passed in as `gates`). It has no helper tools of its own.
 */
'use strict';

const HELPER_TOOLS = ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'];
const HELPER_TOOL_NAMES = ['helper_start', 'helper_result'];
const HELPER_MAX_RUNNING = 2;
const HELPER_MAX_PER_QUESTION = 4;
const HELPER_TIMEOUT_MS = 10 * 60 * 1000;
const HELPER_REPORT_CHARS = 20000;

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content || [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

/** Hidden from the chat, and not a user message: the permission gate counts only what the person typed. */
function chosenNote(provider, model) {
  return {
    customType: 'ntapi.helper-chosen',
    content:
      '[The user set a helper in the app. This is not a message from the user.]\n' +
      `Helper: provider "${provider}", model "${model}". For the request above: if it is work (more than a greeting ` +
      'or a quick question), you are the manager. Split it, give the helper its part with helper_start (exactly that ' +
      'provider and model, with a complete task written by you), do your own part meanwhile without touching its ' +
      'files, then call helper_result and report both. If there is nothing to split, give the helper the whole job ' +
      'and check its result. A greeting or a quick question you just answer, without the helper.',
    display: false,
  };
}

/**
 * @param {object} deps
 * @param {() => object} deps.modelRuntime the main session's model runtime (created after this)
 * @param {() => string[]} deps.providers  provider ids a helper may use right now
 * @param {Function[]} deps.gates          extension factories every helper call passes through
 * @param {(toolName, args) => Promise<Function|null>} [deps.trackFile]  before a file change; returns "done"
 * @param {(state) => void} [deps.onState] { callId, state: 'running'|'done'|'failed', step }
 */
function createHelpers({
  sdk,
  cwd,
  agentDir,
  settingsManager,
  modelRuntime,
  providers,
  gates = [],
  trackFile = null,
  chosen = () => null,
  onState = () => {},
  timeoutMs = HELPER_TIMEOUT_MS,
}) {
  const helpers = new Map();
  let started = 0;
  let serial = 0;

  const abortOne = (helper) => {
    helper.stopped = true;
    helper.session?.abort().catch(() => {});
  };
  const abortAll = () => {
    for (const helper of helpers.values()) if (helper.running) abortOne(helper);
  };

  function watch(helper) {
    return (pi) => {
      // After the gates, so only a call that will really run is backed up.
      pi.on('tool_call', async (event) => {
        const args = event.input || {};
        onState({ callId: helper.callId, state: 'running', step: [event.toolName, args.path || ''].join(' ').trim() });
        if (event.toolName !== 'write' && event.toolName !== 'edit') return undefined;
        const done = trackFile ? await trackFile(event.toolName, args) : null;
        helper.pending.set(event.toolCallId, { path: args.path, done });
        return undefined;
      });
      pi.on('tool_result', async (event) => {
        const change = helper.pending.get(event.toolCallId);
        if (!change) return undefined;
        helper.pending.delete(event.toolCallId);
        if (event.isError) return undefined;
        helper.files.add(change.path);
        if (change.done) await change.done();
        return undefined;
      });
    };
  }

  async function run(helper, model, task) {
    const runtime = modelRuntime();
    const resourceLoader = new sdk.DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories: [
        ...gates.map((factory, i) => ({ name: `ntapi-helper-gate-${i}`, factory })),
        { name: 'ntapi-helper-watch', factory: watch(helper) },
      ],
    });
    await resourceLoader.reload();
    const { session } = await sdk.createAgentSession({
      cwd,
      agentDir,
      modelRuntime: runtime,
      model,
      settingsManager,
      resourceLoader,
      sessionManager: sdk.SessionManager.inMemory(cwd),
      tools: HELPER_TOOLS,
    });
    helper.session = session;
    const timer = setTimeout(() => abortOne(helper), timeoutMs);
    timer.unref?.();
    try {
      await session.bindExtensions({ mode: 'print' });
      if (helper.stopped) throw new Error('the helper was stopped');
      await session.prompt(
        'You are a helper for another agent working in this same folder. Do only the task below, then reply ' +
          'with a short report: what you did, which files you changed, and anything you could not do.\n\n' +
          task
      );
      const last = [...session.messages].reverse().find((m) => m.role === 'assistant');
      if (helper.stopped || last?.stopReason === 'aborted') throw new Error('the helper was stopped');
      if (last?.stopReason === 'error') throw new Error(last.errorMessage || 'the provider returned an error');
      return textOf(last?.content) || '(the helper finished without a report)';
    } finally {
      clearTimeout(timer);
      session.dispose();
    }
  }

  const extension = {
    name: 'ntapi-helper',
    factory(pi) {
      pi.on('before_agent_start', async () => {
        abortAll();
        helpers.clear();
        started = 0;
        const pick = chosen();
        if (!pick || !providers().includes(pick.provider)) return undefined;
        const served = await modelRuntime().getAvailable();
        // A model that has left the list is skipped, not sent to fail.
        if (!served.some((m) => m.provider === pick.provider && m.id === pick.id)) return undefined;
        return { message: chosenNote(pick.provider, pick.id) };
      });
      // A turn that would end with a report still unread gets one reminder.
      pi.on('message_end', (event) => {
        if (event.message?.role !== 'assistant' || event.message.stopReason !== 'stop') return;
        const unread = [...helpers.values()].filter((h) => !h.collected && !h.reminded && !h.stopped);
        if (!unread.length) return;
        for (const h of unread) h.reminded = true;
        pi.sendMessage(
          {
            customType: 'ntapi-helper-reminder',
            content: `You have not read the report of helper ${unread.map((h) => h.id).join(', ')}. Call helper_result now, then answer the user.`,
            display: false,
          },
          { deliverAs: 'followUp' }
        );
      });

      pi.registerTool({
        name: 'helper_start',
        label: 'Start A Helper',
        description:
          'Hand one self-contained task to a helper agent running another provider model in this same folder. ' +
          'It can read, search, edit and run commands, asking the user for approval as you do. This returns at once: ' +
          'keep doing your own part, then call helper_result before you answer. Never edit a file you gave to a helper. ' +
          `The helper knows only what the task says. At most ${HELPER_MAX_RUNNING} at a time, ${HELPER_MAX_PER_QUESTION} per user question. ` +
          'Use it only when the user asked for work to be delegated or split. To list a provider\'s model ids, pass model "?".',
        promptSnippet: 'Delegate a task to a helper agent that works while you do',
        parameters: {
          type: 'object',
          properties: {
            provider: { type: 'string', description: 'Provider id, for example google, deepseek or openrouter' },
            model: { type: 'string', description: 'A model id that provider serves, or "?" to list them' },
            task: { type: 'string', description: 'The whole task, with the file names and facts it needs' },
          },
          required: ['provider', 'model', 'task'],
        },
        async execute(callId, params) {
          const provider = String(params?.provider || '');
          const open = providers();
          if (!open.includes(provider)) {
            throw new Error(`No helper on "${provider}". Providers the user allows: ${open.join(', ') || 'none'}.`);
          }
          const served = (await modelRuntime().getAvailable()).filter((m) => m.provider === provider);
          const model = served.find((m) => m.id === params?.model);
          if (!model) {
            const ids = served.map((m) => m.id).slice(0, 40).join(', ');
            throw new Error(`Pick one of ${provider}'s models: ${ids || 'none available'}.`);
          }
          if ([...helpers.values()].filter((h) => h.running).length >= HELPER_MAX_RUNNING) {
            throw new Error('Too many helpers are running. Read one with helper_result first.');
          }
          if (started >= HELPER_MAX_PER_QUESTION) throw new Error('No more helpers for this question.');
          started += 1;
          serial += 1;
          const helper = { id: `h${serial}`, callId, running: true, files: new Set(), pending: new Map() };
          helpers.set(helper.id, helper);
          onState({ callId, state: 'running', step: '' });
          helper.done = run(helper, model, String(params?.task || ''))
            .then(
              (report) => ({ ok: true, report }),
              (err) => ({ ok: false, report: err instanceof Error ? err.message : String(err) })
            )
            .then((result) => {
              helper.running = false;
              onState({ callId, state: result.ok ? 'done' : 'failed', step: '' });
              return result;
            });
          return {
            content: [
              { type: 'text', text: `Helper ${helper.id} started on ${provider}/${model.id}. Do your own part now, then call helper_result with id ${helper.id}.` },
            ],
            details: { helper: helper.id },
          };
        },
      });

      pi.registerTool({
        name: 'helper_result',
        label: 'Read A Helper Report',
        description: 'Wait for a helper started with helper_start and read its report.',
        promptSnippet: "Wait for a helper's report",
        parameters: {
          type: 'object',
          properties: { id: { type: 'string', description: 'The helper id from helper_start' } },
          required: ['id'],
        },
        async execute(_callId, params, signal) {
          const helper = helpers.get(String(params?.id || ''));
          if (!helper) throw new Error('No helper has that id in this question.');
          const stop = () => abortOne(helper);
          signal?.addEventListener('abort', stop, { once: true });
          const result = await helper.done;
          signal?.removeEventListener('abort', stop);
          helper.collected = true;
          const changed = helper.files.size ? `\n\nFiles it changed: ${[...helper.files].join(', ')}` : '';
          const report = result.report.slice(0, HELPER_REPORT_CHARS) + changed;
          if (!result.ok) throw new Error(`Helper ${helper.id} failed: ${report}`);
          return {
            content: [{ type: 'text', text: `Helper ${helper.id} reports:\n${report}` }],
            details: { helper: helper.id },
          };
        },
      });
    },
  };

  return { extension, abortAll, providers };
}

module.exports = { createHelpers, HELPER_TOOLS, HELPER_TOOL_NAMES, HELPER_MAX_RUNNING };
