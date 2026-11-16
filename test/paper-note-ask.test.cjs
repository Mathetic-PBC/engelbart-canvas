'use strict';

// @bart in a PDF highlight's note (src/renderer/pdf/PaperView.jsx, MATH-27 phase 1, 2026-10-06): the @ menu offers Bart at
// the start of a highlight's note, Enter in a note that starts with @bart asks (Shift+Enter is a new line) with the
// passage, the note and the mark's earlier answers as the turns, and a finished answer from the Stage joins its mark. No
// pdf here: the viewer and its note's field are stand-ins (pdf.js and rough.js are not loaded).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');

function load() {
  globalThis.document = { baseURI: 'file:///app/index.html' };
  const filename = path.join(__dirname, '__PaperView-ask-unit.cjs');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/pdf/PaperView.jsx')], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom', 'pdfjs-dist', 'roughjs'], loader: { '.css': 'empty' } });
  const compiled = new Module(filename, module);
  compiled.paths = module.paths;
  const stubs = { 'pdfjs-dist': { GlobalWorkerOptions: {} }, roughjs: { __esModule: true, default: null } };
  compiled.require = (id) => (id in stubs ? stubs[id] : Module.prototype.require.call(compiled, id));
  compiled._compile(bundled.outputFiles[0].text, filename);
  delete globalThis.document;
  return compiled.exports;
}

const PaperView = load().default;

const ROWS = [
  { kind: 'verb', verb: 'bart', key: 'verb:bart', name: 'Bart' },
  { kind: 'verb', verb: 'note', key: 'verb:note', name: 'Note' },
  { kind: 'item', key: 'r1', row: { id: 'r1', name: 'TutorTrace' }, name: 'TutorTrace' },
];

function field(value) {
  return {
    value, selectionStart: value.length, selectionEnd: value.length, style: {}, scrollHeight: 21, dataset: { mark: 'm1' }, isConnected: true, blurred: 0,
    getBoundingClientRect: () => ({ left: 10, top: 20, bottom: 41, right: 110 }),
    focus() { globalThis.document.activeElement = this; },
    blur() { this.blurred += 1; if (globalThis.document.activeElement === this) globalThis.document.activeElement = null; },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setRangeText(text, a, b) { this.value = this.value.slice(0, a) + text + this.value.slice(b); this.selectionStart = this.selectionEnd = a + text.length; },
  };
}

/** A viewer with one mark on page 2 whose note holds `typed`: a highlight unless `free`, its field focused. */
function viewer(typed, { free = false, asks, props = {} } = {}) {
  const asked = [], drawn = [];
  const all = { mentionItems: () => ROWS, onOpenMention: () => {}, onAsk: (ask) => asked.push(ask), ...props };
  for (const key of Object.keys(all)) if (all[key] === undefined) delete all[key];
  const view = new PaperView(all);
  view.props = all;
  view.setState = (patch) => Object.assign(view.state, typeof patch === 'function' ? patch(view.state) : patch);
  const m = { id: 'm1', rects: free ? [] : [{ x: 0.1, y: 0.2, w: 0.5, h: 0.015 }], side: 'right', y: 0.2, note: typed, text: 'Cohen\'s κ was 0.79 overall', pos: free ? { x: 0.1, y: 0.1 } : null, ...(asks ? { asks } : {}) };
  view.marks = { 2: [m] };
  const ta = field(typed);
  view.find1 = (sel) => (sel === 'textarea[data-mark="m1"]' ? ta : null);
  view.renderMarks = (page) => drawn.push(page);
  let saves = 0, flushed = 0;
  view.scheduleSave = () => { saves += 1; };
  view.flushSave = () => { flushed += 1; };
  // The page's text as pdf.js gives it: a question carries it, around the passage (2026-10-06).
  view.texts = { get: async () => ({ items: [{ str: 'Results.', hasEOL: true }, { str: 'Cohen\'s κ was 0.79 overall, which is good.' }] }) };
  globalThis.document = { activeElement: ta };
  globalThis.requestAnimationFrame = () => 0;
  return { view, m, ta, asked, drawn, saves: () => saves, flushed: () => flushed };
}
const settle = () => new Promise((resolve) => setImmediate(resolve)); // the page's text is read before the question goes
const key = (k, more = {}) => ({ key: k, shiftKey: false, isComposing: false, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more });

test.afterEach(() => { delete globalThis.document; delete globalThis.requestAnimationFrame; });

