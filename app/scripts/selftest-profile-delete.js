'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const acc = require('../src/profile-accounts');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-profile-delete-'));
const a = acc.createUser(base, { name: 'Alice', password: 'correct-horse' });
const b = acc.createUser(base, { name: 'Bob', passwordless: true });
check('two profiles exist with their folders', a.ok && b.ok && fs.existsSync(a.profileDir) && fs.existsSync(b.profileDir));
fs.writeFileSync(path.join(a.profileDir, 'chat.txt'), 'mine');

check('a wrong password deletes nothing', acc.deleteUser(base, { id: a.user.id, password: 'nope' }).error === 'invalid-password' && acc.loadRegistry(base).users.length === 2);
check('an unknown profile is refused', acc.deleteUser(base, { id: 'u-000000000000', password: 'x' }).error === 'not-found');
check('the right password removes the profile from the registry', acc.deleteUser(base, { id: a.user.id, password: 'correct-horse' }).ok && acc.loadRegistry(base).users.map((u) => u.id).join() === b.user.id);
check('its folder stays until the next start', fs.existsSync(path.join(a.profileDir, 'chat.txt')));

// A pending list that names a live profile, a broken id and a path trick.
fs.writeFileSync(path.join(base, 'pending-profile-deletes.json'), JSON.stringify([a.user.id, b.user.id, '../..', 'u-zz']));
const removed = acc.purgePendingDeletes(base);
check('the next start removes only the deleted profile folder', removed.join() === a.user.id && !fs.existsSync(a.profileDir));
check('a profile still in the registry is never removed', fs.existsSync(b.profileDir));
check('the pending list is empty afterwards', fs.readFileSync(path.join(base, 'pending-profile-deletes.json'), 'utf8').trim() === '[]');

check('a passwordless profile is deleted without a password', acc.deleteUser(base, { id: b.user.id }).ok && acc.loadRegistry(base).users.length === 0);
const removedB = acc.purgePendingDeletes(base);
check('its folder is removed on the next start', removedB.join() === b.user.id && !fs.existsSync(b.profileDir));

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8');
const mainSrc = read('main.js');
const preloadSrc = read('preload.js');
const launcherSrc = read('profile-launcher.js');
const htmlSrc = read('renderer', 'index.html');
const appSrc = read('renderer', 'app.js');
check('main exposes account:delete through deleteUser', /ipcMain\.handle\('account:delete'[\s\S]*?profileAccounts\.deleteUser\(/.test(mainSrc));
check('preload exposes accountDelete', /accountDelete: \(password\) => ipcRenderer\.invoke\('account:delete'/.test(preloadSrc));
check('the lock screen purges deleted profiles at start', /accounts\.purgePendingDeletes\(baseRoot\)/.test(launcherSrc));
check('settings has the delete button beside lock / switch user', /id="accountLockBtn"[\s\S]*?id="accountDeleteBtn"/.test(htmlSrc));
check('the delete button asks for confirmation first', /kind: 'deleteProfile'/.test(appSrc) && /state\.kind === 'deleteProfile'/.test(appSrc));

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;
