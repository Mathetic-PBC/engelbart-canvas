'use strict';

// Web annotations like a pdf's (Hudson, 2026-11-11): notes drawn in the page beside their passage
// (src/main/browser/page-preload.cjs, its pure parts here: where a note goes, the ground, the keys), and what main does for
// the page (src/main/browser/views.cjs, a fake Electron as test/web-boxes.test.cjs has): a selection kept with the style of
// the moment, a note changed or asked, a highlight removed and put back, the popup of an answer's exchange, what Bart is
// doing, a guide's sections, and how a style looks (shared/annotation-style.cjs, one source of truth).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const PAGE = require('../src/main/browser/page-preload.cjs');
const CARD = require('../src/main/browser/box-card-preload.cjs');
const VIEWS = require('../src/main/browser/views.cjs');
const STYLE = require('../src/shared/annotation-style.cjs');
const library = require('../src/main/store/library.cjs');

/* -------------------------------------------------------------------------------------------- the ground */

test('the page\'s colour reading and ground are annotation-style\'s, word for word (the page can require nothing)', () => {
  for (const value of ['rgb(0, 0, 0)', 'rgba(255, 255, 255, 0.5)', 'rgba(1,2,3,40%)', 'rgb(10 20 30 / 0.2)', '#fff', '#0a0b0c', 'transparent', 'TRANSPARENT', 'red', '', null, 'rgb(1,2)']) {
    assert.deepEqual(PAGE.colorOf(value), STYLE.parseColor(value), String(value));
  }
  for (const rgb of [[0, 0, 0], [255, 255, 255], [18, 18, 18], [128, 128, 128], [170, 170, 170], [0, 112, 243], [40, 44, 52], [250, 248, 240], null, [1]]) {
    assert.equal(PAGE.groundOfRgb(rgb), STYLE.groundOf(rgb), JSON.stringify(rgb));
  }
});

test('the ground behind a passage: the first background at least half opaque, out to html; the canvas when none', () => {
  assert.deepEqual(PAGE.groundBehind(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)']), { ground: 'light', rgb: [255, 255, 255] });
  assert.deepEqual(PAGE.groundBehind(['rgba(0, 0, 0, 0)', 'rgb(13, 17, 23)', 'rgb(255, 255, 255)']), { ground: 'dark', rgb: [13, 17, 23] }, 'the innermost that has one');
  assert.equal(PAGE.groundBehind(['rgba(255, 255, 255, 0.1)', 'rgb(0, 0, 0)']).ground, 'dark', 'a faint tint is passed over');
  assert.deepEqual(PAGE.groundBehind(['rgba(0, 0, 0, 0)', 'transparent']), { ground: 'light', rgb: [255, 255, 255] }, 'nothing: white');
  assert.deepEqual(PAGE.groundBehind([], { dark: true }), { ground: 'dark', rgb: [18, 18, 18] }, 'a dark scheme\'s canvas');
});

/* ------------------------------------------------------------------------------------------- where a note goes */

const line = (left, top, width = 300, height = 20) => ({ left, top, width, height });

test('a note goes in the free margin right of the text column, beside its passage\'s first line', () => {
  const at = PAGE.notePlace({ first: line(200, 500), last: line(200, 560), column: { left: 200, right: 900 }, page: 1400 });
  assert.deepEqual(at, { side: 'right', x: 900 + PAGE.NOTE_GAP, y: 500, w: PAGE.NOTE_W });
  // only as wide as the margin is, from NOTE_MIN
  const tight = PAGE.notePlace({ first: line(100, 40), last: line(100, 40), column: { left: 100, right: 1100 }, page: 1300 });
  assert.equal(tight.side, 'right');
  assert.equal(tight.w, 1300 - PAGE.NOTE_EDGE - (1100 + PAGE.NOTE_GAP));
  assert.ok(tight.x + tight.w <= 1300 - PAGE.NOTE_EDGE, 'never past the page\'s edge');
  // it makes itself thinner than NOTE_MIN to stay off the page's words, down to NOTE_THIN; under that, the other side or under
  const thin = PAGE.notePlace({ first: line(100, 40), last: line(100, 40), column: { left: 100, right: 840 }, page: 960 });
  assert.deepEqual([thin.side, thin.w], ['right', 960 - PAGE.NOTE_EDGE - (840 + PAGE.NOTE_GAP)]);
  assert.ok(thin.w < PAGE.NOTE_MIN && thin.w >= PAGE.NOTE_THIN);
});

test('no room right: the left margin; no room either side: under the passage\'s last line, never over the passage', () => {
  const left = PAGE.notePlace({ first: line(400, 100), last: line(400, 140), column: { left: 400, right: 1180 }, page: 1200 });
  assert.equal(left.side, 'left');
  assert.equal(left.x + left.w, 400 - PAGE.NOTE_GAP);
  assert.ok(left.x >= PAGE.NOTE_EDGE);
  const under = PAGE.notePlace({ first: line(30, 100), last: line(10, 160, 200), column: { left: 8, right: 792 }, page: 800 });
  assert.equal(under.side, 'under');
  assert.equal(under.y, 160 + 20 + PAGE.UNDER_GAP, 'below the last line');
  assert.ok(under.x >= PAGE.NOTE_EDGE && under.x + under.w <= 800 - PAGE.NOTE_EDGE + 0.5);
  // a phone-narrow page: still NOTE_MIN wide
  assert.equal(PAGE.notePlace({ first: line(5, 10, 90), last: line(5, 10, 90), column: { left: 5, right: 95 }, page: 100 }).w, PAGE.NOTE_MIN);
});

test('a note moved by hand keeps its place from its passage; its own width is kept, NOTE_MIN..NOTE_MAX', () => {
  assert.deepEqual(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, pos: { x: -150, y: 40 }, w: 320 }), { side: 'moved', x: 50, y: 540, w: 320 });
  const room = 1400 - PAGE.NOTE_EDGE - (900 + PAGE.NOTE_GAP);
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, w: 9999 }).w, Math.min(PAGE.NOTE_MAX, room));
  // a moved note never out past the page's sides (a narrower window): no sideways scroll for the page
  const out = PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1000, pos: { x: 900, y: 0 }, w: 300 });
  assert.deepEqual(out, { side: 'moved', x: 1000 - PAGE.NOTE_EDGE - 300, y: 500, w: 300 });
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1000, pos: { x: -500, y: 0 } }).x, PAGE.NOTE_EDGE);
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, w: 10 }).w, PAGE.NOTE_MIN);
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, pos: { x: NaN, y: 0 } }).side, 'right', 'a broken pos is none');
  // moved out of a thin margin it is as wide as it was drawn there, under NOTE_MIN down to NOTE_THIN (2026-11-20: at the
  // first step of a drag it went to NOTE_W, its words took a third of the lines and its handle left the pointer)
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, pos: { x: -100, y: 0 }, w: 84 }).w, 84);
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, pos: { x: -100, y: 0 }, w: 10 }).w, PAGE.NOTE_THIN);
  assert.equal(PAGE.notePlace({ first: line(200, 500), last: line(200, 500), column: { left: 200, right: 900 }, page: 1400, pos: { x: -100, y: 0 } }).w, PAGE.NOTE_W, 'none of its own: a note\'s width');
});

