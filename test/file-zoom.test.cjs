'use strict';

// Zooming a Markdown file on the Stage (2026-11-30, Hudson: "allow me to zoom in on md files as well"): ⌘+ ⌘− ⌘0 while
// the Stage has the keyboard and a pinch over the file, by a web page's steps (shared/page-zoom.cjs, model/file-zoom.js),
// kept by the file's path. The live keys, pinch and drawing are in scripts/smoke-md-zoom.cjs.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const shared = require('../src/shared/page-zoom.cjs');
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/file-zoom.js')).href);
const key = (k, mods = {}) => ({ key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false, ...mods });

test('the keys a web page zooms by: ⌘= and ⌘+ in, ⌘− and ⌘_ out, ⌘0 back (not ⇧⌘0)', () => {
  assert.equal(shared.zoomCommand('='), 'zoom-in');
  assert.equal(shared.zoomCommand('+', true), 'zoom-in');
  assert.equal(shared.zoomCommand('-'), 'zoom-out');
  assert.equal(shared.zoomCommand('_', true), 'zoom-out');
  assert.equal(shared.zoomCommand('0'), 'zoom-reset');
  assert.equal(shared.zoomCommand('0', true), null);
  assert.equal(shared.zoomCommand('t'), null);
  assert.equal(shared.zoomAfter(1, 'zoom-in'), 1.1);
  assert.equal(shared.zoomAfter(1.1, 'zoom-out'), 1);
  assert.equal(shared.zoomAfter(2.5, 'zoom-reset'), 1);
  assert.equal(shared.zoomAfter(5, 'zoom-in'), 5, 'no further than five times');
  assert.equal(shared.zoomAfter(0.25, 'zoom-out'), 0.25, 'nor below a quarter');
});

test('a web page keeps zooming by the same steps (views.cjs takes them from the shared module)', () => {
  const views = require('../src/main/browser/views.cjs');
  assert.equal(views.nextZoom, shared.nextZoom);
  assert.equal(views.ZOOM_STEPS, shared.ZOOM_STEPS);
});

test('⌘+ ⌘− ⌘0 zoom the file only while the Stage has the keyboard, a file that zooms is in front, and not in the terminal', async () => {
  const { fileZoomKey } = await load();
  const on = { stageKeys: true, kind: 'md' };
  assert.equal(fileZoomKey(key('='), on), 'zoom-in');
  assert.equal(fileZoomKey(key('-'), on), 'zoom-out');
  assert.equal(fileZoomKey(key('0'), on), 'zoom-reset');
  assert.equal(fileZoomKey(key('='), { ...on, kind: 'text' }), 'zoom-in', 'a text file too');
  assert.equal(fileZoomKey(key('='), { ...on, kind: 'table' }), 'zoom-in', 'and a table');
  assert.equal(fileZoomKey(key('='), { stageKeys: false, kind: 'md' }), null, 'the middle canvas clicked last: its key, not the Stage\'s');
  assert.equal(fileZoomKey(key('='), { ...on, terminal: true }), null, 'pressed in the terminal');
  for (const kind of [null, 'image', 'folder', 'error', 'loading']) assert.equal(fileZoomKey(key('='), { ...on, kind }), null, `nothing for ${kind}`);
  assert.equal(fileZoomKey(key('=', { metaKey: false }), on), null, 'no ⌘');
  assert.equal(fileZoomKey(key('=', { ctrlKey: true }), on), null, '⌃⌘');
  assert.equal(fileZoomKey(key('=', { altKey: true }), on), null, '⌥⌘');
  assert.equal(fileZoomKey(key('=', { defaultPrevented: true }), on), null, 'taken already');
  assert.equal(fileZoomKey(key('t'), on), null, '⌘T is the tabs\'');
});

test('a pinch (a ⌃ wheel) zooms as it zooms a web page; a plain or ⌘ wheel scrolls', async () => {
  const { pinchZooms, pinchZoom } = await load();
  assert.equal(pinchZooms({ ctrlKey: true, deltaY: -3 }), true);
  assert.equal(pinchZooms({ ctrlKey: false, deltaY: -3 }), false);
  assert.equal(pinchZooms({ metaKey: true, deltaY: -3 }), false);
  assert.equal(pinchZooms({ ctrlKey: true, defaultPrevented: true }), false);
  assert.ok(pinchZoom(1, -20) > 1, 'apart: in');
  assert.ok(pinchZoom(1, 20) < 1, 'together: out');
  assert.equal(pinchZoom(1, -20), shared.nextZoom(1, { by: -20 }));
  assert.equal(pinchZoom(5, -1000), 5);
});

test('the point zoomed about stays where it was', async () => {
  const { anchoredScroll } = await load();
  assert.equal(anchoredScroll(0, 0, 1, 2), 0, 'the top stays the top');
  assert.equal(anchoredScroll(100, 200, 1, 2), 400, '(100 + 200) × 2 − 200');
  assert.equal(anchoredScroll(400, 200, 2, 1), 100, 'and back');
  assert.equal(anchoredScroll(10, 300, 1, 0.5), 0, 'never above the top');
  assert.equal(anchoredScroll(50, 10, 0, 2), 50, 'a zoom of nothing leaves it');
});

test('a file\'s zoom is kept by its path; 100% is not kept', async () => {
  const { createFileZooms, fileZooms } = await load();
  const z = createFileZooms();
  assert.equal(z.get('/a.md'), 1);
  z.set('/a.md', 1.5);
  assert.equal(z.get('/a.md'), 1.5);
  assert.equal(z.get('/b.md'), 1, 'another file at its own');
  z.set('/a.md', 1);
  assert.equal(z.get('/a.md'), 1);
  z.set('', 2);
  assert.equal(z.get(''), 1, 'nothing kept without a path');
  assert.equal(typeof fileZooms.get, 'function', 'one memory for every Stage');
});
