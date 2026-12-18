'use strict';

/**
 * Local accounts for one computer shared by several people.
 *
 * The shared data root keeps `accounts.json` (names + password verifiers) and
 * one folder per person under `profiles/<id>/`. Everything the app used to put
 * directly in the data root — chats, settings, provider keys, outputs — moves
 * into the profile folder, so each person only ever sees their own.
 *
 * API key files are encrypted with a key derived from that person's password
 * (AES-256-GCM, magic header in `createProfileSafeStorage`). Files written by
 * older builds use Electron's OS safeStorage; the adapter falls back to it so a
 * migrated install keeps working, and `rekeyEncryptedKeys` rewrites them to the
 * password key on password change.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanPicture, PICTURE_MAX } = require('./user-profile');
const freepiPaths = require('./freepi-paths');

const PROFILE_MAGIC = Buffer.from('NTAPI-PROFILE-KEY-1\0', 'utf8');
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MODE = 0o600;
const DIR_MODE = 0o700;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function ensureDir(dir, mode = DIR_MODE) {
  fs.mkdirSync(dir, { recursive: true, mode });
}

function atomicWrite(file, text, mode = MODE) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  try {
    fs.writeFileSync(tmp, text, { mode });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

/** 32-byte key check; any call with a bad key is a programming error. */
function keyBuffer(key) {
  const buf = Buffer.isBuffer(key) ? Buffer.from(key) : Buffer.from(String(key || ''), 'hex');
  if (buf.length !== 32) throw new Error('profile key must be 32 bytes');
  return buf;
}

/**
 * A safeStorage-shaped adapter whose encryption key is the signed-in person's
 * password key. `fallback` keeps old Electron-safeStorage records readable.
 */
function createProfileSafeStorage(key, fallback = null) {
  let keyBuf = keyBuffer(key);

  function encryptString(text) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
    const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([PROFILE_MAGIC, iv, tag, body]);
  }

  function decryptString(input) {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
    if (buf.length >= PROFILE_MAGIC.length && buf.subarray(0, PROFILE_MAGIC.length).equals(PROFILE_MAGIC)) {
      const rest = buf.subarray(PROFILE_MAGIC.length);
      if (rest.length < 28) throw new Error('encrypted value is too short');
      const iv = rest.subarray(0, 12);
      const tag = rest.subarray(12, 28);
      const body = rest.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    }
    if (fallback && typeof fallback.decryptString === 'function') {
      return fallback.decryptString(buf);
    }
    throw new Error('cannot decrypt with this profile key');
  }

  return {
    isEncryptionAvailable: () => true,
    encryptString,
    decryptString,
    setKey(newKey) {
      keyBuf = keyBuffer(newKey);
    },
  };
}

function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 32 || CONTROL_RE.test(name)) return '';
  return name;
}

function validPassword(raw) {
  return typeof raw === 'string' && raw.length >= 4 && raw.length <= 128;
}

function hasValidShape(user) {
  if (
    !isPlainObject(user) ||
    typeof user.id !== 'string' ||
    !/^u-[0-9a-f]{12}$/.test(user.id) ||
    typeof user.name !== 'string' ||
    user.name.length === 0 ||
    user.name.length > 32 ||
    CONTROL_RE.test(user.name)
  ) {
    return false;
  }
  const hasPassword =
    typeof user.salt === 'string' &&
    /^[0-9a-f]{32}$/.test(user.salt) &&
    typeof user.verifier === 'string' &&
    /^[0-9a-f]{64}$/.test(user.verifier);
  const noPassword = user.passwordless === true && user.salt === undefined && user.verifier === undefined;
  const passwordOk = noPassword || (user.passwordless !== true && hasPassword);
  const pictureOk =
    typeof user.picture === 'undefined' ||
    (typeof user.picture === 'string' && user.picture.length <= PICTURE_MAX);
  return passwordOk && pictureOk;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    picture: cleanPicture(user.picture),
    passwordless: user.passwordless === true,
    createdAt: user.createdAt || null,
    lastLogin: user.lastLogin || null,
  };
}

function accountsPath(baseRoot) {
  if (!baseRoot || typeof baseRoot !== 'string') return null;
  return path.join(baseRoot, 'accounts.json');
}

function profileDir(baseRoot, id) {
  return path.join(baseRoot, 'profiles', id);
}