test('the text column: the outermost element around the passage that is not the page itself', () => {
  assert.equal(PAGE.columnIndex([{ width: 680 }, { width: 680 }, { width: 720 }, { width: 1400 }, { width: 1400 }], 1400), 2, 'the article, not its full-width wrapper');
  assert.equal(PAGE.columnIndex([{ width: 1384 }, { width: 1400 }], 1400), 0, 'a page with no column: the block itself');
  assert.equal(PAGE.columnIndex([{ width: 200 }, { width: 0 }, { width: 600 }], 1400), 2, 'an element with no box is passed over');
  assert.equal(PAGE.columnIndex([], 1000), 0);
  // the column ends where empty room begins: text 650 wide in an 850 wrapper with nothing beside it
  const wide = [{ width: 650, right: 660 }, { width: 650, right: 660 }, { width: 850, right: 860 }, { width: 1400, right: 1400 }];
  assert.equal(PAGE.columnIndex(wide, 1400, () => true), 1, 'empty room right of the text is not its column');
  assert.equal(PAGE.columnIndex(wide, 1400, () => false), 2, 'a sidebar in that room: the note goes past it');
  assert.equal(PAGE.columnIndex([{ width: 600, right: 620 }, { width: 640, right: 660 }, { width: 1400, right: 1400 }], 1400, () => true), 1, "a card's padding is within the slack");
});

test('notes never overlap: each as high as it can be at or below its passage, clear of the ones it shares an x with', () => {
  const tops = PAGE.spaceNotes([
    { id: 'a', x: 900, w: 240, want: 100, h: 60 },
    { id: 'b', x: 900, w: 240, want: 120, h: 40 },
    { id: 'c', x: 100, w: 240, want: 120, h: 40 }, // the other margin: nothing in common
    { id: 'd', x: 900, w: 240, want: 400, h: 40 },
  ]);
  assert.equal(tops.get('a'), 100);
  assert.equal(tops.get('b'), 160 + PAGE.NOTE_SPACE);
  assert.equal(tops.get('c'), 120);
  assert.equal(tops.get('d'), 400);
  // one moved by hand stays; the others keep clear of it
  const fixed = PAGE.spaceNotes([{ id: 'm', x: 900, w: 240, want: 110, h: 100, fixed: true }, { id: 'n', x: 950, w: 240, want: 100, h: 30 }]);
  assert.equal(fixed.get('m'), 110);
  assert.equal(fixed.get('n'), 210 + PAGE.NOTE_SPACE);
  // a note under its passage keeps off the highlighted passages (another highlight's just below it), not only notes
  const under = PAGE.spaceNotes([{ id: 'u', x: 8, w: 240, want: 278, h: 60 }], PAGE.NOTE_SPACE, [{ x: 210, w: 200, top: 253, h: 18 }, { x: 8, w: 380, top: 236, h: 18 }]);
  assert.equal(under.get('u'), 253 + 18 + PAGE.NOTE_SPACE);
});

test('a passage\'s lines: its first (level with the highest box) and its last; empty boxes left out', () => {
  const at = PAGE.lineBoxes([{ left: 0, top: 0, width: 0, height: 0 }, { left: 120, top: 100, width: 300, height: 18 }, { left: 40, top: 120, width: 200, height: 18 }, { left: 240, top: 121, width: 30, height: 16 }]);
  assert.deepEqual(at.first, { left: 120, top: 100, width: 300, height: 18 });
  assert.deepEqual(at.last, { left: 40, top: 120, width: 230, height: 18 });
  assert.equal(at.left, 40);
  assert.equal(at.right, 420);
  assert.equal(PAGE.lineBoxes([]), null);
});

/* ---------------------------------------------------------------------------------------------------- keys */

const k = (key, extra = {}) => ({ key, meta: false, ctrl: false, alt: false, composing: false, ...extra });

test('a selection: Enter keeps it, a character keeps it as its note\'s first, Esc lets it go; nothing else is taken', () => {
  const sel = { selection: true, focused: false, field: false };
  assert.equal(PAGE.pageKey(k('Enter'), sel), 'keep');
  assert.equal(PAGE.pageKey(k('a'), sel), 'type');
  assert.equal(PAGE.pageKey(k('@'), sel), 'type', 'Shift is no modifier here: @bart can be typed');
  assert.equal(PAGE.pageKey(k('é'), sel), 'type');
  assert.equal(PAGE.pageKey(k('Escape'), sel), 'drop');
  assert.equal(PAGE.pageKey(k(' '), sel), null, 'a space scrolls the page');
  for (const key of ['ArrowDown', 'Shift', 'Tab', 'Backspace', 'F5', 'PageDown']) assert.equal(PAGE.pageKey(k(key), sel), null, key);
  assert.equal(PAGE.pageKey(k('c', { meta: true }), sel), null, '⌘C copies');
  assert.equal(PAGE.pageKey(k('a', { ctrl: true }), sel), null);
  assert.equal(PAGE.pageKey(k('a', { alt: true }), sel), null);
  assert.equal(PAGE.pageKey(k('a', { composing: true }), sel), null, 'an input method\'s');
  assert.equal(PAGE.pageKey(k('a'), { ...sel, field: true }), null, 'a field of the page\'s has the keyboard');
  assert.equal(PAGE.pageKey(k('a'), { selection: false, focused: false, field: false }), null, 'no selection: the page\'s');
});

test('a highlight in focus: Backspace or Delete removes it, Enter or a character writes its note, Esc lets it go', () => {
  const on = { selection: false, focused: true, field: false };
  assert.equal(PAGE.pageKey(k('Backspace'), on), 'remove');
  assert.equal(PAGE.pageKey(k('Delete'), on), 'remove');
  assert.equal(PAGE.pageKey(k('Enter'), on), 'edit');
  assert.equal(PAGE.pageKey(k('x'), on), 'type');
  assert.equal(PAGE.pageKey(k('Escape'), on), 'blur');
  assert.equal(PAGE.pageKey(k('Backspace', { meta: true }), on), null);
  assert.equal(PAGE.pageKey(k('Backspace'), { ...on, field: true }), null);
});