test('the @ menu offers Bart at the start of a highlight\'s note, and library items as before', () => {
  const { view, m, ta } = viewer('@ba');
  view.noteMention(ta, m, 2);
  assert.deepEqual(view.mentionList().map((r) => r.key), ['verb:bart', 'r1'], 'Bart, and items; not Note');
  const later = viewer('see @ba');
  later.view.noteMention(later.ta, later.m, 2);
  assert.deepEqual(later.view.mentionList().map((r) => r.key), ['verb:bart', 'r1'], 'after the person\'s own words too (2026-11-15): a note asks from anywhere in it');
  const joined = viewer('see@ba');
  joined.view.noteMention(joined.ta, joined.m, 2);
  assert.deepEqual(joined.view.mentionList().map((r) => r.key), ['r1'], 'not inside a word: that asks nothing');
  const twice = viewer('@bart why @ba');
  twice.view.noteMention(twice.ta, twice.m, 2);
  assert.deepEqual(twice.view.mentionList().map((r) => r.key), ['r1'], 'nor in a note that asks already: the first name is the one asked');
  const free = viewer('@ba', { free: true });
  free.view.noteMention(free.ta, free.m, 2);
  assert.deepEqual(free.view.mentionList().map((r) => r.key), ['verb:bart', 'r1'], 'a note typed anywhere asks too (2026-11-12): about its page');
  const none = viewer('@ba', { props: { onAsk: undefined } });
  none.view.noteMention(none.ta, none.m, 2);
  assert.deepEqual(none.view.mentionList().map((r) => r.key), ['r1'], 'nor one with nowhere to send it');
});

test('Bart picked writes @Bart and a space, and the note is saved', () => {
  const { view, m, ta, saves } = viewer('@ba');
  view.noteMention(ta, m, 2);
  view.noteKey(key('Enter'), ta, m, 2);
  assert.equal(ta.value, '@Bart ');
  assert.equal(m.note, '@Bart ');
  assert.equal(saves(), 1);
});

test('Enter in a highlight\'s note that starts with @bart asks: the passage, the note, the question, the page around it, no turns yet; the note shows as text', async () => {
  const { view, m, ta, asked, flushed } = viewer('@bart why is κ = 0.79 good?');
  view.editing = 'm1';
  const enter = key('Enter');
  view.noteKey(enter, ta, m, 2);
  assert.ok(enter.prevented && enter.stopped);
  await settle();
  assert.deepEqual(asked, [{ markId: 'm1', page: 2, quote: 'Cohen\'s κ was 0.79 overall', note: '@bart why is κ = 0.79 good?', question: 'why is κ = 0.79 good?', turns: [], agent: 'bart', pageText: 'Results.\nCohen\'s κ was 0.79 overall, which is good.' }]);
  assert.equal(flushed(), 1, 'what the note says is saved first');
  assert.equal(ta.blurred, 1);
  assert.equal(view.editing, null);
  assert.equal(m.note, '@bart why is κ = 0.79 good?', 'the note keeps what was typed');
});

test('a second @bart on the same mark sends its answers as the turns; the page is found when the caller does not say', async () => {
  const asks = [{ id: 'a1', question: 'why?', answer: 'Because.', meta: {}, at: 'x', pos: null, collapsed: false }];
  const { view, m, ta, asked } = viewer('@Bart and then?', { asks });
  view.noteKey(key('Enter'), ta, m);
  await settle();
  assert.deepEqual(asked.map((a) => [a.question, a.page, a.turns]), [['and then?', 2, [{ question: 'why?', answer: 'Because.' }]]]);
});

test('a page whose text pdf.js cannot give still asks, with no page text', async () => {
  const { view, m, ta, asked } = viewer('@bart why?');
  view.texts = { get: () => Promise.reject(new Error('gone')) };
  view.noteKey(key('Enter'), ta, m, 2);
  await settle();
  assert.deepEqual(asked.map((a) => [a.question, a.pageText]), [['why?', '']]);
});

test('a note typed anywhere asks as a highlight\'s does (2026-11-12): Enter after @bart or @create sends the note and the page around where it sits', async () => {
  for (const [typed, agent] of [['@bart what is this page about?', 'bart'], ['@create a summary of this page', 'create']]) {
    const { view, m, ta, asked } = viewer(typed, { free: true });
    m.text = '';
    const enter = key('Enter');
    view.noteKey(enter, ta, m, 2);
    assert.ok(enter.prevented, 'Enter asks, it adds no line');
    await settle();
    assert.equal(asked.length, 1);
    assert.deepEqual({ markId: asked[0].markId, page: asked[0].page, quote: asked[0].quote, note: asked[0].note, agent: asked[0].agent }, { markId: 'm1', page: 2, quote: '', note: typed, agent });
    assert.ok(asked[0].pageText.includes('Results.'), 'the page\'s words go with it');
  }
});