function derivePassword(password) {
  const salt = crypto.randomBytes(16);
  const out = crypto.scryptSync(Buffer.from(password, 'utf8'), salt, 64, SCRYPT_OPTIONS);
  const verifier = crypto.createHash('sha256').update(out.subarray(32)).digest();
  return {
    salt: salt.toString('hex'),
    verifier: verifier.toString('hex'),
    key: Buffer.from(out.subarray(0, 32)),
  };
}

function checkPassword(user, password) {
  try {
    const salt = Buffer.from(user.salt, 'hex');
    const out = crypto.scryptSync(Buffer.from(String(password ?? ''), 'utf8'), salt, 64, SCRYPT_OPTIONS);
    const verifier = crypto.createHash('sha256').update(out.subarray(32)).digest();
    const expected = Buffer.from(user.verifier, 'hex');
    if (expected.length !== verifier.length || !crypto.timingSafeEqual(expected, verifier)) {
      return { ok: false };
    }
    return { ok: true, key: Buffer.from(out.subarray(0, 32)) };
  } catch {
    return { ok: false };
  }
}

/** Never treat a damaged accounts file as "no accounts" — that would offer setup. */
function loadRegistry(baseRoot) {
  const file = accountsPath(baseRoot);
  if (!file) return { exists: false, corrupt: false, users: [] };
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { exists: false, corrupt: false, users: [] };
    return { exists: true, corrupt: true, users: [] };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed) || parsed.v !== 1 || !Array.isArray(parsed.users)) {
      return { exists: true, corrupt: true, users: [] };
    }
    if (!parsed.users.every(hasValidShape)) return { exists: true, corrupt: true, users: [] };
    return { exists: true, corrupt: false, users: parsed.users };
  } catch {
    return { exists: true, corrupt: true, users: [] };
  }
}

function saveRegistry(baseRoot, users) {
  const file = accountsPath(baseRoot);
  if (!file) throw new Error('base root is required');
  atomicWrite(file, `${JSON.stringify({ v: 1, users }, null, 2)}\n`, MODE);
}

function listUsers(baseRoot) {
  return loadRegistry(baseRoot).users.map(publicUser);
}

function createUser(baseRoot, { name, password, passwordless } = {}) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };

  const clean = normalizeName(name);
  if (!clean) return { ok: false, error: 'invalid-name' };
  if (reg.users.some((u) => u.name.toLowerCase() === clean.toLowerCase())) {
    return { ok: false, error: 'name-taken' };
  }
  const noPassword = passwordless === true;
  if (!noPassword && !validPassword(password)) return { ok: false, error: 'weak-password' };

  const record = noPassword ? null : derivePassword(password);
  let id;
  do {
    id = `u-${crypto.randomBytes(6).toString('hex')}`;
  } while (reg.users.some((u) => u.id === id));

  const now = new Date().toISOString();
  const user = {
    id,
    name: clean,
    picture: '',
    ...(noPassword ? { passwordless: true } : { salt: record.salt, verifier: record.verifier }),
    createdAt: now,
    lastLogin: now,
  };
  const dir = profileDir(baseRoot, id);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    saveRegistry(baseRoot, [...reg.users, user]);
  } catch (err) {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch {}
    return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, user: publicUser(user), key: record ? record.key : null, profileDir: dir };
}

/** Save or clear one account's profile picture in the shared registry. */
function setUserPicture(baseRoot, id, picture) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };
  const user = reg.users.find((u) => u.id === id);
  if (!user) return { ok: false, error: 'not-found' };
  const clean = cleanPicture(picture);
  if (picture !== '' && !clean) return { ok: false, error: 'invalid-picture' };
  const next = { ...user, picture: clean };
  try {
    saveRegistry(baseRoot, reg.users.map((u) => (u.id === id ? next : u)));
  } catch (err) {
    return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, user: publicUser(next) };
}

/**
 * Change the name shown for one profile on the lock screen and in Settings. Only
 * the registry name changes: the folder, the password and the saved keys stay as
 * they are. Names are compared without case, like createUser does, and a profile
 * may keep its own name with different capitals.
 */
function renameUser(baseRoot, id, name) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };
  const user = reg.users.find((u) => u.id === id);
  if (!user) return { ok: false, error: 'not-found' };
  const clean = normalizeName(name);
  if (!clean) return { ok: false, error: 'invalid-name' };
  const taken = reg.users.some((u) => u.id !== id && u.name.toLowerCase() === clean.toLowerCase());
  if (taken) return { ok: false, error: 'name-taken' };
  const next = { ...user, name: clean };
  try {
    saveRegistry(baseRoot, reg.users.map((u) => (u.id === id ? next : u)));
  } catch (err) {
    return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, user: publicUser(next) };
}

