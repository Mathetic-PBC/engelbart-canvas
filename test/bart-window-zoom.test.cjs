'use strict';

// A Bart conversation's window zoomed (2026-12-11; Hudson, Dec 4: "allow zoom in on chat windows"): which keys ask what
// (model/bart-window.js zoomKey), the steps (nextZoom), and each window's zoom kept by its id while the page lives
// (zoomOf, keepZoom). scripts/smoke-bart-window.cjs presses the keys in the real app, in the app's window and out of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/bart-window.js')).href);

test('⌘+ (⌘= or ⌘⇧=), ⌘− and ⌘0 on the Mac; Ctrl with them elsewhere; nothing else', async () => {
  const { zoomKey } = await load();
  const cmd = (key, more = {}) => ({ key, metaKey: true, ...more });
  assert.equal(zoomKey(cmd('=')), 'in');
  assert.equal(zoomKey(cmd('+', { shiftKey: true })), 'in');
  assert.equal(zoomKey(cmd('-')), 'out');
  assert.equal(zoomKey(cmd('_', { shiftKey: true })), 'out');
  assert.equal(zoomKey(cmd('0')), 'reset');
  assert.equal(zoomKey({ key: 'ß', code: 'Equal', metaKey: true }), 'in', 'by the key\'s place, where the layout puts = elsewhere');
  assert.equal(zoomKey({ key: '+', code: 'NumpadAdd', metaKey: true }), 'in');
  for (const e of [{ key: '=' }, cmd('=', { altKey: true }), cmd('=', { ctrlKey: true }), cmd('1'), cmd('w'), cmd(')', { shiftKey: true, code: 'Digit0' }), { key: '=', ctrlKey: true }, null]) {
    assert.equal(zoomKey(e), null, JSON.stringify(e));
  }
  assert.equal(zoomKey({ key: '=', ctrlKey: true }, false), 'in', 'Ctrl off the Mac');
  assert.equal(zoomKey({ key: '0', ctrlKey: true }, false), 'reset');
  assert.equal(zoomKey(cmd('='), false), null, '⌘ is not the key off the Mac');
});

test('by a browser\'s steps, from 50% to 300%, and back to 100%', async () => {
  const { nextZoom, ZOOM_STEPS } = await load();
  assert.equal(nextZoom(1, 'in'), 1.1);
  assert.equal(nextZoom(1.1, 'in'), 1.25);
  assert.equal(nextZoom(1, 'out'), 0.9);
  assert.equal(nextZoom(0.9, 'out'), 0.8);
  assert.equal(nextZoom(3, 'in'), 3, 'no further than the last step');
  assert.equal(nextZoom(0.5, 'out'), 0.5);
  assert.equal(nextZoom(1.2, 'in'), 1.25, 'from between two steps, the next one up');
  assert.equal(nextZoom(1.2, 'out'), 1.1);
  assert.equal(nextZoom(2.5, 'reset'), 1);
  assert.equal(nextZoom(NaN, 'in'), 1.1);
  let z = 1;
  for (let i = 0; i < 20; i += 1) z = nextZoom(z, 'in');
  assert.equal(z, ZOOM_STEPS[ZOOM_STEPS.length - 1]);
});

test('each window keeps its own zoom by its id', async () => {
  const { zoomOf, keepZoom } = await load();
  assert.equal(zoomOf('w1'), 1, 'never changed: 100%');
  assert.equal(keepZoom('w1', 1.25), 1.25);
  keepZoom('w2', 0.8);
  assert.equal(zoomOf('w1'), 1.25);
  assert.equal(zoomOf('w2'), 0.8);
  keepZoom('w1', 1);
  assert.equal(zoomOf('w1'), 1);
  assert.equal(zoomOf('w2'), 0.8, 'the other kept');
});
