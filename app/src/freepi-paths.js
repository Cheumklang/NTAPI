'use strict';

/**
 * Where the FreePi login token lives.
 *
 * The CLI keeps its token in `~/.free-pi/agent/credentials.json`, shared by
 * every process on the machine. Inside NTAPI each local profile has its own
 * data root, so the app keeps its token under that root instead: one person's
 * FreePi sign-in (and guest allowance) never leaks into another profile.
 */
const path = require('node:path');

const APP_AGENT_DIR_NAME = 'freepi-agent';
const LEGACY_DIR_NAME = '.free-pi';

function appAgentDir(dataRoot) {
  return path.join(dataRoot, APP_AGENT_DIR_NAME);
}

function credentialsInAgentDir(agentDir) {
  return path.join(agentDir, 'credentials.json');
}

function appCredentialsPath(dataRoot) {
  return credentialsInAgentDir(appAgentDir(dataRoot));
}

function legacyCredentialsPath(homeDir) {
  return path.join(homeDir, LEGACY_DIR_NAME, 'agent', 'credentials.json');
}

module.exports = {
  APP_AGENT_DIR_NAME,
  LEGACY_DIR_NAME,
  appAgentDir,
  credentialsInAgentDir,
  appCredentialsPath,
  legacyCredentialsPath,
};