function verifyLogin(baseRoot, { id, password } = {}) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };
  const user = reg.users.find((u) => u.id === id);
  if (!user) return { ok: false, error: 'not-found' };

  let key = null;
  if (user.passwordless !== true) {
    const checked = checkPassword(user, password);
    if (!checked.ok) return { ok: false, error: 'invalid-password' };
    key = checked.key;
  }

  user.lastLogin = new Date().toISOString();
  try {
    saveRegistry(baseRoot, reg.users);
  } catch {}
  return { ok: true, user: publicUser(user), key, profileDir: profileDir(baseRoot, id) };
}

function changePassword(baseRoot, { id, currentPassword, newPassword, removePassword, rekey } = {}) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };
  const user = reg.users.find((u) => u.id === id);
  if (!user) return { ok: false, error: 'not-found' };
  const wasPasswordless = user.passwordless === true;

  if (removePassword === true) {
    if (wasPasswordless) return { ok: true, user: publicUser(user), key: null };
    const checked = checkPassword(user, currentPassword);
    if (!checked.ok) return { ok: false, error: 'invalid-password' };
    if (typeof rekey !== 'function') {
      return { ok: false, error: 'rekey-failed', detail: 'rekey callback required' };
    }
    try {
      rekey(checked.key, null);
    } catch (err) {
      return { ok: false, error: 'rekey-failed', detail: err instanceof Error ? err.message : String(err) };
    }
    const next = { ...user, passwordless: true };
    delete next.salt;
    delete next.verifier;
    const users = reg.users.map((u) => (u.id === id ? next : u));
    try {
      saveRegistry(baseRoot, users);
    } catch (err) {
      if (typeof rekey === 'function') {
        try {
          rekey(null, checked.key);
        } catch {}
      }
      return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true, user: publicUser(next), key: null };
  }

  let oldKey = null;
  if (!wasPasswordless) {
    const checked = checkPassword(user, currentPassword);
    if (!checked.ok) return { ok: false, error: 'invalid-password' };
    oldKey = checked.key;
  }
  if (!validPassword(newPassword)) return { ok: false, error: 'weak-password' };
  if (typeof rekey !== 'function') {
    return { ok: false, error: 'rekey-failed', detail: 'rekey callback required' };
  }

  const record = derivePassword(newPassword);
  try {
    rekey(oldKey, record.key);
  } catch (err) {
    return { ok: false, error: 'rekey-failed', detail: err instanceof Error ? err.message : String(err) };
  }

  const next = { ...user, salt: record.salt, verifier: record.verifier };
  delete next.passwordless;
  const users = reg.users.map((u) => (u.id === id ? next : u));
  try {
    saveRegistry(baseRoot, users);
  } catch (err) {
    if (typeof rekey === 'function') {
      try {
        rekey(record.key, oldKey);
      } catch {}
    }
    return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, user: publicUser(next), key: record.key };
}

function rekeyValue(text, oldSafeStorage, newSafeStorage) {
  const plain = oldSafeStorage.decryptString(Buffer.from(text, 'base64'));
  return newSafeStorage.encryptString(plain).toString('base64');
}

/**
 * Rewrite encrypted key records in `dir` from one cipher to another.
 * Handles provider key files (`{ encrypted, key }`) and the ntfy token
 * (`{ token: { encrypted, value } }`). Undecryptable files are left alone so a
 * copied folder does not block a password change; writes roll back on error.
 */
