'use strict';

// What the redone sidebar (2026-10-13, the "Sidebar" project) keeps on disk: projects nested in projects (four levels deep
// until 2026-11-30, as deep as one likes since), the top-level project's page, and the person's folders, the same in every
// project.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');

const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-sidebar-store-'));
const layout = ensureHome(homeDir);
let ctx;

test.before(async () => {
  ctx = { homeDir, root: layout.root, dataRoot: layout.testRoot, libraryDb: await db.openLibraryDb(layout.testRoot) };
});
test.after(async () => {
  await db.closeAll();
});

test('projects nest as deep as one likes (2026-11-30): no rule of four levels, only the safety bound and the path macOS takes', async () => {
  // Hudson, 2026-11-30: "Get rid of the limit of the number of child projects. It's silly."
  const top = await projects.createProject(ctx, 'Depth');
  let parent = null;
  const chain = [];
  for (let level = 2; level <= 12; level += 1) {
    const made = await projects.createWorkspace(ctx, top.id, { name: `Level ${level}`, ...(parent ? { parentId: parent.id } : {}) });
    chain.push(made.id);
    parent = made;
  }
  const names = [];
  for (let list = (await projects.loadProject(ctx, top.id)).workspaces; list.length; list = list[0].children) names.push(list[0].name);
  assert.equal(names.length, 11, 'eleven levels under the top-level project, all listed');
  assert.equal(names[10], 'Level 12');
  const sibling = await projects.createWorkspace(ctx, top.id, { name: 'Beside twelve', parentId: chain[9] });
  assert.ok(sibling.id, 'a deep level takes siblings');
  assert.ok(projects.findWorkspace(ctx, top.id, chain[10]).workspace, 'the deepest is found');
  assert.equal(projects.flattenWorkspaces(top.dir).length, 12, 'and every walk reads it');

  // the safety bound: MAX_NESTING under the top-level project (names of one letter, so the path stays short)
  const bound = await projects.createProject(ctx, 'Bound');
  parent = null;
  for (let n = 1; n <= projects.MAX_NESTING; n += 1) parent = await projects.createWorkspace(ctx, bound.id, { name: 'a', ...(parent ? { parentId: parent.id } : {}) });
  assert.equal(projects.MAX_NESTING, 64);
  await assert.rejects(projects.createWorkspace(ctx, bound.id, { name: 'a', parentId: parent.id }), /64 levels deep at most/);
  assert.equal(projects.flattenWorkspaces(bound.dir).length, 64, 'the walks read all the way to the bound');
});

test('a project whose folder path would pass what macOS takes is refused with a plain reason, not ENAMETOOLONG', async () => {
  const top = await projects.createProject(ctx, 'Long names');
  const long = 'A name of very many words that someone typed for a project to see how far it goes before the path ends';
  // the first level's name is one letter, so renaming it to the longest name a project takes (120) adds more than a level
  let parent = await projects.createWorkspace(ctx, top.id, { name: 'A' }), made = 1, refused = null;
  for (let n = 0; n < 20 && !refused; n += 1) {
    try { parent = await projects.createWorkspace(ctx, top.id, { name: `${long} ${n}`, ...(parent ? { parentId: parent.id } : {}) }); made += 1; } catch (error) { refused = error; }
  }
  assert.ok(refused && /too long for macOS/.test(refused.message), String(refused));
  assert.ok(made >= 5 && made < 10, `long names: ${made} levels`);
  // a rename that would push the deepest past it is refused too, and nothing moves
  const first = (await projects.loadProject(ctx, top.id)).workspaces[0];
  await assert.rejects(projects.renameWorkspace(ctx, top.id, first.id, `${long} ${long}`.slice(0, 120)), /too long for macOS/);
  assert.equal(projects.findWorkspace(ctx, top.id, first.id).workspace.name, first.name);
});

test('the project page: made with the project from its description, read and written as a document', async () => {
  const made = await projects.createProject(ctx, { name: 'Paged', description: 'What this project is for.' });
  assert.equal(fs.readFileSync(path.join(made.dir, projects.PROJECT_PAGE), 'utf8'), 'What this project is for.\n');
  assert.equal(await projects.readDoc(ctx, made.id, { kind: 'project' }), 'What this project is for.\n');
  await projects.writeDoc(ctx, made.id, { kind: 'project' }, 'Every agent here reads this first.\n');
  assert.equal(await projects.readDoc(ctx, made.id, { kind: 'project' }), 'Every agent here reads this first.\n');
  const listed = (await projects.loadProject(ctx, made.id)).workspaces;
  assert.deepEqual(listed, [], 'the page is no workspace');
});

test('a project made before the page existed gets one on first read, from its description; a note never takes its name', async () => {
  const made = await projects.createProject(ctx, { name: 'Older', description: 'Described at onboarding.' });
  fs.rmSync(path.join(made.dir, projects.PROJECT_PAGE));
  assert.equal(await projects.readDoc(ctx, made.id, { kind: 'project' }), 'Described at onboarding.\n');
  assert.ok(fs.existsSync(path.join(made.dir, projects.PROJECT_PAGE)));
  const note = await projects.createNote(ctx, made.id, { name: '.project' });
  assert.notEqual(note.path, projects.PROJECT_PAGE);
});

test('folders: made, renamed, filled, emptied and deleted; the same list wherever it is read; bad ids refused', async () => {
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const { folder } = projects.createFolder(ctx, '  References  ');
  assert.equal(folder.name, 'References');
  projects.createFolder(ctx, 'Reading');
  projects.addToFolder(ctx, folder.id, [a, b, a]);
  let held = projects.readFolders(ctx);
  assert.deepEqual(held.map((one) => one.name), ['References', 'Reading']);
  assert.deepEqual(held[0].items, [a, b], 'once each, in the order added');
  projects.removeFromFolder(ctx, folder.id, a);
  projects.renameFolder(ctx, folder.id, 'Refs');
  held = projects.readFolders(ctx);
  assert.deepEqual([held[0].name, held[0].items], ['Refs', [b]]);
  assert.throws(() => projects.createFolder(ctx, '   '), /needs a name/);
  assert.throws(() => projects.addToFolder(ctx, '33333333-3333-4333-8333-333333333333', [a]), /Unknown folder/);
  projects.deleteFolder(ctx, folder.id);
  assert.deepEqual(projects.readFolders(ctx).map((one) => one.name), ['Reading']);
  const state = JSON.parse(fs.readFileSync(path.join(ctx.dataRoot, 'state.json'), 'utf8'));
  assert.ok(Array.isArray(state.folders), 'kept in state.json beside the rest');
});

test('a picture outside the home folder is kept as a copy instead of refused; other files there still are', async () => {
  const library = require('../src/main/store/library.cjs');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-outside-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const shot = path.join(outside, 'Screenshot 2026-10-13.png');
  fs.writeFileSync(shot, png);
  const row = await library.addItem(ctx, shot, {});
  assert.equal(row.type, 'image');
  assert.equal(row.name, 'Screenshot 2026-10-13.png');
  assert.ok(row.path.startsWith(ctx.dataRoot), 'the copy lives in Engelbart\'s own folder');
  fs.rmSync(shot);
  assert.ok(fs.existsSync(row.path), 'and outlives the original');
  const text = path.join(outside, 'notes.md');
  fs.writeFileSync(text, '# hi');
  await assert.rejects(library.addItem(ctx, text, {}), /home directory/);
});
