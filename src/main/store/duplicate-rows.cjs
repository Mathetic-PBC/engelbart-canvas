'use strict';

// Rows the library holds twice (2026-11-22, Hudson: "fix these duplicates", with a list reading "Linear tasks" a dozen
// times and "08-21-2026" twice). Each time a library opens (main/index.cjs afterOpen) two things are put right:
//
//   - a row the table holds twice. His "Linear tasks" was one row, one file and one note, but library.pglite's table held
//     two live tuples of its id (the key's index finds one of them; how the second came to be is not known: a page written
//     twice by two processes on one database, or lost in a crash, leaves a table so), and `select * from library` sent it
//     twice; a list keyed by id then drew one copy more at each render. The spare tuple is taken out, the one the key finds
//     kept (db.cjs dropDuplicateTuples), and what it held is written to <data root>/.backups/duplicate-rows/tuples/.
//   - rows that are the same thing twice: an import run again brought the same note in again ("08-21-2026", an Obsidian
//     note imported on 10-17 and on 10-23; connect/notes.cjs now finds the first). Among rows of one name, type and project
//     (`project_id`, null for the library's own copies) whose files hold the same bytes, one is kept and the others are
//     taken out: their folders moved to <data root>/.backups/duplicate-rows/<id>/ (with the row as it was, row.json), their
//     rows deleted, and every place that names them in project.json, a workspace's meta.json or state.json (a project's
//     list, a context, a Stage tab, a star, a folder) names the kept row instead. Only files of the library's own
//     (<data root>/assets/<kind>/<id>/) are moved, never a file of the person's; two rows of one file lose a row only.
//     Left as they are, and counted: notes (each is also a row of its project's notes.pglite and a file named for it),
//     rows whose files differ or are missing, a row named anywhere else (a document's @mention or picture, a Build's
//     context, ink, another record: nothing is rewritten in a document, so such a row stays, and is the one kept when
//     its copies go), and a group that a project or workspace has on `removed`.
//
// The record, <data root>/.migrations/duplicate-rows.json, holds what was done, by id, never a name, and per group of
// same-named rows what its files were when last looked at, so a settled library is one read of the rows and a stat of
// their files. The log says counts only.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const projects = require('./projects.cjs');

const RECORD_VERSION = 1;
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TEXT_FILES = new Set(['.md', '.markdown', '.txt', '.json', '.jsonl', '.html', '.htm', '.csv', '.tsv', '.yaml', '.yml', '.xml', '.log']);
const MAX_SCANNED = 16 * 1024 * 1024;
const SKIPPED_DIRS = new Set(['node_modules', '.git']);
const SKIPPED_TOP = new Set(['test', 'worktrees', '.backups']); // test data roots and Builds' checkouts are not his library's
const recordFile = (ctx) => path.join(ctx.dataRoot, '.migrations', 'duplicate-rows.json');
const backupsOf = (ctx) => path.join(ctx.dataRoot, '.backups', 'duplicate-rows');

function readRecord(ctx) {
  try {
    const value = JSON.parse(fs.readFileSync(recordFile(ctx), 'utf8'));
    if (value && value.version === RECORD_VERSION && value.groups && typeof value.groups === 'object') return { tuples: [], merged: [], pending: null, ...value };
  } catch { /* none yet, or unreadable: start over */ }
  return { version: RECORD_VERSION, tuples: [], merged: [], groups: {}, pending: null };
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, text, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

const writeRecord = (ctx, record) => writeAtomic(recordFile(ctx), JSON.stringify(record, null, 1));

const realOr = (file) => { try { return fs.realpathSync(file); } catch { return path.resolve(file); } };

/** The folder of a row's file when it is the library's own (<data root>/assets/<kind>/<id>/<file>), else null. */
function ownDir(ctx, row) {
  if (!row.path) return null;
  const dir = path.dirname(row.path);
  if (path.basename(dir) !== row.id) return null;
  const assets = [path.join(ctx.dataRoot, 'assets'), realOr(path.join(ctx.dataRoot, 'assets'))];
  return assets.includes(path.dirname(path.dirname(dir))) ? dir : null;
}

/** Rows that may be the same thing twice: a file, not a note, a folder, an address or a repository. */
const mergeable = (row) => !!row.path && !(row.tags || []).includes('note') && !['folder', 'website'].includes(row.type) && !row.github_id;
// a group's key as the record keeps it: a digest of name, type and project, so the record names nothing
const keyOf = (row) => createHash('sha256').update(JSON.stringify([row.name, row.type, row.project_id || null])).digest('hex').slice(0, 32);
const oldestFirst = (a, b) => String(a.created).localeCompare(String(b.created)) || String(a.id).localeCompare(String(b.id));

function statOf(file) { try { const stat = fs.statSync(file); return stat.isFile() ? stat : null; } catch { return null; } }
function hashOf(file) { try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } }

