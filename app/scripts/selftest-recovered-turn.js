/**
 * Putting an interrupted turn back — as the messages it actually was.
 *
 * The user sent the same text twice, both landed in one running turn, the turn
 * was lost, and the window showed the two sends glued into a single bubble
 * separated by a blank line (2026-11-21). Joining them is right for the model and
 * wrong for the reader: two sends are two messages.
 *
 * Run from app/:   node scripts/selftest-recovered-turn.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');

/** The source of one top-level function, braces matched. */
function body(src, name) {
  const found = new RegExp(`(?:async\\s+)?function ${name}\\(`).exec(src);
  if (!found) return '';
  const start = found.index;
  const brace = src.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return '';
}

const source = body(main, 'messagesForUi');
check('the UI builder is where it always was', source.length > 500);

// Everything the builder reaches for, stubbed to what the transcript needs.
// The real one pulls the path out of the text, which is why the bubble never
// shows `[image: …]` (2026-11-27).
const splitAttachmentNotes = (text) => {
  const imagePaths = [];
  const cleaned = String(text || '')
    .replace(/\[image: ([^\]]+)\]/gi, (_, p) => {
      imagePaths.push(p);
      return '';
    })
    .trim();
  return { text: cleaned, imagePaths };
};
const splitSkillExpansion = (text) => ({ text, skill: '' });
// Main folds the token figures onto the turn before handing the list to the
// window; the real fold is required so this file tests the builder as shipped.
const { tokenFields, foldTurnTokens } = require('../src/usage-totals');
// Same normalisation main.js uses to ask "is this text already in here?".
const searchKey = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
const build = new Function(
  'splitAttachmentNotes',
  'splitSkillExpansion',
  'RECOVERED_TURN_CUSTOM_TYPE',
  'parseUnifiedDiff',
  'friendlyProviderError',
  'searchKey',
  'tokenFields',
  'foldTurnTokens',
  `return (${source});`
)(
  splitAttachmentNotes,
  splitSkillExpansion,
  'ntapi.interrupted-turn',
  () => null,
  () => ({ text: '' }),
  searchKey,
  tokenFields,
  foldTurnTokens
);

/* ------------------------------------------------- two sends, one turn */

const two = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 111,
    details: { user: 'first\n\nsecond', userParts: ['first', 'second'], assistant: '' },
  },
]);

check('two sends come back as two messages', two.length === 2, JSON.stringify(two));
check('in the order they were sent', two[0]?.text === 'first' && two[1]?.text === 'second');
check('both are user bubbles', two.every((m) => m.kind === 'user'));
check('neither carries the other inside it', !/second/.test(two[0]?.text || ''));

/* ---------------------------------------------- one send, and old sessions */

const one = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 1,
    details: { user: 'just me', userParts: ['just me'], assistant: '' },
  },
]);
check('one send is still one bubble', one.length === 1 && one[0].text === 'just me');

const old = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 1,
    details: { user: 'from an older build', assistant: '' },
  },
]);
check('a session written before userParts existed still draws', old.length === 1 && old[0].text === 'from an older build');

const junk = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 1,
    details: { user: 'kept', userParts: ['kept', '   ', 42, null], assistant: '' },
  },
]);
check('only real strings become bubbles', junk.length === 1 && junk[0].text === 'kept');

/* ------------------------------------------------- the cut-off answer */

const both = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 5,
    details: {
      user: 'ask one\n\nask two',
      userParts: ['ask one', 'ask two'],
      assistant: 'half an ans',
    },
  },
]);
check('the restored answer follows the requests', both.length === 3 && both[2].kind === 'assistant');
check('and is marked as cut off', both[2]?.recovered === true);
check('the requests stay separate even then', both[0].text === 'ask one' && both[1].text === 'ask two');

/* ------------------------------- the same sends, drawn twice (2026-11-21) */

// After a restore the transcript held both the messages the user really sent and
// the note that repeats them, so the window showed four bubbles where there had
// been two.
const duplicated = build([
  { role: 'user', content: [{ type: 'text', text: 'first' }], timestamp: 1 },
  { role: 'user', content: [{ type: 'text', text: 'second' }], timestamp: 2 },
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 3,
    details: { user: 'first\n\nsecond', userParts: ['first', 'second'], assistant: '' },
  },
]);
check(
  'a repaired copy is not pasted a second time',
  duplicated.filter((b) => b.kind === 'user').length === 2,
  JSON.stringify(duplicated.map((b) => b.text))
);
check('the words are still the words', duplicated[0].text === 'first' && duplicated[1].text === 'second');

