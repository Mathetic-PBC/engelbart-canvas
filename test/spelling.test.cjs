'use strict';

// Spellcheck per note (model/spelling.js, 2026-12-07): which words are read, the guess Accept all takes, what is marked
// not to be checked, where a right-click's guess goes, and the per-note switch.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/spelling.js')).href);

test('words: prose words, not numbers, single letters, addresses, paths, handles or tags', async () => {
  const { wordsOf } = await load();
  const words = (s) => wordsOf(s).map((w) => w.word);
  assert.deepEqual(words("Teh quick brown fox's tail"), ['Teh', 'quick', 'brown', "fox's", 'tail']);
  assert.deepEqual(words('see example.com and a/b/c or @someone #tag v2 x_y I'), ['see', 'and', 'or']);
  assert.deepEqual(words('well-known'), ['well', 'known']);
  const [w] = wordsOf('  recieve it');
  assert.equal(w.from, 2); assert.equal(w.to, 9);
});

test('best guess: nearest by edits, same first letter, one word, the Mac\'s order last; case kept', async () => {
  const { bestGuess } = await load();
  assert.equal(bestGuess('adressing', ['dressing', 'addressing', 'a dressing', 'a-dressing']), 'addressing');
  assert.equal(bestGuess('esspecially', ['especially']), 'especially');
  assert.equal(bestGuess('Becasuse', ['because']), 'Because');
  assert.equal(bestGuess('RECIEVE', ['receive', 'relieve']), 'RECEIVE');
  assert.equal(bestGuess('recieve', ['receive', 'relieve']), 'receive');
  assert.equal(bestGuess('qzx', []), null);
  assert.equal(bestGuess('abc', ['xylophone']), null); // nothing near enough
});

test('marks: whole lines, and inside a line its code, links, footnote marks, mentions, math and agent names', async () => {
  const { spellMarked, unchecked } = await load();
  assert.equal(spellMarked('<div data-line="3"><span class="t">x</span></div>', true), '<div spellcheck="false" data-line="3"><span class="t">x</span></div>');
  const html = '<div data-line="1"><span class="t">teh <code style="a">npmx</code> <a href="u" data-link="1">Linkk</a><sup data-fnref="1">1</sup> <span data-mention="Ann" data-ws="w">@Ann</span> <span data-math="1">x</span> <span style="color:#0070f3;font-weight:500">@bart</span> <abbr>ok</abbr></span></div>';
  const out = spellMarked(html);
  assert.match(out, /<code spellcheck="false" style/);
  assert.match(out, /<a spellcheck="false" href/);
  assert.match(out, /<sup spellcheck="false" data-fnref/);
  assert.match(out, /<span spellcheck="false" data-mention=/);
  assert.match(out, /<span spellcheck="false" data-math=/);
  assert.match(out, /<span spellcheck="false" style="color:#0070f3;font-weight:500">@bart/);
  assert.match(out, /<abbr>ok/);
  assert.match(out, /^<div data-line="1"><span class="t">teh /);
  assert.equal(unchecked('[Title](https://x.y)'), true);
  assert.equal(unchecked('`code`'), true);
  assert.equal(unchecked('@[Ann](ws:abc)'), true);
  assert.equal(unchecked('https://example.com/a'), true);
  assert.equal(unchecked('**bold words**'), false);
  assert.equal(unchecked('*it*'), false);
  assert.equal(unchecked('plain words here'), false);
});

test('a guess goes to the occurrence nearest the caret, as a whole word; fixes go in right to left', async () => {
  const { wordNear, withFixes } = await load();
  assert.equal(wordNear('teh cat and teh dog', 'teh', 14), 12);
  assert.equal(wordNear('teh cat and teh dog', 'teh', 1), 0);
  assert.equal(wordNear('tehran teh', 'teh', 0), 7); // not inside another word
  assert.equal(wordNear('nothing here', 'teh', 0), -1);
  assert.equal(withFixes('teh cat recieve', [{ from: 0, to: 3, fix: 'the' }, { from: 8, to: 15, fix: 'receive' }]), 'the cat receive');
});

test('per note: on for one note only, kept, and a project note is its project\'s', async () => {
  const { spellOn, setSpellOn, spellKeyOf, subscribeSpelling, spellingVersion } = await load();
  let heard = 0;
  const off = subscribeSpelling(() => { heard += 1; });
  const v = spellingVersion();
  setSpellOn('note:a', true);
  assert.equal(spellOn('note:a'), true);
  assert.equal(spellOn('note:b'), false);
  assert.deepEqual(JSON.parse(store.get('engelbart.spellcheck')), ['note:a']);
  setSpellOn('note:a', true); // no change, no news
  assert.equal(heard, 1); assert.equal(spellingVersion(), v + 1);
  setSpellOn('note:a', false);
  assert.equal(spellOn('note:a'), false);
  off();
  assert.equal(spellKeyOf('project', 'p1'), 'project:p1');
  assert.notEqual(spellKeyOf('project', 'p1'), spellKeyOf('project', 'p2'));
  assert.equal(spellKeyOf('note:x', 'p1'), 'note:x');
  assert.equal(spellKeyOf(null, 'p1'), null);
});

test('the Mac is asked about each word once, a long list in chunks; a learned word is asked again', async () => {
  const { checkWords, forgetSpelling } = await load();
  forgetSpelling();
  const asked = [];
  const look = { misspelled: (w) => { asked.push(w); return w === 'teh' || w === 'zzqx'; }, guesses: (w) => (w === 'teh' ? ['the', 'ten'] : []) };
  const words = ['teh', 'cat', 'zzqx', ...Array.from({ length: 100 }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}${i}`)];
  const bad = await checkWords(words, look, { chunk: 10 });
  assert.deepEqual([...bad.entries()], [['teh', { guess: 'the' }], ['zzqx', { guess: null }]]);
  assert.equal(asked.length, words.length);
  await checkWords(['teh', 'cat'], look);
  assert.equal(asked.length, words.length); // remembered
  forgetSpelling('teh');
  await checkWords(['teh'], look);
  assert.equal(asked.length, words.length + 1);
});
