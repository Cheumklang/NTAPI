'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('ntapi', {
  pickFolder: () => ipcRenderer.invoke('fs:pickFolder'),
  pickImages: () => ipcRenderer.invoke('fs:pickImages'),
  pickChatBackground: () => ipcRenderer.invoke('fs:pickChatBackground'),
  clearChatBackground: () => ipcRenderer.invoke('fs:clearChatBackground'),

  /**
   * Electron dropped `File.path` in v32 — the supported way to turn a dropped or
   * pasted File into a real filesystem path is webUtils.getPathForFile(), which is
   * only available in the preload. Returns '' when the path cannot be resolved.
   */
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },

  boot: () => ipcRenderer.invoke('app:boot'),
  setPrefs: (patch) => ipcRenderer.invoke('prefs:set', patch),
  /**
   * The saved theme, read before the first paint.
   *
   * The value arrives as a renderer argument (`--ntapi-theme=light`) because a
   * synchronous IPC deadlocks whenever the page is loaded without a main process
   * answering — which is how every window check in scripts/ loads it. Reading an
   * argument cannot hang, and it is available in <head>, before anything is drawn.
   */
  getThemeSync: () => {
    try {
      const arg = process.argv.find((a) => typeof a === 'string' && a.startsWith('--ntapi-theme='));
      if (arg) return arg.slice('--ntapi-theme='.length) || null;
      // No argument means an older main process, or no main process at all (a page
      // loaded by one of the window checks). Return nothing rather than make a
      // synchronous IPC call that blocks forever with nobody listening.
      return null;
    } catch {
      return null;
    }
  },
  getSettings: (cwd) => ipcRenderer.invoke('settings:get', { cwd }),
  profileGet: () => ipcRenderer.invoke('profile:get'),
  profileSet: (patch) => ipcRenderer.invoke('profile:set', patch),
  accountLock: () => ipcRenderer.invoke('account:lock'),
  accountDelete: (password) => ipcRenderer.invoke('account:delete', { password }),
  accountRename: (name) => ipcRenderer.invoke('account:rename', { name }),
  accountChangePassword: (currentPassword, newPassword) =>
    ipcRenderer.invoke('account:changePassword', { currentPassword, newPassword }),
  accountRemovePassword: (currentPassword) =>
    ipcRenderer.invoke('account:changePassword', { currentPassword, removePassword: true }),
  // MCP config: the app's own <data>/mcp.json, edited from Settings.
  mcpGet: () => ipcRenderer.invoke('mcp:get'),
  mcpSet: (payload) => ipcRenderer.invoke('mcp:set', payload),
  // Version/runtime/OS, for the "copy system info" button and crash reports.
  systemInfo: (payload) => ipcRenderer.invoke('app:systemInfo', payload || {}),
  // One line kept on disk by the main process. Used by the transcript when a
  // repaint could not draw a message: the visible chat would otherwise just be
  // short, with nothing to point at afterwards.
  uiLog: (line) => ipcRenderer.send('ui:log', String(line || '')),
  // "The window has painted something." The update splash stays up until this
  // arrives, so closing it early would uncover an empty window.
  uiReady: () => ipcRenderer.send('ui:ready'),
  // Browser control runs whenever NTAPI runs; this only reports its state.
  browserStatus: () => ipcRenderer.invoke('browser:status'),
  browserSetEngine: (engine) => ipcRenderer.invoke('browser:setEngine', { engine }),
  browserInstallInfo: () => ipcRenderer.invoke('browser:installInfo'),
  browserOpenFolder: () => ipcRenderer.invoke('browser:openFolder'),
  browserOpenWindow: () => ipcRenderer.invoke('browser:openWindow'),
  onBrowserStatus: on('browser:status'),
  onBrowserActivity: on('browser:activity'),

  // Coarena key: the renderer sees status only, never the key itself.
  providerKeyHealth: () => ipcRenderer.invoke('providers:key-health'),
  coarenaStatus: () => ipcRenderer.invoke('coarena:status'),
  coarenaSetKey: (key) => ipcRenderer.invoke('coarena:setKey', { key }),
  coarenaClearKey: () => ipcRenderer.invoke('coarena:clearKey'),
  zroStatus: () => ipcRenderer.invoke('zro:status'),
  zroSetKey: (key) => ipcRenderer.invoke('zro:setKey', { key }),
  zroClearKey: () => ipcRenderer.invoke('zro:clearKey'),
  nvidiaStatus: () => ipcRenderer.invoke('nvidia:status'),
  nvidiaSetKey: (key) => ipcRenderer.invoke('nvidia:setKey', { key }),
  nvidiaClearKey: () => ipcRenderer.invoke('nvidia:clearKey'),
  tokenharborStatus: () => ipcRenderer.invoke('tokenharbor:status'),
  tokenharborSetKey: (key) => ipcRenderer.invoke('tokenharbor:setKey', { key }),
  tokenharborClearKey: () => ipcRenderer.invoke('tokenharbor:clearKey'),
  tokenrouterStatus: () => ipcRenderer.invoke('tokenrouter:status'),
  tokenrouterSetKey: (key) => ipcRenderer.invoke('tokenrouter:setKey', { key }),
  tokenrouterClearKey: () => ipcRenderer.invoke('tokenrouter:clearKey'),
  llm7Status: () => ipcRenderer.invoke('llm7:status'),
  llm7SetKey: (key) => ipcRenderer.invoke('llm7:setKey', { key }),
  llm7ClearKey: () => ipcRenderer.invoke('llm7:clearKey'),
  deepseekStatus: () => ipcRenderer.invoke('deepseek:status'),
  deepseekSetKey: (key) => ipcRenderer.invoke('deepseek:setKey', { key }),
  deepseekClearKey: () => ipcRenderer.invoke('deepseek:clearKey'),
  openaiStatus: () => ipcRenderer.invoke('openai:status'),
  openaiSetKey: (key) => ipcRenderer.invoke('openai:setKey', { key }),
  openaiClearKey: () => ipcRenderer.invoke('openai:clearKey'),
  anthropicStatus: () => ipcRenderer.invoke('anthropic:status'),
  anthropicSetKey: (key) => ipcRenderer.invoke('anthropic:setKey', { key }),
  anthropicClearKey: () => ipcRenderer.invoke('anthropic:clearKey'),
  googleStatus: () => ipcRenderer.invoke('google:status'),
  googleSetKey: (key) => ipcRenderer.invoke('google:setKey', { key }),
  googleClearKey: () => ipcRenderer.invoke('google:clearKey'),
  zaiStatus: () => ipcRenderer.invoke('zai:status'),
  zaiSetKey: (key) => ipcRenderer.invoke('zai:setKey', { key }),
  zaiClearKey: () => ipcRenderer.invoke('zai:clearKey'),
  openrouterStatus: () => ipcRenderer.invoke('openrouter:status'),
  openrouterSetKey: (key) => ipcRenderer.invoke('openrouter:setKey', { key }),
  openrouterClearKey: () => ipcRenderer.invoke('openrouter:clearKey'),
  kiloStatus: () => ipcRenderer.invoke('kilo:status'),
  kiloSetKey: (key) => ipcRenderer.invoke('kilo:setKey', { key }),
  kiloClearKey: () => ipcRenderer.invoke('kilo:clearKey'),
  cloudflareStatus: () => ipcRenderer.invoke('cloudflare:status'),
  // Two fields, one credential: the account id and the token are validated and
  // saved together, so there is one call rather than two half-saves.
  cloudflareSetKey: (key, accountId) => ipcRenderer.invoke('cloudflare:setKey', { key, accountId }),
  cloudflareClearKey: () => ipcRenderer.invoke('cloudflare:clearKey'),
  mistralStatus: () => ipcRenderer.invoke('mistral:status'),
  mistralSetKey: (key) => ipcRenderer.invoke('mistral:setKey', { key }),
  mistralClearKey: () => ipcRenderer.invoke('mistral:clearKey'),
  grokStatus: () => ipcRenderer.invoke('grok:status'),
  grokSetKey: (key) => ipcRenderer.invoke('grok:setKey', { key }),
  // Which providers a model may borrow, and the switch that allows it.
  grokClearKey: () => ipcRenderer.invoke('grok:clearKey'),
  pollinationsStatus: () => ipcRenderer.invoke('pollinations:status'),
  pollinationsSetKey: (key) => ipcRenderer.invoke('pollinations:setKey', { key }),
  pollinationsClearKey: () => ipcRenderer.invoke('pollinations:clearKey'),
  // "Update model list": re-read every configured provider's catalog now,
  // instead of waiting out the ten-minute cache.
  modelsRefresh: () => ipcRenderer.invoke('models:refresh'),
  // "Check models": one small request per model on the saved keys (see model-probe.js).
  modelsProbeStatus: () => ipcRenderer.invoke('models:probeStatus'),
  modelsFetchAll: () => ipcRenderer.invoke('models:fetchAll'),
  modelsFetchAllState: () => ipcRenderer.invoke('models:fetchAllState'),
  modelsFetchAllPreview: () => ipcRenderer.invoke('models:fetchAllPreview'),
  onModelsFetchAllProgress: on('models:fetchAllProgress'),
  // Re-read just one provider's catalog, keeping its saved key unchanged.
  providerRefresh: (provider) => ipcRenderer.invoke('provider:refresh', { provider }),
  // ntfy: rooms of push notifications, driven from the sidebar chip.
  ntfyState: () => ipcRenderer.invoke('ntfy:state'),
  ntfyInit: () => ipcRenderer.invoke('ntfy:init'),
  ntfySetServer: (server) => ipcRenderer.invoke('ntfy:setServer', { server }),
  ntfySetSummary: (enabled, limit, source) => ipcRenderer.invoke('ntfy:setSummary', { enabled, limit, source }),
  ntfySetEnabled: (enabled) => ipcRenderer.invoke('ntfy:setEnabled', { enabled }),
  ntfySetNotify: (patch) => ipcRenderer.invoke('ntfy:setNotify', patch),
  ntfySummarize: (payload) => ipcRenderer.invoke('ntfy:summarize', payload),
  ntfyAddTopic: (name) => ipcRenderer.invoke('ntfy:addTopic', { name }),
  ntfyRemoveTopic: () => ipcRenderer.invoke('ntfy:removeTopic'),
  ntfySignup: (username, password, email) => ipcRenderer.invoke('ntfy:signup', { username, password, email }),
  ntfyLogin: (username, password) => ipcRenderer.invoke('ntfy:login', { username, password }),
  ntfyLogout: () => ipcRenderer.invoke('ntfy:logout'),
  ntfyPublish: (payload) => ipcRenderer.invoke('ntfy:publish', payload),
  onNtfyEvent: on('ntfy:event'),
  // The local vision model (llama.cpp). Setup downloads ~5.8 GB and reports
  // progress on `onLlamaCppProgress`, so the window can paint a real bar.
  llamacppStatus: () => ipcRenderer.invoke('llamacpp:status'),
  llamacppSetup: () => ipcRenderer.invoke('llamacpp:setup'),
  llamacppCancel: () => ipcRenderer.invoke('llamacpp:cancel'),
  llamacppRemove: () => ipcRenderer.invoke('llamacpp:remove'),
  llamacppSetEnabled: (enabled) => ipcRenderer.invoke('llamacpp:setEnabled', { enabled }),
  onLlamaCppProgress: on('llamacpp:progress'),
  visionGet: () => ipcRenderer.invoke('vision:get'),
  visionSet: (mode) => ipcRenderer.invoke('vision:set', { mode }),
  listSkills: (opts) => ipcRenderer.invoke('skills:list', opts),
  pickSettingsFolder: () => ipcRenderer.invoke('settings:pickFolder'),
  revealPath: (p) => ipcRenderer.invoke('settings:reveal', p),

  openTab: (opts) => ipcRenderer.invoke('tab:open', opts),
  resumeRecent: (cwd) => ipcRenderer.invoke('tab:resumeRecent', cwd),
  activateTab: (tabId) => ipcRenderer.invoke('tab:activate', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tab:close', tabId),
  listTabs: () => ipcRenderer.invoke('tab:list'),
  getTabState: (tabId, opts) => ipcRenderer.invoke('tab:state', tabId, opts),
  // Same call, and it also clears that chat's dock badge: use it when the chat
  // is being shown to the reader, not when state is re-read in the background.
  readTabState: (tabId) => ipcRenderer.invoke('tab:state', tabId, { read: true }),
  getTabBusy: (tabId) => ipcRenderer.invoke('tab:busy', tabId),
  // Unsent composer text, kept against the session file so it survives a restart.
  tabDraft: (tabId, text) => ipcRenderer.invoke('tab:draft', { tabId, text }),

  listSessions: (cwd) => ipcRenderer.invoke('session:list', cwd),
  // Words inside saved chats, for the sidebar search box.
  searchSessions: (cwd, q) => ipcRenderer.invoke('session:search', { cwd, q }),
  exportSessionFile: (opts) => ipcRenderer.invoke('session:exportFile', opts),
  deleteSession: (cwd, sessionPath) => ipcRenderer.invoke('session:delete', { cwd, sessionPath }),
  clearSession: (tabId) => ipcRenderer.invoke('session:clear', tabId),
  clearPreview: (tabId) => ipcRenderer.invoke('session:clearPreview', tabId),
  deletePreview: (cwd, sessionPath) => ipcRenderer.invoke('session:deletePreview', { cwd, sessionPath }),
  renameSession: (tabId, name) => ipcRenderer.invoke('session:rename', { tabId, name }),
  renameSessionFile: (cwd, sessionPath, name) =>
    ipcRenderer.invoke('session:renameFile', { cwd, sessionPath, name }),
  // Pins and colours on saved chats, keyed by the session file on disk.
  getSessionColors: () => ipcRenderer.invoke('session:colors'),
  setSessionMark: (sessionPath, patch) =>
    ipcRenderer.invoke('session:mark', { sessionPath, ...(patch || {}) }),

  sendPrompt: (tabId, text, images, mode) =>
    ipcRenderer.invoke('prompt:send', { tabId, text, images, mode }),
  abort: (tabId) => ipcRenderer.invoke('prompt:abort', tabId),
  // Freeze/resume the agent between steps (the current step always finishes).
  pause: (tabId) => ipcRenderer.invoke('prompt:pause', tabId),
  resume: (tabId) => ipcRenderer.invoke('prompt:resume', tabId),
  takeBackPrompt: (tabId) => ipcRenderer.invoke('prompt:takeBack', tabId),
  // Resume the turn that just stopped on a spent allowance, from the window.
  retryPrompt: (tabId) => ipcRenderer.invoke('prompt:retry', tabId),
  setModel: (tabId, provider, id) => ipcRenderer.invoke('model:set', { tabId, provider, id }),
  fetchUsage: () => ipcRenderer.invoke('usage:fetch'),
  // USD → THB for the token panel's cost line (memoised for six hours).
  getUsdThb: () => ipcRenderer.invoke('fx:usdThb'),

  // Session toolbox: context meter, undo/redo, compaction, export, shell, @files.
  getStats: (tabId) => ipcRenderer.invoke('session:stats', tabId),
  undo: (tabId) => ipcRenderer.invoke('session:undo', tabId),
  redo: (tabId, entryId) => ipcRenderer.invoke('session:redo', { tabId, entryId }),
  compact: (tabId, instructions) => ipcRenderer.invoke('session:compact', { tabId, instructions }),
  // Older history in chunks: the chunk that ends before `before`, and the user
  // messages of the whole chat for "My messages".
  sessionHistoryRange: (tabId, before) => ipcRenderer.invoke('session:history-range', { tabId, before }),
  sessionUserIndex: (tabId) => ipcRenderer.invoke('session:user-index', { tabId }),
  exportSession: (tabId) => ipcRenderer.invoke('session:export', tabId),
  setThinking: (tabId, level) => ipcRenderer.invoke('session:thinking', { tabId, level }),
  runShell: (tabId, command) => ipcRenderer.invoke('shell:run', { tabId, command }),
  listChanges: (tabId) => ipcRenderer.invoke('changes:list', tabId),
  revertChanges: (tabId, path, all) => ipcRenderer.invoke('changes:revert', { tabId, path, all }),
  listFiles: (cwd, query) => ipcRenderer.invoke('fs:listFiles', { cwd, query }),
  respondQuestion: (id, answer) => ipcRenderer.invoke('question:respond', { id, answer }),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', String(url || '')),
  // Opens the shipped third-party licence notice (MIT requires it to be reachable).
  openNotices: () => ipcRenderer.invoke('app:openNotices'),
  // Terms, privacy notice, security policy and the licence itself, shipped with
  // the installer. The main process holds the allowlist of names.
  openDoc: (name) => ipcRenderer.invoke('app:openDoc', String(name || '')),
  // Declining the terms closes the program. The renderer asks; the main process
  // decides how it ends, so no window can be left running afterwards.
  quitApp: () => ipcRenderer.invoke('app:quit'),
  // The sponsor strip at the bottom of the sidebar. `sponsor:click` counts the
  // click as well as opening the link; the URL itself comes from the main
  // process, so the renderer never chooses where to go.
  sponsorGet: () => ipcRenderer.invoke('sponsor:get'),
  sponsorMedia: (id) => ipcRenderer.invoke('sponsor:media', String(id || '')),
  sponsorClick: (id) => ipcRenderer.invoke('sponsor:click', String(id || '')),
  // A publish landed after the window had already drawn the cached strip.
  onSponsorChanged: on('sponsor:changed'),
  readImage: (cwd, p) => ipcRenderer.invoke('fs:readImage', { cwd, path: p }),
  readMedia: (cwd, p) => ipcRenderer.invoke('fs:readMedia', { cwd, path: p }),
  revealPath: (cwd, p) => ipcRenderer.invoke('fs:revealPath', { cwd, path: p }),
  openPath: (cwd, p) => ipcRenderer.invoke('fs:openPath', { cwd, path: p }),
  // Right-click on a path in a reply: 'open' | 'reveal' | 'stat', anywhere on disk.
  pathAction: (cwd, p, action) => ipcRenderer.invoke('fs:pathAction', { cwd, path: p, action }),

  onBusy: on('agent:busy'),
  onDelta: on('agent:delta'),
  onTextEnd: on('agent:textEnd'),
  onToolStart: on('agent:toolStart'),
  onToolUpdate: on('agent:toolUpdate'),
  onToolEnd: on('agent:toolEnd'),
  onHelper: on('agent:helper'),
  helperOptions: (tabId) => ipcRenderer.invoke('helper:options', tabId),
  onNotice: on('agent:notice'),
  // A compaction that is still running: the bar stays until `running: false`.
  onCompaction: on('agent:compaction'),
  onError: on('agent:error'),
  onAd: on('ads:show'),
  openAd: (url) => ipcRenderer.invoke('ads:open', url),
  rotateAd: (opts) => ipcRenderer.invoke('ads:rotate', opts),
  onSettled: on('agent:settled'),
  onRecovered: on('agent:recovered'),
  onTurnStart: on('agent:turnStart'),
  onReaction: on('agent:reaction'),
  onTodos: on('agent:todos'),
  onQuestion: on('agent:question'),
  onQuestionClosed: on('agent:question-closed'),
  onBashStart: on('agent:bashStart'),
  onBashChunk: on('agent:bashChunk'),
  onBashEnd: on('agent:bashEnd'),
  onHistory: on('agent:history'),
  onChanges: on('agent:changes'),
  onModelChanged: on('model:changed'),
  onSessionName: on('session:name'),
  onApprovalRequest: on('approval:request'),
  onOutsideRequest: on('outside:request'),
  onOutsideClosed: on('outside:closed'),
  respondOutside: (id, choice) => ipcRenderer.invoke('outside:respond', { id, choice }),
  respondApproval: (id, allow, opts = {}) =>
    ipcRenderer.invoke('approval:respond', { id, allow, ...opts }),
  getApprovalMode: () => ipcRenderer.invoke('approval:getMode'),
  setApprovalMode: (opts = {}) => ipcRenderer.invoke('approval:setMode', opts),
  onApprovalMode: on('approval:mode'),

  // Desktop control (Linux AT-SPI). Off until the user turns the switch on; the
  // main process is the gate, so these calls only carry the decision.
  systemGetState: () => ipcRenderer.invoke('system:getState'),
  systemInstallStop: () => ipcRenderer.invoke('system:installStop'),
  systemProbe: () => ipcRenderer.invoke('system:probe'),
  systemSetEnabled: (enabled) => ipcRenderer.invoke('system:setEnabled', { enabled: Boolean(enabled) }),
  onSystemState: on('system:state'),
  onSystemStopped: on('system:stopped'),
  onLog: on('app:log'),

  // Account on this machine (each computer signs in with its own allowance).
  accountStatus: () => ipcRenderer.invoke('account:status'),
  accountSignIn: () => ipcRenderer.invoke('account:signIn'),
  accountSignOut: () => ipcRenderer.invoke('account:signOut'),
  resetNtapiSession: () => ipcRenderer.invoke('account:resetSession'),

  // In-app GitHub sign-in (browser connect flow).
  authStart: () => ipcRenderer.invoke('auth:start'),
  authCancel: () => ipcRenderer.invoke('auth:cancel'),
  authOpenBrowser: () => ipcRenderer.invoke('auth:openBrowser'),
  authCopyCode: () => ipcRenderer.invoke('auth:copyCode'),
  copyText: (text) => ipcRenderer.invoke('app:copyText', String(text ?? '')),
  // `/reload`: a fresh process, so new skills and pulled code are read.
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
  onAuthStatus: on('auth:status'),

  // Custom frameless window controls.
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggleMaximize'),
  closeWindow: () => ipcRenderer.send('win:close'),
  getWinState: () => ipcRenderer.invoke('win:state'),
  onWinState: on('win:state'),

  // User-driven updates over GitHub Releases.
  getUpdateState: () => ipcRenderer.invoke('update:state'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: on('update:status'),
  onAppUpdated: on('app:updated'),

  // How many people are online right now (45 s heartbeat).
  getPresence: () => ipcRenderer.invoke('presence:get'),
  onPresence: on('presence:state'),

  // Native toast when a session finishes while the window is in the background.
  notifyDone: (p) => ipcRenderer.invoke('notify:done', p),
});