/* ------------------------------------------------------------ references */

/**
 * The JSON files whose ids are repointed: state.json, each project's project.json and its workspaces' meta.json, and each
 * import's session.json (<data root>/.connect/<id>/, its `rows` kept for a resume: every copy an import made is on one).
 */
function pointerFiles(ctx) {
  const files = [path.join(ctx.dataRoot, 'state.json')];
  try {
    for (const entry of fs.readdirSync(path.join(ctx.dataRoot, '.connect'), { withFileTypes: true })) {
      if (entry.isDirectory()) files.push(path.join(ctx.dataRoot, '.connect', entry.name, 'session.json'));
    }
  } catch { /* no imports */ }
  const walk = (dir, depth) => {
    if (depth > 40) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name) || entry.name.endsWith('.pglite') || ['builds', 'assets', '.context'].includes(entry.name)) continue;
      const sub = path.join(dir, entry.name);
      const meta = path.join(sub, 'meta.json');
      try {
        const value = JSON.parse(fs.readFileSync(meta, 'utf8'));
        if (value && typeof value.id === 'string' && typeof value.status === 'string') files.push(meta);
      } catch { /* not a workspace */ }
      walk(sub, depth + 1);
    }
  };
  for (const project of projects.projectRecords(ctx)) {
    files.push(path.join(project.dir, 'project.json'));
    walk(project.dir, 0);
  }
  return files.filter((file) => statOf(file));
}

const swapText = (text, swap) => text.replace(UUID_G, (id) => swap.get(id.toLowerCase()) || id);

/**
 * `value` with every id `swap` names (a whole value, a key, or inside one: "note:<id>") made the kept row's. An entry of a
 * list or a key that comes to name what another already names is left out: the list keeps the one it had.
 */
function repoint(value, swap) {
  if (typeof value === 'string') return swapText(value, swap);
  if (Array.isArray(value)) {
    const items = value.map((item) => { const next = repoint(item, swap); return { item: next, changed: JSON.stringify(item) !== JSON.stringify(next) }; });
    const sig = (item) => (typeof item === 'string' ? `s:${item}`
      : item && typeof item === 'object' && !Array.isArray(item) && (typeof item.id === 'string' || typeof item.item === 'string') ? `o:${item.id || ''}|${item.item || ''}`
        : `j:${JSON.stringify(item)}`);
    const held = new Set(items.filter((one) => !one.changed).map((one) => sig(one.item)));
    const out = [];
    for (const one of items) {
      if (one.changed) { const s = sig(one.item); if (held.has(s)) continue; held.add(s); }
      out.push(one.item);
    }
    return out;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const next = swapText(key, swap);
      if (next !== key && Object.prototype.hasOwnProperty.call(value, next)) continue;
      out[next] = repoint(item, swap);
    }
    return out;
  }
  return value;
}

/** Ids on a `removed` list in any of `files` (project.json, meta.json): a project or workspace took that row out. */
function removedIds(files) {
  const out = new Set();
  for (const file of files) {
    if (path.basename(file) === 'state.json') continue;
    try { for (const id of JSON.parse(fs.readFileSync(file, 'utf8')).removed || []) if (typeof id === 'string') out.add(id.toLowerCase()); } catch { /* unreadable: nothing */ }
  }
  return out;
}

/**
 * The ids of `wanted` named anywhere under the data root except where repoint reaches (`pointers`), the projections made
 * from the rows again whenever they change (a project's .context/catalog.json, Chat's assets/context/library.json) and
 * this pass's record: a document's mention or picture, a Build's context, ink, another record, a file or folder named for
 * it other than the row's own folder (`own`: id → its folder). → Set of ids
 */
const projection = (dir, name) => (name === 'catalog.json' && path.basename(dir) === '.context')
  || (name === 'library.json' && path.basename(dir) === 'context' && path.basename(path.dirname(dir)) === 'assets');

