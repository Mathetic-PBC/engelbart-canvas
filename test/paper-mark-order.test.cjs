'use strict';

// ← → through a pdf's marks (src/renderer/pdf/marks.js markOrder, stepMark; 2026-11-22, Hudson: "I should be able to easily
// navigate using my left and right arrows to next annotations, basically, that I've made or notes that I've made"): the
// person's marks by page, then down the page, then across; → the next after the one in focus, ← the one before, with
// none in focus from the top of the view; no wrapping; a selection across pages one stop.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/pdf/marks.js')).href);
const r = (x, y, w = 0.3, h = 0.015) => ({ x, y, w, h });

const MARKS = {
  3: [
    { id: 'low', rects: [r(0.1, 0.8)], y: 0.8, note: null },
    { id: 'free', rects: [], y: 0.2, pos: { x: 0.7, y: 0.4 }, note: 'a note typed on the page' },
    { id: 'high', rects: [r(0.5, 0.31), r(0.1, 0.3)], y: 0.3, note: 'on a highlight' },
  ],
  1: [
    { id: 'right', rects: [r(0.6, 0.5)], y: 0.5 },
    { id: 'left', rects: [r(0.1, 0.5)], y: 0.5 },
    { id: 'empty', rects: [], y: 0.1, pos: { x: 0.2, y: 0.1 }, note: '  ' },
  ],
  10: [{ id: 'g-a', rects: [r(0.1, 0.9)], y: 0.9, group: 'g1', note: 'across' }],
  11: [{ id: 'g-b', rects: [r(0.1, 0.05)], y: 0.05, group: 'g1' }, { id: 'last', rects: [r(0.1, 0.5)], y: 0.5 }],
};

test('reading order: page, then down, then across; a highlight by its topmost band, a typed note by its place; an empty note is no stop', async () => {
  const { markOrder } = await load();
  assert.deepEqual(markOrder(MARKS).map((o) => o.id), ['left', 'right', 'high', 'free', 'low', 'g-a', 'g-b', 'last']);
  const high = markOrder(MARKS).find((o) => o.id === 'high');
  assert.deepEqual([high.page, high.y, high.x], [3, 0.3, 0.1]);
  assert.deepEqual(markOrder({}), []);
  assert.deepEqual(markOrder(null), []);
});

test('→ and ← from the mark in focus, no wrapping at either end', async () => {
  const { markOrder, stepMark } = await load();
  const order = markOrder(MARKS);
  assert.equal(stepMark(order, { focusId: 'high', dir: 1 }).id, 'free');
  assert.equal(stepMark(order, { focusId: 'high', dir: -1 }).id, 'right');
  assert.equal(stepMark(order, { focusId: 'left', dir: -1 }), null);
  assert.equal(stepMark(order, { focusId: 'last', dir: 1 }), null);
});

test('a selection across pages is one stop, gone to at its first part from either side', async () => {
  const { markOrder, stepMark } = await load();
  const order = markOrder(MARKS);
  assert.equal(stepMark(order, { focusId: 'low', dir: 1 }).id, 'g-a');
  assert.equal(stepMark(order, { focusId: 'g-a', dir: 1 }).id, 'last');
  assert.equal(stepMark(order, { focusId: 'g-b', dir: 1 }).id, 'last');
  assert.equal(stepMark(order, { focusId: 'last', dir: -1 }).id, 'g-a');
  assert.equal(stepMark(order, { focusId: 'g-b', dir: -1 }).id, 'low');
});

test('with none in focus: → the first at or below the top of the view, ← the last above it', async () => {
  const { markOrder, stepMark } = await load();
  const order = markOrder(MARKS);
  assert.equal(stepMark(order, { dir: 1, from: { page: 3, y: 0.3 } }).id, 'high');
  assert.equal(stepMark(order, { dir: 1, from: { page: 3, y: 0.35 } }).id, 'free');
  assert.equal(stepMark(order, { dir: -1, from: { page: 3, y: 0.35 } }).id, 'high');
  assert.equal(stepMark(order, { dir: 1, from: { page: 2, y: 0 } }).id, 'high');
  assert.equal(stepMark(order, { dir: -1, from: { page: 1, y: 0 } }), null);
  assert.equal(stepMark(order, { dir: 1, from: { page: 12, y: 0 } }), null);
  assert.equal(stepMark(order, { dir: -1, from: { page: 12, y: 0 } }).id, 'last');
  assert.equal(stepMark(order, { dir: -1, from: { page: 11, y: 0.2 } }).id, 'g-a');
  assert.equal(stepMark(order, { dir: 1, from: null }).id, 'left');
  // a focus that is no longer a mark is as none
  assert.equal(stepMark(order, { focusId: 'gone', dir: 1, from: { page: 3, y: 0.5 } }).id, 'low');
  assert.equal(stepMark([], { dir: 1 }), null);
});
