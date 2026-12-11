'use strict';

// A Bart conversation's window dragged out of the app's (2026-11-30, Hudson: "allow me t drag these prompt windows outside
// engelbart, just like cmd cmd works on any screen"). The renderer's pure part (model/bart-window.js: when a drag has left
// the app's window, where the window goes) and main's (main/bart-window-out.cjs: which window the page may open, how it is
// made, kept and closed). scripts/smoke-bart-window.cjs drives the whole of it in the real app, hidden.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { isBartWindow, bartWindowOptions, attachBartWindow, moveBartWindow } = require('../src/main/bart-window-out.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/bart-window.js')).href);
const VIEW = { width: 1440, height: 900 };

test('a drag leaves the app window at its edge or past it, and not before', async () => {
  const { leftApp } = await load();
  for (const [x, y] of [[-1, 300], [-400, 300], [0, 300], [700, 0], [700, -30], [1439, 300], [1600, 300], [700, 899], [700, 2000]]) assert.equal(leftApp(x, y, VIEW), true, `${x},${y}`);
  for (const [x, y] of [[1, 1], [700, 450], [1438, 898]]) assert.equal(leftApp(x, y, VIEW), false, `${x},${y}`);
});

test('out, it goes under the pointer where its bar was held, its size kept (never under the least it can be used at)', async () => {
  const { outBox, outFeatures, WINDOW_MIN } = await load();
  assert.deepEqual(outBox({ x: -200, y: 340 }, { x: 60, y: 18 }, { x: 900, y: 96, w: 530, h: 570 }), { x: -260, y: 322, w: 530, h: 570 });
  assert.deepEqual(outBox({ x: 2000.6, y: 10.2 }, { x: 0, y: 0 }, { w: 100, h: 50 }), { x: 2001, y: 10, w: WINDOW_MIN.w, h: WINDOW_MIN.h });
  assert.equal(outFeatures({ x: -260, y: 322, w: 530, h: 570 }), 'left=-260,top=322,width=530,height=570');
});

test('the page may open only a window of that name, on about:blank', async () => {
  const { OUT_NAME } = await load();
  assert.equal(isBartWindow({ url: 'about:blank', frameName: `${OUT_NAME}mbx1q2ab3c` }), true);
  assert.equal(OUT_NAME, 'engelbart-bart-window:', 'renderer and main name it alike');
  for (const asked of [
    { url: 'https://example.org/', frameName: `${OUT_NAME}abc` },
    { url: 'about:blank', frameName: '' },
    { url: 'about:blank', frameName: 'engelbart-bart-window:' },
    { url: 'about:blank', frameName: 'engelbart-bart-window:ABC' },
    { url: 'about:blank', frameName: 'engelbart-bart-window:a/b' },
    { url: 'about:blank', frameName: `${OUT_NAME}${'a'.repeat(41)}` },
    { url: 'about:blank#x', frameName: `${OUT_NAME}abc` },
    {},
  ]) assert.equal(isBartWindow(asked), false, JSON.stringify(asked));
});

test('made frameless, sized from its edges, never smaller than the window in the app, on the app\'s ground', async () => {
  const { WINDOW_MIN } = await load();
  const light = bartWindowOptions({ dark: false }), dark = bartWindowOptions({ dark: true });
  assert.equal(light.frame, false);
  assert.equal(light.show, false, 'shown by main once made, without the keyboard');
  assert.equal(light.resizable, true);
  assert.equal(light.fullscreenable, false);
  assert.deepEqual([light.minWidth, light.minHeight], [WINDOW_MIN.w, WINDOW_MIN.h]);
  assert.deepEqual([light.backgroundColor, dark.backgroundColor], ['#ffffff', '#0a0a0a']);
});

function fakes({ openerId = 7 } = {}) {
  const calls = [];
  const opener = Object.assign(new EventEmitter(), { id: openerId, destroyed: false, isDestroyed() { return this.destroyed; } });
  const contents = Object.assign(new EventEmitter(), { openHandler: null, setWindowOpenHandler(fn) { this.openHandler = fn; } });
  const child = Object.assign(new EventEmitter(), {
    webContents: contents, destroyed: false,
    isDestroyed() { return this.destroyed; },
    setAlwaysOnTop: (...a) => calls.push(['top', ...a]),
    setVisibleOnAllWorkspaces: (...a) => calls.push(['spaces', ...a]),
    showInactive: () => calls.push(['showInactive']),
    setPosition: (...a) => calls.push(['at', ...a]),
    close() { calls.push(['close']); this.destroyed = true; this.emit('closed'); },
  });
  return { opener, child, contents, calls };
}

