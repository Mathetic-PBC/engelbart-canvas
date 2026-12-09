'use strict';

// A Bart conversation's window kept in the sidebar (2026-11-30, Hudson: "allow me to drag these windows into the sidebar.
// To essentially hide them, but then I can grab them very easily again ... if I drag them into the sidebar, a new section
// should appear that says Windows, and then I can drag each one there or drag it back out"). The pure part
// (model/bart-window.js: where a point falls, where a pulled window goes, what is remembered and read back) and main's
// (a window of its own drawn as its bar alone while held over the sidebar). scripts/smoke-bart-window.cjs drives it in the
// real app, hidden.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { attachBartWindow, moveBartWindow, bartWindowOptions } = require('../src/main/bart-window-out.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/bart-window.js')).href);
const VIEW = { width: 1440, height: 900 };

test('a point is over the sidebar when inside its box; a sidebar folded away (no size) holds nothing', async () => {
  const { within } = await load();
  const side = { left: 0, top: 46, right: 300, bottom: 900 };
  for (const p of [[0, 46], [150, 400], [299, 899]]) assert.equal(within({ x: p[0], y: p[1] }, side), true, `${p}`);
  for (const p of [[300, 400], [150, 45], [150, 900], [-1, 400]]) assert.equal(within({ x: p[0], y: p[1] }, side), false, `${p}`);
  assert.equal(within({ x: 0, y: 0 }, { left: 0, top: 0, right: 0, bottom: 0 }), false, 'display:none');
  assert.equal(within(null, side), false);
});

test('a point on the screen in the app window\'s px: the Mac\'s window is all page; a framed one loses its frame', async () => {
  const { toAppPoint } = await load();
  const mac = { screenX: 200, screenY: 80, outerWidth: 1440, outerHeight: 900, innerWidth: 1440, innerHeight: 900 };
  assert.deepEqual(toAppPoint({ x: 350, y: 500 }, mac), { x: 150, y: 420 });
  assert.deepEqual(toAppPoint({ x: 150, y: 70 }, mac), { x: -50, y: -10 }, 'off it, on its left and above');
  const framed = { screenX: 0, screenY: 0, outerWidth: 1456, outerHeight: 939, innerWidth: 1440, innerHeight: 900 }; // 8px sides, 31px title bar
  assert.deepEqual(toAppPoint({ x: 8, y: 31 }, framed), { x: 0, y: 0 });
});

test('pulled off the sidebar, it goes under the pointer by its bar, its size kept, within reach', async () => {
  const { pulledBox, BAR_H } = await load();
  assert.deepEqual(pulledBox({ x: 900, y: 96, w: 460, h: 520 }, { x: 420, y: 300 }, VIEW), { x: 360, y: 300 - BAR_H / 2, w: 460, h: 520 });
  const narrow = pulledBox({ x: 0, y: 0, w: 100, h: 100 }, { x: 500, y: 500 }, VIEW);
  assert.deepEqual([narrow.w, narrow.h], [420, 240], 'never under the least it can be used at');
  assert.equal(narrow.x, 440, 'held 60px in from its left');
  const high = pulledBox({ x: 0, y: 0, w: 460, h: 520 }, { x: 500, y: 5 }, VIEW);
  assert.equal(high.y, 0, 'its bar never above the window\'s top');
});

test('a document\'s key reads back to what reads the document, and nothing else does', async () => {
  const { refOfKey } = await load();
  assert.deepEqual(refOfKey('ws:mk3a9'), { kind: 'workspace', workspaceId: 'mk3a9' });
  assert.deepEqual(refOfKey('note:n-81x'), { kind: 'note', id: 'n-81x' });
  assert.deepEqual(refOfKey('project'), { kind: 'project' });
  assert.deepEqual(refOfKey('archive:mk3a9:2026-11-30T10:00.md'), { kind: 'archive', workspaceId: 'mk3a9', file: '2026-11-30T10:00.md' });
  for (const key of ['', 'ws:', 'note:', 'bartwin:x', 'ws:a b', null, undefined, 'archive:x']) assert.equal(refOfKey(key), null, String(key));
});

