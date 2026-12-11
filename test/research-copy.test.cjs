'use strict';

// Copy on a research box (2026-11-30, Hudson's capture on 2026-11-29 at 10:27: "I should also be able to copy the results
// of our research, not just a BART"). A finished @discover --research box draws Copy on its status row, beside Run again,
// the same button as an answer's foot (DocEditor copyHtml, copybart, copyText): the only Copy in sight was the one over
// the box, on Discover's reply, which copies that reply, and the box's own was on its foot under the whole guide.
// What it copies is what an @bart answer's Copy gives: the question as the card reads it (no --research, no level, each
// reply added while it searched as "Added: …") and the guide's Markdown, its links where they are.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const { normalizeModels } = require('../src/main/bart/models.cjs');

function load(file) {
  const filename = path.join(__dirname, `__${path.basename(file, '.jsx')}-research-copy-unit.cjs`);
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/workspace', file)], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom'], loader: { '.css': 'empty' } });
  const compiled = new Module(filename, module);
  compiled.paths = module.paths;
  compiled._compile(bundled.outputFiles[0].text, filename);
  return compiled.exports;
}

const DocEditor = load('DocEditor.jsx').default;
const MODELS = normalizeModels(null);

function mounted(lines, extra = {}) {
  const copied = [];
  const props = { docKey: 'k', text: lines.join('\n'), models: MODELS, onChange: (next) => { props.text = next; }, onAsk: () => {}, onStopAsk: () => {}, onCopyText: (text) => { copied.push(text); }, ...extra };
  const editor = new DocEditor(props);
  const root = { closest: (sel) => (sel === '[data-editor]' ? root : null), matches: () => false, focus() {}, blur() {}, contains: () => false, querySelector: () => null };
  editor.props = props;
  editor.edRef = { current: root };
  editor.scrollRef = { current: { closest: () => null } };
  editor.setState = (patch) => Object.assign(editor.state, typeof patch === 'function' ? patch(editor.state) : patch);
  editor.forceUpdate = () => {};
  editor.syncEditor = () => {};
  editor.maybeRestoreView = () => {};
  globalThis.getSelection = () => ({ isCollapsed: true, rangeCount: 0 });
  globalThis.document = { addEventListener() {}, removeEventListener() {}, hasFocus: () => true, activeElement: null };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  editor.componentDidMount();
  const click = (act, data = {}) => editor.editorClick({ altKey: false, target: { closest: (sel) => (sel === '[data-act]' ? { dataset: { act, ...data }, disabled: false, closest: () => null } : null) }, preventDefault() {} });
  return { editor, props, copied, click, html: () => { editor.lastHtml = null; return editor.editorHtml(); } };
}

// Hudson's shape (his Working Doc, 2026-11-29): Discover's reply saying what it will look for, then the box and its guide.
const GUIDE = [
  'bart> ## Start here',
  'bart>',
  'bart> **[Why School Reform Is Impossible](https://dailypapert.com/why-school-reform-is-impossible/)** · Seymour Papert · 1997',
  'bart> **Read:** [Reform Versus Evolution](https://dailypapert.com/why-school-reform-is-impossible/#find=My%20first%20reaction)',
  'bart> **Why:** Reforms set out to change School, "but in the end School changes the reform."',
  'bart>',
  'bart> ## Essays',
  'bart>',
  'bart> **[How Might We Learn?](https://andymatuschak.org/hmwl/)** · Andy Matuschak · 2024',
  'bart> **Read:** [Design principles](https://andymatuschak.org/hmwl/#find=Four%20big%20design%20principles)',
  'bart> **Why:** Guided learning inside your own projects.',
  'bart>',
  'bart> *Discover · Opus · xhigh · 450 s*',
];
const DOC = (box) => [
  'Notes',
  'bart# [discover 2026-11-29T18:00:45Z] Expanding notes on Andy Matuschak',
  '@discover Find things that will help me expand on this last paragraph',
  'bart> I\'ll start from your notes and prep for the Matuschak meeting.',
  'bart>',
  'bart> *Discover · Opus · xhigh · 29 s*',
  box,
  ...GUIDE,
  '',
];
const BOX = 6;
const statusOf = (html) => { const at = html.indexOf('data-box-status='); assert.ok(at >= 0, 'a status row'); return html.slice(at, html.indexOf('</div>', html.indexOf('Run again', at) >= 0 ? html.indexOf('Run again', at) : at)); };

