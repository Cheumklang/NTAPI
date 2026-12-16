'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const accounts = require('../src/profile-accounts');

let passed = 0;
function ok(label, cond) {
  assert.ok(cond, label);
  passed += 1;
  console.log(`PASS: ${label}`);
}

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-profile-test-'));
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

// --- profile safeStorage roundtrip + legacy fallback -----------------------
{
  const oldKey = Buffer.alloc(32, 1);
  const newKey = Buffer.alloc(32, 2);
  const legacy = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`legacy:${s}`, 'utf8'),
    decryptString: (b) => {
      const t = b.toString('utf8');
      if (!t.startsWith('legacy:')) throw new Error('bad legacy');
      return t.slice('legacy:'.length);
    },
  };
  const store = accounts.createProfileSafeStorage(oldKey, legacy);
  const blob = store.encryptString('secret-key');
  ok('profile encryption roundtrip', store.decryptString(blob) === 'secret-key');
  ok('legacy safeStorage fallback still readable', store.decryptString(Buffer.from('legacy:old-secret')) === 'old-secret');
  store.setKey(newKey);
  const rotated = store.encryptString('secret-key-2');
  ok('setKey encrypts with the new key', accounts.createProfileSafeStorage(newKey, legacy).decryptString(rotated) === 'secret-key-2');
  let wrongFailed = false;
  try {
    accounts.createProfileSafeStorage(Buffer.alloc(32, 3), legacy).decryptString(blob);
  } catch {
    wrongFailed = true;
  }
  ok('wrong key cannot decrypt profile blob', wrongFailed);
}

// --- create / list / login -------------------------------------------------
{
  const root = tempRoot();
  try {
    ok('empty registry lists no users', accounts.listUsers(root).length === 0);

    let res = accounts.createUser(root, { name: '  นนท์   Test ', password: '1234' });
    let user = res.user;
    ok('createUser succeeds', res.ok && res.key.length === 32);
    ok('name trimmed', user.name === 'นนท์ Test');
    ok('profile dir created under profiles/', res.profileDir === path.join(root, 'profiles', user.id) && fs.existsSync(res.profileDir));
    ok('public user has no secrets', !('salt' in user) && !('verifier' in user));
    ok('new user starts with no picture', user.picture === '');
    const reg = JSON.parse(fs.readFileSync(path.join(root, 'accounts.json'), 'utf8'));
    ok('passwords are salted hashes only', reg.users.length === 1 && reg.users[0].salt.length === 32 && reg.users[0].verifier.length === 64 && !JSON.stringify(reg).includes('"1234"'));

    const pic = 'data:image/png;base64,QUJD';
    const picRes = accounts.setUserPicture(root, user.id, pic);
    ok('setUserPicture saves the picture', picRes.ok && picRes.user.picture === pic);
    ok('listUsers returns the saved picture', accounts.listUsers(root)[0].picture === pic);
    ok('invalid picture is rejected', accounts.setUserPicture(root, user.id, 'https://x/y.png').error === 'invalid-picture');
    ok('picture for unknown user is not found', accounts.setUserPicture(root, 'u-000000000000', pic).error === 'not-found');

    const login = accounts.verifyLogin(root, { id: user.id, password: '1234' });
    ok('verifyLogin accepts correct password', login.ok && login.user.id === user.id && login.key.equals(res.key));
    ok('verifyLogin returns the profile picture', login.user.picture === pic);
    ok('verifyLogin rejects wrong password', accounts.verifyLogin(root, { id: user.id, password: 'wrong' }).error === 'invalid-password');
    ok('verifyLogin rejects unknown id', accounts.verifyLogin(root, { id: 'u-000000000000', password: '1234' }).error === 'not-found');

    ok('duplicate name rejected case-insensitively', accounts.createUser(root, { name: 'นนท์ test', password: 'abcd' }).error === 'name-taken');
    ok('short password rejected', accounts.createUser(root, { name: 'Other', password: '123' }).error === 'weak-password');
    ok('empty name rejected', accounts.createUser(root, { name: '   ', password: '1234' }).error === 'invalid-name');
    ok('control chars in name rejected', accounts.createUser(root, { name: 'A\u0000B', password: '1234' }).error === 'invalid-name');
    ok('listUsers never exposes secrets', accounts.listUsers(root).length === 1 && !JSON.stringify(accounts.listUsers(root)).includes(reg.users[0].verifier));
  } finally {
    cleanup(root);
  }
}

