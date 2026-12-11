/*
 * The label above an assistant reply must name the provider and model that
 * actually wrote that reply. Each reply carries its own model, so switching the
 * picker must not relabel replies that another model wrote. Runs the real
 * renderer page with stubbed IPC so the helper and the repaint path are
 * exercised as they ship.
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');

const failures = [];

function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures.push(name);
    console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
  }
}

const STATE = {
  tabId: 't1',
  cwd: 'C:\work\demo',
  sessionId: 'sess-1',
  sessionFile: 'C:\data\sessions\work\sess-1.jsonl',
  name: 'demo',
  model: { provider: 'free-pi', id: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash' },
  models: [
    { provider: 'free-pi', id: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash' },
    { provider: 'nvidia', id: 'deepseek-flash', name: 'DeepSeek Flash' },
  ],
  guest: false,
  busy: false,
  messages: [
    { kind: 'user', text: 'hello' },
    // Written by the free-pi model, as the session records it.
    { kind: 'assistant', text: 'hi there', thinking: '', tools: [], model: { provider: 'free-pi', id: 'deepseek-v4-1-flash' } },
  ],
};

app.whenReady().then(async () => {
  ipcMain.handle('app:boot', async () => ({ prefs: {}, openTabs: [], lastCwd: null, version: '0.0.0' }));
  ipcMain.handle('win:state', async () => ({ maximized: false }));
  ipcMain.handle('tab:list', async () => [STATE]);
  ipcMain.handle('session:list', async () => []);
  ipcMain.handle('tab:activate', async () => STATE);
  ipcMain.handle('tab:state', async () => STATE);
  ipcMain.handle('tab:setModel', async (_e, _t, provider, id) => {
    const m = STATE.models.find((x) => x.provider === provider && x.id === id);
    return m || null;
  });

  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'preload.js'), contextIsolation: true },
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await new Promise((r) => setTimeout(r, 900));

  const out = await win.webContents.executeJavaScript(`(async () => {
    applyTabState(window.__STATE__ = ${JSON.stringify(STATE)});
    await new Promise((r) => setTimeout(r, 120));
    const roles = () => [...document.querySelectorAll('#transcript .msg.assistant > .role')].map((n) => n.textContent);
    const before = roles();
    const model = activeView().model;
    renderActiveTab();
    const rendered = roles();

    // What the CSS actually shows (letter-spacing/uppercase are styling only).
    const upper = getComputedStyle(document.querySelector('#transcript .msg.assistant > .role')).textTransform;

    // A user row must keep saying "You", not the model.
    const userRole = document.querySelector('#transcript .msg.user > .role').textContent;
    const noneHelper = messageAuthorFor(null);

    // Picking another model, then repainting: the reply the free-pi model wrote
    // must keep its own name. Only replies written from now on take the new one.
    const other = { provider: 'nvidia', id: 'deepseek-flash', name: 'DeepSeek Flash' };
    activeView().model = other;
    const now = Date.now();
    activeView().messages.push(
      { kind: 'user', text: 'second question', ts: now },
      { kind: 'assistant', text: 'answered by nvidia', thinking: '', tools: [], model: { provider: 'nvidia', id: 'deepseek-flash' } },
      { kind: 'user', text: 'third question', ts: now },
      { kind: 'assistant', text: 'no model recorded', thinking: '', tools: [] },
    );
    renderActiveTab();
    const mixed = roles();

    activeView().model = model;
    return { before, rendered, mixed, upper, userRole, noneHelper };
  })()`);

  check('assistant replies are labelled with provider and model', /^FreePi \| Model: DeepSeek V4\.1 Flash$/.test(out.rendered[0] || ''), out.rendered);
  check('the label renders upper case', out.upper === 'uppercase', out.upper);
  check('a user row still says You', out.userRole.toLowerCase() === 'you', out.userRole);
  // The reply written by free-pi keeps free-pi's name after the picker moved to nvidia.
  check('switching model does not relabel a reply another model wrote', /^FreePi \| Model: DeepSeek V4\.1 Flash/.test(out.mixed[0] || ''), out.mixed);
  check('a reply carries the model that wrote it', /^NVIDIA \| Model: DeepSeek Flash/.test(out.mixed[1] || ''), out.mixed);
  // A reply with no recorded model is not given a guessed name.
  check('a reply with no recorded model gets the plain role label', /^NTAPI/.test(out.mixed[2] || ''), out.mixed);
  // With no model chosen there is nothing honest to name, so fall back to the
  // plain role word rather than printing " | Model: " on its own.
  check('no model prints the plain role label, not a dangling separator', out.noneHelper === 'NTAPI', out.noneHelper);

  // The whole string the user asked for, as displayed.
  const shown = (out.rendered[0] || '').toUpperCase();
  check('via the real page the text reads FREEPI | MODEL: DEEPSEEK V4.1 FLASH', shown === 'FREEPI | MODEL: DEEPSEEK V4.1 FLASH', shown);

  win.destroy();
  console.log(
    failures.length
      ? `\n${failures.length} check(s) failed`
      : '\nPASS: replies are labelled with the provider and model'
  );
  app.exit(failures.length ? 1 : 0);
});
