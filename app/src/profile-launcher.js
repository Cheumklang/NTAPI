'use strict';

/**
 * The small lock screen NTAPI opens before any profile is loaded.
 *
 * This process never touches a profile's chats, settings or API keys. It reads
 * `accounts.json` in the shared data root (plus the single profile-picture
 * field from older `profile.json` files when the registry has none yet),
 * verifies a password, and relaunches the app with the chosen profile's folder
 * as `NTAPI_DATA_DIR`. The derived key that unlocks that profile's encrypted
 * API keys travels only in the relaunch environment and is deleted from
 * `process.env` by main.js.
 */

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, screen, safeStorage: electronSafeStorage } = require('electron');
const accounts = require('./profile-accounts');
const userProfile = require('./user-profile');

let win = null;
let baseRoot = null;
// The window follows the content height (the renderer reports it), but never
// shrinks below this, so a bare screen still looks like a window.
const LOCK_MIN_HEIGHT = 300;
const failedAttempts = new Map();

function looksLikeProfileDir(dir) {
  const resolved = path.resolve(dir);
  return path.basename(path.dirname(resolved)) === 'profiles' && /^u-[0-9a-f]{12}$/i.test(path.basename(resolved));
}

function resolveBaseRoot() {
  const accountRoot = process.env.NTAPI_ACCOUNTS_ROOT;
  const dataRoot = process.env.NTAPI_DATA_DIR || process.env.FREEPI_DATA_DIR;
  // A relaunch from inside a signed-in profile inherits NTAPI_DATA_DIR pointing
  // at that profile's own folder. Treating it as the shared root would create a
  // profile inside the profile and strand every saved API key.
  const explicit = accountRoot || (dataRoot && !looksLikeProfileDir(dataRoot) ? dataRoot : '');
  if (explicit) {
    const dir = path.resolve(explicit);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  if (process.platform === 'win32') {
    try {
      fs.mkdirSync('C:\\NTAPI', { recursive: true });
      return 'C:\\NTAPI';
    } catch {}
  }
  const home = app.getPath('home');
  const base = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const dir = path.join(base, 'ntapi');
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return app.getPath('userData');
  }
}

/**
 * The language the lock screen speaks. The app's language lives in each
 * profile's own prefs.json, so use the most recently used profile's choice
 * (`users` arrives sorted by last login). The OS locale only decides when no
 * profile has chosen a language yet.
 */
function launcherLang(users) {
  for (const user of users) {
    try {
      const prefs = JSON.parse(fs.readFileSync(path.join(accounts.profileDir(baseRoot, user.id), 'prefs.json'), 'utf8'));
      if (prefs.lang === 'th' || prefs.lang === 'en') return prefs.lang;
    } catch {}
  }
  try {
    return String(app.getLocale() || '').toLowerCase().startsWith('th') ? 'th' : 'en';
  } catch {
    return 'en';
  }
}

function launchProfile({ profileDir, user, key }) {
  process.env.NTAPI_DATA_DIR = profileDir;
  process.env.NTAPI_ACCOUNTS_ROOT = baseRoot;
  process.env.NTAPI_ACTIVE_PROFILE = user.id;
  if (key && Buffer.isBuffer(key) && key.length === 32) {
    process.env.NTAPI_PROFILE_UNLOCK = key.toString('hex');
  } else {
    delete process.env.NTAPI_PROFILE_UNLOCK;
  }
  app.relaunch({ args: process.argv.slice(1) });
  setTimeout(() => app.exit(0), 120);
}

/** Registry picture first; fall back to profile.json for older accounts. */
function pictureFor(user) {
  const pub = accounts.publicUser(user);
  if (pub.picture) return pub.picture;
  try {
    return userProfile.readProfile(path.join(accounts.profileDir(baseRoot, user.id), 'profile.json')).picture || '';
  } catch {
    return '';
  }
}

function state() {
  const reg = accounts.loadRegistry(baseRoot);
  const users = reg.users
    .map((u) => {
      const pub = accounts.publicUser(u);
      return {
        id: pub.id,
        name: pub.name,
        picture: pictureFor(u),
        passwordless: pub.passwordless,
        lastLogin: pub.lastLogin || null,
      };
    })
    .sort((a, b) => String(b.lastLogin || '').localeCompare(String(a.lastLogin || '')));
  return { corrupt: reg.corrupt, lang: launcherLang(users), users };
}