test('a note\'s words: a leading @bart is its label; what it asks', () => {
  assert.deepEqual(PAGE.noteParts('@bart what is this'), { lead: '', label: '@bart', rest: ' what is this' });
  assert.deepEqual(PAGE.noteParts('my thought\n\n@bart what is this'), { lead: 'my thought\n\n', label: '@bart', rest: ' what is this' }, 'anywhere in the note (2026-11-15): the words before it are the note\'s');
  assert.equal(PAGE.noteQuestion('my thought\n\n@bart what is this'), 'what is this');
  assert.equal(PAGE.noteQuestion('my thought\n@bart '), null);
  assert.deepEqual(PAGE.noteParts('  @Bart\nwhy'), { lead: '  ', label: '@Bart', rest: '\nwhy' });
  assert.deepEqual(PAGE.noteParts('@bartholomew'), { lead: '', label: '', rest: '@bartholomew' });
  assert.deepEqual(PAGE.noteParts(null), { lead: '', label: '', rest: '' });
  // the marks a person writes by hand, drawn while the note is not typed in (2026-11-11)
  assert.deepEqual(PAGE.mdTokens('a **bold** and *it* `code` [link](https://x.org/a)'), [
    { kind: 'text', text: 'a ' }, { kind: 'bold', text: 'bold' }, { kind: 'text', text: ' and ' }, { kind: 'italic', text: 'it' }, { kind: 'text', text: ' ' },
    { kind: 'code', text: 'code' }, { kind: 'text', text: ' ' }, { kind: 'link', text: 'link', href: 'https://x.org/a' }]);
  assert.deepEqual(PAGE.mdTokens('# Title\n- one\n2 * 3 * 4 and snake_case_name'), [
    { kind: 'bold', text: 'Title' }, { kind: 'text', text: '\n\u2022 one\n2 * 3 * 4 and snake_case_name' }], 'a heading, a bullet, and stars and underscores that are not marks');
  assert.deepEqual(PAGE.mdTokens('**unclosed'), [{ kind: 'text', text: '**unclosed' }]);
  // a checkbox, as a document's: `- [ ]`, `- []`, `[]`, and `[x]` done; a click changes the note's own text
  assert.deepEqual(PAGE.mdTokens('todo\n- [] Ask Ada\n[x] done').filter((x) => x.kind === 'check'), [{ kind: 'check', text: '', done: false, line: 1 }, { kind: 'check', text: '', done: true, line: 2 }]);
  assert.equal(PAGE.toggleCheck('todo\n- [] Ask Ada', 1), 'todo\n- [x] Ask Ada');
  assert.equal(PAGE.toggleCheck('- [x] Ask Ada', 0), '- [ ] Ask Ada');
  assert.equal(PAGE.toggleCheck('no box here', 0), 'no box here');
  assert.equal(PAGE.noteQuestion('@bart why?'), 'why?');
  assert.equal(PAGE.noteQuestion('@bart '), null);
  assert.equal(PAGE.noteQuestion('a thought'), null);
});

/* -------------------------------------------------------------------------------------- how a style looks */

test('a highlight\'s paint is the style\'s on its ground (highlightPaint): one ::highlight rule per colour, kind, ground and focus', () => {
  const style = { highlight: 'blue', highlightStyle: 'underline' };
  assert.equal(PAGE.paintName(style, 'dark'), 'engelbart-web-blue-underline-dark');
  assert.equal(PAGE.paintName(style, 'light', true), 'engelbart-web-blue-underline-light-focus');
  assert.equal(PAGE.paintName(null, 'dark'), PAGE.HIGHLIGHT, 'a mark from before styles: as it always was');
  assert.equal(PAGE.paintName(null, 'light', true), `${PAGE.HIGHLIGHT}-focus`);
  const paint = STYLE.highlightPaint(style, 'dark');
  const rule = VIEWS.MARK_CSS.match(/::highlight\(engelbart-web-blue-underline-dark\)\{([^}]*)\}/)[1];
  assert.match(rule, new RegExp(`text-decoration-color:${STYLE.rgba(paint.rgb, paint.line).replace(/[().]/g, '\\$&')} !important`));
  assert.doesNotMatch(rule, /background-color/, 'an underline has no band');
  const flat = VIEWS.MARK_CSS.match(/::highlight\(engelbart-web-yellow-flat-light\)\{([^}]*)\}/)[1];
  assert.equal(flat, `background-color:${STYLE.rgba([255, 214, 0], STYLE.highlightPaint({ highlight: 'yellow', highlightStyle: 'flat' }, 'light').fill)} !important`);
  // a marker is a flat band on a web page (a CSS Custom Highlight cannot draw the pdf's zigzag)
  assert.match(VIEWS.MARK_CSS, /::highlight\(engelbart-web-blue-marker-light\)\{background-color:rgba\(0,112,243,[\d.]+\) !important\}/);
  // in focus: stronger
  const alpha = (name) => Number(VIEWS.MARK_CSS.match(new RegExp(`::highlight\\(${name}\\)\\{background-color:rgba\\([\\d,]+,([\\d.]+)\\)`))[1]);
  assert.ok(alpha('engelbart-web-yellow-flat-light-focus') > alpha('engelbart-web-yellow-flat-light'));
});

