/*
 * Measures what loading the pi SDK does to the window at startup.
 *
 * Run with one of these modes:
 *   MODE=none      no SDK load at all (baseline)
 *   MODE=sync      load right after the window is created (the old order)
 *   MODE=deferred  load 50 ms after the page has finished loading (the new order)
 *
 *   MODE=deferred node_modules/.bin/electron --no-sandbox scripts/measure-sdk-load.js
 *
 * It opens the real renderer page, then records two things:
 *   - `loadedMs`: when the page finished loading (the window is usable from here)
 *   - `longestStallMs`: the longest gap in the main process's event loop, measured
 *     by a 5 ms heartbeat. A long gap is time the main process cannot answer
 *     anything, which is what makes the window feel like it is still starting.
 * Prints one RESULT line of JSON.
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

const MODE = ['none', 'deferred'].includes(process.env.MODE) ? process.env.MODE : 'sync';
const APP = path.join(__dirname, '..');
const ENTRY = path.join(APP, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'index.js');
const PAGE = path.join(APP, 'src', 'renderer', 'index.html');

app.whenReady().then(async () => {
  const t0 = performance.now();
  const rel = () => Math.round(performance.now() - t0);
  const win = new BrowserWindow({
    width: 1240,
    height: 840,
    show: true,
    webPreferences: { preload: path.join(APP, 'src', 'preload.js'), contextIsolation: true },
  });

  // A 5 ms heartbeat. Its late firings are the stalls.
  const beats = [];
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    beats.push({ at: now - t0, gap: now - last });
    last = now;
  }, 5);

  let loadedMs = null;
  let loadStartMs = null;
  let loadMs = 0;
  let loaded = MODE === 'none';

  const loadSdk = async () => {
    loadStartMs = rel();
    // `require`, as main.js does (`resolveSdk`), so the blocking work is the same.
    const s = performance.now();
    const mod = require(ENTRY);
    loadMs = Math.round(performance.now() - s);
    loaded = Boolean(mod && mod.SessionManager);
  };

  const done = new Promise((resolve) => {
    win.webContents.once('did-finish-load', () => {
      loadedMs = rel();
      resolve();
    });
  });
  win.loadFile(PAGE).catch(() => {});

  if (MODE === 'sync') {
    // The old order: the load starts straight after the window, before the page
    // is loaded. `import()` runs the same blocking evaluation as `require` did.
    await loadSdk();
  }
  await done;
  if (MODE === 'deferred') {
    await new Promise((r) => setTimeout(r, 50));
    await loadSdk();
  }
  await new Promise((r) => setTimeout(r, 300));
  clearInterval(timer);

  // Longest stall between the window being created and 300 ms after the load.
  const longestStallMs = Math.round(Math.max(0, ...beats.map((b) => b.gap)));
  const result = {
    mode: MODE,
    loaded,
    loadedMs,
    loadStartMs,
    loadMs,
    longestStallMs,
    stallsOver50ms: beats.filter((b) => b.gap > 50).length,
  };
  console.log(`RESULT ${JSON.stringify(result)}`);
  win.destroy();
  app.exit(loaded ? 0 : 1);
});
