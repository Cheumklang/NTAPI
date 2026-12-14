'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChatGuard } = require('../src/chat-guard');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ntapi-guard-')));
const make = (...p) => {
  const dir = path.join(home, ...p);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const base = make('work');
const cwd = make('work', 'chat-a');
const other = make('work', 'chat-b');
const videos = make('work', 'my videos');
const skill = make('work', 'skills');
const sessions = make('.data', 'sessions');
const hidden = make('.npm');
fs.symlinkSync(other, path.join(cwd, 'link'), 'junction');
const guard = createChatGuard({ cwd, base, sessionsRoot: sessions, skillDirs: () => [skill], home });
const run = (toolName, input, said = []) => guard({ toolName, input }, said);
const file = (tool, p, said) => run(tool, { path: p }, said);
const sh = (command, said) => run('bash', { command }, said);

check('its own folder is free', !file('write', 'a.txt') && !file('ls', undefined) && !file('read', cwd));
check('another chat folder is refused', Boolean(file('read', path.join(other, 'x'))) && Boolean(file('ls', '..')));
check('the home folder is refused', Boolean(file('find', home)) && Boolean(file('grep', '~')));
check('a link does not lead out', Boolean(file('read', 'link/x')));
check('saved chats are refused', Boolean(file('read', path.join(sessions, 'a.jsonl'))));
check('system and hidden tool folders are free', !file('read', '/usr/bin/env') && !file('ls', hidden));
check('a skill folder can be read', !file('read', path.join(skill, 'SKILL.md')) && !sh(`node ${skill}/run.js`));
check('a skill folder cannot be edited', Boolean(file('write', path.join(skill, 'SKILL.md'))));
check('a named folder opens, spaces and all', !file('read', path.join(videos, 'x'), [`ดูคลิปใน ${videos} หน่อย`]));
check('naming one folder opens only that one', Boolean(file('read', other, [`ดู ${videos}`])));
check('a bare slash opens nothing', Boolean(file('read', other, ['a / b', '/clear', '/'])));
check('bash climbing out is refused', Boolean(sh('ls ..')) && Boolean(sh('cd ../chat-b && cat x')));
check('bash absolute and ~ paths are refused', Boolean(sh(`cat "${videos}/x"`)) && Boolean(sh('ls ~')) && Boolean(sh('ls $HOME/work')));
check('ordinary commands run', !sh('npm test && git diff HEAD..main') && !sh('python3 make.py --out=./out.mp4') && !sh('ls /usr/share'));
check('the refusal names where it was going', sh('ls ..').target === base);
check('other tools are not judged', !run('web_search', { query: '..' }));
fs.rmSync(home, { recursive: true, force: true });

if (failed) process.exit(1);
console.log('\nAll chat guard checks passed');
