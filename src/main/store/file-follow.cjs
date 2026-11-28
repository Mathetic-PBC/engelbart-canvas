'use strict';
// A file of the person's own, moved or deleted (2026-11-22, Hudson: "sometimes I'll try to open a file and it'll be like,
// oh, that file's not there ... if I've moved a file, Engelbart needs to keep track of all file movements and then change
// its path in the library to the updated file, or just delete it from the library if I've actually deleted that file").
//
// The library holds such a file by its path (a row's `path`, or `folder_path` for a folder), and a path says nothing once
// the file is renamed or moved. A file also has an identity that stays with it wherever it goes on its volume: the
// volume's number and the file's own (stat's `dev` and `ino`). macOS reaches a file by them at `/.vol/<dev>/<ino>`, and
// Foundation says where that file is now (asked through osascript: Node cannot resolve it itself; measured 2026-11-22,
// 32 ms a file). So:
//   - while a row's file is where the row says, its identity is written down (<data root>/.file-ids.json);
//   - when it is not there, the identity is asked for. Still on the disk somewhere else: the row takes the new path
//     (and every row under a folder that moved goes with it). In a Trash: the person deleted it. No longer on a volume
//     that is mounted: deleted for good.
//   - a deleted file's row is taken out of the library, and what the row was is written to
//     <data root>/.migrations/file-follow.json, so it can be put back by hand. A row with ink of the person's on it (a
//     highlight, a note) is never taken out: the ink is theirs and cannot be made again; it stays, as a row whose file
//     is missing.
// What cannot be told is left as it is: a file that was missing before its identity was ever written down, a file on a
// volume that is not mounted now (an external disk, a network share), a copy the library keeps itself (under the data
// root: those do not move). A file moved to another volume is a copy there and a deletion here: its identity ends, and
// it is read as deleted.
//
// When: at launch, every FOLLOW_EVERY_MS after, and soon after the library changes (a row just added is written down
// before it can be moved). Only on macOS; elsewhere nothing is done.

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const FOLLOW_EVERY_MS = 2 * 60 * 1000;
const RESOLVE_TIMEOUT_MS = 6000;
const IDS_FILE = '.file-ids.json';
const RECORD_FILE = path.join('.migrations', 'file-follow.json');
const MAX_RECORDED = 2000;

const readJson = (file, fallback) => { try { const value = JSON.parse(fs.readFileSync(file, 'utf8')); return value && typeof value === 'object' ? value : fallback; } catch { return fallback; } };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** A file's identity, { dev, ino }, or null when nothing is at `file`. */
function idOf(file, stat = fs.statSync) {
  try { const st = stat(file); return Number.isFinite(st.dev) && Number.isFinite(st.ino) && st.ino > 0 ? { dev: st.dev, ino: st.ino } : null; } catch { return null; }
}
const volPath = (id) => `/.vol/${id.dev}/${id.ino}`;
/** Whether `where` is in a Trash (the person's, or a volume's). */
const inTrash = (where) => /\/\.Trash(es)?(\/|$)/.test(String(where || ''));
const under = (dir, file) => { const rel = path.relative(dir, file); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

/** Where the file with identity `id` is now, as Foundation says ('' when it cannot say). macOS only. */
function resolveNow(id, { run = execFile } = {}) {
  return new Promise((resolve) => {
    const script = `ObjC.import('Foundation'); ObjC.unwrap($.NSURL.fileURLWithPath(${JSON.stringify(volPath(id))}).URLByResolvingSymlinksInPath.path)`;
    run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8', timeout: RESOLVE_TIMEOUT_MS }, (error, stdout) => {
      const said = error ? '' : String(stdout || '').trim();
      if (!said || said.startsWith('/.vol/')) { resolve(''); return; }
      let real = said;
      try { real = fs.realpathSync(said); } catch { real = said; }
      resolve(real);
    });
  });
}

/**
 * What became of a file that is not where its row says: `had` its identity as written down ({ dev, ino }, or none).
 * → { state: 'unknown' } (no identity, or its volume is not mounted), { state: 'moved', path }, { state: 'trashed', path }
 * or { state: 'gone' }. `exists` and `resolve` are given for tests.
 */
async function fateOf(had, { exists = fs.existsSync, resolve = resolveNow } = {}) {
  if (!had || !Number.isFinite(had.dev) || !Number.isFinite(had.ino)) return { state: 'unknown' };
  if (!exists(`/.vol/${had.dev}/2`) && !exists(`/.vol/${had.dev}`)) return { state: 'unknown' }; // its volume is not here now
  if (!exists(volPath(had))) return { state: 'gone' };
  const now = await resolve(had);
  if (!now) return { state: 'unknown' };
  return inTrash(now) ? { state: 'trashed', path: now } : { state: 'moved', path: now };
}