function rekeyEncryptedKeys(dir, oldSafeStorage, newSafeStorage) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return { rekeyed: 0, skipped: 0 };
    throw err;
  }
  const writes = [];
  let rekeyed = 0;
  let skipped = 0;

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'accounts.json') {
      skipped += 1;
      continue;
    }
    const file = path.join(dir, entry.name);
    let before;
    let data;
    try {
      before = fs.readFileSync(file, 'utf8');
      data = JSON.parse(before);
    } catch {
      skipped += 1;
      continue;
    }
    if (!isPlainObject(data)) {
      skipped += 1;
      continue;
    }
    let changed = false;
    try {
      if (data.encrypted === true && typeof data.key === 'string') {
        data.key = rekeyValue(data.key, oldSafeStorage, newSafeStorage);
        changed = true;
      } else if (
        isPlainObject(data.token) &&
        data.token.encrypted === true &&
        typeof data.token.value === 'string'
      ) {
        data.token.value = rekeyValue(data.token.value, oldSafeStorage, newSafeStorage);
        changed = true;
      }
    } catch {
      skipped += 1;
      continue;
    }
    if (!changed) {
      skipped += 1;
      continue;
    }
    const pretty = before.includes('\n');
    const trailing = before.endsWith('\n') ? '\n' : '';
    const after = `${JSON.stringify(data, null, pretty ? 2 : 0)}${trailing}`;
    writes.push({ file, before, after });
    rekeyed += 1;
  }

  const done = [];
  try {
    for (const item of writes) {
      atomicWrite(item.file, item.after, MODE);
      done.push(item);
    }
  } catch (err) {
    for (const item of done) {
      try {
        fs.writeFileSync(item.file, item.before, { mode: MODE });
      } catch {}
    }
    throw err;
  }
  return { rekeyed, skipped };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewritePathsInFile(file, from, to) {
  try {
    if (from === to) return;
    const text = fs.readFileSync(file, 'utf8');
    const fromEscaped = from.replace(/\\/g, '\\\\');
    const toEscaped = to.replace(/\\/g, '\\\\');
    const patterns = [];
    if (fromEscaped !== from) patterns.push(escapeRegExp(fromEscaped));
    patterns.push(escapeRegExp(from));
    const re = new RegExp(patterns.join('|'), 'g');
    // One pass, so a destination that lives under the source folder cannot be
    // rewritten a second time.
    const next = text.replace(re, (match) => (match === from ? to : toEscaped));
    if (next !== text) fs.writeFileSync(file, next);
  } catch {}
}

/**
 * Move the old single-user data root into a newly created profile folder.
 * `accounts.json` and `profiles/` stay in the base root. Preferences that name
 * absolute session paths are rewritten to the new folder.
 */
function migrateLegacyData(baseRoot, targetProfileDir) {
  const base = path.resolve(baseRoot);
  const dest = path.resolve(targetProfileDir);
  const moved = [];
  const errors = [];
  try {
    ensureDir(dest);
  } catch (err) {
    return { moved, errors: [`profile dir: ${err instanceof Error ? err.message : String(err)}`] };
  }
  let names = [];
  try {
    names = fs.readdirSync(base);
  } catch (err) {
    return { moved, errors: [`base root: ${err instanceof Error ? err.message : String(err)}`] };
  }
  for (const name of names) {
    if (name === 'accounts.json' || name === 'profiles' || name === '.write-test') continue;
    const src = path.join(base, name);
    const target = path.join(dest, name);
    try {
      if (fs.existsSync(target)) {
        errors.push(`${name}: destination already exists`);
        continue;
      }
      try {
        fs.renameSync(src, target);
      } catch {
        fs.cpSync(src, target, { recursive: true, errorOnExist: false, force: false });
        try {
          fs.rmSync(src, { recursive: true, force: true });
        } catch {}
      }
      moved.push(name);
    } catch (err) {
      errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  rewritePathsInFile(path.join(dest, 'prefs.json'), base, dest);
  return { moved, errors };
}

/**
 * Move the old machine-wide FreePi login into one profile.
 *
 * Before profiles each token lived at ~/.free-pi/agent/credentials.json, so
 * every profile would read the same login. Copy it once into that person's own
 * data root and remove the original, so signing out of the profile cannot
 * resurrect the old token and no later profile inherits it.
 */
function migrateLegacyFreePiLogin(targetProfileDir, homeDir = os.homedir()) {
  const src = freepiPaths.legacyCredentialsPath(homeDir);
  const dest = freepiPaths.appCredentialsPath(path.resolve(targetProfileDir));
  if (fs.existsSync(dest) || !fs.existsSync(src)) return false;
  try {
    ensureDir(path.dirname(dest));
    copyCredentialFile(src, dest);
    try {
      fs.unlinkSync(src);
    } catch {}
    return true;
  } catch {
    return false;
  }
}

function copyCredentialFile(src, dest) {
  fs.copyFileSync(src, dest);
  try {
    fs.chmodSync(dest, MODE);
  } catch {}
}

/**
 * Keep every existing profile signed in across the upgrade.
 *
 * Before profiles there was one machine-wide token; every profile was showing
 * that same login. On first start after the upgrade, copy it into each existing
 * profile that has no token of its own, then remove the shared file. Each copy
 * is independent from then on: signing out or signing in again in one profile
 * no longer touches another, and no newly created profile inherits it.
 */
function migrateLegacyFreePiLoginToProfiles(accountsRoot, homeDir = os.homedir()) {
  const src = freepiPaths.legacyCredentialsPath(homeDir);
  if (!fs.existsSync(src)) return [];
  const reg = loadRegistry(accountsRoot);
  if (reg.corrupt || reg.users.length === 0) return [];
  const copied = [];
  for (const user of reg.users) {
    const dir = profileDir(accountsRoot, user.id);
    if (!fs.existsSync(dir)) continue;
    const dest = freepiPaths.appCredentialsPath(dir);
    if (fs.existsSync(dest)) continue;
    try {
      ensureDir(path.dirname(dest));
      copyCredentialFile(src, dest);
      copied.push(user.id);
    } catch {}
  }
  // Only remove the shared copy when every existing profile that needed it got
  // one; a failed write leaves it in place so the next launch can retry.
  if (reg.users.every((u) => !fs.existsSync(profileDir(accountsRoot, u.id)) || fs.existsSync(freepiPaths.appCredentialsPath(profileDir(accountsRoot, u.id))))) {
    try {
      fs.unlinkSync(src);
    } catch {}
  }
  return copied;
}

/* Profiles deleted from inside the app. Their folder is removed by the lock screen
 * on its next start, once the profile's own process has exited and can no longer
 * write into it. */
const PENDING_DELETES = 'pending-profile-deletes.json';
const PROFILE_ID_RE = /^u-[0-9a-f]{12}$/i;

function readPendingDeletes(baseRoot) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(baseRoot, PENDING_DELETES), 'utf8'));
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && PROFILE_ID_RE.test(id)) : [];
  } catch {
    return [];
  }
}

