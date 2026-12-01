'use strict';

/**
 * Mark the picker rows that can read a picture.
 *
 * `vision` lives on the provider model, not on the entry the picker receives,
 * and eighteen entry builders would each have to copy it. One pass over the same
 * catalog objects the entries were built from keeps that in one place.
 */
function withVision(entries, catalogs) {
  const seen = new Set();
  for (const [provider, models] of Object.entries(catalogs || {})) {
    for (const m of models || []) if (m && m.vision && m.id) seen.add(`${provider}||${m.id}`);
  }
  return (entries || []).map((entry) =>
    seen.has(`${entry.provider}||${entry.id}`) ? { ...entry, vision: true } : entry
  );
}

module.exports = { withVision };