test('Shift+Enter is a new line; a note without @bart, an empty question or a key still being composed do not ask', async () => {
  const cases = [
    ['@bart why', key('Enter', { shiftKey: true }), {}],
    ['why not', key('Enter'), {}],
    ['me@bart.com why', key('Enter'), {}],
    ['@bart why', key('Enter', { isComposing: true }), {}],
  ];
  for (const [typed, ev, options] of cases) {
    const { view, m, ta, asked } = viewer(typed, options);
    view.noteKey(ev, ta, m, 2);
    assert.equal(ev.prevented, false, `${typed}: a line break, as before`);
    await settle();
    assert.deepEqual(asked, []);
  }
  const empty = viewer('@bart   ');
  const enter = key('Enter');
  empty.view.noteKey(enter, empty.ta, empty.m, 2);
  assert.ok(enter.prevented, 'nothing to ask: Enter adds no line either');
  assert.deepEqual(empty.asked, []);
  // @bart under the person's own words asks (2026-11-15); Enter with the caret above it is a line of their own
  const under = viewer('why\n@bart so?');
  under.ta.selectionStart = under.ta.selectionEnd = 2;
  const above = key('Enter');
  under.view.noteKey(above, under.ta, under.m, 2);
  assert.equal(above.prevented, false, 'above the name: a line break');
  await settle();
  assert.deepEqual(under.asked, []);
  under.ta.selectionStart = under.ta.selectionEnd = under.ta.value.length;
  const below = key('Enter');
  under.view.noteKey(below, under.ta, under.m, 2);
  assert.ok(below.prevented);
  await settle();
  assert.deepEqual(under.asked.map((a) => [a.question, a.note]), [['so?', 'why\n@bart so?']]);
});

test('addAsk: a finished answer joins its mark once, is drawn and saved; again it is neither (main tells every window); a mark that is gone takes nothing', () => {
  const { view, m, drawn, saves } = viewer('@bart why?');
  view.syncOffscreen = () => {};
  const entry = { id: 'a1', question: 'why?', answer: 'Because.', meta: { name: 'Sonnet', effort: 'high' }, at: 'now', pos: null, collapsed: false };
  assert.equal(view.addAsk(2, 'm1', entry), true);
  assert.equal(view.addAsk(2, 'm1', entry), true, 'here already');
  assert.deepEqual(m.asks, [entry]);
  assert.deepEqual(drawn, [2]);
  assert.equal(saves(), 1);
  assert.equal(view.addAsk(2, 'gone', entry), false);
  assert.equal(view.addAsk(5, 'm1', entry), false);
});

/* ------------------------------------------------------------------------------------------------ follow-ups (2026-10-06) */

// A click on one of an answer's buttons in the thread's popup (2026-11-11: threadClick; an answer's own box until then).
const actClick = (what, askId = '') => {
  const act = { dataset: { act: what, ask: askId }, textContent: '', isConnected: true };
  return { target: { closest: (sel) => (sel === '[data-act]' ? act : null) }, preventDefault() {}, stopPropagation() {} };
};

test('@bart on a part of a selection across pages sends the whole passage, page by page; so does Continue in workspace', async () => {
  const continued = [];
  const { view, m, ta, asked } = viewer('@bart what does this claim?', { props: { onContinueAsk: (x) => continued.push(x) } });
  m.group = 'g1';
  view.marks[3] = [{ id: 'm2', group: 'g1', rects: [{ x: 0.1, y: 0.05, w: 0.4, h: 0.015 }], side: 'right', y: 0.05, note: null, text: 'across 480 students' }];
  view.marks[1] = [{ id: 'm0', group: 'g2', rects: [{ x: 0.1, y: 0.05, w: 0.4, h: 0.015 }], y: 0.05, note: null, text: 'another selection' }];
  view.noteKey(key('Enter'), ta, m, 2);
  await settle();
  assert.equal(asked[0].quote, 'Cohen\'s κ was 0.79 overall\nacross 480 students');
  const a = { id: 'a1', question: 'what does this claim?', answer: 'That.', meta: { foot: 'Sonnet · high · 3 s' } };
  m.asks = [a];
  view.threadClick(actClick('continue', 'a1'), m, 2);
  assert.equal(continued[0].quote, 'Cohen\'s κ was 0.79 overall\nacross 480 students');
});

