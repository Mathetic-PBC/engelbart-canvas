'use strict';

// Two Postgres databases, embedded (PGlite, Postgres compiled to WASM, persisted to a
// directory). The SQL is plain Postgres so the same statements run on a Supabase project
// later; this module is the swap point (spec §2 #3).
//
//   <testRoot>/library.pglite    table `library`  — every mentionable thing, all projects; `sandbox_runs` and
//                                `sandbox_environments` — a GitHub repository's E2B previews (src/main/sandbox);
//                                `repo_runnables` — what runs in a repository, and how (src/main/build/runnables.cjs);
//                                `library_text` — a pdf's extracted text, or a page's, for search (src/main/context/sweeper.cjs,
//                                src/main/context/page-texts.cjs); `library_search` — each row's full-text document (store/search.cjs)
//   <project>/notes.pglite       table `notes`    — the notes created in that project

const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { collectBuildMilestones } = require('../../shared/build-history.cjs');
const { ITEM_SOURCES, ITEM_CATEGORIES } = require('../../shared/connect-sources.cjs');

// `type` is what a row is, read off the thing itself and never guessed: a file's format, or
// `folder`, `website`, `image` for the three that are not a file with an extension. What a row is
// *for* is inferred and lives in `tags`, beside the type and never instead of it: a pdf may or may
// not be a paper, and a paper may be a pdf or an address (2026-09-21).
// `docx` (2026-09-23): a Word document, read on the Stage through macOS textutil. A library that holds one cannot be
// opened by a build from before it (the type check below is re-made on every open and would refuse the row).
const LIBRARY_TYPES = Object.freeze(['md', 'pdf', 'html', 'csv', 'tsv', 'json', 'jsonl', 'parquet', 'xlsx', 'docx', 'folder', 'website', 'image']);
// `paper`: an arXiv or DOI address, or a pdf that reads like one (src/main/context/pdf-kind.cjs).
// `git`: a repository, by its address or as a folder with a `.git`. `note`: written in Engelbart;
// nothing that is added from outside can get it. `daily` (2026-11-17): a note that is a day's daily note (./daily.cjs),
// which quick capture writes to; always beside `note`.
const LIBRARY_TAGS = Object.freeze(['paper', 'git', 'note', 'daily']);
const typeList = LIBRARY_TYPES.map((type) => `'${type}'`).join(',');

