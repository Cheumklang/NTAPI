/**
 * Offline check for src/user-data-migration.js — no Electron, no network.
 * Run: node scripts/selftest-user-data-migration.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { migrateUserDataDir } = require('../src/user-data-migration');

let failed = 0;
function check(name, condition) {
  if (condition) {
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.log(`FAIL ${name}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-migrate-'));
const configDir = path.join(root, 'config');
fs.mkdirSync(configDir, { recursive: true });

// 1) old profile present, new absent -> copied, with the master key file.
const oldDir = path.join(configDir, 'FreePi');
fs.mkdirSync(path.join(oldDir, 'Partitions', 'x'), { recursive: true });
fs.writeFileSync(path.join(oldDir, 'Local State'), '{"os_crypt":{"encrypted_key":"k"}}');
fs.writeFileSync(path.join(oldDir, 'Partitions', 'x', 'f'), 'data');

const first = migrateUserDataDir({ configDir, from: 'FreePi', to: 'NTAPI' });
const newDir = path.join(configDir, 'NTAPI');
check('copies the old profile', first.moved === true);
check('carries the master key file', fs.existsSync(path.join(newDir, 'Local State')));
check('carries nested files', fs.readFileSync(path.join(newDir, 'Partitions', 'x', 'f'), 'utf8') === 'data');
check('leaves the old profile in place', fs.existsSync(path.join(oldDir, 'Local State')));

// 2) a profile already in use is never overwritten.
fs.writeFileSync(path.join(newDir, 'Local State'), 'mine');
fs.writeFileSync(path.join(oldDir, 'Local State'), 'theirs');
const second = migrateUserDataDir({ configDir, from: 'FreePi', to: 'NTAPI' });
check('refuses to overwrite a used profile', second.moved === false && second.reason === 'new-dir-in-use');
check('keeps the newer key file', fs.readFileSync(path.join(newDir, 'Local State'), 'utf8') === 'mine');

// 3) nothing to migrate on a fresh machine.
const cleanDir = path.join(root, 'clean');
fs.mkdirSync(cleanDir, { recursive: true });
const third = migrateUserDataDir({ configDir: cleanDir, from: 'FreePi', to: 'NTAPI' });
check('no old folder is a quiet no-op', third.moved === false && third.reason === 'no-old-dir');
check('does not create an empty profile', !fs.existsSync(path.join(cleanDir, 'NTAPI')));

// 4) same name on both sides does nothing.
check('same name is a no-op', migrateUserDataDir({ configDir, from: 'NTAPI', to: 'NTAPI' }).reason === 'nothing-to-do');

fs.rmSync(root, { recursive: true, force: true });

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll user-data migration checks passed');