function writePendingDeletes(baseRoot, ids) {
  atomicWrite(path.join(baseRoot, PENDING_DELETES), `${JSON.stringify([...new Set(ids)])}\n`, MODE);
}

/**
 * Delete one person's profile. The pending list is written first and the registry
 * entry removed after, so a crash in between leaves a profile that can still be
 * opened rather than a folder nobody can reach.
 */
function deleteUser(baseRoot, { id, password } = {}) {
  if (!baseRoot || typeof baseRoot !== 'string') return { ok: false, error: 'no-base' };
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return { ok: false, error: 'corrupt-registry' };
  const user = reg.users.find((u) => u.id === id);
  if (!user) return { ok: false, error: 'not-found' };
  if (user.passwordless !== true && !checkPassword(user, password).ok) {
    return { ok: false, error: 'invalid-password' };
  }
  try {
    writePendingDeletes(baseRoot, [...readPendingDeletes(baseRoot), id]);
    saveRegistry(baseRoot, reg.users.filter((u) => u.id !== id));
  } catch (err) {
    return { ok: false, error: 'write-failed', detail: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true };
}

/**
 * Remove the folders of profiles deleted earlier. A profile still in the registry
 * is never touched, whatever the pending list says. Returns the ids removed.
 */
function purgePendingDeletes(baseRoot) {
  const pending = readPendingDeletes(baseRoot);
  if (!pending.length) return [];
  const reg = loadRegistry(baseRoot);
  if (reg.corrupt) return [];
  const live = new Set(reg.users.map((u) => u.id));
  const removed = [];
  const left = [];
  for (const id of pending) {
    if (live.has(id)) continue;
    try {
      fs.rmSync(profileDir(baseRoot, id), { recursive: true, force: true });
      removed.push(id);
    } catch {
      left.push(id);
    }
  }
  writePendingDeletes(baseRoot, left);
  return removed;
}

module.exports = {
  deleteUser,
  purgePendingDeletes,
  createProfileSafeStorage,
  accountsPath,
  profileDir,
  loadRegistry,
  listUsers,
  publicUser,
  createUser,
  setUserPicture,
  renameUser,
  verifyLogin,
  changePassword,
  rekeyEncryptedKeys,
  migrateLegacyData,
  migrateLegacyFreePiLogin,
  migrateLegacyFreePiLoginToProfiles,
  normalizeName,
  validPassword,
};
