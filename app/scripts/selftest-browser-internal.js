/**
 * Internal browser backend and engine router, without Electron:
 * fake BrowserWindow/webContents/debugger answer the same CDP calls.
 *
 * Run from app/:   node scripts/selftest-browser-internal.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createInternalBrowser } = require('../src/browser-internal');
const { createBrowserRouter, normalizeMode } = require('../src/browser-router');
const { checkUploadFiles } = require('../src/browser-bridge');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-browser-internal-test-'));
const uploadFile = path.join(tmpDir, 'clip.txt');
fs.writeFileSync(uploadFile, 'hello clip');
const downloadDir = path.join(tmpDir, 'downloads');
const auditPath = path.join(tmpDir, 'audit.log');

const state = {
  nodes: [{ ref: 'e1', tag: 'button', text: 'Send', title: '', alt: '', ariaLabel: '', type: '', value: '', disabled: false, depth: 0, inViewport: true }],
  fileInputs: { total: 0, hidden: 0 },
  bodyText: 'Example Domain body text',
  evalValue: 3,
  png: Buffer.from('png-bytes').toString('base64'),
  chooserOnClick: false,
  probe: { mutations: 1, last: 0 },
  typedValue: '',
  attached: [],
  commands: [],
};

function fakeDebugger(wc) {
  const listeners = [];
  let attached = false;
  return {
    isAttached() { return attached; },
    attach() { attached = true; },
    detach() { attached = false; },
    on(event, fn) { if (event === 'message') listeners.push(fn); },
    emit(method, params) { for (const fn of [...listeners]) fn({}, method, params || {}); },
    async sendCommand(method, params = {}) {
      state.commands.push({ method, params });
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: 'F1', url: wc.getURL() }, childFrames: [] } };
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
      if (method === 'Page.captureScreenshot') return { data: state.png };
      if (method === 'Page.handleJavaScriptDialog') return {};
      if (method === 'Input.insertText') {
        state.typedValue += String(params.text || '');
        return {};
      }
      if (method === 'Input.dispatchMouseEvent') {
        if (state.chooserOnClick && params.type === 'mousePressed' && !state.chooserSent) {
          state.chooserSent = true;
          setTimeout(() => wc.debugger.emit('Page.fileChooserOpened', { backendNodeId: 88, mode: 'selectSingle' }), 5);
        }
        return {};
      }
      if (method === 'DOM.resolveNode') return { object: { objectId: 'obj-1' } };
      if (method === 'Runtime.callFunctionOn') return { result: { value: state.attached.slice() } };
      if (method === 'DOM.setFileInputFiles') {
        state.attached = (params.files || []).map((f) => path.basename(f));
        return {};
      }
      if (method === 'DOM.getDocument') return { root: { nodeId: 1, nodeName: '#document', children: [] } };
      if (method === 'DOM.querySelector') return {};
      if (method === 'Runtime.evaluate') {
        const expr = String(params.expression || '');
        if (expr === 'document.visibilityState') return { result: { value: 'visible' } };
        if (expr.includes('const MAX = 1500')) return { result: { value: state.nodes } };
        if (expr.includes("querySelectorAll('input[type=file]')")) return { result: { value: state.fileInputs } };
        if (expr.includes('window.__ntapiActionProbe = { observer, state }')) return { result: { value: true } };
        if (expr.includes('return { mutations: p.state.mutations')) return { result: { value: state.probe } };
        if (expr.includes('delete window.__ntapiActionProbe')) return { result: { value: true } };
        if (expr.includes('window.__ntapiSeen = false')) return { result: { value: true } };
        if (expr === 'window.__ntapiSeen === true') return { result: { value: true } };
        if (expr.includes("return 'value' in el ? String(el.value) : String(el.textContent || '')")) {
          return { result: { value: state.typedValue } };
        }
        if (expr.includes('const INTERACTIVE =')) {
          return { result: { value: { found: true, x: 50, y: 60, tag: 'button', label: 'Upload' } } };
        }
        if (expr.includes('return { found: true, kind: \'text\', focused: active === el')) {
          return { result: { value: { found: true, kind: 'text', focused: true, before: '' } } };
        }
        if (expr.includes('const c = el.closest')) return { result: { value: false } };
        if (expr.includes('const hitAt = (px, py)')) return { result: { value: 'Upload' } };
        if (expr.includes("const ID = '__ntapi_overlay'")) return { result: { value: true } };
        if (expr.includes('return document.body ? (document.body.innerText')) return { result: { value: state.bodyText } };
        if (expr.includes('el.dispatchEvent(new Event(\'change\'')) return { result: { value: true } };
        return { result: { value: state.evalValue } };
      }
      return {};
    },
  };
}

const windows = [];
let windowSeq = 0;

function makePageContents() {
  const wc = new EventEmitter();
  wc.currentUrl = 'about:blank';
  wc.title = '';
  wc.debugger = fakeDebugger(wc);
  wc.loadURL = async (url) => { wc.currentUrl = url; wc.title = `Title for ${url}`; };
  wc.getURL = () => wc.currentUrl;
  wc.getTitle = () => wc.title;
  wc.setWindowOpenHandler = (fn) => { wc.windowOpenHandler = fn; };
  wc.capturePage = async () => ({ toPNG: () => Buffer.from('fallback-png') });
  wc.isDestroyed = () => false;
  wc.stop = () => {};
  wc.focus = () => {};
  wc.downloadURL = (url) => {
    setTimeout(() => {
      const item = {
        path: '',
        doneFn: null,
        getFilename: () => 'video.bin',
        setSavePath(p) { this.path = p; },
        getSavePath() { return this.path; },
        getTotalBytes: () => 4,
        getURL: () => url,
        once(event, fn) { if (event === 'done') this.doneFn = fn; },
      };
      ses.emit('will-download', { preventDefault() {} }, item, wc);
      setTimeout(() => {
        try { if (item.path) fs.writeFileSync(item.path, '1234'); } catch {}
        if (item.doneFn) item.doneFn({}, 'completed');
      }, 10);
    }, 5);
  };
  return wc;
}

function FakeWebContentsView(options) {
  const view = { options, bounds: null };
  view.webContents = makePageContents();
  view.setBounds = (bounds) => { view.bounds = { ...bounds }; };
  view.getBounds = () => view.bounds;
  return view;
}

function FakeBrowserWindow(options) {
  const win = new EventEmitter();
  windowSeq += 1;
  win.id = windowSeq;
  win.options = options;
  win.focused = true;
  win.destroyed = false;
  win.visible = false;
  win.toolbarMessages = [];
  win.childViews = [];
  win.width = options.width || 1180;
  win.height = options.height || 820;
  // The window's own webContents is the local toolbar, not the page.
  const toolbarWc = new EventEmitter();
  toolbarWc.currentUrl = '';
  toolbarWc.title = '';
  toolbarWc.loadURL = async (url) => {
    toolbarWc.currentUrl = url;
    queueMicrotask(() => toolbarWc.emit('did-finish-load'));
  };
  toolbarWc.getURL = () => toolbarWc.currentUrl;
  toolbarWc.getTitle = () => toolbarWc.title;
  toolbarWc.send = (channel, state) => { win.toolbarMessages.push({ channel, state }); };
  toolbarWc.focus = () => { toolbarWc.focused = true; };
  toolbarWc.isDestroyed = () => false;
  win.webContents = toolbarWc;
  win.contentView = {
    addChildView(view) { win.childViews.push(view); win.pageView = view; },
    removeChildView(view) { win.childViews = win.childViews.filter((v) => v !== view); },
  };
  win.getContentSize = () => [win.width, win.height];
  win.show = () => { win.visible = true; };
  win.showInactive = () => { win.visible = true; win.inactive = true; };
  win.focus = () => { win.focused = true; win.emit('focus'); };
  win.setTitle = () => {};
  win.isFocused = () => win.focused;
  win.close = () => { win.destroyed = true; win.emit('closed'); };
  win.destroy = () => { win.destroyed = true; win.emit('closed'); };
  windows.push(win);
  return win;
}

const ses = new EventEmitter();
ses.partitionName = '';
const session = {
  fromPartition(name) { ses.partitionName = name; return ses; },
};

function makeExtension() {
  const extState = { calls: [], connected: false, modeStatus: null };
  return {
    extState,
    start: async () => { extState.started = true; },
    stop: async () => { extState.stopped = true; },
    status: () => ({ enabled: true, connected: extState.connected, port: 51789, extensionVersion: '1.2.3' }),
    call: async (cmd, args) => { extState.calls.push({ cmd, args }); return { fromExtension: true, cmd, tabId: 9 }; },
    targetFor: (tab) => ({ ok: true, tabId: Number.isInteger(tab) ? tab : 42 }),
    onStatus: () => () => {},
    onActivity: () => () => {},
    onExtensionEvent: () => () => {},
  };
}

(async () => {
  const events = [];
  const ipc = new EventEmitter();
  const internal = createInternalBrowser({
    BrowserWindow: FakeBrowserWindow,
    WebContentsView: FakeWebContentsView,
    ipcMain: ipc,
    session,
    partition: 'persist:ntapi-test',
    downloadDir,
    onEvent: (event) => events.push(event),
  });
  const extension = makeExtension();
  const router = createBrowserRouter({
    extension,
    internal,
    mode: () => 'internal',
    auditPath,
    checkUpload: checkUploadFiles,
  });

  check('normalizeMode defaults to internal and accepts extension', normalizeMode('nonsense') === 'internal' && normalizeMode('extension') === 'extension');

  // --- router status and mode switching ---
  let s = router.status();
  check('router defaults to internal engine and reports ready', s.mode === 'internal' && s.connected === true && s.extensionConnected === false, JSON.stringify(s));
  router.setMode('extension');
  s = router.status();
  check('router can switch to extension engine', s.mode === 'extension' && s.connected === false && s.port === 51789, JSON.stringify(s));
  const extResult = await router.call('tabs', {});
  check('extension mode routes calls to extension bridge', extResult.fromExtension === true && extension.extState.calls.length === 1, JSON.stringify(extResult));
  router.setMode('internal');

  // --- open / tabs / goto / read / snapshot / eval / screenshot ---
  const opened = await router.call('open', { url: 'example.com', foreground: false });
  check('open adds https and returns tabId, title, url', opened.tabId === 1 && opened.url === 'https://example.com' && /Title for/.test(opened.title), JSON.stringify(opened));
  check('partition comes from session.fromPartition', ses.partitionName === 'persist:ntapi-test', ses.partitionName);
  const firstWin = windows[0];
  check('new window uses isolated partition session and toolbar preload', firstWin.options.webPreferences.session === ses && firstWin.options.webPreferences.nodeIntegration === false && firstWin.options.webPreferences.contextIsolation === true && /browser-chrome-preload\.js$/.test(firstWin.options.webPreferences.preload || ''));
  check('toolbar is the window webContents and the page is a child WebContentsView', /^data:text\/html/.test(firstWin.webContents.currentUrl) && firstWin.pageView && firstWin.pageView.webContents !== firstWin.webContents && firstWin.childViews.length === 1);
  check('page view sits below the 46px address bar', firstWin.pageView && firstWin.pageView.bounds && firstWin.pageView.bounds.x === 0 && firstWin.pageView.bounds.y === 46 && firstWin.pageView.bounds.width === 1180 && firstWin.pageView.bounds.height === 774, JSON.stringify(firstWin.pageView && firstWin.pageView.bounds));
  check('page view uses its own isolated partition session', firstWin.pageView.options.webPreferences.session === ses && firstWin.pageView.options.webPreferences.nodeIntegration === false && firstWin.pageView.options.webPreferences.contextIsolation === true);
  check('toolbar gets the page URL and loading state', firstWin.toolbarMessages.some((m) => m.channel === 'ntapi-browser-state' && m.state.url === 'https://example.com' && m.state.loading === false), JSON.stringify(firstWin.toolbarMessages.slice(-3)));
  check('foreground:false shows window without focusing', firstWin.visible === true && firstWin.inactive === true);
  check('open attaches debugger to the page view and enables Page/Runtime/Network', state.commands.some((c) => c.method === 'Page.enable') && state.commands.some((c) => c.method === 'Runtime.enable') && state.commands.some((c) => c.method === 'Network.enable'));

  const tabs = await router.call('tabs', {});
  check('tabs lists internal tabs', tabs.tabs.length === 1 && tabs.tabs[0].id === 1 && tabs.tabs[0].url === 'https://example.com', JSON.stringify(tabs));
  const realTabs = await router.call('tabs-real', { match: 'example' });
  check('tabs-real marks agent tab and filters by match', realTabs.tabs.length === 1 && realTabs.tabs[0].agent === true && realTabs.tabs[0].blank === false);

  ipc.emit('ntapi-browser-toolbar', { sender: firstWin.webContents }, { type: 'go', url: 'example.org/page' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  check('address bar go navigates the page view and updates toolbar state', firstWin.pageView.webContents.currentUrl === 'https://example.org/page' && firstWin.toolbarMessages.some((m) => m.state.url === 'https://example.org/page'), JSON.stringify(firstWin.toolbarMessages.slice(-3)));
  ipc.emit('ntapi-browser-toolbar', { sender: firstWin.webContents }, { type: 'go', url: 'hello world' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  check('address bar turns a plain phrase into a web search', /^https:\/\/www\.google\.com\/search\?q=hello%20world$/.test(firstWin.pageView.webContents.currentUrl), firstWin.pageView.webContents.currentUrl);
  firstWin.width = 900;
  firstWin.height = 700;
  firstWin.emit('resize');
  check('page view resizes with the window below the toolbar', firstWin.pageView.bounds.width === 900 && firstWin.pageView.bounds.height === 654 && firstWin.pageView.bounds.y === 46, JSON.stringify(firstWin.pageView.bounds));
  firstWin.width = 1180;
  firstWin.height = 820;
  firstWin.emit('resize');
  ipc.emit('ntapi-browser-toolbar', { sender: firstWin.pageView.webContents }, { type: 'go', url: 'https://not-allowed.example' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  check('a toolbar message from the page view is ignored', firstWin.pageView.webContents.currentUrl === 'https://www.google.com/search?q=hello%20world', firstWin.pageView.webContents.currentUrl);
  const went = await router.call('goto', { tab: 1, url: 'https://example.org/page' });
  check('goto changes the tab URL', went.url === 'https://example.org/page', JSON.stringify(went));

  const read = await router.call('read', { tab: 1 });
  check('read returns page text and summary', read.text === state.bodyText && read.url === 'https://example.org/page', JSON.stringify(read));

  const snap = await router.call('snapshot', { tab: 1 });
  check('snapshot returns nodes with frameId and fileInputs', snap.nodes.length === 1 && snap.nodes[0].ref === 'e1' && snap.nodes[0].frameId === '' && snap.fileInputs.total === 0, JSON.stringify(snap));

  const evalRes = await router.call('eval', { tab: 1, expression: '1 + 2' });
  check('eval returns the value', evalRes.value === 3, JSON.stringify(evalRes));

  const shot = await router.call('screenshot', { tab: 1 });
  check('screenshot returns base64 PNG', shot.data === state.png && shot.mimeType === 'image/png', JSON.stringify(shot));

  // --- type ---
  state.typedValue = '';
  const typed = await router.call('type', { tab: 1, selector: '#name', text: 'hello', clear: true });
  check('type inserts text through CDP and reports keyboard', typed.typed === 5 && typed.via === 'keyboard' && state.typedValue === 'hello', JSON.stringify(typed));

  // --- click, chooser intercept, and pending chooser upload ---
  state.chooserOnClick = false;
  state.chooserSent = false;
  const clicked = await router.call('click', { tab: 1, selector: '#send' });
  check('click reports detected DOM change', clicked.clicked === 'Upload' && clicked.changed === true && clicked.mutations === 1, JSON.stringify(clicked));
  check('click leaves chooser interception disabled after returning', state.commands.some((c) => c.method === 'Page.setInterceptFileChooserDialog' && c.params.enabled === false));

  state.chooserOnClick = true;
  state.chooserSent = false;
  const chooserClick = await router.call('click', { tab: 1, selector: '#upload' });
  check('click that opens a file picker reports fileChooserOpened', chooserClick.fileChooserOpened === true && chooserClick.chooser.backendNodeId === 88 && /browser_upload/.test(chooserClick.nextStep), JSON.stringify(chooserClick));
  state.chooserOnClick = false;
  const upload = await router.call('upload', { tab: 1, files: [uploadFile] });
  check('upload consumes the held picker via pending-chooser', upload.via === 'pending-chooser' && upload.count === 1 && upload.attached[0] === 'clip.txt', JSON.stringify(upload));

  // --- key ---
  const keyRes = await router.call('key', { tab: 1, key: 'Enter' });
  check('key dispatches named key and reports pressed', keyRes.pressed === 'Enter' && keyRes.tabId === 1, JSON.stringify(keyRes));
  check('key sends keyDown and keyUp', state.commands.filter((c) => c.method === 'Input.dispatchKeyEvent').length >= 2);

  // --- agent pointer overlay (the built-in browser draws where the agent acts,
  // the same feedback the Chrome extension gives) -----------------------------
  {
    const exprOf = (c) => String((c.params && c.params.expression) || '');
    const pointerAt = (from) => state.commands.slice(from).filter((c) => c.method === 'Runtime.evaluate' && /__point\s*\(/.test(exprOf(c)));
    const overlayAt = (from) => state.commands.slice(from).filter((c) => c.method === 'Runtime.evaluate' && /const ID = '__ntapi_overlay'/.test(exprOf(c)));
    const shown = (pts, kind) => pts.length > 0 && new RegExp(`__point\\(\\s*50\\s*,\\s*60\\s*,\\s*["']${kind}["']`).test(exprOf(pts[pts.length - 1]));

    const hoverMark = state.commands.length;
    await router.call('hover', { tab: 1, selector: '#send' });
    const hoverPts = pointerAt(hoverMark);
    check('hover draws the agent pointer at the target', shown(hoverPts, 'hover'), JSON.stringify(hoverPts.map(exprOf)));
    const hoverOverlay = overlayAt(hoverMark);
    check('the overlay is installed before the pointer moves', hoverOverlay.length > 0 && hoverPts.length > 0 && state.commands.indexOf(hoverOverlay[0]) < state.commands.indexOf(hoverPts[0]));
    check('the pointer overlay is not moved by the real mouse API', !state.commands.slice(hoverMark).some((c) => c.method === 'Runtime.evaluate' && /__point\s*\(/.test(exprOf(c)) && /Input\.dispatchMouseEvent/.test(exprOf(c))));

    const clickMark = state.commands.length;
    await router.call('click', { tab: 1, selector: '#send' });
    check('click draws the agent pointer before pressing', shown(pointerAt(clickMark), 'click'), JSON.stringify(pointerAt(clickMark).map(exprOf)));
    const firstPress = state.commands.slice(clickMark).find((c) => c.method === 'Input.dispatchMouseEvent' && c.params && c.params.type === 'mousePressed');
    const clickPoint = pointerAt(clickMark)[0];
    check('the pointer is drawn before the real click lands', Boolean(firstPress && clickPoint) && state.commands.indexOf(clickPoint) < state.commands.indexOf(firstPress));

    const doubleMark = state.commands.length;
    await router.call('click', { tab: 1, selector: '#send', clickCount: 2 });
    check('double-click labels the pointer as double', shown(pointerAt(doubleMark), 'double'), JSON.stringify(pointerAt(doubleMark).map(exprOf)));

    const rightMark = state.commands.length;
    await router.call('click', { tab: 1, selector: '#send', button: 'right' });
    check('right-click labels the pointer as right', shown(pointerAt(rightMark), 'right'), JSON.stringify(pointerAt(rightMark).map(exprOf)));

    const dragMark = state.commands.length;
    await router.call('drag', { tab: 1, selector: '#send', toSelector: '#send' });
    const dragPts = pointerAt(dragMark);
    const dragExpr = dragPts.length ? exprOf(dragPts[dragPts.length - 1]) : '';
    check('drag draws the pointer and its destination', shown(dragPts, 'drag') && /__point\(\s*50\s*,\s*60\s*,\s*["']drag["'][^)]*,\s*50\s*,\s*60\s*\)/.test(dragExpr), dragExpr);

    const fillMark = state.commands.length;
    await router.call('fill', { tab: 1, fields: [{ selector: '#name', value: 'abc' }] });
    check('typing in a field shows the pointer there', shown(pointerAt(fillMark), 'type'), JSON.stringify(pointerAt(fillMark).map(exprOf)));
  }

  // --- console, network, userStop events ---
  const win = windows[0];
  win.pageView.webContents.debugger.emit('Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'boom' }] });
  win.pageView.webContents.debugger.emit('Network.requestWillBeSent', { requestId: 'r1', request: { method: 'GET', url: 'https://example.org/api' }, type: 'XHR' });
  win.pageView.webContents.debugger.emit('Network.responseReceived', { requestId: 'r1', response: { status: 500, mimeType: 'application/json' } });
  win.pageView.webContents.debugger.emit('Network.loadingFinished', { requestId: 'r1' });
  const logs = await router.call('console', { tab: 1, onlyErrors: true });
  check('console captures errors', logs.entries.length === 1 && logs.entries[0].text === 'boom', JSON.stringify(logs));
  const net = await router.call('network', { tab: 1, onlyFailed: true });
  check('network records failed status', net.requests.length === 1 && net.requests[0].status === 500 && net.requests[0].url === 'https://example.org/api', JSON.stringify(net));
  win.pageView.webContents.debugger.emit('Runtime.bindingCalled', { name: '__ntapiStop', payload: 'stop' });
  check('Stop overlay binding emits userStop event', events.some((e) => e.event === 'userStop' && e.tabId === 1), JSON.stringify(events));

  // --- download ---
  const dl = await router.call('download', { tab: 1, url: 'https://example.org/video.bin' });
  check('download completes and reports file details', dl.download.state === 'completed' && dl.download.name === 'video.bin' && dl.download.bytes === 4 && dl.download.path.startsWith(downloadDir), JSON.stringify(dl));
  check('download file exists on disk', fs.existsSync(dl.download.path) && fs.readFileSync(dl.download.path, 'utf8') === '1234');

  // --- close ---
  const closed = await router.call('close', { tab: 1 });
  check('close destroys tab and updates status', closed.closed[0] === 1 && internal.status().tabs === 0 && windows[0].destroyed === true, JSON.stringify(closed));
  check('closed tab emits tabClosed event', events.some((e) => e.event === 'tabClosed' && e.tabId === 1));

  const blank = await internal.openWindow();
  const blankWin = windows[windows.length - 1];
  check('openWindow creates a blank tab with the address bar focused', blank.opened === true && blank.url === 'about:blank' && blankWin.pageView.webContents.currentUrl === 'about:blank' && blankWin.toolbarMessages.some((m) => m.channel === 'ntapi-browser-state' && m.state.focusAddress === true), JSON.stringify({ blank, messages: blankWin.toolbarMessages.slice(-2) }));
  const focusedAgain = await internal.openWindow();
  check('openWindow focuses the existing tab instead of opening another', focusedAgain.opened === false && focusedAgain.focused === true && focusedAgain.tabId === blank.tabId && windows.length === 2, JSON.stringify(focusedAgain));
  await router.call('close', { tab: blank.tabId });
  internal.closeAll();
  const auditLines = fs.existsSync(auditPath) ? fs.readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean) : [];
  check('internal calls are written to the audit log with engine internal', auditLines.length >= 10 && auditLines.every((line) => JSON.parse(line).engine === 'internal'), `lines=${auditLines.length}`);
  await router.start();
  check('router start starts the extension bridge', extension.extState.started === true);
  check('router keeps extension port in status while internal is active', router.status().port === 51789 && router.status().mode === 'internal');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('FAIL crashed:', err && err.stack ? err.stack : err);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  process.exit(1);
});