test('a finished research box has Copy on its status row, before Run again, and its foot keeps its own', () => {
  const m = mounted(DOC('@discover --research Material on why school reform fails'));
  const html = m.html();
  assert.match(html, /data-box-state="finished"/, 'the box is finished');
  const status = statusOf(html);
  assert.match(status, new RegExp(`data-act="copybart" data-turn="${BOX}" aria-label="Copy"`), 'Copy on the status row, for the box');
  assert.ok(status.indexOf('copybart') < status.indexOf('restartresearch'), 'Copy left of Run again');
  const turns = [...html.matchAll(/data-act="copybart" data-turn="(\d+)"/g)].map((x) => Number(x[1]));
  assert.deepEqual(turns, [2, BOX, BOX], 'the reply over the box, the box\'s status row, the box\'s foot');
  m.props.readOnly = true;
  assert.match(statusOf(m.html()), /data-act="copybart"/, 'read only (a conversation in its own window) too');
});

test('the box\'s Copy copies the direction and the guide as Markdown, its sources linked, as an answer\'s Copy does', () => {
  const m = mounted(DOC('@discover --research Material on why school reform fails'));
  m.click('copybart', { turn: String(BOX) });
  assert.equal(m.copied.length, 1);
  const text = m.copied[0];
  assert.equal(text, ['Material on why school reform fails', '', ...GUIDE.slice(0, -2).map((l) => l.replace(/^bart> ?/, ''))].join('\n').trim());
  assert.ok(!/--research|bart>|Discover · Opus/.test(text), 'no flag, no prefixes, no closing line');
  assert.match(text, /\[How Might We Learn\?\]\(https:\/\/andymatuschak\.org\/hmwl\/\)/, 'links kept');
  assert.match(statusOf(m.html()), /aria-label="Copy" style="color:#8f8f8f"[\s\S]*Copied/, 'says Copied');
  // The reply over it copies the reply, as before.
  m.click('copybart', { turn: '2' });
  assert.equal(m.copied[1], 'Find things that will help me expand on this last paragraph\n\nI\'ll start from your notes and prep for the Matuschak meeting.');
});

test('a level flag and replies added while it searched are copied as the card shows them', () => {
  const m = mounted(DOC('@discover --research --deep Material on reform --steer include Papert'));
  m.click('copybart', { turn: String(BOX) });
  assert.ok(m.copied[0].startsWith('Material on reform\nAdded: include Papert\n\n## Start here'), m.copied[0].slice(0, 80));
});

test('a box not finished has no Copy on its status row', () => {
  const m = mounted(['Notes', 'bart# [discover 2026-11-29T18:00:45Z] Reform', '@discover --research Material on reform', '']);
  const html = m.html();
  const at = html.indexOf('data-box-status=');
  assert.ok(at >= 0, 'a status row');
  assert.ok(!html.slice(at, html.indexOf('</div>', at)).includes('copybart'), 'no Copy while there is nothing to copy');
});

test('an @chat answer\'s Copy is unchanged', () => {
  const m = mounted(['Notes', 'bart# [chat 2026-11-29T17:47:01Z] Retry', '@chat why retry?', 'bart> because [it failed](https://example.org)', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*', '']);
  m.click('copybart', { turn: '2' });
  assert.equal(m.copied[0], 'why retry?\n\nbecause [it failed](https://example.org)');
});