/** The paper's host, a note's field and a button on it, a button elsewhere (the Stage's), and the page itself. */
function keyboard(view, ta) {
  const body = { nodeName: 'BODY' };
  const inside = { closest: () => null }; // something of the paper's that is no control
  const button = { closest: (sel) => (sel.includes('button') ? button : null) };
  const outside = { closest: (sel) => (sel.includes('button') ? outside : null) };
  const editor = { closest: (sel) => (sel.includes('contenteditable') ? editor : null) };
  ta.closest = (sel) => (sel.includes('textarea') ? ta : null);
  const held = new Set([ta, inside, button]);
  view.host.current = { dataset: {}, contains: (t) => held.has(t) };
  view.root.current = { contains: (t) => held.has(t) };
  globalThis.document.body = body;
  return { body, inside, button, outside, editor };
}
const keyEv = (target, more = {}) => ({ target, key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more });

test('Space is never the paper\'s (no Space-drag to pan since 2026-10-16): it scrolls the pane; a pending selection\'s keys give way to whatever has the keyboard', () => {
  const { view, ta } = viewer('a note');
  const { body, inside, button, outside, editor } = keyboard(view, ta);
  for (const target of [ta, button, outside, editor, body, inside]) {
    const ev = keyEv(target, { key: ' ', code: 'Space' });
    view.onKeyCapture(ev);
    assert.ok(!ev.prevented && !ev.stopped, 'Space goes where it would go');
  }
  // A pending selection's keys: a focused button keeps Space and Enter.
  view.pendingSel = { parts: [] };
  view.addMark = () => { throw new Error('no note'); };
  for (const k of [' ', 'Enter']) {
    const ev = keyEv(button, { key: k, code: k === ' ' ? 'Space' : 'Enter' });
    view.onKeyCapture(ev);
    assert.ok(!ev.prevented && !ev.stopped, `${k === ' ' ? 'Space' : 'Enter'} on a button is the button's`);
  }
});

test('Delete hides an answer and ⌘Z brings it back; meanwhile the next question still sends it, so the session goes on', async () => {
  const now = new Date().toISOString();
  const asks = [
    { id: 'a1', question: 'why?', answer: 'Because.', meta: {}, at: now, pos: null, collapsed: false },
    { id: 'a2', question: 'and?', answer: 'Then.', meta: {}, at: now, pos: null, collapsed: false },
  ];
  const { view, m, ta, asked, drawn, saves } = viewer('@bart and after that?', { asks });
  const { body, inside, outside } = keyboard(view, ta);
  view.threadClick(actClick('delete', 'a1'), m, 2);
  view.threadClick(actClick('delete', 'a2'), m, 2);
  assert.deepEqual(m.asks.map((a) => [a.id, !!a.deleted]), [['a1', true], ['a2', true]], 'kept on the mark, not drawn');
  assert.deepEqual(drawn, [2, 2]);
  assert.equal(saves(), 2);
  view.noteKey(key('Enter'), ta, m, 2);
  await settle();
  assert.deepEqual(asked[0].turns, [{ question: 'why?', answer: 'Because.' }, { question: 'and?', answer: 'Then.' }], 'the turns the session heard: it is found again');
  const z = (target, more = {}) => keyEv(target, { key: 'z', metaKey: true, ...more });
  // Not the paper's: the last press was elsewhere, or a field has the keyboard, or it is ⌘⇧Z.
  view.onPointerDown({ target: outside });
  let ev = z(body);
  view.onKeyCapture(ev);
  assert.ok(!ev.prevented, 'the last press was not on the paper');
  view.onPointerDown({ target: inside });
  for (const e of [z(ta), z(outside), z(body, { shiftKey: true })]) { view.onKeyCapture(e); assert.ok(!e.prevented); }
  assert.ok(m.asks.every((a) => a.deleted));
  // The last deleted first.
  ev = z(body);
  view.onKeyCapture(ev);
  assert.ok(ev.prevented && ev.stopped);
  assert.deepEqual(m.asks.map((a) => [a.id, 'deleted' in a]), [['a1', true], ['a2', false]]);
  assert.deepEqual(drawn, [2, 2, 2]);
  assert.equal(saves(), 3);
  ev = z(inside, { metaKey: false, ctrlKey: true });
  view.onKeyCapture(ev);
  assert.ok(ev.prevented, 'Ctrl+Z as well');
  assert.ok(m.asks.every((a) => !('deleted' in a)));
  ev = z(body);
  view.onKeyCapture(ev);
  assert.ok(!ev.prevented && !ev.stopped, 'nothing left to bring back: the key is the app\'s');
  // One gone meanwhile is passed over.
  view.threadClick(actClick('delete', 'a1'), m, 2);
  m.asks = [asks[1]];
  ev = z(body);
  view.onKeyCapture(ev);
  assert.ok(!ev.prevented);
});