function registerIpc() {
  ipcMain.handle('lock:state', async () => state());

  ipcMain.handle('lock:login', async (_event, payload = {}) => {
    const id = typeof payload.id === 'string' ? payload.id : '';
    const password = typeof payload.password === 'string' ? payload.password : '';
    const rec = failedAttempts.get(id) || { fails: 0, until: 0 };
    const now = Date.now();
    if (rec.until > now) {
      return { ok: false, error: 'rate-limited', waitMs: rec.until - now };
    }
    const result = accounts.verifyLogin(baseRoot, { id, password });
    if (!result.ok) {
      rec.fails += 1;
      const delay = Math.min(2000, Math.max(0, rec.fails - 2) * 500);
      if (delay > 0) {
        rec.until = Date.now() + delay;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      failedAttempts.set(id, rec);
      return { ok: false, error: result.error };
    }
    failedAttempts.delete(id);
    launchProfile(result);
    return { ok: true };
  });

  ipcMain.handle('lock:create', async (_event, payload = {}) => {
    const name = typeof payload.name === 'string' ? payload.name : '';
    const password = typeof payload.password === 'string' ? payload.password : '';
    const passwordless = payload.passwordless === true;
    const before = accounts.loadRegistry(baseRoot);
    if (before.corrupt) return { ok: false, error: 'corrupt-registry' };
    const result = accounts.createUser(baseRoot, { name, password, passwordless });
    if (!result.ok) return { ok: false, error: result.error };
    if (before.users.length === 0) {
      const migrated = accounts.migrateLegacyData(baseRoot, result.profileDir);
      if (migrated.errors.length) {
        console.error('[profile] legacy migration:', migrated.errors.join('; '));
      }
      // The machine-wide FreePi token belonged to this first account; later
      // profiles start signed out and sign in for themselves.
      accounts.migrateLegacyFreePiLogin(result.profileDir);
      // Old key files are protected by the OS keychain; rewrite the encrypted
      // ones under this person's password key now that we have it. A profile
      // created without a password keeps using the OS keychain directly.
      if (migrated.moved.length) {
        if (result.key) {
          try {
            const cipher = accounts.createProfileSafeStorage(result.key, electronSafeStorage);
            accounts.rekeyEncryptedKeys(result.profileDir, cipher, cipher);
          } catch (err) {
            console.error('[profile] legacy key rekey skipped:', err instanceof Error ? err.message : String(err));
          }
        }
        try {
          const legacyPicture = userProfile.readProfile(path.join(result.profileDir, 'profile.json')).picture;
          if (legacyPicture) accounts.setUserPicture(baseRoot, result.user.id, legacyPicture);
        } catch {}
      }
    }
    launchProfile(result);
    return { ok: true };
  });

  ipcMain.handle('lock:quit', async () => {
    setTimeout(() => app.quit(), 20);
    return { ok: true };
  });

  // Fit the window to the content the renderer measured: keep the width, take
  // the height (clamped to the screen), and move up if it would run off the
  // bottom of the work area.
  ipcMain.handle('lock:resize', async (event, payload = {}) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target || target.isDestroyed() || target.isFullScreen()) return { ok: false };
    const wanted = Number(payload.height);
    if (!Number.isFinite(wanted)) return { ok: false };
    const area = screen.getDisplayMatching(target.getBounds()).workArea;
    const height = Math.round(Math.min(Math.max(wanted, LOCK_MIN_HEIGHT), area.height - 24));
    const [width] = target.getContentSize();
    target.setContentSize(width, height);
    const bounds = target.getBounds();
    const bottom = area.y + area.height;
    if (bounds.y + bounds.height > bottom) {
      target.setPosition(bounds.x, Math.max(area.y, bottom - bounds.height));
    }
    return { ok: true, height };
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 460,
    height: 420,
    minWidth: 380,
    minHeight: LOCK_MIN_HEIGHT,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#0f1115',
    title: 'NTAPI',
    icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.png'),
    frame: false,
    titleBarStyle: 'hidden',
    roundedCorners: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'lock-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'lock.html'));
  win.on('closed', () => {
    win = null;
  });
}

function run() {
  const hasLock = app.requestSingleInstanceLock();
  if (!hasLock) {
    app.quit();
    return;
  }
  baseRoot = resolveBaseRoot();
  // Profiles deleted in the last session: their folders go now that no profile is open.
  try {
    accounts.purgePendingDeletes(baseRoot);
  } catch {}
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  registerIpc();
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}

module.exports = { run };