function namedElsewhere(ctx, wanted, pointers, own) {
  const found = new Set();
  const skip = new Set([...pointers, recordFile(ctx)].map(realOr));
  const ownDirs = new Set([...own.values()].filter(Boolean).map(realOr));
  const note = (text) => { for (const id of String(text).match(UUID_G) || []) if (wanted.has(id.toLowerCase())) found.add(id.toLowerCase()); };
  const walk = (dir, depth) => {
    if (depth > 40) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.resolve(dir, entry.name);
      if (depth === 0 && SKIPPED_TOP.has(entry.name)) continue;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name) || entry.name.endsWith('.pglite') || ownDirs.has(full)) continue;
        note(entry.name);
        walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || skip.has(full) || projection(dir, entry.name)) continue;
      note(entry.name);
      if (!TEXT_FILES.has(path.extname(entry.name).toLowerCase())) continue;
      const stat = statOf(full);
      if (!stat || stat.size > MAX_SCANNED) continue;
      try { note(fs.readFileSync(full, 'utf8')); } catch { /* unreadable: nothing */ }
    }
  };
  walk(realOr(ctx.dataRoot), 0); // by real paths throughout: a data root under /var is /private/var to realpath
  return found;
}

/** The ids of `swap` made the kept rows' in every pointer file. → how many files changed */
function applySwap(files, swap) {
  let changed = 0;
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (![...swap.keys()].some((id) => text.toLowerCase().includes(id))) continue;
    let value;
    try { value = JSON.parse(text); } catch { continue; }
    const next = JSON.stringify(repoint(value, swap), null, 2);
    if (next === JSON.stringify(value, null, 2)) continue;
    writeAtomic(file, `${next}\n`);
    changed += 1;
  }
  return changed;
}

/* ------------------------------------------------------------------ pass */

function moveAside(ctx, dir, id) {
  const aside = backupsOf(ctx);
  fs.mkdirSync(aside, { recursive: true, mode: 0o700 });
  let to = path.join(aside, id);
  for (let n = 2; fs.existsSync(to); n += 1) to = path.join(aside, `${id}-${n}`);
  fs.renameSync(dir, to);
  return to;
}

/**
 * → { tuples, merged, removed, differ, missing, named, ownFiles, removedFrom, notes }: spare tuples taken out; groups
 * merged and rows taken out; and rows left: in a group whose files differ, whose file is missing, named elsewhere, a file
 * of the person's own, in a group on a `removed` list, or same-named notes (counted, never merged).
 * `onChange()` once when anything changed; `log(line)` counts only.
 */
