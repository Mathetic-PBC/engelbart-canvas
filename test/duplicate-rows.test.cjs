'use strict';

// "fix these duplicates" (Hudson, 2026-11-22, a list reading "Linear tasks" a dozen times and "08-21-2026" twice).
//
// What his data showed: "Linear tasks" is one row, one file, one note, but library.pglite's table held that row twice
// (two live tuples with the same primary key; the key's index finds one), so `select * from library` sent it twice and
// every list keyed by its id drew an extra copy at each render that React could not match. "08-21-2026" is two rows: the
// same Obsidian note brought in by two imports (2026-10-17 and 2026-10-23), the same bytes in two files.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const library = require('../src/main/store/library.cjs');
const notes = require('../src/main/connect/notes.cjs');

async function freshCtx(prefix) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const layout = ensureHome(homeDir);
  return { homeDir, root: layout.root, dataRoot: layout.testRoot, libraryDb: await db.openLibraryDb(layout.testRoot) };
}

/** The table made to hold `row` a second time, as his did: the key's index is switched off for the one insert. */
async function holdTwice(ctx, row) {
  await ctx.libraryDb.query("update pg_index set indisready = false, indisvalid = false where indexrelid = 'library_pkey'::regclass");
  try {
    await ctx.libraryDb.query('insert into library select * from library where id = $1', [row.id]);
  } finally {
    await ctx.libraryDb.query("update pg_index set indisready = true, indisvalid = true where indexrelid = 'library_pkey'::regclass");
  }
}

test.after(async () => { await db.closeAll(); });

test('list: a row the table holds twice is listed once', async () => {
  const ctx = await freshCtx('engelbart-dup-list-');
  const row = await library.addMarkdownCopy(ctx, { name: 'Linear tasks', text: '- one\n' });
  await library.addMarkdownCopy(ctx, { name: 'Other', text: 'x' });
  await holdTwice(ctx, row);
  const seen = await ctx.libraryDb.query('select id from library where name = $1', ['Linear tasks']);
  assert.ok(seen.length >= 1, 'the seeded table answers');
  const listed = await ctx.libraryDb.list();
  assert.equal(listed.filter((one) => one.id === row.id).length, 1, 'once');
  assert.equal(listed.length, 2);
  assert.deepEqual(Object.keys(listed.find((one) => one.id === row.id)).sort(), Object.keys(row).sort(), 'the row as list gives every row');
});

test('an import that brings in the same note twice keeps one copy (connect/notes.cjs writeFile)', async () => {
  const ctx = await freshCtx('engelbart-dup-import-');
  const about = { source: 'Obsidian', category: 'note' };
  const first = await notes.writeFile(ctx, { title: '08-21-2026', body: '# A day\n\nwhat happened\n', about }, { library });
  const second = await notes.writeFile(ctx, { title: '08-21-2026', body: '# A day\n\nwhat happened\n', about }, { library });
  assert.equal(second.id, first.id, 'the second import finds the first');
  assert.equal((await ctx.libraryDb.list()).filter((one) => one.name === '08-21-2026').length, 1);
  assert.equal(fs.readdirSync(path.join(ctx.dataRoot, 'assets', 'md')).length, 1, 'one folder');
  const changed = await notes.writeFile(ctx, { title: '08-21-2026', body: '# A day\n\nwhat happened, and more\n', about }, { library });
  assert.notEqual(changed.id, first.id, 'a different text is a row of its own');
  const plain = await library.addMarkdownCopy(ctx, { name: '08-21-2026', text: '# A day\n\nwhat happened\n' });
  assert.notEqual(plain.id, first.id, 'only an import asks for the same copy: addMarkdownCopy alone still makes one');
});

/* ------------------------------------------------------------- the launch pass */

const projects = require('../src/main/store/projects.cjs');
const { settleDuplicateRows, repoint } = require('../src/main/store/duplicate-rows.cjs');