test('a note\'s type for every font and ink on a light and a dark ground: noteType\'s, its Caveat under the page\'s own name', () => {
  assert.equal(Object.keys(VIEWS.PAGE_TYPES).length, STYLE.FONTS.length * STYLE.INKS.length);
  const [light, dark] = VIEWS.PAGE_TYPES['hand-auto'];
  assert.equal(light, STYLE.noteType({ font: 'hand', ink: 'auto' }, 'light').replace("'Caveat'", `'${PAGE.FONT_NAME}','Caveat'`));
  assert.match(light, /color:#1f2633/, 'black ink on white');
  assert.match(dark, /color:#f2f2f2/, 'white ink on a dark page');
  assert.equal(VIEWS.PAGE_TYPES['serif-red'][1], STYLE.noteType({ font: 'serif', ink: 'red' }, 'dark'));
});

test('Caveat\'s bytes for the page: its latin and latin-ext faces with their ranges, from the build\'s assets or node_modules', () => {
  const faces = VIEWS.caveatFaces(path.join(os.tmpdir(), 'no-such-assets-dir'));
  assert.equal(faces.length, 2);
  for (const face of faces) {
    assert.ok(face.bytes instanceof Uint8Array && face.bytes.length > 1000);
    assert.equal(Buffer.from(face.bytes.subarray(0, 4)).toString('latin1'), 'wOF2', 'woff2');
    assert.match(face.range, /^U\+/);
  }
});

test('an answer\'s line in its note: its first words, links as their words, citations and marks left out; else its question', () => {
  assert.equal(VIEWS.askTitle({ answer: '**Yes.** It ran in [1968](https://en.wikipedia.org/wiki/1968) [demo](https://x.org/a#cite=web&find=y)\nMore.' }), 'Yes. It ran in 1968');
  assert.equal(VIEWS.askTitle({ answer: '# Heading\nbody' }), 'Heading');
  assert.equal(VIEWS.askTitle({ answer: '', question: 'what is it?' }), 'what is it?');
  assert.equal(VIEWS.askTitle({}), 'Bart');
  const long = VIEWS.askTitle({ answer: 'word '.repeat(60) });
  assert.ok(long.length <= 92 && long.endsWith('…'), long);
  assert.equal(VIEWS.runningLabel({ activity: 'Reading the page' }), 'Bart · Reading the page');
  assert.equal(VIEWS.runningLabel({ error: 'x' }), 'Bart · No answer');
  assert.equal(VIEWS.runningLabel({ movedUp: true, name: 'Opus', effort: 'high' }), 'Bart · Moving up to Opus high');
  assert.equal(VIEWS.runningLabel({}), 'Bart · Thinking');
});

test('shapes main takes from a page and gives it', () => {
  assert.deepEqual(VIEWS.patchInput({ id: 'h-1', note: 'hi' }), { id: 'h-1', patch: { note: 'hi' } });
  assert.deepEqual(VIEWS.patchInput({ id: 'h-1', pos: { x: -12.4, y: 30 }, w: 300.2 }), { id: 'h-1', patch: { pos: { x: -12, y: 30 }, w: 300 } });
  assert.deepEqual(VIEWS.patchInput({ id: 'h-1', pos: null }), { id: 'h-1', patch: { pos: null } }, 'back to its own place');
  // its own height, sized by its corner (2026-11-22: the corner stays under the pointer both ways)
  assert.deepEqual(VIEWS.patchInput({ id: 'h-1', w: 300, h: 180.6, pos: { x: 0, y: 0 } }), { id: 'h-1', patch: { pos: { x: 0, y: 0 }, w: 300, h: 181 } });
  assert.equal(VIEWS.patchInput({ id: 'h-1', h: 4 }), null, 'a height under what a line takes');
  assert.equal(VIEWS.patchInput({ id: 'h-1', h: 9000 }), null);
  for (const bad of [null, {}, { id: 'h-1' }, { id: 'bad id!', note: 'x' }, { id: 'h-1', note: 3 }, { id: 'h-1', note: 'x'.repeat(200001) }, { id: 'h-1', pos: { x: 'a', y: 1 } }, { id: 'h-1', w: 5 }, { id: 'h-1', w: 1e6 }]) assert.equal(VIEWS.patchInput(bad), null, JSON.stringify(bad));
  assert.deepEqual(VIEWS.sectionsInput(null), []);
  assert.deepEqual(VIEWS.sectionsInput([{ label: 'Intro', find: 'In the beginning', to: 'Methods' }, { find: 'Results' }]), [{ label: 'Intro', find: 'In the beginning', to: 'Methods' }, { label: '', find: 'Results', to: '' }]);
  for (const bad of ['x', [{ find: '' }], [{ find: 3 }], [{ find: 'a', to: 4 }], Array.from({ length: 101 }, () => ({ find: 'a' }))]) assert.throws(() => VIEWS.sectionsInput(bad), TypeError);
  const style = { font: 'serif', ink: 'blue', highlight: 'green', highlightStyle: 'underline' };
  assert.deepEqual(VIEWS.forPage({ id: 'h', quote: { exact: 'a' }, style, note: 'n', pos: { x: 1, y: 2 }, w: 280, asks: [{ id: 'q', question: 'why', answer: 'Because.' }, { id: 'r', answer: 'gone', deleted: true }] }),
    { id: 'h', quote: { exact: 'a', prefix: '', suffix: '' }, style, note: 'n', asks: [{ id: 'q', title: 'Because.' }], pos: { x: 1, y: 2 }, w: 280 });
  assert.deepEqual(VIEWS.forPage({ id: 'h', quote: { exact: 'a' }, style: { font: 'comic' } }), { id: 'h', quote: { exact: 'a', prefix: '', suffix: '' } }, 'a style that is none: drawn as before styles');
});

/* ---------------------------------------------------------------------------------- main, for the page */

function fakeElectron() {
  const made = [];
  let frames = 0;
  class WebContentsView {
    constructor(options) {
      this.options = options;
      this.visible = true;
      this.bounds = { x: 0, y: 40, width: 1000, height: 700 };
      const contents = options.webContents || new EventEmitter();
      const ipc = { handlers: new Map(), listeners: new Map(), handle(channel, fn) { this.handlers.set(channel, fn); }, on(channel, fn) { this.listeners.set(channel, fn); } };
      Object.assign(contents, {
        ipc, sent: [], css: [], loaded: [], closed: false, focused: 0, url: contents.url || '',
        mainFrame: { frameTreeNodeId: (frames += 1) },
        loadURL(url) { this.loaded.push(url); this.url = url; this.mainFrame.url = url; return Promise.resolve(); },
        getURL() { return this.url; }, getTitle: () => 'Title', isLoading: () => false, isDestroyed() { return this.closed; },
        close() { this.closed = true; }, reload() {}, stop() {}, focus() { this.focused += 1; }, getZoomFactor: () => 1,
        send(channel, payload) { this.sent.push([channel, payload]); },
        insertCSS(css) { this.css.push(css); return Promise.resolve(`key-${this.css.length}`); },
        removeInsertedCSS() { return Promise.resolve(); },
        setZoomFactor() {}, isFocused() { return false; },
        setWindowOpenHandler(handler) { this.windowOpen = handler; },
        navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack() {}, goForward() {} },
      });
      this.webContents = contents;
      made.push(this);
    }
    setBackgroundColor() {}
    setVisible(value) { this.visible = value; }
    getVisible() { return this.visible; }
    setBounds(bounds) { this.bounds = bounds; }
    getBounds() { return this.bounds; }
  }
  const browsing = {
    preloads: [], cookies: { on() {}, flushStore: async () => {} }, setUserAgent() {}, getUserAgent: () => 'UA', setPermissionRequestHandler() {},
    webRequest: { onHeadersReceived() {} }, on() {}, registerPreloadScript(script) { this.preloads.push(script); return script.id; },
  };
  const copied = [];
  const win = { isDestroyed: () => false, webContents: { getZoomFactor: () => 1, focus() {} }, contentView: { addChildView() {}, removeChildView() {} } };
  return { made, win, copied, electron: { WebContentsView, session: { fromPartition: () => browsing }, Menu: { buildFromTemplate: () => ({ popup() {} }) }, clipboard: { writeText: (t) => copied.push(t) }, dialog: {}, shell: { openExternal: async () => {} } } };
}

const URL_A = 'https://en.wikipedia.org/wiki/Douglas_Engelbart';
const QUOTE = { exact: 'the oNLine System', prefix: 'demonstrated ', suffix: ' in 1968' };
const PAPER = { font: 'hand', ink: 'auto', highlight: 'blue', highlightStyle: 'marker' };
const settle = () => new Promise((r) => setTimeout(r, 10));

function setup({ style = PAPER } = {}) {
  const fake = fakeElectron();
  const saved = [], updated = [], told = [];
  let current = style;
  const pageMarks = {
    list: async () => saved.map(([, mark]) => mark),
    add: async (url, mark) => { saved.push([url, mark]); return true; },
    update: async (url, markId, patch) => {
      updated.push([url, markId, patch]);
      const held = saved.find(([, m]) => m.id === markId);
      if (!held) return null;
      const { deleteAsk, ...rest } = patch;
      Object.assign(held[1], rest);
      if (deleteAsk) held[1].asks = held[1].asks.map((a) => (a.id === deleteAsk ? { ...a, deleted: true } : a));
      return held[1];
    },
    remove: async (url, markId) => { const i = saved.findIndex(([, m]) => m.id === markId); return i < 0 ? null : { mark: saved.splice(i, 1)[0][1], index: i, crops: [] }; },
    restore: async (url, removed) => { saved.splice(removed.index, 0, [url, removed.mark]); return true; },
    style: async () => current,
  };
  let n = 0;
  const views = VIEWS.createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => { told.push([channel, payload]); }, appName: 'Engelbart', pageMarks, newId: () => `h-${(n += 1)}` });
  views.open('a', URL_A);
  views.show('a', { x: 0, y: 40, width: 1000, height: 700 });
  const page = fake.made[0].webContents;
  const fromMain = { sender: page, senderFrame: page.mainFrame };
  const handle = (channel, ...args) => page.ipc.handlers.get(channel)(fromMain, ...args);
  const say = (channel, value) => page.ipc.listeners.get(channel)(fromMain, value);
  const cardView = () => fake.made.find((v) => v.options.webPreferences && v.options.webPreferences.preload === VIEWS.BOX_CARD_PRELOAD);
  const fromCard = () => ({ sender: cardView().webContents, senderFrame: cardView().webContents.mainFrame });
  const onCard = (name) => cardView().webContents.ipc.listeners.get(CARD.CHANNELS[name]);
  const lastState = () => cardView().webContents.sent.filter(([c]) => c === CARD.CHANNELS.state).at(-1)[1];
  const sentOn = (channel) => page.sent.filter(([c]) => c === channel).map(([, v]) => v);
  return { fake, views, page, fromMain, handle, say, cardView, fromCard, onCard, lastState, sentOn, saved, updated, told, setStyle: (s) => { current = s; } };
}