async function settleDuplicateRows(ctx, { onChange = () => {}, log = () => {} } = {}) {
  const report = { tuples: 0, merged: 0, removed: 0, differ: 0, missing: 0, named: 0, ownFiles: 0, removedFrom: 0, notes: 0 };
  const record = readRecord(ctx);
  let wrote = false, changed = false;
  const save = () => { writeRecord(ctx, record); wrote = false; };

  // 1. a row the table holds twice
  for (const id of await ctx.libraryDb.duplicateTuples()) {
    const spare = await ctx.libraryDb.dropDuplicateTuples(id);
    if (!spare.length) continue;
    const at = new Date().toISOString();
    let backup = null;
    try {
      backup = path.join(backupsOf(ctx), 'tuples', `${id}-${at.replace(/[:.]/g, '-')}.json`);
      writeAtomic(backup, JSON.stringify(spare, null, 1));
    } catch { backup = null; }
    record.tuples.push({ id, spare: spare.length, at, backup });
    report.tuples += spare.length;
    wrote = true; changed = true;
  }

  // a repoint a pass before this one did not finish
  const pointers = () => pointerFiles(ctx);
  if (record.pending && typeof record.pending === 'object') {
    applySwap(pointers(), new Map(Object.entries(record.pending)));
    record.pending = null; wrote = true; changed = true;
  }

  // 2. rows that are the same thing twice
  const rows = await ctx.libraryDb.list();
  const groups = new Map();
  for (const row of rows) {
    if (!row.path || ['folder', 'website'].includes(row.type)) continue;
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const partitions = [];
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const signature = members.map((row) => { const stat = statOf(row.path); return `${row.id}:${stat ? `${stat.size}:${Math.round(stat.mtimeMs)}` : '-'}`; }).sort().join(',');
    if (record.groups[key] === signature) continue; // as it was when last looked at
    const notes = members.filter((row) => (row.tags || []).includes('note'));
    if (notes.length > 1) report.notes += notes.length;
    const byContent = new Map();
    for (const row of members.filter(mergeable)) {
      const hash = statOf(row.path) ? hashOf(row.path) : null;
      if (!hash) { report.missing += 1; continue; }
      if (!byContent.has(hash)) byContent.set(hash, []);
      byContent.get(hash).push(row);
    }
    for (const same of byContent.values()) {
      if (same.length > 1) partitions.push(same.sort(oldestFirst));
      else report.differ += 1;
    }
  }

  if (partitions.length) {
    const files = pointers();
    const own = new Map(partitions.flat().map((row) => [row.id, ownDir(ctx, row)]));
    const named = namedElsewhere(ctx, new Set(own.keys()), files, own);
    const takenOut = removedIds(files);
    const swap = new Map();
    const going = [];
    for (const same of partitions) {
      if (same.some((row) => takenOut.has(row.id))) { report.removedFrom += same.length; continue; }
      const mentioned = same.filter((row) => named.has(row.id));
      const kept = mentioned[0] || same[0];
      report.named += Math.max(0, mentioned.length - 1);
      const removing = [];
      for (const row of same) {
        if (row === kept || named.has(row.id)) continue;
        if (row.path !== kept.path && !own.get(row.id)) { report.ownFiles += 1; continue; }
        removing.push(row);
      }
      if (removing.length) going.push({ kept, removing });
    }
    // folders aside first; a row whose folder cannot be moved stays, unmerged
    for (const group of going) {
      group.done = [];
      for (const row of group.removing) {
        const dir = row.path !== group.kept.path ? own.get(row.id) : null;
        let backup = null;
        try {
          if (dir && fs.existsSync(dir)) backup = moveAside(ctx, dir, row.id);
          else backup = path.join(backupsOf(ctx), row.id);
          fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
          fs.writeFileSync(path.join(backup, 'row.json'), JSON.stringify(row, null, 1), { mode: 0o600 });
        } catch { continue; }
        group.done.push({ row, backup, dir });
        swap.set(row.id, group.kept.id);
      }
    }
    if (swap.size) {
      record.pending = Object.fromEntries(swap);
      save();
      for (const group of going) {
        const removed = [];
        for (const { row, backup, dir } of group.done) {
          let gone = false;
          try { gone = await ctx.libraryDb.remove(row.id); } catch { gone = false; }
          if (!gone) { // kept as it was: its folder back, nothing repointed to the other
            swap.delete(row.id);
            try { if (dir && !fs.existsSync(dir)) fs.renameSync(backup, dir); } catch { /* stays in .backups, named in the record */ }
            continue;
          }
          removed.push({ id: row.id, backup });
        }
        if (!removed.length) continue;
        record.merged.push({ kept: group.kept.id, removed, at: new Date().toISOString() });
        report.merged += 1;
        report.removed += removed.length;
      }
      applySwap(files, swap);
      record.pending = null;
      wrote = true; changed = true;
    }
  }

  // what each group of same-named rows was when looked at: unchanged, it is not read again
  const remaining = new Map();
  for (const row of await ctx.libraryDb.list()) {
    if (!row.path || ['folder', 'website'].includes(row.type)) continue;
    remaining.set(keyOf(row), [...(remaining.get(keyOf(row)) || []), row]);
  }
  const groupsNow = {};
  for (const [key, members] of remaining) {
    if (members.length < 2) continue;
    groupsNow[key] = members.map((row) => { const stat = statOf(row.path); return `${row.id}:${stat ? `${stat.size}:${Math.round(stat.mtimeMs)}` : '-'}`; }).sort().join(',');
  }
  if (JSON.stringify(groupsNow) !== JSON.stringify(record.groups)) { record.groups = groupsNow; wrote = true; }

  if (wrote) save();
  if (changed) {
    onChange();
    log(`duplicate rows: ${report.tuples} spare tuple(s) taken out; ${report.removed} row(s) merged into ${report.merged}; left: ${report.differ} differing, ${report.missing} missing a file, ${report.named} named elsewhere, ${report.ownFiles} files of the person's own, ${report.removedFrom} on a removed list, ${report.notes} same-named notes`);
  }
  return report;
}

module.exports = { settleDuplicateRows, repoint, ownDir, RECORD_VERSION };
