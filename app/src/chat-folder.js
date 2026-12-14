'use strict';

/**
 * One working folder per chat, inside the folder the person picked.
 *
 * Chats that share a folder read and edit each other's work. A new chat gets
 * `<picked folder>/chat-YYYY-MM-DD-HHmm-xxxxxx/`, and `/clear` removes it for
 * good. Only folders carrying our marker file are ever removed, so nothing the
 * person made themselves can be deleted by this.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const NAME_RE = /^chat-\d{4}-\d{2}-\d{2}-\d{4}-[0-9a-f]{6}$/;
const MARKER = '.ntapi-chat-folder';
/** Top-level files that say "this is a code project, work in it directly". */
const PROJECT_FILES = ['AGENTS.md', 'CLAUDE.md', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod'];

const isChatName = (name) => NAME_RE.test(String(name || ''));

/** The picked folder behind a chat's folder; any other path is returned as is. */
function chatBaseOf(cwd) {
  const resolved = path.resolve(cwd);
  return isChatName(path.basename(resolved)) ? path.dirname(resolved) : resolved;
}

const looksLikeProject = (dir) => PROJECT_FILES.some((f) => fs.existsSync(path.join(dir, f)));

/** The person's choice for this folder; without one, on unless it is a project. */
function chatFoldersOn(base, choices = {}) {
  const chosen = choices?.[base];
  return typeof chosen === 'boolean' ? chosen : !looksLikeProject(base);
}

/** Create a chat folder (or re-create a named one that is gone) and mark it. */
function ensureChatFolder(base, name) {
  let folder = name;
  if (!folder) {
    const d = new Date();
    const two = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
    folder = `chat-${stamp}-${crypto.randomBytes(3).toString('hex')}`;
  }
  const dir = path.join(base, folder);
  // A folder that already exists without the marker is not ours to claim.
  if (fs.existsSync(dir)) return dir;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), 'Made by NTAPI for one chat. /clear deletes this folder.\n');
  return dir;
}

/** True only for a real directory, named like ours, that holds our marker. */
function isManagedChatFolder(dir) {
  try {
    return isChatName(path.basename(dir)) && fs.lstatSync(dir).isDirectory() && fs.statSync(path.join(dir, MARKER)).isFile();
  } catch {
    return false;
  }
}

/** Files (not folders) inside, without our marker. Links count, never followed. */
function countChatFiles(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countChatFiles(path.join(dir, entry.name));
    else if (entry.name !== MARKER) n += 1;
  }
  return n;
}

/** Permanently delete a chat folder. Anything that is not ours is left alone. */
function removeChatFolder(dir) {
  if (!isManagedChatFolder(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

/**
 * Remove our folders that hold nothing and belong to no saved chat: the leftovers
 * of a chat that was opened and never used. `minAgeMs` spares one that another
 * machine sharing this folder has only just made.
 */
function sweepEmptyChatFolders(base, usedNames = new Set(), minAgeMs = 10 * 60 * 1000) {
  const removed = [];
  let names = [];
  try {
    names = fs.readdirSync(base).filter(isChatName);
  } catch {
    return removed;
  }
  for (const name of names) {
    const dir = path.join(base, name);
    try {
      if (usedNames.has(name) || !isManagedChatFolder(dir) || countChatFiles(dir) > 0) continue;
      if (Date.now() - fs.statSync(path.join(dir, MARKER)).mtimeMs < minAgeMs) continue;
      if (removeChatFolder(dir)) removed.push(name);
    } catch {}
  }
  return removed;
}

module.exports = {
  sweepEmptyChatFolders,
  MARKER,
  isChatName,
  chatBaseOf,
  chatFoldersOn,
  ensureChatFolder,
  isManagedChatFolder,
  countChatFiles,
  removeChatFolder,
};
