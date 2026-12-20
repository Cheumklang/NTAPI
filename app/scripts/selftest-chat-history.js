'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cf = require('../src/chat-folder');
const ch = require('../src/chat-history');
const { sessionDirName } = require('../src/session-paths');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const LF = '\n';
const header = (id) => `${JSON.stringify({ type: 'session', version: 3, id, cwd: 'x' })}${LF}`;
const line = (text) => `${JSON.stringify({ type: 'message', text })}${LF}`;
const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-chat-history-'));
const store = path.join(root, 'store');
fs.mkdirSync(store, { recursive: true });
const transcript = path.join(store, '2026-12-18T10-00-00-000Z_aaa.jsonl');
fs.writeFileSync(transcript, header('aaa') + line('hello'));

const picked = path.join(root, 'AI');
fs.mkdirSync(picked, { recursive: true });
const chatA = cf.ensureChatFolder(picked, 'chat-2026-12-18-1903-429907');
const mirrorA = path.join(chatA, ch.HISTORY_DIR, path.basename(transcript));

check('a new transcript is copied into its chat folder', ch.mirrorTranscript(chatA, transcript) === true);
check('the copy is byte-identical', same(mirrorA, transcript));

fs.appendFileSync(transcript, line('second'));
ch.mirrorTranscript(chatA, transcript);
check('a grown transcript is copied again', same(mirrorA, transcript));

fs.appendFileSync(transcript, '{"type":"message","te');
ch.mirrorTranscript(chatA, transcript);
const lastFull = fs.readFileSync(transcript);
check(
  'a half-written line is not copied yet',
  same(mirrorA, transcript) === false && fs.readFileSync(mirrorA).equals(lastFull.subarray(0, lastFull.lastIndexOf(10) + 1)),
);
fs.appendFileSync(transcript, `xt":"third"}${LF}`);
ch.mirrorTranscript(chatA, transcript);
check('the line is copied once it is complete', same(mirrorA, transcript));

fs.writeFileSync(transcript, header('zzz') + line('rewritten'));
ch.mirrorTranscript(chatA, transcript);
check('a rewritten, shorter transcript replaces the copy', same(mirrorA, transcript));

const plain = path.join(root, 'plain');
fs.mkdirSync(plain);
check('a folder that is not a chat folder keeps no copy', ch.mirrorTranscript(plain, transcript) === false);

const transcriptB = path.join(store, '2026-12-18T12-00-00-000Z_ccc.jsonl');
fs.writeFileSync(transcriptB, header('ccc') + line('nested'));
const chatB = cf.ensureChatFolder(path.join(picked, 'proj', 'deep'), 'chat-2026-12-18-1904-10e7e4');
ch.mirrorTranscript(chatB, transcriptB);

fs.mkdirSync(path.join(picked, 'chat-2026-12-18-1905-534ab0'));
let deep = picked;
for (let i = 0; i < 9; i += 1) deep = path.join(deep, `l${i}`);
const chatDeep = cf.ensureChatFolder(deep, 'chat-2026-12-18-1906-937e84');
ch.mirrorTranscript(chatDeep, transcriptB);

const found = ch.findChatFolders(picked).map((p) => path.basename(p)).sort();
check(
  'every marked chat folder under the pick is found, nested ones too; unmarked and too-deep are not',
  found.join() === ['chat-2026-12-18-1903-429907', 'chat-2026-12-18-1904-10e7e4'].join(),
);

const sessionsRoot = path.join(root, 'sessions-here');
const first = ch.restoreChatHistories(picked, { sessionsRoot });
const targetA = path.join(sessionsRoot, sessionDirName(chatA), path.basename(transcript));
const targetB = path.join(sessionsRoot, sessionDirName(chatB), path.basename(transcriptB));
check('both chats are restored into the sessions folder of the pick', first.restored.length === 2);
check('restored copies match the mirrors', same(targetA, mirrorA) && same(targetB, path.join(chatB, ch.HISTORY_DIR, path.basename(transcriptB))));
check('a second pick restores nothing new', ch.restoreChatHistories(picked, { sessionsRoot }).restored.length === 0);

fs.writeFileSync(targetB, header('ccc'));
ch.restoreChatHistories(picked, { sessionsRoot });
check('a shorter copy of the same chat gets the lines it is missing', same(targetB, path.join(chatB, ch.HISTORY_DIR, path.basename(transcriptB))));

fs.writeFileSync(targetB, header('other') + line('theirs'));
const before = fs.readFileSync(targetB);
ch.restoreChatHistories(picked, { sessionsRoot });
check('a copy that differs from the mirror is left alone', fs.readFileSync(targetB).equals(before));

const junkRoot = path.join(root, 'sessions-junk');
fs.mkdirSync(path.join(chatA, ch.HISTORY_DIR), { recursive: true });
fs.writeFileSync(path.join(chatA, ch.HISTORY_DIR, 'junk.jsonl'), line('not a session'));
ch.restoreChatHistories(picked, { sessionsRoot: junkRoot });
check('a file in the history folder that is not a transcript is not restored', !fs.existsSync(path.join(junkRoot, sessionDirName(chatA), 'junk.jsonl')));

