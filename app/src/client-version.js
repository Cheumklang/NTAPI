'use strict';

/**
 * Whether a provider's error text says the request was refused as too old
 * (HTTP 426 / upgrade_required). The app claims no client version any more; this
 * only names the failure so the message can say what happened.
 */
function isUpgradeRequired(text) {
  if (!text) return false;
  const raw = typeof text === 'string' ? text : JSON.stringify(text);
  return /upgrade_required/.test(raw) || /\b426\b/.test(raw);
}

module.exports = { isUpgradeRequired };
