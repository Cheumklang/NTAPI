'use strict';

/**
 * What the person told the app about themselves (Settings → Your profile).
 *
 * Kept in profile.json in the profile folder. The name, tone and use go to the
 * model with each request; the picture appears on the lock screen and next to
 * this person's messages in the window.
 */
const fs = require('node:fs');

const TONES = {
  casual: 'Talk in a warm, casual way, like a friend who knows the subject.',
  polite: 'Be polite and formal.',
  concise: 'Keep answers short: the result first, with no preamble.',
  detailed: 'Explain step by step, as to someone who is learning.',
};
const USES = {
  code: 'writing software',
  docs: 'documents and everyday writing',
  study: 'studying',
  business: 'running a business or online shop',
  content: 'creating content',
};
const PICTURE_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const PICTURE_MAX = 200_000;

/** Only a small PNG data URL is accepted as a profile picture. */
function cleanPicture(value) {
  return typeof value === 'string' && value.length <= PICTURE_MAX && PICTURE_RE.test(value) ? value : '';
}

function cleanProfile(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const picture = cleanPicture(p.picture);
  return {
    // One line: it is pasted into the system prompt.
    name: String(p.name || '').replace(/[\s\u0000-\u001f"]+/g, ' ').trim().slice(0, 40),
    greet: p.greet !== false,
    tone: Object.hasOwn(TONES, p.tone) ? p.tone : '',
    use: Object.hasOwn(USES, p.use) ? p.use : '',
    starters: p.starters !== false,
    picture,
  };
}

function readProfile(file) {
  try {
    return cleanProfile(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return cleanProfile(null);
  }
}

/** Merge a change into the saved profile and return the result. */
function writeProfile(file, patch) {
  const next = cleanProfile({ ...readProfile(file), ...patch });
  fs.writeFileSync(file, JSON.stringify(next), { mode: 0o600 });
  return next;
}

/** The lines added to the system prompt, or '' when there is nothing to say. */
function profilePrompt(profile) {
  const p = cleanProfile(profile);
  const lines = [];
  if (p.name) lines.push(`Their name is "${p.name}". Address them by it where it is natural, not in every reply.`);
  if (p.tone) lines.push(TONES[p.tone]);
  if (p.use) lines.push(`They mostly use this app for ${USES[p.use]}.`);
  return lines.length ? `\n\n## About the person you are talking with\n${lines.join('\n')}` : '';
}

module.exports = { TONES, USES, PICTURE_RE, PICTURE_MAX, cleanPicture, cleanProfile, readProfile, writeProfile, profilePrompt };
