'use strict';

// The text selected in a document, read by its editor (DocEditor.selectedText, 2026-12-11; Hudson, 2026-11-28: "Figure
// out why these were not highlighted and fix it"). Quick capture quoted String(getSelection()), which Chromium ends at
// the first line of an answer the selection crosses (each answer line is contenteditable="false"): a selection down
// three bullets of an answer was captured as its first. The editor reads it as ⌘C does, from where the selection starts
// and ends in the document's lines. The browser's cut is seen in the Linux VM (scripts/smoke-doc-selection.cjs); here
// the ends are given, as selEnds reads them.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');

function load(file) {
  const filename = path.join(__dirname, `__${path.basename(file, '.jsx')}-selected-unit.cjs`);
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/workspace', file)], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom'], loader: { '.css': 'empty' } });
  const compiled = new Module(filename, module);
  compiled.paths = module.paths;
  compiled._compile(bundled.outputFiles[0].text, filename);
  return compiled.exports;
}
const DocEditor = load('DocEditor.jsx').default;

const LINES = [
  'The plan',
  '@bart Do you like the structure of section 3?',
  'bart> Five essays faced the same problem:',
  'bart>',
  'bart> - **Framework first.** Engelbart does this in [his report](https://example.org/e).',
  'bart> - **Principles as a scorecard.** Ink & Switch\'s *Local-first software* states seven ideals.',
  'bart> - **Principles as lessons.** Each heading a lesson.',
  'bart>',
  'bart> *Chat · Opus · xhigh · 40 s*',
  '',
];

function editorWith(ends, collapsed = false) {
  const props = { docKey: 'k', text: LINES.join('\n'), onChange() {} };
  const editor = new DocEditor(props);
  editor.props = props;
  editor.hostSel = () => ({ isCollapsed: collapsed, rangeCount: 1 });
  editor.selEnds = () => ends;
  return editor;
}

test('a selection down an answer is all of it, as ⌘C copies it, not its first line', () => {
  // Three bullets of an answer: the browser's String() of such a selection was the first bullet's words alone.
  const all = editorWith({ start: { line: 4, offset: 0 }, end: { line: 6, offset: 1000 } }).selectedText();
  assert.match(all, /Framework first/);
  assert.match(all, /Principles as a scorecard/);
  assert.match(all, /Principles as lessons/);
  assert.doesNotMatch(all, /bart>/, 'the answer\'s words, not its lines in the file');
});

test('nothing selected, or a selection outside the editor, is no text', () => {
  assert.equal(editorWith({ start: { line: 0, offset: 0 }, end: { line: 0, offset: 3 } }, true).selectedText(), '');
  assert.equal(editorWith(null).selectedText(), '');
});

test('an own line selected is its words', () => {
  assert.equal(editorWith({ start: { line: 0, offset: 4 }, end: { line: 0, offset: 8 } }).selectedText(), 'plan');
});