// --- corrupt registry is not treated as empty ------------------------------
{
  const root = tempRoot();
  try {
    fs.writeFileSync(path.join(root, 'accounts.json'), '{broken');
    ok('corrupt registry flagged', accounts.loadRegistry(root).corrupt === true);
    ok('createUser refuses corrupt registry', accounts.createUser(root, { name: 'A', password: '1234' }).error === 'corrupt-registry');
    ok('verifyLogin refuses corrupt registry', accounts.verifyLogin(root, { id: 'u-000000000000', password: '1234' }).error === 'corrupt-registry');
    ok('setUserPicture refuses corrupt registry', accounts.setUserPicture(root, 'u-000000000000', 'data:image/png;base64,QUJD').error === 'corrupt-registry');
  } finally {
    cleanup(root);
  }
}

// --- change password + rekey keys + ntfy token -----------------------------
{
  const root = tempRoot();
  try {
    const made = accounts.createUser(root, { name: 'Owner', password: 'oldpass' });
    const ownerPic = 'data:image/png;base64,QUJD';
    ok('owner picture saved before password change', accounts.setUserPicture(root, made.user.id, ownerPic).ok);
    const oldStore = accounts.createProfileSafeStorage(made.key);
    const providerRecord = {
      v: 1,
      encrypted: true,
      key: oldStore.encryptString('provider-secret').toString('base64'),
    };
    fs.writeFileSync(path.join(made.profileDir, 'nvidia.json'), JSON.stringify(providerRecord));
    const ntfyRecord = {
      v: 2,
      token: { encrypted: true, value: oldStore.encryptString('ntfy-secret').toString('base64') },
    };
    fs.writeFileSync(path.join(made.profileDir, 'ntfy.json'), `${JSON.stringify(ntfyRecord, null, 2)}\n`);
    fs.writeFileSync(path.join(made.profileDir, 'plain.json'), JSON.stringify({ hello: 'world' }));

    const checked = [];
    const changed = accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: 'oldpass',
      newPassword: 'newpass',
      rekey(oldKey, newKey) {
        checked.push([oldKey.length, newKey.length]);
        const oldSS = accounts.createProfileSafeStorage(oldKey);
        const newSS = accounts.createProfileSafeStorage(newKey);
        accounts.rekeyEncryptedKeys(made.profileDir, oldSS, newSS);
      },
    });
    ok('changePassword succeeds', changed.ok && changed.key.length === 32);
    ok('changePassword keeps the profile picture', changed.user.picture === ownerPic);
    ok('rekey callback received both keys', checked.length === 1 && checked[0][0] === 32 && checked[0][1] === 32);
    const newStore = accounts.createProfileSafeStorage(changed.key);
    const rekeyedProvider = JSON.parse(fs.readFileSync(path.join(made.profileDir, 'nvidia.json'), 'utf8'));
    ok('provider key rekeyed to new password', newStore.decryptString(Buffer.from(rekeyedProvider.key, 'base64')) === 'provider-secret');
    const rekeyedNtfy = JSON.parse(fs.readFileSync(path.join(made.profileDir, 'ntfy.json'), 'utf8'));
    ok('ntfy token rekeyed to new password', newStore.decryptString(Buffer.from(rekeyedNtfy.token.value, 'base64')) === 'ntfy-secret');
    ok('plain json untouched', fs.readFileSync(path.join(made.profileDir, 'plain.json'), 'utf8') === '{"hello":"world"}');
    ok('old password no longer works', accounts.verifyLogin(root, { id: made.user.id, password: 'oldpass' }).ok === false);
    const relogin = accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' });
    ok('new password logs in', relogin.ok === true);
    ok('picture survives password change and login', relogin.user.picture === ownerPic);
    ok('wrong current password rejected', accounts.changePassword(root, { id: made.user.id, currentPassword: 'bad', newPassword: 'xxyy' }).error === 'invalid-password');
    ok('rekey failure leaves password unchanged', accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: 'newpass',
      newPassword: 'nextpass',
      rekey() {
        throw new Error('disk full');
      },
    }).error === 'rekey-failed' && accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' }).ok === true);
  } finally {
    cleanup(root);
  }
}

