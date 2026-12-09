'use strict';

// Footnotes in the middle canvas (2026-11-30, Hudson: "add support for footnotes using cmd option f and normal md footnote
// formatting in main canvas"): Markdown's `[^1]` references and `[^1]: text` definitions read and drawn
// (src/renderer/model/doc.js), and what ⌘⌥F writes and where a click goes (src/renderer/model/footnote.js). The real
// editor with real keys is scripts/smoke-footnotes.cjs.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const doc = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/doc.js')).href);
const foot = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/footnote.js')).href);

test('a definition is a line of its own; a reference is a token of the line it stands in', async () => {
  const { parseLine, parseLines, INLINE, lineText, sameLine, isDrawn } = await doc();
  assert.deepEqual(parseLine('[^1]: The source.'), { type: 'fndef', label: '1', text: 'The source.' });
  assert.deepEqual(parseLine('[^note-2]:tight'), { type: 'fndef', label: 'note-2', text: 'tight' }, 'a label is any run without a space or ]');
  assert.deepEqual(parseLine('[^1]: '), { type: 'fndef', label: '1', text: '' });
  assert.equal(parseLine('  [^1]: set in').type, 'p', 'only at the start of a line');
  assert.equal(parseLine('[^a b]: x').type, 'p', 'no space in a label');
  assert.equal(parseLine('[^]: x').type, 'p');
  assert.equal(parseLine('- [^1]: in a bullet').type, 'list');
  assert.ok(isDrawn('fndef'), 'its number is drawn, not typed: the caret moves through its words');
  const p = parseLine('[^3]: words');
  assert.equal(lineText(p, '[^3]: words'), 'words');
  assert.equal(sameLine(p, 'other words'), '[^3]: other words', 'edited, it keeps its label');
  assert.deepEqual('A claim[^1] and [a link](https://x.org) then [^n2].'.split(INLINE).filter(Boolean), ['A claim', '[^1]', ' and ', '[a link](https://x.org)', ' then ', '[^n2]', '.']);
  assert.deepEqual('[^1](https://x.org)'.split(INLINE).filter(Boolean), ['[^1](https://x.org)'], 'a link whose title starts with ^ stays a link');
  assert.deepEqual('[^1 2] and [^]'.split(INLINE).filter(Boolean), ['[^1 2] and [^]'], 'not references');
  // in code it is code
  const ps = parseLines(['```', '[^1]: not a footnote', '```']);
  assert.equal(ps[1].type, 'code');
});

