'use strict';

// What Chat names becomes a link (2026-11-22, cite.cjs linkNames). Hudson: "sometimes Bart will find something, but then
// it won't cite it. So then I have to search the name." Chat is shown the library by name and path, not by id, so an
// answer that found a note named it in bold and nothing could be clicked. After the citations are checked, a name the
// answer sets apart, or a longer name written plainly, becomes its mention. Fixtures are synthetic.

const test = require('node:test');
const assert = require('node:assert/strict');
const { linkNames, checkCitations } = require('../src/main/bart/cite.cjs');

const P = '/data/personal';
const library = [
  { id: 'n1', name: 'Notes from meeting with Andy', type: 'md', tags: ['note'], path: `${P}/Notes from meeting with Andy.md` },
  { id: 'w1', name: 'Andy Example', type: 'website', tags: [], url: 'https://example.org/andy' },
  { id: 'n2', name: 'Andy Example', type: 'md', tags: ['note'], path: `${P}/Andy Example.md` },
  { id: 'p1', name: 'TutorTrace', type: 'pdf', tags: ['paper'], path: '/data/assets/TutorTrace.pdf' },
  { id: 'd1', name: 'Draft', type: 'md', tags: ['note'], path: `${P}/Draft.md` },
  { id: 'd2', name: 'Draft', type: 'md', tags: ['note'], path: '/data/other/Draft.md' },
  { id: 'd3', name: 'Shared plan', type: 'md', tags: ['note'], path: '/data/a/Shared plan.md' },
  { id: 'd4', name: 'Shared plan', type: 'md', tags: ['note'], path: '/data/b/Shared plan.md' },
  { id: 'i1', name: 'Attachment one', type: 'image', path: `${P}/a.png` },
];
const workspaces = [{ id: 'ws1', name: 'Foresight weekend' }, { id: 'ws2', name: 'Journaling' }];
const link = (body, more = {}) => linkNames(body, { library, workspaces, projectDir: P, workspaceId: 'ws2', ...more });

test('a name set apart in bold, italics or quotes becomes its mention; the first time only', () => {
  assert.equal(link('It is in your note **Notes from meeting with Andy**: he wants a demo.'),
    'It is in your note @[Notes from meeting with Andy](lib:n1): he wants a demo.');
  assert.equal(link('See **TutorTrace** and *Foresight weekend*.'), 'See @[TutorTrace](lib:p1) and @[Foresight weekend](ws:ws1).');
  assert.equal(link('Read *TutorTrace* first.'), 'Read *TutorTrace* first.', 'one word in italics is emphasis');
  assert.equal(link('Read "TutorTrace" first.'), 'Read @[TutorTrace](lib:p1) first.');
  assert.equal(link('In “Notes from meeting with Andy.md” and again **Notes from meeting with Andy**.'),
    'In @[Notes from meeting with Andy](lib:n1) and again **Notes from meeting with Andy**.', 'its file name too; once');
  assert.equal(link('**notes FROM meeting with andy**'), '@[Notes from meeting with Andy](lib:n1)', 'in any case; the name as the library has it');
});

test('a longer name written plainly is linked; a short or common one is not', () => {
  assert.equal(link('Your notes from meeting with Andy say he wants a demo.'), 'Your @[Notes from meeting with Andy](lib:n1) say he wants a demo.');
  assert.equal(link('Read TutorTrace and the Draft first.'), 'Read TutorTrace and the Draft first.', 'one word: only when set apart');
});

test('one name, several rows: this project\'s, then a note; else left alone', () => {
  assert.equal(link('**Andy Example**'), '@[Andy Example](lib:n2)', 'the note in this project before the page');
  assert.equal(link('**Draft**'), '@[Draft](lib:d1)', 'this project\'s');
  assert.equal(link('**Shared plan**'), '**Shared plan**', 'two notes elsewhere: which one cannot be told');
});

test('never inside a link, a citation, a mention, code, math, an answer line or a fenced block', () => {
  const untouched = [
    '[**TutorTrace** p. 6](/data/assets/TutorTrace.pdf#find=x&cite=source)',
    '[TutorTrace](https://example.org/tt)',
    '@[TutorTrace](lib:p1) again',
    '`**TutorTrace**` in code',
    '$**TutorTrace**$',
    'bart> **TutorTrace**',
    '```\n**TutorTrace**\n```',
  ];
  for (const body of untouched) assert.equal(link(body), body, body);
  assert.equal(link('**Journaling**'), '**Journaling**', 'the workspace asked from is not mentioned in its own answer');
  assert.equal(link('**Foresight weekend**', { workspaces: null }), '**Foresight weekend**', 'outside a project no workspace is mentioned');
  assert.equal(link('**Attachment one**'), '**Attachment one**', 'never a picture');
  assert.equal(link('**Nothing by this name**'), '**Nothing by this name**');
});

test('checkCitations links names whether or not the answer has citations; with no library, nothing changes', async () => {
  const body = 'It is in **Notes from meeting with Andy**.';
  assert.equal((await checkCitations(body, { library })).body, 'It is in @[Notes from meeting with Andy](lib:n1).');
  assert.deepEqual(await checkCitations(body, { library: [] }), { body, kept: [], dropped: [] });
  const cited = 'He wants a demo [You · Oct 1](/nowhere/x.md#find=a%20demo&cite=you). See **TutorTrace**.';
  const checked = await checkCitations(cited, { library, readText: () => null });
  assert.equal(checked.body, 'He wants a demo. See @[TutorTrace](lib:p1).', 'a citation that cannot be checked goes; the name stays a link');
});
