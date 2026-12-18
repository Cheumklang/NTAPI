'use strict';

/**
 * FreePi login is per local profile, not per machine.
 *
 * The bug this locks down: chats and provider keys moved into `profiles/<id>/`
 * while the FreePi token stayed at `~/.free-pi/agent/credentials.json`, so a
 * second person on the same computer was already signed in as the first.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const bridge = require('../src/ntapi-bridge');
const accounts = require('../src/profile-accounts');
const freepiPaths = require('../src/freepi-paths');

let passed = 0;
function ok(label, cond) {
  assert.ok(cond, label);
  passed += 1;
  console.log(`PASS: ${label}`);
}

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-freepi-profile-'));
}
function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

(async () => {
  const root = tempRoot();
  try {
    const profileA = path.join(root, 'profiles', 'u-aaaaaaaaaaaa');
    const profileB = path.join(root, 'profiles', 'u-bbbbbbbbbbbb');
    fs.mkdirSync(profileA, { recursive: true });
    fs.mkdirSync(profileB, { recursive: true });

    bridge.setAgentDir(freepiPaths.appAgentDir(profileA));
    const credA = bridge.getCredentialsPath();
    ok('profile A credentials live under its data root', credA === path.join(profileA, 'freepi-agent', 'credentials.json'));
    ok('profile A path is not the shared CLI token', credA !== path.join(os.homedir(), '.free-pi', 'agent', 'credentials.json'));
    await bridge.saveJwt(credA, 'token-A');

    bridge.setAgentDir(freepiPaths.appAgentDir(profileB));
    const credB = bridge.getCredentialsPath();
    ok('profile B credentials live under its own data root', credB === path.join(profileB, 'freepi-agent', 'credentials.json') && credB !== credA);
    ok('profile B starts without profile A token', !fs.existsSync(credB));

    // resolveAuth must write a guest token into the profile path it was given.
    const originalFetch = global.fetch;
    global.fetch = async (url) => {
      const token = String(url).endsWith('/auth/guest') ? 'guest-B' : '';
      return { ok: Boolean(token), status: token ? 200 : 404, json: async () => ({ token }) };
    };
    try {
      const auth = await bridge.resolveAuth('https://example.invalid', credB);
      ok('guest sign-in resolves for profile B', auth.jwt === 'guest-B' && auth.guest === true);
      ok('guest token saved to profile B only', JSON.parse(fs.readFileSync(credB, 'utf8')).token === 'guest-B');
      ok('profile A token untouched by profile B sign-in', JSON.parse(fs.readFileSync(credA, 'utf8')).token === 'token-A');
    } finally {
      global.fetch = originalFetch;
    }

    // Legacy machine-wide token moves into the first profile only.
    const home = path.join(root, 'home');
    const legacy = freepiPaths.legacyCredentialsPath(home);
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, JSON.stringify({ token: 'legacy-owner' }));
    const profileC = path.join(root, 'profiles', 'u-cccccccccccc');
    const profileD = path.join(root, 'profiles', 'u-dddddddddddd');
    ok('legacy token migrates into first profile', accounts.migrateLegacyFreePiLogin(profileC, home) === true);
    ok('migrated token lands in profile path', JSON.parse(fs.readFileSync(freepiPaths.appCredentialsPath(profileC), 'utf8')).token === 'legacy-owner');
    ok('legacy source removed after migration', !fs.existsSync(legacy));
    ok('later profile does not inherit legacy token', accounts.migrateLegacyFreePiLogin(profileD, home) === false && !fs.existsSync(freepiPaths.appCredentialsPath(profileD)));
    ok('existing profile token is never overwritten', accounts.migrateLegacyFreePiLogin(profileC, home) === false);

    // Existing multi-profile install: everyone keeps the old login once, copies
    // are independent afterwards, and the shared file is gone.
    const root2 = path.join(root, 'multi');
    const home2 = path.join(root, 'home2');
    fs.mkdirSync(root2, { recursive: true });
    const first = accounts.createUser(root2, { name: 'First', password: 'pass1234' });
    const second = accounts.createUser(root2, { name: 'Second', password: 'pass1234' });
    const legacy2 = freepiPaths.legacyCredentialsPath(home2);
    fs.mkdirSync(path.dirname(legacy2), { recursive: true });
    fs.writeFileSync(legacy2, JSON.stringify({ token: 'legacy-shared' }));
    const seeded = accounts.migrateLegacyFreePiLoginToProfiles(root2, home2);
    ok('upgrade seeds every existing profile', seeded.length === 2 && seeded.includes(first.user.id) && seeded.includes(second.user.id));
    ok('both profiles keep the old login', JSON.parse(fs.readFileSync(freepiPaths.appCredentialsPath(first.profileDir), 'utf8')).token === 'legacy-shared' && JSON.parse(fs.readFileSync(freepiPaths.appCredentialsPath(second.profileDir), 'utf8')).token === 'legacy-shared');
    ok('shared legacy token removed after seeding', !fs.existsSync(legacy2));
    accounts.createUser(root2, { name: 'Third', password: 'pass1234' });
    ok('new profile created later is not seeded', accounts.migrateLegacyFreePiLoginToProfiles(root2, home2).length === 0);
    fs.rmSync(freepiPaths.appCredentialsPath(first.profileDir), { force: true });
    ok('signing out one profile leaves the other signed in', !fs.existsSync(freepiPaths.appCredentialsPath(first.profileDir)) && JSON.parse(fs.readFileSync(freepiPaths.appCredentialsPath(second.profileDir), 'utf8')).token === 'legacy-shared');
  } finally {
    bridge.setAgentDir(null);
    cleanup(root);
  }
  console.log(`PASS: all ${passed} FreePi profile checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
