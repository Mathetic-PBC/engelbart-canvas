'use strict';
// A highlight's form as Curius's extension finds it on a page (2026-12-11, page-preload.cjs curiusForm), checked against
// the extension's own anchor search, copied here from its content script (0.3.18, content-scripts/content.js: T, w and he,
// renamed). Hudson, Dec 1: "Some also move or don't go to curious." The extension draws a highlight only where its rawText
// is in the page's text nodes joined as they are; Engelbart sent its spaced-out words, which a line break in the page's
// source keeps from being found.
const test = require('node:test');
const assert = require('node:assert/strict');
const PAGE = require('../src/main/browser/page-preload.cjs');
const { curiusForm, CURIUS_MIN, theirsPaint } = PAGE;
const { highlightOf, rawOf } = require('../src/main/curius/curius.cjs');

// --- the extension's (its names: w, he, T) -----------------------------------------------------------------------------
function occurrences(needle, hay) { const n = needle.length; if (n === 0) return []; const out = []; for (let r = 0, i; (i = hay.indexOf(needle, r)) > -1;) { out.push(i); r = i + n; } return out; }
function editDistance(e, t) {
  if (e.length === 0) return t.length; if (t.length === 0) return e.length;
  const n = []; for (let r = 0; r <= t.length; r++) n[r] = [r]; for (let i = 0; i <= e.length; i++) n[0][i] = i;
  for (let r = 1; r <= t.length; r++) for (let i = 1; i <= e.length; i++) n[r][i] = t.charAt(r - 1) === e.charAt(i - 1) ? n[r - 1][i - 1] : Math.min(n[r - 1][i - 1] + 1, Math.min(n[r][i - 1] + 1, n[r - 1][i] + 1));
  return n[t.length][e.length];
}
function extensionFinds(page, rawText, before, after) {
  const i = page.indexOf(before + rawText + after);
  if (i !== -1) return page.indexOf(before + rawText + after) + before.length;
  const all = occurrences(rawText, page);
  if (all.length === 0) return -1; // the extension throws here: the highlight is not drawn
  let best = -1, at = -1;
  for (const a of all) {
    const c = a + rawText.length, l = page.slice(Math.max(0, a - before.length), a), u = page.slice(c, Math.min(page.length, c + after.length));
    const f = before.length + after.length - (editDistance(l, before) + editDistance(u, after));
    if (f > best) { best = f; at = a; }
  }
  return at;
}
// -----------------------------------------------------------------------------------------------------------------------

// A page's text nodes as a hand-written page gives them: its source wrapped, so a paragraph's text has line breaks and
// indentation the reader never sees, and the same short phrase more than once.
const TEXTS = [
  '\n  ',
  'Notes on taste',
  '\n  ',
  '\n    The first thing to say about taste is that it can be learned.\n    It is not fixed at birth, and the people who have it\n    worked for it.\n  ',
  '\n  ',
  'it can be learned',
  ' — and the second: ',
  'it can be learned',
  ' quickly, if the work is right.\n',
];
const page = TEXTS.join('');

test('a highlight over a line break in the source: Curius is sent the page\'s own words, and its extension finds them where they are', () => {
  // "it can be learned. It is not fixed" as the reader selects it, from the third node
  const node = TEXTS[3], from = node.indexOf('it can be learned'), to = node.indexOf('not fixed') + 'not fixed'.length;
  const form = curiusForm(TEXTS, 3, from, 3, to);
  assert.equal(form.rawText, 'it can be learned.\n    It is not fixed');
  assert.ok(form.contextBefore.length > CURIUS_MIN && form.contextAfter.length > CURIUS_MIN, 'more than fifteen letters each side');
  const whole = form.contextBefore + form.rawText + form.contextAfter;
  assert.equal(page.split(whole).length - 1, 1, 'one of a kind in the page');
  const where = page.indexOf(node) + from;
  assert.equal(extensionFinds(page, form.rawText, form.contextBefore, form.contextAfter), where);
  // the words as Engelbart keeps them, as they were sent before: the extension cannot find them at all
  const spaced = 'it can be learned. It is not fixed';
  assert.equal(extensionFinds(page, spaced, 'about taste is that ', ' at birth, and the'), -1);
});