const win = (id, over = {}) => ({ id, docKey: 'ws:w1', found: { anchor: '@chat why?', nth: 0 }, at: 0, title: 'why?', box: { x: 10.4, y: 20, w: 460, h: 520 }, out: null, kept: null, ...over });

test('remembered: every window, kept or open, in the app or on the desktop, per project, in the order drawn', async () => {
  const { writeWindows, readWindows } = await load();
  const before = { other: [{ id: 'z' }] };
  const all = writeWindows(before, 'p1', [
    win('a', { kept: { at: 30, out: null } }),
    win('b', { carry: { n: 1, x: 3, y: 4 }, raise: 2 }),
    win('c', { kept: { at: 10, out: { x: -300, y: 40, w: 500, h: 600 } }, out: { x: 1, y: 1, w: 1, h: 1 } }),
    win('d', { out: { x: 1900.4, y: 100, w: 500, h: 620 } }),
  ]);
  assert.deepEqual(all.other, before.other, 'another project\'s are untouched');
  assert.deepEqual(all.p1.map((one) => one.id), ['a', 'b', 'c', 'd'], 'kept and open, as drawn (the one in front last)');
  assert.deepEqual(Object.keys(all.p1[1]).sort(), ['at', 'box', 'docKey', 'found', 'id', 'kept', 'out', 'title'], 'nothing drawn-only (carry, raise) is kept');
  assert.deepEqual(all.p1[1].box, { x: 10, y: 20, w: 460, h: 520 });
  assert.equal(all.p1[2].out, null, 'kept: where it goes back to is its kept place, not where it was drawn');
  assert.deepEqual(all.p1[3].out, { x: 1900, y: 100, w: 500, h: 620 }, 'on the desktop: where');
  const back = readWindows(JSON.parse(JSON.stringify(all)), 'p1');
  assert.deepEqual(back.map((one) => [one.id, one.kept && one.kept.at, one.out && one.out.x]), [['a', 30, null], ['b', null, null], ['c', 10, null], ['d', null, 1900]]);
  assert.deepEqual(back[2].kept.out, { x: -300, y: 40, w: 500, h: 600 });
  assert.equal(writeWindows(all, 'p1', []).p1, undefined, 'none: the project has no entry');
});

test('read back, what does not read as a window is left out', async () => {
  const { readWindows } = await load();
  const good = { id: 'k1', docKey: 'note:n1', found: { anchor: '@chat x', nth: 0 }, at: 2, title: 'x', box: { x: 1, y: 2, w: 460, h: 520 }, kept: { at: 5, out: null } };
  const bad = [
    null, 'k', { ...good, id: 'K!' }, { ...good, id: 'k1' }, { ...good, id: 'k3', docKey: 'bartwin:x' },
    { ...good, id: 'k4', found: { anchor: 3, nth: 0 } }, { ...good, id: 'k5', found: { anchor: 'a', nth: -1 } },
    { ...good, id: 'k6', box: { x: 1, y: 2, w: 'wide', h: 5 } }, { ...good, id: 'k7', kept: {} },
  ];
  assert.deepEqual(readWindows({ p: [good, ...bad, { ...good, id: 'k8', kept: null }] }, 'p').map((one) => one.id), ['k1', 'k8'], 'a second k1 is the same window');
  assert.deepEqual(readWindows({ p: 'nope' }, 'p'), []);
  assert.deepEqual(readWindows(null, 'p'), []);
  assert.equal(readWindows({ p: [{ ...good, kept: { at: 5, out: { x: 'a' } } }] }, 'p')[0].kept.out, null, 'a broken place to go back to: back in the app instead');
  assert.equal(readWindows({ p: [{ ...good, kept: null, out: { x: 1, y: 2, w: 'x', h: 3 } }] }, 'p')[0].out, null, 'a broken place on the desktop: in the app instead');
});

