'use strict';

// The capture bar's @ menu and text keys (2026-11-30, Hudson's capture: "i should be able to @mention and use the same
// keybindings within the cmd cmd thing"): src/renderer/capture/mention.js (what the menu lists, what a pick writes, the
// field's edits for a document's keys), main's rows for it (src/main/capture/actions.cjs mentionData), and what is sent
// with a mention in it. The bar itself, driven in the real app, is scripts/smoke-capture-mentions.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const db = require('../src/main/store/db.cjs');
const projects = require('../src/main/store/projects.cjs');
const words = require('../src/shared/capture-text.cjs');
const { createCapture, keywords } = require('../src/main/capture/actions.cjs');

test.after(async () => { await db.closeAll(); });

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/capture/mention.js')).href);
const rail = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/rail.js')).href);
const mentionModel = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/mention.js')).href);

const row = (id, name, type, tags = [], more = {}) => ({ id, name, type, tags, ...more });
const DATA = {
  library: [
    row('n1', 'Notes from meeting with Andy', 'md', ['note']),
    row('p1', 'As We May Think', 'pdf', ['paper'], { path: '/x/awmt.pdf' }),
    row('w1', 'example.com/trails', 'website', [], { url: 'https://example.com/trails' }),
    row('o1', 'Orientation week', 'md', ['note']),
    row('f1', 'fixtures', 'folder', [], { folder_path: '/x/fixtures' }),
  ],
  workspaces: [{ id: 'ws1', name: 'Trails', above: [] }, { id: 'ws2', name: 'Memex', above: ['Trails'] }],
  zotero: false, page: null, pageRow: null,
};

/* ------------------------------------------------------------------ the rows: the document's, without Note */

test('the menu lists what the document\'s lists, Note left out; @orient lists Brainstorm first', async () => {
  const { barRows } = await load();
  const { mentionRows, NOTE_VERB } = await rail();
  const doc = mentionRows({ query: '', library: DATA.library, page: null, pageRow: null, workspaces: DATA.workspaces });
  const bar = barRows('', DATA);
  assert.deepEqual(bar.map((r) => r.key), doc.map((r) => r.key).filter((key) => key !== NOTE_VERB.key), 'the same rows in the same order');
  assert.deepEqual(bar.slice(0, 5).map((r) => r.name), ['Bart', 'Chat', 'Brainstorm', 'Discover', 'Create']);
  assert.ok(bar.some((r) => r.kind === 'workspace' && r.id === 'ws1'), 'the projects of the project today\'s note opens in');
  assert.deepEqual(barRows('disc', DATA).map((r) => r.name)[0], 'Discover');
  assert.deepEqual(barRows('andy', DATA).map((r) => r.key), ['n1']);
  assert.deepEqual(barRows('orient', DATA).map((r) => r.name).slice(0, 2), ['Brainstorm', 'Orientation week'], 'Enter on @orient keeps it Brainstorm\'s');
  assert.deepEqual(barRows('note', DATA).map((r) => r.name).includes('Note'), false);
});

test('what the menu reads: an @ and the words after it; past a space only while a name holds them; an agent\'s word then a space is a question', async () => {
  const { readMention, namesHold } = await load();
  const at = (text) => readMention(text, text.length, { data: DATA }).found;
  assert.deepEqual(at('see @as'), { query: 'as', start: 4 });
  assert.deepEqual(at('@'), { query: '', start: 0 });
  assert.deepEqual(at('@meeting with an'), { query: 'meeting with an', start: 0 }, 'a name holds the words: open past the space');
  assert.equal(at('@chat why is this'), null, '@chat and a question: the menu closes');
  assert.equal(at('@discover trails in memex'), null);
  assert.equal(at('plain words'), null);
  assert.equal(namesHold('chat', DATA, null), false, 'never an agent\'s name');
  // inside a folder opened from the menu: its path in the field, what follows narrows it
  const browse = { start: 0, path: '@fixtures/', before: 'fix', row: DATA.library[4], rel: '', listing: { entries: [{ name: 'sub', rel: 'sub', dir: true }, { name: 'a.md', rel: 'a.md' }] } };
  assert.deepEqual(readMention('@fixtures/a', 11, { browse, data: DATA }).found, { query: 'a', start: 0 });
  assert.equal(readMention('@fixtures/sub/', 14, { browse, data: DATA }).into, 'sub', 'a subfolder\'s name and a /: into it');
});