const LIBRARY_SCHEMA = `
create table if not exists library (
  id uuid primary key,
  name text not null,
  type text not null check (type in (${typeList})),
  path text,
  url text,
  folder_path text,
  project_id uuid,
  created timestamptz not null default now(),
  last_edited timestamptz not null default now()
);
create index if not exists library_project on library (project_id);
-- the catalog blurb (src/main/context): written by the summary sweep, null for images and for notes that are short or not yet settled
alter table library add column if not exists summary text;
alter table library add column if not exists summary_edited timestamptz;
-- characters in a note's file, kept current on every save; null for every other type
alter table library add column if not exists char_count integer;
-- a GitHub repository's numeric id: what the repository is, whatever it is called this year. Digits,
-- kept as text (it crosses IPC and JSON). Null for everything else and for a repository GitHub could
-- not be asked about (private, offline), which is then known by its url. One row per id.
alter table library add column if not exists github_id text;
create unique index if not exists library_github_id on library (github_id) where github_id is not null;
-- what was inferred about the row (LIBRARY_TAGS), and the version of the category rules that was
-- applied to it (library.cjs CATEGORY_RULES; null: none yet). A row behind the current version is
-- re-categorized the next time its library opens, which is how an installed library follows a
-- change of rules without anyone adding its items again.
alter table library add column if not exists tags text[] not null default '{}';
alter table library add column if not exists categorized integer;
-- What a row knows about itself (Library Phase B, 2026-10-11), each null when unknown. source: where it came from
-- (shared/connect-sources.cjs ITEM_SOURCES: an app, or engelbart, mac, web, github). category: what it is to the person
-- (ITEM_CATEGORIES), beside its type. item_date: 'YYYY' or 'YYYY-MM-DD', when the thing itself is from (a chat's day, a
-- thread's last message, a paper's year), not when it was added. origin_url: where an imported copy lives in its app (a
-- Drive document, an Overleaf project); never in url, which sameAs matches on. place: where it sat in its app (a Zotero
-- collection, an Obsidian folder, a chat's project). messages: a chat's turns, a thread's messages. minutes: a meeting's
-- length. titled: the version of the title rules applied (library.cjs TITLE_RULES), which is also when the fields above
-- were filled in from an older row's file (library.cjs describeRows).
alter table library add column if not exists source text;
alter table library add column if not exists category text;
alter table library add column if not exists item_date text;
alter table library add column if not exists origin_url text;
alter table library add column if not exists place text;
alter table library add column if not exists messages integer;
alter table library add column if not exists minutes integer;
alter table library add column if not exists titled integer;
-- Databases from before 2026-09-21 typed a row by what it was for (note, paper, git_repo, dataset;
-- website also meant an html file). Each becomes its format plus the tag that says the rest. This
-- is only what SQL can tell from the old type: categorized stays null, so library.recategorize
-- then applies the rules to every row before the library is handed to anyone (a pdf was always
-- called a paper, so whether one is comes from reading it; an address that was typed website may be
-- an arXiv one). Nothing a row knew is lost, and no summary, summary_edited or last_edited changes. The two fallbacks (a paper or dataset whose file has some other extension) match
-- nothing the app ever wrote; they exist so that no row can fail the check below.
alter table library drop constraint if exists library_type_check;
update library set type = 'md', tags = array['note'] where type = 'note';
update library set type = 'website', tags = array['paper'] where type = 'paper' and path is null;
update library set type = 'pdf' where type = 'paper';
update library set type = case when folder_path is null then 'website' else 'folder' end, tags = array['git'] where type = 'git_repo';
update library set type = 'folder' where type = 'dataset' and path is null;
update library set type = case lower(substring(path from '\\.([^./]+)$')) when 'tsv' then 'tsv' when 'json' then 'json' when 'jsonl' then 'jsonl' when 'ndjson' then 'jsonl' when 'parquet' then 'parquet' when 'xlsx' then 'xlsx' else 'csv' end where type = 'dataset';
update library set type = 'html' where type = 'website' and path is not null;
alter table library add constraint library_type_check check (type in (${typeList}));
alter table library drop constraint if exists library_note_is_md;
alter table library add constraint library_note_is_md check (type = 'md' or not ('note' = any(tags)));

-- Each attempt belongs to a library item; retrying creates another run. Keep the run's
-- sandbox handle when a library deletion is attempted: cleanup must be explicit first.
create table if not exists sandbox_runs (
  id uuid primary key,
  library_id uuid not null references library (id) on delete restrict,
  sandbox_id text,
  status text not null default 'starting' check (status in ('starting', 'ready', 'failed', 'stopped')),
  preview_url text,
  port integer check (port between 1 and 65535),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists sandbox_runs_library_created on sandbox_runs (library_id, created_at desc);
alter table sandbox_runs add column if not exists build_log jsonb not null default '[]';
-- Null marks pre-upgrade runs for a one-time backfill from whatever history remains.
alter table sandbox_runs add column if not exists build_milestones jsonb;
alter table sandbox_runs alter column build_milestones set default '{}';
alter table sandbox_runs add column if not exists env_revision uuid;
-- Keep discovered names after their event rolls out of the bounded build log.
alter table sandbox_runs add column if not exists env_report jsonb;
-- When its preview was last in front of a focused window (manager.cjs's touch): one asleep and unopened for 7 days ends.
alter table sandbox_runs add column if not exists last_opened_at timestamptz;
-- How a person uses the repository, as Claude declared it (worker.cjs): 'interface', 'terminal' or 'both'; null for runs
-- from before 2026-10-03, which were all previews. Its reason, and for a terminal { cwd, hint } (an example command).
alter table sandbox_runs add column if not exists kind text;
alter table sandbox_runs add column if not exists kind_reason text;
alter table sandbox_runs add column if not exists terminal jsonb;
create table if not exists sandbox_environments (
  library_id uuid primary key references library (id) on delete cascade,
  revision uuid not null,
  encrypted text not null,
  updated_at timestamptz not null default now()
);
-- What runs in a repository (2026-09-29): each web UI, desktop app or terminal program a Build's run step found, in a
-- folder relative to the repository's root ('.' for the root), and the commands that last passed Engelbart's own check
-- there. A UI's run command holds {port}, where Engelbart puts the free port it gives it at each run; no port is kept.
-- The commands change only when a check passes; a runnable that never passed in its time is 'failed', with the last
-- error. verified_commit: the commit its commands were last checked at.
create table if not exists repo_runnables (
  id uuid primary key,
  library_id uuid not null references library (id) on delete cascade,
  folder text not null default '.',
  name text not null,
  type text not null check (type in ('ui', 'app', 'terminal')),
  install_command text,
  run_command text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  last_error text,
  verified_commit text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type <> 'ui' or run_command is null or position('{port}' in run_command) > 0)
);
create unique index if not exists repo_runnables_one on repo_runnables (library_id, folder, name);
-- A pdf's text, as the sweep's text pass read it (2026-10-05, MATH-29), for search. A table of its own, not a column:
-- "select * from library" is what the renderer is sent. file_mtime: the file's modification time (ms) when it was read;
-- the text is read again only when that changes. '' is a pdf that was read and held no text (a scan).
create table if not exists library_text (
  library_id uuid primary key references library (id) on delete cascade,
  text text not null,
  file_mtime double precision not null,
  extracted_at timestamptz not null default now()
);
create unique index if not exists sandbox_runs_one_active on sandbox_runs (library_id)
  where status in ('starting', 'ready');
-- What search reads (2026-11-11, Hudson: "irene hau" and "beyond the desk" found nothing of arXiv 2603.19504, a paper in
-- his library he had annotated): one Postgres full-text document per row, built by store/search.cjs from its name (weight
-- A), what is known about it (B: address, summary, source, place, date, the start of its text, where a paper prints its
-- title and authors), the person's highlights, notes and answers on it (C) and its text (D: a pdf's or a page's kept in
-- library_text, an md's, an html's or a data file's read from disk). 'simple', so no word is stemmed or dropped as a stop
-- word, and every word is folded first (case, accents, curly quotes). stamp: what it was built from (store/search.cjs
-- stampOf); a row is built again when that changes. Core Postgres only, no extension: a build from before it never
-- reads it, and opens the library as it did. A table of its own: "select * from library" is what the renderer is sent.
create table if not exists library_search (
  library_id uuid primary key references library (id) on delete cascade,
  doc tsvector not null,
  stamp text not null,
  indexed_at timestamptz not null default now()
);
create index if not exists library_search_doc on library_search using gin (doc);
`;

const NOTES_SCHEMA = `
create table if not exists notes (
  id uuid primary key,
  name text not null,
  path text not null,
  goal_id uuid,
  topic_id uuid,
  created timestamptz not null default now(),
  last_edited timestamptz not null default now()
);
create table if not exists post_its (
  id uuid primary key,
  text text not null default '',
  nx double precision not null check (nx between 0 and 1),
  ny double precision not null check (ny between 0 and 1),
  width double precision not null check (width between 180 and 2400),
  height double precision not null check (height between 140 and 2400),
  z double precision not null default 0,
  created timestamptz not null default now(),
  last_edited timestamptz not null default now()
);
-- In the trash since (2026-09-22): hidden, restorable, and purged a week later (main/post-its/views.cjs).
alter table post_its add column if not exists deleted timestamptz;
`;

