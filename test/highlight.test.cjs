'use strict';

// Highlights in a note (src/renderer/model/doc.js HIGHLIGHT_RE and inlineHtml, src/renderer/model/highlight.js
// toggleHighlight; 2026-12-11; Hudson, 2026-11-28: "Highlights on the middle canvas aren't saved. Fix."). Obsidian's
// `==text==` in the note's own Markdown, drawn as a band; ⌘⇧H toggles one over a selection.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = (file) => import(pathToFileURL(path.join(__dirname, '../src/renderer/model', file)).href);
const at = (line, offset) => ({ line, offset });

test('==text== is one token, drawn as a mark without its ==; not in code, math, or around spaces', async () => {
  const { INLINE, inlineHtml, tokShown, highlightOf, rawOffset, parseLine } = await load('doc.js');
  const split = (t) => t.split(INLINE).filter(Boolean);
  assert.deepEqual(split('a ==b c== d'), ['a ', '==b c==', ' d']);
  assert.deepEqual(split('if a == b and c == d'), ['if a == b and c == d'], 'a comparison is not a highlight');
  assert.deepEqual(split('===='), ['====']);
  assert.deepEqual(split('`x ==y== z`'), ['`x ==y== z`'], 'inline code keeps its ==');
  assert.deepEqual(split('$a==b$ and ==c=='), ['$a==b$', ' and ', '==c==']);
  assert.equal(highlightOf('==see [Bush](https://a.org/?q=1)=='), 'see [Bush](https://a.org/?q=1)', 'a link with an = inside');
  const html = inlineHtml('one ==two **three**== four');
  assert.match(html, /^one <mark data-highlight="1" style="[^"]*background:#fff0a6[^"]*"><strong[^>]*>three<\/strong>|^one <mark data-highlight="1"[^>]*>two <strong/);
  assert.doesNotMatch(html, /==/);
  assert.match(inlineHtml('`a ==b==`'), /<code[^>]*>a ==b==<\/code>/);
  assert.deepEqual(tokShown('==two **three**=='), { shown: 'two three', pre: 2 });
  // a click on the drawn line maps past the hidden ==: "one two" shown, offset 5 ("t|wo") is source offset 7
  assert.equal(rawOffset(parseLine('one ==two== x'), 5, 'one ==two== x'), 7);
});

test('⌘⇧H within one line highlights the words selected, and again takes the highlight off', async () => {
  const { toggleHighlight } = await load('highlight.js');
  const on = toggleHighlight(['The plan is local first.'], at(0, 12), at(0, 23));
  assert.deepEqual(on.lines, ['The plan is ==local first==.']);
  assert.deepEqual(on.caret, { line: 0, sel: [14, 25] });
  assert.equal(on.on, true);
  const off = toggleHighlight(on.lines, at(0, 14), at(0, 25));
  assert.deepEqual(off.lines, ['The plan is local first.']);
  assert.equal(off.on, false);
  // a part of it selected takes the whole highlight off
  assert.deepEqual(toggleHighlight(['a ==bcd== e'], at(0, 5), at(0, 6)).lines, ['a bcd e']);
});

test('spaces at the ends stay outside, a token cut by the selection is taken whole, touching highlights become one', async () => {
  const { toggleHighlight } = await load('highlight.js');
  assert.deepEqual(toggleHighlight(['say  hello  now'], at(0, 3), at(0, 12)).lines, ['say  ==hello==  now']);
  assert.deepEqual(toggleHighlight(['read [the report](https://e.org) today'], at(0, 0), at(0, 8)).lines, ['==read [the report](https://e.org)== today']);
  assert.deepEqual(toggleHighlight(['==one== two ==three== four'], at(0, 2), at(0, 16)).lines, ['==one two three== four']);
  assert.equal(toggleHighlight(['   '], at(0, 0), at(0, 3)), null);
  assert.equal(toggleHighlight(['a == b'], at(0, 0), at(0, 6)), null, 'words holding == are left as they are');
});

test('across lines each line is highlighted on its own; marks, code, questions and closing lines are left alone', async () => {
  const { toggleHighlight } = await load('highlight.js');
  const { parseLines } = await load('doc.js');
  const lines = [
    '# Principles',
    '- the human selects',
    '> a quote here',
    '```',
    'code == here',
    '```',
    '@bart Do you like section 3?',
    'bart> ## Order',
    'bart> - **Scorecard.** Ink & Switch grades tools.',
    'bart>',
    'bart> *Chat · Opus · xhigh · 40 s*',
    'last words',
  ];
  const r = toggleHighlight(lines, at(0, 0), at(11, 4));
  assert.deepEqual(r.lines, [
    '# ==Principles==',
    '- ==the human selects==',
    '> ==a quote here==',
    '```',
    'code == here',
    '```',
    '@bart Do you like section 3?',
    'bart> ## ==Order==',
    'bart> - ==**Scorecard.** Ink & Switch grades tools.==',
    'bart>',
    'bart> *Chat · Opus · xhigh · 40 s*',
    '==last== words',
  ]);
  // every line keeps its kind
  assert.deepEqual(parseLines(r.lines).map((p) => p.type), parseLines(lines).map((p) => p.type));
  assert.deepEqual(r.caret, { line: 11, offset: 8 });
  // the same selection again: all inside highlights, all taken off
  const back = toggleHighlight(r.lines, at(0, 0), at(11, 8));
  assert.deepEqual(back.lines, lines);
});

test('a footnote inside a highlight is still a footnote; a copy keeps the highlight', async () => {
  const { renumberFootnotes, footnotes } = await load('footnote.js');
  const { selectionMarkdown } = await load('doc.js');
  const lines = ['first[^7] and ==as Bush says[^3]==.', '', '[^3]: Bush.', '[^7]: First.'];
  assert.deepEqual([...footnotes(lines).refs.keys()], ['7', '3']);
  assert.deepEqual(renumberFootnotes(lines).lines, ['first[^1] and ==as Bush says[^2]==.', '', '[^1]: First.', '[^2]: Bush.']);
  assert.equal(selectionMarkdown(['a ==bc d== e'], at(0, 0), at(0, 12)), 'a ==bc d== e');
});
