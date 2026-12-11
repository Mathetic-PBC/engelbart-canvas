'use strict';

// Quick capture, 2026-11-22 round (Hudson: a × on the bar; ⌘K's pill and Today's note under it; "find a way to make it
// faster"; the bar stayed when a press landed elsewhere until 2026-11-28, when it closes again and can be dragged): the
// parts that can be held without a window. The bar itself is
// scripts/smoke-capture.cjs; the timings are scripts/probe-capture-speed.cjs and scripts/probe-capture-reader.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const db = require('../src/main/store/db.cjs');
const projects = require('../src/main/store/projects.cjs');
const daily = require('../src/main/store/daily.cjs');
const models = require('../src/main/bart/models.cjs');
const { createCapture } = require('../src/main/capture/actions.cjs');
const { createClassifier, PREFETCH_MOST } = require('../src/main/capture/classify.cjs');
const { createCaptureWindow } = require('../src/main/capture/window.cjs');

test.after(async () => { await db.closeAll(); });

/* ------------------------------------------------------------------ the windows: a press elsewhere closes the bar; a drag moves it */

function fakeElectron() {
  const made = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.destroyed = false; this.visible = false; this.focusedNow = false; this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
      this.webContents = Object.assign(new EventEmitter(), { sent: [], send: (channel, payload) => this.webContents.sent.push([channel, payload]), setWindowOpenHandler() {}, focus: () => { this.focusedNow = true; } });
      made.push(this);
    }
    setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setHiddenInMissionControl() {} setIgnoreMouseEvents() {}
    loadURL() { setImmediate(() => this.webContents.emit('did-finish-load')); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    getBounds() { return this.bounds; } setBounds(b) { this.bounds = b; }
    show() { this.visible = true; this.focusedNow = true; } showInactive() { this.visible = true; } hide() { this.visible = false; this.focusedNow = false; }
    isFocused() { return this.focusedNow; }
  }
  const screen = { getCursorScreenPoint: () => ({ x: 5, y: 5 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1800, height: 1100 } }) };
  return { BrowserWindow, screen, made };
}

test('the bar closes when the keyboard goes elsewhere (2026-11-28, as before 2026-11-22); ⌘⌘ gives it back to a bar up without it', async () => {
  for (const headless of [false, true]) {
    const { BrowserWindow, screen, made } = fakeElectron();
    const closed = [];
    const win = createCaptureWindow({ BrowserWindow, screen, preload: 'x', headless, onClosed: (why) => closed.push(why) });
    assert.equal(await win.show({ front: {}, timing: {} }), true);
    const overlay = made[1];
    assert.equal(win.focused(), true, 'shown, it has the keyboard');
    // a press on another app: closed, its page told
    overlay.focusedNow = false; overlay.emit('blur');
    assert.deepEqual([win.shown, closed, overlay.webContents.sent.at(-1)], [false, ['blur'], ['capture:closed', { why: 'blur' }]], `${headless ? 'hidden' : 'desktop'}: closed by a press elsewhere`);
    overlay.emit('blur');
    assert.deepEqual(closed, ['blur'], 'a second blur closes nothing more');
    assert.equal(win.refocus(), false, 'nothing to give the keyboard back to');
    // shown again, and shown without the keyboard (should it ever be): ⌘⌘'s refocus gives it back and it stays
    assert.equal(await win.show({ front: {}, timing: {} }), true);
    if (!headless) { overlay.focusedNow = false; assert.equal(win.focused(), false); }
    assert.equal(win.refocus(), true);
    assert.deepEqual([win.focused(), win.shown], [true, true]);
    // closed as before too: its ×, Escape (the page asks), ⌘⌘ while it has the keyboard
    win.hide('asked');
    assert.deepEqual([win.shown, closed, overlay.webContents.sent.at(-1)], [false, ['blur', 'asked'], ['capture:closed', { why: 'asked' }]]);
    assert.ok(Number.isFinite(overlay.webContents.sent.find(([channel]) => channel === 'capture:open')[1].timing.sent), 'the opening is timed');
    win.destroy();
  }
});