const instances = new Map();
// Closing notes databases nobody is using (2026-11-29). Each open PGlite holds its own Postgres in WebAssembly memory,
// ~150 MB that is never given back while it is open (128 MB is the module's least), and every project's notes.pglite
// opened since launch stayed open: 15 projects held ~2.4 GB of the main process. A project's notes database now closes
// after NOTES_IDLE_MS without a query and opens again (~40 ms) at its next one; the library database stays open.
const NOTES_IDLE_MS = 10 * 60 * 1000;
const closing = new Map(); // dir → the close in flight, which an open of the same dir waits for
const notesUse = new Map(); // notes dir → { busy, last }: queries running, when the last one ended
const idleClosed = new Set(); // notes dirs closed for idleness, which their handles may open again
let idleSweep = null;

function plain(row) {
  if (!row) return null;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

function optionalGithubId(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value)) throw new TypeError('github id must be a string of digits');
  return value;
}

function requireTags(value, type) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new TypeError('tags must be a list');
  const tags = [...new Set(value)];
  for (const tag of tags) if (!LIBRARY_TAGS.includes(tag)) throw new TypeError(`Unknown library tag: ${tag}`);
  if (tags.includes('note') && type !== 'md') throw new TypeError('Only a note written in Engelbart (an md) can be tagged note');
  if (tags.includes('daily') && !tags.includes('note')) throw new TypeError('A daily note is a note: daily goes with note');
  return tags;
}

/** A row's source: one of ITEM_SOURCES, or null. Anything else is refused, naming what is allowed. */
function optionalSource(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || !ITEM_SOURCES.includes(value)) throw new TypeError(`Unknown library source: ${String(value).slice(0, 60)} (one of ${ITEM_SOURCES.join(', ')})`);
  return value;
}

function optionalCategory(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || !ITEM_CATEGORIES.includes(value)) throw new TypeError(`Unknown library category: ${String(value).slice(0, 60)} (one of ${ITEM_CATEGORIES.join(', ')})`);
  return value;
}

function optionalItemDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}(?:-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))?$/.test(value)) throw new TypeError('item date must be YYYY or YYYY-MM-DD');
  return value;
}

function optionalOriginUrl(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 8192 || !/^https?:\/\//i.test(value)) throw new TypeError('origin url must be an http(s) address');
  return value;
}

function optionalPlace(value) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new TypeError('place must be text');
  return value.replace(/\s+/g, ' ').trim().slice(0, 512) || null;
}

/** The about fields of a row (source … minutes), checked; a field left out is null. */
function aboutFields(row) {
  return {
    source: optionalSource(row.source),
    category: optionalCategory(row.category),
    item_date: optionalItemDate(row.item_date),
    origin_url: optionalOriginUrl(row.origin_url),
    place: optionalPlace(row.place),
    messages: row.messages == null ? null : requireCount(row.messages),
    minutes: row.minutes == null ? null : requireCount(row.minutes),
  };
}
const ABOUT_COLUMNS = Object.freeze(['source', 'category', 'item_date', 'origin_url', 'place', 'messages', 'minutes']);

function requireCount(value) {
  if (!Number.isInteger(value) || value < 0 || value > 2_000_000_000) throw new TypeError('count must be a non-negative integer');
  return value;
}

// A library typed the old way is about to be rewritten row by row (LIBRARY_SCHEMA): the directory
// is copied first, closed, to <root>/.backups/library-<when>.pglite. It happens once, because the
// converted table has the column this looks for.
async function typedTheOldWay(db) {
  const columns = (await db.query("select column_name from information_schema.columns where table_name = 'library'")).rows.map((row) => row.column_name);
  return columns.length > 0 && !columns.includes('tags');
}

async function openRaw(dir, schema, { setAsideIf } = {}) {
  const key = path.resolve(dir);
  if (instances.has(key)) return instances.get(key);
  if (closing.has(key)) {
    // never two Postgres instances on one directory: the one shutting down finishes writing first
    try { await closing.get(key); } catch { /* the close failed; open anew */ }
    if (instances.has(key)) return instances.get(key);
  }
  idleClosed.delete(key);
  const opening = (async () => {
    let db = new PGlite(key);
    await db.waitReady;
    if (setAsideIf && await setAsideIf(db)) {
      await db.close();
      const backups = path.join(path.dirname(key), '.backups');
      fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
      fs.cpSync(key, path.join(backups, `${path.basename(key, '.pglite')}-${new Date().toISOString().replace(/[:.]/g, '-')}.pglite`), { recursive: true });
      db = new PGlite(key);
      await db.waitReady;
    }
    await db.exec(schema);
    return db;
  })();
  instances.set(key, opening);
  try {
    return await opening;
  } catch (error) {
    instances.delete(key);
    throw error;
  }
}

// `idle`: closed for idleness, so the notes handles of that dir open it again at their next query. Any other close
// (a project renamed, moved or deleted, the app quitting) is final for the handles already given out, as it always was.
async function shut(key, { idle = false } = {}) {
  if (idle) idleClosed.add(key); else idleClosed.delete(key);
  const opening = instances.get(key);
  if (!opening) return false;
  instances.delete(key);
  const done = (async () => { const db = await opening; await db.close(); })();
  closing.set(key, done);
  try {
    await done;
  } finally {
    if (closing.get(key) === done) closing.delete(key);
  }
  return true;
}

async function closeDb(dir) {
  return shut(path.resolve(dir));
}

async function closeAll() {
  await Promise.all([...instances.keys()].map((key) => closeDb(key)));
  await Promise.all([...closing.values()].map((done) => done.catch(() => {})));
  idleClosed.clear();
}

