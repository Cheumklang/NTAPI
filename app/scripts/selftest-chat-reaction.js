/**
 * The agent's chat reaction: the emoji list, the store that keeps each reaction under
 * its own turn, and the wiring from the agent's tool to the window.
 *
 * Run from app/:   node scripts/selftest-chat-reaction.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { REACTIONS, isReaction, readReactions, reactionFor, writeReaction } = require('../src/chat-reactions');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail === undefined ? '' : `\n  ${JSON.stringify(detail)}`}`);
  }
}

const root = path.join(__dirname, '..', 'src');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// --- the emoji list ---
check('the list has eight reactions', REACTIONS.length === 8, REACTIONS.length);
check('every reaction is a distinct, non-empty string', new Set(REACTIONS).size === REACTIONS.length && REACTIONS.every((e) => typeof e === 'string' && e.length > 0));
check('a listed reaction is accepted', isReaction('👍') && isReaction('❤️'));
check('an unlisted or empty value is refused', !isReaction('🦄') && !isReaction('') && !isReaction(null) && !isReaction(' 👍'));

// --- the store ---
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-react-'));
const file = path.join(dir, 'chat-reactions.json');
const sessionA = '/sessions/a.jsonl';
const sessionB = '/sessions/b.jsonl';
const ts = 1700000000123;

check('a reading with no file is an empty store, not an error', Object.keys(readReactions(file)).length === 0);
check('a reaction is stored for its turn', writeReaction(file, sessionA, ts, '👍') === true);
let store = readReactions(file);
check('the stored reaction is found by session and time', reactionFor(store, sessionA, ts) === '👍');
check('a number-like time is matched the same way', reactionFor(store, sessionA, String(ts)) === '👍');
check('another turn of the same session is untouched', reactionFor(store, sessionA, ts + 1) === null);
check('another session is untouched', reactionFor(store, sessionB, ts) === null);

check('a later reaction replaces the earlier one on the same turn', writeReaction(file, sessionA, ts, '🎉') === true);
store = readReactions(file);
check('the turn holds one reaction after a replacement', reactionFor(store, sessionA, ts) === '🎉');

check('an unlisted emoji is refused', writeReaction(file, sessionA, ts, '🦄') === false);
check('a missing session key is refused', writeReaction(file, '', ts, '👍') === false);
check('a time that is not a number is refused', writeReaction(file, sessionA, 'soon', '👍') === false);
check('refused writes leave the stored reaction as it was', reactionFor(readReactions(file), sessionA, ts) === '🎉');

check('a second turn keeps the first one', writeReaction(file, sessionA, ts + 5000, '✅') === true && reactionFor(readReactions(file), sessionA, ts) === '🎉');
check('no temporary file is left beside the store', fs.readdirSync(dir).join(',') === 'chat-reactions.json', fs.readdirSync(dir));

// A broken or hand-edited file must not break the chat: it reads as empty and is rewritten.
fs.writeFileSync(file, '{not json');
check('a broken file reads as an empty store', Object.keys(readReactions(file)).length === 0);
check('a broken file does not hide a new reaction', writeReaction(file, sessionA, ts, '🙏') === true && reactionFor(readReactions(file), sessionA, ts) === '🙏');
fs.writeFileSync(file, '[1,2]');
check('a file that is not an object reads as empty', Object.keys(readReactions(file)).length === 0);
fs.writeFileSync(file, JSON.stringify({ [sessionA]: { [ts]: '🦄' } }));
check('a stored value outside the list is not shown', reactionFor(readReactions(file), sessionA, ts) === null);
fs.rmSync(dir, { recursive: true, force: true });

// --- the wiring from the agent's tool to the window ---
const main = read('main.js');
const bridge = read('ntapi-bridge.js');
const preload = read('preload.js');
const window = read('renderer/app.js');
const css = read('renderer/styles.css');

check('main keeps the reaction store apart from the session files', main.includes("path.join(DATA_ROOT, 'chat-reactions.json')"));
check('main answers the tool through reactToTurn', main.includes('function reactToTurn(tabId, emoji)') && main.includes('chatReaction: { react: (emoji) => reactToTurn(tabId, emoji) }'));
check('main tells the window which turn was reacted to', main.includes("sendTab(tabId, 'agent:reaction', { emoji, ts })"));
check('main puts saved reactions back on the history', main.includes('reactionFor(reactions, tab.handle.session.sessionFile, Number(m.ts))'));
check('the bridge declares chat_react only when the callback is given', bridge.includes('chatReaction = null') && bridge.includes("name: 'chat_react'") && bridge.includes("...(chatReactionExtension ? ['chat_react'] : [])"));
check('the bridge loads its emoji list from the store module', bridge.includes("require('./chat-reactions')"));
check('preload exposes the reaction event', preload.includes("onReaction: on('agent:reaction')"));
check('the window listens for reactions and paints them', window.includes('api.onReaction((p) => applyReaction(p));') && window.includes('paintReaction(bubbles[bubbles.length - 1], p.emoji);'));
check('the window draws a saved reaction again on replay', window.includes('reaction: m.reaction'));
check('both languages have the reaction label', (window.match(/reactedWith:/g) || []).length === 2);
check('the reaction chip has a style', css.includes('.msg.user > .msg-reaction'));

if (failed) {
  console.error(`\n${failed} chat-reaction check(s) failed`);
  process.exit(1);
}
console.log('\nchat reaction: all checks passed');