test('a reference is drawn as its label, raised; grey when the note has no definition for it', async () => {
  const { inlineHtml, tokShown, rawOffset } = await doc();
  const html = inlineHtml('A claim[^1] here');
  assert.match(html, /A claim<sup data-fnref="1"[^>]*color:#0070f3[^>]*>1<\/sup> here/);
  assert.match(inlineHtml('x[^7]', { footDefined: () => false }), /<sup data-fnref="7"[^>]*color:#8f8f8f/);
  assert.match(inlineHtml('x[^7]', { footDefined: () => true }), /color:#0070f3/);
  assert.deepEqual(tokShown('[^12]'), { shown: '12', pre: 2 });
  // what a rendered line shows is `ab12cd`: a click after the 12 lands after the `]`, as after a mention (MATH-56)
  const p = { type: 'p', text: 'ab[^12]cd' };
  assert.equal(rawOffset(p, 2, p.text), 2, 'before it');
  assert.equal(rawOffset(p, 4, p.text), 7, 'after it, past the ]');
  assert.equal(rawOffset(p, 5, p.text), 8);
  assert.equal(rawOffset(p, 3, p.text), 5, 'inside its label');
});

test('a copy keeps the footnote as written; the HTML beside it raises the number', async () => {
  const { selectionMarkdown, selectionHtml } = await doc();
  const lines = ['A claim[^1] here.', '', '[^1]: The source.'];
  assert.equal(selectionMarkdown(lines, { line: 0, offset: 0 }, { line: 2, offset: 11 }), 'A claim[^1] here.\n\n[^1]: The source.');
  assert.equal(selectionHtml('A claim[^1].\n[^1]: The source.'), 'A claim<sup>1</sup>.<br><sup>1</sup> The source.');
});

test('⌘⌥F: the next number at the caret, its definition at the end after a blank line, the caret in it', async () => {
  const { insertFootnote } = await foot();
  const r = insertFootnote(['Title', 'some words here', ''], { line: 1, offset: 4 });
  assert.deepEqual(r.lines, ['Title', 'some[^1] words here', '', '[^1]: ']);
  assert.equal(r.label, '1');
  assert.deepEqual(r.ref, { line: 1, offset: 8 });
  assert.deepEqual(r.def, { line: 3, offset: 0 });
  // the second goes after the first definition, wherever in the note its reference is
  const lines = r.lines.map((l, i) => (i === 3 ? '[^1]: First.' : l));
  const r2 = insertFootnote(lines, { line: 0, offset: 5 });
  assert.deepEqual(r2.lines, ['Title[^2]', 'some[^1] words here', '', '[^1]: First.', '[^2]: ']);
  assert.deepEqual(r2.def, { line: 4, offset: 0 });
  // a note ending with no empty line gets one before the definitions; trailing empty lines stay after them
  assert.deepEqual(insertFootnote(['only line'], { line: 0, offset: 9 }).lines, ['only line[^1]', '', '[^1]: ']);
  assert.deepEqual(insertFootnote(['a', '', '[^1]: x', '', ''], { line: 0, offset: 1 }).lines, ['a[^2]', '', '[^1]: x', '[^2]: ', '', '']);
  // after text that comes after the definitions, a new run starts after a blank line
  assert.deepEqual(insertFootnote(['a[^1]', '', '[^1]: x', 'more'], { line: 3, offset: 4 }).lines, ['a[^1]', '', '[^1]: x', 'more[^2]', '', '[^2]: ']);
});

test('⌘⌥F numbering: one more than the highest number used; a deleted reference\'s number is not handed out again', async () => {
  const { insertFootnote, nextFootLabel } = await foot();
  assert.equal(nextFootLabel(['no footnotes']), '1');
  assert.equal(nextFootLabel(['a[^1] b[^3]', '[^1]: x', '[^3]: y']), '4', 'a gap is not filled');
  assert.equal(nextFootLabel(['a', '', '[^2]: its reference was deleted']), '3', 'an orphaned definition keeps its number');
  assert.equal(nextFootLabel(['a[^note]', '[^note]: x']), '1', 'words as labels are not numbers');
  assert.equal(nextFootLabel(['```', 'x[^9]', '```', 'y']), '1', 'code is left out');
  assert.equal(insertFootnote(['a[^1] b[^3]', '', '[^1]: x', '[^3]: y'], { line: 0, offset: 0 }).label, '4');
});

test('⌘⌥F writes nothing into a question, an answer, code, a picture or a definition; a caret inside markup puts it after', async () => {
  const { insertFootnote } = await foot();
  for (const line of ['@bart what is this', 'bart> an answer line', 'bart~> abc', '![x](img:abc)', '[^1]: a footnote']) {
    assert.equal(insertFootnote([line, ''], { line: 0, offset: 2 }), null, line);
  }
  assert.equal(insertFootnote(['```', 'code', '```'], { line: 1, offset: 2 }), null, 'code');
  assert.equal(insertFootnote(['```', 'code', '```'], { line: 0, offset: 2 }), null, 'a fence');
  assert.deepEqual(insertFootnote(['see [the page](https://x.org) now'], { line: 0, offset: 8 }).lines[0], 'see [the page](https://x.org)[^1] now');
  assert.deepEqual(insertFootnote(['**bold** x'], { line: 0, offset: 3 }).lines[0], '**bold**[^1] x');
  // the kinds of line that keep what they draw: a bullet keeps its mark, a heading its #s, a paragraph set in its steps
  assert.equal(insertFootnote(['- a row'], { line: 0, offset: 5 }).lines[0], '- a row[^1]');
  assert.equal(insertFootnote(['## Head'], { line: 0, offset: 7 }).lines[0], '## Head[^1]');
  assert.equal(insertFootnote(['  set in'], { line: 0, offset: 6 }).lines[0], '  set in[^1]');
});

test('a click on a reference goes to the end of its definition; a definition\'s number back after its reference', async () => {
  const { definitionAt, referenceAt, footnotes } = await foot();
  const lines = ['bart> an answer[^1]', 'Claim[^1] and[^2].', '', '[^1]: First.', '[^2]: Second.', '[^3]: Orphan.'];
  assert.deepEqual(definitionAt(lines, '1'), { line: 3, offset: 6 });
  assert.equal(definitionAt(lines, '9'), null);
  assert.deepEqual(referenceAt(lines, '1', (j) => j === 0), { line: 1, offset: 9 }, 'the person\'s own line before an answer\'s');
  assert.deepEqual(referenceAt(lines, '2'), { line: 1, offset: 17 });
  assert.equal(referenceAt(lines, '3'), null, 'an orphaned definition goes nowhere');
  const f = footnotes(lines);
  assert.deepEqual([...f.defs.keys()], ['1', '2', '3']);
  assert.deepEqual([...f.refs.keys()], ['1', '2']);
});