// A longer copy in the folder is not replaced by an older prefix of the transcript.
const keepRoot = path.join(root, 'keep');
const chatP = cf.ensureChatFolder(path.join(keepRoot, 'P'), 'chat-2026-12-18-1907-aaaaaa');
const longFile = path.join(keepRoot, 'long', 'same.jsonl');
const shortFile = path.join(keepRoot, 'short', 'same.jsonl');
fs.mkdirSync(path.dirname(longFile), { recursive: true });
fs.mkdirSync(path.dirname(shortFile), { recursive: true });
fs.writeFileSync(longFile, header('lll') + line('1') + line('2'));
fs.writeFileSync(shortFile, header('lll') + line('1'));
const mirrorP = path.join(chatP, ch.HISTORY_DIR, 'same.jsonl');
ch.mirrorTranscript(chatP, longFile);
ch.mirrorTranscript(chatP, shortFile);
check('an older prefix does not replace the longer copy in the folder', same(mirrorP, longFile));

// Chats written by another profile on this machine.
const pulledPicked = path.join(root, 'AI3');
fs.mkdirSync(pulledPicked);
const chatC = cf.ensureChatFolder(pulledPicked, 'chat-2026-12-18-1903-429907');
const profilesRoot = path.join(root, 'accounts', 'profiles');
const oldSessions = path.join(profilesRoot, 'u-old', 'sessions');
const otherSessions = path.join(profilesRoot, 'u-other', 'sessions');
fs.mkdirSync(path.join(oldSessions, 'AI3'), { recursive: true });
fs.mkdirSync(path.join(otherSessions, 'AI3'), { recursive: true });
const oldFile = path.join(oldSessions, 'AI3', '2026-12-18T09-00-00-000Z_ddd.jsonl');
fs.writeFileSync(oldFile, `${JSON.stringify({ type: 'session', version: 3, id: 'ddd', cwd: 'D:\\AI3\\chat-2026-12-18-1903-429907' })}${LF}${line('unfinished work')}`);
fs.writeFileSync(path.join(otherSessions, 'AI3', '2026-12-18T10-00-00-000Z_eee.jsonl'), `${JSON.stringify({ type: 'session', version: 3, id: 'eee', cwd: 'C:\\elsewhere\\chat-2026-12-18-1999-aaaaaa' })}${LF}`);
fs.writeFileSync(path.join(otherSessions, 'AI3', 'bad.jsonl'), 'not json\n');
const storeRoots = [oldSessions, otherSessions, path.join(root, 'accounts', 'missing')];
const pulled = ch.importTranscriptsFrom(pulledPicked, storeRoots);
const mirrorC = path.join(chatC, ch.HISTORY_DIR, path.basename(oldFile));
check('a chat written by another profile is pulled into its chat folder', pulled === 1 && same(mirrorC, oldFile));
check('transcripts for other chats or with unreadable headers are not pulled', fs.readdirSync(path.join(chatC, ch.HISTORY_DIR)).join() === path.basename(oldFile));
const sessionsPulled = path.join(root, 'sessions-pulled');
ch.restoreChatHistories(pulledPicked, { sessionsRoot: sessionsPulled });
check('the pulled chat appears in this profile sessions folder', same(path.join(sessionsPulled, sessionDirName(chatC), path.basename(oldFile)), oldFile));
check('pulling again changes nothing', ch.importTranscriptsFrom(pulledPicked, storeRoots) === 0);

// Deleting a chat takes its copy in the chat folder too, so a later start cannot bring it back.
{
  const base = path.join(root, 'deleted');
  fs.mkdirSync(base, { recursive: true });
  const chat = cf.ensureChatFolder(base);
  const tx = path.join(store, '2026-12-20T10-00-00-000Z_del.jsonl');
  fs.writeFileSync(tx, header('del') + line('gone'));
  ch.mirrorTranscript(chat, tx);
  const copy = path.join(chat, ch.HISTORY_DIR, path.basename(tx));
  check('the copy exists before the delete', fs.existsSync(copy));
  check('forgetTranscript removes the copy', ch.forgetTranscript(chat, tx) === true && !fs.existsSync(copy));
  check('the empty history folder goes too', !fs.existsSync(path.join(chat, ch.HISTORY_DIR)));
  const deletedSessions = path.join(root, 'deleted-sessions');
  fs.mkdirSync(deletedSessions, { recursive: true });
  const back = ch.restoreChatHistories(base, { sessionsRoot: deletedSessions });
  check('a later pick does not bring the deleted chat back', back.restored.length === 0 && !fs.existsSync(path.join(deletedSessions, sessionDirName(chat), path.basename(tx))));
  check('forgetting twice is harmless', ch.forgetTranscript(chat, tx) === false);
  check('a folder that is not a chat folder is left alone', ch.forgetTranscript(plain, tx) === false);
}

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
check('picking a folder restores the chats kept under it', /ipcMain\.handle\('fs:pickFolder'[\s\S]*?restoreChatsFrom\(/.test(mainSrc));
check('a finished turn refreshes the copy in its chat folder', /case 'agent_settled': \{\s*mirrorChatHistory\(tab\)/.test(mainSrc));
check('deleting a chat drops its copy too', /ipcMain\.handle\('session:delete'[\s\S]*?chatHistory\.forgetTranscript\(folder, target\)/.test(mainSrc));
check('a deleted chat is never mirrored back', /function mirrorChatHistory\(tab\) \{[\s\S]{0,200}?if \(!\[\.\.\.tabs\.values\(\)\]\.includes\(tab\)\) return;/.test(mainSrc));

check('the sidebar looks for chats in a workspace the first time it lists it', /async function listSessions\(cwd\) \{\s*restoreChatsOnce\(cwd\)/.test(mainSrc));
check('the other profiles are found from the open profile folder when the environment lacks the base', /path\.dirname\(path\.dirname\(DATA_ROOT\)\)/.test(mainSrc));

fs.rmSync(root, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;