test('while Bart answers, and until the finished answer has been looked at, a press elsewhere leaves the bar up (2026-12-01); looked at, the next press elsewhere closes it', async () => {
  for (const headless of [false, true]) {
    const { BrowserWindow, screen, made } = fakeElectron();
    const closed = [];
    const win = createCaptureWindow({ BrowserWindow, screen, preload: 'x', headless, onClosed: (why) => closed.push(why) });
    await win.show({ front: {}, timing: {} });
    const overlay = made[1];
    // the page says an answer is coming: a press on another app leaves it up, without the keyboard
    win.hold(true);
    overlay.focusedNow = false; overlay.emit('blur');
    assert.deepEqual([win.shown, closed, win.away, win.focused()], [true, [], true, false], `${headless ? 'hidden' : 'desktop'}: held up through a press elsewhere`);
    overlay.emit('blur');
    assert.deepEqual([win.shown, closed], [true, []], 'and through another');
    // the answer finished and the pointer went over it: let go, and the bar takes the keyboard back
    assert.equal(win.hold(false), true, 'given the keyboard back');
    assert.deepEqual([win.away, win.focused(), win.shown], [false, true, true]);
    // so the next press elsewhere closes it
    overlay.focusedNow = false; overlay.emit('blur');
    assert.deepEqual([win.shown, closed], [false, ['blur']]);
    // let go while it still has the keyboard: nothing to give back; a press elsewhere then closes it
    await win.show({ front: {}, timing: {} });
    assert.equal(win.held, false, 'a new opening is not held');
    win.hold(true);
    assert.equal(win.hold(false), false);
    overlay.focusedNow = false; overlay.emit('blur');
    assert.deepEqual([win.shown, closed], [false, ['blur', 'blur']]);
    // held, the × / Escape (the page asks) and ⌘⌘ while it has the keyboard close it as ever
    await win.show({ front: {}, timing: {} });
    win.hold(true);
    win.hide('asked');
    assert.deepEqual([win.shown, win.held, closed.at(-1)], [false, false, 'asked']);
    // held and away, ⌘⌘ gives it the keyboard back (focused() false: index.cjs trigger refocuses rather than closing)
    await win.show({ front: {}, timing: {} });
    win.hold(true);
    overlay.focusedNow = false; overlay.emit('blur');
    assert.equal(win.focused(), false);
    assert.equal(win.refocus(), true);
    assert.deepEqual([win.focused(), win.away], [true, false]);
    win.destroy();
  }
});

test('Resume: the last conversation with Chat in the bar, while asking Chat was the last thing done there (2026-12-11)', () => {
  const { createResume } = require('../src/main/capture/resume.cjs');
  const resume = createResume();
  assert.deepEqual([resume.available(), resume.snapshot()], [false, null], 'nothing asked yet');
  // asked, still being answered: shown, the turn followed by its id
  const held = { noteId: 'n1', name: '12-11-2026', turns: [], live: { id: 'sA', asked: 'what did @[Trails](lib:abc) say?', step: 'Sonnet · high', lines: ['so far'], activity: 'Reading' } };
  resume.chat('sA', held);
  assert.equal(resume.available(), true);
  assert.deepEqual(resume.snapshot(), { thread: 'sA', noteId: 'n1', name: '12-11-2026', turns: [], live: { id: 'sA', asked: 'what did @Trails say?', lines: ['so far'], step: 'Sonnet · high', activity: 'Reading' } });
  // answered, then a reply answered: every turn, as the bar drew it
  held.live = null;
  held.turns.push({ question: 'what did @[Trails](lib:abc) say?', answer: 'They link.', id: 'sA', body: ['They link [1].'], names: { 1: 'Trails' }, foot: 'Chat · Sonnet · high · 3 s', step: 'Sonnet · high' });
  held.turns.push({ question: 'and why?', answer: 'Because.' });
  const shown = resume.snapshot();
  assert.deepEqual(shown.turns.map((t) => [t.id, t.asked, t.lines, t.foot]), [['sA', 'what did @Trails say?', ['They link [1].'], 'Chat · Sonnet · high · 3 s'], ['sA-1', 'and why?', ['Because.'], '']]);
  assert.equal(shown.live, null);
  // something else done in the bar: no Resume
  resume.other();
  assert.deepEqual([resume.available(), resume.snapshot()], [false, null]);
  // a conversation whose only question failed: nothing to resume
  resume.chat('sB', { turns: [], live: null });
  assert.equal(resume.available(), false);
});