test('a phrase the page has three times: the context grows until it is the one meant, and that is the one the extension finds', () => {
  const second = page.indexOf('it can be learned', page.indexOf('it can be learned') + 1);
  assert.equal(page.slice(second, second + 17), 'it can be learned');
  const form = curiusForm(TEXTS, 5, 0, 5, TEXTS[5].length); // the heading-like node: its whole text
  assert.equal(form.rawText, 'it can be learned');
  assert.equal(page.split(form.contextBefore + form.rawText + form.contextAfter).length - 1, 1);
  assert.equal(extensionFinds(page, form.rawText, form.contextBefore, form.contextAfter), page.indexOf(TEXTS[5], page.indexOf(TEXTS[4], page.indexOf(TEXTS[3]) + 1)));
  const third = curiusForm(TEXTS, 7, 0, 7, TEXTS[7].length);
  assert.notEqual(extensionFinds(page, third.rawText, third.contextBefore, third.contextAfter), extensionFinds(page, form.rawText, form.contextBefore, form.contextAfter), 'the third is told from the second');
});

test('across nodes, at the start of the page, and a carriage return taken as the extension takes it', () => {
  const form = curiusForm(TEXTS, 5, 3, 6, 5); // "can be learned — an"
  assert.equal(form.rawText, 'can be learned — an');
  const start = curiusForm(['Hello\r\nworld, and more text after it to grow into here.'], 0, 0, 0, 12);
  assert.equal(start.rawText, 'Hello\n\nworld', 'a carriage return becomes a line feed, as Se does');
  assert.equal(start.contextBefore, '', 'nothing before the first letter of the page');
  assert.ok(start.contextAfter.length > CURIUS_MIN);
  assert.equal(curiusForm(TEXTS, 3, 0, 3, 3), null, 'only spaces: nothing');
  assert.equal(curiusForm(TEXTS, 4, 0, 2, 1), null, 'an end before its start: nothing');
});

test('what goes to Curius: the page\'s form when the mark has it, its spaced words when it is from before', () => {
  const mark = { id: 'm', quote: { exact: 'it can be learned. It is not fixed', prefix: 'about taste is that ', suffix: ' at birth' } };
  assert.deepEqual(highlightOf(mark), { text: mark.quote.exact, rawText: mark.quote.exact, contextBefore: 'about taste is that ', contextAfter: ' at birth' });
  const curius = { rawText: 'it can be learned.\n    It is not fixed', contextBefore: 'about taste is that ', contextAfter: ' at birth, and th' };
  assert.deepEqual(highlightOf({ ...mark, curius }), { text: mark.quote.exact, ...curius });
  assert.equal(rawOf({ ...mark, curius: { ...curius, rawText: '  ' } }), null);
  assert.equal(rawOf({ ...mark, curius: 'x' }), null);
});

test('other people\'s Curius highlights have a paint of their own, a dotted line on either ground; the person\'s own styles are untouched', () => {
  const { MARK_CSS } = require('../src/main/browser/views.cjs');
  assert.equal(theirsPaint('light'), 'engelbart-curius-light');
  assert.equal(theirsPaint('dark'), 'engelbart-curius-dark');
  assert.equal(theirsPaint(undefined), 'engelbart-curius-light');
  for (const ground of ['light', 'dark']) assert.match(MARK_CSS, new RegExp(`::highlight\\(engelbart-curius-${ground}\\)\\{[^}]*text-decoration-style:dotted`));
  assert.doesNotMatch(MARK_CSS.replace(/::highlight\(engelbart-curius-(light|dark)\)\{[^}]*\}/g, ''), /dotted/, 'no style of the person\'s own is dotted');
});