test('look: whether the page\'s ink is kept, the style its new marks get, the types, and what runs; a preview keeps nothing', async () => {
  const { handle, page } = setup();
  const look = await handle(PAGE.CHANNELS.look);
  assert.equal(look.fileable, true);
  assert.deepEqual(look.current, PAPER);
  assert.equal(look.types, VIEWS.PAGE_TYPES);
  assert.deepEqual(look.running, []);
  await assert.rejects(handle(PAGE.CHANNELS.look, 'extra'), TypeError);
  page.url = 'http://localhost:3000/';
  assert.deepEqual(await handle(PAGE.CHANNELS.look), { fileable: false, current: null, types: VIEWS.PAGE_TYPES, running: [] });
  const faces = await handle(PAGE.CHANNELS.font);
  assert.equal(faces.length, 2);
  // another tab's contents, or a subframe, is refused
  await assert.rejects(page.ipc.handlers.get(PAGE.CHANNELS.look)({ sender: page, senderFrame: { frameTreeNodeId: 999 } }));
});

test('a selection kept from the page (Enter, or its note\'s first character): the style of the moment, kept for good; the same passage again is that mark', async () => {
  const { handle, saved, setStyle } = setup();
  const kept = await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: 'T' });
  assert.deepEqual(kept, { id: 'h-1', quote: QUOTE, style: PAPER, note: 'T' });
  assert.deepEqual({ ...saved[0][1], at: typeof saved[0][1].at }, { id: 'h-1', quote: QUOTE, note: 'T', at: 'string', style: PAPER });
  // the source's style changes: a new mark has the new one, the one kept before keeps its own
  const academic = STYLE.PRESETS[1].style;
  setStyle(academic);
  const second = await handle(PAGE.CHANNELS.keep, { quote: { ...QUOTE, exact: 'mouse' }, note: '' });
  assert.deepEqual(second, { id: 'h-2', quote: { ...QUOTE, exact: 'mouse' }, style: academic });
  assert.equal(saved[1][1].note, null, 'Enter keeps it with no note');
  assert.deepEqual(saved[0][1].style, PAPER, 'never retroactively');
  // the very passage again: that mark, never a second
  const again = await handle(PAGE.CHANNELS.keep, { quote: { ...QUOTE }, note: 'x' });
  assert.equal(again.id, 'h-1');
  assert.equal(saved.length, 2);
  // what is not a quote keeps nothing
  assert.equal(await handle(PAGE.CHANNELS.keep, { quote: { exact: '  ' }, note: 'x' }), null);
  assert.equal(await handle(PAGE.CHANNELS.keep, null), null);
});

test('no style kept for the source: a new mark has none and is drawn as before (pageMarks without style)', async () => {
  const { handle, saved } = setup({ style: null });
  const kept = await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: '' });
  assert.deepEqual(kept, { id: 'h-1', quote: QUOTE });
  assert.equal('style' in saved[0][1], false);
});

test('a note typed, moved and resized in the page is saved on its mark, in turn; what is not a patch is ignored', async () => {
  const { handle, say, updated } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: 'T' });
  say(PAGE.CHANNELS.patch, { id: 'h-1', note: 'The demo' });
  say(PAGE.CHANNELS.patch, { id: 'h-1', pos: { x: -300, y: 12 } });
  say(PAGE.CHANNELS.patch, { id: 'h-1', w: 320, pos: { x: -300, y: 12 } });
  say(PAGE.CHANNELS.patch, { id: 'h-1', box: { x: 0 } });
  say(PAGE.CHANNELS.patch, { id: 'h-1', note: 5 });
  await settle();
  assert.deepEqual(updated.map(([, id, patch]) => [id, patch]), [['h-1', { note: 'The demo' }], ['h-1', { pos: { x: -300, y: 12 } }], ['h-1', { w: 320, pos: { x: -300, y: 12 } }]]);
});

test('@bart from a note: the note saved first, then asked through the Stage as a box\'s card asks, with the quote, the page\'s text and the turns so far', async () => {
  const { handle, say, told, updated, saved } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: '@' });
  saved[0][1].asks = [{ id: 'q0', question: 'first', answer: 'One.' }];
  say(PAGE.CHANNELS.ask, { id: 'h-1', question: 'what is this', note: '@bart what is this', pageText: 'Engelbart demonstrated the oNLine System in 1968' });
  for (let i = 0; i < 50 && !told.some(([c]) => c === 'browser:box-ask'); i += 1) await settle();
  assert.deepEqual(updated.at(-1), [URL_A, 'h-1', { note: '@bart what is this' }]);
  assert.deepEqual(told.find(([c]) => c === 'browser:box-ask')[1], { tab: 'a', markId: 'h-1', url: URL_A, title: 'Title', question: 'what is this', note: '@bart what is this', agent: 'bart', turns: [{ question: 'first', answer: 'One.' }], quote: QUOTE.exact, pageText: 'Engelbart demonstrated the oNLine System in 1968' });
  // nothing asked for a question that is none, or a mark not there
  told.length = 0;
  say(PAGE.CHANNELS.ask, { id: 'h-1', question: '   ' });
  say(PAGE.CHANNELS.ask, { id: 'nope', question: 'why' });
  await settle(); await settle();
  assert.equal(told.filter(([c]) => c === 'browser:box-ask').length, 0);
});