test('a pick writes the document\'s token, a library row by its id, shown @Name; an agent\'s word stays a word; a folder opens', async () => {
  const { barRows, pickOf } = await load();
  const { mentionToken } = await mentionModel();
  const pick = (query, key) => pickOf(barRows(query, DATA).find((r) => r.key === key));
  assert.deepEqual(pick('andy', 'n1'), { write: '@Notes from meeting with Andy', token: '@[Notes from meeting with Andy](lib:n1)' });
  assert.deepEqual(pick('trails', 'ws:ws1'), { write: '@Trails', token: '@[Trails](ws:ws1)' }, 'a project');
  const page = barRows('example', DATA).find((r) => r.key === 'w1');
  assert.equal(pickOf(page).token, mentionToken(page), 'a page by the document\'s rule (model/web-name.js)');
  assert.deepEqual(pick('', 'verb:discover'), { write: '@Discover ', token: null });
  assert.deepEqual(pick('fix', 'f1'), { open: { row: DATA.library[4], rel: '' } });
  assert.equal(pickOf({ kind: 'note', key: 'note:loading', name: 'Opening…' }), null, 'a row that only says something');
  assert.deepEqual(pickOf({ kind: 'back', key: 'back', name: 'All' }), { up: true });
  assert.deepEqual(pickOf({ kind: 'self', key: 'self', name: 'Mention this folder', row: DATA.library[4] }).token, '@[fixtures](lib:f1)');
  assert.match(pickOf({ kind: 'entry', key: 'entry:a.md', name: 'a.md', row: DATA.library[4], rel: 'a.md', type: 'md' }).token, /^@\[a\.md\]\(lib:f1:a\.md\)$/, 'a file in a folder');
});

/* ------------------------------------------------------------------ mentions in the field */

test('the field shows @Name and sends the token; two of one name keep their order; a name edited is plain text', async () => {
  const { Picks } = await load();
  const picks = new Picks();
  picks.add('@Paper', '@[Paper](lib:a)', 0);
  picks.add('@Trails', '@[Trails](ws:t)', 20);
  assert.equal(picks.wire('@Paper on @Trails, @Paperless'), '@[Paper](lib:a) on @[Trails](ws:t), @[Paper](lib:a)less', 'a mention, then what was typed right after it');
  assert.equal(picks.wire('@Pape on'), '@Pape on', 'edited: no longer a mention');
  picks.add('@Paper', '@[Paper](lib:b)', 30);
  assert.equal(picks.wire('@Paper and @Paper'), '@[Paper](lib:a) and @[Paper](lib:b)');
  assert.deepEqual(picks.beside('x @Trails y', 9, true), { from: 2, to: 9, token: '@[Trails](ws:t)' }, 'Backspace right after it');
  assert.deepEqual(picks.beside('x @Trails y', 2, false), { from: 2, to: 9, token: '@[Trails](ws:t)' }, 'Delete right before it');
  assert.equal(picks.beside('x @Trails y', 5, true), null);
  // a mention pasted from a document stays one, shown by its name
  const fresh = new Picks();
  const shown = fresh.adopt('see @[Notes](lib:n9) and @[Memex](ws:m2) and @[Plain]', 4);
  assert.equal(shown, 'see @Notes and @Memex and @[Plain]');
  assert.equal(fresh.wire(`abcd${shown}`), 'abcdsee @[Notes](lib:n9) and @[Memex](ws:m2) and @[Plain]');
});

test('a mention is no link, and a question\'s words are its names (shared/capture-text.cjs, actions keywords)', () => {
  assert.equal(words.urlOf('@[example.com/trails](lib:w1) is good'), null, 'the bar shows no link card and keeps no link for a page mentioned');
  assert.equal(words.firstLink('read @[Paper](lib:p1) then example.org/x'), 'https://example.org/x');
  assert.equal(words.mentionNames('on @[As We May Think](lib:p1) in @[Trails](ws:t)'), 'on As We May Think in Trails');
  assert.deepEqual(keywords('what does @[Bush Memex](lib:0b0f6f0e-3c1d) say?'), ['bush', 'memex']);
  assert.equal(words.parseMode('@[Chat notes](lib:c1) were long'), 'capture', 'a mention named Chat is no agent');
  assert.equal(words.agentOf('@[Chat notes](lib:c1) x').agent, '');
});

/* ------------------------------------------------------------------ the document's text keys */

