'use strict';

// Renaming a profile changes only its label in the registry: the folder, the
// password and the saved keys stay as they are.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const acc = require('../src/profile-accounts');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-profile-rename-'));
const a = acc.createUser(base, { name: 'Alice', password: 'correct-horse' });
const b = acc.createUser(base, { name: 'Bob', passwordless: true });
check('two profiles exist with their folders', a.ok && b.ok && fs.existsSync(a.profileDir) && fs.existsSync(b.profileDir));
fs.writeFileSync(path.join(a.profileDir, 'keep.txt'), 'mine');

const named = (id) => acc.loadRegistry(base).users.find((u) => u.id === id)?.name;

const first = acc.renameUser(base, a.user.id, '  Alice   Smith  ');
check('the new name is trimmed and its spaces collapsed', first.ok && first.user.name === 'Alice Smith');
check('the registry holds the new name', named(a.user.id) === 'Alice Smith');
check('the folder and its files stay where they were', fs.existsSync(path.join(a.profileDir, 'keep.txt')) && a.profileDir === acc.profileDir(base, a.user.id));
check('the password still signs in after a rename', acc.verifyLogin(base, { id: a.user.id, password: 'correct-horse' }).ok);

check('a name another profile already uses is refused, whatever the capitals', acc.renameUser(base, a.user.id, 'bob').error === 'name-taken');
check('the other profile keeps its name', named(b.user.id) === 'Bob');
check('a profile may change only the capitals of its own name', acc.renameUser(base, a.user.id, 'alice smith').ok && named(a.user.id) === 'alice smith');
check('an empty name is refused', acc.renameUser(base, a.user.id, '   ').error === 'invalid-name');
check('a name of 33 characters is refused', acc.renameUser(base, a.user.id, 'x'.repeat(33)).error === 'invalid-name');
check('a name with a control character is refused', acc.renameUser(base, a.user.id, 'Al\u0007ice').error === 'invalid-name');
check('a refused name leaves the old one', named(a.user.id) === 'alice smith');
check('an unknown profile is refused', acc.renameUser(base, 'u-000000000000', 'Ghost').error === 'not-found');
check('a missing base is refused', acc.renameUser('', a.user.id, 'Nope').error === 'no-base');

const corrupt = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-profile-rename-bad-'));
fs.writeFileSync(acc.accountsPath(corrupt), 'not json');
check(
  'a broken registry is reported and not overwritten',
  acc.renameUser(corrupt, 'u-000000000000', 'Any').error === 'corrupt-registry' && fs.readFileSync(acc.accountsPath(corrupt), 'utf8') === 'not json',
);

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
check('the open profile is renamed through account:rename', /ipcMain\.handle\('account:rename'[\s\S]*?renameUser\(ACCOUNTS_ROOT, ACTIVE_PROFILE_ID/.test(mainSrc));
const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
check('the renderer gets accountRename from the preload', /accountRename: \(name\) => ipcRenderer\.invoke\('account:rename', \{ name \}\)/.test(preloadSrc));
const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
check('Settings has the rename row and its input', ['accountRenameBtn', 'accountRenameRow', 'accountRenameInput', 'accountRenameMsg'].every((id) => htmlSrc.includes(`id="${id}"`)));
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const keys = [
  'accountRenameBtn',
  'accountRenameSave',
  'accountRenameCancel',
  'accountRenamed',
  'accountRenameInvalid',
  'accountRenameTaken',
  'accountRenameFailed',
];
check('each rename string exists in English and Thai', keys.every((k) => (appSrc.match(new RegExp(`^\\s+${k}: '`, 'gm')) || []).length === 2));
check('the rename row is wired to open, save and cancel', ['openProfileRename', 'saveProfileRename', 'closeProfileRename'].every((fn) => appSrc.includes(fn)));

fs.rmSync(base, { recursive: true, force: true });
fs.rmSync(corrupt, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;