test('a note with no passage asks too (2026-11-12): @bart or @create from where it was typed, no quote, the page\'s words near it', async () => {
  const { handle, say, told } = setup();
  await handle(PAGE.CHANNELS.keep, { spot: { x: 900, y: 400, vw: 1400, room: 300 }, note: '@' });
  say(PAGE.CHANNELS.ask, { id: 'h-1', question: 'a summary of this page', note: '@create a summary of this page', pageText: 'The words nearest the note' });
  for (let i = 0; i < 50 && !told.some(([c]) => c === 'browser:box-ask'); i += 1) await settle();
  assert.deepEqual(told.find(([c]) => c === 'browser:box-ask')[1], { tab: 'a', markId: 'h-1', url: URL_A, title: 'Title', question: 'a summary of this page', note: '@create a summary of this page', agent: 'create', turns: [], quote: '', pageText: 'The words nearest the note' });
  // Bart is told there is no passage: no empty <quote>, and the note is said to be on the page
  const { highlightBlock } = require('../src/main/bart/context.cjs');
  const block = highlightBlock({ source: 'web', name: 'Title', address: URL_A }, null, { quote: '', note: '@bart why', pageText: 'near' });
  assert.match(block, /^<highlight source="web" title="Title" address="[^"]+" passage="none">\n<note>\n@bart why\n<\/note>\n<page_text>\nnear\n<\/page_text>\n<\/highlight>$/);
});

test('what Bart is doing goes to every page (its notes say it, in the wave); a mark whose run ended is read again and given to its page', async () => {
  const { views, handle, sentOn, saved } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: '@bart why' });
  views.setBoxAsks([{ askId: 'k1', markId: 'h-1', question: 'why', activity: 'Reading the page' }]);
  assert.deepEqual(sentOn(PAGE.CHANNELS.running).at(-1), [{ markId: 'h-1', askId: 'k1', label: 'Bart · Reading the page', failed: false }]);
  views.setBoxAsks([{ askId: 'k1', markId: 'h-1', question: 'why', activity: 'Reading the page', lines: ['so far'] }]);
  assert.equal(sentOn(PAGE.CHANNELS.running).length, 1, 'the same again is not sent');
  assert.deepEqual((await handle(PAGE.CHANNELS.look)).running, [{ markId: 'h-1', askId: 'k1', label: 'Bart · Reading the page', failed: false }], 'a page loading now is told too');
  saved[0][1].asks = [{ id: 'k1', question: 'why', answer: 'Because it **was** first.' }];
  views.setBoxAsks([]);
  await settle();
  assert.deepEqual(sentOn(PAGE.CHANNELS.running).at(-1), []);
  assert.deepEqual(sentOn(PAGE.CHANNELS.mark).at(-1), { id: 'h-1', quote: QUOTE, style: PAPER, note: '@bart why', asks: [{ id: 'k1', title: 'Because it was first.' }] });
  views.setBoxAsks([{ askId: 'k2', markId: 'h-1', question: 'why', error: 'No model' }]);
  assert.deepEqual(sentOn(PAGE.CHANNELS.running).at(-1), [{ markId: 'h-1', askId: 'k2', label: 'Bart · No answer', failed: true }]);
});

test('Backspace on a highlight in focus (the page\'s) removes it from the ink; ⌘Z puts it back, found again by its quote', async () => {
  const { views, handle, say, saved, sentOn, page } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: 'kept' });
  say(PAGE.CHANNELS.remove, 'h-1');
  await settle();
  assert.deepEqual(saved, []);
  assert.deepEqual(sentOn(PAGE.CHANNELS.unmark), ['h-1']);
  say(PAGE.CHANNELS.remove, 'not an id!');
  let prevented = false;
  page.emit('before-input-event', { preventDefault: () => { prevented = true; } }, { type: 'keyDown', key: 'z', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false });
  assert.equal(prevented, true);
  await settle();
  assert.equal(saved.length, 1);
  assert.deepEqual(sentOn(PAGE.CHANNELS.add).at(-1), { nonce: null, mark: { id: 'h-1', quote: QUOTE, style: PAPER, note: 'kept' } });
  assert.equal(views.has('a'), true);
});

test('a click on an answer\'s line: the popup, centred over the page, with the whole exchange in the note\'s type; Escape, × or a click elsewhere closes it', async () => {
  const { handle, say, cardView, fromCard, onCard, lastState, saved, told, fake, sentOn, page } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: '@bart what is it' });
  saved[0][1].asks = [{ id: 'k1', question: 'what is it', answer: 'A system.', meta: { foot: 'Opus' } }, { id: 'k0', question: 'old', answer: 'gone', deleted: true }];
  say(PAGE.CHANNELS.open, { id: 'h-1', askId: 'k1' });
  const card = cardView();
  card.webContents.emit('did-finish-load');
  await settle();
  const state = lastState();
  assert.equal(state.mode, 'thread');
  assert.deepEqual(state.mark, { id: 'h-1', note: '@bart what is it', quote: QUOTE.exact, asks: [{ id: 'k1', question: 'what is it', answer: 'A system.', at: null, meta: { name: null, effort: null } }] });
  assert.equal(state.focusAsk, 'k1');
  assert.deepEqual(state.type, { note: STYLE.noteType(PAPER, 'light'), answer: STYLE.answerType(PAPER, 'light'), soft: STYLE.answerType(PAPER, 'light', { soft: true }) }, 'the note\'s own type, on white');
  assert.equal(state.maxHeight, 700);
  assert.equal(card.visible, true);
  // centred over the page (x 0, y 40, 1000 × 700), its own width and height
  const { width, height } = card.bounds;
  assert.equal(width, VIEWS.THREAD_W + 48);
  assert.equal(card.bounds.x, Math.round((1000 - width) / 2));
  assert.equal(card.bounds.y, 40 + Math.round((700 - height) / 2));
  assert.ok(card.webContents.focused > 0, 'with the keyboard');
  // its answer: Copy, Continue in project, Delete
  onCard('copy')(fromCard(), 'A system.');
  assert.deepEqual(fake.copied, ['A system.']);
  onCard('continue')(fromCard(), 'k1');
  await settle();
  assert.deepEqual(told.find(([c]) => c === 'browser:box-continue')[1], { tab: 'a', markId: 'h-1', url: URL_A, title: 'Title', quote: QUOTE.exact, question: 'what is it', answer: 'A system.', foot: 'Opus' });
  onCard('deleteAsk')(fromCard(), 'k1');
  await settle(); await settle();
  assert.equal(saved[0][1].asks[0].deleted, true);
  assert.deepEqual(lastState().mark.asks, [], 'gone from the popup');
  assert.equal(sentOn(PAGE.CHANNELS.mark).at(-1).asks, undefined, 'and from its note');
  // Escape closes it, the page has the keyboard again
  const before = page.focused;
  card.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Escape' });
  assert.equal(card.visible, false);
  assert.ok(page.focused > before);
  // × closes it too; and a click elsewhere (its view losing the keyboard), once it has settled
  say(PAGE.CHANNELS.open, { id: 'h-1', askId: 'k1' });
  assert.equal(card.visible, true);
  onCard('close')(fromCard());
  assert.equal(card.visible, false);
  say(PAGE.CHANNELS.open, { id: 'h-1' });
  card.webContents.emit('blur');
  assert.equal(card.visible, true, 'the blur of its own opening does not close it');
  await new Promise((r) => setTimeout(r, 450));
  card.webContents.emit('blur');
  assert.equal(card.visible, false);
});

