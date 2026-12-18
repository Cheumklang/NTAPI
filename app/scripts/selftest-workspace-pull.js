'use strict';

// A plain folder picked by hand (no chat- name), written by an older build: its
// chats sit in the sessions folder named after it, in whichever profile wrote them.
// Picking the folder must copy those into this profile, and only that folder's.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ch = require('../src/chat-history');
const { sessionDirName } = require('../src/session-paths');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const LF = '\n';
const header = (id, cwd) => `${JSON.stringify({ type: 'session', version: 3, id, cwd })}${LF}`;
const line = (text) => `${JSON.stringify({ type: 'message', text })}${LF}`;
const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-workspace-pull-'));
const base = path.join(root, 'NTAPI');
const profileA = path.join(base, 'profiles', 'u-aaaaaaaaaaaa', 'sessions');
const profileB = path.join(base, 'profiles', 'u-bbbbbbbbbbbb', 'sessions');
const sharedRoot = path.join(base, 'sessions');
const picked = 'D:\\AI';
const dirName = sessionDirName(picked);

check('the old folder D:\\AI keeps the sessions folder name AI', dirName === 'AI');

// Profile A wrote two chats in D:\AI, and one chat in a different folder named AI3.
const oneA = path.join(profileA, 'AI', '2026-12-10T09-00-00-000Z_one.jsonl');
const twoA = path.join(profileA, 'AI', '2026-12-11T09-00-00-000Z_two.jsonl');
const otherA = path.join(profileA, 'AI3', '2026-12-12T09-00-00-000Z_other.jsonl');
fs.mkdirSync(path.dirname(oneA), { recursive: true });
fs.mkdirSync(path.dirname(otherA), { recursive: true });
fs.writeFileSync(oneA, header('one', picked) + line('first chat'));
fs.writeFileSync(twoA, header('two', picked) + line('second chat'));
fs.writeFileSync(otherA, header('other', 'D:\\AI3') + line('not this folder'));

// Profile B (this profile) already has chat one, cut short at a line, and nothing else.
const oneB = path.join(profileB, 'AI', path.basename(oneA));
fs.mkdirSync(path.dirname(oneB), { recursive: true });
fs.writeFileSync(oneB, header('one', picked));

const storeRoots = [profileA, profileB, sharedRoot, path.join(base, 'profiles', 'u-cccccccccccc', 'sessions')];

const pulled = ch.pullWorkspaceTranscripts(dirName, storeRoots, profileB);
check('two chats of the folder are pulled (one extended, one copied)', pulled === 2);
check('the chat missing here is copied byte-identical', same(path.join(profileB, 'AI', path.basename(twoA)), twoA));
check('the chat that was cut short gets its missing lines', same(oneB, oneA));
check('a chat of another folder named AI3 is not pulled', !fs.existsSync(path.join(profileB, 'AI3')));
check('a second pick changes nothing', ch.pullWorkspaceTranscripts(dirName, storeRoots, profileB) === 0);

// Unreadable headers are never copied, and this profile's own copy is never rewritten.
const brokenA = path.join(profileA, 'AI', '2026-12-13T09-00-00-000Z_broken.jsonl');
fs.writeFileSync(brokenA, 'not a transcript\n');
const before = fs.readFileSync(oneB);
ch.pullWorkspaceTranscripts(dirName, storeRoots, profileB);
check('a file with an unreadable header is not copied', !fs.existsSync(path.join(profileB, 'AI', path.basename(brokenA))));
check('a complete copy here is not rewritten', fs.readFileSync(oneB).equals(before));

// Nothing to pull from when there is no sessions folder to write into.
check('no target folder means nothing pulled', ch.pullWorkspaceTranscripts(dirName, storeRoots, '') === 0);

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
check(
  'picking a folder also pulls the chats of its old-style sessions folder',
  /ipcMain\.handle\('fs:pickFolder'[\s\S]*?pullWorkspaceChats\(res\.filePaths\[0\]\)/.test(mainSrc),
);
const listStart = mainSrc.indexOf('async function listSessions(cwd) {');
const listBody = listStart < 0 ? '' : mainSrc.slice(listStart, mainSrc.indexOf('\n}\n', listStart));
check(
  'the workspace pull runs only on an explicit pick, not on every sidebar listing',
  listStart > 0 && listBody.length > 0 && !listBody.includes('pullWorkspaceChats('),
);

fs.rmSync(root, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;
