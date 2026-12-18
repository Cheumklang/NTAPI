'use strict';

// The sidebar lists the chats of the folder picked now. A chat open in another
// folder, or saved in another folder, is not listed until that folder is picked.

const fs = require('node:fs');
const path = require('node:path');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const start = appSrc.indexOf('function sameWorkspaceFolder(a, b) {');
const end = start < 0 ? -1 : appSrc.indexOf('\n}\n', start) + 3;
const sameWorkspaceFolder = start < 0 ? () => false : new Function(`${appSrc.slice(start, end)}\nreturn sameWorkspaceFolder;`)();

check('the folder comparison is in the sidebar code', start > 0);
check('a folder is the same as itself', sameWorkspaceFolder('D:\\AI', 'D:\\AI'));
check('a trailing separator does not make a different folder', sameWorkspaceFolder('/home/x/NTAPI/', '/home/x/NTAPI'));
check('a chat folder belongs to the folder it sits in', sameWorkspaceFolder('D:\\AI\\chat-2026-12-18-1903-429907', 'D:\\AI'));
check('another folder is not the same', !sameWorkspaceFolder('D:\\NTAPI', 'D:\\AI'));
check('a folder whose name only starts the same is not the same', !sameWorkspaceFolder('D:\\AI2', 'D:\\AI'));
check('a folder named like a chat but not a chat folder is not the same', !sameWorkspaceFolder('D:\\AI\\chat-old', 'D:\\AI'));
check('a missing folder matches nothing', !sameWorkspaceFolder('', 'D:\\AI') && !sameWorkspaceFolder(undefined, undefined));

const renderStart = appSrc.indexOf('async function renderSessionsNow(cwd) {');
const renderBody = renderStart < 0 ? '' : appSrc.slice(renderStart, appSrc.indexOf('\n/* ------------------------- search saved chats', renderStart));
check('open tabs from another folder are left out of this list', /if \(!sameWorkspaceFolder\(v\.cwd, cwd\)\) continue;/.test(renderBody));
check('the sidebar asks for this folder only', /api\.listSessions\(cwd\)/.test(renderBody) && !/listOther/.test(renderBody));

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
check('the main process no longer lists chats of other folders', !/listOtherSessions|session:listOther/.test(mainSrc));

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;