// --- older accounts.json without a picture field still loads ----------------
{
  const root = tempRoot();
  try {
    const made = accounts.createUser(root, { name: 'Older', password: '1234' });
    const file = path.join(root, 'accounts.json');
    const reg = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete reg.users[0].picture;
    fs.writeFileSync(file, JSON.stringify(reg, null, 2));
    ok('registry without picture is still valid', accounts.loadRegistry(root).corrupt === false);
    ok('legacy user lists an empty picture', accounts.listUsers(root)[0].picture === '');
    ok('clearing an existing picture works', accounts.setUserPicture(root, made.user.id, '').ok === true);
  } finally {
    cleanup(root);
  }
}

// --- optional password (passwordless accounts) ------------------------------
{
  const root = tempRoot();
  const passlessPic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  try {
    const made = accounts.createUser(root, { name: 'NoPass', passwordless: true });
    ok('passwordless user can be created without password', made.ok === true && made.key === null && made.user.passwordless === true);
    const stored = accounts.loadRegistry(root).users.find((u) => u.id === made.user.id);
    ok('passwordless registry entry has no salt/verifier', stored.passwordless === true && stored.salt === undefined && stored.verifier === undefined);
    const noPwLogin = accounts.verifyLogin(root, { id: made.user.id, password: '' });
    ok('passwordless login works without password', noPwLogin.ok === true);
    ok('passwordless verifyLogin returns no key', noPwLogin.key === null);
    ok('passwordless login ignores any typed password', accounts.verifyLogin(root, { id: made.user.id, password: 'anything' }).ok === true);
    ok('passwordless user is listed as passwordless', accounts.listUsers(root).find((u) => u.id === made.user.id).passwordless === true);
    const setPic = accounts.setUserPicture(root, made.user.id, passlessPic);
    ok('passwordless user can have a picture', setPic.ok === true && setPic.user.picture === passlessPic);

    const keysSeen = [];
    const setPw = accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: '',
      newPassword: 'newpass',
      rekey(oldKey, newKey) { keysSeen.push([oldKey, newKey]); },
    });
    ok('setting password on passwordless account needs no current password', setPw.ok === true && setPw.user.passwordless === false && setPw.key.length === 32);
    ok('passwordless->password rekey gets null old key, 32-byte new key', keysSeen.length === 1 && keysSeen[0][0] === null && keysSeen[0][1].length === 32);
    ok('password now required after setting one', accounts.verifyLogin(root, { id: made.user.id, password: '' }).ok === false && accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' }).ok === true);
    const afterSet = accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' });
    ok('picture preserved when setting password', afterSet.user.picture === passlessPic);
    const storedNow = accounts.loadRegistry(root).users.find((u) => u.id === made.user.id);
    ok('setting password restores salt/verifier and drops flag', storedNow.passwordless === undefined && storedNow.salt.length === 32 && storedNow.verifier.length === 64);

    ok('removePassword wrong current password rejected', accounts.changePassword(root, { id: made.user.id, currentPassword: 'bad', removePassword: true }).error === 'invalid-password');
    ok('failed removePassword keeps the password', accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' }).ok === true);
    ok('removePassword rekey failure keeps the password', accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: 'newpass',
      removePassword: true,
      rekey() { throw new Error('boom'); },
    }).error === 'rekey-failed' && accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' }).ok === true);
    ok('removePassword without rekey callback is refused', accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: 'newpass',
      removePassword: true,
    }).error === 'rekey-failed' && accounts.verifyLogin(root, { id: made.user.id, password: 'newpass' }).ok === true);

    const removeSeen = [];
    const removed = accounts.changePassword(root, {
      id: made.user.id,
      currentPassword: 'newpass',
      removePassword: true,
      rekey(oldKey, newKey) { removeSeen.push([oldKey, newKey]); },
    });
    ok('removePassword succeeds', removed.ok === true && removed.user.passwordless === true && removed.key === null);
    ok('removePassword rekey gets 32-byte old key, null new key', removeSeen.length === 1 && removeSeen[0][0].length === 32 && removeSeen[0][1] === null);
    const storedAfter = accounts.loadRegistry(root).users.find((u) => u.id === made.user.id);
    ok('removed password deletes salt/verifier', storedAfter.passwordless === true && storedAfter.salt === undefined && storedAfter.verifier === undefined);
    ok('removed password no longer required', accounts.verifyLogin(root, { id: made.user.id, password: '' }).ok === true);
    ok('removed password keeps picture', accounts.verifyLogin(root, { id: made.user.id, password: '' }).user.picture === passlessPic);
    const idempotent = accounts.changePassword(root, { id: made.user.id, currentPassword: '', removePassword: true });
    ok('removing an already passwordless profile is harmless', idempotent.ok === true && idempotent.user.passwordless === true);

    const made2 = accounts.createUser(root, { name: 'NoPass2', passwordless: true });
    const noRekeySet = accounts.changePassword(root, {
      id: made2.user.id,
      currentPassword: '',
      newPassword: 'abcd',
    });
    ok('setting first password without rekey callback is refused', noRekeySet.error === 'rekey-failed' && accounts.loadRegistry(root).users.find((u) => u.id === made2.user.id).passwordless === true);
    const failedSet = accounts.changePassword(root, {
      id: made2.user.id,
      currentPassword: '',
      newPassword: 'abcd',
      rekey() { throw new Error('boom'); },
    });
    ok('failed rekey keeps passwordless account passwordless', failedSet.error === 'rekey-failed' && accounts.loadRegistry(root).users.find((u) => u.id === made2.user.id).passwordless === true);
    ok('passwordless account still opens with no password after failed set', accounts.verifyLogin(root, { id: made2.user.id, password: '' }).ok === true && accounts.verifyLogin(root, { id: made2.user.id, password: '' }).key === null);

    ok('non-passwordless account still requires >=4 password', accounts.createUser(root, { name: 'WeakNoPass', passwordless: false, password: '123' }).error === 'weak-password');
    ok('passwordless flag must be exact true', accounts.createUser(root, { name: 'Flag', password: '', passwordless: 'yes' }).error === 'weak-password');
    ok('passwordless create ignores an overly long supplied password', accounts.createUser(root, { name: 'NoPassLong', password: 'x'.repeat(200), passwordless: true }).ok === true);

    const file = path.join(root, 'accounts.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const idx = raw.users.findIndex((u) => u.id === made.user.id);
    raw.users[idx].salt = 'a'.repeat(32);
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
    ok('passwordless entry with stray salt rejected as corrupt', accounts.loadRegistry(root).corrupt === true);
  } finally {
    cleanup(root);
  }
}