// When the message really was lost, the note is the only copy and must be drawn.
const onlyNote = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 4,
    details: { user: 'gone from the session', userParts: ['gone from the session'], assistant: '' },
  },
]);
check('a genuinely lost send is still shown once', onlyNote.length === 1 && onlyNote[0].text === 'gone from the session');

// A cut-off answer that is already in the transcript is not drawn again either.
const answerTwice = build([
  { role: 'assistant', content: [{ type: 'text', text: 'half an ans' }], timestamp: 5 },
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 6,
    details: { user: '', userParts: [], assistant: 'half an ans' },
  },
]);
check('a cut-off answer already on screen is not repeated', answerTwice.length === 1 && answerTwice[0].kind === 'assistant');

/* ------------------------- the reasoning box mid-turn (2026-11-21) */

const rendererSrc = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');

// A history event during a turn redraws the transcript from state. The reasoning
// box used to be rebuilt collapsed, so an open one vanished for a frame and came
// back: two flickers a turn, visible in a screen recording.
check('opening the box is remembered', /let thinkingOpen = false;/.test(rendererSrc));
check(
  'a new bubble follows the remembered state',
  /thinking\.hidden = !thinkingOpen;/.test(rendererSrc)
);
check(
  'clicking the toggle records the choice',
  /toggle\.addEventListener\('click', \(\) => \{[\s\S]{0,400}?thinkingOpen = open;/.test(rendererSrc)
);
check(
  'a redraw keeps it open',
  /th\.hidden = !thinkingOpen;/.test(rendererSrc) && /toggle\.textContent = thinkingOpen \?/.test(rendererSrc)
);

/* --------------------------------------------- what main.js writes down */

check('the note is stored per prompt', /userParts: userLost \? draft\.prompts\.map/.test(main));
check('the model is told how many messages there were', /separate messages in that turn/.test(main));
check('the model still gets one block to read', /const userText = draft\.prompts\.join\('\\n\\n'\)\.trim\(\)/.test(main));
check('both prompts are kept, not just the last', /tab\.turnDraft\.prompts\.push\(promptText\)/.test(main));

/* --------------------------- one turn, many assistant messages (2026-11-27) */
// The draft used to glue every text block of the turn into one buffer. A turn
// that ends on a tool call (text, tool, text, tool) therefore matched no stored
// answer at all, and its reply was put back a second time as "recovered".
check(
  'each text block starts its own buffer, so the guard can recognise the answer',
  /if \(tab\.turnDraft\.segmentDone\) \{\s*tab\.turnDraft\.assistant = ''/.test(main),
);
check('a finished text block is what marks the boundary', /tab\.turnDraft\.segmentDone = true/.test(main));
check(
  'the answer that survives is still the one looked for',
  // Equality, or a longer copy that starts with it — never a fragment found
  // somewhere inside an older message (2026-11-27: "ได้" matched an unrelated
  // reply and the real answer was dropped).
  /const answerLost = Boolean\(partialKey\) && !alreadyIn\('assistant', partialKey, true\)/.test(main),
);

/* --------- the note that landed under a perfectly good answer (2026-12-14) */

// A compaction replaces the messages it covers with a summary, so the question
// stops being a `user` entry while it is still on the record. `alreadyIn` then
// said "lost" and the note wrote the same round into the transcript again — this
// time right under an answer that had arrived fine, so one turn read as two.
check(
  'a turn that ended with its own answer is not recovered',
  /function scheduleTurnRecovery\(tabId, tab, event, \{ completed = false \} = \{\}\)[\s\S]{0,700}?if \(completed\) return;/.test(main)
);
check(
  'the settle hands that verdict to the recovery',
  /scheduleTurnRecovery\(tabId, tab, event, \{ completed \}\)/.test(main)
);
check(
  'and completed is still what a stop answer means',
  /const completed =\s*\n?\s*lastMessage\?\.role === 'assistant' && lastMessage\.stopReason === 'stop' && !emptyReply/.test(main)
);

/* ------------------- the restart that drew the answer twice (2026-11-27) */

// The provider writes its message a beat after the turn settles, so the note can
// sit before the answer it carries. The transcript then drew the same reply twice,
// one of them marked "cut off".
const noteFirst = build([
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 1,
    details: { user: 'ask', userParts: ['ask'], assistant: 'half an ans' },
  },
  { role: 'assistant', content: [{ type: 'text', text: 'half an ans' }], timestamp: 2 },
]);
check(
  'a note stored before its answer is not drawn as a second answer',
  noteFirst.filter((b) => b.kind === 'assistant').length === 1,
  JSON.stringify(noteFirst.map((b) => b.text))
);

const longerCopy = build([
  { role: 'user', content: [{ type: 'text', text: 'ask' }], timestamp: 1 },
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 2,
    details: { user: '', userParts: [], assistant: 'ได้ครับ นี่คือ' },
  },
  { role: 'assistant', content: [{ type: 'text', text: 'ได้ครับ นี่คือโค้ดเต็ม ๆ' }], timestamp: 3 },
]);
check(
  'a longer copy of the same answer wins over the cut-off fragment',
  longerCopy.filter((b) => b.kind === 'assistant').length === 1,
  JSON.stringify(longerCopy.map((b) => b.text))
);

// Two real sends that happen to be the same words are still two sends.
const sameTwice = build([
  { role: 'user', content: [{ type: 'text', text: 'ต่อ' }], timestamp: 1 },
  { role: 'user', content: [{ type: 'text', text: 'ต่อ' }], timestamp: 2 },
]);
check('two identical sends stay two bubbles', sameTwice.length === 2);

// A prompt that carried a picture is stored with the path appended. The note holds
// it raw, so the same prompt was drawn twice — once with a file path in the bubble.
const attached = build([
  { role: 'user', content: [{ type: 'text', text: 'ดูรูปนี้ [image: /tmp/a.png]' }], timestamp: 1 },
  {
    role: 'custom',
    customType: 'ntapi.interrupted-turn',
    timestamp: 2,
    details: { user: 'ดูรูปนี้ [image: /tmp/a.png]', userParts: ['ดูรูปนี้ [image: /tmp/a.png]'], assistant: '' },
  },
]);
check(
  'a prompt with a picture is not drawn twice',
  attached.filter((b) => b.kind === 'user').length === 1,
  JSON.stringify(attached.map((b) => b.text))
);
check(
  'and the bubble holds no file path',
  !/\[image:/.test(attached[0]?.text || ''),
  attached[0]?.text
);

const renderer = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
check(
  'the window draws one bubble per user entry',
  /if \(m\.kind === 'user'\) \{\n\s*const userWrap = renderUserMessage\(/.test(renderer)
);

/* ------------------------ a turn that only thought (2026-11-26) */

// A model can spend its whole output ceiling on reasoning and write no answer at
// all. That reasoning used to be put back as the reply, so the next model read
// its own thoughts as something it had already said and carried the monologue on
// as a chat message.
const messageTextOf = new Function(`return (${body(main, 'messageTextOf')});`)();
const recoverKey = (text) =>
  String(text || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
const recover = new Function(
  'searchKey',
  'messageTextOf',
  'RECOVERED_TURN_CUSTOM_TYPE',
  'sendTab',
  'setTimeout',
  `return (${body(main, 'recoverInterruptedTurn')});`
)(recoverKey, messageTextOf, 'ntapi.interrupted-turn', () => {}, (fn) => fn());

/** Run one lost turn through the recovery, answering what it wrote into the session. */
async function recoveryTurn(draft) {
  const sent = [];
  const session = {
    messages: [],
    isStreaming: false,
    async sendCustomMessage(msg) {
      sent.push(msg);
    },
  };
  const tab = { turnDraft: { ...draft, done: false }, handle: { session } };
  await recover('tab', tab);
  return sent;
}

(async () => {
  const thoughtOnly = await recoveryTurn({
    prompts: ['keep going'],
    assistant: '',
    thinking: 'Continue: build render2.mjs with painted scene. Let me write.',
    tools: [],
  });
  const note = thoughtOnly[0]?.content?.[0]?.text || '';
  check('a turn that only thought still brings the question back', thoughtOnly.length === 1, note.slice(0, 120));
  check('the question is in the note', note.includes('keep going'), note.slice(0, 160));
  check('the reasoning is not handed on as the answer', !note.includes('render2.mjs'), note.slice(0, 200));
  check('and no answer bubble is drawn for it', (thoughtOnly[0]?.details?.assistant || '') === '');

  const withAnswer = await recoveryTurn({
    prompts: ['keep going'],
    assistant: 'half an ans',
    thinking: 'thinking out loud',
    tools: [],
  });
  check('a real half-written answer is still put back', (withAnswer[0]?.details?.assistant || '') === 'half an ans');

  /* ---------------- a finished /skill turn is not a lost one (2026-11-29) */

  // The draft keeps `/skill:clip …` as typed; the session keeps it wrapped in the
  // whole SKILL.md. Keyed differently, a clip turn that finished fine was written
  // back as lost and the prompt showed up twice at the foot of the chat.
  const SKILL_BLOCK = new Function(`return ${/const SKILL_BLOCK = (\/.*\/);/.exec(main)[1]};`)();
  const realKey = new Function('SKILL_BLOCK', `return (${body(main, 'searchKey')});`)(SKILL_BLOCK);
  const ask = 'วิดีโอให้ความรู้เกี่ยวกับ Battery ทำไมถึงละเบิด!?';
  const expandedAsk = `<skill name="clip" location="/s/clip/SKILL.md">\nReferences are relative to /s/clip.\n\n# Clip\nlong briefing\n</skill>\n\n${ask}`;
  check('a typed skill and its expansion key the same', realKey(`/skill:clip ${ask}`) === realKey(expandedAsk), realKey(expandedAsk));
  check('a bare skill keys as its command', realKey('/skill:clip') === realKey(expandedAsk.replace(`\n\n${ask}`, '')));
  check('plain text keys as before', realKey('  Hello   There ') === 'hello there');

  const recoverReal = new Function(
    'searchKey',
    'messageTextOf',
    'RECOVERED_TURN_CUSTOM_TYPE',
    'sendTab',
    'setTimeout',
    `return (${body(main, 'recoverInterruptedTurn')});`
  )(realKey, messageTextOf, 'ntapi.interrupted-turn', () => {}, (fn) => fn());
  const wrote = [];
  const finished = {
    messages: [
      { role: 'user', content: [{ type: 'text', text: expandedAsk }] },
      { role: 'assistant', content: [{ type: 'text', text: 'คลิปเสร็จแล้ว' }] },
    ],
    isStreaming: false,
    async sendCustomMessage(msg) {
      wrote.push(msg);
    },
  };
  await recoverReal('tab', {
    turnDraft: { prompts: [`/skill:clip ${ask}`], assistant: 'คลิปเสร็จแล้ว', tools: [], done: false },
    handle: { session: finished },
  });
  check('a finished skill turn writes nothing back', wrote.length === 0, JSON.stringify(wrote).slice(0, 200));

  // A chat that already has the stray note: the bubble is drawn once.
  const buildReal = new Function(
    'splitAttachmentNotes',
    'splitSkillExpansion',
    'RECOVERED_TURN_CUSTOM_TYPE',
    'parseUnifiedDiff',
    'friendlyProviderError',
    'searchKey',
    'withoutTodoReminder',
    'isLimitError',
    'isUpgradeRequiredText',
    'tokenFields',
    'foldTurnTokens',
    `return (${source});`
  )(
    (t) => ({ text: String(t || '').trim(), imagePaths: [], filePaths: [] }),
    new Function('SKILL_BLOCK', `return (${body(main, 'splitSkillExpansion')});`)(SKILL_BLOCK),
    'ntapi.interrupted-turn',
    () => null,
    () => ({ text: '' }),
    realKey,
    (c) => c,
    () => false,
    () => false,
    tokenFields,
    foldTurnTokens
  );
  for (const [label, typed, stored] of [
    ['with words', `/skill:clip ${ask}`, expandedAsk],
    ['bare', '/skill:clip', expandedAsk.replace(`\n\n${ask}`, '')],
  ]) {
    const ui = buildReal([
      { role: 'user', content: [{ type: 'text', text: stored }] },
      { role: 'assistant', content: [{ type: 'text', text: 'คลิปเสร็จแล้ว' }] },
      { role: 'custom', customType: 'ntapi.interrupted-turn', details: { user: typed, userParts: [typed], assistant: '' } },
    ]);
    const bubbles = ui.filter((m) => m.kind === 'user');
    check(`a stray note of a ${label} skill prompt is not drawn twice`, bubbles.length === 1, JSON.stringify(bubbles));
  }

  // Exercise the on-disk checkpoint and the same retry entry point used by the window.
  const os = require('node:os');
  const vm = require('node:vm');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-continuation-'));
  try {
    const file = path.join(folder, 'chat.jsonl');
    const user = { role: 'user', content: 'finish the task' };
    const branch = [{ type: 'message', id: 'user', message: user }];
    const calls = [];
    const timers = new Map();
    let timerId = 0;
    let listener;
    const session = {
      sessionFile: file,
      messages: [user],
      sessionManager: { getBranch: () => branch, getLeafId: () => branch.at(-1)?.id || null },
      agent: { state: { messages: [user] } },
      subscribe(fn) { listener = fn; },
      async sendCustomMessage(message, options) { calls.push({ message, options }); },
    };
    const tabs = new Map();
    const sandbox = vm.createContext({
      fs, tabs, searchKey,
      console,
      messageTextOf: (message) => message.content,
      setTimeout: (fn, delay) => {
        timers.set(++timerId, { fn, delay });
        return timerId;
      },
      clearTimeout: (id) => timers.delete(id),
      reportTabError: () => {},
      ensureAnswerRoom: async () => {},
      sendTab: () => {},
      // ทุก การจบเทิร์นตอนนี้เข้าทาง settleTab (main เปิดป้ายประกาศ unread) ดังนั้นต้องมีให้ sandbox.
      settleTab: () => {},
      announceIfUnreported: () => {},
      // The chat-folder copy has its own selftest (selftest-chat-history.js).
      mirrorChatHistory: () => {},
      setImmediate,
      scheduleTurnRecovery: () => {},
      ...require('../src/model-fallback'),
    });
    const continuation = main.slice(main.indexOf('function continuationFile('), main.indexOf('/** Plain text of a stored message'));
    const retry = main.slice(main.indexOf('async function retryTurn('), main.indexOf('/** Tokens/context for the meter'));
    vm.runInContext([continuation, retry, body(main, 'subscribeTab'),
      "const RETRY_TURN_CUSTOM_TYPE = 'ntapi.retry-turn';"
    ].join('\n'), sandbox);
    const saved = { version: 1, startedAt: Date.now() - 1000, anchor: null, prompts: [user.content], partial: 'some progress' };
    sandbox.savePendingTurn({ handle: { session }, pendingContinuation: saved });
    let tab = { handle: { session } };
    tabs.set('tab', tab);
    sandbox.restorePendingTurn('tab', tab);
    check('reopening an interrupted chat schedules the saved turn', timers.size === 1);
    const scheduled = timers.get(tab.continuationTimer);
    scheduled.fn();
    await new Promise(setImmediate);
    const continuationMessage = calls[0]?.message;
    check('automatic retry triggers a hidden continuation', continuationMessage?.display === false && calls[0].options.triggerTurn === true);
    check('continuation contains unsaved progress and does not repeat a stored prompt',
      continuationMessage?.content[0].text.includes('some progress') &&
      !continuationMessage.content[0].text.includes(user.content));

    sandbox.subscribeTab('tab');
    const timerBeforeQuota = tab.continuationTimer;
    session.agent.state.messages.push({
      role: 'assistant', stopReason: 'error', errorMessage: 'insufficient quota: daily limit reached',
    });
    await listener({ type: 'agent_settled' });
    check('a spent quota leaves the request saved without repeatedly calling the route',
      tab.continuationTimer === timerBeforeQuota && fs.existsSync(sandbox.continuationFile(file)));

    session.agent.state.messages.push({ role: 'assistant', stopReason: 'length' });
    await listener({ type: 'agent_settled' });
    check('output exhaustion schedules a single automatic retry', timers.get(tab.continuationTimer)?.delay <= 650);
    await listener({ type: 'agent_settled' });
    check('repeated exhaustion preserves the checkpoint with a bounded retry count', tab.pendingContinuation?.retries === 1);
    const cancelled = timers.get(tab.continuationTimer);
    sandbox.clearPendingTurn(tab);
    cancelled.fn();
    await new Promise(setImmediate);
    check('Stop invalidates both disk state and an already scheduled callback',
      !fs.existsSync(sandbox.continuationFile(file)) && calls.length === 1);

    sandbox.savePendingTurn({ handle: { session }, pendingContinuation: saved });
    branch.push({ type: 'message', id: 'done', timestamp: new Date().toISOString(),
      message: { role: 'assistant', stopReason: 'stop', content: 'finished' } });
    tab = { handle: { session } };
    tabs.set('tab', tab);
    sandbox.restorePendingTurn('tab', tab);
    check('a reply saved just before exit prevents replay on reopening',
      tab.pendingContinuation === null && !fs.existsSync(sandbox.continuationFile(file)));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }

  if (failed) {
    console.error(`\n${failed} failure(s)`);
    process.exit(1);
  }
  console.log('\nPASS: a turn that held two sends is put back as two messages');
})();