/** Closes the notes databases idle for NOTES_IDLE_MS (no query running, none ended since). → how many it closed. */
async function closeIdleNotes(now = Date.now()) {
  const idle = [...notesUse].filter(([key, use]) => use.busy === 0 && now - use.last >= NOTES_IDLE_MS && instances.has(key)).map(([key]) => key);
  const closed = await Promise.all(idle.map((key) => shut(key, { idle: true }).catch(() => false)));
  return closed.filter(Boolean).length;
}

function useOf(key) {
  if (!notesUse.has(key)) notesUse.set(key, { busy: 0, last: Date.now() });
  if (!idleSweep) {
    idleSweep = setInterval(() => { void closeIdleNotes(); }, 60 * 1000);
    if (idleSweep.unref) idleSweep.unref();
  }
  return notesUse.get(key);
}

// What the notes queries run on: the dir's open database, opened again if it was closed for idleness. A handle whose
// database was closed any other way fails as it did when it held the database itself.
function notesHandle(dir) {
  const key = path.resolve(dir);
  return {
    async query(sql, params) {
      const use = useOf(key);
      use.busy += 1;
      try {
        const opening = instances.get(key) || (idleClosed.has(key) ? openRaw(key, NOTES_SCHEMA) : null);
        if (!opening) throw new Error('PGlite is closed');
        return await (await opening).query(sql, params);
      } finally {
        use.busy -= 1;
        use.last = Date.now();
      }
    },
  };
}

// The most characters a library row's name holds (2026-11-21, Hudson: "get rid of this limit when saving pages"; it was
// 512 here and 200 where a page is saved, and a longer title refused the save). A page's title is taken whole; this is
// past any title and only keeps a page from writing megabytes into the library (library.cjs cuts a name here, never
// refuses one). A note's name is its file's name and keeps its own most.
const NAME_MOST = 4096;
function requireText(value, name, { optional = false, max = 4096 } = {}) {
  if (value == null || value === '') {
    if (optional) return null;
    throw new TypeError(`${name} is required`);
  }
  if (typeof value !== 'string' || value.length > max) throw new TypeError(`${name} must be a string of at most ${max} characters`);
  return value;
}