test('an ordinary window of the app\'s: never kept over other apps or on every desktop; shown without the keyboard (not in a smoke)', () => {
  // 2026-12-11 (Hudson, Dec 1: "it shouldn't be fixed to anywhere. It should just be on whatever desktop, like an application")
  const { opener, child, calls } = fakes();
  attachBartWindow(child, opener, { name: 'engelbart-bart-window:a1' });
  assert.deepEqual(calls, [['showInactive']], 'no level and no desktops set: a BrowserWindow\'s own, the normal level on one desktop');
  const made = bartWindowOptions({});
  for (const key of ['alwaysOnTop', 'visibleOnAllWorkspaces', 'parent', 'modal', 'skipTaskbar', 'focusable', 'excludedFromShownWindowsMenu', 'type']) assert.equal(made[key], undefined, `${key} left as a window's own`);
  const hidden = fakes();
  attachBartWindow(hidden.child, hidden.opener, { name: 'engelbart-bart-window:a2', headless: true });
  assert.ok(!hidden.calls.some(([c]) => c === 'showInactive'), 'a smoke\'s run puts nothing on the desktop');
  child.close(); hidden.child.close();
});

test('a link it would open, or follow in place, goes where the app window\'s would', () => {
  const { opener, child, contents } = fakes();
  const opened = [];
  attachBartWindow(child, opener, { name: 'engelbart-bart-window:l1', openLink: (url) => opened.push(url) });
  assert.deepEqual(contents.openHandler({ url: 'https://example.org/a' }), { action: 'deny' });
  let stopped = false;
  contents.emit('will-navigate', { url: 'https://example.org/b', preventDefault() { stopped = true; } }, 'https://example.org/b');
  assert.equal(stopped, true, 'it never leaves the page that draws into it');
  assert.deepEqual(opened, ['https://example.org/a', 'https://example.org/b']);
  child.close();
});

test('followed while dragged out: main sets where it is, for that page\'s window alone', () => {
  const a = fakes({ openerId: 1 }), b = fakes({ openerId: 2 });
  attachBartWindow(a.child, a.opener, { name: 'engelbart-bart-window:w1' });
  attachBartWindow(b.child, b.opener, { name: 'engelbart-bart-window:w1' });
  assert.equal(moveBartWindow(a.opener, 'w1', -260.4, 322.6), true);
  assert.deepEqual(a.calls.find(([c]) => c === 'at'), ['at', -260, 323], 'off the app\'s screen too: a page\'s own moveTo is held to its screen');
  assert.ok(!b.calls.some(([c]) => c === 'at'), 'another window\'s page names its own');
  assert.equal(moveBartWindow(a.opener, 'w2', 0, 0), false, 'no such window');
  for (const [x, y] of [[NaN, 0], [0, Infinity], [2e5, 0]]) assert.equal(moveBartWindow(a.opener, 'w1', x, y), false, `${x},${y}`);
  a.child.close();
  assert.equal(moveBartWindow(a.opener, 'w1', 10, 10), false, 'closed: gone from the list');
  b.child.close();
});

test('it goes with the page that drew it: a reload, the page\'s process gone, the app window closed; not a link within the page', () => {
  for (const [what, go] of [
    ['reload', (o) => o.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })],
    ['reload (older arguments)', (o) => o.emit('did-start-navigation', {}, 'file:///x', false, true)],
    ['process gone', (o) => o.emit('render-process-gone', {}, { reason: 'crashed' })],
    ['window closed', (o) => o.emit('destroyed')],
  ]) {
    const { opener, child } = fakes();
    attachBartWindow(child, opener, { name: 'engelbart-bart-window:g1' });
    go(opener);
    assert.equal(child.isDestroyed(), true, what);
    assert.equal(opener.listenerCount('did-start-navigation'), 0, `${what}: nothing left listening`);
  }
  const { opener, child } = fakes();
  attachBartWindow(child, opener, { name: 'engelbart-bart-window:g2' });
  opener.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  opener.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  assert.equal(child.isDestroyed(), false, 'a hash change, or a frame inside it, is not the page going');
  child.close();
});