test('the bar is dragged by its page: both windows move by the pointer\'s travel from the press, for that opening', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  // setPosition, and a parent that carries its child along when it moves (as macOS may): the overlay must still end where it goes
  BrowserWindow.prototype.setPosition = function setPosition(x, y) { this.bounds = { ...this.bounds, x, y }; };
  const win = createCaptureWindow({ BrowserWindow, screen, preload: 'x', headless: true });
  assert.equal(win.dragStart(), false, 'nothing to drag before it is shown');
  await win.show({ front: {} });
  const [glass, overlay] = made;
  const carry = glass.setBounds.bind(glass);
  glass.setBounds = (b) => { const was = glass.bounds; carry(b); overlay.bounds = { ...overlay.bounds, x: overlay.bounds.x + b.x - was.x, y: overlay.bounds.y + b.y - was.y }; };
  win.setBar({ x: 24, y: 14, width: 560, height: 48 });
  const at = { ...overlay.bounds }, glassAt = { ...glass.bounds };
  assert.equal(win.dragTo(10, 10), false, 'no move without a press');
  assert.equal(win.dragStart(), true);
  win.dragTo(30, -5);
  win.dragTo(120.4, 80.6);
  assert.deepEqual([overlay.bounds.x - at.x, overlay.bounds.y - at.y], [120, 81], 'from where the press began, not added up');
  assert.deepEqual([glass.bounds.x - overlay.bounds.x, glass.bounds.y - overlay.bounds.y, glass.bounds.width, glass.bounds.height], [24, 14, 560, 48], 'the glass under the bar');
  assert.equal(win.dragTo(Number.NaN, 0), false);
  win.dragEnd();
  assert.equal(win.dragTo(500, 500), false, 'let go: no more moves');
  // the next opening is placed where it always opens (the carrying stand-in is for the drag alone: the windows are hidden
  // when show() places them)
  glass.setBounds = carry;
  win.hide('asked');
  await win.show({ front: {} });
  assert.deepEqual([overlay.bounds.x, overlay.bounds.y, glass.bounds.x, glass.bounds.y], [at.x, at.y, glassAt.x, glassAt.y]);
  assert.equal(win.dragTo(5, 5), false, 'a drag does not outlive its opening');
  win.destroy();
});

/* ------------------------------------------------------------------ the reader, read ahead of Enter */

