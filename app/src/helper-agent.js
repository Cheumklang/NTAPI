/**
 * A helper agent inside the same chat: `helper_start` hands a task to another
 * provider's model and returns at once, so the main agent keeps working;
 * `helper_result` waits for the report.
 *
 * The person can set a helper in the app's picker (`chosen`). Each question then
 * carries a hidden note that makes the chat's model its manager, so one message
 * is enough to give the work to both. With the picker off (`chosen` is null),
 * `helper_start` is refused: the chat model must do the work itself.
 *
 * The helper is a second SDK session held in memory. It can read and change
 * files, and every change goes through the same gates as the main agent's
 * (passed in as `gates`). It has no helper tools of its own.
 */
'use strict';

const path = require('node:path');

const HELPER_TOOLS = ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'];
const HELPER_TOOL_NAMES = ['helper_start', 'helper_result'];
const HELPER_MAX_RUNNING = 2;
const HELPER_MAX_PER_QUESTION = 4;
const HELPER_TIMEOUT_MS = 10 * 60 * 1000;
// A queued or rate-limited model can sit without a word; the chat must not wait on it.
const HELPER_IDLE_MS = 2 * 60 * 1000;
const HELPER_REPORT_CHARS = 20000;
// The chat's own ceiling. Some catalogs list hundreds of thousands, and a provider
// that bills up front then refuses the request on a small balance.
const HELPER_MAX_OUTPUT = 32768;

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
 * @param {(state) => void} [deps.onState] { callId, id, label, state: 'running'|'done'|'failed', tool, target, steps }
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
  idleMs = HELPER_IDLE_MS,
}) {
  const helpers = new Map();
  let started = 0;
  let serial = 0;

  /** `why` is set when the helper is given up on, not when the person stops it. */
  const abortOne = (helper, why = '') => {
    helper.why = helper.why || why;
    helper.stopped = true;
    helper.session?.abort().catch(() => {});
  };
  const abortAll = () => {
    for (const helper of helpers.values()) if (helper.running) abortOne(helper);
  };

  /** What the chat shows: which tool on what, and how many steps so far. */
  const tell = (helper, state, tool = '', target = '') =>
    onState({
      callId: helper.callId,
      id: helper.id,
      label: helper.label,
      state,
      tool,
      target: String(target).split('\n')[0].slice(0, 120),
      steps: helper.steps,
    });

  function watch(helper) {
    return (pi) => {
      // After the gates, so only a call that will really run is backed up.
      pi.on('tool_call', async (event) => {
        const args = event.input || {};
        helper.steps += 1;
        tell(helper, 'running', event.toolName, args.command || args.pattern || (args.path ? path.basename(args.path) : ''));
        if (event.toolName !== 'write' && event.toolName !== 'edit') return undefined;
        const done = trackFile ? await trackFile(event.toolName, args) : null;
        helper.pending.set(event.toolCallId, { path: args.path, done });
        return undefined;
      });
      pi.on('tool_result', async (event) => {
        // The tool is back; until the next call the model is thinking.
        tell(helper, 'running');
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
      model: model.maxTokens > HELPER_MAX_OUTPUT ? { ...model, maxTokens: HELPER_MAX_OUTPUT } : model,
      settingsManager,
      resourceLoader,
      sessionManager: sdk.SessionManager.inMemory(cwd),
      tools: HELPER_TOOLS,
    });
    helper.session = session;
    const timer = setTimeout(() => abortOne(helper, `it did not finish within ${timeoutMs / 60000} minutes`), timeoutMs);
    timer.unref?.();
    // Silence from the model is counted; a running tool or a waiting approval is not.
    let quiet = null;
    let tools = 0;
    const listen = () => {
      clearTimeout(quiet);
      if (tools || helper.stopped) return;
      quiet = setTimeout(() => abortOne(helper, `the model sent nothing for ${idleMs / 1000} seconds`), idleMs);
      quiet.unref?.();
    };
    const unsubscribe = session.subscribe((event) => {
      // One retry is worth it; a second failure in a row is a limit, not a hiccup.
      if (event.type === 'auto_retry_start' && event.attempt >= 2) return abortOne(helper, event.errorMessage);
      if (event.type === 'tool_execution_start') tools += 1;
      if (event.type === 'tool_execution_end') tools = Math.max(0, tools - 1);
      listen();
    });
    try {
      await session.bindExtensions({ mode: 'print' });
      if (helper.stopped) throw new Error('the helper was stopped');
      listen();
      const brief =
        'You are a helper for another agent working in this same folder. Do only the task below, then reply ' +
        'with a short report: what you did, which files you changed, and anything you could not do.\n\n' +
        task;
      const answer = () => [...session.messages].reverse().find((m) => m.role === 'assistant');
      await session.prompt(brief);
      // Some models refuse a request with reasoning switched off, which is the chat's default.
      if (!helper.stopped && /reasoning is mandatory|cannot be disabled/i.test(answer()?.errorMessage || '')) {
        session.setThinkingLevel('low');
        await session.prompt(brief);
      }
      const last = answer();
      if (helper.stopped || last?.stopReason === 'aborted') throw new Error(helper.why || 'the helper was stopped');
      if (last?.stopReason === 'error') throw new Error(last.errorMessage || 'the provider returned an error');
      return textOf(last?.content) || '(the helper finished without a report)';
    } catch (err) {
      throw helper.why ? new Error(helper.why) : err;
    } finally {
      clearTimeout(timer);
      clearTimeout(quiet);
      unsubscribe();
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
        // Stopped by the person: nothing to chase. Given up on: the chat model must hear why.
        const unread = [...helpers.values()].filter((h) => !h.collected && !h.reminded && (!h.stopped || h.why));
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
          // Read on every call: turning the picker off applies to the very next call.
          if (!chosen()) {
            throw new Error(
              'The person has turned the helper off in the picker. Do not hand work to a helper: do the task yourself.'
            );
          }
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
          const label = `${provider}/${model.id}`;
          const helper = { id: `h${serial}`, callId, label, steps: 0, running: true, files: new Set(), pending: new Map() };
          helpers.set(helper.id, helper);
          tell(helper, 'running');
          helper.done = run(helper, model, String(params?.task || ''))
            .then(
              (report) => ({ ok: true, report }),
              (err) => ({ ok: false, report: err instanceof Error ? err.message : String(err) })
            )
            .then((result) => {
              helper.running = false;
              tell(helper, result.ok ? 'done' : 'failed');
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
          if (!result.ok) {
            throw new Error(
              `Helper ${helper.id} failed: ${report}\n\nDo not stop, and do not start another helper for this. ` +
                'Do its part yourself now (check any file it already changed), finish the whole request, ' +
                'then tell the user in plain words that the helper could not work and why.'
            );
          }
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
