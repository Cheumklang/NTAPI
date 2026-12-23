'use strict';


const { app, BrowserWindow, WebContentsView, ipcMain, dialog, nativeTheme, shell, clipboard, safeStorage: electronSafeStorage, Notification, globalShortcut, Menu, screen, session } = require('electron');

/*
 * A window the agent cannot read is a window it cannot press buttons in, and
 * that includes this app: Chromium keeps the accessibility tree inside the
 * renderer switched off unless it is asked for before the first window opens.
 * `app.setAccessibilitySupportEnabled` alone leaves the pane as one nameless
 * child, which is exactly what a snapshot of NTAPI used to come back with.
 */
/*
 * Rounded corners belong to the desktop, not to the stylesheet.
 *
 * While this window was transparent, the 10px radius in styles.css left the four
 * corners unpainted, and every environment that cannot composite alpha filled
 * them with black: Ubuntu showed four black wedges, and Windows 11 drew its own
 * rounded, shadowed edge on top of the CSS radius so neither looked rounded
 * (2026-11-26). Opaque window, no CSS radius — Windows 11 rounds it itself (see
 * `roundedCorners` below) and every other desktop gets a clean square.
 */
try {
  app.commandLine.appendSwitch('force-renderer-accessibility');
} catch {}
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');

/*
 * V8 compile cache. Every start parses the pi SDK bundle and this app's modules
 * from disk again; with the cache kept in the profile folder the next start reuses
 * the compiled code. Measured on Ubuntu 26.04 (Electron 38, 2026-12-19): the SDK
 * require went from about 320 ms to about 230 ms. Node itself drops stale entries
 * when a file or Electron changes, and a missing or unwritable folder only makes
 * the start as slow as it was before, so this never throws.
 */
try {
  const moduleApi = require('node:module');
  if (typeof moduleApi.enableCompileCache === 'function') {
    moduleApi.enableCompileCache(path.join(app.getPath('userData'), 'v8-compile-cache'));
  }
} catch {}

/**
 * Startup timings, on demand.
 *
 * `NTAPI_BOOT_TRACE=1` prints one `[boot] +Nms ...` line per milestone, and the
 * renderer's own marks arrive through `ui:log` on the same channel. Off by
 * default, so an ordinary start does no extra work and the console stays clean.
 */
const BOOT_TRACE = !!process.env.NTAPI_BOOT_TRACE;
function bootTrace(label) {
  if (!BOOT_TRACE) return;
  console.log(`[boot] +${Math.round(process.uptime() * 1000)}ms ${label}`);
}
bootTrace('main.js loaded');

/**
 * Update splash: the update replaces this .exe, so the app has to quit, and the
 * user was left staring at an empty desktop wondering whether to reopen it. The
 * installer spawns this same executable with `--ntapi-splash`; that copy owns a
 * small "updating" window and outlives the app.
 *
 * This has to happen before the single-instance lock below, otherwise the splash
 * would hand its argv to the running app and quit. A top-level `return` is legal
 * in a CommonJS module and stops the rest of this file from loading.
 */
if (process.argv.includes('--ntapi-splash')) {
  require('./update-splash').run();
  return;
}

const { migrateUserDataDir } = require('./user-data-migration');
const freepiPaths = require('./freepi-paths');

app.setName('NTAPI');
// The profile folder is named after the app, and it holds the key that
// decrypts saved provider keys. Copy the old folder once so an install from
// before the rename keeps working (see user-data-migration.js).
migrateUserDataDir({
  configDir: app.getPath('appData'),
  log: (message) => console.log('[userData]', message),
});
// Windows only shows toasts for an app whose AppUserModelID matches its
// shortcut/installer entry; electron-builder stamps this same id.
app.setAppUserModelId('ai.ntapi.desktop');

/*
 * Shared computer, separate people.
 *
 * With no profile selected this process is only the lock screen: it verifies a
 * password and relaunches the app with that person's folder as NTAPI_DATA_DIR.
 * The unlocked key is handed over in the relaunch environment and removed from
 * process.env immediately, so no child process can inherit it.
 */
if (!process.env.NTAPI_ACTIVE_PROFILE) {
  require('./profile-launcher').run();
  return;
}

const profileAccounts = require('./profile-accounts');
const ACTIVE_PROFILE_ID = process.env.NTAPI_ACTIVE_PROFILE || '';
const ACCOUNTS_ROOT = process.env.NTAPI_ACCOUNTS_ROOT || '';
const PROFILE_UNLOCK_HEX = process.env.NTAPI_PROFILE_UNLOCK || '';
delete process.env.NTAPI_PROFILE_UNLOCK;
// Keep the profile handoff out of every child process the app starts.
delete process.env.NTAPI_ACTIVE_PROFILE;
delete process.env.NTAPI_ACCOUNTS_ROOT;
let PROFILE_UNLOCK = null;
if (/^[0-9a-f]{64}$/i.test(PROFILE_UNLOCK_HEX)) {
  try {
    const buf = Buffer.from(PROFILE_UNLOCK_HEX, 'hex');
    if (buf.length === 32) PROFILE_UNLOCK = buf;
  } catch {}
}
const profileCipher = PROFILE_UNLOCK
  ? profileAccounts.createProfileSafeStorage(PROFILE_UNLOCK, electronSafeStorage)
  : null;
if (PROFILE_UNLOCK) PROFILE_UNLOCK.fill(0);
// Every provider key store and the ntfy config below takes a safeStorage-shaped
// cipher. Inside a signed-in profile that cipher is keyed by the person's
// password instead of the OS keychain, so another OS user or a copied data
// folder cannot read saved API keys.
const safeStorage = profileCipher || electronSafeStorage;

/** The signed-in local account, for the Settings panel and the lock button. */
function activeAccountInfo() {
  if (!ACTIVE_PROFILE_ID || !ACCOUNTS_ROOT) return null;
  try {
    const reg = profileAccounts.loadRegistry(ACCOUNTS_ROOT);
    const user = reg.users.find((u) => u.id === ACTIVE_PROFILE_ID);
    const pub = user ? profileAccounts.publicUser(user) : null;
    return {
      id: ACTIVE_PROFILE_ID,
      name: pub ? pub.name : '',
      picture: pub ? pub.picture : '',
      passwordless: pub ? pub.passwordless : false,
    };
  } catch {
    return null;
  }
}

const bridge = require('./ntapi-bridge');
const { messagesBeforeCompaction } = require('./compacted-history');
const { HISTORY_WINDOW, HISTORY_CHUNK, historyWindowStart, historyChunkStart } = require('./history-window');
const { createProbeStore } = require('./model-probe');
const { withoutTodoReminder } = require('./todo-nudge');
const { createLlamaCpp } = require('./llamacpp');
const { resetNtapiSession } = require('./session-reset');
const {
  createBrowserBridge,
  EXTENSION_ID,
  DEFAULT_PORT,
  CHROME_EXTENSIONS_URL,
  BROWSER_TOOLS,
  checkUploadFiles,
} = require('./browser-bridge');
const { createBrowserGateway } = require('./browser-gateway');
const { createInternalBrowser } = require('./browser-internal');
const { createBrowserRouter } = require('./browser-router');
const { createSystem, SYSTEM_STOP_HOTKEY } = require('./system');
const {
  isPolicy,
  normalizePolicy,
  policyFromLegacy,
  needsDialog,
} = require('./approval-policy');
const { formatSystemInfo, safeErrorMessage } = require('./system-info');
const { formatBugReport } = require('./bug-report');
const { sdkCandidatePaths } = require('./sdk-path');
const {
  isLimitError,
  isTransientThrottle,
  turnFailure,
} = require('./model-fallback');

/**
 * Keep a crash on disk so a report can reference it, and let the window offer
 * "copy system info" instead of dying silently. Deliberately does not quit: the
 * app stays usable and the log can be read.
 */
function logCrash(kind, detail) {
  // Boot timing lines from the renderer are only worth keeping while tracing;
  // written on every launch they filled crash.log with hundreds of non-crashes.
  if (kind === 'ui' && !BOOT_TRACE && String(detail).startsWith('[boot]')) return;
  try {
    const line = `[${new Date().toISOString()}] ${kind}: ${String(detail).slice(0, 8000)}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'crash.log'), line);
  } catch {}
}

/**
 * A line the renderer asked us to keep.
 *
 * The transcript has one failure mode that is invisible from here: a repaint that
 * stops halfway leaves the DOM showing a prefix of the chat, and the next launch
 * looks fine again. Without a line on disk there is nothing to debug afterwards,
 * so the renderer reports the gap and this writes it next to the real crashes.
 */
function logUi(line) {
  logCrash('ui', line);
  if (BOOT_TRACE) console.log('[boot-ui]', line);
}
// Launched from a desktop entry, stdout/stderr can be a closed pipe: every
// console.log then threw `write EPIPE` as an uncaught exception.
for (const stream of [process.stdout, process.stderr]) {
  try {
    stream.on('error', (err) => {
      if (err && err.code === 'EPIPE') return;
    });
  } catch {}
}
process.on('uncaughtException', (err) => {
  if (err && err.code === 'EPIPE') return;
  logCrash('uncaughtException', safeErrorMessage(err));
});
process.on('unhandledRejection', (reason) => logCrash('unhandledRejection', safeErrorMessage(reason)));
app.on('render-process-gone', (_event, contents, details) => {
  logCrash('render-process-gone', JSON.stringify(details));
  // A renderer that crashed (out of memory, GPU fault) left a blank window while
  // the chats kept running in this process. Reload it: the window reattaches to
  // the running tabs on boot. A kill or a clean exit is someone closing the app.
  const reason = details && details.reason;
  if (reason === 'clean-exit' || reason === 'killed') return;
  setTimeout(() => {
    try {
      if (contents && !contents.isDestroyed()) contents.reload();
    } catch {}
  }, 500);
});
const { diffLines } = require('./diff');
const { sessionDirName, sameWorkspace } = require('./session-paths');
const sessionExport = require('./session-export');
const {
  COLORS: SESSION_COLORS,
  applyMark,
  readMark,
  sortByMark,
  pruneMarks,
  markKey,
  migrateMarks,
} = require('./session-marks');
/*
 * The user's own words for a skill, and the star that pins it. Validated here
 * because `prefs:set` is a whitelist: the renderer may hand over this map and
 * nothing else. See `src/skill-notes.js` for why the skill's own files are
 * never touched.
 */
const { sanitizeSkillNotes } = require('./skill-notes');
/*
 * Pins and colours are keyed by the chat's own file name, not by a path: the
 * same session folder is spelled differently on each machine sharing it, and a
 * path-keyed mark written on one side cannot be read on the other (it survived
 * a restart as nothing). These thin wrappers keep every caller passing a plain
 * session path.
 */
const sessionMarkKey = (sessionPath) => markKey(sessionPath);
const readSessionMark = (marks, sessionPath) => readMark(marks, sessionPath);
const applySessionMark = (marks, sessionPath, patch) => applyMark(marks, sessionPath, patch);
const sortSessionsByMark = (marks, sessions) => sortByMark(marks, sessions);

const { friendlyProviderError, isDeadEndReply } = require('./provider-errors');
const userProfile = require('./user-profile');
const chatFolder = require('./chat-folder');
const chatHistory = require('./chat-history');
const { createChatGuard } = require('./chat-guard');
const { detectClientVersion, isUpgradeRequired: isUpgradeRequiredText, resolveClientVersionFloor, shouldAttemptUpgradeRetry, upgradedClientVersion } = require('./client-version');
let clientVersionReady = Promise.resolve();
const { normalize: normalizeSponsor } = require('./sponsor');
const sponsorFeed = require('./sponsor-feed');
// Sidebar rows from the chat files, read incrementally: see session-index.js.
const { readSessionInfos } = require('./session-index');

/*
 * Creatives are read from disk through their own scheme.
 *
 * This has to be registered before the app is ready, which is why it sits at the
 * top level rather than inside a handler: Electron decides what a scheme is
 * allowed to do (stream, be fetched, be shown by an <img>/<video>) during startup
 * and ignores registrations made after that.
 */
const { protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { openUrl } = require('./open-url');

/*
 * Which desktop entry this window belongs to.
 *
 * GNOME gives a window its dock icon by matching the window's app id (Wayland)
 * or WM_CLASS (X11) to a desktop entry it already knows about. Nothing declared
 * that, so the window was an orphan and the dock had no icon to show for it —
 * the entry on the Desktop is not one GNOME searches. `ntapi-launch.sh` installs
 * `~/.local/share/applications/ntapi.desktop` on every launch; this line is what
 * makes the running window answer with the same id.
 */
try {
  if (typeof app.setDesktopName === 'function') app.setDesktopName('ntapi.desktop');
} catch {}

try {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: sponsorFeed.MEDIA_SCHEME,
      privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
    },
  ]);
} catch {}
const { createProviderKeyStore } = require('./provider-key');
const { createNtfyService } = require('./ntfy-service');
const { summarizeWithProvider } = require('./provider-chat');
const { cleanAskModelList } = require('./ask-model');
const { unreadableProviders } = require('./key-health');
const { installSseErrorGuard } = require('./sse-error-guard');
const { readCoarenaKeyInfo, COARENA_PROVIDER, COARENA_BASE_URL } = require('./coarena');

// Some OpenAI-compatible gateways answer a streaming request with 200 and the
// failure inside the SSE body; without this pi would wait forever for a turn
// that already failed. Installed before any provider request can run.
installSseErrorGuard();
const { checkZroKey, ZRO_BASE_URL } = require('./zro');
const { checkNvidiaKey, NVIDIA_BASE_URL } = require('./nvidia');
const { checkTokenHarborKey, TOKENHARBOR_BASE_URL } = require('./tokenharbor');
const { checkTokenRouterKey, TOKENROUTER_BASE_URL } = require('./tokenrouter');
const { checkLlm7Key, LLM7_BASE_URL } = require('./llm7');
const { checkDeepSeekKey, DEEPSEEK_BASE_URL } = require('./deepseek');
const { checkZaiKey, ZAI_BASE_URL } = require('./zai');
const { checkOpenRouterKey, OPENROUTER_BASE_URL } = require('./openrouter');
const { checkKiloKey, KILO_BASE_URL } = require('./kilo');
const { checkCloudflareKey, discoverCloudflareAccount, cloudflareBaseUrl } = require('./cloudflare');
const { checkAnthropicKey, ANTHROPIC_BASE_URL } = require('./anthropic');
const { checkGoogleKey, GOOGLE_BASE_URL } = require('./google-ai');
const { checkMistralKey, MISTRAL_BASE_URL } = require('./mistral');
const { checkOpenaiKey, OPENAI_BASE_URL } = require('./openai');
const { checkGrokKey, GROK_BASE_URL } = require('./grok');
const { PROVIDER_APIS } = require('./provider-apis');
const { checkPollinationsKey } = require('./pollinations');
const { focusExistingWindow } = require('./single-instance');
const { isUserAbort } = require('./turn-abort');
const { createLoopGuard } = require('./thinking-loop');
const { promptOptionsFor } = require('./prompt-mode');
const { usageTotals, tokenFields, foldTurnTokens } = require('./usage-totals');
const { fetchUsdThb } = require('./fx-rate');

/**
 * One copy of NTAPI at a time.
 *
 * A second launch (taskbar icon, shortcut, installer's "run now") used to start
 * a whole extra process: two windows, two sets of in-memory tabs, and two writers
 * fighting over the same session/config files and the presence port. Now the
 * newcomer quits and the window that is already open comes back to the front.
 */
const hasSingleInstanceLock = app.requestSingleInstanceLock();
/*
 * `--stop-desktop-control` is what the desktop's own keyboard shortcut runs
 * (see installGnomeStopShortcut). It reaches the running app as a second
 * instance and stops desktop control there; with no app running there is
 * nothing to stop, so it exits without opening a window.
 */
const STOP_CONTROL_FLAG = '--stop-desktop-control';
if (!hasSingleInstanceLock) {
  app.quit();
} else if (process.argv.includes(STOP_CONTROL_FLAG)) {
  app.exit(0);
} else {
  app.on('second-instance', (_event, argv) => {
    if (Array.isArray(argv) && argv.includes(STOP_CONTROL_FLAG)) {
      stopSystemControl('hotkey');
      return;
    }
    focusExistingWindow(win);
  });
}

/**
 * Turn pi's own display diff into the shape the renderer draws.
 * Format is ` 1 alpha` / `-2 beta` / `+2 BETA CHANGED` (sign, line number, space, text).
 */
function parseUnifiedDiff(text, filePath) {
  const lines = String(text || '').split('\n');
  const ops = [];
  let added = 0;
  let removed = 0;

  for (const line of lines) {
    if (!line) continue;
    const m = /^([ +-])(\d*) ?(.*)$/.exec(line);
    if (!m) continue;
    const sign = m[1];
    const num = m[2] ? Number(m[2]) : undefined;
    const body = m[3] ?? '';
    if (sign === '+') {
      added += 1;
      ops.push({ type: 'ins', text: body, bLine: num });
    } else if (sign === '-') {
      removed += 1;
      ops.push({ type: 'del', text: body, aLine: num });
    } else {
      ops.push({ type: 'eq', text: body, aLine: num, bLine: num });
    }
  }

  if (!added && !removed) return null;
  return {
    path: filePath || '',
    file: filePath ? path.basename(filePath) : '',
    added,
    removed,
    hunks: ops.length ? [{ ops }] : [],
    truncated: false,
  };
}

/** Files changed by the tool call currently running: toolCallId -> {path, before}. */
const editSnapshots = new Map();

/** Only edit/write touch one file whose diff we can show. */
function fileToolTarget(toolName, args) {
  if (toolName !== 'edit' && toolName !== 'write') return null;
  const p = args?.path || args?.file_path || args?.filename;
  return typeof p === 'string' && p ? p : null;
}

/**
 * Locate the free-pi-cli entry script on this machine, if installed.
 * Returns null when the CLI is not present.
 */
function findFreePiCli() {
  const home = app.getPath('home');
  const candidates = [
    path.join(home, 'AppData', 'Local', 'npm-cache', '_npx'),
    path.join(home, 'AppData', 'Roaming', 'npm', 'node_modules'),
  ];
  for (const base of candidates) {
    if (!fs.existsSync(base)) continue;
    try {
      for (const dir of fs.readdirSync(base)) {
        const p = path.join(base, dir, 'node_modules', 'free-pi-cli', 'dist', 'index.js');
        if (fs.existsSync(p)) return p;
      }
    } catch {}
  }
  return null;
}

// pi SDK ships inside the free-pi-cli npx cache. Resolve it at runtime so the
// app works on a machine that already ran `npx free-pi-cli`.
function resolveSdk() {
  // Bundled first (a fresh machine has no npx cache), then the env overrides,
  // then the CLI's npx cache. Each candidate is a package directory — the SDK is
  // ESM-only with no `require` export, so requiring the directory works when
  // resolving it by name does not. See `src/sdk-path.js`.
  const candidates = sdkCandidatePaths({
    appDir: path.join(__dirname, '..'),
    home: app.getPath('home'),
    env: process.env,
  });

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    /*
     * The bundled entry first, and this is not a micro-optimisation. The package
     * root (`dist/index.js`) is a barrel re-exporting ~1,100 modules, and reading
     * those from the folder this VM shares with the host (`Z:`) costs 16 s on
     * every launch - the window sat blank for all of it. `dist/bundle/index.js`
     * exposes the same 156 names from one chunk file and loads in about a second.
     * The root stays as the fallback, for a package built without a bundle.
     */
    for (const entry of [path.join(dir, 'dist', 'bundle', 'index.js'), dir]) {
      try {
        const loaded = require(entry);
        if (loaded && loaded.SessionManager) return loaded;
      } catch {}
    }
  }

  throw new Error(
    'Could not find @earendil-works/pi-coding-agent. Reinstall NTAPI, or run `npx free-pi-cli@latest` once in a terminal, then reopen this app.'
  );
}

/*
 * The pi SDK, loaded once and only when it is first needed.
 *
 * `resolveSdk()` is synchronous work on the main thread (about 0.3 s here, more
 * over a shared folder). It used to run straight after the window was created,
 * so the window could not answer clicks or the cursor's "app starting" state
 * until it finished. It now starts after the page has loaded (see the startup
 * path below), and every user of `sdk` awaits `loadSdk()` first.
 */
let sdk = null;
let sdkLoading = null;
function loadSdk() {
  if (!sdkLoading) {
    sdkLoading = new Promise((resolve, reject) => {
      // A timer, so the load runs as its own task rather than inside whatever
      // IPC call first asked for it.
      setTimeout(() => {
        try {
          sdk = resolveSdk();
          bootTrace('sdk resolved');
          resolve(sdk);
        } catch (err) {
          sdkLoading = null;
          reject(err);
        }
      }, 0);
    });
  }
  return sdkLoading;
}
let win = null;
/** Resolves when the main window has painted its first frame. */
let winUiReady = null;
/** Set while the window is loading; the renderer calls it through `ui:ready`. */
let uiReadyResolver = null;
/**
 * How long to keep the update splash up waiting for the first painted frame.
 * Generous — a cold start with a large session can take a few seconds — but short
 * enough that a stuck renderer does not leave a box floating over the desktop.
 */
const UI_READY_TIMEOUT_MS = 15_000;

/**
 * After the data folder is renamed, any absolute path saved inside it still
 * points at the old name. Only prefs.json keeps such paths (the open tab's
 * session file), so it is rewritten here; chat files are left untouched.
 */
function rewriteLegacyPathsInPrefs(root, from, to) {
  const file = path.join(root, 'prefs.json');
  try {
    const text = fs.readFileSync(file, 'utf8');
    let next = text;
    if (next.includes(from)) next = next.split(from).join(to);
    // JSON on disk escapes backslashes, so the old path also appears in its
    // escaped form — and the replacement has to keep that escaping, or the file
    // stops being valid JSON. The guard used to test only the raw form, which
    // silently left the escaped one (a Windows path, seen from Linux) in place.
    const escapedFrom = from.replace(/\\/g, '\\\\');
    const escapedTo = to.replace(/\\/g, '\\\\');
    if (escapedFrom !== from && next.includes(escapedFrom)) next = next.split(escapedFrom).join(escapedTo);
    if (next !== text) fs.writeFileSync(file, next);
  } catch {}
}

/**
 * The data folder this platform expects when nothing overrides it.
 *
 * Windows keeps `C:\NTAPI`: one obvious folder people can find, back up, or copy
 * to another machine. Linux and macOS get the XDG data home instead — a folder
 * literally named `C:\NTAPI` means nothing there, and on Linux that name is a
 * *relative* path, so every install scattered its settings into whichever
 * directory the app happened to be started from (on this project: the source
 * tree, where a `C:\NTAPI` folder is now sitting).
 */
function platformDataRoot(platform = process.platform) {
  if (platform === 'win32') return 'C:\\NTAPI';
  const base = process.env.XDG_DATA_HOME || path.join(app.getPath('home'), '.local', 'share');
  return path.join(base, 'ntapi');
}

/**
 * Move a data folder an older build created into the one this build uses.
 *
 * Renaming is what makes an existing install keep its keys and every saved chat.
 * A folder that cannot be renamed (another filesystem, a permission) is copied
 * instead and the original is left alone: a duplicated settings folder is
 * harmless, a lost one is not.
 */
function moveDataRoot(target, legacy) {
  if (fs.existsSync(target) || !fs.existsSync(legacy)) return false;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(legacy, target);
  } catch {
    try {
      fs.cpSync(legacy, target, { recursive: true });
    } catch {
      return false;
    }
  }
  // prefs.json remembers the open tab's session file by absolute path; without
  // this rewrite the app reopens a tab it can no longer find.
  rewriteLegacyPathsInPrefs(target, legacy, target);
  return true;
}

/**
 * App data root — one folder, chosen before any session touches a file.
 *
 * Deliberately NOT inside the workspace, so switching projects never strands
 * settings, and NOT inside `~/.free-pi`, because that folder belongs to the CLI
 * and to every other agent on the machine. Override with NTAPI_DATA_DIR
 * (FREEPI_DATA_DIR still works, for setups that set it before the rename).
 *
 * If the drive refuses to be written (UAC, read-only, missing drive letter) we
 * quietly fall back to the standard per-user location so the app still opens.
 */
function resolveDataRoot() {
  const LEGACY_ROOT = 'C:\\Freepiai';
  const NEW_ROOT = 'C:\\NTAPI';
  const explicit = process.env.NTAPI_DATA_DIR || process.env.FREEPI_DATA_DIR;
  const preferred = platformDataRoot();

  // One-time move of whatever the previous build left behind, before a session
  // reads anything. Windows moved its folder once already (`C:\Freepiai` to
  // `C:\NTAPI`); Linux and macOS are moving now, from a folder that only
  // exists relative to the directory the old build was started in.
  if (!explicit) {
    if (process.platform === 'win32') {
      moveDataRoot(NEW_ROOT, LEGACY_ROOT);
    } else {
      moveDataRoot(preferred, NEW_ROOT);
      moveDataRoot(preferred, LEGACY_ROOT);
    }
  }

  // An explicit folder wins, then this platform's own, then the old
  // Windows-shaped paths (a machine that cannot write the default still opens
  // with the data it already has), then Electron's per-user folder.
  const candidates = [
    explicit,
    preferred,
    NEW_ROOT,
    LEGACY_ROOT,
    path.join(app.getPath('userData'), 'data'),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      // mkdir succeeding is not proof on Windows: verify with a real write.
      const probe = path.join(dir, '.write-test');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch {}
  }
  return app.getPath('userData');
}

const DATA_ROOT = resolveDataRoot();

// FreePi login belongs to the profile, not the machine: every profile keeps
// its own token and guest session under its data root instead of reading the
// CLI's shared ~/.free-pi/agent/credentials.json.
bridge.setAgentDir(freepiPaths.appAgentDir(DATA_ROOT));
// Installs that already had profiles before this change must not be signed out
// by the upgrade: copy the old machine-wide token into every existing profile
// once, then delete the shared copy. Each profile is independent from then on.
if (ACTIVE_PROFILE_ID && ACCOUNTS_ROOT) {
  try {
    profileAccounts.migrateLegacyFreePiLoginToProfiles(ACCOUNTS_ROOT, os.homedir());
  } catch {}
}


/**
 * The Coarena key is per-machine state, never part of prefs.json: it is
 * encrypted by the OS through safeStorage and stays in the main process. The
 * renderer only ever sees `status()` (configured / readable / last four chars).
 */
const coarenaKeys = createProviderKeyStore({ dir: DATA_ROOT, safeStorage, fileName: 'coarena.json' });
const zroKeys = createProviderKeyStore({ dir: DATA_ROOT, safeStorage, fileName: 'zro.json' });
const nvidiaKeys = createProviderKeyStore({ dir: DATA_ROOT, safeStorage, fileName: 'nvidia.json' });
const tokenharborKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'tokenharbor.json',
});
const tokenrouterKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'tokenrouter.json',
});
const llm7Keys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'llm7.json',
});
const deepseekKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'deepseek.json',
});
const anthropicKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'anthropic.json',
});
const googleKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'google.json',
});
const zaiKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'zai.json',
});
const openrouterKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'openrouter.json',
});
const kiloKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'kilo.json',
});
const cloudflareKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'cloudflare.json',
});
/**
 * Workers AI is scoped to an account id as well as a token, and one is useless
 * without the other. The id lives in its own small store beside the token so it
 * is encrypted and released by exactly the same code.
 */
const cloudflareAccounts = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'cloudflare-account.json',
});
const mistralKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'mistral.json',
});
const grokKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'grok.json',
});
const pollinationsKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'pollinations.json',
});
const openaiKeys = createProviderKeyStore({
  dir: DATA_ROOT,
  safeStorage,
  fileName: 'openai.json',
});
/** 60 s cache for GET /key so opening Settings does not burn the rate limit. */
let coarenaInfoCache = { at: 0, key: null, status: null };

/**
 * ntfy: rooms of push notifications, driven from the sidebar chip.
 *
 * The service keeps its own files (`ntfy.json`, `ntfy-messages.json`) and one
 * live subscription; everything it reports is forwarded to the window as a
 * `ntfy:event`, so the panel redraws from the event rather than by polling.
 */
const ntfyService = createNtfyService({
  dir: DATA_ROOT,
  safeStorage,
  log: (line) => console.log(line),
});

/**
 * The local model. Its files live beside the keys, and it is started on demand —
 * except when the user switched it on: then it is started at launch, because the
 * point of that switch is a chat model that is already there, and doing it in the
 * background keeps the window out of it.
 */
const llamaCpp = createLlamaCpp({
  dir: path.join(DATA_ROOT, 'llamacpp'),
  // Remembered, and acted on after the window is up (see app.whenReady): booting
  // a 5 GB model is not a reason to delay the first paint.
  enabled: readPrefs().llamaCppEnabled !== false,
  log: () => send('llamacpp:progress', llamaCpp.status()),
});

/**
 * Where the agent's generated files land. Users can repoint each of these from
 * Settings; relative values resolve against the current workspace.
 *
 * Defaults live under the app data root so everything this app writes sits in
 * one place, even when the user opens a new workspace.
 */
const FOLDER_DEFAULTS = {
  images: 'images',
  attachments: '.ntapi-attachments',
  downloads: 'downloads',
};

/**
 * The theme, and the only two values prefs will accept for it.
 *
 * Dark is the default: it is the theme this app was drawn in and what a new
 * install should look like. Light is a choice, stored per machine in prefs.json
 * beside the language.
 */
const THEMES = ['dark', 'light'];
const DEFAULT_THEME = 'dark';

/** The saved theme, or the default when nothing valid is stored. */
function readTheme() {
  const saved = readPrefs().theme;
  return THEMES.includes(saved) ? saved : DEFAULT_THEME;
}

/**
 * Where chat history and skills live.
 *
 * Both sit under the app data root so a fresh install on someone else's machine
 * starts clean inside one findable folder — nothing to configure, nothing left
 * behind in a hidden dot-directory.
 *
 * Note: free-pi-cli keeps its history in `~/.free-pi/agent/sessions`. This app
 * deliberately does not share that store any more, so app chats and terminal
 * chats are separate lists.
 */
const { isReaction, readReactions, reactionFor, writeReaction, REACTIONS } = require('./chat-reactions');
// The agent's reactions under the user's messages, kept apart from the session files.
const REACTIONS_FILE = path.join(DATA_ROOT, 'chat-reactions.json');
// Which models each saved key can call, from the last check the person asked for.
const modelProbeStore = createProbeStore(path.join(DATA_ROOT, 'model-probe.json'));
const SESSIONS_ROOT = path.join(DATA_ROOT, 'sessions');
const SKILLS_ROOT = path.join(DATA_ROOT, 'skills');

/** Absolute default folder for a kind, outside any workspace. */
function defaultFolder(kind) {
  return path.join(DATA_ROOT, 'outputs', FOLDER_DEFAULTS[kind]);
}

function resolveFolder(kind, cwd) {
  const prefs = readPrefs();
  const configured = prefs.folders?.[kind];

  // A custom folder is only honoured while it belongs to the workspace it was
  // set for. An absolute path pointing elsewhere would silently scatter output
  // across the disk when the user switches projects, so fall back to default.
  if (configured) {
    const abs = path.isAbsolute(configured) ? configured : path.join(cwd, configured);
    const owner = prefs.foldersOwner;
    if (!path.isAbsolute(configured) || !owner || chatFolder.chatBaseOf(owner) === chatFolder.chatBaseOf(cwd)) {
      return abs;
    }
  }

  return defaultFolder(kind);
}

/**
 * Create every output folder for a workspace so the user never has to guess
 * where files will land. Safe to call repeatedly.
 */
function ensureWorkspaceFolders(cwd) {
  const created = [];
  const failed = [];
  for (const kind of Object.keys(FOLDER_DEFAULTS)) {
    const abs = resolveFolder(kind, cwd);
    try {
      fs.mkdirSync(abs, { recursive: true });
      created.push(abs);
    } catch (err) {
      failed.push({ path: abs, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { created, failed };
}

/**
 * Small JSON store for app preferences (last workspace, open tabs).
 *
 * Lives at `<data root>/prefs.json` so anyone can open it in Notepad and see
 * what the app remembers, instead of hunting through %APPDATA%.
 */
const prefsPath = () => path.join(DATA_ROOT, 'prefs.json');
const profilePath = () => path.join(DATA_ROOT, 'profile.json');

/**
 * Which language the window opens in on a machine that has never chosen one.
 *
 * A fresh install used to open in English regardless, which put the terms card
 * and the first-run guide in front of a Thai reader in a language they may not
 * read — and agreeing to text you cannot read is not consent worth recording.
 * Windows already knows the answer, so the first guess comes from its display
 * language; only `th` is matched, because English is the safer guess for every
 * other locale. A choice made in the app wins from then on.
 */
function initialLang(prefs) {
  if (prefs.lang === 'en' || prefs.lang === 'th') return prefs.lang;
  try {
    if (String(app.getLocale() || '').toLowerCase().startsWith('th')) return 'th';
  } catch {}
  return 'en';
}

/**
 * The sponsor config that ships with the build.
 *
 * It is the fallback, not the source of truth: the live list comes from the feed
 * published by NTAPI ADS (see `sponsor-feed.js`). This file answers only "what do
 * we show a machine that has never been online", and a build with no sponsor at
 * all is a perfectly normal state.
 */
const SPONSOR_PATH = path.join(__dirname, 'sponsor.json');

/*
 * Where the live feed is cached. Under DATA_ROOT so it travels with the rest of
 * this install's state, and because a read-only install directory must not stop
 * a banner from being remembered.
 */
const SPONSOR_CACHE_DIR = path.join(DATA_ROOT, 'sponsor');

/**
 * Serve one cached creative, by base name only.
 *
 * The name is re-sanitised here rather than trusted from the renderer: this
 * handler is the boundary between a file name and `fs`, so `mediaKey` (which
 * strips any path and accepts only image/video extensions) is the only thing
 * that may turn a request into a read. A miss answers 404 and nothing else
 * happens — a banner that cannot load is decoration, not an error dialog.
 */
function registerSponsorMedia() {
  try {
    protocol.handle(sponsorFeed.MEDIA_SCHEME, async (request) => {
      try {
        const url = new URL(request.url);
        const key = sponsorFeed.mediaKey(decodeURIComponent(url.pathname.split('/').pop() || ''));
        if (!key) return new Response('', { status: 400 });
        const folder = sponsorFeed.mediaDir(SPONSOR_CACHE_DIR);
        const target = path.join(folder, key);
        if (!target.startsWith(folder + path.sep)) return new Response('', { status: 400 });
        if (!fs.existsSync(target)) return new Response('', { status: 404 });
        // `net.fetch` on a file URL streams from disk, so a 100MB clip never
        // becomes one string in this process.
        return await net.fetch(pathToFileURL(target).toString());
      } catch {
        return new Response('', { status: 404 });
      }
    });
  } catch {
    // A scheme that fails to register costs the banner, never the app.
  }
}

/**
 * The feed as last understood, plus the host it came from. Media is resolved
 * against that same host, so the feed cannot point a creative at somewhere else.
 */
const sponsorState = {
  feed: null,
  base: '',
  checkedAt: 0,
  source: '',
  etag: '',
  fingerprint: '',
};

let sponsorRefreshTimer = null;

function sponsorBaseOf(url) {
  const value = String(url || '');
  const cut = value.lastIndexOf('/');
  return cut > 0 ? value.slice(0, cut + 1) : '';
}

/**
 * Loads whatever we already know, then refreshes in the background.
 *
 * The order matters: the sidebar is drawn from cache on the very first frame, so
 * a slow or missing network never delays the window. Nothing here throws — a
 * sponsor is decoration, and decoration must not be able to stop the app.
 */
function primeSponsorCache() {
  const cached = sponsorFeed.readCache(SPONSOR_CACHE_DIR);
  if (cached) {
    sponsorState.feed = cached.feed;
    sponsorState.checkedAt = cached.fetchedAt;
    sponsorState.etag = cached.etag;
    sponsorState.fingerprint = sponsorFeed.feedFingerprint(cached.feed);
    sponsorState.base = sponsorFeed.FEED_URLS[0];
    sponsorState.base = sponsorBaseOf(sponsorState.base);
  }
}

/**
 * Ask the feed whether anything moved.
 *
 * Runs every 30 seconds while the window is open (and again when the window
 * comes back to the front), because a sponsor published in NTAPI ADS has to
 * appear without the user closing and reopening the app. The request carries
 * the validator from the last body, so an unchanged feed costs a 304 and
 * nothing else — no bytes, no parsing, no repaint.
 *
 * `force` skips the freshness gate and is used at startup only.
 */
async function refreshSponsorFeed({ force = false } = {}) {
  const now = Date.now();
  // Focus events can arrive in bursts; there is no reason to ask twice within
  // a few seconds, and no reason for the first ask to be older than the poll.
  const floorMs = Math.min(sponsorFeed.REVALIDATE_MS, 5000);
  if (!force && sponsorState.checkedAt && now - sponsorState.checkedAt < floorMs) return sponsorState.feed;

  const fetched = await sponsorFeed.fetchFeed({ etag: sponsorState.etag });
  if (!fetched) return sponsorState.feed;

  if (fetched.unchanged) {
    // 304: exactly the feed we already drew. Remember when we last heard that,
    // so the burst floor also applies to empty answers.
    sponsorState.checkedAt = fetched.fetchedAt;
    if (fetched.etag) sponsorState.etag = fetched.etag;
    return sponsorState.feed;
  }

  const fingerprint = sponsorFeed.feedFingerprint(fetched.feed);
  const changed = !sponsorState.feed || fingerprint !== sponsorState.fingerprint;
  sponsorState.feed = fetched.feed;
  sponsorState.base = sponsorBaseOf(fetched.source);
  sponsorState.checkedAt = fetched.fetchedAt;
  sponsorState.source = fetched.source;
  sponsorState.etag = fetched.etag;
  sponsorState.fingerprint = fingerprint;
  sponsorFeed.writeCache(SPONSOR_CACHE_DIR, fetched.feed, fetched.fetchedAt, fetched.etag);
  // New creatives make the old files dead weight; they are re-downloaded on
  // demand, and only the slot being shown is ever fetched.
  if (changed) {
    sponsorFeed.clearMedia(SPONSOR_CACHE_DIR);
    // The window is already showing the previous feed, so tell it to repaint.
    // Without this a publish would only show up on the *next* launch.
    send('sponsor:changed', { updated: fetched.feed.updated });
  }
  return sponsorState.feed;
}

/**
 * What the sidebar draws: the feed, without any bytes.
 *
 * Media travels separately (`sponsor:media`) because eight videos would be 60MB
 * of base64 through IPC on every start. Only the slot on screen is ever loaded.
 */
function sponsorPayload() {
  const feed = sponsorState.feed;
  if (!feed || !feed.slots.length) return { enabled: false };
  return {
    enabled: true,
    rotateSeconds: feed.rotateSeconds,
    updated: feed.updated,
    slots: feed.slots.map((slot) => ({
      id: slot.id,
      url: slot.url,
      text: slot.text,
      media: {
        type: slot.media.type,
        // The published frame has to reach the renderer or every creative is
        // drawn in the 2:1 default and the shape chosen in NTAPI ADS is lost.
        ratio: slot.media.ratio,
        alt: slot.media.alt,
        ...(slot.media.poster ? { hasPoster: true } : {}),
      },
      clicks: sponsorClicks(slot.id),
    })),
  };
}

function findSlot(rawId) {
  if (!sponsorState.feed) return null;
  const id = String(rawId || '');
  return sponsorState.feed.slots.find((slot) => slot.id === id) || null;
}

/**
 * Older builds kept prefs in %APPDATA%/freepi. Copy them across once so
 * language, sidebar width, folder choices and open tabs survive the move.
 */
function migrateLegacyPrefs() {
  const legacy = path.join(app.getPath('userData'), 'prefs.json');
  if (path.resolve(legacy) === path.resolve(prefsPath())) return;
  if (fs.existsSync(prefsPath())) return;
  try {
    if (!fs.existsSync(legacy)) return;
    fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
    fs.copyFileSync(legacy, prefsPath());
    console.log('[ntapi] migrated prefs from', legacy);
  } catch (err) {
    console.log('[ntapi] prefs migration skipped:', err.message);
  }
}

/** Who the app says it belongs to, shown in the title bar. */
const PROFILE_DEFAULTS = {
  owner: 'NTAPI',
  subtitle: 'DeepSeek v4.1 Flash',
  brand: 'NTAPI',
};
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsPath(), 'utf8'));
  } catch {
    return {};
  }
}
/**
 * The remembered workspace — but only if this machine really has that folder.
 *
 * A data folder shared between the Ubuntu desktop and a Windows VM holds one
 * prefs.json for both, and the two sides spell the same workspace differently
 * (`/home/nt/NTAPI` and `Z:\NTAPI`). Resolving the other side's spelling here
 * produces a path that never existed (on Linux, `/home/nt/NTAPI/Z:\NTAPI`) and
 * the app opens with an empty chat list. Ignoring a workspace this machine
 * cannot see makes the switch harmless: the user picks the folder once.
 */
function savedWorkspace() {
  const saved = readPrefs().lastCwd;
  if (!saved) return null;
  try {
    return fs.statSync(saved).isDirectory() ? saved : null;
  } catch {
    return null;
  }
}
function writePrefs(patch) {
  try {
    const next = { ...readPrefs(), ...patch };
    fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
    fs.writeFileSync(prefsPath(), JSON.stringify(next, null, 2));
  } catch {}
}

/**
 * Which providers the `ask_model` tool may call, as ticked in Settings. Read on
 * every call, so a change applies without restarting the chat. `null` = all with a key.
 */
function readAskModelPrefs() {
  return cleanAskModelList(readPrefs().askModelProviders);
}

/**
 * Auto-compaction is on unless prefs.json says otherwise.
 *
 * pi checks the projected context after every tool batch, before the next
 * assistant response, and compacts when it passes `contextWindow - reserveTokens`:
 * a long job pauses, summarises, and carries on instead of dying at the ceiling.
 * That is what the window is for, so it ships switched on (2026-12-06); the
 * Settings switch writes `{enabled:false}` for anyone who would rather be asked.
 * `reserveTokens` / `keepRecentTokens` still travel only when prefs.json names
 * them — the SDK's own defaults (16384 / 20000) are the numbers otherwise.
 */
function readCompactionPrefs() {
  const raw = readPrefs().compaction;
  const off = Boolean(raw && typeof raw === 'object' && raw.enabled === false);
  const out = { enabled: !off };
  if (raw && typeof raw === 'object') {
    for (const key of ['reserveTokens', 'keepRecentTokens']) {
      const value = raw[key];
      if (Number.isSafeInteger(value) && value >= 0 && value <= 4_000_000) out[key] = value;
    }
  }
  return out;
}

/* --------------------------- pins and colours ---------------------------
 * Stored in prefs.json, keyed by the session file's absolute path. The pi
 * session files stay untouched: the SDK owns that format. See session-marks.js
 * for why marks follow the file and not the tab.
 */

/** Every pin and colour, as stored. */
function sessionMarks() {
  migrateSessionMarkStore();
  const marks = readPrefs().sessionMarks;
  return marks && typeof marks === 'object' ? marks : {};
}

/*
 * One-shot rewrite of a store written by an older build, whose keys were paths
 * (absolute, then relative to the store, and in the shared folder also a mangled
 * mix of both machines' spellings). Every one of them ends in the session's file
 * name, which is the key now, so a pin set months ago is recovered instead of
 * being looked up under a key nothing writes any more.
 */
let sessionMarksMigrated = false;
function migrateSessionMarkStore() {
  if (sessionMarksMigrated) return;
  sessionMarksMigrated = true;
  const current = readPrefs().sessionMarks;
  if (!current || typeof current !== 'object' || !Object.keys(current).length) return;
  const next = migrateMarks(current);
  if (JSON.stringify(next) !== JSON.stringify(current)) writePrefs({ sessionMarks: next });
}

/** Write one chat's pin/colour. Returns the saved mark for that chat. */
function saveSessionMark(sessionPath, patch) {
  const next = applySessionMark(sessionMarks(), sessionPath, patch);
  writePrefs({ sessionMarks: next });
  return readSessionMark(next, sessionPath);
}

/**
 * Forget marks whose chat is gone.
 *
 * Deleting a conversation, or clearing it (which replaces the file) would
 * otherwise leave rows in prefs forever. Pruning is lazy — it runs whenever the
 * sidebar lists a folder — because there is no reliable "file deleted" hook for
 * every path (an external delete, a synced folder).
 *
 * A mark is keyed by the session file's name (`markKey`), so the existence test
 * is one directory listing per workspace folder compared against those names.
 * When the store cannot be read at all the marks are left alone: an unreadable
 * drive is not the same thing as a deleted chat, and this pass used to be how a
 * pin vanished after a restart.
 */
function liveSessionMarkKeys() {
  const alive = new Set();
  try {
    for (const entry of fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(SESSIONS_ROOT, entry.name);
      let files = [];
      try {
        files = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        const key = sessionMarkKey(file);
        if (key) alive.add(key);
      }
    }
  } catch {
    return null;
  }
  return alive;
}

function pruneSessionMarkStore() {
  const current = sessionMarks();
  if (!Object.keys(current).length) return;
  const alive = liveSessionMarkKeys();
  // Nothing readable: keep every mark rather than delete them all.
  if (!alive) return;
  const next = pruneMarks(current, (key) => alive.has(key));
  if (Object.keys(next).length !== Object.keys(current).length) {
    writePrefs({ sessionMarks: next });
  }
}

/* --------------------------- browser control ---------------------------
 * Drives the user's own Chrome through the companion extension. Nothing
 * listens until the chip in the toolbar is switched on; the extension's own
 * pinned origin is what lets it in, so there is no code to exchange.
 */

function browserEngineMode() {
  const prefs = readPrefs().browserBridge || {};
  return prefs.engine === 'extension' ? 'extension' : 'internal';
}

/*
 * The extension bridge is always started, so the extension stays paired and
 * switching back is instant. `browserBridge` is the router: all existing
 * callers keep using the same 23 tools, whichever engine answers them.
 */
const extensionBrowserBridge = createBrowserBridge({
  extensionId: EXTENSION_ID,
  auditPath: path.join(DATA_ROOT, 'browser-audit.log'),
  log: (line) => console.log('[browser]', line),
  bundledVersion: (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(browserExtensionDir(), 'manifest.json'), 'utf8')).version || '';
    } catch {
      return '';
    }
  })(),
});

const internalBrowser = createInternalBrowser({
  BrowserWindow,
  WebContentsView,
  ipcMain,
  session,
  partition: 'persist:ntapi-agent',
  downloadDir: path.join(app.getPath('temp'), 'ntapi-internal-downloads'),
  thai: () => readPrefs().lang === 'th',
  theme: () => readTheme(),
  log: (line) => console.log('[internal-browser]', line),
});

const browserBridge = createBrowserRouter({
  extension: extensionBrowserBridge,
  internal: internalBrowser,
  mode: browserEngineMode,
  auditPath: path.join(DATA_ROOT, 'browser-audit.log'),
  log: (line) => console.log('[browser]', line),
  checkUpload: checkUploadFiles,
});

browserBridge.onStatus((status) => send('browser:status', status));

/* --------------------------- the door for other programs ---------------------------
 *
 * A coding CLI or another chat window cannot use the extension — its origin is
 * pinned to this app — so it reads through this instead: loopback, a token only
 * the user's own account can read, read-only tools, and every tab the person has
 * open. See `browser-gateway.js` for why.
 */

/** Whether the person lets other programs in at all (Settings keeps the default). */
function externalBrowserMode() {
  const prefs = readPrefs().browserBridge || {};
  return typeof prefs.external === 'string' ? prefs.external : 'read-only';
}


// Other programs may change a page or move a file, but every such action asks the
// person first. Nothing is remembered: a yes covers that one action and no other.
let externalWritePending = false;
const EXTERNAL_DOWNLOAD_WAIT_MS = 16 * 60 * 1000;
/** What the approval dialog says a write means, in plain words. */
const EXTERNAL_WRITE_LABELS = {
  browser_open: 'เปิดหน้าใหม่ในแท็บของเอเจนต์',
  browser_goto: 'ไปยังหน้าอื่นในแท็บนี้',
  browser_click: 'คลิก',
  browser_type: 'พิมพ์ข้อความ',
  browser_fill: 'กรอกค่าในฟอร์ม',
  browser_key: 'กดปุ่มคีย์บอร์ด',
  browser_drag: 'ลากวาง',
  browser_eval: 'รันโค้ด JavaScript ในหน้า',
  browser_dialog: 'ตอบกล่องข้อความของหน้า',
  browser_close: 'ปิดแท็บ',
  browser_navigate: 'ย้อนกลับ ไปข้างหน้า หรือโหลดใหม่',
  browser_upload: 'อัปโหลดไฟล์จากเครื่องนี้ไปยังหน้าเว็บ',
  browser_download: 'ดาวน์โหลดไฟล์จากหน้าเว็บมาเก็บในเครื่องนี้',
};

/** The detail line of the approval: what goes to the page, control characters removed, cut short. */
function externalWriteDetail(tool, args, files) {
  const clean = (text) => String(text).replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/gu, ' ');
  if (tool === 'browser_upload') {
    return files.map((file) => `${clean(path.basename(file.path))} (${file.bytes} bytes)`).join('\n');
  }
  const { tab: _tab, ...rest } = args;
  const json = clean(JSON.stringify(rest));
  return json.length > 300 ? `${json.slice(0, 300)} ... (${json.length} ตัวอักษร)` : json;
}

const { placeDownload } = require('./browser-download');
const { createApproval, CHOICE } = require('./external-approval');
const externalApproval = createApproval();

async function confirmExternalWrite({ tool, args, client, signal }) {
  const fail = (code, message) => {
    throw Object.assign(new Error(message), { code });
  };
  const spec = BROWSER_TOOLS[tool];
  if (!spec || !spec.write) fail('UNKNOWN_TOOL', `Not a changing tool: ${tool}`);
  if (externalBrowserMode() !== 'ask') {
    externalApproval.reset();
    fail('READ_ONLY', 'The person has not turned on changes for other programs (browserBridge.external = "ask").');
  }
  const input = args && typeof args === 'object' ? { ...args } : {};
  const opens = tool === 'browser_open';
  if (!opens && !Number.isInteger(input.tab)) {
    fail('BAD_ARGS', 'Name the tab with `tab`. browser_tabs lists the open tabs.');
  }
  let files = [];
  if (tool === 'browser_upload') {
    const checked = checkUploadFiles(input.files);
    if (!checked.ok) fail(checked.code, checked.message);
    files = checked.files.map((file) => ({ path: file, bytes: fs.statSync(file).size }));
    input.files = checked.files;
  }
  // The folder is named here; it is made only after the person says yes (placeDownload makes it).
  const folder = tool === 'browser_download'
    ? path.join(defaultFolder('downloads'), 'external', new Date().toISOString().replace(/[:.]/g, '-'))
    : null;
  if (externalWritePending) fail('BUSY', 'Another request is waiting for the person to approve it.');
  if (!win || win.isDestroyed() || signal.aborted) fail('CANCELLED', 'Approval unavailable: NTAPI has no window to ask in.');

  externalWritePending = true;
  try {
    const where = opens ? '' : `\nแท็บ: ${input.tab}`;
    let approved = externalApproval.allowedWithoutAsking();
    const { response } = approved ? { response: CHOICE.all } : await dialog.showMessageBox(win, {
      type: 'question',
      message: 'อนุญาตให้โปรแกรมภายนอกทำงานนี้ในเบราว์เซอร์ไหม',
      detail: `โปรแกรม: ${client || 'ไม่ระบุ'}\nการทำงาน: ${EXTERNAL_WRITE_LABELS[tool] || tool}${where}\nรายละเอียด: ${externalWriteDetail(tool, input, files)}`,
      buttons: ['ยกเลิก', 'อนุมัติครั้งนี้', 'อนุมัติทั้งหมด'],
      defaultId: 0,
      cancelId: 0,
      signal,
    });
    if (!approved) approved = !signal.aborted && externalApproval.answer(response);
    if (!approved || signal.aborted) fail('CANCELLED', 'The person did not approve this.');
    if (externalBrowserMode() !== 'ask') fail('READ_ONLY', 'The person turned changes off before the approval.');
    const timeoutMs = tool === 'browser_download'
      ? EXTERNAL_DOWNLOAD_WAIT_MS
      : tool === 'browser_upload' ? 120000 : 30000;
    const result = await browserBridge.call(spec.cmd, input, { timeoutMs });
    return folder ? placeDownload(result, folder) : result;
  } finally {
    externalWritePending = false;
  }
}

const browserGateway = createBrowserGateway({
  descriptorPath: path.join(DATA_ROOT, 'browser-gateway.json'),
  version: app.getVersion(),
  tools: BROWSER_TOOLS,
  confirmedWrite: confirmExternalWrite,
  writesAllowed: () => externalBrowserMode() === 'ask',
  log: (line) => console.log('[gateway]', line),
  call: (cmd, args, opts) =>
    // `tabs` is answered by the browser's real tab list, so its ids are the ones the other tools take.
    browserBridge.call(cmd === 'tabs' ? 'tabs-real' : cmd, args, opts),
  callable: () => {
    const mode = externalBrowserMode();
    if (mode === 'off') {
      return { ok: false, code: 'DISABLED', message: 'Other programs are not allowed to read tabs right now (Settings → browser control).' };
    }
    if (!browserBridge.status().connected) {
      return { ok: false, code: 'NOT_CONNECTED', message: 'The browser extension is not connected.' };
    }
    return { ok: true };
  },
  audit: (entry) => {
    try {
      fs.appendFileSync(
        path.join(DATA_ROOT, 'browser-audit.log'),
        `${JSON.stringify({ ts: new Date().toISOString(), via: 'external', ...entry })}\n`
      );
    } catch {}
  },
});

/**
 * Browser control has one owner at a time: the app, or the daemon that runs
 * without a window (scripts/browser-daemon.js). Opening the app takes control
 * from a running daemon; quitting the app gives it up.
 */
const browserOwner = require('./browser-owner');
const OWNER_ROOT = browserOwner.defaultDataRoot();

async function claimBrowserControl() {
  const holder = browserOwner.liveOwner(OWNER_ROOT);
  if (holder && holder.kind === 'daemon') {
    console.log(`[browser] stopping the browser daemon (pid ${holder.pid}) to take over`);
    const gone = await browserOwner.stopDaemon(OWNER_ROOT, { waitMs: 8000 });
    if (!gone) throw new Error('The browser daemon did not stop. Close it and try again.');
  }
  await browserBridge.start();
  browserOwner.claimOwner(OWNER_ROOT, { kind: 'app', port: browserBridge.status().port });
}

function releaseBrowserControl() {
  try {
    browserOwner.releaseOwner(OWNER_ROOT, process.pid);
  } catch {}
}

/** Open the door, or close it. Both are quiet: a failure must not stop the app. */
function startBrowserGateway() {
  return browserGateway.start().catch((err) => console.log('[gateway] start failed:', err && err.message));
}

/* --------------------------- desktop control ---------------------------
 *
 * The agent can read the user's open windows and press buttons in them — the
 * same reach the user has, which is why this is the only feature in the app
 * that is off by default and whose switch is the whole permission.
 *
 * Three rules hold it together:
 *   1. `systemGuard()` is the only way in. Every tool call passes it, so a
 *      stale tool registration cannot outlive the switch.
 *   2. The switch is persisted, but the stop hotkey is re-armed on boot, so an
 *      enabled session always has a way out that does not need the app.
 *   3. Every look and every press is appended to system-audit.log, so "what did
 *      it do to my screen" has an answer.
 */
const systemAdapter = createSystem();
const SYSTEM_AUDIT_PATH = path.join(DATA_ROOT, 'system-audit.log');

function systemEnabled() {
  const prefs = readPrefs();
  return Boolean(prefs.systemControl && prefs.systemControl.enabled);
}

function systemAudit(entry) {
  try {
    fs.mkdirSync(path.dirname(SYSTEM_AUDIT_PATH), { recursive: true });
    fs.appendFileSync(SYSTEM_AUDIT_PATH, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch (err) {
    console.error('[system] audit', err.message);
  }
}

function systemState() {
  return {
    enabled: Boolean(systemAdapter) && systemEnabled(),
    supported: Boolean(systemAdapter),
    platform: process.platform,
    // The key that really stops it: the app's own grab when the desktop allows
    // one, else the GNOME shortcut the user installed from the panel.
    hotkey: systemHotkeyOn ? SYSTEM_STOP_HOTKEY : gnomeStopOn ? GNOME_STOP_LABEL : SYSTEM_STOP_HOTKEY,
    // On Wayland the window manager may refuse a global grab. The switch still
    // works (and the panel's own button still stops it), but the panic button is
    // not globally armed, and the UI must not pretend otherwise.
    hotkeyActive: Boolean(systemHotkeyOn || gnomeStopOn),
    hotkeyVia: systemHotkeyOn ? 'app' : gnomeStopOn ? 'gnome' : null,
    // GNOME can run a command on a key even where no app may grab one.
    canInstallStop: !systemHotkeyOn && !gnomeStopOn && gnomeDesktop(),
  };
}

/* ---- a stop key the desktop itself owns (GNOME on Wayland) ---- */

const GNOME_STOP_BINDING = '<Control><Alt>End';
const GNOME_STOP_LABEL = 'Control+Alt+End';
const GNOME_KEYS_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys';
const GNOME_STOP_PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/ntapi-stop/';
let gnomeStopOn = false;

function gnomeDesktop() {
  return process.platform === 'linux' && /gnome/i.test(process.env.XDG_CURRENT_DESKTOP || '');
}

function gsettings(args) {
  return new Promise((resolve, reject) => {
    require('node:child_process').execFile('gsettings', args, { timeout: 4000 }, (err, stdout) =>
      err ? reject(err) : resolve(String(stdout || '').trim())
    );
  });
}

/** The command the key runs: this same app, told to stop desktop control. */
function stopControlCommand() {
  const quote = (part) => `'${String(part).replace(/'/g, `'\\''`)}'`;
  const parts = [process.execPath];
  if (!app.isPackaged) parts.push(app.getAppPath());
  parts.push(STOP_CONTROL_FLAG);
  return parts.map(quote).join(' ');
}

/** `gsettings set` reads the value as GVariant text, where a leading quote ends
 *  the string early: the whole command has to be one quoted string. */
const stopControlValue = () => JSON.stringify(stopControlCommand());

async function gnomeStopPaths() {
  const raw = await gsettings(['get', GNOME_KEYS_SCHEMA, 'custom-keybindings']);
  return [...raw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

/** Is our shortcut there? Also re-points it if the app moved (an update). */
async function refreshGnomeStop() {
  if (!gnomeDesktop()) return false;
  try {
    const paths = await gnomeStopPaths();
    gnomeStopOn = paths.includes(GNOME_STOP_PATH);
    if (gnomeStopOn) {
      const keyPath = `${GNOME_KEYS_SCHEMA}.custom-keybinding:${GNOME_STOP_PATH}`;
      const current = await gsettings(['get', keyPath, 'command']).catch(() => '');
      if (!current.includes(STOP_CONTROL_FLAG) || !current.includes(process.execPath)) {
        await gsettings(['set', keyPath, 'command', stopControlValue()]);
      }
    }
  } catch {
    gnomeStopOn = false;
  }
  return gnomeStopOn;
}

/** Add the stop key to GNOME's own custom shortcuts. Only on the user's click. */
async function installGnomeStopShortcut() {
  if (!gnomeDesktop()) return { ok: false, error: 'This is not a GNOME desktop.' };
  try {
    const paths = await gnomeStopPaths();
    if (!paths.includes(GNOME_STOP_PATH)) {
      const next = [...paths, GNOME_STOP_PATH].map((p) => `'${p}'`).join(', ');
      await gsettings(['set', GNOME_KEYS_SCHEMA, 'custom-keybindings', `[${next}]`]);
    }
    const keyPath = `${GNOME_KEYS_SCHEMA}.custom-keybinding:${GNOME_STOP_PATH}`;
    await gsettings(['set', keyPath, 'name', 'NTAPI: stop desktop control']);
    await gsettings(['set', keyPath, 'command', stopControlValue()]);
    await gsettings(['set', keyPath, 'binding', GNOME_STOP_BINDING]);
    gnomeStopOn = true;
    systemAudit({ event: 'stop-shortcut', via: 'gnome', binding: GNOME_STOP_BINDING });
    send('system:state', systemState());
    return { ok: true, state: systemState() };
  } catch (err) {
    return { ok: false, error: `GNOME did not accept the shortcut: ${err.message}` };
  }
}
refreshGnomeStop().then(() => send('system:state', systemState()));

let systemHotkeyOn = false;

function registerSystemHotkey() {
  if (!systemAdapter || systemHotkeyOn) return systemHotkeyOn;
  try {
    systemHotkeyOn = globalShortcut.register(SYSTEM_STOP_HOTKEY, () => stopSystemControl('hotkey'));
  } catch (err) {
    console.error('[system] hotkey', err.message);
    systemHotkeyOn = false;
  }
  return systemHotkeyOn;
}

function unregisterSystemHotkey() {
  if (!systemHotkeyOn) return;
  try {
    globalShortcut.unregister(SYSTEM_STOP_HOTKEY);
  } catch {}
  systemHotkeyOn = false;
}

function stopSystemControl(via) {
  const wasEnabled = systemEnabled();
  writePrefs({ systemControl: { enabled: false } });
  unregisterSystemHotkey();
  if (wasEnabled) systemAudit({ event: 'stopped', via: via || 'user' });
  send('system:state', systemState());
  if (via === 'hotkey') send('system:stopped', { via });
}

function setSystemControl(enabled) {
  if (!systemAdapter) {
    return { ok: false, code: 'UNSUPPORTED', error: 'Desktop control is not available on this computer yet.' };
  }
  if (!enabled) {
    stopSystemControl('user');
    return { ok: true, state: systemState() };
  }
  writePrefs({ systemControl: { enabled: true } });
  const armed = registerSystemHotkey();
  if (!armed) console.warn('[system] the stop hotkey could not be grabbed; the panel button still works');
  systemAudit({ event: 'enabled', via: 'user', hotkey: Boolean(armed) });
  send('system:state', systemState());
  return { ok: true, state: systemState() };
}

/** The single gate: nothing reads or presses without passing through here. */
function systemGuard() {
  if (!systemAdapter) {
    const err = new Error('Desktop control is not available on this computer yet.');
    err.code = 'UNSUPPORTED';
    throw err;
  }
  if (!systemEnabled()) {
    const err = new Error('Desktop control is off. The user has to turn it on in the sidebar before anything here works.');
    err.code = 'SYSTEM_CONTROL_OFF';
    throw err;
  }
}

/**
 * A picture of a window, when the desktop lets one be taken.
 *
 * GNOME answers `org.gnome.Shell.Screenshot` with AccessDenied for anything but
 * the shell itself, and none of grim/gnome-screenshot/scrot is installed here, so
 * the only window that can be photographed without a permission dialog is this
 * application's own. That is also the window a person is looking at when they
 * report a flicker, which is what this is for. Naming another app answers
 * NOT_CAPTURABLE rather than returning a blank picture.
 */
/** The model an audit line names, short enough to read. */
function modelTag(model) {
  if (!model) return null;
  if (typeof model === 'string') return model;
  const id = model.id || model.name || null;
  if (!id) return null;
  return model.name && model.name !== id ? `${model.name} (${id})` : id;
}

async function captureAppWindow({ app, window: handle = '' } = {}) {
  const target =
    (win && !win.isDestroyed() && win) ||
    BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  if (!target) {
    const err = new Error('There is no window to photograph.');
    err.code = 'NO_WINDOW';
    throw err;
  }

  // Which AT-SPI app number this window is, so a caller that named a different
  // one is told the truth instead of being handed the wrong picture.
  let ownApp = null;
  try {
    const rows = await systemAdapter.windows();
    const title = target.getTitle();
    const mine = rows.find((row) => row && row.title === title);
    if (mine) ownApp = mine.app;
  } catch {
    // No accessibility tree: the picture is still worth having.
  }
  /*
   * A window handle is as good as an app number, and the caller may have only
   * the handle. Resolving it here is what keeps "photograph window 4711" from
   * quietly becoming "photograph this application" — which is what the caller
   * was handed before, and what made an agent conclude the desktop could not
   * photograph anything else.
   */
  let wanted = Number.isInteger(app) ? app : null;
  if (wanted === null && handle) {
    try {
      const rows = await systemAdapter.windows();
      const row = rows.find((entry) => entry && String(entry.handle) === String(handle));
      if (row) wanted = row.app;
    } catch {
      // No tree to resolve against: fall through to the refusal below.
    }
  }
  if (wanted === null && handle) {
    const err = new Error(`Window ${handle} is not in the window list any more.`);
    err.code = 'TARGET_NOT_FOUND';
    throw err;
  }

  if (wanted !== null && wanted !== ownApp) {
    // Another application's window. Windows draws it with PrintWindow and X11
    // asks ImageMagick; a desktop that refuses (Wayland) answers with the
    // refusal instead of a blank picture.
    if (typeof systemAdapter.screenshot === 'function') {
      return await systemAdapter.screenshot({ app: wanted, window: handle });
    }
    const err = new Error(
      'Only the NTAPI window can be photographed on its own here: the compositor refuses per-window capture. Use system_screenshot with scope "screen" to photograph the whole screen instead.'
    );
    err.code = 'NOT_CAPTURABLE';
    throw err;
  }

  /*
   * Electron can photograph its own window, and its own window only: that is
   * the path that needs no screen-capture permission. It is also the path that
   * fails when the renderer has its accessibility tree open, so the helper that
   * photographs every other window photographs this one too rather than telling
   * the agent that NTAPI cannot be looked at.
   */
  try {
    const image = await target.webContents.capturePage();
    const size = image.getSize();
    return {
      app: ownApp,
      title: target.getTitle(),
      width: size.width,
      height: size.height,
      mimeType: 'image/png',
      data: image.toPNG().toString('base64'),
    };
  } catch (err) {
    if (typeof systemAdapter.screenshot !== 'function') throw err;
    return await systemAdapter.screenshot({ app: ownApp, window: handle });
  }
}

const systemBridge = {
  state: systemState,
  enabled: systemEnabled,
  async call(cmd, args = {}) {
    try {
      return await systemCall(cmd, args);
    } catch (err) {
      // A failed look or press is part of "what did it do to my screen" too:
      // the log used to record only the calls that worked.
      if (err && err.code !== 'SYSTEM_CONTROL_OFF') {
        systemAudit({
          session: (args.agent && args.agent.session) || null,
          model: modelTag(args.agent && args.agent.model),
          event: cmd,
          ok: false,
          code: (err && err.code) || 'ERROR',
          error: String((err && err.message) || err).slice(0, 200),
        });
      }
      throw err;
    }
  },
};

async function systemCall(cmd, args = {}) {
  systemGuard();
  /*
   * Two agents can be driving the same desktop in one day — one in this app,
   * one in another window — and an audit that does not say which is not an
   * audit. The caller names itself; an older caller that does not is recorded
   * as unknown rather than guessed at.
   */
  const who = {
    session: (args.agent && args.agent.session) || null,
    // An id and a name say who acted; the whole model object — context
    // window, pricing, endpoints — turned one line of the log into a screenful.
    model: modelTag(args.agent && args.agent.model),
  };
  const audit = (entry) => systemAudit({ ...who, ...entry });
  // Which window is ours, so the adapter never types into this application
  // when the caller did not name a window.
  try {
    if (typeof systemAdapter.setSelfHandle === 'function') systemAdapter.setSelfHandle(ownWindowHandle());
  } catch { }
  if (cmd === 'windows') {
    const windows = await systemAdapter.windows();
    return { windows };
  }
  if (cmd === 'snapshot') {
    const snap = await systemAdapter.snapshot({ app: args.app, maxNodes: args.maxNodes, window: args.window });
    audit({ event: 'snapshot', app: snap.app, name: snap.appName, nodes: snap.nodes.length });
    return snap;
  }
  if (cmd === 'screenshot') {
    if (args.scope === 'screen') {
      if (typeof systemAdapter.screenshotScreen !== 'function') {
        const err = new Error('Photographing the whole screen is not available on this platform yet.');
        err.code = 'NOT_SUPPORTED';
        throw err;
      }
      const shot = await systemAdapter.screenshotScreen();
      audit({ event: 'screenshot', scope: 'screen', size: `${shot.width}x${shot.height}` });
      return shot;
    }
    const shot = await captureAppWindow(args);
    audit({ event: 'screenshot', app: shot.app, name: shot.title, size: `${shot.width}x${shot.height}` });
    return shot;
  }
  if (cmd === 'act') {
    const result = await systemAdapter.act({ ref: args.ref, action: args.action, text: args.text });
    audit({ event: 'act', action: args.action || 'click', ref: args.ref });
    return result;
  }
  if (cmd === 'focus') {
    const result = await systemAdapter.focus({ app: args.app, window: args.window });
    audit({ event: 'focus', app: args.app, name: result.appName });
    return result;
  }
  if (cmd === 'launch') {
    const result = await systemAdapter.launch({ target: args.target });
    audit({ event: 'launch', target: args.target, app: result.app, name: result.appName });
    return result;
  }
  if (cmd === 'keys') {
    const result = await systemAdapter.keys({ app: args.app, keys: args.keys, window: args.window });
    // The shortcut itself is the record: ctrl+s saves, alt+F4 closes.
    audit({ event: 'keys', app: args.app, keys: args.keys });
    return result;
  }
  if (cmd === 'type') {
    const result = await systemAdapter.type({ app: args.app, text: args.text, window: args.window });
    // Length, not the text: a password typed into a field must not be written
    // into a log that outlives the session.
    audit({ event: 'type', app: args.app, chars: String(args.text || '').length });
    return result;
  }
  if (cmd === 'clickat') {
    const result = await systemAdapter.clickAt({ app: args.app, x: args.x, y: args.y, button: args.button, window: args.window });
    audit({ event: 'clickat', app: args.app, x: args.x, y: args.y, button: args.button || 'left' });
    return result;
  }
  if (cmd === 'drag') {
    if (typeof systemAdapter.drag !== 'function') {
      const err = new Error('Dragging the pointer is not available on this platform yet.');
      err.code = 'NOT_SUPPORTED';
      throw err;
    }
    const result = await systemAdapter.drag({
      app: args.app,
      x: args.x,
      y: args.y,
      toX: args.toX,
      toY: args.toY,
      button: args.button,
      steps: args.steps,
    });
    audit({ event: 'drag', app: args.app, from: `${args.x},${args.y}`, to: `${args.toX},${args.toY}` });
    return result;
  }
  if (cmd === 'scroll') {
    const result = await systemAdapter.scroll({ app: args.app, notches: args.notches, window: args.window });
    audit({ event: 'scroll', app: args.app, notches: args.notches });
    return result;
  }
  const err = new Error(`Unknown desktop command ${cmd}`);
  err.code = 'BAD_ARGS';
  throw err;
}

/**
 * Every browser command's outcome goes to the activity strip. Nothing is handed
 * over any more: the agent works in the tabs the user has open.
 */
browserBridge.onActivity((entry) => {
  send('browser:activity', { entry });
});

/** The chat whose agent used the browser most recently: a page Stop ends its turn. */
let lastBrowserTabId = null;

browserBridge.onExtensionEvent((event) => {
  if (!event) return;
  if (event.event === 'userStop') {
    // The person pressed Stop on the page the agent was working in.
    const owner = lastBrowserTabId && tabs.get(lastBrowserTabId) ? lastBrowserTabId : null;
    const running = owner && tabs.get(owner).busy ? owner : [...tabs].find(([, t]) => t.busy)?.[0];
    appendBrowserStopAudit(event.tabId, running);
    if (running) {
      abortTabTurn(running).catch(() => {});
      sendTab(running, 'agent:notice', { key: 'notice.browserStopped' });
    }
  }
});

function appendBrowserStopAudit(browserTabId, chatTabId) {
  try {
    fs.appendFileSync(
      path.join(DATA_ROOT, 'browser-audit.log'),
      JSON.stringify({ ts: new Date().toISOString(), cmd: 'userStop', tabId: browserTabId ?? null, chat: chatTabId || null, ok: true }) + '\n'
    );
  } catch {}
}


/** Path of the app's own MCP config, next to the rest of the data. */
function mcpConfigPath() {
  return path.join(DATA_ROOT, 'mcp.json');
}

/** The raw mcp.json text, or '' when the file does not exist yet. */
function readMcpConfigText() {
  try {
    return fs.readFileSync(mcpConfigPath(), 'utf8');
  } catch {
    return '';
  }
}

/** Parse and shape-check an mcp.json string before it is written to disk. */
function parseMcpConfig(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { ok: true, value: {} };
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err.message}` };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'The top level must be a JSON object.' };
  }
  const servers = parsed.mcpServers;
  if (
    servers !== undefined &&
    (servers === null || typeof servers !== 'object' || Array.isArray(servers))
  ) {
    return { ok: false, error: '"mcpServers" must be an object.' };
  }
  return { ok: true, value: parsed };
}

/**
 * Live sessions, keyed by a tab id. Each entry owns its own pi AgentSession, so
 * turns in different tabs run concurrently and independently.
 */
const tabs = new Map();
let tabSeq = 0;
let activeTabId = null;

/* ---------------------------- unread sessions ----------------------------
 * How many sessions finished a turn while the user was not looking at them.
 *
 * A dock badge is the only place that can say "three answers arrived and you
 * have read none" without a notification per turn. The number counts sessions,
 * not turns: one that finished four times still counts once, and opening it
 * takes that one away. The macOS dock and the Unity launcher read it through
 * `app.setBadgeCount`; every other desktop ignores that call, so the window
 * title carries the number as well (2026-12-05).
 */
const unreadTabs = new Set();

function paintUnread() {
  const count = unreadTabs.size;
  try {
    app.setBadgeCount(count);
  } catch {}
  if (win && !win.isDestroyed()) win.setTitle(count ? `(${count}) NTAPI` : 'NTAPI');
}

/** A turn finished: count it unless the user is watching that very session. */
function markUnread(tabId, info = {}) {
  // `healed` is the app repairing its own busy flag, `silent` is a repaint after
  // undo/redo/compact: neither is work that arrived. A finish for the session on
  // screen, with the window in front, is already being read.
  if (!tabId || info.healed || info.silent) return;
  if (tabId === activeTabId && win && !win.isDestroyed() && win.isFocused()) return;
  const before = unreadTabs.size;
  unreadTabs.add(tabId);
  if (unreadTabs.size !== before) paintUnread();
}

/** The user opened that session, or it went away: one digit less. */
function markRead(tabId) {
  if (tabId && unreadTabs.delete(tabId)) paintUnread();
}

/** Every "turn is over" goes through here, so no finish forgets the badge. */
function settleTab(tabId, info) {
  sendTab(tabId, 'agent:settled', info);
  markUnread(tabId, info);
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Events from every tab are tagged with the tab id so the UI can route them. */
function sendTab(tabId, channel, payload) {
  if (channel === 'agent:delta') {
    queueDelta(tabId, payload);
    return;
  }
  if (channel === 'agent:toolUpdate') {
    queueToolUpdate(tabId, payload);
    return;
  }
  // Anything else for this tab (text end, tool start, error, settle…) must land
  // after the words that streamed before it, so pending deltas go first.
  flushDeltas(tabId);
  send(channel, { tabId, ...payload });
}

/*
 * Streamed text is batched before it crosses IPC.
 *
 * A provider can emit hundreds of tiny deltas a second; one IPC message each
 * meant one renderer task each, and the window spent its frames on message
 * overhead instead of drawing. Deltas are joined per tab and channel and sent
 * at most every DELTA_FLUSH_MS — fast enough to read as live typing.
 */
const DELTA_FLUSH_MS = 32;
const pendingDeltas = new Map(); // tabId -> { parts: [{channel, delta}], timer }

function queueDelta(tabId, payload) {
  let entry = pendingDeltas.get(tabId);
  if (!entry) {
    entry = { parts: [], timer: null };
    pendingDeltas.set(tabId, entry);
  }
  const last = entry.parts[entry.parts.length - 1];
  if (last && last.channel === payload.channel) last.delta += payload.delta || '';
  else entry.parts.push({ channel: payload.channel, delta: payload.delta || '' });
  if (!entry.timer) entry.timer = setTimeout(() => flushDeltas(tabId), DELTA_FLUSH_MS);
}

/*
 * A running tool (bash) can report progress for every line it prints, and each
 * report carries the whole output so far. Only the newest one matters, so they
 * are kept per tool and sent at most every TOOL_UPDATE_FLUSH_MS.
 */
const TOOL_UPDATE_FLUSH_MS = 120;
const pendingToolUpdates = new Map(); // tabId -> { byId: Map, timer }

function queueToolUpdate(tabId, payload) {
  let entry = pendingToolUpdates.get(tabId);
  if (!entry) {
    entry = { byId: new Map(), timer: null };
    pendingToolUpdates.set(tabId, entry);
  }
  entry.byId.set(payload.id, payload);
  if (!entry.timer) entry.timer = setTimeout(() => flushToolUpdates(tabId), TOOL_UPDATE_FLUSH_MS);
}

function flushToolUpdates(tabId) {
  const entry = pendingToolUpdates.get(tabId);
  if (!entry) return;
  pendingToolUpdates.delete(tabId);
  if (entry.timer) clearTimeout(entry.timer);
  for (const payload of entry.byId.values()) send('agent:toolUpdate', { tabId, ...payload });
}

function flushDeltas(tabId) {
  flushToolUpdates(tabId);
  const entry = pendingDeltas.get(tabId);
  if (!entry) return;
  pendingDeltas.delete(tabId);
  if (entry.timer) clearTimeout(entry.timer);
  for (const part of entry.parts) {
    if (part.delta) send('agent:delta', { tabId, channel: part.channel, delta: part.delta });
  }
}

/**
 * Keep tool payloads small before they cross IPC to the renderer.
 *
 * `look_at_image` returns the picture itself as an `image` content part, and a
 * screenshot can be a multi-megabyte base64 string. The renderer only ever
 * shows tool *text*, so serialising that image through IPC (and then into a DOM
 * text node) froze the window. Replace image parts with a short marker and cap
 * runaway text (a `bash` dump) at the same time.
 */
const MAX_TOOL_TEXT = 200_000;
function sanitizeToolPayload(result) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.content)) {
    return result;
  }
  let budget = MAX_TOOL_TEXT;
  const content = result.content.map((part) => {
    if (!part || typeof part !== 'object') return part;
    if (part.type === 'image') {
      const bytes = typeof part.data === 'string' ? part.data.length : 0;
      const kb = bytes ? `, ~${Math.round((bytes * 3) / 4 / 1024)} KB` : '';
      return { type: 'text', text: `[image${kb}]` };
    }
    if (part.type === 'text' && typeof part.text === 'string') {
      if (budget <= 0) return { type: 'text', text: '… [truncated]' };
      if (part.text.length > budget) {
        const slice = part.text.slice(0, budget) + '\n… [truncated]';
        budget = 0;
        return { ...part, text: slice };
      }
      budget -= part.text.length;
      return part;
    }
    return part;
  });
  return { ...result, content };
}

function newTabId() {
  tabSeq += 1;
  return `tab-${tabSeq}`;
}

/**
 * Pending tool approvals, keyed by request id. The agent blocks in the bridge's
 * `tool_call` handler until the renderer answers, so this is the bridge between
 * a pi callback and an IPC round trip.
 */
const approvals = new Map();
let approvalSeq = 0;

/**
 * One switch decides every approval question: ask, always allow, or always
 * deny. Stored in prefs so the answer is the same after a restart — the old
 * in-memory grants are why the same command asked on one launch and ran
 * silently on the next.
 *
 * Loaded lazily on first use so an upgrade from the old switches is read once
 * the prefs file is available.
 */
let approvalPolicy = null;

function getApprovalPolicy() {
  if (approvalPolicy === null) {
    const prefs = readPrefs();
    approvalPolicy = isPolicy(prefs.approvalPolicy)
      ? prefs.approvalPolicy
      : policyFromLegacy({ allowEverything: prefs.allowEverything, allowedTools: prefs.allowedTools });
  }
  return approvalPolicy;
}

function setApprovalPolicy(next) {
  approvalPolicy = normalizePolicy(next);
  writePrefs({ approvalPolicy });
  return approvalPolicy;
}

/**
 * Pending `ask_user` questions, keyed by request id. The agent's tool call blocks
 * on the promise until the window answers, so it cannot guess instead of asking.
 */
const questions = new Map();
let questionSeq = 0;

function askUserDialog(tabId, { question, options, questions: batch }) {
  questionSeq += 1;
  const id = `question-${questionSeq}`;
  // One card can carry several questions. A single question keeps its old shape.
  const items = Array.isArray(batch) && batch.length ? batch : [{ question, options: options || [] }];
  return new Promise((resolve) => {
    questions.set(id, {
      tabId,
      resolve: (answer) => {
        // Tell the window the card is closed, whoever closed it (answer, skip, stop).
        sendTab(tabId, 'agent:question-closed', { id });
        resolve(answer);
      },
    });
    sendTab(tabId, 'agent:question', { id, question: items[0].question, options: items[0].options, questions: items });
  });
}

/**
 * The gate for a chat that has its own folder: skills and paths the person named
 * pass quietly, anything else asks. Asked whatever the approval switch says,
 * because the point is to know when a chat goes elsewhere on this computer.
 */
function outsideGate(tabId, cwd) {
  const check = createChatGuard({
    cwd,
    base: chatFolder.chatBaseOf(cwd),
    sessionsRoot: SESSIONS_ROOT,
    skillDirs: () => skillRoots(cwd).concat(SKILLS_ROOT),
  });
  let allowAll = false;
  return async (call, userTexts) => {
    const hit = allowAll ? null : check(call, userTexts);
    if (!hit) return null;
    const choice = await askOutside(tabId, {
      toolName: call.toolName,
      target: hit.target,
      command: call.input?.command || '',
    });
    if (choice === 'all') allowAll = true;
    return choice === 'all' || choice === 'once' ? null : hit.reason;
  };
}

/** Kept with the agent's questions, so Stop and closing the chat cancel it too. */
function askOutside(tabId, request) {
  questionSeq += 1;
  const id = `outside-${questionSeq}`;
  return new Promise((resolve) => {
    questions.set(id, {
      tabId,
      resolve: (choice) => {
        sendTab(tabId, 'outside:closed', { id });
        resolve(choice);
      },
    });
    sendTab(tabId, 'outside:request', { id, ...request });
  });
}

ipcMain.handle('outside:respond', async (_e, { id, choice } = {}) => {
  const pending = questions.get(id);
  if (!pending) return { ok: false };
  questions.delete(id);
  pending.resolve(choice);
  return { ok: true };
});

async function askApproval(tabId, { toolName, args, label, kind }) {
  // The one switch decides. Nothing here looks at the model, the provider, the
  // tool or the tab: all of that used to change the answer
  // silently, which is exactly the "sometimes it asks" bug this replaces.
  if (!needsDialog(getApprovalPolicy())) {
    const allowed = getApprovalPolicy() === 'allow';
    console.log(`[approval] ${toolName} settled by policy "${getApprovalPolicy()}": ${allowed ? 'allowed' : 'denied'}`);
    return allowed;
  }
  console.log(`[approval] asking for ${toolName} on tab ${tabId}`);

  approvalSeq += 1;
  const id = `approval-${approvalSeq}`;
  const answer = new Promise((resolve) => {
    approvals.set(id, { resolve, tabId, toolName });
    sendTab(tabId, 'approval:request', {
      id,
      toolName,
      // A readable name for the dialog (e.g. an MCP server tool); `toolName`
      // stays the raw id used to name the tool in the prompt.
      label: label || toolName,
      kind: kind || 'tool',
      args,
    });
  });
  return answer;
}

function sessionDirFor(cwd) {
  const resolved = path.resolve(cwd);
  // One store for every workspace, so history survives a folder change.
  return path.join(SESSIONS_ROOT, sessionDirName(resolved));
}

/** Workspace path recorded in one chat file, or null if it is not a session. */
function sessionFileCwd(file) {
  try {
    const first = fs.readFileSync(file, 'utf8').split('\n')[0];
    const meta = JSON.parse(first);
    if (meta?.type === 'session' && typeof meta.cwd === 'string' && meta.cwd) return meta.cwd;
  } catch {}
  return null;
}

/** Workspace path stored in the first session file of a history folder. */
function sessionFolderCwd(dir) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return null;
  }
  for (const f of files) {
    const cwd = sessionFileCwd(path.join(dir, f));
    if (cwd) return cwd;
  }
  return null;
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Other spellings the same workspace can have on this machine.
 *
 * A shared data folder holds chats written on both sides of a VM: the Ubuntu
 * home is `/home/nt/NT-ALL/NTAPI` there and `Z:\NT-ALL\NTAPI` here. The chat
 * file keeps the other side's spelling, which cannot be opened on this machine,
 * so the mapped drive (or the home folder) is tried before giving up.
 */
function workspaceMirrors(cwd) {
  const text = String(cwd || '');
  const out = [];
  if (process.platform === 'win32') {
    const posix = /^\/(?:home|Users)\/([^/]+)\/(.+)$/i.exec(text);
    if (!posix) return out;
    const rest = posix[2].split('/').join(String.fromCharCode(92));
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') out.push(letter + ':' + String.fromCharCode(92) + rest);
    return out;
  }
  if (/^[A-Za-z]:/.test(text)) {
    const rest = text.slice(2).split('/').join('/').split(String.fromCharCode(92)).join('/').replace(/^[/]+/, '');
    out.push(os.homedir().split(String.fromCharCode(92)).join('/') + '/' + rest);
  }
  return out;
}

/**
 * A workspace path this machine can actually open, for a history folder whose
 * chats may have been written on the other side of a shared data folder.
 * Falls back to the caller's workspace when no spelling exists here.
 */
function localWorkspaceFor(dir, fallback = null) {
  const seen = [];
  try {
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).slice(0, 40)) {
      const cwd = sessionFileCwd(path.join(dir, name));
      if (cwd && !seen.includes(cwd)) seen.push(cwd);
    }
  } catch {}
  for (const cwd of seen) if (isDirectory(cwd)) return cwd;
  for (const cwd of seen) for (const other of workspaceMirrors(cwd)) if (isDirectory(other)) return other;
  return fallback;
}


/** Move every file from one history folder into another, never overwriting. */
function mergeSessionDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const src = path.join(from, name);
    const dst = path.join(to, name);
    if (fs.existsSync(dst)) continue;
    fs.renameSync(src, dst);
  }
  if (fs.readdirSync(from).length === 0) fs.rmdirSync(from);
}

/**
 * Give every history folder the readable name the current build creates.
 *
 * Folders written by older builds can be mangled in two ways: encoded
 * "--C--Users-..." paths, or Thai names with the combining marks stripped
 * ("เดสก-ท-อป"). The real workspace path is read from the session file itself,
 * so even folders that are not open in a tab get repaired.
 */
async function migrateSessionDirs() {
  let entries = [];
  try {
    entries = fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true });
  } catch {
    return;
  }

  const renamed = new Map(); // old folder name -> new folder name
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const from = path.join(SESSIONS_ROOT, entry.name);
    let cwd = sessionFolderCwd(from);
    if (!cwd && entry.name.startsWith('--')) {
      // Older builds encoded the path in the folder name.
      const guess = entry.name.slice(2, -2).replace(/-/g, path.sep);
      const candidates = [guess, `${guess[0]}:${guess.slice(1)}`];
      cwd = candidates.find((p) => {
        try {
          return fs.statSync(p).isDirectory();
        } catch {
          return false;
        }
      });
    }
    if (!cwd) continue;
    const name = sessionDirName(cwd);
    if (name === entry.name) continue;
    const to = path.join(SESSIONS_ROOT, name);
    try {
      if (!fs.existsSync(to)) fs.renameSync(from, to);
      else mergeSessionDir(from, to);
      renamed.set(entry.name, name);
    } catch {}
  }

  // Prefs still point at the old folder; retarget them so a restored tab opens
  // the same conversation instead of silently starting a new one.
  const prefs = readPrefs();
  const openTabs = Array.isArray(prefs.openTabs) ? prefs.openTabs : [];
  const next = openTabs
    .map((t) => {
      if (!t?.sessionFile) return null;
      const target = renamed.get(path.basename(path.dirname(t.sessionFile)));
      if (!target) return t;
      return { ...t, sessionFile: path.join(SESSIONS_ROOT, target, path.basename(t.sessionFile)) };
    })
    // A tab whose file never made it to disk (empty tab from an older launch)
    // would only create a new blank session on restore.
    .filter((t) => t && fs.existsSync(t.sessionFile));
  if (JSON.stringify(next) !== JSON.stringify(openTabs)) writePrefs({ openTabs: next });

  // Empty history folders serve no purpose; a new session recreates its folder.
  try {
    for (const entry of fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(SESSIONS_ROOT, entry.name);
      try {
        if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      } catch {}
    }
  } catch {}
}

/**
 * Parsed chat lists, keyed by session folder. Dropped when the folder's own
 * timestamp changes, and explicitly after a rename (which rewrites a file but
 * not the folder).
 */
const sessionListCache = new Map();

function sessionDirStamp(dir) {
  try {
    return String(fs.statSync(dir).mtimeMs);
  } catch {
    return '';
  }
}

/**
 * Workspaces whose chats were already looked for in this run. The sidebar lists a
 * workspace when it opens, so chats come back even without picking the folder.
 */
const chatsRestoredFor = new Set();
function restoreChatsOnce(cwd) {
  if (!cwd) return;
  const base = chatFolder.chatBaseOf(cwd);
  if (chatsRestoredFor.has(base)) return;
  chatsRestoredFor.add(base);
  restoreChatsFrom(base);
}

async function listSessions(cwd) {
  restoreChatsOnce(cwd);
  const dir = sessionDirFor(cwd);
  // Marks whose file disappeared are dropped here, so prefs does not grow with
  // rows for conversations deleted in an earlier run.
  pruneSessionMarkStore();
  const marks = sessionMarks();
  /*
   * Reading the list means parsing every chat file in the folder — ~50 ms for
   * two long conversations, and it grows with each one saved. The sidebar asks
   * for it on every tab switch and after every turn, so the parsed rows are
   * remembered until the folder itself changes: a chat is created, deleted or
   * renamed. Pins and colours live in prefs, not in the folder, so they are
   * applied to every reply.
   */
  const stamp = sessionDirStamp(dir);
  const cached = sessionListCache.get(dir);
  let infos = cached && cached.stamp === stamp ? cached.infos : null;
  if (!infos) {
    try {
      /*
       * `SessionManager.list(cwd, dir)` also drops every chat whose stored cwd
       * is not byte-identical to this machine's spelling of the workspace. A
       * data folder shared with another machine breaks that: the Ubuntu side
       * wrote `/home/nt/NTAPI`, this Windows side calls the same folder
       * `Z:\NTAPI`, and the whole history vanished from the sidebar.
       *
       * Reading the folder without that filter and keeping the sessions whose
       * workspace lands on the same history folder keeps the intent — one
       * folder per workspace — without depending on how the path is spelled.
       */
      const all = readSessionInfos(dir);
      infos = all.filter((i) => !i.cwd || sameWorkspace(i.cwd, cwd));
    } catch {
      return [];
    }
    sessionListCache.set(dir, { stamp, infos });
  }
  {
    const listed = infos
      .slice()
      // Newest conversation on top, by *creation* time. Creation never changes,
      // so the sidebar order stays put while you chat. Sorting by `modified`
      // used to reshuffle the list every time a session was written to, which
      // made two sessions trade places under the cursor.
      // `id` breaks ties so sessions made in the same millisecond never swap.
      .sort((a, b) => {
        const ta = new Date(a.created).getTime() || new Date(a.modified).getTime() || 0;
        const tb = new Date(b.created).getTime() || new Date(b.modified).getTime() || 0;
        return tb - ta || String(b.id).localeCompare(String(a.id));
      })
      .map((i) => {
        const mark = readSessionMark(marks, i.path);
        return {
          id: i.id,
          path: i.path,
          created: i.created,
          modified: i.modified,
          // A user-set name (session:rename) wins over the derived first message.
          name: i.name || null,
          firstMessage: (i.firstMessage || '').slice(0, 120),
          messageCount: i.messageCount ?? null,
          // The sidebar reads these two to draw the pin and colour stripe.
          pinned: mark.pinned,
          color: mark.color,
        };
      });
    // Pinning is the only thing that moves a row; everything else keeps the
    // creation-time order above.
    return sortSessionsByMark(marks, listed);
  }
}

/**
 * Ask the bridge to move to a client version the backend will accept, after it
 * answered 426 `upgrade_required`. Best effort: a failure here must never mask
 * the original error the user is about to read.
 */
async function refreshFreePiClientVersion(tabId, tab) {
  const handle = tab && tab.handle;
  if (!handle || typeof handle.refreshClientVersion !== 'function') return;
  const next = await handle.refreshClientVersion();
  if (!next) return;
  sendTab(tabId, 'agent:clientVersion', { version: next });
}

/**
 * Store the free-tier names a Coarena 402 named. Returns the merged list when
 * something new was learned, null when it was already known — so the caller can
 * skip a repaint that would change nothing.
 */
function rememberCoarenaFreeTier(names) {
  const fresh = (names || []).filter((name) => typeof name === 'string' && name.trim());
  if (!fresh.length) return null;
  const previous = Array.isArray(readPrefs().coarenaFreeTier) ? readPrefs().coarenaFreeTier : [];
  const merged = [...new Set([...previous, ...fresh.map((name) => name.trim())])];
  if (merged.length === previous.length) return null;
  writePrefs({ coarenaFreeTier: merged });
  return merged;
}

/** Re-label Coarena rows in every open tab, then repaint the dropdown. */
function relabelCoarenaModels(names) {
  for (const [tabId, tab] of tabs) {
    const res = safeCall(() => tab.handle.applyCoarenaFreeTier(names), null);
    if (!res || !res.models) continue;
    // Same channel a key swap uses: the tab state carries the model list.
    sendTab(tabId, 'agent:history', { state: tabState(tabId) });
  }
}

/**
 * One failure can surface twice (the assistant message and the rejected
 * prompt), so report each distinct failure once per few seconds.
 */
function reportTabError(tabId, raw) {
  const tab = tabs.get(tabId);
  /*
   * A stop the user asked for is not a provider failure.
   *
   * Pressing Stop — or the Cancel row under a message that was just sent — ends
   * the request, and pi reports that as an abort. Left alone, "abort" matched the
   * stall wording and the window said "Token Harbor stopped responding" under a
   * message the person had just cancelled, with a working model selected.
   */
  if (isUserAbort({ raw, seq: tab?.promptSeq, userAbort: tab?.userAbort })) return;
  const provider = tab?.handle?.session?.model?.provider;
  const { text, code, key: messageKey, status, freeModels } = friendlyProviderError(raw, { provider });
  const dedupe = `${code || ''}|${messageKey || text}`;
  const now = Date.now();
  if (tab?.lastError && tab.lastError.key === dedupe && now - tab.lastError.at < 10000) return;
  // The prompt number rides along: a failure counts as "already shown for this
  // turn" only when it was reported while this same prompt was running.
  if (tab) tab.lastError = { key: dedupe, at: now, seq: tab.promptSeq || 0 };

  // A 426 `upgrade_required` is the backend rejecting our version header, not a
  // problem with the user's message. When the installed CLI — or the `min` the
  // backend just published — is newer than what we sent, re-register the
  // provider with the refreshed header and let the user press Send once. This
  // is only attempted once per tab so a genuine mismatch cannot loop.
  const upgrade = isUpgradeRequiredText(raw);
  // Remembered so the Retry button can refresh the version before it sends:
  // pressing it must fix the cause, not repeat the rejected request. Set outside
  // the cooldown too — a 426 that lands before the next refresh is still the
  // reason that attempt has to refresh first.
  if (upgrade && tab) tab.upgradeFailure = true;
  if (upgrade && tab && shouldAttemptUpgradeRetry(tab.upgradeRetryAt)) {
    tab.upgradeRetryAt = now;
    refreshFreePiClientVersion(tabId, tab).catch(() => {});
  }
  // `key` is the translatable version of `text`: the renderer shows the message
  // in the language the user picked, and falls back to `text` when it has no
  // translation for a raw provider sentence.
  // `limit` tells the window this failure can be resumed once the allowance is
  // back: it is the only case where a Retry button makes sense, and the renderer
  // should not have to re-guess provider wording to find out.
  const limit = isLimitError({ text: raw, code });
  sendTab(tabId, 'agent:error', { text, code, key: messageKey || null, status: status || null, limit, upgrade });
  // Coarena's 402 for a model outside the free tier names the ones inside it.
  // Keep that sentence: it is the only free/paid signal its catalog lacks, and
  // it lets the picker stop advertising Claude to a free key.
  if (provider === COARENA_PROVIDER && freeModels.length) {
    const known = rememberCoarenaFreeTier(freeModels);
    if (known) relabelCoarenaModels(known);
  }
}

/* --------------------------- the answer room ---------------------------
 * pi gives every request `max_tokens = contextWindow - estimate - 4096`, floored
 * at 1. With free-pi's 200k window and a conversation at ~192k that leaves a
 * handful of tokens for the reply, and a reasoning model spends all of it
 * thinking: the turn ends with `stopReason: 'length'`, no text at all, and the
 * only explanation the window can offer is the output-limit notice.
 *
 * Measured on the stuck chat of 2026-11-27 (session 01a21b73, this machine):
 * 191,991 input tokens → 164 output tokens, all of them reasoning, four attempts
 * in a row — and 164 is 200,000 - 195,740 - 4,096, i.e. whatever the clamp had
 * left. Auto-compaction is off by default (see readCompactionPrefs), so nothing
 * was going to make room on its own.
 *
 * So the room is checked before a turn goes out. Too small to answer in means
 * the session is compacted first: one explicit compaction, with the bar the
 * window already shows, instead of a turn that cannot produce a word.
 *
 * Both numbers are pi's: CONTEXT_SAFETY_TOKENS is the reply protocol's reserve,
 * MIN_ANSWER_ROOM_TOKENS is large enough that a thinking pass cannot eat the
 * answer. Below it the request is not worth sending.
 */
const CONTEXT_SAFETY_TOKENS = 4096;
const MIN_ANSWER_ROOM_TOKENS = 2048;

/**
 * How full a window may get before a turn is worth compacting first.
 *
 * A fifth (2026-12-06, the user's ask): compacting at the last 2,048 tokens meant
 * the summary was written from a conversation already at the ceiling, and a
 * tool-heavy turn could spend that whole reserve thinking and answer nothing.
 * The floor still applies, so a tiny window is not compacted on every turn.
 */
const ANSWER_ROOM_SHARE = 0.2;

/** pi's own view of this session's context, or null when it has none yet. */
function sessionUsage(tab) {
  const session = tab?.handle?.session;
  try {
    return typeof session?.getContextUsage === 'function' ? session.getContextUsage() : null;
  } catch {
    return null;
  }
}

/** Tokens left for the answer, or null when pi has no trusted estimate yet. */
function answerRoomTokens(tab) {
  const usage = sessionUsage(tab);
  if (!usage) return null;
  const window = Number(usage.contextWindow);
  // `tokens: null` is pi saying "unknown since the last compaction"; guessing
  // there would compact a conversation that may already have room.
  if (usage.tokens === null || usage.tokens === undefined) return null;
  const used = Number(usage.tokens);
  if (!Number.isFinite(window) || window <= 0 || !Number.isFinite(used) || used < 0) return null;
  return window - used - CONTEXT_SAFETY_TOKENS;
}

/** Room a turn needs before it is worth sending, in tokens. */
function answerRoomFloor(tab) {
  const window = Number(sessionUsage(tab)?.contextWindow);
  if (!Number.isFinite(window) || window <= 0) return MIN_ANSWER_ROOM_TOKENS;
  return Math.max(MIN_ANSWER_ROOM_TOKENS, Math.round(window * ANSWER_ROOM_SHARE));
}

/**
 * Compact before a turn that would otherwise have no room to answer.
 *
 * Returns true when it compacted. Nothing is switched or re-sent here: the
 * caller's own request goes out afterwards, on the same model, with room again.
 */
async function ensureAnswerRoom(tabId, tab) {
  const room = answerRoomTokens(tab);
  if (room === null || room >= answerRoomFloor(tab)) return false;
  const session = tab?.handle?.session;
  if (!session || typeof session.compact !== 'function') return false;
  sendTab(tabId, 'agent:notice', { key: 'noticeCompactingForRoom' });
  try {
    await session.compact();
    return true;
  } catch {
    // A compaction that fails must not eat the user's message: send it anyway
    // and let the turn report whatever the provider says.
    return false;
  }
}

/**
 * LLM7's free lane intermittently serves a trimmed route: it reports an absurdly
 * small prompt (`usage.prompt_tokens: 32`) and hard-caps the reply at 128 tokens.
 * A reasoning model then spends the whole cap thinking and finishes with
 * `finish_reason: "length"` and no answer at all.
 *
 * Nothing is retried or switched on the user's behalf: a model changing under
 * them mid-conversation was confusing, so the window says what happened and they
 * decide. Saying it is still required — an empty turn with no notice reads as a
 * hang.
 */
function announceEmptyAnswer(tabId) {
  sendTab(tabId, 'agent:notice', {
    text:
      'The model used its whole output limit on reasoning and never answered. ' +
      'Retry, or pick another model — a non-reasoning one is more reliable here.',
    // The renderer owns the wording: a sentence baked in here could only ever be
    // English, and this notice sits right under a Thai composer.
    key: 'noticeReasoningOverflow',
  });
}

/**
 * Said when the provider kept sending back nothing after the automatic retry.
 *
 * The detector for that case lives in provider-errors.js: a 200 whose whole
 * answer is a canned sentence is an empty answer, not a finished turn.
 */
function announceEmptyReply(tabId) {
  sendTab(tabId, 'agent:notice', {
    text: 'The provider returned no answer for this turn. Send it again, or pick another model.',
    key: 'noticeEmptyReply',
  });
}

/*
 * A model that loops in its own reasoning, or in the text it is writing.
 *
 * The first time this turn's thinking starts repeating, the run is stopped and
 * one automatic continuation is sent: a hidden instruction that says the loop
 * has happened and to take the next concrete step. If it loops again after that,
 * the turn is stopped for good and the window — and, when a room is configured,
 * the phone — is told. `loopNudges` is the budget, reset by every real prompt.
 */
const LOOP_MAX_NUDGES = 1;
const LOOP_BREAK_CUSTOM_TYPE = 'ntapi.loop-break';
const LOOP_NUDGE_TEXT =
  'The reasoning in this turn has fallen into a loop: the same thought keeps coming back and ' +
  'the task is not moving forward. Stop re-reading that thought. Take the next concrete step ' +
  'now — call a tool, or give the final answer — instead of repeating the reasoning.';

function handleThinkingLoop(tabId, tab) {
  if (!tab || tab.loopAborting) return;
  tab.loopAborting = true;
  if (tab.loopGuard) tab.loopGuard.reset();
  if (tab.textLoopGuard) tab.textLoopGuard.reset();

  if ((tab.loopNudges || 0) < LOOP_MAX_NUDGES) {
    tab.pendingLoopNudge = true;
    sendTab(tabId, 'agent:notice', { key: 'noticeThinkingLoop' });
  } else {
    tab.pendingLoopNudge = false;
    sendTab(tabId, 'agent:notice', { key: 'noticeThinkingLoopGaveUp' });
    // Nobody may be watching. Say on the phone that the turn needs them back.
    ntfyService
      .publish({
        title: 'NTAPI',
        message: 'The model kept looping in its reasoning and this turn was stopped.',
        priority: 4,
        tags: ['warning'],
        sessionKey: ntfySessionForPayload({ tabId }),
      })
      .catch(() => {});
  }

  abortLoopingTurn(tabId, tab).catch(() => {});
}

/** Stop the looping run the way Stop does, but keep it off the error banner. */
async function abortLoopingTurn(tabId, tab) {
  tab.paused = false;
  try { tab.handle.resume(); } catch {}
  tab.handle.abortHelpers?.();
  // A blocked ask_user would otherwise keep the turn alive after the stop.
  for (const [qid, pending] of questions) {
    if (pending.tabId !== tabId) continue;
    questions.delete(qid);
    pending.resolve(null);
  }
  tab.busy = false;
  tab.limitFailure = null;
  tab.turnDraft = null;
  // Recorded as our own stop, so the abort-shaped failure is not reported as a
  // provider stall (see reportTabError → isUserAbort).
  tab.userAbort = { seq: tab.promptSeq || 0, at: Date.now() };
  sendTab(tabId, 'agent:busy', { busy: false });
  try {
    await Promise.race([
      tab.handle.session.abort(),
      new Promise((resolve) => setTimeout(resolve, 4000).unref?.()),
    ]);
  } catch {}
  tab.loopAborting = false;
}

/**
 * Re-issue the job after a loop stop, hidden from the transcript.
 *
 * Same mechanism as `prompt:retry`: a custom message with `display: false` that
 * triggers a turn, so the continuation reaches the model without appearing as
 * something the person typed.
 */
async function continueAfterLoop(tabId, tab, attempt = 0) {
  const session = tab?.handle?.session;
  if (!session || typeof session.sendCustomMessage !== 'function') return;
  // `agent_settled` means idle, but a provider can report it a beat early.
  if (session.isStreaming) {
    if (attempt < 12) {
      setTimeout(() => continueAfterLoop(tabId, tab, attempt + 1).catch(() => {}), 250);
    }
    return;
  }
  tab.loopAborting = false;
  tab.loopNudges = (tab.loopNudges || 0) + 1;
  tab.promptSeq = (tab.promptSeq || 0) + 1;
  tab.limitFailure = null;
  tab.lastError = null;
  tab.turnDraft = { prompts: [], assistant: '', tools: [], done: false };
  tab.loopGuard = createLoopGuard();
  tab.textLoopGuard = null;
  tab.busy = true;
  sendTab(tabId, 'agent:busy', { busy: true });
  try {
    await session.sendCustomMessage(
      {
        customType: LOOP_BREAK_CUSTOM_TYPE,
        content: [{ type: 'text', text: LOOP_NUDGE_TEXT }],
        display: false,
      },
      { triggerTurn: true }
    );
  } catch {
    tab.busy = false;
    sendTab(tabId, 'agent:busy', { busy: false });
  }
}

/**
 * Never let a failed turn end with nothing on screen.
 *
 * `message_end` is the normal reporter, but it is not guaranteed to have the
 * last word: pi can decide to retry before the turn settles, and the abort this
 * process sends to cancel that retry rewrites the failure into a bare
 * "aborted". The window then flipped back to "พร้อมใช้งาน" with no banner and no
 * notice — the complaint from a session whose last three turns died on a
 * provider 429.
 *
 * So the settle path asks the source that cannot lose it: the agent's own
 * message list. A turn that ends on an error never reported for this prompt is
 * reported here.
 *
 * That list is not enough on its own. When pi schedules a retry it drops the
 * failed attempt from the projection, and the abort above is what ends the run —
 * so by settle time the list already looks like a normal turn. `turnFailure`
 * falls back to the limit this process wrote down before cancelling.
 */
function announceIfUnreported(tabId, tab, knownFailure) {
  const seq = tab.promptSeq || 0;
  if (tab.lastError?.seq === seq) return;
  const messages = tab.handle?.session?.agent?.state?.messages || [];
  const failure =
    knownFailure !== undefined
      ? knownFailure
      : turnFailure({ messages, limitFailure: tab.limitFailure, seq });
  if (!failure || !failure.text) return;
  reportTabError(tabId, failure.text);
}

/*
 * Put back a turn the session stopped carrying.
 *
 * When a run dies because the allowance is spent or the context overflowed, pi
 * persists the failed attempt and then drops it again: `_omitRecoveryAttempt()`
 * writes a `context_edit` with a null replacement for the assistant message and
 * its tool results, and the overflow compaction that follows replaces everything
 * before `firstKeptEntryId` with a summary. `session.messages` — the one source
 * the transcript is drawn from *and* the next request is built from — therefore
 * comes back without the question, without the half-written answer, or without
 * both. The reader watched those words stream in and then lose them, and the
 * model that runs next has nothing to take over from.
 *
 * The words only exist in this process at that point, so they are remembered
 * while they stream (`tab.turnDraft`) and, once the run settles, written back as
 * a displayed custom message. Writing it into the session — not just into the
 * window — is what lets the *next* model continue the work.
 *
 * Only what is actually gone is put back, so a turn that survived never shows up
 * twice, and a Stop or a take-back the user asked for is never undone.
 */
const RECOVERED_TURN_CUSTOM_TYPE = 'ntapi.interrupted-turn';

function continuationFile(sessionFile) {
  return sessionFile && `${sessionFile}.pending-turn.json`;
}

function savePendingTurn(tab) {
  const file = continuationFile(tab.handle.session.sessionFile);
  if (!file || !tab.pendingContinuation) return;
  try {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(tab.pendingContinuation), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  } catch (err) {
    console.warn('[continuation] Could not save pending turn:', err.message);
  }
}

function clearPendingTurn(tab) {
  clearTimeout(tab.continuationTimer);
  tab.pendingContinuation = null;
  const file = continuationFile(tab.handle.session.sessionFile);
  if (file) removePendingTurnFile(file);
}

function removePendingTurnFile(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    console.warn('[continuation] Could not remove pending turn:', err.message);
  }
}

function missingContinuationPrompts(pending, session) {
  const branch = session.sessionManager.getBranch();
  const anchor = pending?.anchor ? branch.findIndex((entry) => entry.id === pending.anchor) : -1;
  const stored = branch.slice(anchor + 1)
    .filter((entry) => entry.type === 'message' && entry.message.role === 'user')
    .map((entry) => searchKey(messageTextOf(entry.message)));
  return (pending?.prompts || []).filter((prompt) => {
    const index = stored.indexOf(searchKey(prompt));
    if (index < 0) return true;
    stored.splice(index, 1);
    return false;
  });
}

function restorePendingTurn(tabId, tab) {
  const session = tab.handle.session;
  const file = continuationFile(session.sessionFile);
  if (!file || !fs.existsSync(file)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.version !== 1 || !Array.isArray(saved.prompts) ||
        !saved.prompts.every((prompt) => typeof prompt === 'string') ||
        !Number.isFinite(saved.startedAt)) return;
    tab.pendingContinuation = saved;
    // The SDK may have saved its final answer just before the process exited.
    const last = session.sessionManager.getBranch().findLast((entry) => entry.type === 'message');
    if (last?.message?.role === 'assistant' && last.message.stopReason === 'stop' &&
        Date.parse(last.timestamp) >= saved.startedAt && last.id !== saved.anchor) {
      if (!missingContinuationPrompts(saved, session).length) {
        clearPendingTurn(tab);
        return;
      }
    }
    const model = session.model;
    if (saved.model && (saved.model.provider !== model?.provider || saved.model.id !== model?.id)) return;
    scheduleContinuation(tabId, tab);
  } catch (err) {
    console.warn('[continuation] Could not restore pending turn:', err.message);
  }
}

function scheduleContinuation(tabId, tab) {
  const pending = tab.pendingContinuation;
  if (!pending) return;
  const delay = Math.min(2_147_000_000, Math.max(500, (Number(pending.retryAt) || 0) - Date.now()));
  const seq = tab.promptSeq;
  clearTimeout(tab.continuationTimer);
  tab.continuationTimer = setTimeout(() => {
    if (tabs.get(tabId) !== tab || tab.pendingContinuation !== pending || tab.promptSeq !== seq ||
        tab.busy || tab.paused || tab.handle.session.isStreaming) return;
    void retryTurn(tabId, tab, true).catch((err) => reportTabError(tabId, err.message));
  }, delay);
}

/** Plain text of a stored message, whatever shape its content has. */
function messageTextOf(m) {
  const content = m?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}

/**
 * The opening words of a text, folded enough to survive whitespace rewrites.
 *
 * A `/skill:name …` prompt is the same message in two shapes: the draft keeps
 * what was typed, the session keeps it after pi wrapped the whole SKILL.md around
 * it. Keyed as they were, the two never matched — a finished clip turn was taken
 * for a lost one and the prompt was written back at the foot of the chat as a
 * second copy (2026-11-29). Both fold to the words after the command here, or to
 * `/skill:name` when there were none.
 */
function searchKey(text) {
  let s = String(text || '');
  const expanded = SKILL_BLOCK.exec(s);
  if (expanded) s = s.slice(expanded[0].length).trim() || `/skill:${expanded[1]}`;
  else {
    const typed = /^\s*(\/skill:[^\s]+)\s*([\s\S]*)$/.exec(s);
    if (typed) s = typed[2].trim() || typed[1];
  }
  return s
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 80);
}

/**
 * Decide, once the run is over, whether its words are still in the session.
 * A tick of delay first: the settle event fires while the SDK is still finishing
 * its own post-run work (compaction included), and reading the projection from
 * inside that emit would see the state it is about to replace.
 */
function scheduleTurnRecovery(tabId, tab, event, { completed = false } = {}) {
  const draft = tab?.turnDraft;
  if (!draft || draft.done) return;
  // A turn that ended with an answer of its own lost nothing: the reader has the
  // whole round, and writing the question back only shows it a second time. This
  // was reachable after a compaction — it rewrites the messages the `alreadyIn`
  // check searches, so a question folded into the summary looked lost and the
  // note landed right under a good answer (2026-12-14).
  if (completed) return;
  // A stop the user asked for is not a lost turn — and after a take-back the
  // message is meant to be gone.
  if (event?.aborted && tab.userAbort && tab.userAbort.seq === (tab.promptSeq || 0)) return;
  setTimeout(() => {
    if (tabs.get(tabId) !== tab || tab.turnDraft !== draft) return;
    recoverInterruptedTurn(tabId, tab).catch(() => {});
  }, 400);
}

async function recoverInterruptedTurn(tabId, tab) {
  const draft = tab?.turnDraft;
  const session = tab?.handle?.session;
  if (!draft || draft.done || !session) return;
  if (typeof session.sendCustomMessage !== 'function') return;
  if (session.isStreaming) {
    // A queued prompt has already started; give it room instead of writing into
    // the middle of a turn. Bounded, so a session that never idles cannot loop.
    draft.waits = (draft.waits || 0) + 1;
    if (draft.waits > 12) {
      // Twelve attempts is six seconds of a stream that should have gone idle.
      // Waiting longer was a silent loss: no note, no bubble, nothing to read.
      // pi queues a custom message, so the note is written anyway (2026-11-27).
    } else {
      setTimeout(() => {
        recoverInterruptedTurn(tabId, tab).catch(() => {});
      }, 500);
      return;
    }
  }

  const messages = session.messages || [];
  const userText = draft.prompts.join('\n\n').trim();
  // Text only, never the reasoning: a model that spends its whole output ceiling
  // on thinking writes no answer at all, and putting that reasoning back as the
  // reply made the next model carry the monologue on as if it were its own words
  // (2026-11-26).
  const partialText = (draft.assistant || '').trim();
  const userKey = searchKey(userText);
  const partialKey = searchKey(partialText);
  // Is this text already in the session? Only an exact match, or a longer copy of
  // the same words that starts with it (the provider can keep the whole block
  // while the stream was cut). A fragment appearing anywhere inside an older
  // message is not the same text: the Thai answer "ได้" matched an unrelated reply
  // and the real answer was dropped without a word, and the send "ต่อ" matched an
  // older "ต่อจากตรงนั้นเลย" so nothing was written back at all (2026-11-27).
  const alreadyIn = (role, key, allowPrefix) => {
    if (!key) return false;
    return messages.some((m) => {
      if (m.role !== role) return false;
      const stored = searchKey(messageTextOf(m));
      if (stored === key) return true;
      // The provider can keep a longer copy of the same words — it finished the
      // block before the allowance ran out — and that copy starts with what was
      // seen. A fragment found anywhere else inside an older message is not the
      // same text: "ได้" matched an unrelated reply and the real answer was dropped,
      // and the send "ต่อ" matched an older "ต่อจากตรงนั้นเลย" so nothing was written
      // back at all (2026-11-27). Eight characters is the shortest prefix worth
      // trusting; anything shorter is agreement by accident.
      return allowPrefix && key.length >= 8 && stored.startsWith(key);
    });
  };
  const userLost = Boolean(userKey) && !alreadyIn('user', userKey, false);
  const answerLost = Boolean(partialKey) && !alreadyIn('assistant', partialKey, true);

  draft.done = true;
  if (!userLost && !answerLost) return;

  const parts = [
    'A turn earlier in this conversation was cut short — the provider ran out of allowance, or the context overflowed — and the session dropped what it had already produced. It is restored here so the work can continue.',
  ];
  if (userLost) {
    // Two sends into one turn are two messages, not one paragraph: say so, so
    // the model does not read a blank line as a sentence break in one thought.
    parts.push(
      draft.prompts.length > 1
        ? `The user asked (${draft.prompts.length} separate messages in that turn):\n${userText}`
        : `The user asked:\n${userText}`
    );
  }
  if (answerLost) {
    parts.push(`The assistant had already written this (incomplete — cut off mid-stream):\n${partialText}`);
    if (draft.tools && draft.tools.length) parts.push(`Tools it had already run: ${draft.tools.join(', ')}`);
  }
  parts.push('Continue from that point instead of starting the task over.');

  try {
    await session.sendCustomMessage(
      {
        customType: RECOVERED_TURN_CUSTOM_TYPE,
        content: [{ type: 'text', text: parts.join('\n\n') }],
        display: true,
        // The window draws the two bubbles this turn stood for, not a note.
        details: {
          user: userLost ? userText : '',
          // One entry per prompt the user actually sent. The window draws one
          // bubble each, so a second send never looks like a second paragraph.
          userParts: userLost ? draft.prompts.map((p) => String(p).trim()).filter(Boolean) : [],
          assistant: answerLost ? partialText : '',
        },
      },
      { triggerTurn: false }
    );
  } catch {
    return;
  }
  sendTab(tabId, 'agent:recovered', {});
}

/*
 * A prompt that carried a picture is stored as text, not as an image block.
 *
 * free-pi's models take text only, so `prompt:send` writes each picture into the
 * chat attachment folder and appends two lines to what it hands the agent:
 *
 *   [Attached image saved to: C:\NTAPI\outputs\.ntapi-attachments\image-….png]
 *   The image is saved on disk. You cannot see images directly: call look_at_image…
 *
 * Those two lines are instructions for the agent, not words the user typed. On a
 * replay they were drawn as prose — so after switching chats away and back, a
 * message that had a picture in it showed the note instead of the picture, and
 * the person reading it was left looking at a file path where their image had
 * been. The note is stripped back out here and the saved path is returned beside
 * the text, so the window can draw the picture it still has on disk.
 */
const ATTACHED_IMAGE_NOTE = /^\[Attached image saved to:\s*([^\]\r\n]+)\]$/;
const ATTACHED_IMAGE_HINT =
  /^The image is saved on disk\. You cannot see images directly: call look_at_image with that path and a specific question to view it\.$/;

/**
 * Split a stored prompt into what the user typed and the pictures it attached.
 *
 * Only the exact lines this app writes are removed, and only whole lines: a
 * message that happens to mention "Attached image" in a sentence keeps it.
 */
function splitAttachmentNotes(raw) {
  const imagePaths = [];
  const filePaths = [];
  const kept = [];
  /*
   * Files get a block of their own (`prompt:send`): "[Attached file:" or
   * "[Attached files:", one "path (kind)" line per file — the last one closes
   * the bracket — then a paragraph of advice for the agent. Reloading a chat
   * drew all of it as the message, where the live bubble had shown a 📄 chip
   * (2026-11-29). The regexes live here so the function stands on its own.
   */
  const FILE_OPEN = /^\[Attached files?:$/;
  const FILE_HINT = /^These files are on disk and were not read into the conversation\./;
  const fileLine = (text) => {
    const m = /^(.*?) \(([^()]*)\)$/.exec(text);
    return (m ? m[1] : text).trim();
  };
  let inFiles = false;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (inFiles) {
      const closes = trimmed.endsWith(']');
      const entry = fileLine(closes ? trimmed.slice(0, -1) : trimmed);
      if (entry) filePaths.push(entry);
      if (closes) inFiles = false;
      continue;
    }
    if (FILE_OPEN.test(trimmed)) {
      inFiles = true;
      continue;
    }
    if (FILE_HINT.test(trimmed)) continue;
    const note = ATTACHED_IMAGE_NOTE.exec(trimmed);
    if (note) {
      imagePaths.push(note[1].trim());
      continue;
    }
    if (ATTACHED_IMAGE_HINT.test(trimmed)) continue;
    kept.push(line);
  }
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), imagePaths, filePaths };
}

/**
 * A `/skill:name …` prompt is stored after pi expands it: the whole SKILL.md is
 * prepended inside a `<skill name="…">…</skill>` block. That block is a briefing
 * for the model, not words the user typed — drawing it in the transcript, or
 * putting it back in the composer after undo, buried the real prompt under five
 * thousand characters. The name is kept so the command can be rebuilt on undo.
 */
const SKILL_BLOCK = /^<skill name="([^"\r\n]+)"[^>]*>[\s\S]*?<\/skill>\r?\n*/;

function splitSkillExpansion(raw) {
  const text = String(raw || '');
  const m = SKILL_BLOCK.exec(text);
  if (!m) return { text, skill: '' };
  return { text: text.slice(m[0].length).trim(), skill: m[1] };
}

function messagesForUi(messages) {
  const out = [];
  /*
   * A restored turn exists twice: once as the messages the user really sent and
   * once as the note that carries them. The transcript drew both, so the same two
   * sends appeared again at the foot of the chat as a second pair of bubbles
   * (2026-11-21). Anything already on screen is not drawn a second time, and the
   * note stays as the only copy of what was actually lost.
   */
  const seenUser = new Set();
  const seenAssistant = new Set();
  // What the real messages already hold, counted before the walk. A note can be
  // stored *before* the answer it carries — the provider writes the message a beat
  // after the turn settles — and reading these sets in order drew that answer
  // twice, the same reply with one of them marked "cut off" (2026-11-27).
  for (const m of messages || []) {
    if (!m) continue;
    const content = Array.isArray(m.content) ? m.content : [];
    const text =
      typeof m.content === 'string'
        ? m.content
        : content.filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (m.role === 'user') {
      const skill = splitSkillExpansion(text);
      // A bare `/skill:name` leaves no words, yet a restored note of it still
      // keys as the command: count it, or that note draws it a second time.
      const key = searchKey(splitAttachmentNotes(skill.text).text || (skill.skill ? `/skill:${skill.skill}` : ''));
      if (key) seenUser.add(key);
    } else if (m.role === 'assistant' && text) {
      seenAssistant.add(searchKey(text));
    }
  }
  for (const m of messages || []) {
    if (!m || m.role === 'system') continue;

    if (m.role === 'custom') {
      if (m.customType === 'ntapi.helper-report') {
        out.push({ kind: 'helper', ...(m.details || {}), ts: m.timestamp });
        continue;
      }
      // A turn put back after a limit or an overflow dropped it. Drawn as the two
      // bubbles it stood for, so the reader gets back exactly the words they
      // watched stream in.
      if (m.customType === RECOVERED_TURN_CUSTOM_TYPE) {
        const details = m.details || {};
        const userParts = Array.isArray(details.userParts)
          ? details.userParts.filter((part) => typeof part === 'string' && part.trim())
          : [];
        if (userParts.length > 1) {
          // The user sent these one after another; put each back as its own
          // message instead of gluing them into a single bubble separated by a
          // blank line.
          for (const part of userParts) {
            // The attachment note and the skill briefing are not the message: the
            // real bubble has them stripped, and the note carries the path the
            // person never typed. Keeping it drew the same prompt twice, once with
            // a raw file path in it (2026-11-27).
            const text = splitAttachmentNotes(splitSkillExpansion(part).text).text.trim();
            const key = searchKey(text);
            if (key && seenUser.has(key)) continue;
            if (key) seenUser.add(key);
            out.push({ kind: 'user', text, images: [], ts: m.timestamp });
          }
        } else if (details.user) {
          const text = splitAttachmentNotes(splitSkillExpansion(details.user).text).text.trim();
          const key = searchKey(text);
          if (key && !seenUser.has(key)) {
            seenUser.add(key);
            out.push({ kind: 'user', text, images: [], ts: m.timestamp });
          }
        }
        if (details.assistant) {
          const key = searchKey(details.assistant);
          // Exact, or a longer copy of the same answer: the note keeps the part that
          // was on screen and the message keeps the rest of it.
          const copy =
            Boolean(key) &&
            (seenAssistant.has(key) ||
              (key.length >= 8 && [...seenAssistant].some((other) => other.startsWith(key))));
          if (!copy) {
            if (key) seenAssistant.add(key);
            out.push({
              kind: 'assistant',
              text: details.assistant,
              thinking: '',
              tools: [],
              ts: m.timestamp,
              // The window draws this answer as cut off — it is not a finished turn.
              recovered: true,
            });
          }
        }
      }
      continue;
    }

    // Where a compaction happened. Everything above it was summarised: still on
    // screen, no longer sent to the model.
    if (m.role === 'compactionSummary') {
      out.push({
        kind: 'compaction',
        summary: typeof m.summary === 'string' ? m.summary : '',
        tokensBefore: Number(m.tokensBefore) || null,
        ts: m.timestamp,
      });
      continue;
    }

    if (m.role === 'user') {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
      const text = parts.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const images = parts
        .filter((c) => c.type === 'image')
        .map((c) => ({ dataUri: `data:${c.mimeType};base64,${c.data}`, mimeType: c.mimeType }));
      // The skill expansion and the attachment note are not part of the message:
      // one is a briefing for the model, the other the path to a file still on
      // disk. Both are removed here so the bubble shows what the user typed.
      const skill = splitSkillExpansion(text);
      const split = splitAttachmentNotes(skill.text);
      if (split.text || images.length || split.imagePaths.length || (split.filePaths || []).length || skill.skill) {
        if (split.text) seenUser.add(searchKey(split.text));
        out.push({
          kind: 'user',
          // The command itself is the only text when `/skill:name` had no words
          // after it; with arguments the reader sees just those words.
          text: split.text || (skill.skill ? `/skill:${skill.skill}` : ''),
          skill: skill.skill || undefined,
          images,
          imagePaths: split.imagePaths,
          filePaths: split.filePaths || [],
          ts: m.timestamp,
        });
      }
      continue;
    }

    if (m.role === 'assistant') {
      const content = Array.isArray(m.content) ? m.content : [];
      const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('');
      const thinking = content.filter((c) => c.type === 'thinking').map((c) => c.thinking).join('');
      const tools = content
        .filter((c) => c.type === 'toolCall')
        .map((c) => ({ id: c.id, name: c.name, args: c.arguments }));
      if (text || thinking || tools.length) {
        if (text) seenAssistant.add(searchKey(text));
        /*
         * Two shapes mean the turn never finished, and both have to survive the
         * repaint so the window can offer a way to carry on (2026-11-26):
         * `aborted` — an answer the app closed on, stored mid-sentence; and
         * `toolUse` — an answer still waiting for a tool whose result never came
         * (pause pressed while a tool ran, then the window closed).
         */
        out.push({
          kind: 'assistant',
          text,
          thinking,
          tools,
          ts: m.timestamp,
          // The model that actually wrote this reply, as the session recorded it.
          // The label shows this, not whichever model is picked now, so a reply
          // written before a model switch keeps the name of the model that wrote it.
          model: m.provider && m.model ? { provider: m.provider, id: m.model } : null,
          // The provider's own numbers for this request, when it reported any.
          // Folded onto the whole turn by `foldTurnTokens` before this returns.
          usage: tokenFields(m.usage),
          unfinished: m.stopReason === 'aborted' || m.stopReason === 'toolUse',
        });
      } else if (m.stopReason === 'error') {
        // A failed turn has no content at all. Without this the transcript just
        // shows the user's message and then nothing, which looks like a hang.
        out.push({
          kind: 'error',
          text: friendlyProviderError(m.errorMessage, { provider: m.provider }).text,
          // Survives the repaint that the live banner does not: a spent allowance
          // keeps its Retry button when the chat is switched away and back, so the
          // way to continue is still there after looking at something else.
          limit: isLimitError({ text: m.errorMessage }),
          upgrade: isUpgradeRequiredText(m.errorMessage),
          ts: m.timestamp,
        });
      }
      continue;
    }

    if (m.role === 'toolResult') {
      const text = (withoutTodoReminder(m.content) || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      // Keep the file diff available after a restart so the transcript can show
      // "what changed", not just the tool's text output.
      const details = m.details || {};
      const diff =
        typeof details.diff === 'string'
          ? parseUnifiedDiff(details.diff, details.path || m.path || '')
          : null;
      out.push({
        kind: 'tool',
        id: m.toolCallId,
        name: m.toolName,
        text,
        isError: Boolean(m.isError),
        durationMs: m.durationMs,
        diff,
        ts: m.timestamp,
      });
    }
  }
  return foldTurnTokens(out);
}

function tabSummary(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) return null;
  const s = tab.handle.session;
  return {
    tabId,
    cwd: tab.cwd,
    sessionId: s.sessionId,
    sessionFile: s.sessionFile,
    name: s.sessionName || tab.fallbackName || null,
    model: s.model ? { provider: s.model.provider, id: s.model.id, name: s.model.name } : null,
    busy: tab.busy,
    guest: Boolean(tab.handle.auth?.guest),
  };
}

/**
 * Where the running turn starts in the drawn messages, or null when idle.
 *
 * A turn begins right after the user's message that started it, and that is the
 * one boundary a stored session really records — so it is also the boundary the
 * transcript must use. `isStreaming` is the honest signal for "a turn is still
 * running": `busy` is set the moment a prompt is accepted, before the agent has
 * produced anything to draw.
 */
function liveTurnStartIndex(messages, tab) {
  let streaming = false;
  try {
    streaming = Boolean(tab.handle.session.isStreaming);
  } catch {}
  if (!streaming && !tab.busy) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i] && messages[i].kind === 'user') return i + 1;
  }
  return 0;
}

/*
 * The agent's reaction under the user message that started its turn. The newest user
 * message in the session is that turn, because the prompt is in the session before the
 * answer streams. Stored under the session file and the message's own time, so a
 * reload draws it again. A chat with no session file yet is shown live but not kept.
 */
function reactToTurn(tabId, emoji) {
  const tab = tabs.get(tabId);
  const session = tab && tab.handle && tab.handle.session;
  if (!session) return { ok: false, reason: 'This chat is not running.' };
  if (!isReaction(emoji)) return { ok: false, reason: `Use one of these: ${REACTIONS.join(' ')}` };
  const turn = [...(session.messages || [])]
    .reverse()
    .find((m) => m && m.role === 'user' && Number.isFinite(Number(m.timestamp)));
  if (!turn) return { ok: false, reason: 'There is no user message to react to yet.' };
  const ts = Number(turn.timestamp);
  const saved = session.sessionFile ? writeReaction(REACTIONS_FILE, session.sessionFile, ts, emoji) : false;
  sendTab(tabId, 'agent:reaction', { emoji, ts });
  return { ok: true, saved };
}

/**
 * The whole stored chat, as the transcript draws it. tabState sends only its
 * newest window; session:history-range sends the older chunks on request.
 */
function tabMessages(tab) {
  // What a compaction summarised is still drawn, above the line, so the reader
  // can scroll back to it. Only `session.messages` goes to the model; this part
  // is read from the session file and costs no tokens. Separate passes, so the
  // dedupe inside messagesForUi never hides a new message behind an old one.
  const archived = safeCall(
    () => messagesBeforeCompaction(tab.handle.session.sessionManager.getBranch()),
    []
  );
  const archivedUi = messagesForUi(archived).map((m) => ({ ...m, archived: true }));
  const messages = [
    ...archivedUi,
    ...messagesForUi(tab.handle.session.messages),
  ];
  // A failed attempt that pi dropped from its projection still has to be visible
  // after a repaint: `messagesForUi` reads that same projection, so without this
  // the turn redraws as "user asked, nothing came back". Only the last failure of
  // the current prompt is added, and only while the turn did not recover — a
  // successful reply below it means the story already ended well.
  // The agent's reactions, put back on the user messages they belong to. The store is
  // one small file, read per draw, so a reload shows what the turn already got.
  if (tab.handle.session.sessionFile) {
    const reactions = readReactions(REACTIONS_FILE);
    for (const m of messages) {
      if (m && m.kind === 'user' && Number.isFinite(Number(m.ts))) {
        const emoji = reactionFor(reactions, tab.handle.session.sessionFile, Number(m.ts));
        if (emoji) m.reaction = emoji;
      }
    }
  }
  const failure = turnFailure({
    messages: tab.handle.session.messages,
    limitFailure: tab.limitFailure,
    seq: tab.promptSeq || 0,
  });
  const lastDrawn = messages[messages.length - 1];
  // A recovered answer is a *cut-off* answer: the reason it stopped still belongs
  // under it, so it cannot count as "the story already ended well".
  const alreadyShown =
    lastDrawn && (lastDrawn.kind === 'error' || (lastDrawn.kind === 'assistant' && !lastDrawn.recovered));
  if (failure && failure.text && !alreadyShown) {
    messages.push({
      kind: 'error',
      text: friendlyProviderError(failure.text, { provider: failure.provider }).text,
      limit: isLimitError({ text: failure.text }),
      upgrade: isUpgradeRequiredText(failure.text),
      ts: Date.now(),
    });
  }
  return { messages, archivedCount: archivedUi.length };
}

function tabState(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) return null;
  const { messages, archivedCount } = tabMessages(tab);
  // Only the newest window crosses IPC. The renderer asks for older chunks as the
  // reader scrolls up, so a long chat no longer costs its whole history on open.
  const windowFrom = historyWindowStart(messages, HISTORY_WINDOW);
  return {
    ...tabSummary(tabId),
    models: tab.handle.modelList,
    messages: messages.slice(windowFrom),
    messagesFrom: windowFrom,
    messagesTotal: messages.length,
    archivedCount,
    // The sidebar count and the chat's name need the whole chat, not the window.
    userCount: messages.filter((m) => m && m.kind === 'user').length,
    firstUserText: (messages.find((m) => m && m.kind === 'user' && m.text) || {}).text || '',
    // Where the running turn begins in `messages` (absolute index), or null when nothing is
    // running. The renderer draws one bubble per turn, so this is the only way it
    // can tell which bubble the next tool card belongs to. Without it a repaint
    // in the middle of a turn adopted the finished reply above, appended this
    // turn's cards into it, and the transcript showed an old answer with one
    // doubled tool count over it until something rebuilt the view.
    liveTurnStart: liveTurnStartIndex(messages, tab),
    stats: safeCall(() => tab.handle.stats(), null),
    todos: safeCall(() => tab.handle.todoItems(), []),
    thinking: safeCall(() => tab.handle.thinking(), null),
    tools: safeCall(() => tab.handle.toolNames(), []),
    changes: tab.changes || [],
    // What this conversation has spent so far. Computed here, from the same
    // messages the transcript is drawn from, so a compaction resets it: the
    // numbers describe the conversation that is running, not the session file.
    usage: safeCall(() => usageTotals(tab.handle.session.messages, { free: tabIsFreePi(tab) }), null),
    // A resumed chat can point at a model this account no longer has.
    modelFallback: safeCall(() => tab.handle.modelFallback, null),
    // What was typed and never sent, so switching chats and restarting the app
    // both bring the half-written message back with its own conversation.
    draft: draftsByFile.get(draftKey(tab)) || '',
  };
}

/** Ads and the usage meter belong to FreePi models only. */
function tabIsFreePi(tab) {
  const provider = tab?.handle?.session?.model?.provider || '';
  return provider === 'free-pi' || provider === 'free-pi-defense';
}

/** Read optional handle data without letting one failure blank the whole state. */
function safeCall(fn, fallback) {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
}

/** Wire a tab's session events into targeted IPC messages. */
function subscribeTab(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) return;

  tab.handle.session.subscribe(async (event) => {
    switch (event.type) {
      case 'agent_start':
        tab.busy = true;
        sendTab(tabId, 'agent:busy', { busy: true });
        break;

      // A new turn begins after any mid-run steer has been delivered. The
      // renderer uses this boundary to start the reply below the user's
      // mid-run message instead of growing it in above.
      case 'turn_start':
        sendTab(tabId, 'agent:turnStart', {});
        break;

      case 'agent_settled': {
        mirrorChatHistory(tab);
        tab.busy = false;
        sendTab(tabId, 'agent:busy', { busy: false });
        /*
         * A turn can end without finishing its work: the allowance ran out, the
         * provider errored, or the user pressed Stop. The window has to know
         * that, because the queue it holds was waiting for the turn to *finish*.
         * Sending the next message into a half-done task is exactly how a model
         * switched in afterwards started a second job while the first was still
         * open.
         *
         * The failure is worked out here, once, and handed to
         * `announceIfUnreported` too: it reads the same source, and pi may rewrite
         * the message list between two reads of it.
         */
        const settledMessages = tab.handle?.session?.agent?.state?.messages || [];
        let failure = turnFailure({
          messages: settledMessages,
          limitFailure: tab.limitFailure,
          seq: tab.promptSeq || 0,
        });
        // An attempt that failed and was then dropped by pi's retry logic: if no
        // answer came after it, the turn failed for that reason.
        const pendingError = tab.pendingTurnError;
        tab.pendingTurnError = null;
        if (!failure && pendingError && pendingError.seq === (tab.promptSeq || 0) && pendingError.text) {
          const last = settledMessages[settledMessages.length - 1];
          const answered =
            last && last.role === 'assistant' && last.stopReason !== 'error' && last.stopReason !== 'aborted';
          if (!answered) failure = { text: pendingError.text, provider: pendingError.provider, model: null };
        }
        // An abort is normally the user pressing Stop, and nothing should be
        // re-sent after that. The exception is the abort *this* process sends to
        // stop pi retrying a spent free route — that turn still has to say why it
        // ended, or the window goes silent and the app looks broken.
        const ownAbort =
          Boolean(event.aborted) && tab.limitFailure && tab.limitFailure.seq === (tab.promptSeq || 0);
        // The reason goes out before the settle, so the red line lands under the
        // last words of the turn and the window never shows "finished" first.
        if (!event.aborted || ownAbort) {
          announceIfUnreported(tabId, tab, failure);
        }
        const lastMessage = settledMessages[settledMessages.length - 1];
        // Only the *last* assistant message decides: an empty one mid-turn is
        // just a step on the way to a tool call.
        const emptyReply =
          lastMessage?.role === 'assistant' && lastMessage.stopReason === 'stop' && isDeadEndReply(lastMessage);
        const truncated = lastMessage?.role === 'assistant' && lastMessage.stopReason === 'length';
        const completed =
          lastMessage?.role === 'assistant' && lastMessage.stopReason === 'stop' && !emptyReply;
        const unfinished = Boolean(event.aborted || failure || !completed);
        const pending = tab.pendingContinuation;
        if (pending && !unfinished) clearPendingTurn(tab);
        if (pending && unfinished && !tab.pendingLoopNudge && !tab.loopAborting) {
          const text = failure?.text || '';
          const throttle = isTransientThrottle({ text });
          const overflow = /context.length|context.window|context.limit|input.{0,40}too (?:long|large)/i.test(text);
          const transient = /network|fetch failed|connection|timed? ?out|socket hang up|temporar|overloaded|\b50[234]\b/i.test(text);
          if ((pending.retries || 0) < 1 && (event.aborted && !ownAbort || truncated || emptyReply || throttle || transient || overflow)) {
            pending.compactBeforeRetry = overflow;
            pending.retries = (pending.retries || 0) + 1;
            const wait = text.match(/(?:retry|try again) in\s+([\d.]+)\s*(ms|s|m)/i);
            const unitMs = { ms: 1, s: 1000, m: 60_000 };
            const delay = throttle ? Math.max(30_000, (Number(wait?.[1]) || 0) * (unitMs[wait?.[2].toLowerCase()] || 0) + 1000) : 650;
            pending.retryAt = Date.now() + Math.min(delay, 2_147_000_000);
            savePendingTurn(tab);
            scheduleContinuation(tabId, tab);
          } else if (emptyReply) {
            // Retried once already and it came back empty again: stop pretending
            // the turn finished, and say why in the window.
            announceEmptyReply(tabId);
          }
        }
        settleTab(tabId, {
          aborted: Boolean(event.aborted),
          failed: Boolean(failure?.text || truncated || emptyReply || (pending && unfinished && !event.aborted)),
        });
        scheduleTurnRecovery(tabId, tab, event, { completed });
        // The loop guard stopped this run and asked to carry on: the turn is
        // idle now, so re-issue the job with a "break the loop" instruction.
        if (tab.pendingLoopNudge) {
          tab.pendingLoopNudge = false;
          continueAfterLoop(tabId, tab);
        }
        break;
      }

      case 'message_update': {
        const e = event.assistantMessageEvent;
        if (!e) break;
        if (e.type === 'text_delta') {
          // Kept for the same reason as the user's words: a spent allowance can
          // take this text off the session (see recoverInterruptedTurn).
          //
          // One turn holds several assistant messages — text, a tool call, more
          // text — and gluing them into one buffer made the recovery guard look
          // for an opening none of the stored messages has. It then put an answer
          // that was in the session back anyway, and the window drew the same
          // reply twice (2026-11-27). A new block starts a new buffer; the last
          // one is what was on screen when the run died.
          if (tab.turnDraft && !tab.turnDraft.done) {
            if (tab.turnDraft.segmentDone) {
              tab.turnDraft.assistant = '';
              tab.turnDraft.segmentDone = false;
            }
            tab.turnDraft.assistant += e.delta;
            const now = Date.now();
            if (tab.pendingContinuation && now - (tab.lastContinuationSave || 0) >= 1000) {
              tab.lastContinuationSave = now;
              tab.pendingContinuation.partial = tab.turnDraft.assistant.slice(-8000);
              savePendingTurn(tab);
            }
          }
          sendTab(tabId, 'agent:delta', { channel: 'text', delta: e.delta });
          // The answer loops too, not only the reasoning: the same sentence over
          // and over with no tool call and no end (2026-11-27 — a model kept
          // repeating "(จบรอบคิด) ส่ง tool call เดี๋ยวนี้" until Stop was pressed).
          // Its own guard, because long healthy text is not a long reasoning pass.
          if (!tab.textLoopGuard) tab.textLoopGuard = createLoopGuard();
          if (!tab.loopAborting && tab.textLoopGuard.push(e.delta)) handleThinkingLoop(tabId, tab);
        } else if (e.type === 'thinking_delta') {
          sendTab(tabId, 'agent:delta', { channel: 'thinking', delta: e.delta });
          // Watch the reasoning as it arrives: a model stuck repeating itself
          // never ends the turn, so it is stopped here instead of by the person.
          if (!tab.loopGuard) tab.loopGuard = createLoopGuard();
          if (!tab.loopAborting && tab.loopGuard.push(e.delta)) handleThinkingLoop(tabId, tab);
        } else if (e.type === 'text_end') {
          if (tab.turnDraft && !tab.turnDraft.done) tab.turnDraft.segmentDone = true;
          if (tab.pendingContinuation && e.content) {
            tab.pendingContinuation.partial = e.content.slice(-8000);
            savePendingTurn(tab);
          }
          sendTab(tabId, 'agent:textEnd', { text: e.content });
        }
        break;
      }

      case 'tool_execution_start': {
        if (String(event.toolName || '').startsWith('browser_')) lastBrowserTabId = tabId;
        // Snapshot the target file so we can show a diff when the tool finishes.
        const rawPath = fileToolTarget(event.toolName, event.args);
        const snapPath = rawPath
          ? path.isAbsolute(rawPath)
            ? rawPath
            : path.join(tab.cwd, rawPath)
          : null;
        if (snapPath) {
          let before = '';
          let existed = true;
          try {
            before = await fs.promises.readFile(snapPath, 'utf8');
          } catch {
            // New file — remember that it did not exist.
            existed = false;
          }
          editSnapshots.set(event.toolCallId, { path: snapPath, before });
          // Keep the first version the agent saw, so the review panel can undo
          // every change this tab made, not just the last edit.
          if (!tab.fileBackup.has(snapPath)) {
            tab.fileBackup.set(snapPath, { before, existed });
          }
        }
        sendTab(tabId, 'agent:toolStart', {
          id: event.toolCallId,
          name: event.toolName,
          args: event.args,
        });
        break;
      }

      case 'tool_execution_update':
        sendTab(tabId, 'agent:toolUpdate', {
          id: event.toolCallId,
          name: event.toolName,
          partial: sanitizeToolPayload(event.partialResult),
        });
        break;

      case 'tool_execution_end': {
        const snap = editSnapshots.get(event.toolCallId);
        editSnapshots.delete(event.toolCallId);
        let diff = null;

        // pi's own edit tool already returns a ready-made unified patch in
        // `details.diff` — prefer it, since it handles fuzzy matching.
        const details = event.result?.details;
        const ownDiff = typeof details?.diff === 'string' ? details.diff : null;
        if (ownDiff && !event.isError) {
          diff = parseUnifiedDiff(ownDiff, snap?.path || details?.path || '');
        }

        if (!diff && snap && !event.isError) {
          try {
            const after = await fs.promises.readFile(snap.path, 'utf8');
            const d = diffLines(snap.before, after);
            if (d.added || d.removed) {
              diff = {
                path: snap.path,
                file: path.basename(snap.path),
                added: d.added,
                removed: d.removed,
                hunks: d.hunks,
                truncated: d.truncated,
              };
            }
          } catch {}
        }

        if (diff?.path) recordChange(tab, diff);
        // Named in a recovered turn, so the next model knows what already ran.
        if (tab.turnDraft && !tab.turnDraft.done && tab.turnDraft.tools.length < 20) {
          tab.turnDraft.tools.push(event.toolName);
        }

        sendTab(tabId, 'agent:toolEnd', {
          id: event.toolCallId,
          name: event.toolName,
          result: sanitizeToolPayload(
            event.result && Array.isArray(event.result.content)
              ? { ...event.result, content: withoutTodoReminder(event.result.content) }
              : event.result
          ),
          isError: Boolean(event.isError),
          durationMs: event.durationMs,
          diff,
        });
        break;
      }

      case 'message_end': {
        const m = event.message;
        // The SDK writes the entry after this event: copy the transcript once it is on disk.
        setImmediate(() => {
          if (tabs.get(tabId) === tab) mirrorChatHistory(tab);
        });
        if (m?.role === 'user' && tab.pendingContinuation && !tab.continuationTabPersisted) {
          // The SDK writes the user message after this event, creating the session file.
          queueMicrotask(() => {
            if (tabs.get(tabId) !== tab || !fs.existsSync(tab.handle.session.sessionFile)) return;
            tab.continuationTabPersisted = true;
            persistTabs();
          });
        }
        if (m?.role === 'assistant' && m.stopReason === 'error') {
          // A spent allowance is worth remembering even when the sentence pi ends
          // up reporting is not the one it started with: the abort below rewrites
          // the failure to "aborted", and "aborted" is on the list of errors that
          // are never a limit. Without this copy the turn ends in silence.
          if (isLimitError({ text: m.errorMessage })) {
            tab.limitFailure = {
              seq: tab.promptSeq || 0,
              text: m.errorMessage || '',
              provider: m.provider || null,
              model: m.model || m.responseModel || null,
            };
          }
          // Not reported yet: pi may still retry this attempt, and a red banner
          // followed by the retried answer streaming in under it is exactly the
          // "text appears after the error" bug. The settle decides (see below).
          tab.pendingTurnError = { seq: tab.promptSeq || 0, text: m.errorMessage || '', provider: m.provider || null };
        } else if (m?.role === 'assistant' && m.stopReason === 'length') {
          // A reasoning model can spend the whole output cap thinking and return
          // no answer at all. Without a notice the window just goes quiet, which
          // reads as a hang rather than a truncated turn.
          const answered = (m.content || []).some((c) => c.type === 'text' && c.text.trim());
          if (!answered) announceEmptyAnswer(tabId);
        }
        break;
      }

      case 'auto_retry_start': {
        // The retry streams the answer again from the start. Keeping the aborted
        // attempt's text would show it twice in the recovered turn.
        if (tab.turnDraft && !tab.turnDraft.done) tab.turnDraft.assistant = '';
        // pi treats a 429 as a throttle and re-asks the same model with backoff.
        // A spent free allowance will not come back in two seconds, so skip the
        // wait and let the turn end on the failure `message_end` already reported.
        // Nothing is switched behind the user's back: the model they picked stays
        // picked, and the banner says the allowance is gone.
        //
        // The abort has to land on the next microtask: this event fires *before*
        // pi creates the abort controller. Only a route that is *spent* gets that
        // treatment. A per-minute 429 ("Limit: 10 … try again in 21s") is
        // precisely what the backoff is for: cancelling it ended the turn for a
        // limit that had cleared by the time the next attempt could run — and the
        // abort hid the reason, so the window said "พร้อมใช้งาน" with no warning.
        if (
          isLimitError({ text: event.errorMessage }) &&
          !isTransientThrottle({ text: event.errorMessage })
        ) {
          const session = tab.handle.session;
          // Record the reason before aborting: the abort is ours, and it hides the
          // 429 that caused it. The settle path and a repainted transcript read
          // this copy, because pi has already dropped the failed attempt from its
          // own projection by the time they run.
          const current = tab.handle?.session?.model || null;
          tab.limitFailure = {
            seq: tab.promptSeq || 0,
            text: event.errorMessage || '',
            provider: current?.provider || null,
            model: current?.id || null,
          };
          const stop = () => {
            try {
              session?.abortRetry?.();
            } catch {}
          };
          stop();
          queueMicrotask(stop);
          break;
        }
        // pi hands back the raw body (`503: {"message":...}`). Run it through the
        // same wording the error banner uses, so the notice reads like a sentence
        // instead of a crash dump — and the reader is not shown JSON twice.
        const retryError = friendlyProviderError(event.errorMessage, {
          provider: tab?.handle?.session?.model?.provider,
        }).text;
        sendTab(tabId, 'agent:notice', {
          text: `Retrying (${event.attempt}/${event.maxAttempts}): ${retryError}`,
          key: 'notice.retrying',
          params: {
            attempt: event.attempt,
            max: event.maxAttempts,
            error: retryError,
          },
        });
        break;
      }

      case 'compaction_start':
        // The bar that says "compacting" has to outlive the work it describes.
        // It used to be shown by the renderer with its five-second default, so it
        // faded out while the summary was still being written and the person
        // believed the chat had already been compacted.
        sendTab(tabId, 'agent:compaction', { running: true });
        sendTab(tabId, 'agent:notice', { text: 'Compacting conversation…', key: 'notice.compacting' });
        break;

      // Only the end of the work is allowed to take the bar away.
      case 'compaction_end':
        sendTab(tabId, 'agent:compaction', { running: false, aborted: Boolean(event.aborted) });
        // An automatic compaction (overflow, or prefs) has no command to repaint
        // after it: send the history so the line marking it appears (2026-11-28).
        if (!event.aborted) {
          setTimeout(() => {
            if (tabs.has(tabId)) sendTab(tabId, 'agent:history', { state: tabState(tabId) });
          }, 0);
        }
        break;

      case 'session_info_changed':
        sendTab(tabId, 'session:name', { name: event.name || null });
        break;

      default:
        break;
    }
  });
}

async function attachTab(tabId, manager, cwd) {
  await loadSdk();
  const existing = tabs.get(tabId);
  if (existing) {
    try {
      existing.handle.dispose();
    } catch {}
    tabs.delete(tabId);
  }

  // The provider keeps the version header it was registered with, so the
  // backend's current minimum has to be in before the session is built.
  // Bounded by the fetch's own 4 s timeout.
  await clientVersionReady;
  const bridgeStarted = Date.now();
  const handle = await bridge.createNtapiSession({
    cwd,
    sessionManager: manager,
    sdk,
    log: (line) => sendTab(tabId, 'app:log', { text: line }),
    requestApproval: (req) => askApproval(tabId, req),
    browserBridge,
    systemBridge,
    /**
     * Looking at a picture without paying for it: `mode` says where it goes and
     * `describe` runs the local model. The app owns both, so the tool never
     * reaches a key or a model name by itself.
     */
    localVision: {
      mode: () => visionMode(),
      status: () => llamaCpp.status(),
      start: () => llamaCpp.start(),
      describe: (input) => llamaCpp.describeImage(input),
    },
    // The same server, offered as a chat model: the picker gets one row while it
    // runs and no row when it does not, so a stopped model is never selectable.
    // `running`, not just `port`: during the 25 s load the port exists and would
    // give the picker a row nothing could answer yet.
    localChat: {
      port: () => {
        const s = llamaCpp.status();
        return s.running ? s.port : null;
      },
    },
    // The agent can put a line on the user's phone through the room the panel
    // already holds — no room name, server or token crosses the tool call.
    // Bound to this chat's own room: the panel's "active" room is whichever chat
    // is on screen, and an agent working in a background chat used to publish
    // into that one instead of its own.
    ntfy: {
      publish: (payload) =>
        ntfyService.publish({
          ...payload,
          sessionKey: ntfyKeyFor(tabId),
          // Tagged as ours, so the copy the stream hands back is never run as a command.
          tags: [...new Set([...(Array.isArray(payload?.tags) ? payload.tags : []), 'ntapi-agent'])],
        }),
    },
    downloadsDir: resolveFolder('downloads', cwd),
    // One ad per turn is what unlocks free completions. Keep the last one so
    // switching tabs does not blank the banner while the ad is still live.
    onAd: (ad) => {
      // Only the fields the window draws: the impression URL carries a signed
      // token and has no business in the renderer.
      const shown = { ad_id: ad.ad_id, creative: ad.creative, click_url: ad.click_url };
      const current = tabs.get(tabId);
      if (current) {
        current.ad = shown;
        current.adAt = Date.now();
      }
      sendTab(tabId, 'ads:show', { ad: shown });
    },
    // Skills come from the app data root, so a portable copy carries its own
    // skills and never touches ~/.agents on someone else's machine.
    skillsAgentDir: DATA_ROOT,
    // MCP is opt-in and its config lives at <DATA_ROOT>/mcp.json, easy to find.
    mcpEnabled: Boolean(readPrefs().mcpEnabled),
    mcpConfigDir: DATA_ROOT,
    // Provider catalogs live on disk for ten minutes, so a relaunch opens the
    // chat on the model list it already knows instead of asking six providers
    // again before the window can draw.
    catalogCachePath: path.join(DATA_ROOT, 'catalogs.json'),
    userProfile: () => userProfile.readProfile(profilePath()),
    extraSkillPaths: (() => {
      // Every existing root, plus the folder that holds each skill the palette
      // found. The SDK only looks one level into a root, so a skill that lives in
      // a pack (`skills/<pack>/<name>/SKILL.md`) would show up in `/skill` and
      // still be invisible to the model — adding its parent folder fixes that
      // without moving the user's files around.
      const roots = skillRoots(cwd).filter((dir) => {
        try {
          return fs.statSync(dir).isDirectory();
        } catch {
          return false;
        }
      });
      const seen = new Set(roots);
      for (const skill of scanSkills(roots)) {
        const container = path.dirname(path.dirname(skill.path));
        if (!seen.has(container)) {
          seen.add(container);
          roots.push(container);
        }
      }
      return roots;
    })(),
    // A chat with its own folder asks before it goes anywhere else.
    chatGuard: chatFolder.isManagedChatFolder(cwd) ? outsideGate(tabId, cwd) : null,
    // The helper agent: its row in the chat, and its edits in the review panel.
    onHelper: (state) => sendTab(tabId, 'agent:helper', state),
    trackHelperFile: (toolName, args) => trackHelperFile(tabId, toolName, args),
    // Live checklist the model keeps for multi-step work.
    onTodo: (items) => sendTab(tabId, 'agent:todos', { items }),
    // The agent may ask a question instead of guessing; the window answers it.
    askUser: (q) => askUserDialog(tabId, q),
    // Other open tabs of this app: the agent can list them and message one.
    agentPeers: {
      list: () => peersFor(tabId),
      send: (toTabId, text) => deliverPeerMessage(tabId, toTabId, text),
    },
    // The agent's one reaction under the message that started its turn (chat_react).
    chatReaction: { react: (emoji) => reactToTurn(tabId, emoji) },
    thinkingLevel: readPrefs().thinkingLevel || 'off',
    // Auto-compaction stays off unless prefs.json asks for it. Read once per tab.
    compaction: readCompactionPrefs(),
    // Live, so a provider ticked or unticked in Settings applies to the next call.
    askModelAllowed: () => readAskModelPrefs(),
    // The helper set in the picker, read on every question.
    helperChosen: () => readPrefs().helperPick || null,
    probeStore: modelProbeStore,
    // A saved, readable key registers Coarena in this same session. A key that
    // cannot be decrypted is treated as absent rather than failing the tab.
    coarenaKey: coarenaKeys.read(),
    // What a past 402 taught us about Coarena's free tier. Its catalog prices
    // every route at zero, so this list is the only thing keeping the picker
    // from calling a Claude route free.
    coarenaFreeTier: Array.isArray(readPrefs().coarenaFreeTier) ? readPrefs().coarenaFreeTier : null,
    // Provider folders the model picker was left closed, so a folded Coarena
    // stays folded after a restart.
    collapsedProviders: Array.isArray(readPrefs().collapsedProviders) ? readPrefs().collapsedProviders : null,
    // Zro's key works the same way; its catalog is static and DeepSeek-only.
    zroKey: zroKeys.read(),
    // NVIDIA's catalog is text-only and re-resolved against /v1/models.
    nvidiaKey: nvidiaKeys.read(),
    // Token Harbor's free route rotates; also re-resolved per session.
    tokenharborKey: tokenharborKeys.read(),
    // TokenRouter's free routes rotate too; re-resolved against /v1/models.
    tokenrouterKey: tokenrouterKeys.read(),
    // LLM7's catalog is public, so one token reaches its free-turbo models and
    // the paid pro ones alike; re-resolved per session.
    llm7Key: llm7Keys.read(),
    // DeepSeek is the first-party paid endpoint: the key is the whole account,
    // and its catalog is two ids that are intersected with /models per session.
    deepseekKey: deepseekKeys.read(),
    // Claude and Gemini are first-party paid endpoints too; each catalog is the
    // API's own /models list intersected with the families this app offers.
    anthropicKey: anthropicKeys.read(),
    googleKey: googleKeys.read(),
    // z.ai, OpenRouter and Kilo: one key each, except Cloudflare which
    // also needs the account its token is scoped to.
    zaiKey: zaiKeys.read(),
    openrouterKey: openrouterKeys.read(),
    kiloKey: kiloKeys.read(),
    cloudflareKey: cloudflareKeys.read(),
    cloudflareAccountId: cloudflareAccounts.read(),
    mistralKey: mistralKeys.read(),
    grokKey: grokKeys.read(),
    pollinationsKey: pollinationsKeys.read(),
    // OpenAI is the same shape: one key, a live /models list, billed per token.
    openaiKey: openaiKeys.read(),
  });

  // Every new workspace gets its output folders up front.
  ensureWorkspaceFolders(cwd);

  tabs.set(tabId, {
    handle,
    cwd,
    busy: false,
    fallbackName: null,
    ad: null,
    adAt: Date.now(),
    adRotating: false,
    adManualAt: 0,
    // Review panel: first version of each file this tab changed + what changed.
    fileBackup: new Map(),
    changes: [],
  });
  subscribeTab(tabId);
  restorePendingTurn(tabId, tabs.get(tabId));

  // A resumed tab whose session has no name yet gets a readable one.
  if (!handle.session.sessionName) {
    tabs.get(tabId).fallbackName = deriveName(handle.session.messages, cwd);
  }

  planCatalogRefresh();
  return tabState(tabId);
}

/** Upsert one file's diff summary into the tab's review list. */
function recordChange(tab, diff) {
  if (!tab || !diff?.path) return;
  const rel = path.relative(tab.cwd, diff.path) || path.basename(diff.path);
  const existing = tab.changes.find((c) => c.path === diff.path);
  const entry = {
    path: diff.path,
    rel: rel.split(path.sep).join('/'),
    added: diff.added || 0,
    removed: diff.removed || 0,
    hunks: diff.hunks || [],
    at: Date.now(),
  };
  if (existing) Object.assign(existing, entry);
  else tab.changes.push(entry);
  sendTab(tabIdForTab(tab), 'agent:changes', { changes: tab.changes });
}

/** Reverse lookup: the tab id that owns this tab object. */
function tabIdForTab(target) {
  for (const [id, tab] of tabs) if (tab === target) return id;
  return null;
}

/**
 * Every place a SKILL.md may live on this machine.
 *
 * The app's own data root is searched by the pi SDK already; the rest are shared
 * with the CLI and with the user's global ~/.agents folder so the agent is not
 * blind to installed skills. The workspace is included too: a project that ships
 * its own `skills/` folder is the normal case for people who never installed
 * anything globally, and leaving it out made `/skill` look empty on a machine
 * that did have skills.
 */
function skillRoots(cwd) {
  const home = os.homedir();
  // Every folder a real agent keeps its own skills in, relative to the user's
  // home. One list serves both platforms: on Windows the XDG entries simply do
  // not exist and cost a single stat, and on Linux the Windows-only ones do the
  // same. `~/.agents/skills` is the cross-client convention (Codex, Cursor,
  // Gemini CLI, Copilot, Amp, Cline, Warp) and `~/.claude/skills` is Claude
  // Code's own; the rest are the per-brand folders people already have.
  const HOME_DIRS = [
    ['.pi', 'skills'],
    ['.pi', 'agent', 'skills'],
    ['.free-pi', 'skills'],
    ['.free-pi', 'agent', 'skills'],
    ['.agents', 'skills'],
    ['.claude', 'skills'],
    ['.codex', 'skills'],
    ['.cursor', 'skills'],
    ['.copilot', 'skills'],
    ['.gemini', 'skills'],
    ['.gemini', 'config', 'skills'],
    ['.continue', 'skills'],
    ['.aider-desk', 'skills'],
    ['.openclaw', 'skills'],
    ['.codeium', 'windsurf', 'skills'],
    ['.config', 'agents', 'skills'],
    ['.config', 'crush', 'skills'],
    ['.config', 'devin', 'skills'],
    ['.config', 'goose', 'skills'],
    ['.config', 'opencode', 'skills'],
    ['.config', 'opencode', 'skill'],
  ];
  // Folders a project may hold a skill in. `.agents`/`.claude` are the portable
  // ones; the rest are where each vendor's own client looks.
  const PROJECT_DIRS = [
    ['skills'],
    ['.agents', 'skills'],
    ['.claude', 'skills'],
    ['.pi', 'skills'],
    ['.cursor', 'skills'],
    ['.github', 'skills'],
    ['.gemini', 'skills'],
    ['.windsurf', 'skills'],
    ['.opencode', 'skills'],
  ];
  const roots = [path.join(DATA_ROOT, 'skills')];
  for (const parts of HOME_DIRS) roots.push(path.join(home, ...parts));
  // A Claude Code plugin keeps its skills under `<plugin>/skills`, never in a
  // `skills/` folder of its own. Adding the plugin folder as a root is what lets
  // the walk below reach them, and on Windows clicking Install in a plugin
  // marketplace is how plenty of people get a skill at all.
  for (const dir of claudePluginDirs(home)) roots.push(dir);
  // Skills that arrived as a package do not sit in a skills folder: `pi install
  // github.com/obra/superpowers` clones the repo into
  // <agent dir>/git/<host>/<owner>/<repo>, and the skills are inside it. Without
  // these the user installs a collection and `/skill` still shows nothing.
  const envAgentDir = process.env.PI_CODING_AGENT_DIR;
  // DATA_ROOT is the agent dir this app hands the SDK, so `pi install` inside
  // the app lands in `<DATA_ROOT>/npm` or `<DATA_ROOT>/git` — not in the CLI's
  // home folder. Leaving it out meant a skill installed by the app itself was
  // the one skill `/skill` could not see.
  const AGENT_DIRS = [
    DATA_ROOT,
    path.join(home, '.pi', 'agent'),
    path.join(home, '.free-pi', 'agent'),
    envAgentDir,
  ].filter(Boolean);
  for (const agentDir of AGENT_DIRS) {
    for (const dir of packagedSkillDirs(agentDir)) roots.push(dir);
  }
  // Someone who moved the agent dir with the documented env var keeps their
  // skills next to it, not in the default home path.
  if (envAgentDir) roots.push(path.join(envAgentDir, 'skills'));
  if (cwd) {
    // The working directory first, then its parents up to the repository root:
    // the agent often runs from a package three folders deep, and the skill the
    // user put beside the repo must still be found. Twelve levels and the
    // filesystem root stop it from walking somewhere unrelated.
    let dir = path.resolve(cwd);
    for (let depth = 0; depth < 12; depth += 1) {
      for (const parts of PROJECT_DIRS) roots.push(path.join(dir, ...parts));
      const parent = path.dirname(dir);
      if (parent === dir || fs.existsSync(path.join(dir, '.git'))) break;
      dir = parent;
    }
  }

  // The same folder can arrive twice (home dir listed twice, project == home on
  // Windows). Windows paths are case-insensitive, so dedupe that way there.
  const seen = new Set();
  const unique = [];
  for (const root of roots) {
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(root);
  }
  return unique;
}

/**
 * The folders a package manager installs into, one level above the skills.
 *
 * `pi install` puts a git package at <agent dir>/git/<host>/<owner>/<repo> and an
 * npm package at <agent dir>/npm/node_modules/<pkg>. The repo itself is the root
 * to scan: the skills live at `skills/<name>/SKILL.md` inside it, and nothing
 * above it ever holds one.
 */
function packagedSkillDirs(agentDir) {
  const found = [];
  // git/<host>/<owner>/<repo>
  const gitDir = path.join(agentDir, 'git');
  for (const host of dirsIn(gitDir)) {
    const hostDir = path.join(gitDir, host);
    for (const owner of dirsIn(hostDir)) {
      const ownerDir = path.join(hostDir, owner);
      for (const repo of dirsIn(ownerDir)) found.push(path.join(ownerDir, repo));
    }
  }
  // npm/node_modules/<pkg> and npm/node_modules/@scope/<pkg>
  const modulesDir = path.join(agentDir, 'npm', 'node_modules');
  for (const entry of dirsIn(modulesDir)) {
    if (entry.startsWith('@')) {
      const scopeDir = path.join(modulesDir, entry);
      for (const pkg of dirsIn(scopeDir)) found.push(path.join(scopeDir, pkg));
      continue;
    }
    found.push(path.join(modulesDir, entry));
  }
  return found;
}

/**
 * The plugin folders Claude Code installs into, the ones that ship skills.
 *
 * A plugin is never a `skills/` folder of its own: it is
 * `~/.claude/plugins/cache/<marketplace>/<plugin>` (or `repos/<owner>/<repo>`,
 * or `marketplaces/<name>/plugins/<plugin>`) and the skills sit in a `skills/`
 * folder inside it. Only folders that really have one are returned, so the
 * scan does not walk the plugin cache for nothing.
 */
function claudePluginDirs(home) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth < 0) return;
    let hasSkills = false;
    try {
      hasSkills = fs.statSync(path.join(dir, 'skills')).isDirectory();
    } catch {
      hasSkills = false;
    }
    if (hasSkills) {
      found.push(dir);
      return;
    }
    for (const entry of readDirEntries(dir)) {
      const child = path.join(dir, entry.name);
      if (isDirEntry(entry, child)) walk(child, depth - 1);
    }
  };
  walk(path.join(home, '.claude', 'plugins'), 4);
  return found;
}

/** Entries of a folder, or none when it is missing or unreadable. */
function readDirEntries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Is this entry a directory?
 *
 * `isDirectory()` answers false for a symlink, and on Windows it can also be
 * false for a junction — which is how plenty of people install a skill. One
 * `statSync` follows every kind of link and settles it; a broken one is not a
 * folder, so the walk simply skips it.
 */
function isDirEntry(entry, fullPath) {
  if (entry.isDirectory()) return true;
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch {
    return false;
  }
}

/** Names of the subfolders of `dir`, symlinks and junctions included. */
function dirsIn(dir) {
  return readDirEntries(dir)
    .filter((entry) => isDirEntry(entry, path.join(dir, entry.name)))
    .map((entry) => entry.name);
}

/** Read `name:` and `description:` out of a SKILL.md frontmatter block. */
function readSkillMeta(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8').slice(0, 4000);
  } catch {
    return null;
  }
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const head = block ? block[1] : text;
  const name = /^name:\s*(.+)$/m.exec(head)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
  const description = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
  return { name: name || path.basename(path.dirname(file)), description: description || '' };
}

/**
 * Collect every skill under `roots`.
 *
 * Walks a few levels instead of exactly one: skills usually arrive as
 * `skills/<name>/SKILL.md`, but also as `skills/<pack>/<name>/SKILL.md` when a
 * whole bundle is dropped in. A folder that is a symlink — or a Windows junction,
 * which is how many people "install" a skill — reported `isDirectory() === false`
 * and disappeared from the list; `statSync` follows the link. A directory holding
 * its own SKILL.md is claimed as a skill, so its subfolders (`references/`,
 * `scripts/`) are never mistaken for more skills.
 */
const SKILL_SCAN_DEPTH = 3;
const SKILL_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build']);

function scanSkills(roots) {
  const found = new Map();
  const seenReal = new Set();
  const scanned = [];

  const claim = (dir, root) => {
    const file = path.join(dir, 'SKILL.md');
    let real = file;
    try {
      real = fs.realpathSync(file);
    } catch {
      /* keep the plain path: realpath fails on a broken link, and the read will too */
    }
    if (seenReal.has(real)) return true;
    const meta = readSkillMeta(file);
    if (!meta) return false;
    seenReal.add(real);
    if (!found.has(meta.name)) found.set(meta.name, { ...meta, path: file, root });
    return true;
  };

  const walk = (dir, root, depth, isRoot = false) => {
    // A root is a folder of skills, but it may ship a SKILL.md of its own (the
    // reverse-skill collection does, at ~/.pi/agent/skills). Claiming it and
    // stopping there hid every skill installed inside it.
    if (claim(dir, root) && !isRoot) return;
    if (depth <= 0) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKILL_SKIP_DIRS.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      // A junction on Windows and a symlink anywhere both report
      // `isDirectory() === false`; statSync is the one check that follows them.
      if (isDirEntry(entry, child)) walk(child, root, depth - 1);
    }
  };

  for (const root of roots) {
    try {
      if (!fs.statSync(root).isDirectory()) continue;
    } catch {
      continue;
    }
    scanned.push(root);
    walk(root, root, SKILL_SCAN_DEPTH, true);
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Every skill file name the palette has seen this run, so a skill that appears
// while the app is open can be handed to the sessions already running.
const seenSkillKeys = new Set();
let skillsScanBefore = false;

ipcMain.handle('skills:list', async (_event, opts) => {
  const cwd = typeof opts?.cwd === 'string' ? opts.cwd : '';
  const roots = skillRoots(cwd);
  const found = scanSkills(roots);
  const keys = found.map((skill) => `${skill.name}\u0000${skill.path}`);
  const isNew = keys.some((key) => !seenSkillKeys.has(key));
  for (const key of keys) seenSkillKeys.add(key);
  // First scan of the run is the baseline: every open tab already read these
  // folders when it started. Only a later addition is worth reloading for.
  if (skillsScanBefore && isNew) syncSkillsToTabs(found, roots);
  skillsScanBefore = true;
  return found;
});

/**
 * Teach open sessions about skills that appeared on disk after they started.
 *
 * The palette rescans every time `/skill` opens, but `/skill:name` expands
 * against the list the session loaded when the tab was created — an unknown
 * name is passed through to the model as plain text. Handing over the folders
 * the scan just found is what makes a skill installed a minute ago usable in
 * the chat that is already open, on the next message.
 */
function syncSkillsToTabs(found, roots) {
  const paths = new Set(roots);
  for (const skill of found) paths.add(path.dirname(path.dirname(skill.path)));
  for (const [, openTab] of tabs) {
    safeCall(() => {
      const done = openTab.handle?.refreshSkills?.([...paths]);
      if (done && typeof done.catch === 'function') done.catch(() => {});
      return null;
    }, null);
  }
}


function deriveName(messages, cwd) {
  for (const m of messages || []) {
    if (m?.role !== 'user') continue;
    const text =
      typeof m.content === 'string'
        ? m.content
        : (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ');
    if (text && text.trim()) return text.trim().replace(/\s+/g, ' ').slice(0, 60);
  }
  return path.basename(cwd) || 'Session';
}

/** Locate a saved session file in this workspace, accepting a name or full path. */
function resolveSessionFile(cwd, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.endsWith('.jsonl')) return null;
  // Prefs store the full path, but the file may live in a renamed folder now.
  const byName = path.join(sessionDirFor(cwd), path.basename(sessionId));
  if (fs.existsSync(byName)) return byName;
  if (fs.existsSync(sessionId)) return sessionId;
  return null;
}

/**
 * Newest chat in this history folder, matched by folder name rather than by the
 * exact path string.
 *
 * `SessionManager.continueRecent` compares cwds byte for byte, so after moving
 * a shared data folder between the Ubuntu desktop and a Windows VM the window
 * opened a blank conversation: the chats on disk said `/home/nt/NTAPI` while
 * this machine asked about `Z:\NTAPI`.
 */
function recentSessionFile(cwd) {
  const dir = sessionDirFor(cwd);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return null;
  }
  const rows = [];
  for (const name of files) {
    const full = path.join(dir, name);
    try {
      rows.push({ full, mtime: fs.statSync(full).mtimeMs });
    } catch {}
  }
  rows.sort((a, b) => b.mtime - a.mtime);
  for (const row of rows) {
    try {
      const head = JSON.parse(fs.readFileSync(row.full, 'utf8').split('\n')[0]);
      if (!head?.cwd || sameWorkspace(head.cwd, cwd)) return row.full;
    } catch {}
  }
  return null;
}

/** Resume by id, falling back to the newest chat this workspace folder holds. */
function openExisting(cwd, sessionId) {
  const dir = sessionDirFor(cwd);
  const file = resolveSessionFile(cwd, sessionId);
  if (file) return sdk.SessionManager.open(file, path.dirname(file));
  const recent = recentSessionFile(cwd);
  if (recent) return sdk.SessionManager.open(recent, dir);
  return sdk.SessionManager.create(path.resolve(cwd), dir);
}

function tabFor(id) {
  const tabId = id || activeTabId;
  const tab = tabId ? tabs.get(tabId) : null;
  if (!tab) throw new Error('no such session tab');
  return { tabId, tab };
}

/**
 * The window comes back the way it was left: same size, same place, and still
 * maximized (or full screen) if that is how it was closed. Without this the app
 * opened at 1240x840 in the corner on every launch, and anyone who works
 * maximized had to maximize again every time (2026-11-26).
 *
 * A position no display covers any more — a monitor unplugged, or a layout from
 * the other side of the VM — is dropped instead of opening the window somewhere
 * it cannot be dragged back from.
 */
function readWindowState() {
  const raw = readPrefs().window;
  const out = { width: 1240, height: 840, maximized: false, fullScreen: false };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ['width', 'height']) {
    const value = raw[key];
    if (Number.isSafeInteger(value) && value >= 400 && value <= 20000) out[key] = value;
  }
  const { x, y } = raw;
  if (Number.isSafeInteger(x) && Number.isSafeInteger(y) && Math.abs(x) < 20000 && Math.abs(y) < 20000) {
    const onScreen = screen.getAllDisplays().some(({ workArea }) => {
      const across = Math.min(x + out.width, workArea.x + workArea.width) - Math.max(x, workArea.x);
      const down = Math.min(y + out.height, workArea.y + workArea.height) - Math.max(y, workArea.y);
      return across >= 120 && down >= 80;
    });
    if (onScreen) {
      out.x = x;
      out.y = y;
    }
  }
  out.maximized = raw.maximized === true;
  out.fullScreen = raw.fullScreen === true;
  return out;
}

function createWindow() {
  const saved = readWindowState();
  win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(Number.isSafeInteger(saved.x) ? { x: saved.x, y: saved.y } : {}),
    // Small enough to tile beside another program (Ubuntu/Wayland split screen):
    // half of a 1366 screen is 683 wide, half of 1080p is 960 wide, and a
    // quarter tile can be 540 tall. CSS drops secondary topbar controls below
    // 700/680 so the model picker keeps its full name at the minimum.
    minWidth: 680,
    minHeight: 420,
    backgroundColor: readTheme() === 'light' ? '#f5f6fa' : '#0f1115',
    transparent: false,
    // Windows 11 rounds and shadows a frameless window for us; elsewhere the
    // window is a clean square rather than an unpainted corner.
    roundedCorners: true,
    title: 'NTAPI',
    // electron-builder stamps the packaged .exe; this covers unpackaged runs.
    icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    // Custom dark title bar: we draw the caption ourselves in the renderer.
    frame: false,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 12, y: 10 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      /*
       * The saved theme, handed to the preload as an argument.
       *
       * The renderer needs it in <head>, before the first paint, or a light-mode
       * window opens dark and flashes. A synchronous IPC would do that, but it
       * deadlocks anything that loads the page without a main process answering —
       * which is exactly what the window checks in scripts/ do, and they hung for
       * a minute apiece before this. An argument costs nothing and cannot hang.
       */
      additionalArguments: [`--ntapi-theme=${readTheme()}`],
      // The "finished" chime plays without a click, so do not wait for a
      // user gesture the way a browser would.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  // Before the page loads, so nobody watches the window resize itself.
  if (saved.fullScreen) win.setFullScreen(true);
  else if (saved.maximized) win.maximize();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  /*
   * Right-click menu.
   *
   * Electron ships none, so selecting text and pressing the right button did
   * nothing — there was no way to copy a paragraph without Ctrl+C. The roles are
   * the platform's own, and the labels follow the app's language rather than the
   * OS one, because the rest of the window does.
   */
  win.webContents.on('context-menu', (_event, params) => {
    const thai = initialLang(readPrefs()) === 'th';
    const items = [];
    if (params.isEditable) {
      items.push(
        { label: thai ? 'ตัด' : 'Cut', role: 'cut', enabled: params.editFlags.canCut },
        { label: thai ? 'คัดลอก' : 'Copy', role: 'copy', enabled: params.editFlags.canCopy },
        { label: thai ? 'วาง' : 'Paste', role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: thai ? 'เลือกทั้งหมด' : 'Select all', role: 'selectAll' }
      );
    } else if (params.selectionText.trim()) {
      items.push({ label: thai ? 'คัดลอก' : 'Copy', role: 'copy' });
      items.push({ label: thai ? 'เลือกทั้งหมด' : 'Select all', role: 'selectAll' });
    }
    if (!items.length) return;
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Resolves once the UI has painted, so the update splash stays up until there is
  // something to look at behind it. `did-finish-load` is too early — the document
  // is loaded but the window is still empty while boot() talks to this process, so
  // the splash used to vanish onto a blank frame. The renderer says when it is
  // ready; the timeout keeps a broken renderer from pinning the splash forever.
  winUiReady = new Promise((resolve) => {
    let settled = false;
    const finish = (why) => {
      if (settled) return;
      settled = true;
      uiReadyResolver = null;
      if (why) console.log(`[update] splash closed: ${why}`);
      resolve();
    };
    uiReadyResolver = () => finish('ui ready');
    win.webContents.once('did-finish-load', () => setTimeout(() => finish('timeout'), UI_READY_TIMEOUT_MS));
    if (BOOT_TRACE) win.webContents.once('did-finish-load', () => bootTrace('did-finish-load'));
    win.once('closed', () => finish('window closed'));
  });
  win.on('closed', () => {
    win = null;
    try { internalBrowser.closeAll(); } catch {}
  });

  /*
   * Every close saves the geometry, whatever the reason. `getNormalBounds()` is
   * what is stored, so a maximized window still remembers the size it would
   * restore to, and the next launch reads it back as the first thing it does.
   */
  win.on('close', () => {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getNormalBounds();
    writePrefs({
      window: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        maximized: win.isMaximized(),
        fullScreen: win.isFullScreen(),
      },
    });
  });

  // The other moment an update may speak up: when the window is being closed.
  // Never mid-session — someone typing a prompt is not waiting for news about
  // version numbers. The question is native (`dialog.showMessageBox`) because
  // the renderer may already be tearing down, and it is skipped for a close we
  // started ourselves (the installer) or the second press after "close anyway".
  let closePromptOpen = false;
  win.on('close', (event) => {
    if (closePromptOpen || !app.isPackaged || !updater) return;
    const pending = ['available', 'ready'].includes(updateState.status);
    if (!pending) return;
    event.preventDefault();
    closePromptOpen = true;
    askAboutUpdateOnClose(win).finally(() => {
      closePromptOpen = false;
    });
  });

  // Keep the custom caption's maximize/restore icon in sync with the real state.
  const pushWinState = () => win?.webContents.send('win:state', winState());
  win.on('maximize', pushWinState);
  win.on('unmaximize', pushWinState);
  // Looking at the window means looking at the session it shows, which is the
  // moment that one stops counting as unread.
  win.on('focus', () => markRead(activeTabId));
  win.on('enter-full-screen', pushWinState);
  win.on('leave-full-screen', pushWinState);

  win.webContents.setWindowOpenHandler(({ url }) => {
    openInSystemBrowser(url).catch(() => {});
    return { action: 'deny' };
  });
}

/**
 * Open a link in this machine's own browser, and never pretend it worked.
 *
 * Every "open this page" in the app comes through here — an ad click, a
 * provider's key page, a sign-in link, a link inside a reply. The system is
 * asked first (see `open-url.js`), because the answer on this computer is not
 * always a browser that can start; when nothing opens, the person sees why and
 * gets the link on the clipboard instead of a click that does nothing.
 */
async function openInSystemBrowser(url) {
  const res = await openUrl(url, { shellOpen: (u) => shell.openExternal(u) });
  if (!res.ok) await tellOpenFailed(url, res);
  return res;
}

/** One failure dialog at a time: a person clicking twice should not stack them. */
let openFailureOpen = false;

/** Say that the link could not be opened, and offer to copy it. */
async function tellOpenFailed(url, res) {
  if (openFailureOpen) return;
  openFailureOpen = true;
  let th = false;
  try {
    th = initialLang(readPrefs()) === 'th';
  } catch {}
  const link = String(url || '');
  const reason = String((res && res.error) || 'no browser answered');
  const buttons = th ? ['คัดลอกลิงก์', 'ปิด'] : ['Copy link', 'Close'];
  const box = {
    type: 'warning',
    title: 'NTAPI',
    message: th ? 'เปิดเบราว์เซอร์ไม่ได้' : 'This computer did not open a browser',
    detail: th
      ? `เครื่องนี้ยังเปิดลิงก์ด้วยเบราว์เซอร์ไม่ได้ จึงพาไปหน้านั้นให้อัตโนมัติไม่ได้\n\nสาเหตุ: ${reason}\n\nกด "คัดลอกลิงก์" แล้วเอาไปวางในเบราว์เซอร์ที่เปิดอยู่ได้เลย\n${link}`
      : `NTAPI could not start a browser for this link.\n\nReason: ${reason}\n\nChoose "Copy link" and paste it into the browser you already have open.\n${link}`,
    buttons,
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  try {
    const { response } = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box);
    if (response === 0) {
      clipboard.writeText(link);
      try {
        if (Notification.isSupported()) {
          new Notification({ title: 'NTAPI', body: th ? 'คัดลอกลิงก์แล้ว' : 'Link copied' }).show();
        }
      } catch {}
    }
  } catch (err) {
    console.warn('could not report a link that failed to open:', err && err.message);
  } finally {
    openFailureOpen = false;
  }
}

/* ------------------------------- IPC ------------------------------- */

ipcMain.handle('fs:pickFolder', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  restoreChatsFrom(res.filePaths[0]);
  pullWorkspaceChats(res.filePaths[0]);
  return res.filePaths[0];
});

/**
 * A short word for what an attachment is, so the agent knows what it is dealing
 * with before it opens the file.
 */
function describeFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.wmv', '.mpg', '.mpeg'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus'].includes(ext)) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.tif', '.tiff', '.heic'].includes(ext)) return 'image';
  if (['.pdf'].includes(ext)) return 'pdf';
  if (['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2'].includes(ext)) return 'archive';
  if (['.csv', '.tsv'].includes(ext)) return 'table';
  if (['.json', '.yaml', '.yml', '.xml', '.toml', '.ini'].includes(ext)) return 'data';
  if (['.md', '.txt', '.log', '.rst'].includes(ext)) return 'text';
  const code = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.php', '.swift', '.sh', '.ps1', '.bat', '.css', '.html', '.sql'];
  if (code.includes(ext)) return 'source code';
  if (['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt'].includes(ext)) return 'office document';
  return ext ? `${ext.slice(1)} file` : 'file';
}

ipcMain.handle('fs:pickImages', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    // Deliberately no extension list: any file can be attached. Images are
    // inlined for the model to look at; everything else (video, audio, archives,
    // source) is passed by path and the agent opens it with its own tools.
    filters: [{ name: 'All files', extensions: ['*'] }],
  });
  if (res.canceled) return [];
  const out = [];
  for (const file of res.filePaths) {
    const mime = mimeFor(file);
    if (!mime) {
      // Anything that is not a plain image goes by path.
      try {
        const stat = await fs.promises.stat(file);
        out.push({ kind: 'file', path: file, name: path.basename(file), bytes: stat.size });
      } catch {}
      continue;
    }
    try {
      const buf = await fs.promises.readFile(file);
      out.push({
        kind: 'image',
        name: path.basename(file),
        dataUri: `data:${mime};base64,${buf.toString('base64')}`,
        mimeType: mime,
        bytes: buf.length,
      });
    } catch {}
  }
  return out;
});

/** Attachments are pasted or dropped as data URIs; keep only a whitelist. */
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

/**
 * The MIME type for an image, or null when the file is not an image we can read
 * inline.
 *
 * This used to return 'image/png' for anything it did not recognise, so a video
 * was read whole into memory, base64-encoded, and handed to the renderer as a
 * PNG data URI — a 5 MB clip became a ~7 MB string that could never be decoded,
 * which is why attaching one simply did not work. Anything that is not a real
 * image now takes the "file" path instead: the agent gets the path and opens it
 * with its own tools, exactly as it does for a video sent from a shell.
 */
function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.png') return 'image/png';
  return null;
}

/*
 * The chat background is copied in, not referenced.
 *
 * A whitelisted pref that held a path would let the renderer name any file on the
 * disk and have this process read it back, and the picture would vanish the
 * moment the original was moved. So the picker copies the file into the app's own
 * folder and prefs stores the name this process made — nothing else is accepted.
 */
const CHAT_BACKGROUND_DIR = path.join(DATA_ROOT, 'background');
const CHAT_BACKGROUND_MAX_BYTES = 20 * 1024 * 1024;
const CHAT_BACKGROUND_NAME = /^background-[a-z0-9]+\.(?:png|jpe?g|webp|gif|bmp)$/;

/** The picture on disk, when prefs names one this app actually made. */
function chatBackgroundFile() {
  const name = readPrefs().chatBackground;
  if (typeof name !== 'string' || !CHAT_BACKGROUND_NAME.test(name)) return null;
  const file = path.join(CHAT_BACKGROUND_DIR, name);
  return fs.existsSync(file) ? file : null;
}

/** What the window draws, or null. A picture is never worth failing to start. */
function readChatBackground() {
  const file = chatBackgroundFile();
  if (!file) return null;
  try {
    const stat = fs.statSync(file);
    if (stat.size > CHAT_BACKGROUND_MAX_BYTES) return null;
    return {
      name: path.basename(file),
      bytes: stat.size,
      dataUri: `data:${mimeFor(file) || 'image/png'};base64,${fs.readFileSync(file).toString('base64')}`,
    };
  } catch {
    return null;
  }
}

ipcMain.handle('fs:pickChatBackground', async () => {
  // Pick first. On Windows and macOS this dialog follows nativeTheme, so the
  // app's own theme is handed over before it opens; on Linux the desktop decides.
  nativeTheme.themeSource = readTheme();
  const res = await dialog.showOpenDialog(win, {
    title: 'Choose a chat background',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
  });
  const src = res.canceled ? '' : res.filePaths[0];
  if (!src) return { canceled: true };
  const ext = path.extname(src).toLowerCase();
  if (!mimeFor(src)) return { error: 'type' };
  try {
    const stat = await fs.promises.stat(src);
    if (stat.size > CHAT_BACKGROUND_MAX_BYTES) return { error: 'size' };
    await fs.promises.mkdir(CHAT_BACKGROUND_DIR, { recursive: true });
    const name = `background-${Date.now().toString(36)}${ext}`;
    await fs.promises.copyFile(src, path.join(CHAT_BACKGROUND_DIR, name));
    // One picture at a time: an old file left behind would be dead weight only.
    for (const old of await fs.promises.readdir(CHAT_BACKGROUND_DIR)) {
      if (old === name) continue;
      try {
        await fs.promises.rm(path.join(CHAT_BACKGROUND_DIR, old), { force: true });
      } catch {}
    }
    writePrefs({ chatBackground: name });
    return { ok: true, background: readChatBackground() };
  } catch {
    return { error: 'read' };
  }
});

ipcMain.handle('fs:clearChatBackground', async () => {
  writePrefs({ chatBackground: '' });
  try {
    await fs.promises.rm(CHAT_BACKGROUND_DIR, { recursive: true, force: true });
  } catch {}
  return { ok: true };
});

/*
 * Declining the terms ends the program. Nothing was accepted, so nothing may
 * keep running — the presence heartbeat included. `app.quit()` closes the
 * window, the agent tabs and the timers together.
 */
ipcMain.handle('app:quit', async () => {
  app.quit();
  return { ok: true };
});

/*
 * `/reload` — restart the program instead of asking the user to close and open it
 * again. The skill list and every line of this file are read at launch, so a skill
 * installed (or a fix pulled) while the window was open needs a fresh process.
 */
ipcMain.handle('app:relaunch', async () => {
  // Inside a signed-in profile NTAPI_DATA_DIR is the profile folder itself and
  // the active-profile markers were stripped at startup. Relaunching with that
  // inherited would make the lock screen use the profile as the shared root and
  // create a profile nested inside it, hiding every saved API key. Reopen the
  // real lock screen through the shared root instead.
  if (ACCOUNTS_ROOT) {
    setTimeout(() => relaunchToLauncher(), 200);
    return { ok: true };
  }
  app.relaunch();
  // Answered first, then quit: the renderer must not be left waiting on a window
  // that is already closing.
  setTimeout(() => app.quit(), 200);
  return { ok: true };
});

/**
 * The theme, answered synchronously.
 *
 * Called from <head> in the renderer before the first paint, which is the only
 * way a light-mode window opens light instead of flashing dark and switching. It
 * reads one key out of prefs.json and returns a string; the renderer draws nothing
 * until it answers, so the handler must never do work.
 */
// The theme travels in webPreferences.additionalArguments (see createWindow), so the
// renderer can read it before the first paint without a synchronous IPC — which
// deadlocks any page loaded without a main process behind it.
ipcMain.handle('app:boot', async () => {
  const startedAt = Date.now();
  migrateLegacyPrefs();
  // Before any tab is built: the composer it restores lives in this map.
  loadDrafts();
  const prefs = readPrefs();
  const lastCwd = prefs.lastCwd && fs.existsSync(prefs.lastCwd) ? prefs.lastCwd : null;
  // Before any tab exists, so nothing open can be in a folder swept here.
  if (lastCwd && !tabs.size) {
    const base = chatFolder.chatBaseOf(lastCwd);
    try {
      chatFolder.sweepEmptyChatFolders(base, chatFolderNamesInUse(base));
    } catch (err) {
      console.error('[chat-folder]', err.message);
    }
  }
  /*
   * The chat list is deliberately not read here.
   *
   * It used to be: `listSessions()` parsed every file in the history folder
   * before this reply could go out, which put the whole store in front of the
   * first tab being restored — the window sat on its skeleton while nothing but a
   * sidebar was being paid for. The renderer never read `sessions` off this reply
   * anyway; `renderSessions()` asks `session:list` for it once the window is up.
   */
  bootTrace(`app:boot served in ${Date.now() - startedAt}ms`);
  return {
    lastCwd,
    version: app.getVersion(),
    sessions: [],
    openTabs: Array.isArray(prefs.openTabs) ? prefs.openTabs : [],
    lang: initialLang(prefs),
    theme: readTheme(),
    chatBackground: readChatBackground(),
    // Fixed identity — never read from prefs so it cannot be edited.
    profile: {
      owner: PROFILE_DEFAULTS.owner,
      subtitle: PROFILE_DEFAULTS.subtitle,
      brand: PROFILE_DEFAULTS.brand,
    },
    account: activeAccountInfo(),
    prefs,
  };
});

ipcMain.handle('profile:get', async () => userProfile.readProfile(profilePath()));
ipcMain.handle('profile:set', async (_e, patch = {}) => {
  const next = userProfile.writeProfile(profilePath(), patch);
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'picture') && ACTIVE_PROFILE_ID && ACCOUNTS_ROOT) {
    try {
      profileAccounts.setUserPicture(ACCOUNTS_ROOT, ACTIVE_PROFILE_ID, next.picture);
    } catch (err) {
      console.error('[profile] picture sync:', err instanceof Error ? err.message : String(err));
    }
  }
  return next;
});

/** Close this profile and reopen the lock screen where another user can sign in. */
function relaunchToLauncher() {
  if (!ACCOUNTS_ROOT) {
    app.quit();
    return;
  }
  process.env.NTAPI_DATA_DIR = ACCOUNTS_ROOT;
  process.env.NTAPI_ACCOUNTS_ROOT = ACCOUNTS_ROOT;
  delete process.env.NTAPI_ACTIVE_PROFILE;
  delete process.env.NTAPI_PROFILE_UNLOCK;
  app.relaunch({ args: process.argv.slice(1) });
  setTimeout(() => app.exit(0), 150);
}

ipcMain.handle('account:lock', async () => {
  setTimeout(() => relaunchToLauncher(), 40);
  return { ok: true };
});

ipcMain.handle('account:changePassword', async (_e, payload = {}) => {
  if (!ACCOUNTS_ROOT || !ACTIVE_PROFILE_ID) return { ok: false, error: 'no-account' };
  const currentPassword = typeof payload.currentPassword === 'string' ? payload.currentPassword : '';
  const newPassword = typeof payload.newPassword === 'string' ? payload.newPassword : '';
  const removePassword = payload.removePassword === true;
  const before = profileAccounts.loadRegistry(ACCOUNTS_ROOT);
  const current = before.users.find((u) => u.id === ACTIVE_PROFILE_ID);
  const wasPasswordless = Boolean(current && current.passwordless === true);
  const cipherFor = (key) =>
    key ? profileAccounts.createProfileSafeStorage(key, electronSafeStorage) : electronSafeStorage;
  const result = profileAccounts.changePassword(ACCOUNTS_ROOT, {
    id: ACTIVE_PROFILE_ID,
    currentPassword,
    newPassword,
    removePassword,
    rekey: (oldKey, newKey) => {
      profileAccounts.rekeyEncryptedKeys(DATA_ROOT, cipherFor(oldKey), cipherFor(newKey));
    },
  });
  if (!result.ok) return { ok: false, error: result.error };
  if (profileCipher && result.key) profileCipher.setKey(result.key);
  // Switching between password and no-password changes which cipher the key
  // stores hold in this process; reopen the lock screen so the next launch uses
  // the matching cipher for everything saved from now on.
  const restarting = wasPasswordless || removePassword;
  if (restarting) setTimeout(() => relaunchToLauncher(), 200);
  return { ok: true, user: result.user, restarting };
});

ipcMain.handle('account:delete', async (_e, payload = {}) => {
  if (!ACCOUNTS_ROOT || !ACTIVE_PROFILE_ID) return { ok: false, error: 'no-account' };
  const password = typeof payload.password === 'string' ? payload.password : '';
  const result = profileAccounts.deleteUser(ACCOUNTS_ROOT, { id: ACTIVE_PROFILE_ID, password });
  if (!result.ok) return { ok: false, error: result.error };
  // This profile's folder is removed by the lock screen once this process has gone.
  setTimeout(() => relaunchToLauncher(), 200);
  return { ok: true, restarting: true };
});

/**
 * Rename the open profile. No password is asked: the person is already inside it,
 * and the name is only a label on the lock screen. The folder is not touched.
 */
ipcMain.handle('account:rename', async (_e, payload = {}) => {
  if (!ACCOUNTS_ROOT || !ACTIVE_PROFILE_ID) return { ok: false, error: 'no-account' };
  const name = typeof payload.name === 'string' ? payload.name : '';
  const result = profileAccounts.renameUser(ACCOUNTS_ROOT, ACTIVE_PROFILE_ID, name);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, user: result.user };
});

ipcMain.handle('prefs:set', async (_e, patch = {}) => {
  const allowed = {};
  if (patch.lang === 'en' || patch.lang === 'th') allowed.lang = patch.lang;
  // Theme: two known values only. Anything else keeps the current theme rather
  // than writing a value the stylesheet has no block for.
  if (THEMES.includes(patch.theme)) allowed.theme = patch.theme;
  // The first-run guide is shown once per install; a fresh install has fresh
  // prefs, so this is exactly the "show it again only if reinstalled" flag.
  if (typeof patch.guideDone === 'boolean') allowed.guideDone = patch.guideDone;
  /*
   * Which wording of the terms the person accepted, stored as the date printed
   * on TERMS.md. Only a date is accepted — the renderer may echo the document
   * date back, never invent a value or write free text into prefs.
   */
  if (typeof patch.termsAccepted === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.termsAccepted)) {
    allowed.termsAccepted = patch.termsAccepted;
  }
  /*
   * The conversation the window was last on, written by the renderer whenever a
   * tab becomes active. Only a path inside the app's own sessions folder is
   * accepted, so prefs cannot be turned into a general-purpose path store.
   */
  if (patch.activeSession === '') allowed.activeSession = '';
  else if (typeof patch.activeSession === 'string') {
    const p = path.resolve(patch.activeSession.trim());
    if (p.toLowerCase().startsWith(SESSIONS_ROOT.toLowerCase() + path.sep)) {
      allowed.activeSession = p;
    }
  }
  // The title-bar identity is fixed: this app is always credited to its two
  // authors, so there is deliberately no way to change it through prefs.
  if (typeof patch.sidebarWidth === 'number' && Number.isFinite(patch.sidebarWidth)) {
    allowed.sidebarWidth = Math.round(Math.min(520, Math.max(200, patch.sidebarWidth)));
  }
  // Auto-compaction: the switch only. Validated as a boolean so prefs stays a
  // settings file and the SDK cannot be handed a half-typed object.
  if (patch.compaction && typeof patch.compaction === 'object') {
    const current = readPrefs().compaction || {};
    if (typeof patch.compaction.enabled === 'boolean') {
      allowed.compaction = { ...current, enabled: patch.compaction.enabled };
    }
  }
  // One folder per chat: the switch belongs to the folder it was set in.
  if (typeof patch.chatFolders === 'boolean') {
    const w = patch.workspace || readPrefs().lastCwd;
    if (w) allowed.chatFolders = { ...(readPrefs().chatFolders || {}), [chatFolder.chatBaseOf(w)]: patch.chatFolders };
  }
  // ask_model: the providers ticked in Settings. An empty list means none.
  if (Array.isArray(patch.askModelProviders)) {
    allowed.askModelProviders = cleanAskModelList(patch.askModelProviders) || [];
  }
  // The helper set in the picker: one model, or null for none.
  if (patch.helperPick !== undefined) {
    const { provider, id } = patch.helperPick || {};
    allowed.helperPick = typeof provider === 'string' && typeof id === 'string' ? { provider, id } : null;
  }
  if (patch.folders && typeof patch.folders === 'object') {
    const next = { ...(readPrefs().folders || {}) };
    for (const kind of Object.keys(FOLDER_DEFAULTS)) {
      const v = patch.folders[kind];
      if (typeof v === 'string') next[kind] = v.trim();
    }
    allowed.folders = next;
    // Remember which workspace these overrides belong to.
    const w = patch.workspace || readPrefs().lastCwd;
    if (w) allowed.foldersOwner = path.resolve(w);
  }
  /*
   * Coarena's free-tier model names, learned from its own 402 refusal. Plain
   * display names only, capped in count and length, so prefs stays a settings
   * file and not a general string store.
   */
  if (Array.isArray(patch.coarenaFreeTier)) {
    allowed.coarenaFreeTier = patch.coarenaFreeTier
      .filter((name) => typeof name === 'string' && name.trim())
      .map((name) => name.trim().slice(0, 60))
      .slice(0, 40);
  }
  /*
   * Which provider folders the model picker was left closed.
   *
   * Provider ids, not display names: capped the same way, so prefs stays a
   * settings file. Nothing outside the picker reads it.
   */
  if (Array.isArray(patch.collapsedProviders)) {
    allowed.collapsedProviders = patch.collapsedProviders
      .filter((id) => typeof id === 'string' && id.trim())
      .map((id) => id.trim().slice(0, 40))
      .slice(0, 30);
  }
  /*
   * A skill's star and the user's own one-line description of it. Keyed by the
   * skill's canonical name, so a reinstalled or updated skill keeps both. The
   * sanitiser is the only thing that decides what lands in the file: strings
   * only, one line, capped, and never into a skill folder.
   */
  const skillNotes = sanitizeSkillNotes(patch.skillNotes);
  if (skillNotes) allowed.skillNotes = skillNotes;
  if (Object.keys(allowed).length) writePrefs(allowed);
  return readPrefs();
});

/** Everything the Settings panel needs to render itself. */
/**
 * What the renderer may know about the key: whether one exists, whether it can
 * be read here, and (when it can) the account's limits. The key itself never
 * crosses the IPC boundary.
 */
async function coarenaStatus() {
  const status = coarenaKeys.status();
  if (!status.configured || !status.readable) return { ...status, info: null, infoError: null };

  const key = coarenaKeys.read();
  const now = Date.now();
  if (coarenaInfoCache.status && coarenaInfoCache.key === key && now - coarenaInfoCache.at < 60_000) {
    return coarenaInfoCache.status;
  }

  const res = await readCoarenaKeyInfo(key);
  const next = { ...status, info: res.ok ? res.info : null, infoError: res.ok ? null : res.error };
  coarenaInfoCache = { at: now, key, status: next };
  return next;
}

/**
 * The "update model list" button: re-read every configured provider's catalog,
 * then hand each tab its new list.
 *
 * Every tab holds its own provider registrations, so the refresh runs per tab;
 * the counts the button reports are the ones the first tab ended up with. A
 * provider that could not be read is named in `errors` rather than silently
 * leaving its old rows in place.
 */
async function refreshAllCatalogs({ startup = false, onProgress = null } = {}) {
  let counts = {};
  let hidden = {};
  const errors = [];
  let tabsTouched = 0;
  // One moment for every chat: the first one reads the lists, the rest share them.
  const since = Date.now();
  for (const [tabId, tab] of tabs) {
    if (typeof tab.handle?.refreshCatalogs !== 'function') continue;
    try {
      // Only the first chat reads the providers; the rest share that read.
      const res = await tab.handle.refreshCatalogs({ since, onProgress: tabsTouched ? null : onProgress });
      if (!tabsTouched) {
        counts = res.counts || {};
        hidden = res.hidden || {};
        errors.push(...(res.errors || []));
      }
      tabsTouched += 1;
    } catch (err) {
      errors.push({ provider: 'tab', error: err instanceof Error ? err.message : String(err) });
    }
    sendTab(tabId, 'model:changed', { model: tab.handle.session?.model || null });
    // The start-up check is nobody's click: never repaint a chat mid-answer.
    if (startup && (tab.busy || tab.handle.session?.isStreaming)) continue;
    sendTab(tabId, 'agent:history', { state: tabState(tabId) });
  }
  return { ok: errors.length === 0, counts, hidden, errors, tabs: tabsTouched };
}
ipcMain.handle('models:refresh', () => refreshAllCatalogs());

/*
 * "Which models can this key call": one small request per model, only when the
 * person asks. Any open chat holds the same keys, so the first one does the work.
 */
function anyChatHandle() {
  return [...tabs.values()].map((tab) => tab.handle).find((handle) => typeof handle?.probeModels === 'function');
}
/*
 * "Fetch everything": read every provider's current list, then send one small
 * request to each model the keys can call. It runs in this process, so the person
 * can keep chatting; the screen reads progress from here and gets it pushed.
 */
let modelFetchAll = { running: false, phase: 'idle', lists: null, checks: null, summary: null, error: '', at: 0 };
function setFetchAll(patch) {
  modelFetchAll = { ...modelFetchAll, ...patch };
  send('models:fetchAllProgress', modelFetchAll);
}
ipcMain.handle('models:fetchAllState', () => modelFetchAll);
ipcMain.handle('models:fetchAllPreview', async () => {
  const handle = anyChatHandle();
  if (!handle) throw new Error('Open a chat first.');
  return handle.previewModels();
});
ipcMain.handle('models:fetchAll', async () => {
  const handle = anyChatHandle();
  if (!handle) throw new Error('Open a chat first.');
  if (modelFetchAll.running) throw new Error('A check is already running.');
  setFetchAll({
    running: true,
    phase: 'lists',
    lists: { total: 0, done: 0, active: [] },
    checks: null,
    summary: null,
    error: '',
    at: Date.now(),
  });
  try {
    const lists = await refreshAllCatalogs({ onProgress: (p) => setFetchAll({ lists: p }) });
    setFetchAll({
      phase: 'checks',
      checks: { total: 0, done: 0, active: [] },
      listResult: { counts: lists.counts, hidden: lists.hidden, errors: lists.errors, at: Date.now() },
    });
    const res = await handle.probeModels({ onProgress: (p) => setFetchAll({ checks: p }) });
    setFetchAll({
      running: false,
      phase: 'done',
      summary: { listErrors: lists.errors, tested: res.tested, ok: res.ok, failed: res.failed },
      at: Date.now(),
    });
  } catch (err) {
    setFetchAll({ running: false, phase: 'error', error: err instanceof Error ? err.message : String(err), at: Date.now() });
    throw err;
  }
  return modelFetchAll;
});
ipcMain.handle('models:probeStatus', () => {
  const handle = anyChatHandle();
  return handle ? handle.probeStatus() : {};
});

/*
 * Ask every provider for its current list once per launch, so new models and
 * free/paid labels show up without anyone pressing the button. A saved list
 * opens the first chat at once; this replaces it a few seconds later.
 */
const AUTO_REFRESH_DELAY_MS = 8000;
const AUTO_REFRESH_RETRY_MS = 30000;
let autoRefreshPlanned = false;
function planCatalogRefresh(delay = AUTO_REFRESH_DELAY_MS) {
  if (autoRefreshPlanned) return;
  autoRefreshPlanned = true;
  setTimeout(() => {
    autoRefreshPlanned = false;
    // Offline, a resolver can only name its first model: keep the saved list.
    // A running turn must not have its provider swapped under it.
    const busy = [...tabs.values()].some((t) => t.busy || t.handle?.session?.isStreaming);
    if (!net.isOnline() || busy) return planCatalogRefresh(AUTO_REFRESH_RETRY_MS);
    // Stays true from here: one successful start-up check is enough.
    autoRefreshPlanned = true;
    refreshAllCatalogs({ startup: true })
      .then((r) => console.log(`[catalogs] start-up check: ${JSON.stringify(r.counts)} errors=${r.errors.length}`))
      .catch((err) => console.log('[catalogs] start-up check failed:', err.message));
  }, delay);
}

/* ------------------------------- ntfy ---------------------------------- */

/**
 * ntfy from the sidebar: rooms of push notifications for the user's own phone.
 *
 * The service owns the files and the live subscription; these handlers are a
 * thin surface over it. Every event it emits is forwarded to the window, so the
 * panel is redrawn by what happened rather than by asking again.
 */
ntfyService.setEmitter((type, payload) => send('ntfy:event', { type, payload }));

/** The key a tab's session goes by: its file once it has one, else the tab. */
const ntfyKeys = new Map();
function ntfyKeyFor(tabId) {
  const id = tabId || activeTabId;
  if (!id) return null;
  const file = tabs.get(id)?.handle?.session?.sessionFile;
  const key = file ? `file:${path.resolve(file)}` : `tab:${id}`;
  const previous = ntfyKeys.get(id);
  if (previous && previous !== key) ntfyService.rekey(previous, key);
  ntfyKeys.set(id, key);
  return key;
}

/** The panel shows, and the agent publishes to, the session on screen. */
function ntfyFollowActive() {
  const key = ntfyKeyFor(activeTabId);
  ntfyService.setActiveSession(key);
  return key;
}

function ntfyBoot() {
  ntfyService.load();
  ntfyFollowActive();
  return ntfyService.state();
}

ipcMain.handle('ntfy:state', async () => ntfyBoot());

ipcMain.handle('ntfy:init', async () => {
  ntfyService.load();
  ntfyFollowActive();
  const state = await ntfyService.init();
  return { ok: true, state };
});

ipcMain.handle('ntfy:setServer', async (_e, { server } = {}) => {
  const res = ntfyService.setServer(server);
  return res.ok ? { ok: true, state: res.state } : res;
});

ipcMain.handle('ntfy:setSummary', async (_e, { enabled, limit, source } = {}) => {
  const res = ntfyService.setSummary({ enabled, limit, source });
  return { ok: true, state: res.state };
});

ipcMain.handle('ntfy:addTopic', async (_e, { name } = {}) => {
  const res = ntfyService.addTopic(name);
  return { ok: true, topic: res.topic, state: res.state };
});

ipcMain.handle('ntfy:removeTopic', async () => ({ ok: true, state: ntfyService.removeTopic().state }));

ipcMain.handle('ntfy:signup', async (_e, { username, password, email } = {}) => {
  const res = await ntfyService.signUp({ username, password, email });
  return res.ok ? { ok: true, state: res.state } : res;
});

ipcMain.handle('ntfy:login', async (_e, { username, password } = {}) => {
  const res = await ntfyService.logIn({ username, password });
  return res.ok ? { ok: true, state: res.state } : res;
});

ipcMain.handle('ntfy:logout', async () => ({ ok: true, state: ntfyService.logout().state }));

ipcMain.handle('ntfy:setEnabled', async (_e, { enabled } = {}) => {
  // Bind the room to the chat that is in front first: switching on before a tab
  // was followed used to change nothing and still answer "ok" (2026-11-26).
  ntfyFollowActive();
  const res = ntfyService.setEnabled(enabled !== false);
  return { ok: res.ok !== false, error: res.error || null, state: res.state };
});

/** A tab id in a publish payload names the room it belongs to. */
function ntfySessionForPayload(payload = {}) {
  return payload.sessionKey || ntfyKeyFor(payload.tabId || activeTabId);
}

/**
 * Which provider/model a tab is on, and how to reach it with a one-shot call.
 *
 * Read from the tab rather than from settings: the answer came from *that*
 * model, so the summary should come from it too. Only providers whose key and
 * endpoint this app already holds can be reached this way; anything else says so
 * and the caller falls back to the local model.
 */
function summarizeTarget(tabId) {
  const tab = tabs.get(tabId || activeTabId) || null;
  const model = tab?.handle?.session?.model || null;
  if (!model) return null;
  const provider = String(model.provider || '');
  const baseUrls = {
    zai: ZAI_BASE_URL,
    openrouter: OPENROUTER_BASE_URL,
    kilo: KILO_BASE_URL,
    cloudflare: cloudflareAccounts.status().readable ? cloudflareBaseUrl(cloudflareAccounts.read()) : '',
    coarena: COARENA_BASE_URL,
    deepseek: DEEPSEEK_BASE_URL,
    llm7: LLM7_BASE_URL,
    nvidia: NVIDIA_BASE_URL,
    tokenharbor: TOKENHARBOR_BASE_URL,
    tokenrouter: TOKENROUTER_BASE_URL,
    zro: ZRO_BASE_URL,
    anthropic: ANTHROPIC_BASE_URL,
    google: GOOGLE_BASE_URL,
    openai: OPENAI_BASE_URL,
  };
  const stores = {
    zai: zaiKeys,
    openrouter: openrouterKeys,
    kilo: kiloKeys,
    cloudflare: cloudflareKeys,
    coarena: coarenaKeys,
    deepseek: deepseekKeys,
    llm7: llm7Keys,
    nvidia: nvidiaKeys,
    tokenharbor: tokenharborKeys,
    tokenrouter: tokenrouterKeys,
    zro: zroKeys,
    anthropic: anthropicKeys,
    google: googleKeys,
    openai: openaiKeys,
  };
  const baseUrl = baseUrls[provider] || '';
  const store = stores[provider] || null;
  const apiKey = store ? store.read() : '';
  if (!baseUrl || !apiKey) return null;
  return { provider, baseUrl, apiKey, model: model.id };
}

/**
 * Summarize a finished answer for the phone.
 *
 * The order is the user's choice, with one fallback: provider → local, or local
 * → provider. If neither can answer, the answer is shortened by cutting it, and
 * the reply says which of the three happened so a five-second phone summary is
 * never mistaken for a real one.
 */
ipcMain.handle('ntfy:summarize', async (_e, { text, limit, source, tabId } = {}) => {
  const body = String(text || '');
  const max = Number(limit) || 200;
  if (!body.trim()) return { ok: false, error: 'Nothing to summarize.' };
  const wanted = source === 'provider' ? 'provider' : 'local';
  const order = wanted === 'provider' ? ['provider', 'local'] : ['local', 'provider'];
  const tried = [];

  for (const route of order) {
    if (route === 'provider') {
      const target = summarizeTarget(tabId);
      if (!target) {
        tried.push({ route, error: 'no provider key for this model' });
        continue;
      }
      const res = await summarizeWithProvider({ ...target, text: body, limit: max });
      if (res.ok) return { ok: true, via: 'provider', summary: res.summary, model: target.model };
      tried.push({ route, error: res.error });
      continue;
    }
    // Local: start the model if it is installed and idle; it holds the GPU only
    // while this runs.
    try {
      const status = llamaCpp.status();
      if (!status.installed) {
        tried.push({ route, error: 'the local model is not installed' });
        continue;
      }
      if (!status.running) await llamaCpp.start();
      const res = await llamaCpp.summarize({ text: body, limit: max });
      return { ok: true, via: 'local', summary: res.text };
    } catch (err) {
      tried.push({ route, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return { ok: false, error: 'No summarizer answered.', tried };
});

ipcMain.handle('ntfy:setNotify', async (_e, { onSettle, mode } = {}) => ntfyService.setNotify({ onSettle, mode }));

ipcMain.handle('ntfy:publish', async (_e, payload = {}) =>
  ntfyService.publish({ ...payload, sessionKey: ntfySessionForPayload(payload) })
);

/**
 * Push a copy to the phone. The agent calls this through the same service, so a
 * long turn that finally finishes can say so without the user watching.
 */
ipcMain.handle('ntfy:notify', async (_e, { title, message, priority, tags, tabId } = {}) =>
  ntfyService.publish({ title, message, priority, tags, sessionKey: ntfySessionForPayload({ tabId }) })
);

/**
 * Push a new key (or its removal) into every open tab. Registration is live, so
 * a tab on that provider keeps working without reopening; a tab left on a
 * removed provider is moved to a model that still exists and told why.
 */
async function applyKeyToTabs({ provider, label, key, apply }) {
  let applied = 0;
  for (const [tabId, tab] of tabs) {
    try {
      const res = await apply(tab.handle, key);
      if (res?.ok) applied += 1;

      if (!key && tab.handle.session?.model?.provider === provider) {
        const fallback = (res.models || []).find((m) => m.provider !== provider) || (res.models || [])[0] || null;
        if (fallback) {
          await tab.handle.setModel(fallback.provider, fallback.id);
          sendTab(tabId, 'agent:notice', {
            text: `${label} key removed — switched to ${fallback.provider}/${fallback.id}.`,
            key: 'notice.keyRemoved',
            params: { label, provider: fallback.provider, id: fallback.id },
          });
        } else {
          sendTab(tabId, 'agent:notice', {
            text: `${label} key removed — this tab has no provider left. Add a key or sign in to FreePi.`,
            key: 'notice.keyRemovedNoProvider',
            params: { label },
          });
        }
      }

      sendTab(tabId, 'model:changed', { model: tab.handle.session?.model || null });
      sendTab(tabId, 'agent:history', { state: tabState(tabId) });
    } catch {}
  }
  return applied;
}

function applyCoarenaKeyToTabs(key) {
  return applyKeyToTabs({
    provider: COARENA_PROVIDER,
    label: 'Coarena',
    key,
    apply: (handle, next) => handle.applyCoarenaKey(next),
  });
}

function applyZroKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'zro',
    label: 'Zro',
    key,
    apply: (handle, next) => handle.applyZroKey(next),
  });
}

function applyNvidiaKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'nvidia',
    label: 'NVIDIA',
    key,
    apply: (handle, next) => handle.applyNvidiaKey(next),
  });
}

function applyTokenHarborKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'tokenharbor',
    label: 'Token Harbor',
    key,
    apply: (handle, next) => handle.applyTokenHarborKey(next),
  });
}

function applyTokenRouterKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'tokenrouter',
    label: 'TokenRouter',
    key,
    apply: (handle, next) => handle.applyTokenRouterKey(next),
  });
}

function applyLlm7KeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'llm7',
    label: 'LLM7.io',
    key,
    apply: (handle, next) => handle.applyLlm7Key(next),
  });
}

function applyDeepSeekKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'deepseek',
    label: 'DeepSeek',
    key,
    apply: (handle, next) => handle.applyDeepSeekKey(next),
  });
}

function applyAnthropicKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'anthropic',
    label: 'Claude',
    key,
    apply: (handle, next) => handle.applyAnthropicKey(next),
  });
}

function applyGoogleKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'google',
    label: 'Gemini',
    key,
    apply: (handle, next) => handle.applyGoogleKey(next),
  });
}

function applyZaiKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'zai',
    label: 'z.ai',
    key,
    apply: (handle, next) => handle.applyZaiKey(next),
  });
}

function applyOpenRouterKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'openrouter',
    label: 'OpenRouter',
    key,
    apply: (handle, next) => handle.applyOpenRouterKey(next),
  });
}

function applyKiloKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'kilo',
    label: 'Kilo',
    key,
    apply: (handle, next) => handle.applyKiloKey(next),
  });
}

/** Both halves of the Workers AI credential travel together. */
function applyCloudflareKeyToTabs(key, accountId) {
  return applyKeyToTabs({
    provider: 'cloudflare',
    label: 'Cloudflare',
    key,
    apply: (handle, next) => handle.applyCloudflareKey(next, accountId),
  });
}

function applyMistralKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'mistral',
    label: 'Mistral',
    key,
    apply: (handle, next) => handle.applyMistralKey(next),
  });
}

function applyOpenaiKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'openai',
    label: 'ChatGPT',
    key,
    apply: (handle, next) => handle.applyOpenaiKey(next),
  });
}

function applyGrokKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'grok',
    label: 'Grok',
    key,
    apply: (handle, next) => handle.applyGrokKey(next),
  });
}

function applyPollinationsKeyToTabs(key) {
  return applyKeyToTabs({
    provider: 'pollinations',
    label: 'Pollinations',
    key,
    apply: (handle, next) => handle.applyPollinationsKey(next),
  });
}

/**
 * Keys that are on disk but cannot be decrypted here.
 *
 * The picker cannot show a provider whose key it cannot read, so without this
 * channel the only symptom is providers quietly disappearing — the person sees
 * their settings gone and has nothing to explain it. Asked once at boot, and
 * again whenever Settings opens.
 */
function keyHealth() {
  return unreadableProviders([
    { provider: 'coarena', status: coarenaKeys.status() },
    { provider: 'zro', status: zroKeys.status() },
    { provider: 'nvidia', status: nvidiaKeys.status() },
    { provider: 'tokenharbor', status: tokenharborKeys.status() },
    { provider: 'tokenrouter', status: tokenrouterKeys.status() },
    { provider: 'llm7', status: llm7Keys.status() },
    { provider: 'deepseek', status: deepseekKeys.status() },
    { provider: 'anthropic', status: anthropicKeys.status() },
    { provider: 'google', status: googleKeys.status() },
    { provider: 'zai', status: zaiKeys.status() },
    { provider: 'openrouter', status: openrouterKeys.status() },
    { provider: 'kilo', status: kiloKeys.status() },
    { provider: 'cloudflare', status: cloudflareKeys.status() },
    { provider: 'cloudflare-account', status: cloudflareAccounts.status() },
    { provider: 'mistral', status: mistralKeys.status() },
    { provider: 'grok', status: grokKeys.status() },
    { provider: 'pollinations', status: pollinationsKeys.status() },
    { provider: 'openai', status: openaiKeys.status() },
  ]);
}

ipcMain.handle('providers:key-health', async () => keyHealth());

ipcMain.handle('coarena:status', async () => coarenaStatus());

ipcMain.handle('coarena:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) return { ok: false, status: coarenaKeys.status(), error: 'Enter a Coarena API key first.' };

  // A wrong key is rejected before anything touches the disk. An unreachable
  // API is not a wrong key: save it and mark it unverified.
  const check = await readCoarenaKeyInfo(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: coarenaKeys.status(), error: check.error };
  }

  try {
    coarenaKeys.save(raw);
    coarenaInfoCache = { at: 0, key: null, status: null };
    const applied = await applyCoarenaKeyToTabs(raw);
    return { ok: true, status: await coarenaStatus(), unverified: Boolean(check.offline), applied };
  } catch (err) {
    return {
      ok: false,
      status: coarenaKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('coarena:clearKey', async () => {
  try {
    coarenaKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: coarenaKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  coarenaInfoCache = { at: 0, key: null, status: null };
  const applied = await applyCoarenaKeyToTabs(null);
  return { ok: true, status: await coarenaStatus(), applied };
});

/** Zro has no key-metadata endpoint: the status is the store's own state. */
async function zroStatus() {
  return zroKeys.status();
}

ipcMain.handle('zro:status', async () => zroStatus());

ipcMain.handle('zro:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) return { ok: false, status: zroKeys.status(), error: 'Enter a Zro API key first.' };

  // A wrong key is rejected before anything touches the disk. An unreachable
  // API is not a wrong key: save it and mark it unverified.
  const check = await checkZroKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: zroKeys.status(), error: check.error };
  }

  try {
    zroKeys.save(raw);
    const applied = await applyZroKeyToTabs(raw);
    return { ok: true, status: zroKeys.status(), unverified: Boolean(check.offline), applied };
  } catch (err) {
    return {
      ok: false,
      status: zroKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('zro:clearKey', async () => {
  try {
    zroKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: zroKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyZroKeyToTabs(null);
  return { ok: true, status: zroKeys.status(), applied };
});

/**
 * NVIDIA publishes no per-key usage endpoint; the status is the store's own
 * state. SetKey also reports whether a DeepSeek Flash id is still served.
 */
async function nvidiaStatus() {
  return nvidiaKeys.status();
}

ipcMain.handle('nvidia:status', async () => nvidiaStatus());

ipcMain.handle('nvidia:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) return { ok: false, status: nvidiaKeys.status(), error: 'Enter an NVIDIA API key first.' };

  // A wrong key is rejected before anything touches the disk. An unreachable
  // API is not a wrong key: save it and mark it unverified.
  const check = await checkNvidiaKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: nvidiaKeys.status(), error: check.error };
  }

  try {
    nvidiaKeys.save(raw);
    const applied = await applyNvidiaKeyToTabs(raw);
    // A valid key with no DeepSeek Flash id means NVIDIA retired the endpoint.
    const modelMissing =
      check.ok && !(check.ids || []).some((id) => String(id).startsWith('deepseek-ai/deepseek-v4'));
    return {
      ok: true,
      status: nvidiaKeys.status(),
      unverified: Boolean(check.offline),
      modelMissing,
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: nvidiaKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('nvidia:clearKey', async () => {
  try {
    nvidiaKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: nvidiaKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyNvidiaKeyToTabs(null);
  return { ok: true, status: nvidiaKeys.status(), applied };
});

/** Token Harbor exposes no usage endpoint: the status is the store's state. */
async function tokenharborStatus() {
  return tokenharborKeys.status();
}

ipcMain.handle('tokenharbor:status', async () => tokenharborStatus());

/** TokenRouter publishes no prices or usage: the status is the store's state. */
async function tokenrouterStatus() {
  return tokenrouterKeys.status();
}

ipcMain.handle('tokenrouter:status', async () => tokenrouterStatus());

ipcMain.handle('tokenrouter:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: tokenrouterKeys.status(), error: 'Enter a TokenRouter key first.' };
  }

  // A wrong key is rejected before anything touches the disk. An unreachable
  // API is not a wrong key: save it and mark it unverified.
  const check = await checkTokenRouterKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: tokenrouterKeys.status(), error: check.error, code: check.code || null };
  }

  try {
    tokenrouterKeys.save(raw);
    const applied = await applyTokenRouterKeyToTabs(raw);
    return {
      ok: true,
      status: tokenrouterKeys.status(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: tokenrouterKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('tokenrouter:clearKey', async () => {
  try {
    tokenrouterKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: tokenrouterKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyTokenRouterKeyToTabs(null);
  return { ok: true, status: tokenrouterKeys.status(), applied };
});

ipcMain.handle('tokenharbor:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: tokenharborKeys.status(), error: 'Enter a Token Harbor key first.' };
  }

  // A wrong key is rejected before anything touches the disk. An unreachable
  // API is not a wrong key: save it and mark it unverified.
  const check = await checkTokenHarborKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: tokenharborKeys.status(), error: check.error, code: check.code || null };
  }

  try {
    tokenharborKeys.save(raw);
    const applied = await applyTokenHarborKeyToTabs(raw);
    // A working key with no free id means the dashboard has free models off.
    const modelMissing =
      check.ok && !(check.ids || []).includes('deepseek-v4.1-flash:free');
    return {
      ok: true,
      status: tokenharborKeys.status(),
      unverified: Boolean(check.offline),
      modelMissing,
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: tokenharborKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('tokenharbor:clearKey', async () => {
  try {
    tokenharborKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: tokenharborKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyTokenHarborKeyToTabs(null);
  return { ok: true, status: tokenharborKeys.status(), applied };
});

/**
 * LLM7 exposes balance only in its dashboard, so the status is the key store's
 * own state.
 */
async function llm7Status() {
  return llm7Keys.status();
}

ipcMain.handle('llm7:status', async () => llm7Status());

ipcMain.handle('llm7:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: llm7Keys.status(), error: 'Enter an LLM7 API token first.' };
  }

  // Only LLM7 saying the key itself is wrong refuses it. A rate limit or an
  // unreachable API is inconclusive, so the key is saved and marked unverified.
  const check = await checkLlm7Key(raw);
  if (!check.ok && !check.unverified) {
    return { ok: false, status: llm7Keys.status(), error: check.error, code: check.code || null };
  }

  try {
    llm7Keys.save(raw);
    const applied = await applyLlm7KeyToTabs(raw);
    return {
      ok: true,
      status: llm7Keys.status(),
      unverified: Boolean(check.unverified),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: llm7Keys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('llm7:clearKey', async () => {
  try {
    llm7Keys.clear();
  } catch (err) {
    return {
      ok: false,
      status: llm7Keys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyLlm7KeyToTabs(null);
  return { ok: true, status: llm7Keys.status(), applied };
});

/**
 * DeepSeek publishes no per-key usage endpoint; the status is the store's own
 * state. SetKey also proves the key and learns which ids are still served.
 */
async function deepseekStatus() {
  return deepseekKeys.status();
}

ipcMain.handle('deepseek:status', async () => deepseekStatus());

ipcMain.handle('deepseek:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: deepseekKeys.status(), error: 'Enter a DeepSeek API key first.' };
  }

  // A rejected key never touches the disk. A 402 or an unreachable API is not a
  // wrong key, so the key is saved and the balance is left to the first turn.
  const check = await checkDeepSeekKey(raw);
  if (!check.ok && !check.offline && check.status !== 402) {
    return { ok: false, status: deepseekKeys.status(), error: check.error, code: check.code || null };
  }

  try {
    deepseekKeys.save(raw);
    const applied = await applyDeepSeekKeyToTabs(raw);
    return {
      ok: true,
      status: deepseekKeys.status(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: deepseekKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('deepseek:clearKey', async () => {
  try {
    deepseekKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: deepseekKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyDeepSeekKeyToTabs(null);
  return { ok: true, status: deepseekKeys.status(), applied };
});

/* ------------------------- z.ai / OpenRouter / Cloudflare ---------------- */

/**
 * These three publish no per-key usage endpoint either; the status is the
 * store's own state, and SetKey proves the credential before it is written.
 *
 * Cloudflare's status carries both halves: a token with no account id is not a
 * configured provider, and the window has to say which half is missing.
 */
async function zaiStatus() {
  return zaiKeys.status();
}

ipcMain.handle('zai:status', async () => zaiStatus());

ipcMain.handle('zai:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) return { ok: false, status: zaiKeys.status(), error: 'Enter a z.ai API key first.' };

  const check = await checkZaiKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: zaiKeys.status(), error: check.error, code: check.code || null };
  }

  try {
    zaiKeys.save(raw);
    const applied = await applyZaiKeyToTabs(raw);
    return { ok: true, status: zaiKeys.status(), unverified: Boolean(check.offline), applied };
  } catch (err) {
    return {
      ok: false,
      status: zaiKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('zai:clearKey', async () => {
  try {
    zaiKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: zaiKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyZaiKeyToTabs(null);
  return { ok: true, status: zaiKeys.status(), applied };
});

async function openrouterStatus() {
  return openrouterKeys.status();
}

ipcMain.handle('openrouter:status', async () => openrouterStatus());

ipcMain.handle('openrouter:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: openrouterKeys.status(), error: 'Enter an OpenRouter API key first.' };
  }

  const check = await checkOpenRouterKey(raw);
  if (!check.ok && !check.offline) {
    return {
      ok: false,
      status: openrouterKeys.status(),
      error: check.error,
      code: check.code || null,
    };
  }

  try {
    openrouterKeys.save(raw);
    const applied = await applyOpenRouterKeyToTabs(raw);
    return { ok: true, status: openrouterKeys.status(), unverified: Boolean(check.offline), applied };
  } catch (err) {
    return {
      ok: false,
      status: openrouterKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('openrouter:clearKey', async () => {
  try {
    openrouterKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: openrouterKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyOpenRouterKeyToTabs(null);
  return { ok: true, status: openrouterKeys.status(), applied };
});

async function kiloStatus() {
  return kiloKeys.status();
}

ipcMain.handle('kilo:status', async () => kiloStatus());

ipcMain.handle('kilo:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: kiloKeys.status(), error: 'Enter a Kilo API key first.' };
  }

  const check = await checkKiloKey(raw);
  if (!check.ok && !check.offline) {
    return {
      ok: false,
      status: kiloKeys.status(),
      error: check.error,
      code: check.code || null,
    };
  }

  try {
    kiloKeys.save(raw);
    const applied = await applyKiloKeyToTabs(raw);
    return { ok: true, status: kiloKeys.status(), unverified: Boolean(check.offline), applied };
  } catch (err) {
    return {
      ok: false,
      status: kiloKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('kilo:clearKey', async () => {
  try {
    kiloKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: kiloKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyKiloKeyToTabs(null);
  return { ok: true, status: kiloKeys.status(), applied };
});

/**
 * Workers AI needs a token *and* the account its token is scoped to, so this is
 * the one provider whose form has two fields and whose status reports two.
 */
async function cloudflareStatus() {
  const token = cloudflareKeys.status();
  const account = cloudflareAccounts.status();
  return {
    ...token,
    accountConfigured: account.configured,
    accountReadable: account.readable,
    accountHint: account.hint,
    // The tick in Settings means "this provider can be used", which needs both.
    configured: Boolean(token.configured && account.configured),
    readable: Boolean(token.readable && account.readable),
  };
}

ipcMain.handle('cloudflare:status', async () => cloudflareStatus());

ipcMain.handle('cloudflare:setKey', async (_e, { key, accountId } = {}) => {
  const raw = String(key || '').trim();
  let account = String(accountId || '').trim();
  if (!raw) {
    return { ok: false, status: await cloudflareStatus(), error: 'Enter a Cloudflare API token first.' };
  }

  // The token alone is the normal path: `GET /accounts` names the account the
  // token belongs to. The old two-field form still works when given an id.
  if (!account) {
    const found = await discoverCloudflareAccount(raw);
    if (found.ok) {
      account = found.accountId;
    } else if (found.offline) {
      // Offline cannot discover an account, but a previously stored id can
      // still be used so the credential is saved unverified as before.
      const stored = cloudflareAccounts.status().readable ? cloudflareAccounts.read() : '';
      if (!stored) {
        return { ok: false, status: await cloudflareStatus(), error: found.error };
      }
      account = stored;
    } else {
      return { ok: false, status: await cloudflareStatus(), error: found.error, code: found.code || null };
    }
  }

  // The account id is checked with the token: one without the other reaches
  // nothing, and a wrong id would save cleanly and fail on the first turn.
  const check = await checkCloudflareKey(raw, account);
  if (!check.ok && !check.offline) {
    return { ok: false, status: await cloudflareStatus(), error: check.error, code: check.code || null };
  }

  try {
    cloudflareKeys.save(raw);
    cloudflareAccounts.save(account);
    const applied = await applyCloudflareKeyToTabs(raw, account);
    return {
      ok: true,
      status: await cloudflareStatus(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: await cloudflareStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('cloudflare:clearKey', async () => {
  try {
    cloudflareKeys.clear();
    cloudflareAccounts.clear();
  } catch (err) {
    return {
      ok: false,
      status: await cloudflareStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyCloudflareKeyToTabs(null, null);
  return { ok: true, status: await cloudflareStatus(), applied };
});

async function mistralStatus() {
  return mistralKeys.status();
}

ipcMain.handle('mistral:status', async () => mistralStatus());

ipcMain.handle('mistral:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: await mistralStatus(), error: 'Enter a Mistral API key first.' };
  }

  const check = await checkMistralKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: await mistralStatus(), error: check.error, code: check.code || null };
  }

  try {
    mistralKeys.save(raw);
    const applied = await applyMistralKeyToTabs(raw);
    return {
      ok: true,
      status: await mistralStatus(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: await mistralStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('mistral:clearKey', async () => {
  try {
    mistralKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: await mistralStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyMistralKeyToTabs(null);
  return { ok: true, status: await mistralStatus(), applied };
});

async function openaiStatus() {
  return openaiKeys.status();
}

ipcMain.handle('openai:status', async () => openaiStatus());

ipcMain.handle('openai:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: await openaiStatus(), error: 'Enter an OpenAI API key first.' };
  }

  // A rejected key never touches the disk; an unreachable API is not a wrong
  // key, so it is saved and left to prove itself on the first turn.
  const check = await checkOpenaiKey(raw);
  if (!check.ok && !check.offline && check.status !== 402 && check.status !== 429) {
    return { ok: false, status: await openaiStatus(), error: check.error, code: check.code || null };
  }

  try {
    openaiKeys.save(raw);
    const applied = await applyOpenaiKeyToTabs(raw);
    return {
      ok: true,
      status: await openaiStatus(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: await openaiStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('openai:clearKey', async () => {
  try {
    openaiKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: await openaiStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyOpenaiKeyToTabs(null);
  return { ok: true, status: await openaiStatus(), applied };
});

async function grokStatus() {
  return grokKeys.status();
}

ipcMain.handle('grok:status', async () => grokStatus());

ipcMain.handle('grok:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: await grokStatus(), error: 'Enter a Grok API key first.' };
  }

  const check = await checkGrokKey(raw);
  if (!check.ok && !check.offline && !check.restricted) {
    return { ok: false, status: await grokStatus(), error: check.error, code: check.code || null };
  }

  try {
    grokKeys.save(raw);
    const applied = await applyGrokKeyToTabs(raw);
    return {
      ok: true,
      status: await grokStatus(),
      unverified: Boolean(check.offline),
      // xAI accepted the key and refused the action: worth keeping, with the
      // vendor's own sentence attached so the window can repeat it.
      restricted: Boolean(check.restricted),
      detail: check.ok ? '' : check.error || '',
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: await grokStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('grok:clearKey', async () => {
  try {
    grokKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: await grokStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyGrokKeyToTabs(null);
  return { ok: true, status: await grokStatus(), applied };
});

async function pollinationsStatus() {
  return pollinationsKeys.status();
}

ipcMain.handle('pollinations:status', async () => pollinationsStatus());

ipcMain.handle('pollinations:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: await pollinationsStatus(), error: 'Enter a Pollinations API key first.' };
  }

  const check = await checkPollinationsKey(raw);
  if (!check.ok && !check.offline) {
    return { ok: false, status: await pollinationsStatus(), error: check.error, code: check.code || null };
  }

  try {
    pollinationsKeys.save(raw);
    const applied = await applyPollinationsKeyToTabs(raw);
    return {
      ok: true,
      status: await pollinationsStatus(),
      unverified: Boolean(check.offline),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: await pollinationsStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('pollinations:clearKey', async () => {
  try {
    pollinationsKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: await pollinationsStatus(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyPollinationsKeyToTabs(null);
  return { ok: true, status: await pollinationsStatus(), applied };
});

/**
 * The local vision model. Setup downloads ~5.8 GB, so it runs as its own step
 * with progress pushed to the window rather than a call that hangs for minutes;
 * every handler answers with a status the UI can paint as it is.
 */
ipcMain.handle('llamacpp:status', async () => llamaCpp.status());

ipcMain.handle('llamacpp:setup', async () => {
  try {
    const status = await llamaCpp.setup(() => send('llamacpp:progress', llamaCpp.status()));
    // The switch being on is the user asking for this model, so finishing the
    // download starts it — the card then shows one honest state instead of "on
    // but not running".
    if (status.installed && status.enabled) {
      try {
        const started = await llamaCpp.start();
        refreshLocalChatTabs();
        return { ok: true, status: started };
      } catch (err) {
        return { ok: false, status: llamaCpp.status(), error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: true, status };
  } catch (err) {
    return { ok: false, status: llamaCpp.status(), error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('llamacpp:cancel', async () => llamaCpp.cancelSetup());

/** Delete the weights and the binaries this app downloaded, and say so at once. */
ipcMain.handle('llamacpp:remove', async () => {
  try {
    const status = await llamaCpp.remove();
    send('llamacpp:progress', status);
    // The local row leaves the picker, so no chat keeps pointing at a model that
    // is no longer on disk.
    refreshLocalChatTabs();
    return { ok: true, status };
  } catch (err) {
    return { ok: false, status: llamaCpp.status(), error: err instanceof Error ? err.message : String(err) };
  }
});

/**
 * Hand every open tab the local model's new state: started, it becomes a
 * selectable row; stopped, the row goes away before it can be clicked.
 */
function refreshLocalChatTabs() {
  for (const [tabId, tab] of tabs) {
    if (typeof tab.handle?.applyLocalChat !== 'function') continue;
    try {
      tab.handle.applyLocalChat();
      sendTab(tabId, 'model:changed', { model: tab.handle.session?.model || null });
      // The picker is drawn from this state, so the row appears without a reload.
      sendTab(tabId, 'agent:history', { state: tabState(tabId) });
    } catch (err) {
      console.log(`local-chat: tab ${tabId} not refreshed: ${err?.message || err}`);
    }
  }
}

/**
 * One switch instead of start/stop buttons: on means the model is allowed to
 * run (and runs now), off means nothing on this machine runs it.
 */
ipcMain.handle('llamacpp:setEnabled', async (_e, { enabled } = {}) => {
  const on = enabled !== false;
  writePrefs({ llamaCppEnabled: on });
  llamaCpp.setEnabled(on);
  if (!on) {
    const status = await llamaCpp.stop();
    refreshLocalChatTabs();
    return { ok: true, status };
  }
  if (!llamaCpp.status().installed) return { ok: true, status: llamaCpp.status() };
  try {
    const status = await llamaCpp.start();
    refreshLocalChatTabs();
    return { ok: true, status };
  } catch (err) {
    return { ok: false, status: llamaCpp.status(), error: err instanceof Error ? err.message : String(err) };
  }
});

/**
 * Where a picture goes when the agent looks at one: sent to the model in the
 * conversation ('model'), described by the local model ('local'), or not looked
 * at all ('off'). Stored with the other preferences.
 */
const VISION_MODES = ['model', 'local', 'off'];

function visionMode() {
  const saved = readPrefs().visionMode;
  return VISION_MODES.includes(saved) ? saved : 'model';
}

ipcMain.handle('vision:get', async () => visionMode());

ipcMain.handle('vision:set', async (_e, { mode } = {}) => {
  if (!VISION_MODES.includes(mode)) return { ok: false, mode: visionMode() };
  writePrefs({ visionMode: mode });
  return { ok: true, mode };
});

/**
 * Claude publishes no per-key usage endpoint; the status is the store's own
 * state. SetKey also proves the key and learns which model ids this account can
 * reach.
 */
async function anthropicStatus() {
  return anthropicKeys.status();
}

ipcMain.handle('anthropic:status', async () => anthropicStatus());

ipcMain.handle('anthropic:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: anthropicKeys.status(), error: 'Enter a Claude API key first.' };
  }

  // A rejected key never touches the disk. A rate limit or an unreachable API
  // is not a wrong key, so the key is saved and marked unverified.
  const check = await checkAnthropicKey(raw);
  if (!check.ok && !check.offline && check.status !== 429) {
    return { ok: false, status: anthropicKeys.status(), error: check.error };
  }

  try {
    anthropicKeys.save(raw);
    const applied = await applyAnthropicKeyToTabs(raw);
    return {
      ok: true,
      status: anthropicKeys.status(),
      unverified: Boolean(check.offline || check.status === 429),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: anthropicKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('anthropic:clearKey', async () => {
  try {
    anthropicKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: anthropicKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyAnthropicKeyToTabs(null);
  return { ok: true, status: anthropicKeys.status(), applied };
});

/**
 * Gemini exposes no per-key usage endpoint either; the status is the store's
 * own state. SetKey also proves the key and learns which ids it can generate
 * with.
 */
async function googleStatus() {
  return googleKeys.status();
}

ipcMain.handle('google:status', async () => googleStatus());

ipcMain.handle('google:setKey', async (_e, { key } = {}) => {
  const raw = String(key || '').trim();
  if (!raw) {
    return { ok: false, status: googleKeys.status(), error: 'Enter a Gemini API key first.' };
  }

  // Only Google saying the key itself is wrong refuses it. A quota error or an
  // unreachable API is inconclusive, so the key is saved and marked unverified.
  const check = await checkGoogleKey(raw);
  if (!check.ok && !check.offline && check.status !== 429) {
    return { ok: false, status: googleKeys.status(), error: check.error };
  }

  try {
    googleKeys.save(raw);
    const applied = await applyGoogleKeyToTabs(raw);
    return {
      ok: true,
      status: googleKeys.status(),
      unverified: Boolean(check.offline || check.status === 429),
      applied,
    };
  } catch (err) {
    return {
      ok: false,
      status: googleKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle('google:clearKey', async () => {
  try {
    googleKeys.clear();
  } catch (err) {
    return {
      ok: false,
      status: googleKeys.status(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const applied = await applyGoogleKeyToTabs(null);
  return { ok: true, status: googleKeys.status(), applied };
});

/**
 * One provider's catalog, re-read right now without touching any other
 * provider or changing the saved key. Used by the per-provider "test /
 * refresh" button in Settings so the user can see immediately whether a key
 * reaches its gateway and how many models came back.
 */
const PROVIDER_REFRESH = {
  coarena: { store: coarenaKeys, apply: applyCoarenaKeyToTabs, label: 'Coarena' },
  zro: { store: zroKeys, apply: applyZroKeyToTabs, label: 'Zro' },
  nvidia: { store: nvidiaKeys, apply: applyNvidiaKeyToTabs, label: 'NVIDIA' },
  tokenharbor: { store: tokenharborKeys, apply: applyTokenHarborKeyToTabs, label: 'Token Harbor' },
  tokenrouter: { store: tokenrouterKeys, apply: applyTokenRouterKeyToTabs, label: 'TokenRouter' },
  llm7: { store: llm7Keys, apply: applyLlm7KeyToTabs, label: 'LLM7.io' },
  deepseek: { store: deepseekKeys, apply: applyDeepSeekKeyToTabs, label: 'DeepSeek' },
  anthropic: { store: anthropicKeys, apply: applyAnthropicKeyToTabs, label: 'Claude' },
  google: { store: googleKeys, apply: applyGoogleKeyToTabs, label: 'Gemini' },
  zai: { store: zaiKeys, apply: applyZaiKeyToTabs, label: 'z.ai' },
  openrouter: { store: openrouterKeys, apply: applyOpenRouterKeyToTabs, label: 'OpenRouter' },
  kilo: { store: kiloKeys, apply: applyKiloKeyToTabs, label: 'Kilo' },
  mistral: { store: mistralKeys, apply: applyMistralKeyToTabs, label: 'Mistral' },
  grok: { store: grokKeys, apply: applyGrokKeyToTabs, label: 'Grok' },
  pollinations: { store: pollinationsKeys, apply: applyPollinationsKeyToTabs, label: 'Pollinations' },
  openai: { store: openaiKeys, apply: applyOpenaiKeyToTabs, label: 'ChatGPT' },
  cloudflare: {
    store: cloudflareKeys,
    apply: (key) => {
      const account = cloudflareAccounts.status().readable ? cloudflareAccounts.read() : '';
      return applyCloudflareKeyToTabs(key, account);
    },
    label: 'Cloudflare',
  },
};

ipcMain.handle('provider:refresh', async (_e, { provider } = {}) => {
  const spec = PROVIDER_REFRESH[provider];
  if (!spec) return { ok: false, error: 'Unknown provider' };

  const raw = spec.store.read();
  if (!raw) return { ok: false, error: 'No key saved', provider };

  let applied = 0;
  const errors = [];
  for (const [tabId, tab] of tabs) {
    try {
      const res = await spec.apply(raw);
      if (res?.ok) applied += 1;
      else errors.push({ tabId, error: res?.error || 'refresh failed' });
    } catch (err) {
      errors.push({ tabId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { ok: applied > 0, provider, applied, errors };
});

/*
 * The last few lines the app complained about.
 *
 * The bug report used to carry the version and nothing else, so "it beeped and
 * stopped" was all a maintainer ever got. console.* is the one channel every
 * failure already goes through, so it is wrapped once, bounded, and read from
 * the report instead of a log file the renderer cannot see (2026-11-26).
 */
const recentLog = [];
const RECENT_LOG_MAX = 40;
for (const level of ['warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    try {
      const text = args
        .map((a) => (a instanceof Error ? `${a.message} ${a.stack || ''}`.trim() : typeof a === 'string' ? a : JSON.stringify(a)))
        .join(' ');
      recentLog.push(`[${level}] ${text}`.slice(0, 400));
      if (recentLog.length > RECENT_LOG_MAX) recentLog.shift();
    } catch {
      /* a logger that throws is worse than a missing line */
    }
    original(...args);
  };
}

ipcMain.handle('app:systemInfo', (_e, payload = {}) => {
  const active = activeTabId ? tabs.get(activeTabId) : null;
  const info = {
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    locale: app.getLocale(),
    dataDir: DATA_ROOT,
    packaged: app.isPackaged,
    provider: active?.handle?.session?.model?.provider || '',
  };
  const text = formatBugReport({
    error: payload?.error || '',
    context: payload?.context || {},
    info,
    // The window's own lines first: most failures never reach the main process.
    logLines: [...(Array.isArray(payload?.logLines) ? payload.logLines.slice(-10) : []), ...recentLog],
    home: os.homedir(),
    when: new Date().toISOString(),
  });
  return { ...info, text };
});

ipcMain.handle('mcp:get', () => ({
  enabled: Boolean(readPrefs().mcpEnabled),
  path: mcpConfigPath(),
  content: readMcpConfigText(),
}));

ipcMain.handle('mcp:set', (_e, { enabled, content } = {}) => {
  const check = parseMcpConfig(content);
  if (!check.ok) return { ok: false, error: check.error };
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.writeFileSync(mcpConfigPath(), `${JSON.stringify(check.value, null, 2)}\n`, 'utf8');
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  writePrefs({ mcpEnabled: Boolean(enabled) });
  return { ok: true };
});

ipcMain.handle('settings:get', async (_e, { cwd } = {}) => {
  const prefs = readPrefs();
  // Settings describes a workspace. With no tab and no remembered folder there
  // is none — do not pretend the app's own installation folder is one.
  const workspace = cwd || savedWorkspace() || null;
  const base = workspace || process.cwd();
  // Make the folders real before reporting them, so "exists" is always honest
  // and the agent never has to create them itself.
  if (workspace) ensureWorkspaceFolders(base);
  const folders = {};
  for (const kind of Object.keys(FOLDER_DEFAULTS)) {
    const configured = prefs.folders?.[kind];
    const abs = resolveFolder(kind, base);
    folders[kind] = {
      value: configured || FOLDER_DEFAULTS[kind],
      resolved: abs,
      isDefault: !configured || abs === defaultFolder(kind),
      exists: fs.existsSync(abs),
    };
  }
  // Chat history is stored per workspace, so show this workspace's own folder
  // rather than the shared parent — the user should never have to guess.
  const wsSessionsDir = workspace ? sessionDirFor(base) : null;

  return {
    workspace,
    hasWorkspace: Boolean(workspace),
    chatFolders: workspace
      ? chatFolder.chatFoldersOn(chatFolder.chatBaseOf(workspace), prefs.chatFolders)
      : false,
    folders,
    defaults: FOLDER_DEFAULTS,
    skillsDirs: [SKILLS_ROOT].filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    }),
    sessionsDir: wsSessionsDir,
    sessionsRoot: SESSIONS_ROOT,
    prefsPath: prefsPath(),
    chatBackground: readChatBackground(),
    // Shown at the top of Settings so it is obvious where this app keeps things.
    dataRoot: DATA_ROOT,
    coarena: await coarenaStatus(),
    zro: await zroStatus(),
    nvidia: await nvidiaStatus(),
    tokenharbor: await tokenharborStatus(),
    tokenrouter: await tokenrouterStatus(),
    llm7: await llm7Status(),
    deepseek: await deepseekStatus(),
    anthropic: await anthropicStatus(),
    google: await googleStatus(),
    zai: await zaiStatus(),
    openrouter: await openrouterStatus(),
    kilo: await kiloStatus(),
    cloudflare: await cloudflareStatus(),
    mistral: await mistralStatus(),
    grok: await grokStatus(),
    pollinations: await pollinationsStatus(),
    openai: await openaiStatus(),
    // Looking at a picture: which route, and is the local model ready to serve it.
    visionMode: visionMode(),
    llamacpp: llamaCpp.status(),
  };
});

/** Let the user pick a destination folder for one kind of generated file. */
ipcMain.handle('settings:pickFolder', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Choose where these files go',
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});

/** Open a folder in Explorer so the user can tidy up. */
ipcMain.handle('settings:reveal', async (_e, target) => {
  const p = String(target || '');
  if (!p) return { ok: false, error: 'No path' };
  try {
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    return await openWithSystem(p);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

// ---- window caption buttons (custom frameless title bar) ----
function winState() {
  return {
    maximized: Boolean(win && win.isMaximized()),
    fullScreen: Boolean(win && win.isFullScreen()),
  };
}

ipcMain.on('ui:log', (_e, line) => logUi(String(line || '').slice(0, 2000)));
ipcMain.on('ui:ready', () => {
  bootTrace('ui ready (renderer signalled)');
  const resolve = uiReadyResolver;
  uiReadyResolver = null;
  if (resolve) resolve();
});

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:toggleMaximize', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('win:close', () => win?.close());
ipcMain.handle('win:state', () => winState());

/** Keep the chat folder's copy of this chat's transcript current. */
function mirrorChatHistory(tab) {
  // A chat deleted while its last turn was still settling must not come back as a copy.
  if (![...tabs.values()].includes(tab)) return;
  try {
    chatHistory.mirrorTranscript(tab.cwd, tab.handle?.session?.sessionFile);
  } catch (err) {
    console.error('[chat-history]', err.message);
  }
}

/**
 * Picking a folder: write back the chats kept in chat folders anywhere under it,
 * so a chat that is not in this person's data folder comes back to the sidebar.
 */
/** Session folders of every profile on this machine, plus the old shared one. */
function sessionStoreRoots() {
  // Profiles sit in <base>/profiles/<id>. The base comes from the environment the
  // profile was opened with or, if that is missing, from the folder the open
  // profile itself lives in.
  let base = ACCOUNTS_ROOT;
  if (!base && ACTIVE_PROFILE_ID && path.basename(path.dirname(DATA_ROOT)) === 'profiles') {
    base = path.dirname(path.dirname(DATA_ROOT));
  }
  if (!base) return [];
  const roots = [path.join(base, 'sessions')];
  try {
    for (const entry of fs.readdirSync(path.join(base, 'profiles'), { withFileTypes: true })) {
      if (entry.isDirectory()) roots.push(path.join(base, 'profiles', entry.name, 'sessions'));
    }
  } catch {}
  return roots;
}

function restoreChatsFrom(folder) {
  try {
    const pulled = chatHistory.importTranscriptsFrom(folder, sessionStoreRoots());
    const { restored } = chatHistory.restoreChatHistories(folder, { sessionsRoot: SESSIONS_ROOT });
    if (pulled || restored.length) {
      sessionListCache.clear();
      console.error(`[chat-history] pulled ${pulled}, restored ${restored.length} transcript(s) under ${folder}`);
    }
    return restored.length;
  } catch (err) {
    console.error('[chat-history]', err.message);
    return 0;
  }
}

/**
 * A plain folder picked by hand, from before chat folders existed: its chats sit
 * in the sessions folder named after it, in whichever profile wrote them. Pull
 * them into this profile. Only on an explicit pick, so a chat deleted here is not
 * copied back on every sidebar refresh.
 */
function pullWorkspaceChats(folder) {
  try {
    const pulled = chatHistory.pullWorkspaceTranscripts(sessionDirName(folder), sessionStoreRoots(), SESSIONS_ROOT);
    if (pulled) {
      sessionListCache.clear();
      console.error(`[chat-history] pulled ${pulled} workspace transcript(s) for ${folder}`);
    }
    return pulled;
  } catch (err) {
    console.error('[chat-history]', err.message);
    return 0;
  }
}

/** Where a brand-new chat works: its own folder inside the picked one, if on. */
function newChatCwd(cwd) {
  const base = chatFolder.chatBaseOf(cwd);
  if (!chatFolder.chatFoldersOn(base, readPrefs().chatFolders)) return base;
  try {
    return chatFolder.ensureChatFolder(base);
  } catch (err) {
    console.error('[chat-folder]', err.message);
    return base;
  }
}

/** Where a saved chat works: the folder it was started in, on this machine. */
function savedChatCwd(cwd, sessionFile) {
  const base = chatFolder.chatBaseOf(cwd);
  const recorded = sessionFile ? sessionFileCwd(sessionFile) : null;
  const name = recorded ? String(recorded).split(/[/\\]+/).filter(Boolean).pop() : '';
  if (!chatFolder.isChatName(name)) return base;
  try {
    return chatFolder.ensureChatFolder(base, name);
  } catch {
    return base;
  }
}

/** The folder names saved chats of this workspace still work in. */
function chatFolderNamesInUse(base) {
  const names = new Set();
  for (const info of readSessionInfos(sessionDirFor(base))) {
    const name = String(info.cwd || '').split(/[/\\]+/).filter(Boolean).pop();
    if (name) names.add(name);
  }
  return names;
}

/** The folder of one saved chat on this machine, or null if it has none. */
function chatFolderOfSession(cwd, sessionFile) {
  const recorded = sessionFileCwd(sessionFile);
  const name = String(recorded || '').split(/[/\\]+/).filter(Boolean).pop();
  if (!chatFolder.isChatName(name)) return null;
  const dir = path.join(chatFolder.chatBaseOf(cwd || recorded), name);
  return chatFolder.isManagedChatFolder(dir) ? dir : null;
}

/** A chat that was never used leaves no empty folder behind. */
function discardUnusedChatFolder(tab) {
  try {
    const file = tab.handle.session.sessionFile;
    if (file && fs.existsSync(file)) return;
    if (chatFolder.isManagedChatFolder(tab.cwd) && chatFolder.countChatFiles(tab.cwd) === 0) {
      chatFolder.removeChatFolder(tab.cwd);
    }
  } catch {}
}

app.on('will-quit', () => {
  releaseBrowserControl();
  try { internalBrowser.closeAll(); } catch {}
  for (const tab of tabs.values()) discardUnusedChatFolder(tab);
});

ipcMain.handle('tab:open', async (_e, opts = {}) => {
  await loadSdk();
  let cwd = path.resolve(opts.cwd || savedWorkspace() || process.cwd());
  /*
   * A chat opened from another workspace's history folder has to come up in a
   * workspace this machine can open. Its file says /home/nt/... when it was
   * written on the other side of a VM, which is not a folder here; opening the
   * tab there would point every tool at a path that does not exist.
   */
  if (typeof opts.sessionId === 'string' && opts.sessionId.endsWith('.jsonl') && fs.existsSync(opts.sessionId)) {
    const fileDir = path.dirname(path.resolve(opts.sessionId));
    if (fileDir.toLowerCase() !== sessionDirFor(cwd).toLowerCase()) cwd = localWorkspaceFor(fileDir, cwd);
  }
  // Restoring a saved tab must not move the default workspace: only a folder the
  // user picked (or a new tab they opened) updates `lastCwd`.
  if (!opts.restore) writePrefs({ lastCwd: chatFolder.chatBaseOf(cwd) });

  // Restoring must never invent an empty conversation when the saved file is
  // gone; the caller skips that tab instead.
  if (opts.restore && opts.sessionId && !resolveSessionFile(cwd, opts.sessionId)) {
    throw new Error('saved session file not found');
  }

  /**
   * Reattach instead of duplicating.
   *
   * A window reload (Ctrl+R / Ctrl+Shift+R) throws the renderer away but leaves
   * this process — and every running agent turn — alive. The renderer then
   * boots and asks for the tabs in prefs. If we always made a new tab here, the
   * reloaded window would open a *second* tab on the same session file while
   * the first kept streaming into nothing: the reply would be written to disk
   * eventually, but the window would show the state from before, and the turn
   * would look lost.
   *
   * So when a tab is already open on the requested session, hand back that same
   * tab. The turn keeps streaming into the pane you are looking at.
   */
  if (opts.sessionId) {
    const wanted = resolveSessionFile(cwd, opts.sessionId) || opts.sessionId;
    for (const [liveId, liveTab] of tabs) {
      const liveFile = liveTab?.handle?.session?.sessionFile;
      if (!liveFile) continue;
      if (path.resolve(liveFile) === path.resolve(wanted)) {
        activeTabId = liveId;
        return { tabId: liveId, state: tabState(liveId), reused: true };
      }
    }
  }

  const tabId = opts.tabId && !tabs.has(opts.tabId) ? opts.tabId : newTabId();

  const openStarted = Date.now();
  const saved = opts.sessionId
    ? resolveSessionFile(cwd, opts.sessionId) || recentSessionFile(cwd)
    : null;
  cwd = saved ? savedChatCwd(cwd, saved) : newChatCwd(cwd);
  const manager = opts.sessionId
    ? openExisting(cwd, opts.sessionId)
    : sdk.SessionManager.create(cwd, sessionDirFor(cwd));
  bootTrace(`tab:open opened the session in ${Date.now() - openStarted}ms`);

  const state = await attachTab(tabId, manager, cwd);
  bootTrace(`tab:open attachTab done in ${Date.now() - openStarted}ms`);
  activeTabId = tabId;
  markRead(tabId);
  persistTabs();
  ntfyFollowActive();
  return { tabId, state };
});

ipcMain.handle('tab:resumeRecent', async (_e, cwd) => {
  await loadSdk();
  const base = path.resolve(cwd || savedWorkspace() || process.cwd());
  const tabId = newTabId();
  const recent = recentSessionFile(base);
  const target = recent ? savedChatCwd(base, recent) : newChatCwd(base);
  const manager = recent
    ? sdk.SessionManager.open(recent, sessionDirFor(target))
    : sdk.SessionManager.create(target, sessionDirFor(target));
  const state = await attachTab(tabId, manager, target);
  activeTabId = tabId;
  markRead(tabId);
  persistTabs();
  ntfyFollowActive();
  return { tabId, state };
});

ipcMain.handle('tab:activate', async (_e, tabId) => {
  const tab = tabs.get(tabId);
  if (!tab) throw new Error('unknown tab');
  activeTabId = tabId;
  markRead(tabId);
  ntfyFollowActive();
  if (!tabIsFreePi(tab)) {
    // Coarena has no ads; clearing the slot also clears whatever the previous
    // tab left there.
    sendTab(tabId, 'ads:show', { ad: null });
  } else if (tab.ad) {
    sendTab(tabId, 'ads:show', { ad: tab.ad });
  } else if (!tab.busy && !tab.adRotating) {
    // The launch ad may have arrived before the window was ready to show it.
    // Fetching one here keeps the sponsored bar from staying empty.
    tab.adRotating = true;
    tab.handle
      .rotateAd()
      .catch(() => {})
      .finally(() => {
        tab.adRotating = false;
      });
  }
  return tabState(tabId);
});

ipcMain.handle('tab:close', async (_e, tabId) => {
  const ntfyKey = ntfyKeys.get(tabId);
  ntfyKeys.delete(tabId);
  if (ntfyKey) ntfyService.stopSession(ntfyKey);
  const tab = tabs.get(tabId);
  if (tab) {
    for (const [qid, pending] of questions) {
      if (pending.tabId !== tabId) continue;
      questions.delete(qid);
      pending.resolve(null);
    }
    try {
      await tab.handle.session.abort();
    } catch {}
    try {
      tab.handle.dispose();
    } catch {}
    tabs.delete(tabId);
    discardUnusedChatFolder(tab);
  }
  if (activeTabId === tabId) activeTabId = tabs.keys().next().value || null;
  markRead(tabId);
  persistTabs();
  ntfyFollowActive();
  return { activeTabId };
});

ipcMain.handle('tab:list', async () => [...tabs.keys()].map(tabSummary).filter(Boolean));

// `read: true` only from a call that is actually showing this chat. The recovery
// paths read state for a session the reader is not looking at, so they must not
// clear its badge.
ipcMain.handle('tab:state', async (_e, tabId, opts = {}) => {
  if (opts && opts.read) markRead(tabId);
  return tabState(tabId || activeTabId);
});

/* --------------------------- unsent composer text ---------------------------
 * A draft belongs to the conversation, not to the tab: tab ids are made fresh on
 * every launch, session files are not. The renderer sends the composer on a
 * debounce, so a window closed mid-sentence still has the words when it opens
 * again (2026-12-06, the user's ask).
 */
const MAX_DRAFT_CHARS = 20000;
const draftsByFile = new Map();
let draftSaveTimer = null;

/**
 * A window that has not sent anything yet has no session file to hang a draft on,
 * and such a tab is not restored either way. The one shared slot keeps "I typed
 * a paragraph and closed the app" from losing it, at the cost of only the newest
 * empty chat keeping its text (shortcut: one shared key, give each empty tab its
 * own id if that ever matters).
 */
const NEW_DRAFT_KEY = '\u0000new-chat';

function draftKey(tab) {
  if (!tab) return null;
  const file = tab.handle?.session?.sessionFile;
  return file ? path.resolve(file) : NEW_DRAFT_KEY;
}

/** Load what the last run kept, dropping anything that is only whitespace. */
function loadDrafts() {
  const stored = readPrefs().drafts;
  if (!stored || typeof stored !== 'object') return;
  for (const [file, text] of Object.entries(stored)) {
    if (typeof text === 'string' && text.trim()) draftsByFile.set(file, text.slice(0, MAX_DRAFT_CHARS));
  }
}

/** One write per burst of typing, not one per keystroke. */
function saveDraftsSoon() {
  if (draftSaveTimer) return;
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    const out = {};
    for (const [file, text] of draftsByFile) {
      if (text.trim()) out[file] = text.slice(0, MAX_DRAFT_CHARS);
    }
    writePrefs({ drafts: out });
  }, 700);
  draftSaveTimer.unref?.();
}

function dropDraft(tab) {
  const key = draftKey(tab);
  if (!key || !draftsByFile.delete(key)) return;
  saveDraftsSoon();
}

ipcMain.handle('tab:draft', async (_e, { tabId, text } = {}) => {
  const key = draftKey(tabs.get(tabId));
  if (!key) return { ok: false, error: 'noFile' };
  const value = typeof text === 'string' ? text.slice(0, MAX_DRAFT_CHARS) : '';
  if (value.trim()) draftsByFile.set(key, value);
  else draftsByFile.delete(key);
  saveDraftsSoon();
  return { ok: true };
});

// The busy watchdog asks this every few seconds while a turn runs. The full
// tabState rebuilds the whole transcript, usage and stats — far too heavy to run
// on a timer in the process that is also streaming the answer.
ipcMain.handle('tab:busy', async (_e, tabId) => {
  const tab = tabs.get(tabId || activeTabId);
  return tab ? { tabId: tabId || activeTabId, busy: Boolean(tab.busy) } : null;
});

ipcMain.handle('session:list', async (_e, cwd) => listSessions(cwd || savedWorkspace() || process.cwd()));

/**
 * Search inside saved chats.
 *
 * The sidebar filters titles on its own; this answers the other half — "which
 * conversation talked about X" — by reading the files and returning the line
 * that matched. Each file is parsed to plain text first, so a hit is a sentence
 * rather than a JSON fragment.
 */
ipcMain.handle('session:search', async (_e, { cwd, q } = {}) => {
  const query = String(q || '').trim();
  if (query.length < 2) return [];
  const needle = query.toLowerCase();
  let rows = [];
  try {
    rows = await listSessions(cwd || savedWorkspace() || process.cwd());
  } catch {
    return [];
  }
  const hits = [];
  for (const row of rows) {
    let raw = '';
    try {
      // A chat is a few hundred kilobytes at most. Anything past the cap is a
      // runaway log, and reading it would stall the sidebar for no gain.
      if (fs.statSync(row.path).size > 8 * 1024 * 1024) continue;
      raw = fs.readFileSync(row.path, 'utf8');
    } catch {
      continue;
    }
    const text = sessionExport
      .parseSession(raw)
      .map((m) => m.text)
      .join('\n');
    const at = text.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    hits.push({ id: row.id, snippet: sessionExport.snippet(text, at, needle.length) });
    if (hits.length >= 50) break;
  }
  return hits;
});

/**
 * Write one saved chat out as Markdown.
 *
 * It reads the file rather than the open tab, so a chat closed an hour ago
 * exports the same way as the one on screen.
 */
ipcMain.handle('session:exportFile', async (e, { cwd, sessionPath, title } = {}) => {
  const file = resolveSessionFile(cwd || savedWorkspace() || process.cwd(), sessionPath);
  if (!file) throw new Error('session file not found');
  const messages = sessionExport.parseSession(fs.readFileSync(file, 'utf8'));
  const base =
    String(title || path.basename(file, '.jsonl'))
      .replace(/[\\/:*?"<>|]/g, ' ')
      .trim()
      .slice(0, 80) || 'chat';
  const pick = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || win, {
    defaultPath: path.join(app.getPath('downloads'), `${base}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(
    pick.filePath,
    sessionExport.toMarkdown({
      title: base,
      created: new Date().toISOString().slice(0, 10),
      messages,
    }),
    'utf8'
  );
  return { ok: true, path: pick.filePath };
});

/** The colours the user may choose, in display order. */
ipcMain.handle('session:colors', async () => SESSION_COLORS);

/**
 * Pin, unpin, colour or un-colour one saved chat.
 *
 * Addressed by session *file*, not tab: a chat in the sidebar may not be open,
 * and `/clear` replaces its tab anyway. Out-of-range values are rejected by
 * session-marks.js rather than stored.
 */
ipcMain.handle('session:mark', async (_e, { sessionPath, pinned, color } = {}) => {
  const key = sessionMarkKey(sessionPath);
  if (!key) return { ok: false, error: 'a session file is required' };
  // Refuse paths outside the store: prefs is not a general-purpose side table.
  // The key is relative to the store now, so the check is made on the path it
  // came from, lower-cased for the case-insensitive filesystem.
  const root = path.resolve(SESSIONS_ROOT).toLowerCase();
  const target = path.resolve(String(sessionPath).trim()).toLowerCase();
  if (!target.startsWith(root + path.sep)) {
    return { ok: false, error: 'session file is outside the session store' };
  }

  const patch = {};
  if (pinned !== undefined) patch.pinned = pinned === true;
  if (color !== undefined) patch.color = color;
  if (!Object.keys(patch).length) return { ok: false, error: 'nothing to change' };

  const mark = saveSessionMark(sessionPath, patch);
  return { ok: true, sessionPath, mark };
});

/**
 * Delete a saved session from disk. Any open tab using that session is closed
 * first so pi stops writing to the file before it disappears.
 */
/** What the delete confirmation has to warn about. */
ipcMain.handle('session:deletePreview', async (_e, { cwd, sessionPath } = {}) => {
  const folder = chatFolderOfSession(cwd, path.resolve(String(sessionPath || '')));
  return { folder, files: folder ? chatFolder.countChatFiles(folder) : 0 };
});

ipcMain.handle('session:delete', async (_e, { cwd, sessionPath } = {}) => {
  const target = path.resolve(String(sessionPath || ''));
  // Only ever delete inside this workspace's session store.
  const root = path.resolve(SESSIONS_ROOT);
  if (!target.startsWith(root) || !target.endsWith('.jsonl')) {
    return { ok: false, error: 'Refusing to delete a path outside the session store.' };
  }

  // Read before the file goes: it is what names the chat's folder.
  const folder = chatFolderOfSession(cwd, target);
  const closed = [];

  for (const [tabId, tab] of [...tabs.entries()]) {
    const file = tab.handle?.session?.sessionFile;
    if (file && path.resolve(file) === target) {
      try { await tab.handle.session.abort(); } catch {}
      try { tab.handle.dispose(); } catch {}
      tabs.delete(tabId);
      if (activeTabId === tabId) activeTabId = tabs.keys().next().value || null;
      markRead(tabId);
      closed.push(tab);
    }
  }

  try {
    await fs.promises.unlink(target);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  removePendingTurnFile(continuationFile(target));
  // The copy in the chat folder would be written back on the next start: drop it too.
  if (folder) {
    try {
      chatHistory.forgetTranscript(folder, target);
    } catch (err) {
      console.error('[chat-history]', err.message);
    }
  }
  sessionListCache.clear();

  // A chat with no message yet has no file to name its folder; its tab does.
  closed.forEach(discardUnusedChatFolder);

  // The chat's own folder goes with it, unless another chat still works there.
  if (
    folder &&
    !chatFolderNamesInUse(chatFolder.chatBaseOf(folder)).has(path.basename(folder)) &&
    ![...tabs.values()].some((other) => other.cwd === folder)
  ) {
    try {
      chatFolder.removeChatFolder(folder);
    } catch (err) {
      console.error('[chat-folder]', err.message);
    }
  }

  persistTabs();
  return { ok: true, activeTabId };
});

ipcMain.handle('session:rename', async (_e, { tabId, name } = {}) => {
  const { tabId: id, tab } = tabFor(tabId);
  // `setSessionName('')` clears the custom title; `null` would crash the SDK
  // (`name.replace(...)`), and the renderer sends `null` when the field is empty.
  const clean = typeof name === 'string' ? name : '';
  await tab.handle.session.setSessionName(clean);
  tab.fallbackName = clean.trim() || null;
  // A title lives in the file, not in the folder: drop the parsed list so the
  // sidebar shows the new name on its next read.
  sessionListCache.delete(sessionDirFor(tab.cwd));
  return tabSummary(id);
});

/**
 * Rename a session that is not open in a tab.
 *
 * Opening a tab just to call `setSessionName` switched the active tab and rebuilt
 * the transcript, which dropped assistant messages (including ones still
 * streaming). This opens the file, sets the name and disposes the handle
 * without touching any tab.
 */
ipcMain.handle('session:renameFile', async (_e, { cwd, sessionPath, name } = {}) => {
  await loadSdk();
  const base = path.resolve(String(cwd || savedWorkspace() || process.cwd()));
  const file = resolveSessionFile(base, String(sessionPath || ''));
  if (!file) return { ok: false, error: 'session file not found' };
  const clean = typeof name === 'string' ? name.trim() : '';
  let handle = null;
  try {
    // `SessionManager.open()` reads the JSONL and exposes `appendSessionInfo`,
    // which is exactly what the SDK's own `setSessionName()` writes. No agent
    // session or tab is needed for a rename.
    handle = sdk.SessionManager.open(file, path.dirname(file));
    if (typeof handle?.appendSessionInfo !== 'function') {
      return { ok: false, error: 'session manager cannot rename' };
    }
    handle.appendSessionInfo(clean);
    sessionListCache.delete(sessionDirFor(base));
    return { ok: true, name: clean || null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    try {
      handle?.dispose?.();
    } catch {}
  }
});

/**
 * Images this session attached to its prompts. Only files inside the chat
 * attachments folder are returned; skills, generated images and downloads are
 * deliberately left alone.
 */
function attachmentPathsForSession(sessionFile, cwd) {
  let text = '';
  try {
    text = fs.readFileSync(sessionFile, 'utf8');
  } catch {
    return [];
  }
  const dir = path.resolve(resolveFolder('attachments', cwd));
  const found = new Set();
  const re = /\[Attached image saved to:\s*([^\]\r\n]+)\]/g;
  for (const match of text.matchAll(re)) {
    const abs = path.resolve(cwd, match[1].trim());
    if (abs.startsWith(dir + path.sep) && fs.existsSync(abs)) found.add(abs);
  }
  return [...found];
}

/** What the `/clear` confirmation has to warn about. */
ipcMain.handle('session:clearPreview', async (_e, tabId) => {
  const { tab } = tabFor(tabId);
  if (!chatFolder.isManagedChatFolder(tab.cwd)) return { folder: null, files: 0 };
  return { folder: tab.cwd, files: chatFolder.countChatFiles(tab.cwd) };
});

/**
 * `/clear`: delete this conversation's text (its session file) and the images
 * it attached, then reopen the same workspace with an empty chat.
 *
 * The new chat is a genuine new session — new id, new file, and *no* context —
 * exactly like pressing "+ New", so clearing costs the same tokens as starting
 * over. Two things the user set deliberately are carried across, because losing
 * them is what made `/clear` feel like it threw the chat away:
 *
 *   name  — written back with `appendSessionInfo`, the same call a rename makes
 *   model — re-selected so clearing does not silently move you to the default
 *
 * A chat with its own folder loses that folder too, with everything in it.
 * Not touched: skills, files outside that folder, other sessions.
 */
ipcMain.handle('session:clear', async (_e, tabId) => {
  await loadSdk();
  const { tab } = tabFor(tabId);
  const cwd = tab.cwd;
  const file = tab.handle.session.sessionFile;
  const attachments = file ? attachmentPathsForSession(file, cwd) : [];
  clearPendingTurn(tab);

  // Read what the old chat was before the handle goes away. `sessionName` is
  // only set when the user named it; a derived name would come back anyway from
  // the first message of the *new* chat, so it is deliberately not carried.
  const keepName = (tab.handle.session.sessionName || '').trim();
  const keepModel = tab.handle.session.model
    ? { provider: tab.handle.session.model.provider, id: tab.handle.session.model.id }
    : null;

  try {
    await tab.handle.session.abort();
  } catch {}
  try {
    tab.handle.dispose();
  } catch {}
  tabs.delete(tabId);
  if (activeTabId === tabId) activeTabId = tabs.keys().next().value || null;
  markRead(tabId);

  let warning = null;
  let warningKey = null;
  let warningParams = null;
  if (file) {
    const target = path.resolve(file);
    const root = path.resolve(SESSIONS_ROOT);
    if (target.startsWith(root + path.sep) && target.endsWith('.jsonl')) {
      try {
        await fs.promises.unlink(target);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          warningParams = { error: err instanceof Error ? err.message : String(err) };
          warningKey = 'noticeClearUnlink';
          warning = `Chat closed, but the history file could not be deleted: ${warningParams.error}`;
        }
      }
    } else {
      warningKey = 'noticeClearOutsideStore';
      warning = 'Chat closed, but its history file is outside the app session store and was left on disk.';
    }
  }

  for (const p of attachments) {
    try {
      await fs.promises.unlink(p);
    } catch {}
  }

  // The chat's own folder goes with it, for good. Never one another tab is in.
  if (![...tabs.values()].some((other) => other.cwd === cwd)) {
    try {
      chatFolder.removeChatFolder(cwd);
    } catch (err) {
      warningParams = { error: err instanceof Error ? err.message : String(err) };
      warningKey = 'noticeClearFolder';
      warning = `Chat cleared, but its folder could not be deleted: ${warningParams.error}`;
    }
  }

  try {
    const newId = newTabId();
    const nextCwd = newChatCwd(cwd);
    const manager = sdk.SessionManager.create(nextCwd, sessionDirFor(nextCwd));
    const state = await attachTab(newId, manager, nextCwd);

    // Restore the two things the user chose. Both are best-effort: a failed
    // rename or model switch must not turn a successful clear into an error.
    if (keepName) {
      try {
        const newTab = tabs.get(newId);
        await newTab.handle.session.setSessionName(keepName);
        newTab.fallbackName = keepName;
        state.name = keepName;
      } catch {}
    }
    if (keepModel) {
      try {
        const newTab = tabs.get(newId);
        const model = await newTab.handle.setModel(keepModel.provider, keepModel.id);
        if (model) state.model = { provider: model.provider, id: model.id, name: model.name };
      } catch {}
    }

    activeTabId = newId;
    persistTabs();
    return {
      ok: true,
      tabId: newId,
      state,
      attachmentsRemoved: attachments.length,
      keptName: Boolean(keepName),
      keptModel: Boolean(state.model && keepModel),
      warning,
      warningKey,
      warningParams,
    };
  } catch (err) {
    persistTabs();
    return {
      ok: false,
      closed: true,
      warning,
      warningKey,
      warningParams,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

/**
 * Sends one prompt into a tab's session. The window's send button reaches it
 * through `prompt:send`; another tab's agent reaches it through agent_message
 * (`peer` true). Only a message from the person resets the peer hop count.
 */
async function sendPromptToTab({ tabId, text, images, mode: passedMode, peer = false } = {}) {
  const { tab } = tabFor(tabId);
  // The words are on their way to the session now, so the draft it kept is no
  // longer "unsent": a restart must not bring back a message already asked.
  dropDraft(tab);

  // A message from the person starts a fresh turn: the loop guard's window and
  // the automatic continuations it already spent are handed back.
  if (!peer) tab.peerDepth = 0;
  tab.loopNudges = 0;
  tab.pendingLoopNudge = false;
  if (tab.loopGuard) tab.loopGuard.reset();
  if (tab.textLoopGuard) tab.textLoopGuard.reset();

  /**
   * free-pi's models are text-only (the catalog declares input: ["text"]) and
   * prompt attachment handling works from disk paths:
   *   image → written into the workspace, agent views it through look_at_image
   *   file  → referenced by its existing path, agent reads it with its own tools
   */
  const imageFiles = [];
  const filePaths = [];

  for (const att of Array.isArray(images) ? images : []) {
    if (att?.kind === 'file' && typeof att.path === 'string' && att.path) {
      // Only accept a path that still exists on disk.
      if (fs.existsSync(att.path)) filePaths.push(att.path);
      continue;
    }

    const match = /^data:(image\/(?:png|jpeg|webp|gif|bmp));base64,([A-Za-z0-9+/=]+)$/.exec(
      att?.dataUri || ''
    );
    if (!match) continue;
    const ext = match[1] === 'image/jpeg' ? 'jpg' : match[1].split('/')[1];
    const dir = resolveFolder('attachments', tab.cwd);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(dir, `image-${stamp}-${imageFiles.length + 1}.${ext}`);
      fs.writeFileSync(file, Buffer.from(match[2], 'base64'));
      imageFiles.push(file);
    } catch (err) {
      sendTab(tabFor(tabId).tabId, 'agent:notice', {
        text: `Could not save attachment: ${err instanceof Error ? err.message : String(err)}`,
        key: 'notice.attachmentFailed',
        params: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  const parts = [];
  if (text) parts.push(String(text));
  if (imageFiles.length) {
    parts.push(
      imageFiles.map((f) => `[Attached image saved to: ${f}]`).join('\n') +
        '\nThe image is saved on disk. You cannot see images directly: call look_at_image with that path and a specific question to view it.'
    );
  }
  if (filePaths.length) {
    // Say what kind of file it is. The agent can only act on a video or an
    // unsupported format if it knows that is what it is — otherwise it reaches
    // for the image reader and gives up.
    const kinds = filePaths.map((f) => `${f} (${describeFile(f)})`).join('\n');
    parts.push(
      `[Attached file${filePaths.length > 1 ? 's' : ''}:\n${kinds}]` +
        '\nThese files are on disk and were not read into the conversation.' +
        ' Use your own tools on the path: read it, grep it, or run a command to inspect it.' +
        ' If a format cannot be opened directly (a video, an archive, a binary),' +
        ' work out how to handle it yourself — list what tools are available,' +
        ' extract frames or text, or explain what you cannot do — rather than assuming it is unreadable.'
    );
  }
  const promptText = parts.join('\n\n');

  // A new prompt starts a new turn: a limit remembered for the last one is not
  // this turn's story.
  tab.promptSeq = (tab.promptSeq || 0) + 1;
  tab.limitFailure = null;

  // A second prompt while the agent is running must say how to queue itself:
  // 'steer' joins this turn, 'followUp' waits for the run to finish. Idle
  // prompts carry no option at all.
  const streaming = Boolean(tab.handle.session.isStreaming);
  const options = promptOptionsFor(streaming, passedMode);
  if (!streaming || !tab.pendingContinuation) {
    tab.pendingContinuation = {
      version: 1,
      startedAt: Date.now(),
      anchor: tab.handle.session.sessionManager.getLeafId(),
      prompts: [],
      model: tab.handle.session.model
        ? { provider: tab.handle.session.model.provider, id: tab.handle.session.model.id }
        : null,
    };
  }
  tab.pendingContinuation.prompts.push(promptText);
  savePendingTurn(tab);
  // Mark busy the moment the prompt is accepted, not when the agent's
  // `agent_start` event lands. Between those two there is a window where the
  // renderer already says "working" but this process still reports idle; the
  // renderer's busy-heal (reconcileBusy) read that as a missed settle and drained
  // the next queued message early, so two queued prompts went out at once.
  tab.busy = true;
  sendTab(tabFor(tabId).tabId, 'agent:busy', { busy: true });

  // What this turn is made of, kept while it streams: if the allowance runs out
  // the session can drop both halves, and this is then the only copy of the
  // user's words and of the answer that was already half written
  // (see recoverInterruptedTurn). A steer joins the turn that is already running,
  // so it adds to that draft instead of replacing it.
  if (tab.handle.session.isStreaming && tab.turnDraft && !tab.turnDraft.done) {
    tab.turnDraft.prompts.push(promptText);
  } else {
    tab.turnDraft = { prompts: [promptText], assistant: '', tools: [], done: false };
  }

  // A context with no room left answers nothing (see ensureAnswerRoom). A steer
  // joins a turn that is already running, so it never compacts: that would abort
  // the run it is joining.
  const seq = tab.promptSeq;
  const id = tabIdForTab(tab);
  if (!tab.handle.session.isStreaming) await ensureAnswerRoom(id, tab);
  if (tabs.get(id) !== tab || !tab.pendingContinuation || tab.promptSeq !== seq) {
    return { ok: false, reason: 'cancelled' };
  }

  const run = tab.handle.session.prompt(promptText, options);

  run.catch((err) => {
    if (tab.promptSeq !== seq || !tab.pendingContinuation) return;
    if (tabs.get(id) !== tab) return;
    reportTabError(id, err instanceof Error ? err.message : String(err));
    tab.busy = false;
    sendTab(id, 'agent:busy', { busy: false });
    settleTab(id, { aborted: false, failed: true });
  });

  return { ok: true, mode: options?.streamingBehavior || null };
}

ipcMain.handle('prompt:send', (_e, args) => sendPromptToTab(args));

/**
 * Agent-to-agent messages inside this app. Each tab can see the other open tabs
 * and send one of them a message. A chain of agent-to-agent messages stops after
 * PEER_MAX_HOPS, so two agents cannot keep each other talking; a message from the
 * person resets the count.
 */
const PEER_MAX_HOPS = 3;

function peerName(tabId) {
  const s = tabSummary(tabId);
  if (!s) return null;
  return s.name || (s.cwd ? path.basename(s.cwd) : 'agent');
}

function peersFor(fromTabId) {
  const out = [];
  for (const id of tabs.keys()) {
    if (id === fromTabId) continue;
    const s = tabSummary(id);
    if (!s) continue;
    out.push({ tabId: id, name: peerName(id), cwd: s.cwd, busy: Boolean(s.busy) });
  }
  return out;
}

async function deliverPeerMessage(fromTabId, toTabId, text) {
  const from = tabs.get(fromTabId);
  const to = tabs.get(toTabId);
  if (!from || !to) return { ok: false, reason: 'No open agent has that id. Call agent_list first.' };
  if (fromTabId === toTabId) return { ok: false, reason: 'An agent cannot message itself.' };
  const depth = from.peerDepth || 0;
  if (depth >= PEER_MAX_HOPS) {
    return { ok: false, reason: 'This chain of agent messages reached its limit. Stop, and let the user decide the next step.' };
  }
  const body = String(text || '').trim();
  if (!body) return { ok: false, reason: 'The message is empty.' };

  const fromName = peerName(fromTabId) || 'another agent';
  const prompt =
    `[Message from the agent "${fromName}" in this app, not from the user]\n${body}\n\n` +
    'Answer only if the message needs an answer. To reply, use agent_message with the tab id shown in agent_list.';
  to.peerDepth = depth + 1;
  try {
    const res = await sendPromptToTab({ tabId: toTabId, text: prompt, peer: true });
    if (!res?.ok) return { ok: false, reason: 'The other agent did not accept the message.' };
  } catch (err) {
    return { ok: false, reason: `The message was not delivered: ${err instanceof Error ? err.message : String(err)}` };
  }
  const preview = body.length > 120 ? `${body.slice(0, 117)}…` : body;
  sendTab(toTabId, 'agent:notice', { key: 'notice.peerMessage', params: { from: fromName, preview } });
  return { ok: true, to: peerName(toTabId) };
}

ipcMain.handle('helper:options', (_e, tabId) => tabFor(tabId).tab.handle.helperOptions());

/** Back up a file before a helper changes it; the returned call records the diff. */
async function trackHelperFile(tabId, toolName, args) {
  const tab = tabs.get(tabId);
  const rawPath = fileToolTarget(toolName, args);
  if (!tab || !rawPath) return null;
  const file = path.isAbsolute(rawPath) ? rawPath : path.join(tab.cwd, rawPath);
  let before = '';
  let existed = true;
  try {
    before = await fs.promises.readFile(file, 'utf8');
  } catch {
    existed = false;
  }
  if (!tab.fileBackup.has(file)) tab.fileBackup.set(file, { before, existed });
  return async () => {
    try {
      const d = diffLines(before, await fs.promises.readFile(file, 'utf8'));
      if (d.added || d.removed) {
        recordChange(tab, {
          path: file,
          file: path.basename(file),
          added: d.added,
          removed: d.removed,
          hunks: d.hunks,
          truncated: d.truncated,
        });
      }
    } catch {}
  };
}

/* Pause/Play: freeze the agent between steps without killing the step in flight.
 * The gate lives in the session (see ntapi-bridge createPauseGate); here we only
 * flip it per tab and tell the window so its button can show the state. */
ipcMain.handle('prompt:pause', async (_e, tabId) => {
  const { tabId: id, tab } = tabFor(tabId);
  tab.paused = true;
  if (tab.pendingContinuation && tab.turnDraft?.assistant) {
    tab.pendingContinuation.partial = tab.turnDraft.assistant.slice(-8000);
    savePendingTurn(tab);
  }
  tab.handle.pause();
  sendTab(id, 'agent:paused', { paused: true });
  return { ok: true, paused: true };
});

ipcMain.handle('prompt:resume', async (_e, tabId) => {
  const { tabId: id, tab } = tabFor(tabId);
  tab.paused = false;
  tab.handle.resume();
  scheduleContinuation(id, tab);
  sendTab(id, 'agent:paused', { paused: false });
  return { ok: true, paused: false };
});

/** End the running turn of a tab, the way the Stop button does. */
async function abortTabTurn(tabId) {
  const { tabId: id, tab } = tabFor(tabId);
  // A paused gate would keep the *next* turn frozen after this stop; clear it.
  tab.paused = false;
  try { tab.handle.resume(); } catch {}
  // A blocked ask_user would otherwise keep the turn alive after Stop.
  for (const [qid, pending] of questions) {
    if (pending.tabId !== id) continue;
    questions.delete(qid);
    pending.resolve(null);
  }
  /*
   * Clear the flag and tell the window *before* asking the session to stop.
   *
   * `session.abort()` on a session that is already idle — or one blocked waiting
   * for an answer — can go a long time without resolving, and this handler used
   * to sit awaiting it. The result was a Stop button that did nothing while the
   * window went on saying "working", with no way out of that state. The wait is
   * bounded now, and the flag stays cleared either way: from the user's side the
   * turn is over the moment they press Stop.
   */
  tab.busy = false;
  // The user asked for this stop; it is not a spent allowance and must not send
  // the turn to another model behind their back.
  tab.limitFailure = null;
  // Nothing is put back either: a stop is meant to end the turn where it is.
  clearPendingTurn(tab);
  tab.pendingLoopNudge = false;
  tab.turnDraft = null;
  // Remembered so the abort-shaped failure this stop produces is not reported as
  // "the provider went quiet". Keyed by prompt number: a later turn's failure is
  // its own.
  tab.userAbort = { seq: tab.promptSeq || 0, at: Date.now() };
  sendTab(id, 'agent:busy', { busy: false });
  tab.handle.abortHelpers?.();
  try {
    await Promise.race([
      tab.handle.session.abort(),
      new Promise((resolve) => {
        setTimeout(resolve, 4000).unref?.();
      }),
    ]);
  } catch {}
  return { ok: true };
}

ipcMain.handle('prompt:abort', async (_e, tabId) => abortTabTurn(tabId));

ipcMain.handle('model:set', async (_e, { tabId, provider, id }) => {
  const { tabId: tid, tab } = tabFor(tabId);
  const m = await tab.handle.setModel(provider, id);
  sendTab(tid, 'model:changed', { model: m });
  if (tab.pendingContinuation && !tab.busy && !tab.handle.session.isStreaming) {
    tab.pendingContinuation.model = { provider: m.provider, id: m.id };
    tab.pendingContinuation.retryAt = null;
    tab.pendingContinuation.retries = 0;
    savePendingTurn(tab);
    scheduleContinuation(tid, tab);
  }

  // Switching providers swaps the chrome: ads only exist under FreePi.
  const freePi = tabIsFreePi(tab);
  sendTab(tid, 'ads:show', { ad: freePi ? tab.ad : null });
  if (freePi && !tab.ad && !tab.adRotating) {
    tab.adRotating = true;
    tab.handle
      .rotateAd()
      .catch(() => {})
      .finally(() => {
        tab.adRotating = false;
      });
  }
  return m;
});

/* ------------------------- session toolbox (undo etc.) ------------------ */

/**
 * Take back a message that was just sent.
 *
 * The Cancel row under a fresh message promises the words are the user's again.
 * Stopping the turn alone was not enough: the prompt had already been written
 * into the session, so the next repaint put the message straight back on screen
 * and the thing the user cancelled stayed in the transcript — worse, the abort
 * that stopped it was reported as "the provider stopped responding".
 *
 * So this stops the turn and then steps the session back over that user message.
 * A session still finishing its abort is retried briefly; if it cannot be
 * removed the window is told, instead of quietly keeping a message the reader
 * believes they cancelled.
 */
ipcMain.handle('prompt:takeBack', async (_e, tabId) => {
  const { tabId: id, tab } = tabFor(tabId);

  // Same rule as Stop: this is the user's own cancel, so its abort is not a
  // provider failure and not a spent allowance.
  tab.busy = false;
  tab.limitFailure = null;
  // And the message must not come back as a recovered turn: the point of
  // take-back is that the words are the user's again.
  clearPendingTurn(tab);
  tab.pendingLoopNudge = false;
  tab.paused = false;
  tab.handle.resume();
  tab.turnDraft = null;
  tab.userAbort = { seq: tab.promptSeq || 0, at: Date.now() };
  sendTab(id, 'agent:busy', { busy: false });

  try {
    await Promise.race([
      tab.handle.session.abort(),
      new Promise((resolve) => {
        setTimeout(resolve, 4000).unref?.();
      }),
    ]);
  } catch {}

  // The session refuses to step back while it is still streaming, so give the
  // abort a moment to land rather than reporting a cancel that did not happen.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      if (!tab.handle.session.isStreaming) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  const res = await tab.handle.undo().catch((err) => ({
    ok: false,
    reason: err instanceof Error ? err.message : String(err),
  }));
  if (res?.ok) afterHistoryChange(id);
  return { ok: Boolean(res?.ok), reason: res?.ok ? null : res?.reason || 'busy' };
});

/**
 * Retry the turn that just stopped, without asking the user to type anything.
 *
 * An out-of-credits turn ends with the question already on screen and nowhere to
 * put it: pressing Send again would file the same message a second time, and
 * retyping it is the tax this removes. So a retry starts a turn from a *custom*
 * message — it reaches the model as the continuation instruction, and
 * `display: false` keeps it out of the transcript, so the answer simply arrives
 * under the question the reader already asked.
 *
 * The session must be idle: a retry pressed while something runs would queue a
 * second turn at the wrong place. It is refused rather than queued, and the
 * window says so.
 */
const RETRY_TURN_CUSTOM_TYPE = 'ntapi.retry-turn';

ipcMain.handle('prompt:retry', async (_e, tabId) => {
  const { tabId: id, tab } = tabFor(tabId);
  return retryTurn(id, tab);
});

async function retryTurn(id, tab, automatic = false) {
  const session = tab?.handle?.session;
  if (!session) return { ok: false, reason: 'no-session' };
  if (session.isStreaming || tab.busy || tab.paused) return { ok: false, reason: 'busy' };
  if (typeof session.sendCustomMessage !== 'function') return { ok: false, reason: 'unsupported' };

  const pending = tab.pendingContinuation;
  if (automatic && !pending) return { ok: false, reason: 'no-pending-turn' };
  if (!pending) {
    tab.pendingContinuation = {
      version: 1,
      startedAt: Date.now(),
      anchor: session.sessionManager.getLeafId(),
      prompts: [],
      model: session.model ? { provider: session.model.provider, id: session.model.id } : null,
    };
    savePendingTurn(tab);
  }
  const checkpoint = tab.pendingContinuation;

  // A retry is a new attempt at this turn, so the limit written down for the
  // failed one is forgotten: it must not be reported again as this attempt's
  // own failure, and the queue hold belongs to the attempt that ended.
  tab.promptSeq = (tab.promptSeq || 0) + 1;
  tab.limitFailure = null;
  tab.lastError = null;
  // A draft with no prompts: if this attempt is also cut short, only the part of
  // the answer that arrived exists to put back — the question is already stored.
  tab.turnDraft = { prompts: [], assistant: '', tools: [], done: false };
  tab.busy = true;
  sendTab(id, 'agent:busy', { busy: true });

  // A 426 is a client-version problem, not a spent allowance: refresh the
  // version the backend now demands before the retry goes out, so pressing the
  // button fixes the cause instead of repeating the same rejected request.
  if (tab.upgradeFailure) {
    await refreshFreePiClientVersion(id, tab).catch(() => {});
    tab.upgradeFailure = false;
    tab.upgradeRetryAt = 0;
  }

  // Retrying a turn that spent its whole budget thinking must not re-send the
  // same doomed request: make room first, so the retry has an answer to give.
  if (pending?.compactBeforeRetry) {
    pending.compactBeforeRetry = false;
    savePendingTurn(tab);
    await session.compact().catch(() => {});
  } else {
    await ensureAnswerRoom(id, tab);
  }

  if (tabs.get(id) !== tab || tab.pendingContinuation !== checkpoint || !tab.busy) {
    return { ok: false, reason: 'cancelled' };
  }
  if (tab.paused) {
    tab.busy = false;
    sendTab(id, 'agent:busy', { busy: false });
    return { ok: false, reason: 'paused' };
  }
  const missing = missingContinuationPrompts(pending, session);
  const text = [
    'The previous turn was interrupted. Continue the same task from the last confirmed progress in this conversation.',
    'Check existing tool results and workspace state before acting. If an action was in flight, verify its outcome before repeating it. Do not repeat completed actions or ask the user to restate the task.',
    missing.length ? `The saved user request was:\n${missing.join('\n\n')}` : '',
    pending?.partial && !session.messages.some((m) => m.role === 'assistant' && messageTextOf(m).includes(pending.partial))
      ? `The last saved partial reply was:\n${pending.partial}` : '',
  ].filter(Boolean).join('\n\n');

  try {
    await session.sendCustomMessage(
      {
        customType: RETRY_TURN_CUSTOM_TYPE,
        content: [{ type: 'text', text }],
        display: false,
      },
      { triggerTurn: true }
    );
  } catch (err) {
    if (tabs.get(id) === tab && tab.pendingContinuation) {
      tab.busy = false;
      sendTab(id, 'agent:busy', { busy: false });
      settleTab(id, { aborted: false, failed: true });
      if (automatic) reportTabError(id, err instanceof Error ? err.message : String(err));
    }
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true };
}

/** Tokens/context for the meter. Cheap: no network, reads the session in memory. */
ipcMain.handle('session:stats', async (_e, tabId) => {
  const { tab } = tabFor(tabId);
  return safeCall(() => tab.handle.stats(), null);
});

ipcMain.handle('session:undo', async (_e, tabId) => {
  const { tabId: tid, tab } = tabFor(tabId);
  const res = await tab.handle.undo().catch((err) => ({
    ok: false,
    reason: err instanceof Error ? err.message : String(err),
  }));
  if (res.ok) afterHistoryChange(tid);
  return res;
});

ipcMain.handle('session:redo', async (_e, { tabId, entryId } = {}) => {
  const { tabId: tid, tab } = tabFor(tabId);
  const res = await tab.handle.redo(entryId).catch(() => ({ ok: false, reason: 'error' }));
  if (res.ok) afterHistoryChange(tid);
  return res;
});

ipcMain.handle('session:compact', async (_e, { tabId, instructions } = {}) => {
  const { tabId: tid, tab } = tabFor(tabId);
  const res = await tab.handle.compact(instructions).catch((err) => ({
    ok: false,
    reason: err instanceof Error ? err.message : String(err),
  }));
  if (res.ok) {
    afterHistoryChange(tid, { keepContinuation: true });
    scheduleContinuation(tid, tab);
  }
  return res;
});

/**
 * An older chunk of a chat, the one that ends just before `before`. Used when the
 * reader scrolls up past what is drawn. The chunk starts on a user message.
 */
ipcMain.handle('session:history-range', (_e, { tabId, before } = {}) => {
  const tab = tabs.get(tabId);
  if (!tab) return null;
  const { messages } = tabMessages(tab);
  const end = Number.isInteger(before) ? Math.max(0, Math.min(before, messages.length)) : messages.length;
  const from = historyChunkStart(messages, end, HISTORY_CHUNK);
  return { from, messages: messages.slice(from, end) };
});

/** Every user message of a chat, with its stored position, for "My messages". */
ipcMain.handle('session:user-index', (_e, { tabId } = {}) => {
  const tab = tabs.get(tabId);
  if (!tab) return [];
  const { messages } = tabMessages(tab);
  const out = [];
  messages.forEach((m, index) => {
    if (m && m.kind === 'user') out.push({ index, text: m.text || '', ts: m.ts });
  });
  return out;
});

ipcMain.handle('session:export', async (_e, tabId) => {
  const { tab } = tabFor(tabId);
  const res = await tab.handle.exportHtml().catch(() => ({ ok: false, path: null }));
  if (res.ok && res.path) {
    try {
      await openWithSystem(res.path);
    } catch {}
  }
  return res;
});

ipcMain.handle('session:thinking', async (_e, { tabId, level } = {}) => {
  const { tabId: tid, tab } = tabFor(tabId);
  if (level) {
    const set = safeCall(() => tab.handle.setThinking(level), null);
    writePrefs({ thinkingLevel: set || level });
    sendTab(tid, 'session:thinking', { thinking: safeCall(() => tab.handle.thinking(), null) });
  }
  return safeCall(() => tab.handle.thinking(), null);
});

/* ------------------------- review panel (changes) ------------------------ */

ipcMain.handle('changes:list', async (_e, tabId) => {
  const { tab } = tabFor(tabId);
  return {
    changes: tab.changes || [],
    revertable: (tab.changes || []).filter((c) => tab.fileBackup?.has(c.path)).length,
  };
});

/**
 * Put one file (or every changed file) back to how it was before this tab
 * touched it. Only paths the agent actually edited inside the workspace are
 * eligible, and the backup map decides that — never a path from the renderer.
 */
ipcMain.handle('changes:revert', async (_e, { tabId, path: targetPath, all } = {}) => {
  const { tab } = tabFor(tabId);
  if (!tab?.fileBackup) return { ok: false, reason: 'nothing to revert' };
  const targets = all
    ? tab.changes.map((c) => c.path).filter((p) => tab.fileBackup.has(p))
    : [targetPath].filter((p) => p && tab.fileBackup.has(p));
  if (!targets.length) return { ok: false, reason: 'nothing to revert' };

  const reverted = [];
  for (const file of targets) {
    const backup = tab.fileBackup.get(file);
    try {
      if (!backup.existed) fs.rmSync(file, { force: true });
      else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, backup.before, 'utf8');
      }
      tab.fileBackup.delete(file);
      tab.changes = tab.changes.filter((c) => c.path !== file);
      reverted.push(file);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err), reverted };
    }
  }
  sendTab(tabIdForTab(tab), 'agent:changes', { changes: tab.changes });
  return { ok: true, reverted };
});

/** This application's native window handle, as the desktop helper spells it. */
function ownWindowHandle() {
  try {
    if (!win || win.isDestroyed()) return '';
    const buffer = win.getNativeWindowHandle();
    if (!buffer || !buffer.length) return '';
    if (buffer.length >= 8) return buffer.readBigUInt64LE(0).toString();
    return String(buffer.readUInt32LE(0));
  } catch {
    return '';
  }
}

/** The message list changed underneath the renderer (undo/redo/compact). */
function afterHistoryChange(tabId, { keepContinuation = false } = {}) {
  const tab = tabs.get(tabId);
  if (!tab) return;
  if (!keepContinuation) clearPendingTurn(tab);
  sendTab(tabId, 'agent:history', { state: tabState(tabId) });
  settleTab(tabId, { aborted: false, silent: true, failed: Boolean(tab.pendingContinuation) });
}

/** `!command` — runs in the workspace and joins the session, like the CLI. */
ipcMain.handle('shell:run', async (_e, { tabId, command } = {}) => {
  const text = String(command || '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  const { tabId: tid, tab } = tabFor(tabId);
  sendTab(tid, 'agent:bashStart', { command: text });
  try {
    const result = await tab.handle.bash(
      text,
      (chunk) => sendTab(tid, 'agent:bashChunk', { command: text, chunk }),
      {}
    );
    sendTab(tid, 'agent:bashEnd', {
      command: text,
      output: result?.output ?? '',
      exitCode: result?.exitCode ?? null,
      cancelled: Boolean(result?.cancelled),
    });
    return { ok: true, exitCode: result?.exitCode ?? null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendTab(tid, 'agent:bashEnd', { command: text, output: message, exitCode: 1, cancelled: false });
    return { ok: false, reason: message };
  }
});

/* --------------------------- file index for @ --------------------------- */

const FILE_INDEX_SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.ntapi-attachments',
  '.freepi-attachments',
  'coverage',
  '.idea',
  '.vscode',
  'target',
  'vendor',
  '.turbo',
]);

function walkWorkspace(root, limit) {
  const results = [];
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length && results.length < limit) {
    const { dir, depth } = queue.shift();
    if (depth > 8) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (results.length >= limit) break;
      const name = entry.name;
      if (name.startsWith('.') && name !== '.env.example') continue;
      const full = path.join(dir, name);
      if (entry.isDirectory()) {
        if (FILE_INDEX_SKIP.has(name)) continue;
        queue.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile()) {
        results.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  }
  return results;
}

/* ------------------------- image previews (IPC) ------------------------- */

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Resolve a renderer-supplied path against the tab's workspace. Anything that
 * escapes the workspace, or a missing/empty root, is refused: the renderer must
 * not be able to read the rest of the disk through these handlers.
 */
function resolveInsideWorkspace(cwd, target) {
  if (!cwd) return null;
  const root = path.resolve(String(cwd));
  const abs = path.resolve(root, String(target || ''));
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

function resolveReadableImage(cwd, target) {
  const inside = resolveInsideWorkspace(cwd, target);
  if (inside) return inside;
  if (!target) return null;
  // A reply may name a picture outside the project (`/home/nt/Desktop/...`). The
  // right-click menu already hands those to the desktop, so the viewer accepts
  // the same path instead of sending the reader to another program (2026-12-01).
  return resolveAnyPath(cwd, target);
}

function imageMimeFor(ext) {
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/png';
}

ipcMain.handle('fs:readImage', async (_e, { cwd, path: target } = {}) => {
  const abs = resolveReadableImage(cwd, target);
  if (!abs) return { ok: false };
  const ext = path.extname(abs).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) return { ok: false };
  try {
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile() || stat.size > IMAGE_MAX_BYTES) return { ok: false };
    const buf = await fs.promises.readFile(abs);
    const mime = imageMimeFor(ext);
    return { ok: true, path: abs, mimeType: mime, dataUri: `data:${mime};base64,${buf.toString('base64')}` };
  } catch {
    return { ok: false };
  }
});

// Audio and video a tool produced. Bigger than a picture, so a file the renderer
// cannot hold is reported instead of silently skipped (2026-11-26).
const MEDIA_EXTS = new Map([
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.m4a', 'audio/mp4'],
  ['.flac', 'audio/flac'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime'],
]);
const MEDIA_MAX_BYTES = 32 * 1024 * 1024;

ipcMain.handle('fs:readMedia', async (_e, { cwd, path: target } = {}) => {
  try {
    const abs = resolveInsideWorkspace(cwd, target);
    if (!abs) return { ok: false };
    const mime = MEDIA_EXTS.get(path.extname(abs).toLowerCase());
    if (!mime) return { ok: false };
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile()) return { ok: false };
    if (stat.size > MEDIA_MAX_BYTES) return { ok: false, error: 'tooLarge' };
    const buf = await fs.promises.readFile(abs);
    return { ok: true, path: abs, mimeType: mime, size: stat.size, dataUri: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[readMedia]', message);
    return { ok: false, error: message };
  }
});

ipcMain.handle('fs:revealPath', async (_e, { cwd, path: target } = {}) => {
  try {
    const abs = resolveInsideWorkspace(cwd, target);
    if (!abs) return { ok: false, error: 'outsideWorkspace' };
    shell.showItemInFolder(abs);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[revealPath]', message);
    return { ok: false, error: message };
  }
});

/**
 * Hand a file or folder to whatever the desktop opens it with — and answer the
 * window at once.
 *
 * `shell.openPath` is the wrong tool on Linux: it asks the desktop to launch the
 * app and then waits for an answer that does not come. Measured on 2026-11-26 in
 * this very window: a `.txt`, a `.jpg` and an `.mp4` each sat for more than eight
 * seconds with no reply, so a click on a finished video ended in the renderer's
 * unusable "Error invoking remote method 'fs:openPath': reply was never sent"
 * instead of a player. `xdg-open` returns immediately and does the same job, so it
 * is spawned detached and left to finish on its own.
 */
function openWithSystem(abs) {
  if (process.platform !== 'linux') {
    return shell.openPath(abs).then((error) => ({ ok: !error, error: error || null }));
  }
  try {
    const { spawn } = require('node:child_process');
    const child = spawn('xdg-open', [abs], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return Promise.resolve({ ok: true, error: null });
  } catch (err) {
    return Promise.resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

// Every handler here answers, whatever happens inside it. A throw used to leave
// the renderer waiting forever, which surfaced as the unhelpful
// "reply was never sent" and told nobody what actually went wrong.
ipcMain.handle('fs:openPath', async (_e, { cwd, path: target } = {}) => {
  try {
    const abs = resolveInsideWorkspace(cwd, target);
    if (!abs) return { ok: false, error: 'outsideWorkspace' };
    return openWithSystem(abs);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[openPath]', message);
    return { ok: false, error: message };
  }
});

/*
 * A path the reply names, right-clicked: view it, show where it is, or copy it.
 *
 * Work lands outside the workspace — a finished clip went to ~/Videos/Clips/… —
 * and the workspace rule above refused it, so the path in the reply was text the
 * reader had to retype into a file manager (2026-11-29). The reader asked for
 * this one file by pressing on it, so any place on disk is fine. Opening is the
 * one step that hands the file to another program: a launcher, script or binary
 * would *run* there, so those are shown in their folder instead.
 */
const RUNNABLE_EXT = /\.(desktop|sh|bash|zsh|run|bin|appimage|exe|msi|bat|cmd|com|ps1|vbs|scr|jar|py|pl|rb|command|app)$/i;

function resolveAnyPath(cwd, target) {
  let p = String(target || '').trim();
  if (!p) return null;
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
  return path.resolve(cwd ? String(cwd) : os.homedir(), p);
}

async function pathAction(cwd, target, action) {
  const abs = resolveAnyPath(cwd, target);
  if (!abs) return { ok: false, error: 'noPath' };
  let stat;
  try {
    stat = await fs.promises.stat(abs);
  } catch {
    return { ok: false, error: 'missing', path: abs };
  }
  const isDir = stat.isDirectory();
  if (action === 'stat') return { ok: true, path: abs, isDir };
  if (action === 'reveal') {
    shell.showItemInFolder(abs);
    return { ok: true, path: abs, isDir };
  }
  if (action === 'open') {
    // Anything that would run instead of open: show it where it sits.
    // The exec bit counts only without an extension: a drive mounted from Windows
    // marks every file runnable, and an .mp4 there must still play.
    const bareRunnable = process.platform !== 'win32' && (stat.mode & 0o111) && !path.extname(abs);
    if (!isDir && (RUNNABLE_EXT.test(abs) || bareRunnable)) {
      shell.showItemInFolder(abs);
      return { ok: true, path: abs, isDir, revealed: true };
    }
    const res = await openWithSystem(abs);
    return { ...res, path: abs, isDir };
  }
  return { ok: false, error: 'badAction' };
}

ipcMain.handle('fs:pathAction', async (_e, { cwd, path: target, action } = {}) => {
  try {
    return await pathAction(cwd, target, String(action || ''));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[pathAction]', message);
    return { ok: false, error: message };
  }
});

/**
 * Fuzzy list for the `@` menu. Subsequence matching, so "rdmr" finds
 * "src/renderer/markdown.js". Ranked: prefix hits first, then shorter paths.
 */
ipcMain.handle('fs:listFiles', async (_e, { cwd, query } = {}) => {
  const root = cwd && fs.existsSync(cwd) ? cwd : savedWorkspace();
  if (!root) return [];
  const files = walkWorkspace(root, 4000);
  const q = String(query || '').toLowerCase().trim();
  if (!q) return files.slice(0, 60);
  const scored = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    let score = 0;
    const baseIdx = lower.lastIndexOf('/');
    const base = lower.slice(baseIdx + 1);
    if (lower.startsWith(q)) score = 100;
    else if (base.startsWith(q)) score = 80;
    else if (lower.includes(q)) score = 60 - Math.min(20, lower.length / 20);
    else {
      // subsequence
      let i = 0;
      for (const ch of lower) {
        if (ch === q[i]) i += 1;
        if (i === q.length) break;
      }
      if (i !== q.length) continue;
      score = 30 - Math.min(20, lower.length / 20);
    }
    scored.push({ file, score: score - file.split('/').length });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 40).map((s) => s.file);
});

/* ------------------------------ ask_user ------------------------------ */

ipcMain.handle('question:respond', async (_e, { id, answer } = {}) => {
  const pending = questions.get(id);
  if (!pending) return { ok: false };
  questions.delete(id);
  pending.resolve(answer === undefined || answer === null ? null : String(answer));
  return { ok: true };
});

/** Open an ad's click-through. Only https, and never inside the app window. */
ipcMain.handle('ads:open', async (_e, url) => {
  const u = String(url || '');
  if (!/^https:\/\//i.test(u)) return { ok: false, error: 'Only https links are opened.' };
  const res = await openInSystemBrowser(u);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
});

/**
 * Rotate the sponsored banner.
 *
 * Auto rotation only happens while the window is focused and no turn is
 * running, and at most once a minute. Manual clicks get a short cooldown
 * instead. Every rotation asks the backend for a fresh ad and reports the
 * impression, because that is what displaying a new creative means.
 */
ipcMain.handle('ads:rotate', async (_e, { tabId, auto = false } = {}) => {
  const tab = tabs.get(tabId || activeTabId);
  if (!tab || typeof tab.handle.rotateAd !== 'function') return { ok: false, reason: 'no-tab' };
  // The ads backend is a FreePi endpoint; asking it while a Coarena model is
  // active would fetch a banner that can never be attached to a turn.
  if (!tabIsFreePi(tab)) return { ok: false, reason: 'provider' };
  if (tab.busy) return { ok: false, reason: 'busy' };
  if (!win || win.isDestroyed() || !win.isFocused() || win.isMinimized()) {
    return { ok: false, reason: 'not-focused' };
  }
  if (tab.adRotating) return { ok: false, reason: 'rotating' };

  const now = Date.now();
  if (auto && tab.adAt && now - tab.adAt < 58_000) return { ok: false, reason: 'fresh' };
  if (!auto && tab.adManualAt && now - tab.adManualAt < 8_000) {
    return { ok: false, reason: 'cooldown' };
  }

  tab.adRotating = true;
  if (!auto) tab.adManualAt = now;
  try {
    const shown = await tab.handle.rotateAd();
    return { ok: Boolean(shown) };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    tab.adRotating = false;
  }
});

/*
 * USD → THB for the cost line. Asked for only when a paid figure is about to be
 * shown, and memoised in fx-rate.js for six hours so opening the panel does not
 * turn into a heartbeat to a currency service.
 */
ipcMain.handle('fx:usdThb', async () => fetchUsdThb());

ipcMain.handle('usage:fetch', async () => {
  // Same endpoint free-pi-cli's own usage tool calls: GET /me/stats
  try {
    const baseUrl = bridge.resolveBaseUrl();
    const jwt = await fs.promises
      .readFile(bridge.getCredentialsPath(), 'utf8')
      .then((r) => JSON.parse(r).token);
    const res = await fetch(`${baseUrl}/me/stats`, {
      headers: { authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/**
 * Who this profile is signed in as. Each local profile keeps its own token in
 * `<data root>/freepi-agent/credentials.json`, so another person signing in on
 * the same computer never shares or replaces this login.
 */
ipcMain.handle('account:status', async () => {
  const credPath = bridge.getCredentialsPath();
  let jwt = '';
  try {
    jwt = JSON.parse(await fs.promises.readFile(credPath, 'utf8')).token || '';
  } catch {}

  const result = {
    credentialsPath: credPath,
    credentialsDir: path.dirname(credPath),
    home: os.homedir(),
    hasToken: Boolean(jwt),
    guest: null,
    lane: null,
    credits: null,
    email: null,
    error: null,
  };

  if (!jwt) return result;

  try {
    const baseUrl = bridge.resolveBaseUrl();
    const res = await fetch(`${baseUrl}/me/stats`, {
      headers: { authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      result.error = `HTTP ${res.status}`;
      return result;
    }
    const data = await res.json();
    result.guest = Boolean(data.guest);
    result.lane = data.lane ?? null;
    result.credits = data.remaining_credits_today ?? null;
    result.email = data.email ?? data.user?.email ?? null;
    result.allowance = data.allowance_credits ?? null;
    result.bonus = data.bonus_wallet_credits ?? data.premium_credits ?? null;
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  return result;
});

/**
 * Free a stale session on the free-pi account — the same endpoint the CLI's
 * /close-other-session calls. Lets a user escape `concurrent_session` (the
 * account allows 4 running sessions; closed tabs still count server-side).
 */
ipcMain.handle('account:resetSession', async () =>
  resetNtapiSession({
    credentialsPath: bridge.getCredentialsPath(),
    baseUrl: bridge.resolveBaseUrl(),
  })
);

/** Open a terminal so the user can run free-pi-cli's own sign-in flow. */
ipcMain.handle('account:signIn', async () => {
  // Already signed in? Refresh instead of opening a second terminal window.
  try {
    const jwt = JSON.parse(
      await fs.promises.readFile(bridge.getCredentialsPath(), 'utf8')
    ).token;
    if (jwt) {
      const res = await fetch(`${bridge.resolveBaseUrl()}/me`, {
        headers: { authorization: `Bearer ${jwt}` },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) return { ok: true, alreadySignedIn: true };
    }
  } catch {}

  try {
    const cli = await findFreePiCli();
    if (!cli) {
      return {
        ok: false,
        error:
          'free-pi-cli is not installed. Run: npm i -g free-pi-cli',
      };
    }
    // Give the CLI its own home under this profile's data root, so the token
    // it writes there cannot land in the shared ~/.free-pi or another profile.
    const cliHome = path.join(DATA_ROOT, 'freepi-cli-home');
    const cliTokenPath = freepiPaths.legacyCredentialsPath(cliHome);
    fs.mkdirSync(cliHome, { recursive: true });
    await fs.promises.rm(cliTokenPath, { force: true });
    const cliEnv = { ...process.env, HOME: cliHome, USERPROFILE: cliHome };
    // Launch in a real terminal: the CLI needs a TTY for its login flow.
    // Run it with node explicitly. Handing a .js file to `start` lets Windows
    // open it with Windows Script Host, which fails with "Invalid character".
    // `/c` (not `/k`) closes the console as soon as the CLI exits.
    const cmd =
      process.platform === 'win32'
        ? `start "free-pi login" cmd /c node "${cli}"`
        : `x-terminal-emulator -e node ${cli} || gnome-terminal -- node ${cli}`;
    require('node:child_process').exec(cmd, { windowsHide: false, env: cliEnv }, () => {});
    watchCliLogin(bridge.getCredentialsPath(), cliTokenPath);
    return { ok: true, cli };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/** Copy the token the terminal CLI wrote for this profile into our store. */
function watchCliLogin(credentialsPath, cliTokenPath) {
  const startedAt = Date.now();
  const timer = setInterval(async () => {
    let token = '';
    try {
      token = JSON.parse(fs.readFileSync(cliTokenPath, 'utf8')).token || '';
    } catch {}
    if (token) {
      clearInterval(timer);
      try {
        await bridge.saveJwt(credentialsPath, token);
        sendAuthStatus({ status: 'done' });
      } catch {
        sendAuthStatus({ status: 'error', message: 'Signed in, but the token could not be saved.', code: 'save' });
      }
      return;
    }
    if (Date.now() - startedAt > 15 * 60 * 1000) clearInterval(timer);
  }, 1000);
  if (typeof timer.unref === 'function') timer.unref();
}

/** Delete this profile's stored token so the next start signs in fresh. */
ipcMain.handle('account:signOut', async () => {
  const credPath = bridge.getCredentialsPath();
  try {
    await fs.promises.rm(credPath, { force: true });
    await fs.promises.rm(freepiPaths.legacyCredentialsPath(path.join(DATA_ROOT, 'freepi-cli-home')), { force: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/* --------------------------- browser sign-in ---------------------------
 * Same GitHub connect flow free-pi-cli uses, but rendered inside the window:
 *   POST /auth/connect/start -> confirm code + browser link
 *   POST /auth/connect/poll  -> pending / token
 * The token is saved straight to credentials.json and never sent to the
 * renderer. If this flow fails, "Use terminal instead" still works.
 */

const AUTH_TIMEOUT_MS = 15000;
const AUTH_CONSENT_VERSION = '4';
let loginFlow = null;

function sendAuthStatus(payload) {
  send('auth:status', payload);
}

function clientReport() {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions();
    return {
      ...(o.timeZone ? { timezone: o.timeZone } : {}),
      ...(o.locale ? { locale: o.locale } : {}),
    };
  } catch {
    return {};
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authFailure(message, code = null) {
  if (loginFlow) loginFlow = null;
  sendAuthStatus({ status: 'error', message, code });
}

async function pollLoginFlow(flow) {
  const baseUrl = bridge.resolveBaseUrl();
  const credentialsPath = bridge.getCredentialsPath();
  let waitSeconds = flow.interval;
  let networkFailures = 0;

  while (!flow.cancelled && Date.now() < flow.expiresAt) {
    if (loginFlow !== flow) return;
    let res;
    try {
      res = await fetch(`${baseUrl}/auth/connect/poll`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session_id: flow.sessionId,
          poll_secret: flow.pollSecret,
          ...clientReport(),
        }),
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
      });
      networkFailures = 0;
    } catch {
      networkFailures += 1;
      if (networkFailures >= 6) {
        authFailure('Could not reach free-pi. Check your connection.', 'network');
        return;
      }
      await sleep(Math.max(waitSeconds, 5) * 1000);
      continue;
    }

    if (loginFlow !== flow) return;
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 403 && body.code === 'denied') {
        authFailure('Sign-in was denied in the browser.', 'denied');
        return;
      }
      if (res.status === 410 && body.code === 'expired') {
        authFailure('The sign-in code expired. Try again.', 'expired');
        return;
      }
      if (body.code === 'consent_required') {
        authFailure('free-pi needs consent. Use “Use terminal” once to finish signing in.', 'consent');
        return;
      }
      authFailure(body.message || `Sign-in failed (HTTP ${res.status}).`);
      return;
    }

    if (typeof body.token === 'string' && body.token) {
      try {
        await bridge.saveJwt(credentialsPath, body.token);
      } catch {
        authFailure('Signed in, but the token could not be saved.', 'save');
        return;
      }
      if (loginFlow === flow) loginFlow = null;
      sendAuthStatus({ status: 'done' });
      return;
    }

    if (body.code === 'consent_required') {
      authFailure('free-pi needs consent. Use “Use terminal” once to finish signing in.', 'consent');
      return;
    }

    if (body.status === 'pending') {
      sendAuthStatus({ status: 'pending', opened: body.opened === true });
      if (typeof body.retry_after === 'number' && body.retry_after > waitSeconds) {
        waitSeconds = body.retry_after;
      }
    }
    await sleep(waitSeconds * 1000);
  }

  if (!flow.cancelled && loginFlow === flow) {
    authFailure('The sign-in code expired. Try again.', 'expired');
  }
}

ipcMain.handle('auth:start', async () => {
  // Already signed in? Never start a second login.
  try {
    const jwt = JSON.parse(await fs.promises.readFile(bridge.getCredentialsPath(), 'utf8')).token;
    if (jwt) {
      const res = await fetch(`${bridge.resolveBaseUrl()}/me`, {
        headers: { authorization: `Bearer ${jwt}` },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) return { ok: true, alreadySignedIn: true };
    }
  } catch {}

  if (loginFlow) {
    loginFlow.cancelled = true;
    loginFlow = null;
  }

  let body;
  try {
    const res = await fetch(`${bridge.resolveBaseUrl()}/auth/connect/start`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-freepi-signin-exp': '1',
      },
      body: JSON.stringify({
        consent_version: AUTH_CONSENT_VERSION,
        client: { os: process.platform, cli_version: bridge.CLIENT_VERSION },
      }),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
    body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: body.message || `Sign-in failed (HTTP ${res.status}).` };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Could not reach free-pi: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let connectUrl;
  try {
    connectUrl = new URL(String(body.connect_url || ''));
  } catch {
    return { ok: false, error: 'The sign-in service returned an invalid link.' };
  }
  if (connectUrl.protocol !== 'https:' || !body.session_id || !body.poll_secret || !body.confirm_code) {
    return { ok: false, error: 'The sign-in service returned an incomplete response.' };
  }

  loginFlow = {
    sessionId: String(body.session_id),
    pollSecret: String(body.poll_secret),
    confirmCode: String(body.confirm_code).slice(0, 32),
    connectUrl: connectUrl.toString(),
    interval: Math.max(2, Math.min(30, Number(body.interval) || 2)),
    expiresAt: Date.now() + Math.max(60, Math.min(1800, Number(body.expires_in) || 600)) * 1000,
    cancelled: false,
  };

  let browserOpened = false;
  const opened = await openInSystemBrowser(loginFlow.connectUrl);
  browserOpened = opened.ok === true;

  pollLoginFlow(loginFlow).catch(() => {});

  return {
    ok: true,
    confirmCode: loginFlow.confirmCode,
    expiresIn: Math.max(0, Math.round((loginFlow.expiresAt - Date.now()) / 1000)),
    browserOpened,
  };
});

ipcMain.handle('auth:openBrowser', async () => {
  if (!loginFlow) return { ok: false, error: 'No sign-in is in progress.' };
  const res = await openInSystemBrowser(loginFlow.connectUrl);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
});

ipcMain.handle('auth:copyCode', async () => {
  if (!loginFlow) return { ok: false };
  clipboard.writeText(loginFlow.confirmCode);
  return { ok: true };
});

/** Open a link from a reply in the user's browser. http(s) and mailto only. */
/**
 * Read the bundled `sponsor.json`, or null if anything about it is wrong.
 *
 * A broken file must cost a link, never the sidebar: every failure path here
 * collapses to "nothing" so the window starts looking exactly as it did before
 * the sponsor existed.
 */
function readBundledSponsor() {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(SPONSOR_PATH, 'utf8'));
  } catch {
    return null;
  }
  return normalizeSponsor(raw) || null;
}

/**
 * The bundled sponsor, expressed in the feed's shape.
 *
 * Only used when there is no cache and no network: a fresh install offline still
 * shows the sponsor that shipped with the build, exactly as before the feed
 * existed. It has no creative, so the strip is text-only — which is what a build
 * from before this feature looked like anyway.
 */
function bundledPayload() {
  const bundled = readBundledSponsor();
  if (!bundled) return null;
  return {
    enabled: true,
    rotateSeconds: 0,
    updated: '',
    slots: [
      {
        id: bundled.id,
        url: bundled.url,
        text: bundled.text,
        media: null,
        clicks: sponsorClicks(bundled.id),
      },
    ],
  };
}

function sponsorClicks(id) {
  const all = readPrefs().sponsorClicks;
  if (!all || typeof all !== 'object') return 0;
  const n = Number(all[id]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

ipcMain.handle('sponsor:get', () => {
  const payload = sponsorPayload();
  if (payload.enabled) return payload;
  return bundledPayload() || { enabled: false };
});

/**
 * The bytes for one slot, fetched on demand.
 *
 * A data URL rather than a file path keeps the renderer's CSP at `img-src 'self'
 * data:` and keeps the app from ever pointing a media element at a remote host —
 * which would leak the user's IP to whoever serves the banner, on every start.
 */
ipcMain.handle('sponsor:media', async (_e, rawId) => {
  const slot = findSlot(rawId);
  if (!slot || !sponsorState.base) return { ok: false, reason: 'unknown-slot' };
  try {
    const out = await sponsorFeed.ensureMedia({ dir: SPONSOR_CACHE_DIR, base: sponsorState.base, slot });
    if (!out.ok) return { ok: false, reason: out.reason };
    return { ok: true, type: out.type, url: out.url, poster: out.poster || '' };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
});

/**
 * Count the click, then open the link.
 *
 * The count is written first on purpose: it is the number a sponsor is paying
 * for, and a browser that refuses to open does not un-click anything. A failed
 * prefs write is swallowed — the link must still work.
 *
 * The URL opened is always the one that was validated on read of the feed, never
 * anything the renderer sends, so a compromised or buggy window cannot turn this
 * into "open any URL".
 */
ipcMain.handle('sponsor:click', async (_e, rawId) => {
  const slot =
    findSlot(rawId) || (() => {
      const bundled = readBundledSponsor();
      return bundled && bundled.id === String(rawId || '') ? bundled : null;
    })();
  if (!slot) return { ok: false };
  // A slot with no link is shown, but it is not a link: a click on it is not
  // counted and no browser is opened. Applies to feed slots and the bundled
  // sponsor alike, since both resolve to the same shape above.
  if (!slot.url) return { ok: false };

  const clicks = sponsorClicks(slot.id) + 1;
  try {
    const all = readPrefs().sponsorClicks;
    writePrefs({ sponsorClicks: { ...(all && typeof all === 'object' ? all : {}), [slot.id]: clicks } });
  } catch {}

  const opened = await openInSystemBrowser(slot.url);
  if (!opened.ok) return { ok: false, clicks, error: opened.error };
  return { ok: true, clicks };
});

ipcMain.handle('app:openExternal', async (_e, url) => {
  const u = String(url || '');
  if (!/^(https?:\/\/|mailto:)/i.test(u)) return { ok: false, error: 'Only http(s) and mailto links are opened.' };
  const res = await openInSystemBrowser(u);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
});

/*
 * The licence notice that travels with the installer.
 *
 * Two bundled packages are MIT, and MIT requires its notice to be reachable from
 * the shipped program — a link to the project page is not the notice. Packaged, the
 * file sits in resources; from source it is one level above `app/`.
 */
ipcMain.handle('app:openNotices', async () => openShippedDoc('THIRD-PARTY-NOTICES.md'));

/*
 * The terms, privacy notice, security policy and licence itself.
 *
 * These are not decoration: the licence says use is governed by TERMS.md and
 * PRIVACY.md, so a person who installs the program has to be able to read them
 * without visiting a repository. They ship next to the app and open with the
 * system viewer. The list is an allowlist — the renderer names a document, never
 * a path.
 */
const SHIPPED_DOCS = new Set(['TERMS.md', 'PRIVACY.md', 'SECURITY.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']);

ipcMain.handle('app:openDoc', async (_e, name) => {
  const doc = String(name || '');
  if (!SHIPPED_DOCS.has(doc)) return { ok: false, reason: 'unknown-document' };
  return openShippedDoc(doc);
});

async function openShippedDoc(name) {
  const file = app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(__dirname, '..', '..', name);
  try {
    if (!fs.existsSync(file)) return { ok: false, reason: 'missing' };
    const opened = await openWithSystem(file);
    return { ok: opened.ok, reason: opened.error || '' };
  } catch (err) {
    return { ok: false, reason: String(err && err.message) };
  }
}

ipcMain.handle('app:copyText', async (_e, text) => {
  const value = typeof text === 'string' ? text.slice(0, 2_000_000) : '';
  if (!value) return { ok: false };
  clipboard.writeText(value);
  return { ok: true };
});

ipcMain.handle('auth:cancel', async () => {
  if (loginFlow) {
    loginFlow.cancelled = true;
    loginFlow = null;
  }
  return { ok: true };
});

ipcMain.handle('approval:respond', async (_e, { id, allow } = {}) => {
  const pending = approvals.get(id);
  if (!pending) return { ok: false };
  approvals.delete(id);

  // Answering the dialog with "allow" is a one-off: it must not quietly turn
  // into "never ask again". Only the switch in the sidebar does that.
  pending.resolve(Boolean(allow));
  return { ok: true, policy: getApprovalPolicy() };
});

/** Let the sidebar reflect which answer is in force. */
function broadcastApprovalMode() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('approval:mode', { policy: getApprovalPolicy() });
}

/** The switch itself: 'ask' | 'allow' | 'deny', remembered across restarts. */
ipcMain.handle('approval:setMode', async (_e, { policy } = {}) => {
  setApprovalPolicy(policy);
  broadcastApprovalMode();
  return { ok: true, policy: getApprovalPolicy() };
});

ipcMain.handle('approval:getMode', async () => ({ policy: getApprovalPolicy() }));

/**
 * Notice a tab that says it is working when it is not.
 *
 * The "กำลังทำงาน" pill and the held queue both wait for one message:
 * `agent:settled`. If that message never arrives — a listener that threw, a run
 * that ended through a path this process did not expect, a window that was
 * reloading at that moment — the pill stays on and the messages the user put in
 * the queue never leave it. The user cannot get out of that state either: Stop
 * has nothing to stop.
 *
 * The session object is the only authority on whether a run is still going, so
 * this asks it instead of trusting the flag. Two consecutive idle readings are
 * required, so a run that is just starting up is never cut short.
 */
const idleStreak = new Map();
setInterval(() => {
  for (const [tabId, tab] of tabs) {
    if (!tab.busy) {
      idleStreak.delete(tabId);
      continue;
    }
    const session = tab.handle?.session;
    if (!session) continue;
    if (!safeCall(() => session.isIdle, false)) {
      idleStreak.delete(tabId);
      continue;
    }
    const streak = (idleStreak.get(tabId) || 0) + 1;
    idleStreak.set(tabId, streak);
    if (streak < 2) continue;
    idleStreak.delete(tabId);
    tab.busy = false;
    logCrash('busy-heal', `idle session but a busy flag on ${tabId}`);
    sendTab(tabId, 'agent:busy', { busy: false });
    // `healed` keeps the window from announcing a finish that has already been
    // shown; what it must do is release the queue.
    settleTab(tabId, { aborted: false, healed: true, failed: Boolean(tab.pendingContinuation) });
  }
}, 4000).unref?.();

function persistTabs() {
  writePrefs({
    // Only conversations that exist on disk are worth restoring. An empty tab
    // that was never used has no file yet; restoring it would create a blank
    // session (and a server session) on every launch.
    openTabs: [...tabs.entries()]
      .map(([tabId, tab]) => {
        const file = tab.handle.session.sessionFile;
        if (!file || !fs.existsSync(file)) return null;
        return { tabId, cwd: tab.cwd, sessionFile: file };
      })
      .filter(Boolean),
  });
}

/* ------------------------------ updates ------------------------------ */

/**
 * Auto-update over GitHub Releases.
 *
 * The source repo is private, so installers are published to the public
 * `NTAPI-releases` repo (see `build.publish` in package.json). Every step is
 * user-driven: nothing is downloaded until they press the button in Settings.
 * A dev run (`npm start`) is not packaged, so electron-updater is skipped and
 * the UI says so instead of throwing.
 */
/** Where the splash leaves its pid, so the updated app can close it. */
function splashPidFile() {
  return path.join(DATA_ROOT, 'update-splash.pid');
}

/**
 * Start the separate "updating" process. It must not inherit the app's single
 * instance lock, slashes or sandbox: it is its own Electron app, pointed at the
 * same data folder so it can read the chosen language.
 */
function openUpdateSplash() {
  try {
    const { spawn } = require('node:child_process');
    // NTAPI_DATA_DIR is passed explicitly: the app can resolve its data folder
    // to a legacy path while the splash defaults to C:\NTAPI. If the two
    // disagreed, the pid file would be written where the new build does not
    // look, and the splash would sit on screen with nothing able to close it.
    const child = spawn(process.execPath, ['--ntapi-splash'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, NTAPI_DATA_DIR: DATA_ROOT },
    });
    child.unref();
  } catch (err) {
    console.log('[update] splash failed to start:', err?.message || err);
  }
}

/**
 * The updated app closes the splash the moment it is running. Also covers the
 * case where the install was cancelled: the pid file is stale, the kill fails,
 * and the splash's own six-minute timeout takes care of the window.
 */
function closeLeftoverSplash() {
  try {
    const pid = Number(fs.readFileSync(splashPidFile(), 'utf8').trim());
    if (Number.isFinite(pid) && pid > 0 && pid !== process.pid) {
      try {
        process.kill(pid);
      } catch {}
    }
  } catch {
    return;
  }
  try {
    fs.unlinkSync(splashPidFile());
  } catch {}
}

let updater = null;
let updateState = {
  status: 'idle',
  current: app.getVersion(),
  version: null,
  progress: 0,
  error: null,
  // How many published releases are newer than this build, and whether that is
  // past the window a delta can cover. `null` = not known yet.
  behind: null,
  mandatory: false,
  // What started the check: 'startup', 'manual', or 'timer'. Only the first two
  // are allowed to put a card on screen.
  origin: null,
};

function sendUpdateState() {
  send('update:status', { ...updateState, packaged: app.isPackaged, current: app.getVersion() });
}

/**
 * Releases the app expects to be able to diff against. Must match the retention
 * window in `.github/workflows/prune-releases.yml`.
 *
 * Inside the window an update is a delta of kilobytes and may download on its
 * own. Past it the blockmap of the running build has been pruned, so the only
 * possible download is the whole ~180 MB installer — there is no point in
 * letting that slide quietly, and the user does not want the public download
 * page to become an archive.
 *
 * One is what the prune workflow keeps: the user asked for a download page that
 * holds only the newest build (2026-11-21), accepting that every update is then
 * a full download — a delta needs the previous blockmap to diff against.
 */
const UPDATE_RETENTION = 1;

/** Compare `0.5.27` style versions: negative, zero, or positive. */
function compareVersions(a, b) {
  const split = (v) =>
    String(v ?? '')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

/** How many of `versions` are newer than `current`. */
function releasesBehind(versions, current) {
  if (!Array.isArray(versions)) return 0;
  return versions.filter((v) => compareVersions(v, current) > 0).length;
}

/**
 * How many published releases are newer than this build, asked from the public
 * releases repo. `null` means "not known" — offline, rate-limited, or no answer
 * — and every caller treats unknown as "do not force anything".
 */
let behindCache = { at: 0, behind: null };
async function releasesBehindNow(force = false) {
  const now = Date.now();
  if (!force && behindCache.behind !== null && now - behindCache.at < 6 * 60 * 60 * 1000) {
    return behindCache.behind;
  }
  try {
    const res = await fetch(
      'https://api.github.com/repos/Cheumklang/NTAPI-releases/releases?per_page=100',
      {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'NTAPI-update-check' },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return behindCache.behind;
    const list = await res.json();
    const versions = (Array.isArray(list) ? list : []).map((r) => r?.tag_name).filter(Boolean);
    behindCache = { at: now, behind: releasesBehind(versions, app.getVersion()) };
    return behindCache.behind;
  } catch {
    return behindCache.behind;
  }
}

/** Set by `setUpdates`; the manual "check now" button runs the same path. */
let runUpdateCheck = null;

/**
 * Where electron-updater keeps what it downloaded.
 *
 * The directory is named by `updaterCacheDirName` in `app-update.yml`; the two
 * fallbacks are there so a build without that file still finds the folder the
 * library is using instead of silently keeping nothing.
 */
function updaterCacheDir() {
  const base = app.getPath('cache');
  let configured = null;
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const found = /^updaterCacheDirName:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(yml);
    if (found) configured = found[1].trim();
  } catch {}
  const names = [
    configured,
    `${app.getName()}-updater`,
    'ntapi-updater',
  ].filter(Boolean);
  for (const name of names) {
    const dir = path.join(base, name);
    if (fs.existsSync(dir)) return dir;
  }
  return names.length ? path.join(base, names[0]) : null;
}

/**
 * Keep the installer we just downloaded, as `installer.exe`, where the *next*
 * update looks for the old file to diff against.
 *
 * electron-updater's differential download reads `<cache>/installer.exe` and
 * never writes it itself: `pending/installer.exe` is deleted once the installer
 * has run, so the old file was always missing and every update fell back to the
 * whole 181 MB — the exact complaint this fixes. Copying it once means the next
 * update only downloads the blocks that changed.
 */
function keepInstallerForNextDelta() {
  const dir = updaterCacheDir();
  if (!dir) return null;
  const from = path.join(dir, 'pending', 'installer.exe');
  const to = path.join(dir, 'installer.exe');
  try {
    if (!fs.existsSync(from)) return null;
    fs.copyFileSync(from, to);
    console.log(`[update] kept the installer for the next delta: ${to}`);
    return to;
  } catch (err) {
    console.warn('[update] could not keep the installer:', err && err.message ? err.message : err);
    return null;
  }
}

/**
 * The updater's own words, on disk.
 *
 * A console logger is invisible in a packaged Windows app, so the one
 * line that says whether a delta was used (“Download block maps (old: …, new:
 * …)”) never reached anyone. It goes to a file now, capped so it cannot grow.
 */
const UPDATE_LOG = path.join(DATA_ROOT, 'update.log');
const UPDATE_LOG_MAX = 512 * 1024;

function logUpdate(line) {
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    try {
      if (fs.statSync(UPDATE_LOG).size > UPDATE_LOG_MAX) fs.writeFileSync(UPDATE_LOG, '');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    fs.appendFileSync(UPDATE_LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {}
  console.log(`[update] ${line}`);
}

function setUpdates() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  updater = autoUpdater;
  // Small updates must reach people without them hunting for a button: the app
  // checks on its own and, when there is a delta, downloads it in the
  // background. Installation still waits for the user (or for the next quit),
  // so nothing restarts under them mid-conversation.
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  // Without this the delta-vs-full decision is invisible when someone reports
  // that an update took minutes. It goes to `<DATA_ROOT>/update.log` because a
  // packaged Windows app has no console to read.
  updater.logger = {
    info: (m) => logUpdate(String(m)),
    warn: (m) => logUpdate(`WARN ${m}`),
    error: (m) => logUpdate(`ERROR ${m}`),
    debug: () => {},
  };

  // First check a little after launch (startup is busy: splash, session load)
  // and then four times a day. Both timers are unref'd so a pending check can
  // never hold the process open at quit.
  //
  // Where an update *may* speak up: only the launch check and an explicit press
  // of "check now". A timer that fires while someone is mid-conversation is
  // allowed to download a delta quietly, never to open a card or a toast.
  const FIRST_CHECK_MS = 30_000;
  const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
  const check = async (origin = 'timer') => {
    // Decide *before* asking: electron-updater starts downloading the moment it
    // sees an update, so `autoDownload` has to be settled beforehand.
    const behind = await releasesBehindNow();
    const mandatory = Number.isFinite(behind) && behind > UPDATE_RETENTION;
    updater.autoDownload = !mandatory;
    updateState = { ...updateState, behind, mandatory, origin };
    sendUpdateState();
    try {
      await updater.checkForUpdates();
    } catch (err) {
      // Offline, GitHub down, or no release yet: say nothing in the panel — a
      // background check must not paint an error over a working app — and try
      // again on the next tick. A manual "check now" still reports its failure.
      console.warn('update check failed:', err?.message || err);
      throw err;
    }
  };
  // The first check of a session is the launch check; everything after it is a
  // timer, and a timer is not allowed to interrupt anyone.
  let launchCheckPending = true;
  const backgroundCheck = () => {
    const origin = launchCheckPending ? 'startup' : 'timer';
    launchCheckPending = false;
    return check(origin).catch(() => {});
  };
  runUpdateCheck = check;
  const first = setTimeout(backgroundCheck, FIRST_CHECK_MS);
  first.unref?.();
  const every = setInterval(backgroundCheck, CHECK_EVERY_MS);
  every.unref?.();

  const set = (patch) => {
    updateState = { ...updateState, ...patch };
    sendUpdateState();
  };

  /** Bytes as a short label — “12.4 MB”, “1.02 GB”. Empty when unknown. */
  const fmtBytes = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '';
    const mb = v / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  };

  updater.on('checking-for-update', () => set({ status: 'checking', error: null }));
  updater.on('update-available', (info) =>
    set({
      status: 'available',
      version: info?.version || null,
      error: null,
      behind: updateState.behind ?? null,
      mandatory: updateState.mandatory === true,
      // The whole installer's size, known before a byte is fetched. Someone
      // deciding whether to spend the download needs the number first; the
      // real (delta) size replaces it once the download starts.
      size: fmtBytes(info?.files?.[0]?.size) || null,
      sizeBytes: Number(info?.files?.[0]?.size) || null,
    })
  );
  updater.on('update-not-available', (info) =>
    set({ status: 'latest', version: info?.version || null, error: null })
  );
  updater.on('error', (err) => set({ status: 'error', error: String(err?.message || err) }));
  updater.on('download-progress', (p) =>
    set({
      status: 'downloading',
      progress: Math.round(p?.percent || 0),
      // Bytes moved and bytes needed, so the panel can say “2.3 of 12.4 MB”: a
      // delta reads as the few megabytes it is, not as the whole installer.
      got: fmtBytes(p?.transferred) || null,
      total: fmtBytes(p?.total) || updateState.total || null,
    })
  );
  updater.on('update-downloaded', (info) => {
    // Before the installer runs and its file is cleaned up: keep a copy so the
    // *next* update can be a delta instead of another 181 MB.
    keepInstallerForNextDelta();
    set({
      status: 'ready',
      version: info?.version || null,
      progress: 100,
      // Whatever this download actually weighed — the honest number to show
      // before an install.
      size: updateState.total || updateState.size || fmtBytes(updateState.sizeBytes) || null,
    });
  });
}

ipcMain.handle('update:state', () => ({
  ...updateState,
  packaged: app.isPackaged,
  current: app.getVersion(),
}));

ipcMain.handle('update:check', async () => {
  if (!app.isPackaged || !updater || !runUpdateCheck) {
    return { ok: false, error: 'not-packaged', packaged: app.isPackaged, current: app.getVersion() };
  }
  try {
    await runUpdateCheck('manual');
    return { ok: true, ...updateState };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('update:download', async () => {
  if (!updater) return { ok: false, error: 'not-packaged' };
  try {
    await updater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('update:install', () => {
  if (!updater) return { ok: false, error: 'not-packaged' };
  startUpdateInstall();
  return { ok: true };
});

/**
 * Quit into the installer.
 *
 * Shared by the button in Settings, the required-update card and the question
 * asked when the window is closed, because all three have to leave in exactly
 * the same state: the splash up, the new version remembered, and no window left
 * behind that the installer cannot replace.
 */
/**
 * The update question asked while the window is closing.
 *
 * Deliberately the only other moment the app brings up an update on its own:
 * launch, and quit. A person typing a prompt in between should never see it.
 * Three answers, in the order the user most likely wants them: do it now, close
 * without it (the pending installer still runs on quit, which the detail text
 * says plainly), or stay.
 */
async function askAboutUpdateOnClose(target) {
  const th = initialLang(readPrefs()) === 'th';
  const ready = updateState.status === 'ready';
  const version = updateState.version ? ` v${updateState.version}` : '';
  const buttons = ready
    ? [
        th ? 'ติดตั้งแล้วรีสตาร์ต' : 'Install and restart',
        th ? 'ปิดโปรแกรม' : 'Close',
        th ? 'ยกเลิก' : 'Cancel',
      ]
    : [
        th ? 'ดาวน์โหลดแล้วติดตั้ง' : 'Download and install',
        th ? 'ปิดโปรแกรม' : 'Close',
        th ? 'ยกเลิก' : 'Cancel',
      ];
  const message = ready
    ? th
      ? `NTAPI${version} พร้อมติดตั้งแล้ว`
      : `NTAPI${version} is ready to install`
    : th
      ? `มี NTAPI${version} ให้อัปเดต`
      : `An NTAPI update${version} is available`;
  const detail = ready
    ? th
      ? 'ติดตั้งตอนนี้แล้วโปรแกรมจะปิดและเปิดใหม่เอง — ถ้ากด “ปิดโปรแกรม” ระบบจะติดตั้งให้ตอนปิดอยู่ดี'
      : 'Installing now closes the app and opens the new version by itself. “Close” installs it on the way out anyway.'
    : th
      ? 'อัปเดตครั้งล่าสุดมีขนาดเล็กเพราะโหลดเฉพาะส่วนที่เปลี่ยน — จะดาวน์โหลดตอนนี้แล้วติดตั้งเลย หรือปิดก่อนก็ได้'
      : 'The update is small because only the changed part is downloaded. Download and install now, or close and take it later.';
  let response = 2;
  try {
    ({ response } = await dialog.showMessageBox(target, {
      type: 'question',
      buttons,
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      title: 'NTAPI',
      message,
      detail,
    }));
  } catch {
    return;
  }
  if (response === 0) {
    if (ready) {
      startUpdateInstall();
      return;
    }
    updateState = { ...updateState, origin: 'manual' };
    try {
      await updater.downloadUpdate();
      startUpdateInstall();
    } catch (err) {
      console.warn('update download while closing failed:', err?.message || err);
    }
    return;
  }
  // “Close” leaves through the door the user opened: no second question, and
  // `autoInstallOnAppQuit` still installs whatever finished downloading.
  if (response === 1) target.destroy();
}

function startUpdateInstall() {
  if (!updater) return;
  // Remembered so the next launch can thank the user and offer the coffee QR
  // once, instead of looking like nothing happened.
  writePrefs({ updatedFrom: app.getVersion() });
  // Windows cannot replace a running .exe, so the silently-installed update
  // runs right after the app quits and `true` relaunches it. Give the renderer
  // a moment first so the "installing" step is visible instead of a sudden
  // close.
  updateState = { ...updateState, status: 'installing', progress: 100, error: null };
  sendUpdateState();
  openUpdateSplash();
  // 4.5 s is long enough to read the overlay; the splash covers the rest. But the
  // splash is a second Electron process and takes a moment to draw, so quitting on
  // a timer alone could quit into empty desktop before it appeared. It writes its
  // pid once its window exists — wait for that, and give up waiting after a while
  // so a splash that never starts cannot block the update.
  const quitAt = Date.now() + 4500;
  const quitWhenCovered = () => {
    const covered = fs.existsSync(splashPidFile());
    const late = Date.now() - quitAt > 6000;
    if (covered || late) {
      updater.quitAndInstall(true, true);
      return;
    }
    setTimeout(quitWhenCovered, 120);
  };
  setTimeout(quitWhenCovered, 4500);
}

/* ---------------------------- presence ---------------------------- */

/**
 * "How many people are using NTAPI right now".
 *
 * The app posts an anonymous, per-launch id to the presence service every 45 s
 * and the service counts the ids it saw in the last 90 s. Nothing else is sent,
 * and the id is thrown away when the app closes. The heartbeat also keeps the
 * free Render instance awake, since it sleeps after 15 minutes without traffic.
 */
const PRESENCE_URL = process.env.NTAPI_PRESENCE_URL || 'https://ntapi-presence.onrender.com';
const PRESENCE_HEARTBEAT_MS = 45_000;
const PRESENCE_TIMEOUT_MS = 60_000; // a sleeping free instance needs ~50 s to wake
const PRESENCE_SESSION_ID = randomUUID();

let presenceTimer = null;
let presenceBusy = false;
let presenceState = null;

async function presenceBeat() {
  if (presenceBusy) return presenceState;
  presenceBusy = true;
  try {
    const res = await fetch(`${PRESENCE_URL}/beat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: PRESENCE_SESSION_ID }),
      signal: AbortSignal.timeout(PRESENCE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    presenceState = {
      online: Number(data.online) || 0,
      total: Number(data.total) || 0,
      at: Date.now(),
    };
  } catch (err) {
    // Offline, or the service is asleep/down: keep the last known number
    // instead of blanking the badge, and retry on the next tick.
    console.warn('[presence] heartbeat failed:', err instanceof Error ? err.message : err);
  } finally {
    presenceBusy = false;
  }
  if (win && !win.isDestroyed()) win.webContents.send('presence:state', presenceState);
  return presenceState;
}

function startPresence() {
  if (presenceTimer) return;
  presenceBeat();
  presenceTimer = setInterval(presenceBeat, PRESENCE_HEARTBEAT_MS);
  if (presenceTimer.unref) presenceTimer.unref();
}

ipcMain.handle('presence:get', async () => presenceState || (await presenceBeat()));

/* ---------------------------- notifications ---------------------------- */

/**
 * Native Windows toast for a finished session, raised only while the app is in
 * the background. Clicking it brings the window back.
 */
ipcMain.handle('notify:done', (_event, payload = {}) => {
  if (!win || win.isDestroyed() || win.isFocused()) return { ok: false, reason: 'focused' };
  if (!Notification.isSupported()) return { ok: false, reason: 'unsupported' };
  try {
    const notice = new Notification({
      title: String(payload.title || 'NTAPI'),
      body: String(payload.body || ''),
      // The renderer plays its own chime; a second sound would double up.
      silent: true,
    });
    notice.on('click', () => {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });
    notice.show();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

/* ------------------------------ boot ------------------------------ */

/* ----------------------------- browser IPC ----------------------------- */

/** Where the unpacked extension lives, packaged or not. */
function browserExtensionDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'browser-extension')
    : path.join(__dirname, '..', 'browser-extension');
}

function browserStatus() {
  const s = browserBridge.status();
  return {
    enabled: s.enabled,
    connected: s.connected,
    port: s.port,
    installed: fs.existsSync(path.join(browserExtensionDir(), 'manifest.json')),
    mode: s.mode,
    engine: s.mode,
    extensionConnected: s.extensionConnected,
    internalTabs: s.internalTabs,
  };
}

ipcMain.handle('browser:status', async () => browserStatus());

ipcMain.handle('browser:setEngine', async (_e, { engine } = {}) => {
  const next = engine === 'extension' ? 'extension' : 'internal';
  const prefs = readPrefs();
  const prev = prefs.browserBridge && typeof prefs.browserBridge === 'object' ? prefs.browserBridge : {};
  writePrefs({ browserBridge: { ...prev, engine: next } });
  browserBridge.setMode(next);
  // Refs were minted by the engine that is no longer selected; a ref from
  // the extension must never resolve to an element in the NTAPI browser.
  try { bridge.clearSnapshotTable(); } catch {}
  return browserStatus();
});

ipcMain.handle('browser:openWindow', async () => {
  try {
    const tab = await internalBrowser.openWindow();
    return { ok: true, ...tab };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle('browser:installInfo', async () => ({
  folder: browserExtensionDir(),
  chromeUrl: CHROME_EXTENSIONS_URL,
}));

ipcMain.handle('browser:openFolder', async () => {
  const dir = browserExtensionDir();
  return openWithSystem(dir);
});

ipcMain.handle('system:getState', () => systemState());
ipcMain.handle('system:installStop', () => installGnomeStopShortcut());

ipcMain.handle('system:probe', async () => {
  if (!systemAdapter) return { ok: false, code: 'UNSUPPORTED', reason: 'Desktop control is not available on this computer yet.' };
  return systemAdapter.available();
});

ipcMain.handle('system:setEnabled', async (_e, { enabled } = {}) => setSystemControl(Boolean(enabled)));

app.whenReady().then(async () => {
  // The second copy quits above; make sure it never builds a window or opens
  // the presence port on its way out.
  if (!hasSingleInstanceLock) return;
  bootTrace('app ready');

  // A switch left on from the previous run comes back with its escape hatch:
  // handing out access for a new session without a way to take it back is the
  // one combination that must not exist.
  if (systemEnabled()) registerSystemHotkey();

  /*
   * Chromium keeps its accessibility tree switched off until something asks for
   * it, and with it off the agent can read every window on the desktop except
   * this one: a snapshot of NTAPI itself answered with the window and a render
   * pane, no controls, no chat box, no send button. Turning it on is what lets
   * the desktop tools work in the app that hosts them - the agent pressing its
   * own buttons instead of only other applications'.
   */
  try {
    app.setAccessibilitySupportEnabled(true);
  } catch {}

  // One-time cleanup: rename the old "--C--Users-...--" history folders.
  try {
    await migrateSessionDirs();
  } catch {}
  bootTrace('session dirs migrated');

  // Adopt whatever client version the backend currently accepts, so a build cut
  // months ago never pins a machine without free-pi-cli to a number the backend
  // will reject. Failure is silent: the hardcoded floor stays in force.
  clientVersionReady = resolveClientVersionFloor({
    baseUrl: process.env.FREEPI_BASE_URL || 'https://api.freepi.ai',
  }).catch(() => {});

  // Re-adopt the client version the backend accepts at intervals, so a build
  // cut months ago never keeps sending a version the backend has started
  // rejecting after it raises `min`. Users never see 426 upgrade_required and
  // never have to wait for a new build. Best effort: silent failures, and the
  // adopted version only ever moves up.
  setInterval(async () => {
    try {
      const baseUrl = process.env.FREEPI_BASE_URL || 'https://api.freepi.ai';
      const next = await upgradedClientVersion({
        baseUrl,
        sent: detectClientVersion({ env: process.env }),
      });
      if (next) process.env.FREEPI_CLIENT_VERSION = next;
    } catch {}
  }, 5 * 60 * 1000).unref?.();

  /*
   * The window comes before the SDK, and before anything that can be slow.
   *
   * Resolving the SDK is a ~1.5 s synchronous require, and it used to happen
   * first, so the desktop stayed empty for all of it. The window paints its own
   * shell while that require runs; the renderer's boot call, which needs the
   * SDK for the chat list, queues behind it and answers a moment later.
   *
   * The update splash left by the old build stays up until this window has
   * actually painted: closing it earlier left a stretch of empty desktop that
   * looked like the app had failed to come back.
   */
  createWindow();
  bootTrace('window created');

  // The SDK loads after the page has loaded, so the window is already on screen
  // and answering when the synchronous load begins. A tab request that arrives
  // earlier simply waits for the same load.
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      loadSdk().catch((err) => {
        dialog.showErrorBox('pi SDK not found', err.message);
        app.quit();
      });
    }, 50);
  });

  // The build just replaced itself. Say so once — and put the coffee QR in
  // front of the person at the moment they are most likely to feel like it.
  // `updatedFrom` is written by `update:install` right before the installer
  // runs, so this only fires on the first launch of a new version, never on an
  // ordinary start.
  if (winUiReady) {
    winUiReady.then(() => {
      const from = readPrefs().updatedFrom;
      if (!from || from === app.getVersion()) return;
      writePrefs({ updatedFrom: null });
      setTimeout(() => send('app:updated', { from, to: app.getVersion() }), 1500);
    });
  }

  /*
   * The sponsor strip draws from cache on the first frame, so the refresh is
   * deliberately after `createWindow()` and not awaited: a slow CDN must never
   * add a second to the window appearing.
   *
   * The startup refresh is forced. The TTL exists so a laptop opened five times a
   * day makes one request, but applied to *startup* it meant a sponsor published
   * this morning stayed invisible until the cache aged out — six hours of "I
   * uploaded it and nothing happened". The feed is under a kilobyte on a host
   * with no rate limit for this traffic, so boot always revalidates and the TTL
   * is left to govern only the timer below. A change is pushed to the window
   * (`sponsor:changed`), because by then it has already drawn the cached strip.
   */
  try {
    primeSponsorCache();
  } catch {}
  registerSponsorMedia();
  refreshSponsorFeed({ force: true }).catch(() => {});
  // While the app is left open, the feed is revalidated every 30 seconds (one
  // 304 when nothing changed) so a sponsor published in NTAPI ADS appears
  // without a restart. One unrefed timer, so it can never hold the process
  // alive on quit.
  sponsorRefreshTimer = setInterval(() => {
    refreshSponsorFeed().catch(() => {});
  }, sponsorFeed.REVALIDATE_MS);
  if (sponsorRefreshTimer.unref) sponsorRefreshTimer.unref();

  // The local model, when the user left its switch on: started here rather than
  // below the window so a slow 5 GB load never delays anything, and never
  // started at all when the switch is off. Failure is the Settings card's news.
  if (llamaCpp.status().enabled && llamaCpp.status().installed) {
    llamaCpp
      .start()
      // A tab opened during the load has no local row yet; this hands it the one
      // the started server just made available.
      .then(() => refreshLocalChatTabs())
      .catch((err) => console.log(`local model did not start: ${err?.message || err}`));
  }

  // Coming back to the window is the most likely moment to be looking at the
  // strip, so it also triggers a check — the burst floor in the refresh itself
  // keeps a tab-switching loop from turning into a request loop.
  app.on('browser-window-focus', () => {
    refreshSponsorFeed().catch(() => {});
  });

  if (winUiReady) {
    winUiReady.then(() => closeLeftoverSplash()).catch(() => closeLeftoverSplash());
  } else {
    closeLeftoverSplash();
  }
  setUpdates();
  startPresence();

  // Say once, after an update, that the version moved — the app relaunches
  // itself and otherwise looks exactly like it did before.
  const previousVersion = readPrefs().lastVersion;
  const currentVersion = app.getVersion();
  if (previousVersion && previousVersion !== currentVersion) {
    send('app:updated', { from: previousVersion, to: currentVersion });
  }
  writePrefs({ lastVersion: currentVersion });

  // Browser control is always on while NTAPI runs. The app holds it, and a
  // background daemon (if one was started) steps aside. Closing a browser window
  // or the app is how a person stops it.
  claimBrowserControl().catch((err) => console.log('[browser] start failed:', err.message));
  startBrowserGateway().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (sponsorRefreshTimer) clearInterval(sponsorRefreshTimer);
  // The local model holds several GB of GPU memory; a closed window must not
  // leave it running in the background.
  void llamaCpp.stop();
  // Nor may the notification stream keep a socket open with nothing to draw in.
  ntfyService.stop();
  for (const tab of tabs.values()) {
    try {
      tab.handle.dispose();
    } catch {}
    // `will-quit` comes after this and would find no tabs left to check.
    discardUnusedChatFolder(tab);
  }
  tabs.clear();
  if (process.platform !== 'darwin') app.quit();
});