test('the page is told of a window of its own closed by the person, never of one the app closed by going', () => {
  const sent = [];
  const make = (quitting = () => false) => {
    const opener = Object.assign(new EventEmitter(), { id: 4, isDestroyed: () => false, send: (...a) => sent.push(a) });
    const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    const child = Object.assign(new EventEmitter(), { webContents: contents, destroyed: false, isDestroyed() { return this.destroyed; }, setAlwaysOnTop() {}, setVisibleOnAllWorkspaces() {}, showInactive() {},
      close() { if (this.destroyed) return; this.emit('close'); this.destroyed = true; this.emit('closed'); } });
    attachBartWindow(child, opener, { name: 'engelbart-bart-window:c1', headless: true, quitting });
    return { opener, child };
  };
  let w = make();
  w.child.close(); // ⌘⇧W
  assert.deepEqual(sent.splice(0), [['bart-window:closed', 'c1']], 'closed by the person: told');
  w = make();
  w.opener.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(w.child.isDestroyed(), true);
  assert.deepEqual(sent.splice(0), [], 'the page reloaded: not told, so it opens again after');
  let quitting = false;
  w = make(() => quitting);
  quitting = true;
  w.child.close();
  assert.deepEqual(sent.splice(0), [], 'the app quitting: not told, so it opens again at the next start');
  w = make();
  w.opener.emit('destroyed');
  assert.deepEqual(sent.splice(0), [], 'the app window closed: not told');
});

function fakeChild() {
  const calls = [];
  const opener = Object.assign(new EventEmitter(), { id: 9, isDestroyed: () => false });
  const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
  let size = [460, 520], least = [420, 240];
  const child = Object.assign(new EventEmitter(), {
    webContents: contents, destroyed: false, isDestroyed() { return this.destroyed; },
    setAlwaysOnTop() {}, setVisibleOnAllWorkspaces() {}, showInactive() {},
    getSize: () => size,
    setPosition: (...a) => calls.push(['at', ...a]),
    setMinimumSize: (w, h) => { least = [w, h]; calls.push(['least', w, h]); },
    setBounds: (b) => { const h = Math.max(least[1], b.height); size = [b.width, h]; calls.push(['bounds', b.x, b.y, b.width, h]); },
    close() { this.destroyed = true; this.emit('closed'); },
  });
  return { opener, child, calls, size: () => size };
}

test('its own window held over the sidebar is its bar alone, below the least height it may be sized to, and whole again after', () => {
  const { opener, child, calls, size } = fakeChild();
  attachBartWindow(child, opener, { name: 'engelbart-bart-window:s1', headless: true });
  assert.equal(moveBartWindow(opener, 's1', 120.4, 300), true);
  assert.deepEqual(calls.pop(), ['at', 120, 300], 'no height given: moved, its size kept');
  assert.equal(moveBartWindow(opener, 's1', 120, 310, 38), true);
  assert.deepEqual(size(), [460, 38], 'its bar alone, its width kept');
  assert.equal(moveBartWindow(opener, 's1', 700, 310, 520), true);
  assert.deepEqual(size(), [460, 520], 'whole again');
  assert.deepEqual(calls.filter(([c]) => c === 'least').pop(), ['least', 420, 240], 'and never sized smaller than it could be again');
  for (const h of [NaN, -5, 0, 2e5]) { assert.equal(moveBartWindow(opener, 's1', 1, 1, h), true); assert.deepEqual(calls.pop(), ['at', 1, 1], `a height of ${h} is no height`); }
  child.close();
});

test('its bar takes the first press even with another app in front (the page moves it, not the system)', () => {
  assert.equal(bartWindowOptions().acceptFirstMouse, true);
});