test('⌘B and ⌘I wrap the selection, which stays on its words; with none, the caret goes between the marks', async () => {
  const { wrapEdit } = await load();
  assert.deepEqual(wrapEdit('a big idea', 2, 5, '**'), { from: 2, to: 5, text: '**big**', sel: [4, 7] });
  assert.deepEqual(wrapEdit('a idea', 2, 2, '*'), { from: 2, to: 2, text: '**', sel: [3, 3] });
});

test('Tab sets each line a step in, Shift+Tab back, eight at most; a line that asks is never set in', async () => {
  const { indentEdit } = await load();
  const apply = (value, change) => (change ? value.slice(0, change.from) + change.text + value.slice(change.to) : value);
  const one = indentEdit('first\nsecond', 8, 8, 1);
  assert.equal(apply('first\nsecond', one), 'first\n  second');
  assert.deepEqual(one.sel, [10, 10], 'the caret stays on its character');
  const both = indentEdit('- a\n- b\nc', 0, 7, 1);
  assert.equal(apply('- a\n- b\nc', both), '  - a\n  - b\nc', 'every line the selection touches');
  assert.deepEqual(both.sel, [2, 11]);
  assert.equal(apply('    x', indentEdit('    x', 4, 4, -1)), '  x');
  assert.deepEqual(indentEdit('    x', 4, 4, -1).sel, [2, 2]);
  assert.equal(indentEdit('x', 0, 0, -1), null, 'at the margin: nothing');
  assert.equal(indentEdit(`${'  '.repeat(8)}x`, 17, 17, 1), null, 'eight steps at most');
  assert.equal(indentEdit('@chat why', 3, 3, 1), null, 'a question is never set in');
});

test('Shift+Enter goes on with a list as Enter does in a document; an empty row steps out; elsewhere it is the field\'s new line', async () => {
  const { newLineEdit } = await load();
  const run = (value, caret = value.length) => { const c = newLineEdit(value, caret, caret); return c ? [value.slice(0, c.from) + c.text + value.slice(c.to), c.sel[0]] : null; };
  assert.deepEqual(run('- milk'), ['- milk\n- ', 9]);
  assert.deepEqual(run('  - milk'), ['  - milk\n  - ', 13]);
  assert.deepEqual(run('3. third'), ['3. third\n4. ', 12]);
  assert.deepEqual(run('- [x] done'), ['- [x] done\n- [ ] ', 17], 'a checkbox comes unchecked');
  assert.deepEqual(run('a\n- '), ['a\n', 2], 'an empty row at the margin: the mark goes');
  assert.deepEqual(run('a\n  - '), ['a\n- ', 4], 'set in: a step back');
  assert.equal(run('a thought'), null);
  assert.equal(run('  set in'), null, 'a paragraph set in is not carried on');
});

test('Backspace takes a mention whole, a list\'s mark at its text\'s start, a step of a line set in; Delete a mention before the caret', async () => {
  const { deleteEdit, Picks } = await load();
  const picks = new Picks();
  picks.add('@Trails', '@[Trails](ws:t)', 0);
  assert.deepEqual(deleteEdit('on @Trails', 10, true, picks), { from: 3, to: 10, text: '', sel: [3, 3] });
  assert.deepEqual(deleteEdit('@Trails now', 0, false, picks), { from: 0, to: 7, text: '', sel: [0, 0] });
  assert.deepEqual(deleteEdit('x\n- item', 4, true, picks), { from: 2, to: 4, text: '', sel: [2, 2] }, 'the mark');
  assert.deepEqual(deleteEdit('  - item', 4, true, picks), { from: 0, to: 2, text: '', sel: [2, 2] }, 'set in: a step');
  assert.deepEqual(deleteEdit('> quoted', 2, true, picks), { from: 0, to: 2, text: '', sel: [0, 0] });
  assert.deepEqual(deleteEdit('    deep', 4, true, picks), { from: 0, to: 2, text: '', sel: [2, 2] });
  assert.equal(deleteEdit('plain', 3, true, picks), null, 'the field\'s own');
  assert.equal(deleteEdit('- item', 3, true, picks), null);
});

/* ------------------------------------------------------------------ main's rows: as today's note's own @ menu */

