'use strict';

/**
 * "Update model list" must include FreePi.
 *
 * Every other provider had a step in `refreshCatalogs()`. FreePi did not: its
 * catalog was read once when the chat was created and the provider was
 * registered with that array, so pressing the button changed every list except
 * the one the user actually picks — the button looked dead (2026-12-14).
 *
 * The function is a network call inside a session closure, so this pins the
 * wiring by reading the source, the way the other event-handling tests do.
 */

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const bridge = fs.readFileSync(path.join(root, 'src', 'ntapi-bridge.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

/* ------------------------------------------------------- the missing step */

check(
  'a manual refresh re-reads the FreePi catalog',
  /const steps = \[\s*\n\s*\['free-pi', auth, \(\) => refreshFreePiCatalog\(\)\]/.test(bridge)
);
check('the step re-registers the provider with the new list', /async function refreshFreePiCatalog\(\)[\s\S]{0,900}?piApi\.registerProvider\(\s*PROVIDER_NAME/.test(bridge));
check('it rebuilds the picker rows', /freePiEntries = freePiEntriesFor\(next\)/.test(bridge));
check(
  'a read that comes back empty keeps the old rows',
  /const next = tagPlans\(catalogModelsFor\(catalog\.models, catalog\.model\)\);\s*\n\s*if \(!next\.length\) return 0;/.test(bridge)
);
check(
  'a re-register after a version upgrade uses the current list, not the first one',
  /buildProviderConfig\(baseUrl, auth\.jwt, sessionId, freePiModels, PROVIDER_NAME\)/.test(bridge)
);
check('the rows are owned by one builder', /const freePiEntriesFor = \(list\) =>/.test(bridge));

check('a refreshed Kilo model gets its vision metadata from the same list as its row',
  /refreshedCatalogs\.kilo = models;\s*kiloEntries = kiloModelEntries\(models\);/.test(bridge) &&
  /kilo: kiloModels,[\s\S]*?\.\.\.refreshedCatalogs,/.test(bridge));

/* --------------------------------------------------- what the user is told */

check('the refresh handler counts how many chats it touched', /tabs: tabsTouched/.test(main));
check(
  'the handler repaints the picker of every chat it refreshed',
  /sendTab\(tabId, 'agent:history', \{ state: tabState\(tabId\) \}\)/.test(main)
);
check('the lists are checked once after start-up', /planCatalogRefresh\(\);\s*\n\s*return tabState\(tabId\);/.test(main));
check('the start-up check waits while offline or mid-turn', /!net\.isOnline\(\) \|\| busy\) return planCatalogRefresh/.test(main));
check('the button and the start-up check run the same code', /ipcMain\.handle\('models:refresh', \(\) => refreshAllCatalogs\(\)\)/.test(main));

if (failed) {
  console.error(`\n${failed} failure(s)`);
  process.exit(1);
}
console.log('\nPASS: update model list reaches FreePi, and a failed read changes nothing');