/**
 * One pass over the library (see the head of this file). `ctx`: { dataRoot, libraryDb }. `hasInk(row)` → whether the
 * person has written on it. → { known, moved, removed, kept, unknown }: identities written down, rows given a new path,
 * rows taken out, rows left because they carry ink, rows nothing could be told about.
 */
async function followFiles(ctx, { platform = process.platform, exists = fs.existsSync, stat = fs.statSync, resolve = resolveNow, hasInk = () => false, onChange = () => {}, log = () => {}, now = () => new Date().toISOString() } = {}) {
  const counts = { known: 0, moved: 0, removed: 0, kept: 0, unknown: 0 };
  if (platform !== 'darwin') return counts;
  const idsFile = path.join(ctx.dataRoot, IDS_FILE);
  const ids = readJson(idsFile, {});
  const before = JSON.stringify(ids);
  const rows = await ctx.libraryDb.list();
  const live = new Set(rows.map((row) => row.id));
  for (const id of Object.keys(ids)) if (!live.has(id)) delete ids[id];
  const removed = [];
  let changed = false;
  for (const row of rows) {
    const where = row.path || row.folder_path;
    if (!where || !path.isAbsolute(where) || under(ctx.dataRoot, where)) continue; // the library's own copies do not move
    const here = idOf(where, stat);
    if (here) { ids[row.id] = { ...here, path: where }; counts.known += 1; continue; }
    const fate = await fateOf(ids[row.id], { exists, resolve });
    if (fate.state === 'unknown') { counts.unknown += 1; continue; }
    if (fate.state === 'moved') {
      // a folder that moved takes every row under it along; a file takes its own row
      // (2026-11-28) and the folder's own row too: rewritePathPrefix moves only the `path`s under it, so a folder left at
      // its old folder_path was found moved again every pass, each announcing a library change that asked for the next.
      if (row.folder_path && !row.path) {
        await ctx.libraryDb.rewritePathPrefix(where, fate.path);
        await ctx.libraryDb.updateFolderPath(row.id, fate.path);
      } else await ctx.libraryDb.updatePath(row.id, fate.path);
      ids[row.id] = { ...ids[row.id], path: fate.path };
      counts.moved += 1; changed = true;
      continue;
    }
    // deleted (in a Trash, or no longer on its volume)
    let inked = false;
    try { inked = !!(await hasInk(row)); } catch { inked = true; } // cannot tell: kept
    if (inked) { counts.kept += 1; continue; }
    await ctx.libraryDb.remove(row.id);
    removed.push({ id: row.id, name: row.name, type: row.type, tags: row.tags, path: row.path || null, folder_path: row.folder_path || null, url: row.url || null, project_id: row.project_id || null, was: fate.state, at: now() });
    delete ids[row.id];
    counts.removed += 1; changed = true;
  }
  if (JSON.stringify(ids) !== before) writeJson(idsFile, ids);
  if (removed.length) {
    const file = path.join(ctx.dataRoot, RECORD_FILE), held = readJson(file, {});
    const list = Array.isArray(held.removed) ? held.removed : [];
    writeJson(file, { ...held, removed: [...list, ...removed].slice(-MAX_RECORDED) });
  }
  if (changed) { try { onChange(); } catch { /* a window gone */ } }
  if (process.env.ENGELBART_FILE_FOLLOW_LOG === '1') log(`files pass: ${JSON.stringify(counts)}`); // every pass said, to see what it found
  if (counts.moved || counts.removed || counts.kept) log(`files followed: ${counts.moved} moved, ${counts.removed} removed (their files were deleted), ${counts.kept} kept for their ink, ${counts.unknown} not known`);
  return counts;
}

/**
 * The passes, in turn (never two at once): `start()` runs one now and one every FOLLOW_EVERY_MS; `soon()` one in a
 * moment (the library changed); `stop()`. `context()` → the library's ctx as it is now.
 */
function createFileFollower({ context, options = {}, every = FOLLOW_EVERY_MS }) {
  let turn = Promise.resolve(), timer = null, soonTimer = null, stopped = false;
  const pass = () => {
    turn = turn.then(async () => {
      if (stopped) return null;
      try { return await followFiles(await context(), options); } catch (error) { if (options.log) options.log(`files not followed: ${error && error.message ? error.message : error}`); return null; }
    });
    return turn;
  };
  return {
    pass,
    start() { stopped = false; void pass(); if (!timer) { timer = setInterval(() => { void pass(); }, every); if (timer.unref) timer.unref(); } },
    soon(ms = 3000) { if (stopped || soonTimer) return; soonTimer = setTimeout(() => { soonTimer = null; void pass(); }, ms); if (soonTimer.unref) soonTimer.unref(); },
    stop() { stopped = true; clearInterval(timer); timer = null; clearTimeout(soonTimer); soonTimer = null; return turn; },
  };
}

module.exports = { followFiles, createFileFollower, fateOf, idOf, inTrash, resolveNow, IDS_FILE, RECORD_FILE, FOLLOW_EVERY_MS };
