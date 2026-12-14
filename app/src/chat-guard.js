'use strict';

/**
 * Keeps a chat that has its own folder from reading other people's work.
 *
 * Guarded: the person's home (its hidden folders aside — that is where tools and
 * skills live), the picked folder, and the saved chats of this app. Inside
 * those, a chat may touch its own folder, read skill folders, and use whatever
 * the person named in a message. System folders and temp are not guarded.
 *
 * `bash` is checked by the paths written in the command. That stops an ordinary
 * `ls ..` or `cat /home/.../videos/x`, not a command built to get around it.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FILE_TOOLS = new Set(['read', 'read_pdf', 'grep', 'find', 'ls', 'edit', 'write']);
const WRITE_TOOLS = new Set(['edit', 'write']);

/** Is `target` the folder itself or something under it? */
function within(target, dir) {
  const rel = path.relative(dir, target);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

/** Follow links as far as the path exists, so a link cannot lead outside. */
function real(target) {
  const tail = [];
  let head = path.resolve(target);
  for (;;) {
    try {
      return path.join(fs.realpathSync(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return path.resolve(target);
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}

function expandHome(text, home) {
  return String(text).replace(/^(~|\$HOME|\$\{HOME\})(?=$|[/\\])/, home);
}

/** Paths a command spells out: absolute, `~`, `$HOME`, or climbing with `..`. */
function pathsInCommand(command, home) {
  const text = String(command || '');
  const words = [];
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'/g)) words.push(m[1] ?? m[2]);
  words.push(...text.replace(/"[^"]*"|'[^']*'/g, ' ').split(/[\s;|&<>()`]+/));
  return words
    .map((w) => expandHome(w.replace(/^[\w-]*=/, ''), home))
    .filter((w) => path.isAbsolute(w) || /(^|[/\\])\.\.($|[/\\])/.test(w));
}

/** Existing paths the person wrote in their messages (spaces allowed). */
function namedPaths(messages, home) {
  const found = new Set();
  for (const text of messages) {
    for (const line of String(text || '').split('\n')) {
      for (const m of line.matchAll(/(?:~|[A-Za-z]:)?[/\\]/g)) {
        if (m.index > 0 && !/[\s"'`(:=]/.test(line[m.index - 1])) continue;
        const words = line.slice(m.index).split(' ');
        for (let n = words.length; n > 0; n -= 1) {
          const candidate = expandHome(words.slice(0, n).join(' ').replace(/["'`),.:;]+$/, ''), home);
          // A drive or filesystem root would open everything: not a folder "named".
          if (!path.isAbsolute(candidate) || path.resolve(candidate) === path.parse(candidate).root) continue;
          if (fs.existsSync(candidate)) {
            found.add(real(candidate));
            break;
          }
        }
      }
    }
  }
  return [...found];
}

/**
 * @returns {(call, userTexts) => {target, reason}|null} set when the call leaves the chat.
 */
function createChatGuard({ cwd, base, sessionsRoot, skillDirs = () => [], home = os.homedir() }) {
  const own = real(cwd);
  const homeDir = real(home);
  const pickedDir = real(base);
  const chats = real(sessionsRoot);

  const guarded = (target) =>
    within(target, chats) ||
    within(target, pickedDir) ||
    (within(target, homeDir) && !path.relative(homeDir, target).startsWith('.'));

  return function check({ toolName, input } = {}, userTexts = []) {
    let targets = [];
    if (FILE_TOOLS.has(toolName)) targets = [input?.path || input?.file_path || '.'];
    else if (toolName === 'bash') targets = pathsInCommand(input?.command, home);
    let allowed = null;
    let skills = null;
    for (const raw of targets) {
      const target = real(path.resolve(cwd, expandHome(raw, home)));
      if (within(target, own) || !guarded(target)) continue;
      allowed ||= namedPaths(userTexts, home);
      if (allowed.some((dir) => within(target, dir))) continue;
      if (!WRITE_TOOLS.has(toolName)) {
        skills ||= skillDirs().map(real);
        if (skills.some((dir) => within(target, dir))) continue;
      }
      return {
        target,
        reason: `This chat works only in its own folder (${cwd}). "${raw}" is outside it and the person did not allow it. Do the work from scratch here, and do not try another way in.`,
      };
    }
    return null;
  };
}

module.exports = { createChatGuard, pathsInCommand, namedPaths, within };
