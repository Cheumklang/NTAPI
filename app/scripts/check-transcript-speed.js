'use strict';

/**
 * A long conversation must not freeze the window while it is drawn.
 *
 * Two complaints, one cause: the chat is slow to appear when the app starts and
 * slow again every time its tab is reopened. `renderActiveTab()` used to draw every
 * message of the conversation before the window could do anything else — with a long
 * conversation that is thousands of milliseconds of markdown, in one blocking pass.
 *
 * The rule now: the end of the conversation is on screen almost immediately, the
 * history above it follows in the background, and nothing is dropped along the way.
 * Main sends only the newest window of a chat; older chunks are requested through
 * the real bridge (`session:history-range`) as the reader scrolls up. This check
 * serves those requests from its own main process, the same way main does, and
 * asserts: a small first window, one chunk per scroll-up, a complete history at the
 * end, fast tail, and no messages missing when a repaint interrupts a fill.
 *
 * Run from app/:  node_modules/electron/dist/electron.exe scripts/check-transcript-speed.js
 */

const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

app.disableHardwareAcceleration();

let failures = 0;
function check(name, ok, extra) {
  const tail = extra === undefined ? '' : ` — ${JSON.stringify(extra)}`;
  if (ok) console.log(`PASS ${name}${tail}`);
  else {
    console.log(`FAIL ${name}${tail}`);
    failures += 1;
  }
}

// 400 turns of prose with code, which is what a real long session looks like; the
// point is the volume of markdown, not the content.
function para(n) {
  return (
    'ข้อความทดสอบที่ ' + n + ' — ' +
    Array.from({ length: 12 }, (_, i) => 'ประโยคที่ ' + i + ' ของย่อหน้านี้ยาวพอสมควรเพื่อให้มีงานให้วาดจริง').join(' ') +
    '\n\n```js\nconst value' + n + ' = ' + n + ';\nconsole.log(value' + n + ');\n```\n'
  );
}

function conversation() {
  const messages = [];
  const TURNS = 200;
  for (let i = 0; i < TURNS; i += 1) {
    messages.push({ kind: 'user', text: para(i) });
    messages.push({ kind: 'assistant', text: para(i), thinking: '', tools: [] });
  }
  messages.push({ kind: 'user', text: 'ข้อความสุดท้ายที่ต้องเห็นทันที' });
  messages.push({ kind: 'assistant', text: 'คำตอบสุดท้าย ' + para(999), thinking: '', tools: [] });
  return messages;
}

const WINDOW = 60;
const CHUNK = 30;
// Same rule as main's history-window.js: a cut lands on a user message.
function alignStart(list, index) {
  let at = Math.max(0, Math.min(index, list.length));
  while (at > 0 && at < list.length && list[at] && list[at].kind !== 'user') at -= 1;
  return at;
}

const CONVERSATION = conversation();
const WINDOW_FROM = CONVERSATION.length > WINDOW ? alignStart(CONVERSATION, CONVERSATION.length - WINDOW) : 0;

// The chunk requests the renderer makes, in the order they arrive.
const fetchLog = [];
ipcMain.handle('session:history-range', (_e, { before } = {}) => {
  fetchLog.push(before);
  const end = Number.isInteger(before) ? Math.max(0, Math.min(before, CONVERSATION.length)) : CONVERSATION.length;
  const from = end > CHUNK ? alignStart(CONVERSATION, end - CHUNK) : 0;
  return { from, messages: CONVERSATION.slice(from, end) };
});
ipcMain.handle('session:user-index', () =>
  CONVERSATION.flatMap((m, index) => (m.kind === 'user' ? [{ index, text: m.text, ts: 0 }] : []))
);

// Opening: the state main would send (the newest window and where it starts).
const OPEN_PROBE = `(() => {
  const messages = ${JSON.stringify(CONVERSATION)};
  const windowFrom = ${WINDOW_FROM};
  const view = {
    tabId: 'speed-tab',
    cwd: 'C:/NTAPI/NTAPI Chat',
    sessionId: 'speed',
    name: 'speed',
    model: null,
    messages: messages.slice(windowFrom),
    messagesFrom: windowFrom,
    messagesTotal: messages.length,
    userCount: messages.filter((m) => m.kind === 'user').length,
    firstUserText: messages[0].text,
    archivedCount: 0,
  };
  window.__speed = { view, total: messages.length };

  const t0 = performance.now();
  applyTabState(view);
  const firstPaint = performance.now() - t0;
  const tailText = document.getElementById('transcript').textContent || '';
  return {
    firstPaint: Math.round(firstPaint),
    tailBubbles: document.querySelectorAll('#transcript .msg').length,
    tailShown: tailText.includes('ข้อความสุดท้ายที่ต้องเห็นทันที'),
    windowSent: view.messages.length,
    definedOnOpen: activeView().messages.filter(Boolean).length,
  };
})()`;