/** A Markdown copy of the library's own, as an import keeps one, made at `created`, with `projectId`. */
async function copyRow(ctx, { name, text, projectId = null, created }) {
  const id = randomUUID();
  const dir = path.join(fs.realpathSync(ctx.dataRoot), 'assets', 'md', id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.md`);
  fs.writeFileSync(file, text);
  await ctx.libraryDb.insert({ id, name, type: 'md', tags: [], path: file, url: null, project_id: projectId, categorized: library.CATEGORY_RULES });
  await ctx.libraryDb.query('update library set created = $2 where id = $1', [id, created]);
  return ctx.libraryDb.get(id);
}

const readJsonFile = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('repoint: ids swapped in values, keys and inside strings; what comes to name an entry already there is left out', () => {
  const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222', c = '33333333-3333-4333-8333-333333333333';
  const swap = new Map([[a, b]]);
  assert.deepEqual(repoint({ library: [a, b, c], tabs: [{ id: a, title: 'x' }, { id: b, title: 'x' }], positions: { [`note:${a}`]: 1, [`note:${b}`]: 2, [`note:${c}`]: 3 }, defaultTarget: { kind: 'library', id: a } }, swap),
    { library: [b, c], tabs: [{ id: b, title: 'x' }], positions: { [`note:${b}`]: 2, [`note:${c}`]: 3 }, defaultTarget: { kind: 'library', id: b } });
  assert.deepEqual(repoint({ library: [a, c] }, swap), { library: [b, c] }, 'alone, it is the kept row');
});

test('settleDuplicateRows: same name, type, project and bytes merge into one; references follow; the rest is left; a second run changes nothing', async () => {
  const ctx = await freshCtx('engelbart-dup-pass-');
  const here = await projects.createProject(ctx, { name: 'Here' });
  const there = await projects.createProject(ctx, { name: 'There' });
  const workspace = await projects.createWorkspace(ctx, here.id, { name: 'Tom' });
  const day = (n) => new Date(Date.UTC(2026, 9, 1 + n)).toISOString();

  // twelve copies of one note in one project, the same bytes
  const twelve = [];
  for (let n = 0; n < 12; n += 1) twelve.push(await copyRow(ctx, { name: 'Linear tasks', text: '- ship it\n', projectId: here.id, created: day(n) }));
  const oldest = twelve[0], mentioned = twelve[5], listed = twelve[8];
  // two by the same name that say something else; the same name and bytes in another project; two notes by one name
  const otherA = await copyRow(ctx, { name: 'Linear tasks', text: '- ship it later\n', projectId: here.id, created: day(20) });
  const otherB = await copyRow(ctx, { name: 'Linear tasks', text: '- never\n', projectId: here.id, created: day(21) });
  const elsewhere = await copyRow(ctx, { name: 'Linear tasks', text: '- ship it\n', projectId: there.id, created: day(22) });
  const noteRows = [];
  for (let n = 0; n < 2; n += 1) {
    const id = randomUUID(), file = path.join(ctx.dataRoot, 'here', `Plan ${n}.md`);
    fs.writeFileSync(file, 'same\n');
    noteRows.push(await ctx.libraryDb.insert({ id, name: 'Plan', type: 'md', tags: ['note'], path: file, project_id: here.id, categorized: library.CATEGORY_RULES }));
  }
  // and a row the table holds twice
  const twice = await copyRow(ctx, { name: 'Held twice', text: 'x', created: day(30) });
  await holdTwice(ctx, twice);

  // where they are named: a document's mention, the project's list, a workspace's context, a Stage tab, a star, a folder
  fs.writeFileSync(path.join(ctx.dataRoot, 'here', 'Tom', 'workspace.md'), `See @[Linear tasks](lib:${mentioned.id}).\n`);
  await projects.addToProject(ctx, here.id, [listed.id, oldest.id], { workspaceId: workspace.id });
  const stateFile = path.join(ctx.dataRoot, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    stages: { [here.id]: { active: 0, tabs: [{ item: listed.id, title: 'Linear tasks' }, { item: oldest.id, title: 'Linear tasks' }] } },
    starred: { [here.id]: [listed.id] },
    folders: [{ id: randomUUID(), name: 'F', items: [listed.id, otherA.id], created: day(0) }],
  }, null, 2));

  const sessionFile = path.join(ctx.dataRoot, '.connect', randomUUID(), 'session.json');
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
  fs.writeFileSync(sessionFile, JSON.stringify({ id: 'an import', rows: [listed.id, twelve[9].id, otherB.id] }));
  // Chat's list of the whole library names every row; it is made again from the rows, so it holds nothing back
  fs.mkdirSync(path.join(ctx.dataRoot, 'assets', 'context'), { recursive: true });
  fs.writeFileSync(path.join(ctx.dataRoot, 'assets', 'context', 'library.json'), JSON.stringify(twelve.map((row) => ({ id: row.id }))));

  const changes = [];
  const report = await settleDuplicateRows(ctx, { onChange: () => changes.push(1) });
  assert.equal(report.tuples, 1, 'the spare tuple');
  assert.equal(report.merged, 1, 'one group merged (elsewhere is another project\'s)');
  assert.equal(report.removed, 11);
  assert.equal(report.differ, 2 + 0, 'the two that say something else');
  assert.equal(report.notes, 2, 'same-named notes are counted, not merged');
  assert.equal(changes.length, 1);

  const rows = await ctx.libraryDb.list();
  const ids = new Set(rows.map((row) => row.id));
  assert.equal(rows.length, ids.size, 'every row once');
  assert.ok(ids.has(mentioned.id), 'the one a document mentions is kept');
  for (const row of twelve) if (row !== mentioned) assert.ok(!ids.has(row.id), 'the others are gone');
  for (const row of [otherA, otherB, elsewhere, twice, ...noteRows]) assert.ok(ids.has(row.id), 'the rest stays');
  assert.equal(fs.readFileSync(mentioned.path, 'utf8'), '- ship it\n', 'its file is where it was');

  // moved aside, never deleted
  for (const row of twelve) {
    if (row === mentioned) continue;
    const aside = path.join(ctx.dataRoot, '.backups', 'duplicate-rows', row.id);
    assert.ok(!fs.existsSync(path.dirname(row.path)), 'its folder left assets');
    assert.equal(fs.readFileSync(path.join(aside, 'Linear tasks.md'), 'utf8'), '- ship it\n');
    assert.equal(readJsonFile(path.join(aside, 'row.json')).id, row.id);
  }
  assert.equal(fs.readdirSync(path.join(ctx.dataRoot, '.backups', 'duplicate-rows', 'tuples')).length, 1, 'the spare tuple written down');

  // references resolve to the kept row
  const project = readJsonFile(path.join(ctx.dataRoot, 'here', 'project.json'));
  assert.deepEqual(project.library, [mentioned.id], 'the project\'s list, once');
  const meta = readJsonFile(path.join(ctx.dataRoot, 'here', 'Tom', 'meta.json'));
  assert.deepEqual(meta.context, [mentioned.id], 'the context, once');
  const state = readJsonFile(stateFile);
  assert.deepEqual(state.stages[here.id].tabs, [{ item: mentioned.id, title: 'Linear tasks' }], 'one Stage tab');
  assert.deepEqual(state.starred[here.id], [mentioned.id]);
  assert.deepEqual(state.folders[0].items, [mentioned.id, otherA.id]);
  assert.deepEqual(readJsonFile(sessionFile).rows, [mentioned.id, otherB.id], 'an import\'s rows, once');
  assert.match(fs.readFileSync(path.join(ctx.dataRoot, 'here', 'Tom', 'workspace.md'), 'utf8'), new RegExp(`lib:${mentioned.id}`), 'the document is not rewritten');
  for (const id of [...project.library, ...meta.context, ...state.starred[here.id]]) assert.ok(await ctx.libraryDb.get(id), 'each id is a row');
  const record = readJsonFile(path.join(ctx.dataRoot, '.migrations', 'duplicate-rows.json'));
  assert.equal(record.merged.length, 1);
  assert.equal(record.merged[0].kept, mentioned.id);
  assert.ok(!JSON.stringify(record).includes('Linear tasks'), 'the record holds ids, not names');

  // a second run, and one with the record gone, change nothing
  const before = JSON.stringify({ rows: (await ctx.libraryDb.list()).map((row) => row.id).sort(), project, meta, state });
  const again = await settleDuplicateRows(ctx, { onChange: () => changes.push(2) });
  assert.deepEqual([again.tuples, again.removed], [0, 0]);
  fs.rmSync(path.join(ctx.dataRoot, '.migrations', 'duplicate-rows.json'));
  const fresh = await settleDuplicateRows(ctx, { onChange: () => changes.push(3) });
  assert.deepEqual([fresh.tuples, fresh.removed], [0, 0]);
  const after = JSON.stringify({ rows: (await ctx.libraryDb.list()).map((row) => row.id).sort(), project: readJsonFile(path.join(ctx.dataRoot, 'here', 'project.json')), meta: readJsonFile(path.join(ctx.dataRoot, 'here', 'Tom', 'meta.json')), state: readJsonFile(stateFile) });
  assert.equal(after, before);
  assert.deepEqual(changes, [1], 'nothing told as changed after the first');
});

test('settleDuplicateRows: with none mentioned the oldest stays; a group a project took one of out of is left; a file of the person\'s own is never moved', async () => {
  const ctx = await freshCtx('engelbart-dup-pass2-');
  const here = await projects.createProject(ctx, { name: 'Here' });
  const day = (n) => new Date(Date.UTC(2026, 9, 1 + n)).toISOString();
  const a = await copyRow(ctx, { name: 'A', text: 'a', created: day(2) });
  const b = await copyRow(ctx, { name: 'A', text: 'a', created: day(1) });
  const c = await copyRow(ctx, { name: 'C', text: 'c', created: day(1) });
  const d = await copyRow(ctx, { name: 'C', text: 'c', created: day(2) });
  await projects.addToProject(ctx, here.id, [c.id]);
  await projects.removeFromProject(ctx, here.id, [c.id]);
  // two rows of one file of the person's, and two files of the person's with the same bytes
  const mine = path.join(ctx.homeDir, 'Desktop');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'x.md'), 'x');
  fs.mkdirSync(path.join(mine, 'other'));
  fs.writeFileSync(path.join(mine, 'other', 'x.md'), 'x');
  const linkRow = async (file, n) => { const id = randomUUID(); await ctx.libraryDb.insert({ id, name: 'x', type: 'md', tags: [], path: file, categorized: library.CATEGORY_RULES }); await ctx.libraryDb.query('update library set created = $2 where id = $1', [id, day(n)]); return id; };
  const one = await linkRow(path.join(mine, 'x.md'), 1), two = await linkRow(path.join(mine, 'x.md'), 2), three = await linkRow(path.join(mine, 'other', 'x.md'), 3);

  const report = await settleDuplicateRows(ctx);
  const ids = new Set((await ctx.libraryDb.list()).map((row) => row.id));
  assert.ok(ids.has(b.id) && !ids.has(a.id), 'the oldest stays');
  assert.ok(ids.has(c.id) && ids.has(d.id), 'a group on a removed list is left');
  assert.equal(report.removedFrom, 2);
  assert.ok(ids.has(one) && !ids.has(two), 'two rows of one file: a row goes');
  assert.ok(ids.has(three), 'a file of the person\'s own elsewhere stays');
  assert.equal(report.ownFiles, 1);
  assert.equal(fs.readFileSync(path.join(mine, 'x.md'), 'utf8'), 'x', 'the file stays where it is');
  assert.equal(fs.readFileSync(path.join(mine, 'other', 'x.md'), 'utf8'), 'x');
});