// --- legacy migration ------------------------------------------------------
{
  const root = tempRoot();
  try {
    const base = path.join(root, 'base');
    fs.mkdirSync(path.join(base, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(base, 'prefs.json'), JSON.stringify({
      lastCwd: '/work/project',
      activeSession: path.join(base, 'sessions', 'chat.jsonl'),
    }, null, 2));
    fs.writeFileSync(path.join(base, 'nvidia.json'), '{"v":1,"encrypted":false,"key":"x"}');
    fs.writeFileSync(path.join(base, 'sessions', 'chat.jsonl'), '[]\n');
    const made = accounts.createUser(base, { name: 'First', password: 'pass1234' });
    ok('legacy createUser leaves accounts.json in base', fs.existsSync(path.join(base, 'accounts.json')));
    const migrated = accounts.migrateLegacyData(base, made.profileDir);
    ok('migration moved files into profile', migrated.errors.length === 0 && fs.existsSync(path.join(made.profileDir, 'prefs.json')) && fs.existsSync(path.join(made.profileDir, 'nvidia.json')) && fs.existsSync(path.join(made.profileDir, 'sessions', 'chat.jsonl')));
    ok('migration removed them from base', !fs.existsSync(path.join(base, 'prefs.json')) && !fs.existsSync(path.join(base, 'nvidia.json')));
    ok('accounts registry stays in base', fs.existsSync(path.join(base, 'accounts.json')) && fs.existsSync(path.join(base, 'profiles')));
    const prefs = JSON.parse(fs.readFileSync(path.join(made.profileDir, 'prefs.json'), 'utf8'));
    ok('absolute session path rewritten', prefs.activeSession === path.join(made.profileDir, 'sessions', 'chat.jsonl'));
  } finally {
    cleanup(root);
  }
}

console.log(`PASS: all ${passed} profile-account checks passed`);