// Scrolling: the reader goes up until the start is drawn, then a repaint is checked.
const SCROLL_PROBE = `(async () => {
  const { view } = window.__speed;

  // The reader scrolls to the top, which draws the next older chunk; repeat until
  // the chat is drawn from the start (two idle rounds in a row) or time runs out.
  const readUp = (limit) =>
    new Promise((resolve) => {
      const tr = document.getElementById('transcript');
      const started = performance.now();
      let idle = 0;
      const step = () => {
        const before = tr.querySelectorAll('#transcript .msg').length;
        tr.scrollTop = 0;
        tr.dispatchEvent(new Event('scroll'));
        setTimeout(() => {
          const after = tr.querySelectorAll('#transcript .msg').length;
          idle = after === before ? idle + 1 : 0;
          if (idle >= 2 || performance.now() - started > limit) resolve(performance.now() - started);
          else step();
        }, 30);
      };
      step();
    });

  const fillMs = await readUp(60000);
  const bubbles = document.querySelectorAll('#transcript .msg').length;
  const wholeText = document.getElementById('transcript').textContent || '';

  return {
    fillMs: Math.round(fillMs),
    bubbles,
    wholeShown: wholeText.includes('ข้อความทดสอบที่ 0 '),
  };
})()`;

// A repaint in the middle of a fill must not leave two overlapping drawings or
// wipe the transcript: the newer repaint takes over and finishes on its own.
const REPAINT_PROBE = `(async () => {
  const { view } = window.__speed;
  const readUp = (limit) =>
    new Promise((resolve) => {
      const tr = document.getElementById('transcript');
      const started = performance.now();
      let idle = 0;
      const step = () => {
        const before = tr.querySelectorAll('#transcript .msg').length;
        tr.scrollTop = 0;
        tr.dispatchEvent(new Event('scroll'));
        setTimeout(() => {
          const after = tr.querySelectorAll('#transcript .msg').length;
          idle = after === before ? idle + 1 : 0;
          if (idle >= 2 || performance.now() - started > limit) resolve(performance.now() - started);
          else step();
        }, 30);
      };
      step();
    });

  const emptyView = { ...view, tabId: 'other-tab', messages: [] };
  applyTabState(emptyView);
  applyTabState(view);
  const interruptedFirstPaint = performance.now();
  const afterInterruptTail = (document.getElementById('transcript').textContent || '').includes('ข้อความสุดท้ายที่ต้องเห็นทันที');
  await readUp(60000);
  const afterInterrupt = (document.getElementById('transcript').textContent || '').includes('ข้อความทดสอบที่ 0 ');

  return {
    interruptedTail: afterInterruptTail,
    interruptedWhole: afterInterrupt,
    interruptFirstPaint: Math.round(performance.now() - interruptedFirstPaint),
  };
})()`;

app.whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1240,
      height: 840,
      webPreferences: {
        preload: path.join(__dirname, '..', 'src', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await new Promise((r) => setTimeout(r, 600));

    const open = await win.webContents.executeJavaScript(OPEN_PROBE);
    const openFetches = fetchLog.length;
    const scrolled = await win.webContents.executeJavaScript(SCROLL_PROBE);
    // The first scroll-up to the start: one chunk per request, each ending where the last began.
    const passLog = fetchLog.slice();
    const repaint = await win.webContents.executeJavaScript(REPAINT_PROBE);
    const res = {
      ...open,
      ...scrolled,
      ...repaint,
      total: CONVERSATION.length,
      openFetches,
      fetchCalls: passLog.length,
      fetchLog: passLog,
    };
    console.log(JSON.stringify({ ...res, fetchLog: undefined }));

    // Before the change one pass over this conversation took seconds. The budget is
    // generous enough for a slow machine and still far below anything the user
    // would call stuck.
    check('the end of the chat is on screen almost immediately', res.firstPaint < 400, { ms: res.firstPaint });
    check('the newest message is visible without waiting', res.tailShown, res.tailShown);
    check('opening a chat sends only the newest window, not the whole history', res.windowSent <= WINDOW && res.windowSent < res.total, {
      sent: res.windowSent,
      stored: res.total,
    });
    check('opening a chat holds only the window in memory', res.definedOnOpen <= WINDOW, { held: res.definedOnOpen });
    check('opening a chat draws only its end, not the whole history', res.tailBubbles < 100, { bubbles: res.tailBubbles });
    check('scrolling up fetches older chunks from main', res.fetchCalls > 0, { calls: res.fetchCalls });
    check(
      'each older chunk ends where the previous one began, one at a time',
      res.fetchLog.every((before, i) => i === 0 || before < res.fetchLog[i - 1]),
      { first: res.fetchLog.slice(0, 3) }
    );
    check('the whole history arrives as the reader scrolls up', res.wholeShown, { ms: res.fillMs });
    check('every turn was drawn', res.bubbles >= 400, { bubbles: res.bubbles });
    check('a repaint while scrolled up still shows the tail', res.interruptedTail, res.interruptedTail);
    check('a repaint is followed by scrolling up, which still reaches the start', res.interruptedWhole, res.interruptedWhole);

    win.destroy();
    console.log(failures ? `\n${failures} check(s) failed` : '\nAll transcript speed checks passed');
    app.exit(failures ? 1 : 0);
  })
  .catch((err) => {
    console.error('check aborted:', err && err.stack ? err.stack : err);
    app.exit(2);
  });

setTimeout(() => {
  console.error('check timed out');
  app.exit(3);
}, 4 * 60 * 1000);