test('main\'s rows: the library less the notes its project let go of, that project\'s projects worked in last first, the page in front when held', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-mentions-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const made = await projects.createProject(ctx, { name: 'Memex' });
  const trails = await projects.createWorkspace(ctx, made.id, { name: 'Trails' });
  const links = await projects.createWorkspace(ctx, made.id, { name: 'Links' });
  const inner = await projects.createWorkspace(ctx, made.id, { name: 'Inner', parentId: trails.id });
  const kept = await projects.createNote(ctx, made.id, { name: 'Kept note', workspaceId: trails.id });
  const gone = await projects.createNote(ctx, made.id, { name: 'Thrown note', workspaceId: links.id });
  await projects.unlinkFromWorkspace(ctx, made.id, links.id, gone.id);
  const PAGE = '0b0f6f0e-3c1d-4c56-9a51-6f0c8a1d2e3f';
  await ctx.libraryDb.insert({ id: PAGE, name: 'As We May Think', type: 'website', url: 'https://example.com/awmt' });
  projects.recordUse(ctx, made.id, links.id, { wrote: true });
  const capture = createCapture({
    context: async () => ctx, projects,
    library: { lookupItem: async (_ctx, url) => ({ row: url === 'https://example.com/awmt' ? await ctx.libraryDb.get(PAGE) : null }) },
    search: { searchLibrary: async (_ctx, query, options) => ({ query, items: [{ id: PAGE, field: 'name' }], workspaces: [], options }) },
    folders: { listFolder: async (_ctx, id, rel) => ({ id, rel, entries: [] }) },
    zotero: { on: () => false, list: () => ({}) },
    changeDoc: async () => ({}), addLink: async () => ({}), reveal: () => true,
    placeNow: () => ({ projectId: made.id }),
  });
  const data = await capture.mentionData({ front: { kind: 'page', url: 'https://example.com/awmt', title: 'As We May Think - Google Chrome' } });
  const ids = data.library.map((r) => r.id);
  assert.ok(ids.includes(kept.id) && ids.includes(PAGE));
  assert.equal(ids.includes(gone.id), false, 'a note trashed from its last project is left out, as the document\'s menu leaves it out');
  assert.deepEqual(data.workspaces.map((w) => [w.name, w.above]), [['Links', []], ['Trails', []], ['Inner', ['Trails']]].sort((a, b) => (a[0] === 'Links' ? -1 : b[0] === 'Links' ? 1 : 0)), 'the one worked in last first, then the tree\'s order');
  assert.equal(data.workspaces.some((w) => w.id === inner.id), true);
  assert.deepEqual([data.pageRow && data.pageRow.id, data.page && data.page.input], [PAGE, ''], 'the page in front, held: first, its address not told');
  assert.equal(data.zotero, false);
  assert.deepEqual(Object.keys(data.library[0]).sort(), ['created', 'folder_path', 'id', 'last_edited', 'name', 'path', 'summary', 'tags', 'type', 'url']);
  const none = await capture.mentionData({ front: { kind: 'page', url: 'https://example.com/other', title: 'Other' } });
  assert.deepEqual([none.page, none.pageRow], [null, null], 'a page the library does not hold is not offered (⌘S saves it)');
  // the search the rows are ranked by is the document's, for the project today's note opens in
  const found = await capture.mentionSearch('  as we ');
  assert.deepEqual([found.query, found.options.projectId], ['as we', made.id]);
  assert.deepEqual(await capture.listFolder('zotero', ''), { error: 'Zotero is not connected' });
  assert.deepEqual(await capture.listFolder(PAGE, 'sub'), { id: PAGE, rel: 'sub', entries: [] });
});

test('a mention sent from the bar is written into today\'s note as the document writes it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-mentions-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const made = await projects.createProject(ctx, { name: 'Memex' });
  const trails = await projects.createWorkspace(ctx, made.id, { name: 'Trails' });
  const added = [];
  const capture = createCapture({
    context: async () => ctx, projects, library: { lookupItem: async () => ({ row: null }) }, search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text }; },
    addLink: async (input) => { added.push(input); return { row: null }; }, reveal: () => true, placeNow: () => ({ projectId: made.id }),
    now: () => new Date('2026-11-30T11:37:00Z'),
  });
  await capture.remember({ text: `Bush on @[example.com/trails](lib:0b0f6f0e-3c1d-4c56-9a51-6f0c8a1d2e3f) for @[Trails](ws:${trails.id})` });
  const note = fs.readFileSync(path.join(root, 'assets', 'daily', '11-30-2026.md'), 'utf8');
  assert.equal(note, `## 11:37 UTC\nBush on @[example.com/trails](lib:0b0f6f0e-3c1d-4c56-9a51-6f0c8a1d2e3f) for @[Trails](ws:${trails.id})\n`);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(added, [], 'a page mentioned is not saved again as a link typed');
});