test('a link or citation clicked in the popup\'s answer goes to the window\'s Stage, as a pdf popup\'s does; nothing but an address goes (Hudson, 2026-11-29: "the hyperlkinks when i open up abrt whn annotating a document dont work")', async () => {
  const { handle, say, cardView, fromCard, onCard, saved, told } = setup();
  await handle(PAGE.CHANNELS.keep, { quote: QUOTE, note: '@bart what is it' });
  saved[0][1].asks = [{ id: 'k1', question: 'what is it', answer: 'A [system](https://example.com/s#find=A%20system&cite=source).' }];
  say(PAGE.CHANNELS.open, { id: 'h-1', askId: 'k1' });
  cardView().webContents.emit('did-finish-load');
  await settle();
  const open = onCard('openLink');
  assert.equal(typeof open, 'function', 'the popup has a way to open a link');
  const links = () => told.filter(([c]) => c === 'browser:card-link').map(([, v]) => v);
  open(fromCard(), 'https://example.com/s#find=A%20system&cite=source');
  open(fromCard(), 'http://127.0.0.1:8080/plain.html');
  open(fromCard(), '/Users/someone/project/workspace.md#find=we%20said&cite=you');
  open(fromCard(), 'file:///Users/someone/page.html');
  assert.deepEqual(links(), [
    { tab: 'a', url: 'https://example.com/s#find=A%20system&cite=source' },
    { tab: 'a', url: 'http://127.0.0.1:8080/plain.html' },
    { tab: 'a', url: '/Users/someone/project/workspace.md#find=we%20said&cite=you' },
    { tab: 'a', url: 'file:///Users/someone/page.html' },
  ]);
  // what is not an address, or not from the popup's own page, goes nowhere
  for (const bad of ['javascript:alert(1)', '//evil.test/x', 'engelbart://app/index.html', 'data:text/html,x', '', 'relative/path', `https://x.test/${'a'.repeat(9000)}`, 'https://x.test/\nb', 42, null]) open(fromCard(), bad);
  open({ sender: { id: -1 }, senderFrame: null }, 'https://example.com/other');
  assert.equal(links().length, 4);
  // with no popup up there is nothing to open from
  onCard('close')(fromCard());
  open(fromCard(), 'https://example.com/late');
  assert.equal(links().length, 4);
});

test('the popup\'s page sends a clicked link to main and never follows it itself; the window\'s Stage opens it as a pdf popup\'s link', () => {
  const preload = fs.readFileSync(path.join(__dirname, '../src/main/browser/box-card-preload.cjs'), 'utf8');
  assert.match(preload, /openLink: \(href\) => ipcRenderer\.send\(CHANNELS\.openLink, String\(href\)\)/);
  assert.equal(CARD.CHANNELS.openLink, 'box-card:open-link');
  const card = fs.readFileSync(path.join(__dirname, '../src/renderer/box-card/BoxCard.jsx'), 'utf8');
  assert.match(card, /api\.openLink\(link\.getAttribute\('href'\)\)/, 'a link in an answer is handed to main');
  assert.doesNotMatch(card, /onClick=\{noFollow\}/, 'no answer swallows its links any more');
  const app = fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8');
  assert.match(app, /onBrowserCardLink: \(callback\) => subscribe\('browser:card-link', callback\)/);
  const stage = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/Stage.jsx'), 'utf8');
  assert.match(stage, /api\.onBrowserCardLink\(/);
  assert.match(stage, /const openAnswerLink = \(href\) => \{ if \(!\(onOpenCited && onOpenCited\(href\)\)\) openInput\(href, \{ newTab: true \}\); \};/, 'one way for both popups');
});

test('a guide\'s sections: given to the page, again when it navigates within its document or reloads; another document has none', () => {
  const { views, page, sentOn } = setup();
  const list = [{ label: 'Early life', find: 'Engelbart was born', to: 'Career' }, { label: 'Career', find: 'He joined' }];
  assert.equal(views.sections('a', list), true);
  assert.deepEqual(sentOn(PAGE.CHANNELS.sections).at(-1), [{ label: 'Early life', find: 'Engelbart was born', to: 'Career' }, { label: 'Career', find: 'He joined', to: '' }]);
  page.emit('did-navigate-in-page', {}, `${URL_A}#Career`, true);
  assert.equal(sentOn(PAGE.CHANNELS.sections).length, 2);
  page.emit('dom-ready'); // a reload of the same document
  assert.equal(sentOn(PAGE.CHANNELS.sections).length, 3);
  page.url = 'https://example.com/other';
  page.emit('dom-ready');
  page.emit('did-navigate-in-page', {}, 'https://example.com/other#x', true);
  assert.equal(sentOn(PAGE.CHANNELS.sections).length, 3, 'not on another page');
  assert.equal(views.sections('a', null), true);
  assert.deepEqual(sentOn(PAGE.CHANNELS.sections).at(-1), []);
  assert.throws(() => views.sections('a', [{ find: '' }]), TypeError);
  assert.equal(views.sections('nope', []), false);
});

test('a source\'s style changed: every open page is told the style its next marks get', async () => {
  const { views, setStyle, sentOn } = setup();
  setStyle(STYLE.PRESETS[2].style);
  await views.styleChanged();
  assert.deepEqual(sentOn(PAGE.CHANNELS.look).at(-1), { current: STYLE.PRESETS[2].style });
});

test('browser:sections is registered and acts on the calling window\'s views', async () => {
  const handlers = new Map();
  const calls = [];
  const mine = { sections: (id, list) => { calls.push([id, list]); return true; } };
  VIEWS.registerBrowserIpc({ ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) }, trustedHandler: (fn) => (_event, ...args) => fn(...args), viewsFor: () => mine });
  assert.equal(await handlers.get('browser:sections')({}, 't1', [{ find: 'x' }]), true);
  assert.deepEqual(calls, [['t1', [{ find: 'x' }]]]);
  const preload = fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8');
  assert.match(preload, /browserSections: \(id, sections\) => ipcRenderer\.invoke\('browser:sections', id, sections\)/);
  assert.match(preload, /onBrowserBoxContinue: \(callback\) => subscribe\('browser:box-continue', callback\)/);
});

/* --------------------------------------------------------------------------------------------- the storage */