async function openLibraryDb(testRoot) {
  const dir = path.join(testRoot, 'library.pglite');
  const db = await openRaw(dir, LIBRARY_SCHEMA, { setAsideIf: typedTheOldWay });
  for (const run of (await db.query('select id, build_log from sandbox_runs where build_milestones is null')).rows) {
    await db.query('update sandbox_runs set build_milestones = $2::jsonb where id = $1 and build_milestones is null',
      [run.id, JSON.stringify(collectBuildMilestones(run.build_log))]);
  }
  // The tuple the primary key's index finds for each of `ids`, read through the index alone (list, dropDuplicateTuples).
  // Should the index find more than one, the newest (xmin) stands. → [{ id, at: ctid, row }]
  const keyedTuples = (ids) => db.transaction(async (tx) => {
    await tx.exec('set local enable_seqscan = off; set local enable_bitmapscan = off;');
    const found = (await tx.query('select ctid::text as tuple_at, xmin::text::bigint as tuple_xmin, * from library where id = any($1::uuid[])', [ids])).rows;
    const best = new Map();
    for (const { tuple_at: at, tuple_xmin: xmin, ...row } of found) {
      const held = best.get(row.id);
      if (!held || Number(xmin) > held.xmin) best.set(row.id, { id: row.id, at, xmin: Number(xmin), row: plain(row) });
    }
    return [...best.values()];
  });
  return counted({
    dir,
    async insert(row) {
      const type = requireText(row.type, 'type');
      if (!LIBRARY_TYPES.includes(type)) throw new TypeError(`Unknown library type: ${type}`);
      const about = aboutFields(row);
      const result = await db.query(
        `insert into library (id, name, type, path, url, folder_path, project_id, github_id, tags, categorized, ${ABOUT_COLUMNS.join(', ')}, titled)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning *`,
        [
          requireText(row.id, 'id', { max: 64 }),
          requireText(row.name, 'name', { max: NAME_MOST }),
          type,
          requireText(row.path, 'path', { optional: true }),
          requireText(row.url, 'url', { optional: true }),
          requireText(row.folder_path, 'folder_path', { optional: true }),
          requireText(row.project_id, 'project_id', { optional: true, max: 64 }),
          optionalGithubId(row.github_id),
          requireTags(row.tags, type),
          row.categorized == null ? null : requireCount(row.categorized),
          ...ABOUT_COLUMNS.map((column) => about[column]),
          row.titled == null ? null : requireCount(row.titled),
        ],
      );
      return plain(result.rows[0]);
    },
    // Each row once (2026-11-22, Hudson: "fix these duplicates", "Linear tasks" a dozen times in a list): his table held
    // one row twice, two live tuples of one id with the key's index finding one, and a list keyed by id drew a copy more
    // at each render. A row held twice is given as the tuple its key finds (the one every update reaches); the spare is
    // taken out at launch (store/duplicate-rows.cjs, dropDuplicateTuples).
    async list() {
      const result = await db.query('select * from library order by created, name');
      const rows = result.rows.map(plain);
      const seen = new Set(), twice = new Set();
      for (const row of rows) (seen.has(row.id) ? twice : seen).add(row.id);
      if (!twice.size) return rows;
      const keyed = new Map((await keyedTuples([...twice])).map((tuple) => [tuple.id, tuple.row]));
      const out = [];
      for (const row of rows) {
        if (!twice.has(row.id)) out.push(row);
        else if (keyed.has(row.id)) { out.push(keyed.get(row.id)); keyed.delete(row.id); }
      }
      return out;
    },
    // Ids the table holds more than once, read past the key's index (which finds one of them). → [id]
    async duplicateTuples() {
      return db.transaction(async (tx) => {
        await tx.exec('set local enable_indexscan = off; set local enable_indexonlyscan = off; set local enable_bitmapscan = off;');
        return (await tx.query('select id from library group by id having count(*) > 1')).rows.map((row) => row.id);
      });
    },
    // The spare tuples of `id` taken out, the one its key finds kept: by their place (ctid), with the cascades off so the
    // kept row's search document and text stay. → the spare tuples as they were (plain rows), [] when there were none.
    async dropDuplicateTuples(id) {
      requireText(id, 'id', { max: 64 });
      const [kept] = await keyedTuples([id]);
      if (!kept) return [];
      return db.transaction(async (tx) => {
        await tx.exec('set local enable_indexscan = off; set local enable_indexonlyscan = off; set local enable_bitmapscan = off;');
        const spare = (await tx.query('select ctid::text as tuple_at, * from library where id = $1 and ctid <> $2::tid', [id, kept.at])).rows;
        if (!spare.length) return [];
        await tx.exec('set local session_replication_role = replica');
        for (const tuple of spare) await tx.query('delete from library where ctid = $1::tid', [tuple.tuple_at]);
        return spare.map(({ tuple_at: at, ...row }) => plain(row)); // eslint-disable-line no-unused-vars
      });
    },
    async get(id) {
      const result = await db.query('select * from library where id = $1', [requireText(id, 'id', { max: 64 })]);
      return plain(result.rows[0]);
    },
    async rename(id, name) {
      const result = await db.query(
        'update library set name = $2, last_edited = now() where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), requireText(name, 'name', { max: NAME_MOST })],
      );
      return plain(result.rows[0]);
    },
    async updatePath(id, filePath) {
      const result = await db.query(
        'update library set path = $2, last_edited = now() where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), requireText(filePath, 'path')],
      );
      return plain(result.rows[0]);
    },
    // A folder of the person's own that moved (2026-11-28, store/file-follow.cjs): its own row's folder_path, which
    // rewritePathPrefix (the `path`s under a prefix) never reaches. Only a row that has a folder; null otherwise.
    async updateFolderPath(id, folder) {
      const result = await db.query(
        'update library set folder_path = $2 where id = $1 and folder_path is not null returning *',
        [requireText(id, 'id', { max: 64 }), requireText(folder, 'folder_path')],
      );
      return plain(result.rows[0]);
    },
    async touch(id) {
      await db.query('update library set last_edited = now() where id = $1', [requireText(id, 'id', { max: 64 })]);
      return true;
    },
    // A note was saved with different text: it counts as edited now, and its length is recorded with it.
    async recordEdit(id, charCount) {
      await db.query('update library set last_edited = now(), char_count = $2 where id = $1', [requireText(id, 'id', { max: 64 }), requireCount(charCount)]);
      return true;
    },
    // Length only (a new note, or a backfill): does not count as an edit.
    async setCharCount(id, charCount) {
      await db.query('update library set char_count = $2 where id = $1', [requireText(id, 'id', { max: 64 }), requireCount(charCount)]);
      return true;
    },
    // `at` is when the text that was summarized was read, so an edit made while the summary was
    // being written still leaves summary_edited < last_edited. Never touches last_edited.
    async setSummary(id, summary, at) {
      const text = summary == null ? null : requireText(summary, 'summary', { max: 4000 });
      const result = await db.query(
        'update library set summary = $2, summary_edited = $3 where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), text, text == null ? null : new Date(at).toISOString()],
      );
      return plain(result.rows[0]);
    },
    // What the category rules make of a row: its type and tags, and `rules`, the version that was
    // applied (null when the row could not be settled, a pdf that is not there to read: the mark
    // stays where it was). Not an edit, and nothing to do with the summary: it writes these three columns only.
    async setCategory(id, { type, tags }, rules) {
      if (!LIBRARY_TYPES.includes(type)) throw new TypeError(`Unknown library type: ${type}`);
      const result = await db.query(
        'update library set type = $2, tags = $3, categorized = coalesce($4, categorized) where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), type, requireTags(tags, type), rules == null ? null : requireCount(rules)],
      );
      if (!result.rows.length) throw new Error('Unknown library item');
      return plain(result.rows[0]);
    },
    // Rows behind `rules`: converted from a database typed the old way, made before the rules
    // changed, or a pdf that could not be read when it was added.
    async uncategorized(rules) {
      const result = await db.query('select * from library where categorized is null or categorized < $1 order by created, name', [requireCount(rules)]);
      return result.rows.map(plain);
    },
    // A note and a pasted image are what Engelbart made them; no rule has anything to infer. Returns how many were marked.
    async settleUninferable(rules) {
      const result = await db.query("update library set categorized = $1 where (categorized is null or categorized < $1) and (type = 'image' or 'note' = any(tags))", [requireCount(rules)]);
      return result.affectedRows || 0;
    },
    // Rows behind the title rules (library.cjs TITLE_RULES): made before them, or a pdf that was not there to read.
    async untitled(rules) {
      const result = await db.query('select * from library where titled is null or titled < $1 order by created, name', [requireCount(rules)]);
      return result.rows.map(plain);
    },
    // What the title rules make of a row: its `name` (null: kept as it is) and `rules`, the version applied (null: the
    // row stays due). Not an edit: it writes these two columns only, never last_edited or the summary.
    async setTitle(id, name, rules) {
      const result = await db.query(
        'update library set name = coalesce($2, name), titled = coalesce($3, titled) where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), name == null ? null : requireText(name, 'name', { max: NAME_MOST }), rules == null ? null : requireCount(rules)],
      );
      if (!result.rows.length) throw new Error('Unknown library item');
      return plain(result.rows[0]);
    },
    // What an older row's file says about it (library.cjs describeRows): each field is written only where the row has
    // none, so nothing recorded at import is overwritten. Not an edit: last_edited stays.
    async fillAbout(id, fields) {
      const about = aboutFields(fields);
      const result = await db.query(
        `update library set ${ABOUT_COLUMNS.map((column, at) => `${column} = coalesce(${column}, $${at + 2})`).join(', ')} where id = $1 returning *`,
        [requireText(id, 'id', { max: 64 }), ...ABOUT_COLUMNS.map((column) => about[column])],
      );
      if (!result.rows.length) throw new Error('Unknown library item');
      return plain(result.rows[0]);
    },
    // Where a row came from, set over what it was added with (2026-10-14: a file @create made, saved by the person, is
    // `create`, bart/create.cjs saveCreated). Not an edit: last_edited stays. → the row, or null when there is none.
    async setSource(id, source) {
      const result = await db.query('update library set source = $2 where id = $1 returning *', [requireText(id, 'id', { max: 64 }), optionalSource(source)]);
      return result.rows.length ? plain(result.rows[0]) : null;
    },
    // What is known about a repository, all on its one row: its GitHub id, its address, its clone on
    // disk, the name GitHub gives it. Every value is the one to store. Learning one is not an edit:
    // last_edited stays. A repository that has a folder is a folder; one that has only its address
    // is a website.
    async updateRepo(id, { name, url, folder_path: folderPath, github_id: githubId }) {
      const result = await db.query(
        "update library set name = $2, url = $3, folder_path = $4, github_id = $5, type = case when $4::text is null then 'website' else 'folder' end where id = $1 returning *",
        [requireText(id, 'id', { max: 64 }), requireText(name, 'name', { max: NAME_MOST }), requireText(url, 'url', { optional: true }), requireText(folderPath, 'folder_path', { optional: true }), optionalGithubId(githubId)],
      );
      return plain(result.rows[0]);
    },
    // A page that was a pdf all along becomes its saved copy (library web-pdfs, 2026-09-23): the same row — its id,
    // name, address, tags, summary — now a pdf with a file. Only a row that is still a page without a file changes;
    // null when it is not (gone, or given a file meanwhile). Not an edit: last_edited stays. The category rules run again.
    async adoptPdf(id, file) {
      const result = await db.query(
        "update library set type = 'pdf', path = $2, categorized = null where id = $1 and type = 'website' and path is null and folder_path is null returning *",
        [requireText(id, 'id', { max: 64 }), requireText(file, 'path', { max: 4096 })],
      );
      return result.rows.length ? plain(result.rows[0]) : null;
    },
    // A page that plays, kept as a copy before 2026-11-21 (store/live-pages.cjs), is its address again: the same row,
    // a `website` with no file, named `name` (null: as it was). Only a row that is still an html with an address
    // changes; null when it is not. Not an edit: last_edited stays.
    async unkeepPage(id, name = null) {
      const result = await db.query(
        "update library set type = 'website', path = null, name = coalesce($2, name) where id = $1 and type = 'html' and url is not null returning *",
        [requireText(id, 'id', { max: 64 }), name == null ? null : requireText(name, 'name', { max: NAME_MOST })],
      );
      return result.rows.length ? plain(result.rows[0]) : null;
    },
    // Notes whose length has never been recorded (created before the column existed).
    async uncountedNotes() {
      const result = await db.query("select id, path from library where 'note' = any(tags) and path is not null and char_count is null");
      return result.rows.map(plain);
    },
    // Notes the summary sweep has to look at: untouched since `quietBefore`, and either never
    // summarized (and not known to be short) or summarized before their last edit.
    async summaryCandidates(quietBefore, minChars) {
      const result = await db.query(
        `select * from library
          where 'note' = any(tags) and path is not null and last_edited <= $1
            and ((summary is null and (char_count is null or char_count > $2))
              or (summary is not null and (summary_edited is null or summary_edited < last_edited)))
          order by last_edited`,
        [new Date(quietBefore).toISOString(), requireCount(minChars)],
      );
      return result.rows.map(plain);
    },
    // Every pdf on disk, paper or not: a PDF's abstract is its summary.
    async papersWithFiles() {
      const result = await db.query("select * from library where type = 'pdf' and path is not null order by created");
      return result.rows.map(plain);
    },
    // What the text pass has read: library id → the modification time of the file its text was taken from.
    async textStamps() {
      const result = await db.query('select library_id, file_mtime from library_text');
      return new Map(result.rows.map((row) => [row.library_id, row.file_mtime]));
    },
    // A pdf's text as read from its file at `mtime` ('' when it held none), in place of what was kept before.
    // Postgres text cannot hold NUL, which a pdf's text can.
    async setText(id, text, mtime) {
      if (typeof text !== 'string') throw new TypeError('text must be a string');
      if (!Number.isFinite(mtime)) throw new TypeError('mtime must be a number');
      await db.query(
        `insert into library_text (library_id, text, file_mtime) values ($1, $2, $3)
         on conflict (library_id) do update set text = excluded.text, file_mtime = excluded.file_mtime, extracted_at = now()`,
        [requireText(id, 'id', { max: 64 }), text.replace(/\u0000/g, ''), mtime],
      );
      return true;
    },
    // The kept text of the pdfs among `ids`, each cut at `max` characters: library id → text. One that held none is left out.
    async textsFor(ids, max) {
      if (!Array.isArray(ids)) throw new TypeError('ids must be an array');
      if (!ids.length) return new Map();
      const result = await db.query(
        "select library_id, left(text, $2) as text from library_text where library_id = any($1::uuid[]) and text <> ''",
        [ids.map((id) => requireText(id, 'id', { max: 64 })), requireCount(max)],
      );
      return new Map(result.rows.map((row) => [row.library_id, row.text]));
    },
    // Search (store/search.cjs, 2026-11-11). What each row's document was built from: library id → stamp.
    async searchStamps() {
      const result = await db.query('select library_id, stamp from library_search');
      return new Map(result.rows.map((row) => [row.library_id, row.stamp]));
    },
    // Row `id`'s document, from its fields as search.cjs folded them: name A, about B, notes C, body D. A tsvector holds
    // at most 1 MB: a body that makes it larger is cut to a quarter, then left out, rather than leaving the row unfound.
    // → whether it was written (false: the row went meanwhile).
    async setSearchDoc(id, { name = '', about = '', notes = '', body = '' }, stamp) {
      const sql = `insert into library_search (library_id, doc, stamp) values ($1,
          setweight(to_tsvector('simple', $2), 'A') || setweight(to_tsvector('simple', $3), 'B')
          || setweight(to_tsvector('simple', $4), 'C') || setweight(to_tsvector('simple', $5), 'D'), $6)
        on conflict (library_id) do update set doc = excluded.doc, stamp = excluded.stamp, indexed_at = now()`;
      const clean = (value) => String(value || '').replace(/\u0000/g, '');
      const text = clean(body);
      for (const cut of [...new Set([text.length, Math.floor(text.length / 4), 0])]) {
        try {
          await db.query(sql, [requireText(id, 'id', { max: 64 }), clean(name), clean(about), clean(notes), text.slice(0, cut), requireText(stamp, 'stamp', { max: 200 })]);
          return true;
        } catch (error) {
          if (/foreign key/i.test(error.message)) return false;
          if (!/too long|tsvector|exceeds/i.test(error.message) || cut === 0) throw error;
        }
      }
      return false;
    },
    // How the parser cuts `text` into words, in order: [{ alias, token, lexemes }] (only what it indexes: no blanks).
    async searchTokens(text) {
      const result = await db.query("select alias, token, lexemes from ts_debug('simple', $1) where lexemes is not null and cardinality(lexemes) > 0", [String(text || '').slice(0, 2000)]);
      return result.rows.map((row) => ({ alias: row.alias, token: row.token, lexemes: row.lexemes }));
    },
    // Every word the documents hold that is letters only (what a typo is looked up against), with how often it appears.
    async searchTerms() {
      const result = await db.query("select word, nentry from ts_stat('select doc from library_search') where char_length(word) between 3 and 40 and word !~ '[^[:alpha:]]'");
      return result.rows.map((row) => ({ word: row.word, count: row.nentry }));
    },
    // The documents matching `any` (a tsquery, as text), best first: `phrases` and `exact` (tsqueries, either null) say
    // how they matched, `tiers` [A, B, C] which field holds every word. → [{ id, tier, exact, phrase, fuzzyPhrase, score }]
    async searchDocs({ any, exact, phrase = null, exactPhrase = null, tiers, limit }) {
      const result = await db.query(
        `select library_id as id,
            case when doc @@ $2::tsquery then 0 when doc @@ $3::tsquery then 1 when doc @@ $4::tsquery then 2 else 3 end as tier,
            doc @@ $5::tsquery as exact,
            coalesce(doc @@ $6::tsquery, false) as phrase,
            coalesce(doc @@ $7::tsquery, false) as exact_phrase,
            ts_rank(doc, $1::tsquery) as score
          from library_search where doc @@ $1::tsquery`,
        [any, tiers[0], tiers[1], tiers[2], exact, phrase, exactPhrase],
      );
      return result.rows.map((row) => ({ id: row.id, tier: row.tier, exact: row.exact, phrase: row.phrase, exactPhrase: row.exact_phrase, score: Number(row.score) || 0 }))
        .slice(0, Math.max(0, limit == null ? Infinity : limit));
    },
    // The stretch of each of `ids`' kept text around where `pattern` (a Postgres regular expression) first matches, or its
    // start when it does not: library id → { text, before, after } (whether there is more on either side). Found with
    // regexp_instr, then cut: a pattern that carries the stretch with it (.{0,60}…) backtracks at every character.
    async textAround(ids, pattern, { before = 60, length = 170 } = {}) {
      if (!Array.isArray(ids) || !ids.length) return new Map();
      const result = await db.query(
        `select library_id, substr(text, greatest(1, at - $3), $4) as near, at > $3 + 1 as cut, char_length(text) > greatest(1, at - $3) + $4 - 1 as more
           from library_text, lateral (select regexp_instr(text, $2) as at) found
          where library_id = any($1::uuid[]) and text <> ''`,
        [ids.map((id) => requireText(id, 'id', { max: 64 })), String(pattern), requireCount(before), requireCount(length)],
      );
      return new Map(result.rows.map((row) => [row.library_id, { text: row.near || '', before: !!row.cut, after: !!row.more }]));
    },
    // The rows among `ids` (search's snippets: their names, addresses, summaries, files).
    async rowsByIds(ids) {
      if (!Array.isArray(ids) || !ids.length) return [];
      const result = await db.query('select * from library where id = any($1::uuid[])', [ids.map((id) => requireText(id, 'id', { max: 64 }))]);
      return result.rows.map(plain);
    },
    // Escape hatch for tests and repairs.
    async query(sql, params = []) {
      const result = await db.query(sql, params);
      return result.rows.map(plain);
    },
    // `projectId`: only the rows made in that project (a project back from the trash, store/projects.cjs restoreProject).
    async rewritePathPrefix(oldPrefix, newPrefix, { projectId = null } = {}) {
      const result = await db.query(
        `update library set path = $2 || substr(path, char_length($1) + 1)
         where path is not null and left(path, char_length($1)) = $1 and ($3::text is null or project_id::text = $3)`,
        [requireText(oldPrefix, 'oldPrefix'), requireText(newPrefix, 'newPrefix'), requireText(projectId, 'projectId', { optional: true, max: 64 })],
      );
      return result.affectedRows || 0;
    },
    async remove(id) {
      const result = await db.query('delete from library where id = $1', [requireText(id, 'id', { max: 64 })]);
      return (result.affectedRows || 0) > 0;
    },
    close: () => closeDb(dir),
  });
}