test('the reader reads what is typed ahead of Enter: the same words take what it said, other words the run started for them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-ahead-'));
  const children = [];
  // a run held ready: answers each line written to it, after `delay`
  const spawn = (reply, delay = 5) => (_shell, _args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.killed = false; child.sent = []; child.env = options.env;
    child.stdin = Object.assign(new EventEmitter(), { write: (line) => { child.sent.push(JSON.parse(line)); setTimeout(() => child.stdout.emit('data', `${JSON.stringify({ type: 'result', is_error: false, result: reply })}\n`), delay); } });
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close')); };
    children.push(child);
    return child;
  };
  const cold = [];
  const run = (_shell, _args, _options, done) => { cold.push(1); done(null, `${JSON.stringify({ type: 'result', is_error: false, result: '{"kind":"remember"}' })}\n`); };
  const reader = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run, spawn: spawn('{"kind":"question"}') });
  reader.warm();
  assert.equal(children.length, 1);
  // the typing rested: read on the run held ready, and another started for Enter
  assert.equal(reader.prefetch('explain transfer-appropriate processing'), true);
  assert.equal(children.length, 2, 'a run ready for Enter on other words');
  assert.match(children[0].sent[0].message.content, /explain transfer-appropriate processing/);
  assert.equal(reader.prefetch('explain transfer-appropriate processing'), false, 'the same words are not read twice');
  // Enter on the same words: what was read ahead, with nothing more asked
  const same = await reader('explain transfer-appropriate processing');
  assert.deepEqual([same.kind, same.by, same.ahead, children[1].sent.length, cold.length], ['question', 'model', true, 0, 0]);
  // read ahead, then other words: the run started for Enter answers them
  assert.equal(reader.prefetch('margin notes as retrieval cues'), true);
  assert.match(children[1].sent[0].message.content, /margin notes as retrieval cues\n/, 'read on the run started after the last one');
  const other = await reader('margin notes as retrieval cues, and spacing');
  assert.deepEqual([other.kind, other.warm, !!other.ahead, cold.length], ['question', true, false, 0]);
  assert.match(children.at(-1).sent[0].message.content, /margin notes as retrieval cues, and spacing/);
  // words typed while one is being read wait for it, the latest only
  const slow = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run, spawn: spawn('{"kind":"remember"}', 30) });
  slow.warm();
  const base = children.length;
  slow.prefetch('a'); slow.prefetch('ab'); slow.prefetch('abc');
  assert.equal(children[base - 1].sent.length, 1, 'one read at a time');
  const late = await slow('abc');
  assert.equal(late.kind, 'remember');
  // at most PREFETCH_MOST for each opening; closing starts the count again
  const many = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run, spawn: spawn('{"kind":"remember"}', 0) });
  many.warm();
  let taken = 0;
  for (let i = 0; i < PREFETCH_MOST + 3; i++) { if (many.prefetch(`line ${i}`)) taken += 1; await new Promise((resolve) => setTimeout(resolve, 15)); }
  assert.equal(taken, PREFETCH_MOST);
  many.cool();
  many.warm();
  assert.equal(many.prefetch('after closing'), true);
  many.cool(); reader.cool(); slow.cool();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing typed is left on disk');
});

/* ------------------------------------------------------------------ today's note: found by its id, opened from the bar */

test('today\'s note is found by its id after the first time, and looked for again when it is gone or renamed', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-daily-cache-'));
  const real = await db.openLibraryDb(root);
  let lists = 0;
  const libraryDb = new Proxy(real, { get: (target, key) => (key === 'list' ? async (...args) => { lists += 1; return target.list(...args); } : target[key]) });
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb };
  const at = new Date('2026-11-22T10:00:00Z');
  const first = await daily.ensureDaily(ctx, at);
  const afterFirst = lists;
  const again = await daily.ensureDaily(ctx, at);
  const third = await daily.ensureDaily(ctx, at);
  assert.deepEqual([again.made, again.row.id, third.row.id, lists], [false, first.row.id, first.row.id, afterFirst], 'the library is not listed again for it');
  // renamed: no longer today's, so today's is looked for (and made) again
  await real.rename(first.row.id, 'renamed');
  const fresh = await daily.ensureDaily(ctx, at);
  assert.deepEqual([fresh.made, fresh.row.name, fresh.row.id !== first.row.id, lists > afterFirst], [true, '11-22-2026', true, true]);
});

test('Today\'s note under the bar: made if need be and opened in Engelbart, in the project in front', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-today-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const memex = await projects.createProject(ctx, { name: 'Memex' });
  const revealed = [], told = [];
  const capture = createCapture({
    context: async () => ctx, projects, library: {}, search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async () => { throw new Error('not asked for'); }, addLink: async () => { throw new Error('not asked for'); },
    reveal: (target) => { revealed.push(target); return true; },
    placeNow: () => ({ projectId: memex.id }),
    announce: (channel) => told.push(channel),
    now: () => new Date('2026-11-22T10:00:00Z'),
  });
  const out = await capture.openToday();
  const row = (await ctx.libraryDb.list()).find((item) => item.name === '11-22-2026');
  assert.ok(row && daily.isDaily(row), 'made, as the first capture of the day would');
  assert.deepEqual([out.name, told, revealed], ['11-22-2026', ['engelbart:library-changed'], [{ place: { projectId: memex.id, ref: { kind: 'note', id: row.id }, quote: '' }, flash: false }]]);
  await capture.openToday();
  assert.deepEqual([(await ctx.libraryDb.list()).filter((item) => item.name === '11-22-2026').length, told.length, revealed.length], [1, 1, 2], 'the same note the second time, made once');
});