test('updateWebMark keeps a note\'s place and width, and deletes an answer in the same turn as the write', async () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eb-webnotes-'));
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eb-webnotes-home-'));
  const ctx = { dataRoot, homeDir, libraryDb: { list: async () => [], get: async () => null } };
  const url = 'https://example.com/post';
  assert.equal(await library.addWebMark(ctx, url, { id: 'h1', quote: { exact: 'a', prefix: '', suffix: '' }, note: 'n', asks: [{ id: 'k1', question: 'q', answer: 'a' }, { id: 'k2', question: 'q2', answer: 'b' }], at: '2026-11-11T00:00:00.000Z', style: PAPER }), true);
  const moved = await library.updateWebMark(ctx, url, 'h1', { pos: { x: -200, y: 10 }, w: 300 });
  assert.deepEqual([moved.pos, moved.w, moved.style], [{ x: -200, y: 10 }, 300, PAPER]);
  const gone = await library.updateWebMark(ctx, url, 'h1', { deleteAsk: 'k1' });
  assert.deepEqual(gone.asks.map((a) => [a.id, !!a.deleted]), [['k1', true], ['k2', false]]);
  const back = await library.updateWebMark(ctx, url, 'h1', { pos: null });
  assert.equal(back.pos, null);
  // what is not the caller's to set stays as it was
  const same = await library.updateWebMark(ctx, url, 'h1', { id: 'other', asks: [], style: null });
  assert.deepEqual([same.id, same.asks.length, same.style], ['h1', 2, PAPER]);
});

test('a page zooms through the steps with the keys and smoothly with a pinch, between a quarter and five times', () => {
  const { nextZoom } = require('../src/main/browser/views.cjs');
  assert.equal(nextZoom(1, { step: 1 }), 1.1);
  assert.equal(nextZoom(1, { step: -1 }), 0.9);
  assert.equal(nextZoom(1.18, { step: 1 }), 1.25, 'from between two steps, the next one up');
  assert.equal(nextZoom(5, { step: 1 }), 5);
  assert.equal(nextZoom(0.25, { step: -1 }), 0.25);
  assert.ok(nextZoom(1, { by: -10 }) > 1 && nextZoom(1, { by: -10 }) < 1.2, 'fingers apart zoom in a little');
  assert.ok(nextZoom(1, { by: 10 }) < 1);
  assert.equal(nextZoom(4.9, { by: -100 }), 5);
});

test('a question from an annotation starts on Sonnet high, or Sol high on Codex, whatever was picked last in a document', () => {
  const { forAnnotation } = require('../src/main/bart/in-force.cjs');
  const models = { provider: 'anthropic', providers: {
    anthropic: { models: { sonnet: {}, opus: {}, fable: {} }, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], start: { model: 'fable', effort: 'max' } },
    openai: { models: { luna: {}, sol: {}, astra: {} }, efforts: ['low', 'medium', 'high', 'xhigh', 'ultra'], start: { model: 'astra', effort: 'ultra' } } } };
  assert.deepEqual(forAnnotation(models).providers.anthropic.start, { model: 'sonnet', effort: 'high' });
  assert.deepEqual(forAnnotation({ ...models, provider: 'openai' }).providers.openai.start, { model: 'sol', effort: 'high' });
  assert.deepEqual(models.providers.anthropic.start, { model: 'fable', effort: 'max' }, 'the list read is not changed');
  const other = { provider: 'local', providers: { local: { models: { a: {} }, efforts: ['high'] } } };
  assert.equal(forAnnotation(other), other, 'a provider with no such step keeps its own');
});

test('a note with no passage: typing after a click on an empty place starts one; where it is, is three numbers', () => {
  const key = (k, at) => PAGE.pageKey({ key: k, meta: false, ctrl: false, alt: false, composing: false }, at);
  assert.equal(key('h', { spot: true }), 'spot');
  assert.equal(key('Escape', { spot: true }), 'unspot');
  assert.equal(key('Enter', { spot: true }), null);
  assert.equal(key('h', { spot: true, field: true }), null, 'never while a field of the page has the keyboard');
  assert.equal(key('h', { spot: true, selection: true }), 'type', 'a selection comes first');
  assert.deepEqual(PAGE.spotInput({ x: 10.4, y: 2000.6, vw: 1200 }), { x: 10, y: 2001, vw: 1200 });
  assert.deepEqual(PAGE.spotInput({ x: 10, y: 20, vw: 1200, room: 150.2 }), { x: 10, y: 20, vw: 1200, room: 150 });
  for (const bad of [null, {}, { x: -1, y: 0, vw: 100 }, { x: 0, y: 0, vw: 0 }, { x: 'a', y: 0, vw: 1 }]) assert.equal(PAGE.spotInput(bad), null);
});

test('a note may start with @create: it asks, as @bart does, and the agent goes with the question', async () => {
  assert.deepEqual(PAGE.noteParts('@create a diagram of this'), { lead: '', label: '@create', rest: ' a diagram of this' });
  assert.equal(PAGE.noteQuestion('@Create a diagram of this'), 'a diagram of this');
  assert.deepEqual(PAGE.noteParts('@creature'), { lead: '', label: '', rest: '@creature' });
});

test('→ and ← go to the next and the previous of the person\'s marks, in reading order, and stop at either end (2026-11-22)', () => {
  const { pageKey, stepMark } = PAGE;
  const k = (key, more = {}) => ({ key, meta: false, ctrl: false, alt: false, composing: false, ...more });
  assert.equal(pageKey(k('ArrowRight'), { marks: true }), 'next');
  assert.equal(pageKey(k('ArrowLeft'), { marks: true, focused: true }), 'prev', 'with one in focus too');
  assert.equal(pageKey(k('ArrowRight'), { marks: false }), null, 'a page with none of the person\'s marks keeps its arrows');
  assert.equal(pageKey(k('ArrowRight'), { marks: true, field: true }), null, 'not while a field has the keyboard');
  assert.equal(pageKey(k('ArrowRight'), { marks: true, selection: true }), null, 'not while a selection is being made');
  assert.equal(pageKey(k('ArrowRight', { shift: true }), { marks: true }), null, 'Shift and an arrow selects');
  assert.equal(pageKey(k('ArrowRight', { meta: true }), { marks: true }), null);
  assert.equal(pageKey(k('ArrowDown'), { marks: true }), null, 'up and down scroll');
  const list = [{ id: 'c', top: 900, left: 40 }, { id: 'a', top: 100, left: 300 }, { id: 'b2', top: 400, left: 500 }, { id: 'b1', top: 400, left: 80 }, { id: 'x', top: NaN }];
  assert.equal(stepMark(list, 'a', 1), 'b1', 'down the page, then across');
  assert.equal(stepMark(list, 'b1', 1), 'b2');
  assert.equal(stepMark(list, 'b2', -1), 'b1');
  assert.equal(stepMark(list, 'c', 1), null, 'the last: nowhere on');
  assert.equal(stepMark(list, 'a', -1), null, 'the first: nowhere back');
  assert.equal(stepMark(list, null, 1, 350), 'b1', 'none in focus: the first at or below the top of the view');
  assert.equal(stepMark(list, null, -1, 350), 'a', 'or the last above it');
  assert.equal(stepMark(list, null, 1, 2000), null);
  assert.equal(stepMark(list, 'gone', 1, 0), 'a', 'one in focus that is no longer there counts as none');
  assert.equal(stepMark([], null, 1), null);
});