// What changes a row or its kept text (2026-11-11): each call counts, and `writes()` says how many there have been, so
// search (store/search.cjs) knows whether a document may be out of date without looking at every row. `query`, the
// escape hatch, counts too: it may write.
const WRITES = ['insert', 'rename', 'updatePath', 'updateFolderPath', 'touch', 'recordEdit', 'setCharCount', 'setSummary', 'setCategory', 'settleUninferable', 'setTitle', 'fillAbout', 'setSource', 'updateRepo', 'adoptPdf', 'setText', 'query', 'rewritePathPrefix', 'remove', 'dropDuplicateTuples'];
function counted(api) {
  let writes = 0;
  for (const name of WRITES) {
    const write = api[name];
    api[name] = (...args) => { writes += 1; return write(...args); };
  }
  api.writes = () => writes;
  return api;
}

async function openNotesDb(projectDir) {
  const dir = path.join(projectDir, 'notes.pglite');
  await openRaw(dir, NOTES_SCHEMA);
  useOf(path.resolve(dir)).last = Date.now();
  const db = notesHandle(dir);
  return {
    dir,
    postIts: {
      // The cards on screen; the trash holds the rest (trashed / restore / purge).
      async list() {
        return (await db.query('select * from post_its where deleted is null order by z, created, id')).rows.map(plain);
      },
      async create(row) {
        const values = postItValues(row);
        const result = await db.query('insert into post_its (id, text, nx, ny, width, height, z) values ($1,$2,$3,$4,$5,$6,$7) returning *', [requireText(row.id, 'id', { max: 64 }), ...values]);
        return plain(result.rows[0]);
      },
      async update(id, row) {
        // UPDATE, never UPSERT: a save already in flight must not resurrect a purged card. It leaves `deleted` alone.
        const result = await db.query('update post_its set text=$2, nx=$3, ny=$4, width=$5, height=$6, z=$7, last_edited=now() where id=$1 returning *', [requireText(id, 'id', { max: 64 }), ...postItValues(row)]);
        return plain(result.rows[0]);
      },
      async trash(id) {
        const result = await db.query('update post_its set deleted=now() where id=$1 and deleted is null returning *', [requireText(id, 'id', { max: 64 })]);
        return plain(result.rows[0]);
      },
      async restore(id) {
        const result = await db.query('update post_its set deleted=null where id=$1 and deleted is not null returning *', [requireText(id, 'id', { max: 64 })]);
        return plain(result.rows[0]);
      },
      async trashed() {
        return (await db.query('select * from post_its where deleted is not null order by deleted desc, id')).rows.map(plain);
      },
      // Gone for good: cards in the trash since before `before`.
      async purge(before) {
        const when = new Date(before);
        if (Number.isNaN(when.getTime())) throw new TypeError('purge needs a date');
        const result = await db.query('delete from post_its where deleted is not null and deleted < $1', [when.toISOString()]);
        return result.affectedRows || 0;
      },
      async remove(id) {
        const result = await db.query('delete from post_its where id=$1', [requireText(id, 'id', { max: 64 })]);
        return (result.affectedRows || 0) > 0;
      },
    },
    async insert(row) {
      const result = await db.query(
        `insert into notes (id, name, path, goal_id, topic_id) values ($1, $2, $3, $4, $5) returning *`,
        [
          requireText(row.id, 'id', { max: 64 }),
          requireText(row.name, 'name', { max: 512 }),
          requireText(row.path, 'path'),
          requireText(row.goal_id, 'goal_id', { optional: true, max: 64 }),
          requireText(row.topic_id, 'topic_id', { optional: true, max: 64 }),
        ],
      );
      return plain(result.rows[0]);
    },
    async list() {
      const result = await db.query('select * from notes order by created, name');
      return result.rows.map(plain);
    },
    async get(id) {
      const result = await db.query('select * from notes where id = $1', [requireText(id, 'id', { max: 64 })]);
      return plain(result.rows[0]);
    },
    async rename(id, name, relativePath) {
      const result = await db.query(
        'update notes set name = $2, path = $3, last_edited = now() where id = $1 returning *',
        [requireText(id, 'id', { max: 64 }), requireText(name, 'name', { max: 512 }), requireText(relativePath, 'path')],
      );
      return plain(result.rows[0]);
    },
    async touch(id) {
      await db.query('update notes set last_edited = now() where id = $1', [requireText(id, 'id', { max: 64 })]);
      return true;
    },
    close: () => closeDb(dir),
  };
}

function postItValues(row) {
  if (!row || typeof row.text !== 'string' || row.text.length > 400000) throw new TypeError('Sticky text must be at most 400000 characters');
  const values = [row.text];
  for (const [key, min, max] of [['nx', 0, 1], ['ny', 0, 1], ['width', 180, 2400], ['height', 140, 2400], ['z', 0, Number.MAX_SAFE_INTEGER]]) {
    if (!Number.isFinite(row[key]) || row[key] < min || row[key] > max) throw new TypeError(`Sticky ${key} is out of range`);
    values.push(row[key]);
  }
  return values;
}

module.exports = { LIBRARY_TYPES, LIBRARY_TAGS, ITEM_SOURCES, ITEM_CATEGORIES, NAME_MOST, NOTES_IDLE_MS, openLibraryDb, openNotesDb, closeDb, closeAll, closeIdleNotes };
