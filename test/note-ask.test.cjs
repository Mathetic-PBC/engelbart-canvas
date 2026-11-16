'use strict';
// Where a note asks an agent (src/shared/note-ask.cjs; 2026-11-15: anywhere in the note, not its start alone), and the
// web page's own copy of the rule (page-preload.cjs askOf), which must give the same answers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { noteAsk } = require('../src/shared/note-ask.cjs');
const PAGE = require('../src/main/browser/page-preload.cjs');

const NOTES = [
  '@bart why?', ' @Bart  why? ', '@bart', '@create a diagram', 'plain', '', null, '@barty', 'me@bart.com is not asked', 'see @bart why',
  'alas, the question is how can extreme inertia be used to our benefit...\n\n@bart are there any essays sort of connecting this point with borrowed principles of physics?',
  'my own thought\n@create a table of these\nwith two columns', 'first @bart one @create two', 'see @[my @bart notes](lib:ab-1) for more', 'see @[my @bart notes](lib:ab-1) then\n@bart what is it',
  'a\n@bart', 'tab\t@bart q', '@bart: no', '(@bart) no',
];

test('a note asks at its first @bart or @create, wherever it is; what is before it is the note, what follows the question', () => {
  assert.deepEqual(noteAsk('@bart why?'), { start: 0, end: 5, token: '@bart', agent: 'bart', before: '', question: 'why?' });
  const inline = noteAsk(NOTES[10]);
  assert.equal(inline.agent, 'bart');
  assert.equal(inline.before, 'alas, the question is how can extreme inertia be used to our benefit...\n\n');
  assert.equal(inline.question, 'are there any essays sort of connecting this point with borrowed principles of physics?');
  assert.deepEqual([noteAsk('see @bart why').before, noteAsk('see @bart why').question], ['see ', 'why'], 'in the middle of a line too');
  assert.equal(noteAsk('my own thought\n@create a table of these\nwith two columns').question, 'a table of these\nwith two columns', 'the lines after it are the question\'s');
  assert.equal(noteAsk('first @bart one @create two').agent, 'bart', 'the first one asks; a later name is words of the question');
  assert.equal(noteAsk('first @bart one @create two').question, 'one @create two');
  assert.equal(noteAsk(' @Bart  why? ').token, '@Bart', 'as typed');
  assert.equal(noteAsk('a\n@bart').question, '', 'nothing asked yet');
  for (const none of ['plain', '', null, undefined, '@barty', 'me@bart.com is not asked', '@bart: no', '(@bart) no', 'see @[my @bart notes](lib:ab-1) for more']) assert.equal(noteAsk(none), null, String(none));
  assert.equal(noteAsk('see @[my @bart notes](lib:ab-1) then\n@bart what is it').question, 'what is it', 'a name inside a library mention is passed over');
});

test('the web page\'s own copy of the rule answers as the shared one does', () => {
  for (const note of NOTES) assert.deepEqual(PAGE.askOf(note), noteAsk(note), JSON.stringify(note));
});
