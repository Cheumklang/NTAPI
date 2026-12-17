#!/usr/bin/env node
/**
 * Browser control without the NTAPI window.
 *
 *   node scripts/browser-daemon.js        (run from app/)
 *
 * It serves the same extension port and the same browser-gateway.json door as
 * the app. Ctrl+C stops it. Opening NTAPI with browser control on takes over
 * from it, and the ntapi-browser CLI starts it when no door answers.
 */
'use strict';

const { startBrowserDaemon } = require('../src/browser-daemon');
const browserOwner = require('../src/browser-owner');

async function main() {
  const dataRoot = browserOwner.defaultDataRoot();
  const pkg = require('../package.json');
  const manifest = require('../browser-extension/manifest.json');
  let daemon;
  try {
    daemon = await startBrowserDaemon({
      dataRoot,
      bundledVersion: manifest.version || '',
      version: pkg.version,
      log: (line) => console.log(`ntapi-daemon: ${line}`),
    });
  } catch (err) {
    console.error(`ntapi-daemon: ${err.message}`);
    return 1;
  }
  const quit = () => {
    daemon.stop().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  // Even a hard exit leaves no claim behind for the app to trip over.
  process.on('exit', () => browserOwner.releaseOwner(dataRoot, process.pid));
  console.log(`ntapi-daemon: browser control on 127.0.0.1:${daemon.port} (data: ${dataRoot}). Ctrl+C stops it.`);
  return null;
}

main().then((code) => {
  if (code !== null) process.exitCode = code;
});
