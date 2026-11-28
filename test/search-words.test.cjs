'use strict';

// A query's words in any order (2026-11-22). Hudson: "the keyword search is just not working ... I have literally a
// document that says notes from meeting with Andy or something and it's not showing up ... And then I have to ask Bart
// to find it." In a note he typed `@andy meeting`; the @ menu listed a dozen unrelated projects and files.
// Measured on a library shaped like his (many notes in plain prose, one note named "Notes from meeting with Andy"):
//   - main's search took "and" for a typo of "andy" and "setting"/"seeing"/"feeling" for one of "meeting", so every
//     prose text held the pair side by side ("and setting") and ranked as a phrase with a typo, above the note that held
//     both words in its name, apart; every project document held them too, and six of those were listed first;
//   - the @ menu matched what was typed as one phrase, so the note's name never matched "andy meeting"; it was only
//     "found by the search", level with every typo'd text, and the open project's rows were put ahead of it, so it was
//     cut at ten.
// Fixtures are synthetic.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const search = require('../src/main/store/search.cjs');

const loadRail = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/rail.js')).href);
const homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-search-words-')));
const layout = ensureHome(homeDir);
let ctx;
test.after(async () => { await db.closeAll(); });

const PROSE = 'I was seeing and setting things down, feeling that any of it and the rest would hold. ';
const library = [];
const add = async (name, { type = 'md', body = null, tags } = {}) => {
  const id = randomUUID();
  const file = body != null ? path.join(homeDir, `${id}.md`) : null;
  if (file) fs.writeFileSync(file, body);
  const row = await ctx.libraryDb.insert({ id, name, type, path: file, url: type === 'website' ? `https://example.org/${id}` : null });
  library.push({ ...row, tags: tags || (type === 'md' ? ['note'] : []) });
  return row;
};

let target, person, holdsBoth, project, spaces;
test.before(async () => {
  ctx = { homeDir, root: layout.root, dataRoot: layout.testRoot, libraryDb: await db.openLibraryDb(layout.testRoot) };
  for (let i = 0; i < 40; i += 1) await add(`Plain note ${i}`, { body: PROSE.repeat(3) });
  target = await add('Notes from meeting with Andy', { body: 'We talked about tools and the lantern problem.' });
  person = await add('Andy Example', { type: 'website' });
  holdsBoth = await add('Long essay', { body: `${PROSE}Later, at the meeting, Andy said little.` });
  project = await projects.createProject(ctx, 'Personal');
  spaces = [];
  for (let i = 0; i < 6; i += 1) {
    const ws = await projects.createWorkspace(ctx, project.id, { name: `Project ${i}` });
    await projects.writeDoc(ctx, project.id, { kind: 'workspace', workspaceId: ws.id }, PROSE);
    spaces.push(ws);
  }
  const day = await projects.createWorkspace(ctx, project.id, { name: '11-18-2026' });
  await projects.writeDoc(ctx, project.id, { kind: 'workspace', workspaceId: day.id }, 'Went to meet Andy at the lab today.');
  spaces.push(day);
  await search.refreshIndex(ctx);
});

const ids = (answer) => answer.items.map((hit) => hit.id);

test('main: the note named "Notes from meeting with Andy" is first for its words in any order, with a typo, and alone in the name', async () => {
  for (const q of ['andy meeting', 'meeting andy', 'Andy Meeting ', 'notes andy', 'andy meetng', 'andy meetn', 'meeting with andy']) {
    const answer = await search.searchLibrary(ctx, q, { projectId: project.id });
    assert.equal(answer.items[0] && answer.items[0].id, target.id, q);
    assert.equal(answer.items[0].field, 'name', q);
  }
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'tools lantern')), [target.id], 'a phrase only in its text');
});

test('main: a common word one letter from a typed word the library holds is not taken for a typo of it ("and" for "andy")', async () => {
  const answer = await search.searchLibrary(ctx, 'andy meeting', { projectId: project.id });
  assert.deepEqual(new Set(ids(answer)), new Set([target.id, holdsBoth.id]), 'the note, and the essay that holds both words; no prose with "and setting"');
  assert.deepEqual(ids(answer), [target.id, holdsBoth.id], 'the name first');
  assert.deepEqual(new Set(ids(await search.searchLibrary(ctx, 'andy'))), new Set([target.id, person.id, holdsBoth.id]));
  const terms = new Map([[3, [{ word: 'and', count: 5000 }, { word: 'any', count: 900 }]], [4, [{ word: 'andy', count: 12 }]], [5, [{ word: 'handy', count: 3 }]]]);
  assert.deepEqual(search.typoVariants('andy', terms), ['handy'], 'held as typed: what is many times more common is left out');
  assert.deepEqual(search.typoVariants('andi', terms), ['and', 'andy'], 'not held: every variant one edit away, the most common first');
  const typing = new Map([[7, [{ word: 'meeting', count: 9 }, { word: 'seeding', count: 2 }]], [6, [{ word: 'meetup', count: 1 }]]]);
  assert.deepEqual(search.typoVariants('meetn', typing), [], 'a finished word: nothing two letters off');
  assert.deepEqual(search.typoVariants('meetn', typing, { typing: true }), ['meeting', 'meetup'], 'the last word, perhaps unfinished: the words that start a typo from it, first letter as typed');
});

