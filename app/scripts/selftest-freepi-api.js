/**
 * Freepi's Inference API instead of a login.
 *
 * Freepi started serving an OpenAI-compatible endpoint (2026-12): one bearer key
 * from freepi.ai/dashboard/api, base `https://inference.freepi.ai/v1`, and its
 * `/v1/models` answers without a key. The user's ask was to use that key in this
 * app *instead of* signing in, so the provider now has two modes and the key is
 * the one that wins.
 *
 * What must not regress: a saved key never falls back to a guest session, the
 * picker lists the API's own models (not the login host's dead catalog), and the
 * card has a field to paste the key into.
 *
 * Run from app/:   node scripts/selftest-freepi-api.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src');
const bridge = fs.readFileSync(path.join(root, 'freepi-bridge.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
  }
}

/* ------------------------------- the endpoint ------------------------------ */

check('the bridge knows the inference host', /const INFERENCE_BASE_URL = 'https:\/\/inference\.freepi\.ai';/.test(bridge));
check('the model list comes from the API itself', /new URL\('\/v1\/models', INFERENCE_BASE_URL\)/.test(bridge));
check('a documented window is used when the API sends none', /INFERENCE_CONTEXT_WINDOW = 131072/.test(bridge));

/** The real name helper, so a picker row is not the raw id. */
const pretty = (() => {
  const start = bridge.indexOf('function prettyModelName(');
  const brandLine = (bridge.match(/const BRAND_NAMES = \{[^}]*\};/) || [])[0];
  if (start === -1 || !brandLine) return null;
  let depth = 0;
  for (let i = bridge.indexOf('{', start); i < bridge.length; i += 1) {
    if (bridge[i] === '{') depth += 1;
    else if (bridge[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        // eslint-disable-next-line no-new-func
        return new Function(`${brandLine}\nreturn (${bridge.slice(start, i + 1)})`)();
      }
    }
  }
  return null;
})();
check('a model id becomes a readable name', typeof pretty === 'function');
if (pretty) {
  check('deepseek-v4.1-flash', pretty('deepseek-v4.1-flash') === 'DeepSeek V4.1 Flash', pretty('deepseek-v4.1-flash'));
  check('a namespaced id drops the namespace', pretty('freepi/some-model') === 'Some Model', pretty('freepi/some-model'));
  check('an empty id is not a crash', pretty('') === '');
}

/* ------------------------------ which mode wins ---------------------------- */

check('the key arrives as an option', /freepiKey = null,/.test(bridge));
check('and is remembered per session', /let activeFreePiKey = freepiKey \? String\(freepiKey\)\.trim\(\) : null;/.test(bridge));
check(
  'a saved key replaces the login',
  /if \(activeFreePiKey\) \{\n(?:.*\n){0,4}?\s*auth = \{ jwt: activeFreePiKey, guest: false, inference: true \};/.test(bridge)
);
check(
  'the login resolver is only reached without a key',
  /auth = \{ jwt: activeFreePiKey, guest: false, inference: true \};\n\s*\} else \{\n\s*try \{\n\s*auth = await resolveFreePiAuth\(/.test(bridge)
);
check(
  'the picker reads the API catalog in key mode',
  /activeFreePiKey\n\s*\? await cachedCatalog\('freepi-api', activeFreePiKey, fetchInferenceModels/.test(bridge)
);
check('a key session talks to the inference host', /const providerBaseUrl = activeFreePiKey \? INFERENCE_BASE_URL : baseUrl;/.test(bridge));
check(
  'the provider is registered against that host',
  /buildProviderConfig\(providerBaseUrl, auth\.jwt, sessionId, models, PROVIDER_NAME\)/.test(bridge)
);
check('the ad stream is not fetched in key mode', /const ads = plan\.ads && !activeFreePiKey/.test(bridge));
check('the row carries the API window when it publishes one', /Number\(m\.contextWindow\) > 0 \? Number\(m\.contextWindow\) : CONTEXT_WINDOW/.test(bridge));
check('a key can be swapped on an open tab', /applyFreePiKey,\n/.test(bridge) && /freePiKeyMode: \(\) => Boolean\(activeFreePiKey\)/.test(bridge));

/* ---------------------------------- main ---------------------------------- */

check('the key lives in its own file', /fileName: 'freepi\.json'/.test(main));
check('every session is built with it', /freepiKey: freepiKeys\.read\(\)/.test(main));
check('the window can ask for its state', /ipcMain\.handle\('freepi:status'/.test(main));
check('and save one', /ipcMain\.handle\('freepi:setKey'/.test(main));
check('and remove one', /ipcMain\.handle\('freepi:clearKey'/.test(main));
check('an empty key is refused before anything is written', /Paste the API key from freepi\.ai\/dashboard\/api first\./.test(main));
check('the settings payload names the host', /freepi: 'https:\/\/inference\.freepi\.ai'/.test(main));

/* ---------------------------- window and wording --------------------------- */

check('preload exposes the three calls', /freepiStatus:/.test(preload) && /freepiSetKey:/.test(preload) && /freepiClearKey:/.test(preload));
check('the card has a field for the key', /id="freepiKeyInput"/.test(html));
check('with a save and a remove button', /id="freepiSave"/.test(html) && /id="freepiRemove"/.test(html));
check('the key button opens the referral link', /openExternal\('https:\/\/freepi\.ai\/\?ref=3tygm5kd'\)/.test(renderer));
check('the card paints the key state', /async function paintFreePiKey\(\)/.test(renderer));
check('saving refreshes the card', /el\('freepiSave'\)\?\.addEventListener\('click'/.test(renderer));
check('removing clears the field', /el\('freepiRemove'\)\?\.addEventListener\('click'/.test(renderer));
check('both languages explain it', (renderer.match(/freepiKeySaved:/g) || []).length === 2);
check('and both warn about the first-message consent', (renderer.match(/I agree to continue/g) || []).length === 2);

if (failed) {
  console.error(`\n${failed} freepi-api check(s) failed.`);
  process.exit(1);
}
console.log('\nPASS: Freepi runs on an API key from the dashboard, without a login');
