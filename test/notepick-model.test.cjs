'use strict';

// The + beside the document's tabs: find a note anywhere in the library, or make one (2026-09-25).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/notepick.js')).href);

const note = (id, name, last_edited) => ({ id, name, type: 'md', tags: ['note'], last_edited });
const library = [
  note('a', 'Middle Canvas (Workspace or Notes)', '2026-09-20T10:00:00Z'),
  note('b', 'Tabs', '2026-09-25T10:00:00Z'),
  note('c', 'Canvas ideas', '2026-09-24T10:00:00Z'),
  { id: 'p', name: 'Canvas paper', type: 'pdf', tags: ['paper'] },
  ...Array.from({ length: 10 }, (_, i) => note(`old${i}`, `Old ${i}`, `2026-01-0${(i % 9) + 1}T00:00:00Z`)),
];

test('empty: New note first, then the notes written in last, eight of them', async () => {
  const { notePickRows, NOTE_PICK_RECENT } = await load();
  const rows = notePickRows({ query: '', library });
  assert.equal(rows[0].kind, 'new');
  assert.equal(rows[0].name, '');
  assert.deepEqual(rows.slice(1, 4).map((row) => row.key), ['b', 'c', 'a']);
  assert.equal(rows.length, 1 + NOTE_PICK_RECENT);
});

test('typed: only notes, from the whole library, every word matched, names that start with it first; New note last, named as typed', async () => {
  const { notePickRows } = await load();
  const rows = notePickRows({ query: 'canvas', library });
  assert.deepEqual(rows.map((row) => row.key), ['c', 'a', 'new']); // "Canvas ideas" starts with it; the pdf is not a note
  assert.equal(rows.at(-1).name, 'canvas');
  assert.deepEqual(notePickRows({ query: 'canvas notes', library }).map((row) => row.key), ['a', 'new']);
  assert.deepEqual(notePickRows({ query: 'zzz', library }).map((row) => row.kind), ['new']);
});

test('tags: open in a tab, else in this workspace', async () => {
  const { notePickRows } = await load();
  const rows = notePickRows({ query: 'canvas', library, openIds: ['a'], inRail: (id) => id === 'c' });
  assert.deepEqual(rows.filter((row) => row.kind === 'note').map((row) => row.tag), ['here', 'open']);
});

// ⌘T in the middle canvas (2026-12-11; Hudson, 2026-12-01: "add cmd t support for middle canvas so i can bring up closed
// notes"): the notes closed in the project, newest first, kept by model/closed-notes.js.
const closedModel = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/closed-notes.js')).href);

test('closed notes: newest first, once each, twenty at most, per project', async () => {
  const { noteClosed, closedNotes, forgetClosed, CLOSED_KEEP } = await closedModel();
  forgetClosed();
  noteClosed('p1', { id: 'a', title: 'A' }); noteClosed('p1', { id: 'b', title: 'B' }); noteClosed('p2', { id: 'c', title: 'C' });
  assert.deepEqual(closedNotes('p1').map((n) => n.id), ['b', 'a']);
  assert.deepEqual(closedNotes('p2').map((n) => n.id), ['c'], 'each project its own');
  noteClosed('p1', { id: 'a', title: 'A' });
  assert.deepEqual(closedNotes('p1').map((n) => n.id), ['a', 'b'], 'closed again: first, not twice');
  for (let i = 0; i < 30; i++) noteClosed('p3', { id: `n${i}`, title: `N${i}` });
  assert.equal(closedNotes('p3').length, CLOSED_KEEP);
  assert.equal(CLOSED_KEEP, 20);
  assert.equal(closedNotes('p3')[0].id, 'n29');
  noteClosed('p1', null); noteClosed(null, { id: 'x' });
  assert.deepEqual(closedNotes('p1').map((n) => n.id), ['a', 'b'], 'nothing to keep: nothing kept');
  assert.deepEqual(closedNotes('none'), []);
  forgetClosed();
});

test('⌘T\'s rows: the closed notes first, the last closed picked by Enter, New note after; typed, the search as ever; none left, the +\'s list', async () => {
  const { notePickRows } = await load();
  const closed = [{ id: 'c', title: 'Canvas ideas' }, { id: 'gone', title: 'Deleted' }, { id: 'a', title: 'Middle' }, { id: 'b', title: 'Tabs' }];
  const rows = notePickRows({ query: '', library, openIds: ['b'], closed });
  assert.deepEqual(rows.map((row) => row.key), ['c', 'a', 'new'], 'newest first; a deleted note and one open again left out');
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.name, row.tag]), [['Canvas ideas', 'closed'], ['Middle Canvas (Workspace or Notes)', 'closed']], 'named as the library has them now');
  assert.equal(rows[0].row, library[2]);
  assert.deepEqual(notePickRows({ query: 'canvas', library, closed }).map((row) => row.key), ['c', 'a', 'new'], 'typed: the search over the library');
  const none = notePickRows({ query: '', library, openIds: ['a', 'b', 'c'], closed });
  assert.equal(none[0].kind, 'new', 'all open again: the +\'s list');
  assert.deepEqual(notePickRows({ query: '', library, closed: [] }).map((r) => r.key), notePickRows({ query: '', library }).map((r) => r.key));
});
