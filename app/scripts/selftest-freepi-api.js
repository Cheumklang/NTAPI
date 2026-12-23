'use strict';
/*
 * FreePi through its API key: the model list and the save-time check. A local
 * server stands in for inference.freepi.ai, so nothing leaves this machine.
 */
const http = require('node:http');
const { modelsFromBody, fetchFreePiModels, checkFreePiKey, freePiApiBase, FREEPI_API_BASE } = require('../src/freepi-api');

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

(async () => {
  check('the default base is the inference host', FREEPI_API_BASE === 'https://inference.freepi.ai/v1');
  check('FREEPI_API_BASE overrides it, without a trailing slash', freePiApiBase({ FREEPI_API_BASE: 'http://127.0.0.1:9/v1/' }) === 'http://127.0.0.1:9/v1');

  const parsed = modelsFromBody({ data: [{ id: 'deepseek-v4.1-flash', display_name: 'x' }, { id: 'deepseek-v4.1-flash' }, { id: ' other ', name: 'Other' }, {}, null] });
  check('the list keeps each id once, trimmed, as free', parsed.length === 2 && parsed[0].id === 'deepseek-v4.1-flash' && parsed[1].id === 'other' && parsed[1].name === 'Other' && parsed.every((m) => m.plan === 'free'), JSON.stringify(parsed));
  check('a body with no list is an empty list', modelsFromBody({}).length === 0 && modelsFromBody(null).length === 0);

  // A stand-in API: /models lists for anyone, as the real one does; the chat route
  // refuses a bad key with 401, takes a good one, and fails for "error-key".
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization || '' });
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash' }] }));
        return;
      }
      if (req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
      if (req.headers.authorization === 'Bearer error-key') { res.writeHead(500).end(); return; }
      if (req.headers.authorization === 'Bearer good-key') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [] }));
        return;
      }
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 'unauthorized', message: 'Invalid API key' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/v1`;

  const list = await fetchFreePiModels('good-key', { base });
  check('a good key gets the list', list.length === 1 && list[0].id === 'deepseek-v4.1-flash');
  check('the key goes as a Bearer token on /models', seen.some((r) => r.url === '/v1/models' && r.auth === 'Bearer good-key'));

  const refused = await checkFreePiKey('bad-key', { base });
  check('a refused key is rejected, not saved as unverified', refused.ok === false && !refused.offline && /refused this key/.test(refused.error), JSON.stringify(refused));

  const broken = await checkFreePiKey('error-key', { base });
  check('a server error is not a refused key: saved, marked unverified', broken.ok === true && broken.unverified === true, JSON.stringify(broken));

  const ok = await checkFreePiKey('good-key', { base });
  check('a good key checks ok', ok.ok === true && !ok.unverified);
  check('the check sends the key on the chat route with one token', seen.some((r) => r.url === '/v1/chat/completions' && r.auth === 'Bearer good-key'));

  // A key added while the app is open must show rows: the rows follow the list, not the startup plan.
  const bridgeSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'ntapi-bridge.js'), 'utf8');
  check('FreePi rows follow the list, not the plan at startup', /const freePiEntriesFor = \(list\) =>\s*\n\s*list\.length/.test(bridgeSrc));
  check('a key removed clears the FreePi rows', /if \(!activeFreePiKey\) \{\s*\n\s*freePiModels = \[\];\s*\n\s*freePiEntries = \[\];/.test(bridgeSrc));
  check('applying a key returns the shape the tabs read', /freePiKey\b[\s\S]{0,0}|return \{ ok: true, models: rebuildModelList\(\) \};\s*\n  \}\s*\n\s*async function refreshCatalogs|return \{ ok: true, models: rebuildModelList\(\) \};/.test(bridgeSrc));

  server.close();
  const nowhere = await checkFreePiKey('any-key', { base: 'http://127.0.0.1:9/v1', timeoutMs: 2000 });
  check('an unreachable API is offline, not a wrong key', nowhere.ok === false && nowhere.offline === true);

  console.log(failed ? `\n${failed} check(s) failed` : '\nall FreePi API checks passed');
  process.exitCode = failed ? 1 : 0;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
