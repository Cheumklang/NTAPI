'use strict';

/**
 * Move the Chromium profile from the app's old name to its new one.
 *
 * The profile is what makes saved provider keys readable: Electron's
 * safeStorage keeps its master key in `Local State` inside the profile folder
 * (`%APPDATA%\FreePi` on Windows, `~/.config/FreePi` on Linux). Changing the app
 * name moves that folder, and every key file that says `encrypted: true` becomes
 * undecryptable — the providers then look unconfigured.
 *
 * Copying the old folder once, before Chromium opens it, keeps those keys
 * working. The old folder is left in place: deleting it is the person's call,
 * and a half-copied profile is better retried than lost.
 */

const fs = require('node:fs');
const path = require('node:path');

function migrateUserDataDir({ configDir, from = 'FreePi', to = 'NTAPI', log = () => {} } = {}) {
  if (!configDir || !from || !to || from === to) return { moved: false, reason: 'nothing-to-do' };
  const oldDir = path.join(configDir, from);
  const newDir = path.join(configDir, to);

  try {
    if (!fs.existsSync(oldDir)) return { moved: false, reason: 'no-old-dir' };
    // A profile that has already been used is never overwritten: it may hold a
    // key the old one cannot decrypt, and the old copy would win.
    if (fs.existsSync(newDir) && fs.readdirSync(newDir).length > 0) {
      return { moved: false, reason: 'new-dir-in-use' };
    }
    fs.cpSync(oldDir, newDir, { recursive: true, force: false, errorOnExist: false });
    log(`copied user data ${oldDir} -> ${newDir}`);
    return { moved: true, from: oldDir, to: newDir };
  } catch (err) {
    // Never fatal: the app must open even when a profile cannot be copied.
    log(`user data migration failed: ${err?.message || err}`);
    return { moved: false, reason: 'failed', error: err };
  }
}

module.exports = { migrateUserDataDir };