test('main: a project document is found by the words as typed or by a stem ("meeting" finds "meet"), never by "and" and "seeing"', async () => {
  const answer = await search.searchLibrary(ctx, 'andy meeting', { projectId: project.id });
  assert.deepEqual(answer.workspaces.map((w) => w.id), [spaces[6].id], 'the day that says "meet Andy"; none of the six prose documents');
});

test('@ menu: the note whose name holds every word is first, whichever project holds it; matches by name, then some words, then text', async () => {
  const { mentionRows, hitMaps } = await loadRail();
  const here = new Set(library.slice(0, 20).map((row) => row.id)); // the open project holds twenty plain notes
  const workspaces = spaces.map((ws) => ({ id: ws.id, name: ws.name, above: [] }));
  for (const q of ['andy meeting', 'meeting andy', 'notes andy', 'andy meetng']) {
    const bodies = hitMaps(await search.searchLibrary(ctx, q, { projectId: project.id }));
    const rows = mentionRows({ query: q, library, page: null, pageRow: null, workspaces, bodies, here });
    assert.equal(rows[0].key, target.id, q);
    assert.ok(!rows.some((row) => /^Plain note|^Project \d/.test(row.name)), `${q}: nothing that matches no word`);
  }
  const bodies = hitMaps(await search.searchLibrary(ctx, 'andy meeting', { projectId: project.id }));
  const rows = mentionRows({ query: 'andy meeting', library, page: null, pageRow: null, workspaces, bodies, here });
  assert.deepEqual(rows.map((row) => row.name), ['Notes from meeting with Andy', '11-18-2026', 'Long essay'],
    'every word in the name; a project by its document; a text');
  // With no name holding every word, the names holding some come before what holds them only in its text.
  const without = library.filter((row) => row.id !== target.id);
  assert.deepEqual(mentionRows({ query: 'andy meeting', library: without, page: null, pageRow: null, workspaces, bodies, here }).map((row) => row.name), ['Andy Example', '11-18-2026', 'Long essay']);
  // Before the answer comes (or without one), the name alone finds it.
  assert.equal(mentionRows({ query: 'andy meeting', library, page: null, pageRow: null, workspaces, here })[0].key, target.id);
});

test('@ menu and the sidebar: `here` breaks ties only; a row that matches nothing never comes before one that does', async () => {
  const { mentionRows, searchRows, hitMaps } = await loadRail();
  const row = (id, name) => ({ id, name, type: 'md', tags: ['note'] });
  const lib = [row('h1', 'Weekly plan'), row('h2', 'Andy and the plan'), row('o1', 'Notes from meeting with Andy'), row('o2', 'Meeting Andy again')];
  const here = new Set(['h1', 'h2']);
  const answer = hitMaps({ query: 'meeting andy', items: [{ id: 'h1', field: 'body', fuzzy: true }, { id: 'o1', field: 'name' }, { id: 'o2', field: 'name' }], workspaces: [] });
  const keys = (rows) => rows.filter((r) => r.kind === 'item').map((r) => r.key);
  assert.deepEqual(keys(mentionRows({ query: 'meeting andy', library: lib, here, bodies: answer })), ['o2', 'o1', 'h1'],
    'the name that starts with the words; the one that holds them apart; a typo in a text (here) last');
  assert.deepEqual(keys(searchRows({ query: 'meeting andy', library: lib, inRail: () => false, bodies: answer })), ['o2', 'o1', 'h1'], 'the sidebar ranks the same');
  assert.deepEqual(keys(mentionRows({ query: 'andy plan', library: lib, here, bodies: hitMaps({ query: 'andy plan', items: [{ id: 'o1', field: 'body' }], workspaces: [] }) })), ['h2', 'o1'], 'a name with every word, here; then a text');
  const tie = [row('a', 'Andy notes'), row('b', 'Andy notes too')];
  assert.deepEqual(keys(mentionRows({ query: 'andy', library: tie, here: new Set(['b']) })), ['b', 'a'], 'equal matches: what is here first');
});