/* ------------------------------------------------------------------------------------------------ the thread (2026-11-11) */

// What Bart is doing is no box in the card any more (runBox, fillRun went 2026-11-11): the card has one folded line
// (test/paper-canvas-zoom.test.cjs) and the whole exchange is the thread's popup, drawn by render. Its buttons:
const tree = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const each of node) tree(each, out); return out; }
  out.push(node);
  if (node.props) tree(node.props.children, out);
  return out;
};
const withProp = (root, name, value) => tree(root).filter((el) => el.props && (value === undefined ? el.props[name] != null : el.props[name] === value));

test('the thread\'s popup shows the passage, the note, each answer and what is being written; Stop, steps and × are its buttons', () => {
  const stopped = [], dismissed = [];
  const asks = [{ id: 'a1', question: 'why?', answer: 'Because.', meta: {}, at: 'x' }];
  const { view, m } = viewer('@bart and then?', { asks, props: { onStopAsk: (id) => stopped.push(id), onDismissAsk: (id) => dismissed.push(id), onCopyText: () => {}, onContinueAsk: () => {} } });
  assert.equal(view.renderThread(), null, 'closed: nothing');
  view.props.pendingAsks = [{ askId: 'h1', markId: 'm1', page: 2, question: 'and then?', activity: 'Reading', log: ['Read tutortrace.pdf'] }];
  view.openThread('m1', 2);
  let card = view.renderThread();
  assert.equal(withProp(card, 'data-thread-quote').length, 1, 'the passage');
  assert.equal(withProp(card, 'data-thread-note').length, 1, 'the note');
  assert.deepEqual(withProp(card, 'data-thread-ask').map((el) => el.props['data-thread-ask']), ['a1']);
  assert.deepEqual(withProp(card, 'data-act').map((el) => [el.props['data-act'], el.props['data-ask'] || '']), [['close', ''], ['continue', 'a1'], ['copy', 'a1'], ['delete', 'a1'], ['stop', 'h1'], ['log', 'h1']], 'no Collapse: the exchange is folded in the card already');
  const label = withProp(card, 'data-run-label')[0];
  assert.equal(label.props.className, 'eb-wave', 'what Bart is doing waves; no spinner');
  assert.equal(label.props.children, 'Bart · Reading');
  assert.doesNotMatch(JSON.stringify(tree(card).map((el) => el.props && el.props.style)), /card-spin/);
  view.threadClick(actClick('stop', 'h1'), m, 2);
  assert.deepEqual(stopped, ['h1']);
  // A failure: × in Stop's place, and why.
  view.props.pendingAsks = [{ askId: 'h1', markId: 'm1', page: 2, question: 'and then?', error: 'The CLI quit.' }];
  card = view.renderThread();
  assert.deepEqual(withProp(card, 'data-act').map((el) => el.props['data-act']).slice(-1), ['dismiss']);
  assert.ok(tree(card).some((el) => el.props && el.props.children === 'The CLI quit.'));
  view.threadClick(actClick('dismiss', 'h1'), m, 2);
  assert.deepEqual(dismissed, ['h1']);
  // The last answer deleted with nothing being written: the popup closes.
  view.props.pendingAsks = [];
  view.threadClick(actClick('delete', 'a1'), m, 2);
  assert.equal(view.state.thread, null);
  // Escape closes it wherever the keyboard is, and the paper takes no other key while it is open.
  view.openThread('m1', 2);
  const back = { key: 'Backspace', prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} };
  view.onKeyCapture(back);
  assert.ok(!back.prevented, 'not the paper\'s: the mark under the popup is not removed');
  assert.deepEqual(view.marks[2], [m]);
  view.onKeyCapture({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(view.state.thread, null);
});

test('asking again from the thread\'s field sends the question with the exchange so far, the note left as it is', async () => {
  const asks = [{ id: 'a1', question: 'why?', answer: 'Because.', meta: {}, at: new Date().toISOString() }];
  const { view, m, asked } = viewer('@bart why?', { asks });
  view.askMore(m, 2, '  and after that?  ');
  await settle();
  assert.deepEqual(asked.map((a) => [a.markId, a.page, a.note, a.question, a.turns]), [['m1', 2, '@bart why?', 'and after that?', [{ question: 'why?', answer: 'Because.' }]]]);
  assert.equal(m.note, '@bart why?');
  view.askMore(m, 2, '   ');
  await settle();
  assert.equal(asked.length, 1, 'nothing asked of nothing');
});

