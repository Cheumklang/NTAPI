'use strict';
/*
 * "Which models can this key call": the check itself (one small request per
 * model), the cap on how many run at once, the key never being written down,
 * and results from an old key being left out.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  PROBE_MAX_TOKENS,
  PROBE_CONCURRENCY,
  fingerprint,
  explain,
  probeOne,
  runProbes,
  createProbeStore,
} = require('../src/model-probe');

let failed = 0;
function check(name, ok, detail = '') {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const KEY_A = 'sk-test-AAAA-1111';
const KEY_B = 'sk-test-BBBB-2222';

function fakeRuntime(behaviour) {
  const calls = [];
  let running = 0;
  let peak = 0;
  return {
    calls,
    get peak() {
      return peak;
    },
    async completeSimple(model, context, options) {
      calls.push({ model: model.id, maxTokens: options.maxTokens, text: context.messages[0].content });
      running += 1;
      peak = Math.max(peak, running);
      try {
        return await behaviour(model, options);
      } finally {
        running -= 1;
      }
    },
  };
}

const answer = (stopReason = 'stop') => async () => ({ role: 'assistant', stopReason, content: [] });

(async () => {
  // 1. The fingerprint identifies a key without holding it.
  check('a key has a fingerprint', fingerprint(KEY_A).length === 16);
  check('two keys differ', fingerprint(KEY_A) !== fingerprint(KEY_B));
  check('no key gives an empty fingerprint', fingerprint('') === '');
  check('the fingerprint does not contain the key', !fingerprint(KEY_A).includes('AAAA'));

  // 2. A provider's error text never shows the key.
  const masked = explain(`bad key ${KEY_A} refused`, KEY_A);
  check('the key is masked in an error', !masked.includes(KEY_A) && masked.includes('••••'), masked);
  check('a long error is cut', explain('x'.repeat(600)).length <= 241);

  // 3. One request per model: a reply, or a cut at the small cap, both prove the key works.
  const okRuntime = fakeRuntime(answer('stop'));
  const okRow = await probeOne(okRuntime, { id: 'm1' }, { key: KEY_A });
  check('an answer counts as usable', okRow.ok === true, JSON.stringify(okRow));
  check('the request is capped small', okRuntime.calls[0]?.maxTokens === PROBE_MAX_TOKENS && PROBE_MAX_TOKENS <= 16);
  check('the request is a plain ping', okRuntime.calls[0]?.text === 'ping');
  const cutRow = await probeOne(fakeRuntime(answer('length')), { id: 'm2' }, { key: KEY_A });
  check('a cut at the cap still counts as usable', cutRow.ok === true);

  // 4. A refusal is shown with the provider's reason; a crash is shown too.
  const refusedRow = await probeOne(
    fakeRuntime(async () => ({ role: 'assistant', stopReason: 'error', errorMessage: `quota exceeded for ${KEY_A}` })),
    { id: 'm3' },
    { key: KEY_A }
  );
  check('a refusal is not usable', refusedRow.ok === false && refusedRow.error.includes('quota exceeded'), JSON.stringify(refusedRow));
  check('the refusal does not show the key', !JSON.stringify(refusedRow).includes(KEY_A));
  const thrownRow = await probeOne(
    fakeRuntime(async () => {
      throw new Error('network down');
    }),
    { id: 'm4' },
    { key: KEY_A }
  );
  check('a thrown error is not usable and says why', thrownRow.ok === false && thrownRow.error === 'network down');

  // 5. No answer in time is its own code, so the window can word it.
  const slowRow = await probeOne(
    fakeRuntime(() => new Promise(() => {})),
    { id: 'm5' },
    { key: KEY_A, timeoutMs: 30 }
  );
  check('no answer in time is the timeout code', slowRow.ok === false && slowRow.error === 'timeout', JSON.stringify(slowRow));

  // 6. A few models at a time, each with its own key, every one reported.
  const models = Array.from({ length: 8 }, (_, i) => ({ provider: i % 2 ? 'google' : 'deepseek', id: `m${i}` }));
  const seen = [];
  const rt = fakeRuntime(async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { role: 'assistant', stopReason: 'stop', content: [] };
  });
  const rows = await runProbes({
    runtime: rt,
    models,
    keyFor: (provider) => (provider === 'google' ? KEY_A : KEY_B),
    onResult: (row) => seen.push(row.id),
  });
  check('every model is tested', rows.length === 8 && seen.length === 8);
  check('no more than the cap runs at once', rt.peak <= PROBE_CONCURRENCY && rt.peak >= 2, `peak ${rt.peak}`);
  check('each model gets its own provider key', rows.every((r) => r.fp === fingerprint(r.provider === 'google' ? KEY_A : KEY_B)));

  // 6b. A rate limit ("at once") is waited out and asked again, not reported as "no".
  let hits = 0;
  const limited = fakeRuntime(async () => {
    hits += 1;
    if (hits === 1) return { role: 'assistant', stopReason: 'error', errorMessage: '429: runs a limited number of requests at once' };
    return { role: 'assistant', stopReason: 'stop', content: [] };
  });
  const retried = await runProbes({ runtime: limited, models: [{ provider: 'zro', id: 'auto' }], keyFor: () => KEY_A, retryWaitsMs: [5, 5] });
  check('a rate-limited model is asked again and counts when it answers', retried[0]?.ok === true && limited.calls.length === 2, JSON.stringify(retried));
  const stuck = fakeRuntime(async () => ({ role: 'assistant', stopReason: 'error', errorMessage: '429 Too Many Requests' }));
  const gaveUp = await runProbes({ runtime: stuck, models: [{ provider: 'zro', id: 'auto' }], keyFor: () => KEY_A, retryWaitsMs: [5, 5] });
  check('a model still limited after the retries is reported with the reason', gaveUp[0]?.ok === false && stuck.calls.length === 3 && gaveUp[0].error.includes('429'), JSON.stringify(gaveUp));

  // 7. The store keeps results for the key they were made with, and nothing else.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-probe-'));
  const file = path.join(root, 'model-probe.json');
  const store = createProbeStore(file);
  store.record([
    { provider: 'google', id: 'gemini-a', fp: fingerprint(KEY_A), ok: true, at: 1000 },
    { provider: 'google', id: 'gemini-b', fp: fingerprint(KEY_A), ok: false, at: 1000, error: 'no access' },
  ]);
  const keyNow = (provider) => (provider === 'google' ? KEY_A : '');
  const status = store.status(keyNow);
  check('the saved results come back for the same key', status['google||gemini-a']?.ok === true && status['google||gemini-b']?.error === 'no access', JSON.stringify(status));
  check('a changed key sees none of them', Object.keys(store.status((p) => (p === 'google' ? KEY_B : ''))).length === 0);
  // A result saved with no key has an empty fingerprint: it must not show as the status of a provider with no key.
  store.record([{ provider: 'free-pi', id: 'old-426', fp: '', ok: false, at: 500, error: '426 unofficial client' }]);
  check('a result saved with no key is never shown', store.status((p) => (p === 'free-pi' ? '' : '')).hasOwnProperty('free-pi||old-426') === false);
  const onDisk = fs.readFileSync(file, 'utf8');
  check('the key itself is never written to the file', !onDisk.includes(KEY_A) && !onDisk.includes(KEY_B));
  const reopened = createProbeStore(file).status(keyNow);
  check('results survive a restart', reopened['google||gemini-b']?.error === 'no access');

  // 8. A new key starts that provider over; other providers keep theirs.
  store.record([{ provider: 'google', id: 'gemini-c', fp: fingerprint(KEY_B), ok: true, at: 2000 }]);
  const afterNewKey = store.status((p) => (p === 'google' ? KEY_B : KEY_A));
  check('a new key replaces the old google results', Object.keys(afterNewKey).length === 1 && afterNewKey['google||gemini-c']?.ok === true, JSON.stringify(afterNewKey));
  store.record([{ provider: 'deepseek', id: 'v4', fp: fingerprint(KEY_A), ok: true, at: 3000 }]);
  const both = store.status((p) => (p === 'google' ? KEY_B : KEY_A));
  check('another provider keeps its own results', both['deepseek||v4']?.ok === true && both['google||gemini-c']?.ok === true);

  // 9. A damaged file is treated as empty, not as a crash.
  fs.writeFileSync(file, '{not json');
  check('a damaged file reads as no results', Object.keys(createProbeStore(file).status(keyNow)).length === 0);
  fs.rmSync(root, { recursive: true, force: true });

  // 7. The progress reports say how far the run is and which providers are busy.
  const reports = [];
  const pr = fakeRuntime(async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { role: 'assistant', stopReason: 'stop', content: [] };
  });
  const progRows = await runProbes({
    runtime: pr,
    models: [{ provider: 'zro', id: 'a' }, { provider: 'google', id: 'b' }, { provider: 'zro', id: 'c' }],
    keyFor: () => KEY_A,
    onProgress: (p) => reports.push(p),
  });
  const last = reports[reports.length - 1];
  check('progress counts every model to the total', progRows.length === 3 && last.total === 3 && last.done === 3, JSON.stringify(last));
  check('progress names the providers still in flight', reports.some((p) => p.active.includes('zro') && p.active.includes('google')));
  check('nothing is left in flight at the end', last.active.length === 0);
  check('done goes up one model at a time', reports.every((p, i) => i === 0 || p.done >= reports[i - 1].done));

  // 10. The window and the chat are wired to it.
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const main = src('main.js');
  check('the main process answers the fetch-everything calls', ['models:fetchAll', 'models:fetchAllState', 'models:fetchAllPreview', 'models:probeStatus'].every((c) => main.includes(`ipcMain.handle('${c}'`)));
  check('the run pushes its progress to the window', main.includes("send('models:fetchAllProgress'"));
  check('the list read reports which providers it is reading', /refreshAllCatalogs\(\{ onProgress/.test(main) && /onProgress: tabsTouched \? null : onProgress/.test(main));
  check('the chat session gets the probe store', /probeStore: modelProbeStore/.test(main));
  check('each result is saved as it lands', /onResult: \(row\) => probeStore\?\.record\(\[row\]\)/.test(src('ntapi-bridge.js')));
  check('only one run at a time', /if \(modelFetchAll\.running\) throw/.test(main));
  check('the check covers every model the key can call', /const models = await services\.modelRuntime\.getAvailable\(\);/.test(src('ntapi-bridge.js')));
  const preload = src('preload.js');
  check('the window can start the run and hear its progress', /modelsFetchAll: \(\) => ipcRenderer\.invoke\('models:fetchAll'\)/.test(preload) && /onModelsFetchAllProgress: on\('models:fetchAllProgress'\)/.test(preload) && /modelsFetchAllPreview:/.test(preload));
  const html = src('renderer/index.html');
  check('the picker has the usable-only filter', html.includes('id="modelUsableOnly"'));
  check('the picker no longer carries the check button', !html.includes('id="modelProbe"'));
  const app = src('renderer/app.js');
  check('the filter hides rows that did not answer', /usableOnly \|\| row\.dataset\.probe === 'ok'/.test(app));
  const openAt = app.indexOf('async function openSettings()');
  const openBody = app.slice(openAt, app.indexOf('\n}\n', openAt));
  check('Settings paints at once and reads the lists behind the window', openAt > 0 && /refreshCatalogsBehind\(\);/.test(openBody) && !/await api\.modelsRefresh/.test(openBody));
  check('the fetch button sits on the Accounts & API keys heading', /settings-head-row[\s\S]{0,200}id="fetchAllBtn"/.test(html));
  check('the progress block is there and starts hidden', /id="fetchAllPanel" class="fetch-all" hidden/.test(html) && /id="fetchAllFill"/.test(html));
  check('the button asks in the app dialog, not the system one', /showConfirmDialog\(\{\s*kind: 'fetchAll'/.test(app) && !/window\.confirm\(t\('probe/.test(app));
  check('the fetch goes through the main process', /api\.modelsFetchAll\(\)/.test(app));
  check('the picker cells line up in fixed columns', /grid-template-columns: 15px minmax\(0, 1fr\) 88px 100px 60px/.test(src('renderer/styles.css')) && /model-cell-cost/.test(app));

  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall model-probe checks passed');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
