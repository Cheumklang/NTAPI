'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cf = require('../src/chat-folder');
const { sessionDirName } = require('../src/session-paths');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-chat-'));
const dir = cf.ensureChatFolder(base);
check('a new chat gets its own marked folder', path.dirname(dir) === base && cf.isManagedChatFolder(dir));
check('the picked folder is found from it', cf.chatBaseOf(dir) === base);
check('its history is filed with the picked folder', sessionDirName(dir) === sessionDirName(base));
check('an empty chat folder counts no files', cf.countChatFiles(dir) === 0);
fs.mkdirSync(path.join(dir, 'images'));
fs.writeFileSync(path.join(dir, 'images', 'a.png'), 'x');
fs.writeFileSync(path.join(base, 'keep.txt'), 'mine');
fs.symlinkSync(base, path.join(dir, 'link'), 'junction');
check('files are counted, links not followed', cf.countChatFiles(dir) === 2);
check('removing deletes the chat folder', cf.removeChatFolder(dir) && !fs.existsSync(dir));
check('what a link pointed at survives', fs.readFileSync(path.join(base, 'keep.txt'), 'utf8') === 'mine');

const own = path.join(base, 'chat-2026-01-01-0000-abcdef');
fs.mkdirSync(own);
check('a look-alike without the marker is never removed', !cf.removeChatFolder(own) && fs.existsSync(own));
check('an existing folder is not claimed', cf.ensureChatFolder(base, path.basename(own)) === own && !cf.isManagedChatFolder(own));
check('the picked folder is never removed', !cf.removeChatFolder(base) && fs.existsSync(base));

const empty = cf.ensureChatFolder(base);
const used = cf.ensureChatFolder(base);
const full = cf.ensureChatFolder(base);
fs.writeFileSync(path.join(full, 'work.txt'), 'x');
check('a folder just made is spared', cf.sweepEmptyChatFolders(base).length === 0);
const swept = cf.sweepEmptyChatFolders(base, new Set([path.basename(used)]), 0);
check('only the empty, unused folder is swept', swept.length === 1 && !fs.existsSync(empty));
check('one with a saved chat or files stays', fs.existsSync(used) && fs.existsSync(full) && fs.existsSync(own));
check('on for an ordinary folder', cf.chatFoldersOn(base));
fs.writeFileSync(path.join(base, 'package.json'), '{}');
check('off for a code project', !cf.chatFoldersOn(base));
check('the person can override either way', cf.chatFoldersOn(base, { [base]: true }));
fs.rmSync(base, { recursive: true, force: true });

const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
check('deleting a never-saved chat removes its folder', /closed\.forEach\(discardUnusedChatFolder\)/.test(main));

if (failed) process.exit(1);
console.log('\nAll chat folder checks passed');
