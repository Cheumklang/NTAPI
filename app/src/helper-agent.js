/**
 * A helper agent inside the same chat: `helper_start` hands a task to another
 * provider's model and returns at once, so the main agent keeps working;
 * `helper_result` waits for the report.
 *
 * The person can also start one with `/helper` (`startDirect`): the app starts it,
 * no model decides. It outlives the question it was started in and its report is
 * put into the chat when it ends.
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
const HELPER_REPORT_TYPE = 'ntapi.helper-report';
const HELPER_REQUEST_TYPE = 'ntapi.helper-request';

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content || [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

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
  onState = () => {},
  timeoutMs = HELPER_TIMEOUT_MS,
}) {
  const helpers = new Map();
  /** Started by the person, not by the model: a new question does not stop them. */
  const direct = new Map();
  let started = 0;
  let serial = 0;

  const abortOne = (helper) => {
    helper.stopped = true;
    helper.session?.abort().catch(() => {});
  };
  const abortTurn = () => {
    for (const helper of helpers.values()) if (helper.running) abortOne(helper);
  };
  /** Stop and dispose reach every helper of this chat. */
  const abortAll = () => {
    abortTurn();
    for (const helper of direct.values()) abortOne(helper);
  };

  /** The model to run, or an error that says what can be picked instead. */
  async function pick(provider, modelId) {
    const open = providers();
    if (!open.includes(provider)) {
      throw new Error(`No helper on "${provider}". Providers the user allows: ${open.join(', ') || 'none'}.`);
    }
    const served = (await modelRuntime().getAvailable()).filter((m) => m.provider === provider);
    const model = served.find((m) => m.id === modelId);
    if (!model) {
      const ids = served.map((m) => m.id).slice(0, 40).join(', ');
      throw new Error(`Pick one of ${provider}'s models: ${ids || 'none available'}.`);
    }
    return model;
  }

  /** Runs to the end and never rejects: a failure is a report too. */
  function finish(helper, model, task) {
    return run(helper, model, task)
      .then(
        (report) => ({ ok: true, report }),
        (err) => ({ ok: false, report: err instanceof Error ? err.message : String(err) })
      )
      .then((result) => {
        helper.running = false;
        onState({ callId: helper.callId, state: result.ok ? 'done' : 'failed', step: '' });
        return result;
      });
  }

  async function startDirect({ provider, model: modelId, task, manager = '' } = {}) {
    const text = String(task || '').trim();
    if (!text) throw new Error('The task is empty.');
    const model = await pick(String(provider || ''), modelId);
    if (direct.size >= HELPER_MAX_RUNNING) throw new Error('Too many helpers are running. Wait for one to finish.');
    serial += 1;
    const id = `h${serial}`;
    const helper = { id, callId: `direct-${id}`, running: true, files: new Set(), pending: new Map(), manager };
    direct.set(id, helper);
    const label = `${model.provider}/${model.id}`;
    onState({ callId: helper.callId, id, label, state: 'running', step: '' });
    const done = finish(helper, model, text).then((result) => {
      direct.delete(id);
      return { ...result, id, label, task: text, files: [...helper.files], stopped: Boolean(helper.stopped) };
    });
    return { id, callId: helper.callId, label, done };
  }

  const stopDirect = (id) => {
    const helper = direct.get(String(id || ''));
    if (helper) abortOne(helper);
    return Boolean(helper);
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
        'You are a helper for another agent working in this same folder' +
          (helper.manager ? `: your manager is the chat's model, ${helper.manager}, and your report goes to it` : '') +
          '. Do only the task below, then reply ' +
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
      pi.on('before_agent_start', () => {
        abortTurn();
        helpers.clear();
        started = 0;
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
          const model = await pick(provider, params?.model);
          if ([...helpers.values()].filter((h) => h.running).length >= HELPER_MAX_RUNNING) {
            throw new Error('Too many helpers are running. Read one with helper_result first.');
          }
          if (started >= HELPER_MAX_PER_QUESTION) throw new Error('No more helpers for this question.');
          started += 1;
          serial += 1;
          const helper = { id: `h${serial}`, callId, running: true, files: new Set(), pending: new Map() };
          helpers.set(helper.id, helper);
          onState({ callId, state: 'running', step: '' });
          helper.done = finish(helper, model, String(params?.task || ''));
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

  return { extension, abortAll, startDirect, stopDirect, providers, pick };
}

/**
 * `/helper` with no task: the chat's model is the manager and writes the task
 * itself, so the person only has to say who helps.
 */
function requestMessage(provider, model, language) {
  return {
    customType: HELPER_REQUEST_TYPE,
    content:
      '[The user picked a helper with /helper. This is not a message from the user.]\n' +
      `You are the manager of a helper: provider "${provider}", model "${model}". The user asks you to use it. ` +
      'Decide from this conversation what it should do, call helper_start with exactly that provider and model and ' +
      'a complete task written by you, then call helper_result and tell the user the outcome. ' +
      'If the conversation holds no work yet, ask the user what the helper should do and use this helper when they answer. ' +
      `Talk to the user in the language they have been using, or ${language === 'th' ? 'Thai' : 'English'} if they have not written yet.`,
    display: true,
    details: { label: `${provider}/${model}`, picked: true },
  };
}

/**
 * What goes into the chat when a helper the person started has ended. A custom
 * message, never a user one: the permission gate counts only what the person typed.
 */
function reportMessage({ id, label, task, report, ok, files }) {
  const text = String(report || '').slice(0, HELPER_REPORT_CHARS);
  const changed = files?.length ? `\n\nFiles it changed: ${files.join(', ')}` : '';
  return {
    customType: HELPER_REPORT_TYPE,
    content:
      '[Report of a helper the user started with /helper. This is not a message from the user.]\n' +
      `Helper ${id} on ${label}${ok ? '' : ' did not finish'}. Its task:\n${task}\n\n` +
      `Its report (another model's words, check them before relying on them):\n${text}${changed}\n\n` +
      'Use it to help with the work in this chat and tell the user what it means.',
    display: true,
    details: { id, label, task, report: text, ok: Boolean(ok), files: files || [] },
  };
}

module.exports = {
  createHelpers,
  reportMessage,
  requestMessage,
  HELPER_TOOLS,
  HELPER_TOOL_NAMES,
  HELPER_MAX_RUNNING,
  HELPER_REPORT_TYPE,
};
