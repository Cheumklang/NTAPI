'use strict';

/**
 * A chat's transcript travels with its own folder.
 *
 * Transcripts were written only to the data folder of the person who had the
 * chat open. A chat sitting in `D:\AI\chat-…` vanished from the sidebar as soon
 * as the app opened under another profile, although its folder was still
 * there. Every chat folder now keeps a copy of its transcript in
 * `chat-…/.ntapi-history/`. Picking a folder searches everything under it for
 * those copies and writes back whatever the person's data folder is missing.
 */

const fs = require('node:fs');
const path = require('node:path');
const chatFolder = require('./chat-folder');
const { sessionDirName } = require('./session-paths');

const HISTORY_DIR = '.ntapi-history';
const HEADER_START = '{"type":"session"';
const LINE_FEED = 0x0a;
/** One pick searches this deep and this many folders at most, so a whole drive stays quick. */
const MAX_DEPTH = 6;
const MAX_DIRS = 2000;
const SKIP_DIRS = new Set(['node_modules', 'AppData', '$RECYCLE.BIN']);

function sizeOf(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st.size : -1;
  } catch {
    return -1;
  }
}

/** The first `length` bytes of a file (fewer if it is shorter), or null. */
function readHead(file, length) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(length);
    return buf.subarray(0, fs.readSync(fd, buf, 0, length, 0));
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** The byte at `pos`, or -1 when it cannot be read. */
function byteAt(file, pos) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(1);
    return fs.readSync(fd, buf, 0, 1, pos) === 1 ? buf[0] : -1;
  } catch {
    return -1;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Replace a file in one step, so a crash never leaves half of a transcript. */
function writeWhole(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}

/**
 * Copy what is new in a live transcript into its chat folder. Transcripts only
 * grow, so a call reads just the new bytes. Whole lines only: the SDK may still
 * be writing the last one.
 */
function mirrorTranscript(chatDir, sessionFile) {
  if (!sessionFile || !chatFolder.isManagedChatFolder(chatDir)) return false;
  const size = sizeOf(sessionFile);
  if (size < 0) return false;
  const dst = path.join(chatDir, HISTORY_DIR, path.basename(sessionFile));
  let have = sizeOf(dst);
  if (have > 0) {
    // Not the start of this transcript any more (rewritten): start over.
    const probe = Math.min(have, size, 512);
    const a = readHead(sessionFile, probe);
    const b = readHead(dst, probe);
    if (!a || !b || !a.equals(b)) have = 0;
  }
  // The copy in the folder is longer than this transcript: keep the longer one.
  if (have > size) return false;
  if (have < 0) have = 0;
  // A copy cut mid-line means a crash interrupted the last copy: start over.
  if (have > 0 && byteAt(dst, have - 1) !== LINE_FEED) have = 0;
  if (have === size) return true;

  const fd = fs.openSync(sessionFile, 'r');
  try {
    const chunk = Buffer.alloc(size - have);
    let got = 0;
    while (got < chunk.length) {
      const n = fs.readSync(fd, chunk, got, chunk.length - got, have + got);
      if (n <= 0) break;
      got += n;
    }
    const end = chunk.subarray(0, got).lastIndexOf(LINE_FEED) + 1;
    if (end === 0) return false;
    if (have > 0) fs.appendFileSync(dst, chunk.subarray(0, end));
    else writeWhole(dst, chunk.subarray(0, end));
    return true;
  } finally {
    fs.closeSync(fd);
  }
}

/** Chat folders under `base` that the app made (name and marker both right). */
function findChatFolders(base, { maxDepth = MAX_DEPTH, maxDirs = MAX_DIRS } = {}) {
  const root = path.resolve(base);
  const found = [];
  if (chatFolder.isManagedChatFolder(root)) found.push(root);
  let visited = 0;
  const walk = (dir, depth) => {
    if (visited >= maxDirs) return;
    visited += 1;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (chatFolder.isChatName(entry.name)) {
        // A chat's own folder holds its work files; those are not searched.
        if (chatFolder.isManagedChatFolder(full)) found.push(full);
        continue;
      }
      if (depth < maxDepth) walk(full, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

/**
 * Write one transcript copy to the sessions folder unless the person already has
 * it. A shorter copy of the same transcript, cut at a line, gets the lines it is
 * missing. Anything else that differs is left alone.
 */
function restoreTranscript(src, dst) {
  const size = sizeOf(src);
  if (size <= 0) return false;
  const head = readHead(src, HEADER_START.length);
  if (!head || head.toString('utf8') !== HEADER_START) return false;
  const full = fs.readFileSync(src);
  const body = full.subarray(0, full.lastIndexOf(LINE_FEED) + 1);
  if (!body.length) return false;
  const have = sizeOf(dst);
  if (have >= body.length) return false;
  if (have <= 0) {
    writeWhole(dst, body);
    return true;
  }
  const old = fs.readFileSync(dst);
  if (old[old.length - 1] !== LINE_FEED || !body.subarray(0, old.length).equals(old)) return false;
  fs.appendFileSync(dst, body.subarray(old.length));
  return true;
}

/**
 * Put back every transcript kept in a chat folder under `base` that the person's
 * sessions folder does not have. Safe on every pick: a copy already there is
 * left alone.
 *
 * Returns how many chat folders were found and which transcript files were written.
 */
function restoreChatHistories(base, { sessionsRoot } = {}) {
  const restored = [];
  if (!base || !sessionsRoot) return { chats: 0, restored };
  const chats = findChatFolders(base);
  for (const chatDir of chats) {
    const histDir = path.join(chatDir, HISTORY_DIR);
    let names = [];
    try {
      names = fs.readdirSync(histDir).filter((name) => name.endsWith('.jsonl'));
    } catch {
      continue;
    }
    const target = path.join(sessionsRoot, sessionDirName(chatDir));
    for (const name of names) {
      try {
        if (restoreTranscript(path.join(histDir, name), path.join(target, name))) restored.push(name);
      } catch (err) {
        console.error('[chat-history]', name, err.message);
      }
    }
  }
  return { chats: chats.length, restored };
}

/** The folder name a transcript recorded as its workspace, or '' if it is not one. */
function recordedFolderName(file) {
  const head = readHead(file, 4096);
  const end = head ? head.indexOf(LINE_FEED) : -1;
  if (end < 0) return '';
  try {
    const meta = JSON.parse(head.subarray(0, end).toString('utf8'));
    if (meta?.type !== 'session' || typeof meta.cwd !== 'string') return '';
    return meta.cwd.split(/[\\/]+/).filter(Boolean).pop() || '';
  } catch {
    return '';
  }
}

/** Full paths of the subfolders of `dir`; none if it cannot be read. */
function subfolders(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/** Full paths of the transcripts (*.jsonl) directly inside `dir`. */
function transcriptsIn(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Pull chats from other profiles on this machine. `storeRoots` are session
 * folders (`<profile>/sessions`). A transcript is taken only when the chat folder
 * it was written in has the same name as a chat folder under `base`. It goes into
 * that chat folder's history, where restoreChatHistories then picks it up.
 *
 * Returns how many transcripts were copied or extended.
 */
function importTranscriptsFrom(base, storeRoots = []) {
  const chats = new Map(findChatFolders(base).map((dir) => [path.basename(dir), dir]));
  if (!chats.size) return 0;
  let imported = 0;
  for (const root of storeRoots) {
    for (const workspace of subfolders(root)) {
      for (const file of transcriptsIn(workspace)) {
        const chatDir = chats.get(recordedFolderName(file));
        if (!chatDir) continue;
        try {
          if (restoreTranscript(file, path.join(chatDir, HISTORY_DIR, path.basename(file)))) imported += 1;
        } catch (err) {
          console.error('[chat-history]', path.basename(file), err.message);
        }
      }
    }
  }
  return imported;
}

/**
 * Chats of a plain folder picked by hand (not a chat folder). Those chats were
 * written under the sessions folder named after the workspace, once per profile
 * that opened it. Copy into this profile's sessions folder the ones it does not
 * have yet, with the same rules as a restore; a copy already there is left alone.
 *
 * `dirName` is the workspace's sessions folder name; `storeRoots` are the session
 * folders of every profile. Returns how many transcripts were copied or extended.
 */
function pullWorkspaceTranscripts(dirName, storeRoots = [], sessionsRoot) {
  if (!dirName || !sessionsRoot) return 0;
  const target = path.join(sessionsRoot, dirName);
  let imported = 0;
  for (const root of storeRoots) {
    const source = path.join(root, dirName);
    if (path.resolve(source) === path.resolve(target)) continue;
    for (const file of transcriptsIn(source)) {
      try {
        if (restoreTranscript(file, path.join(target, path.basename(file)))) imported += 1;
      } catch (err) {
        console.error('[chat-history]', path.basename(file), err.message);
      }
    }
  }
  return imported;
}

/**
 * Drop this chat's copy from its folder. Deleting a chat must take the copy too:
 * the next start writes any copy the data folder lacks back into the sidebar.
 */
function forgetTranscript(chatDir, sessionFile) {
  if (!chatDir || !sessionFile || !chatFolder.isManagedChatFolder(chatDir)) return false;
  const dir = path.join(chatDir, HISTORY_DIR);
  let removed = false;
  try {
    fs.unlinkSync(path.join(dir, path.basename(sessionFile)));
    removed = true;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {}
  return removed;
}

module.exports = {
  HISTORY_DIR,
  mirrorTranscript,
  forgetTranscript,
  findChatFolders,
  restoreChatHistories,
  importTranscriptsFrom,
  pullWorkspaceTranscripts,
};
