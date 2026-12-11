'use strict';

// ⌘K in the ⌘⌘ bar takes the display the bar is on (board card shot-screen; Hudson, 2026-12-04: "also a screenshot should
// be of my laptop if i did `cmd cmd` there"). src/main/capture/shot.cjs picks; screencapture itself is macOS's and is not
// run here (a stand-in is handed what it would be).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { shotTarget, shotArgs, shootWindow, windowsOf } = require('../src/main/capture/shot.cjs');
const { describeFront } = require('../src/main/capture/actions.cjs');

// A big display on the left (the main one, 0,0) and the laptop to its right, lower.
const MAIN = { x: 0, y: 0, width: 2560, height: 1440 };
const LAPTOP = { x: 2560, y: 400, width: 1512, height: 982 };
const raw = (windows, extra = {}) => ({ app: 'Google Chrome', title: 'Paper - Google Chrome', pid: 100, window: 11, windows, ...extra });
const W = (n, pid, app, x, y, w, h) => ({ n, pid, app, x, y, w, h });

test('the app in front\'s window on the bar\'s display, not its first window on the other one', () => {
  // Chrome has a window on each display; its first (front-most) is on the big one
  const front = describeFront(raw([W(11, 100, 'Google Chrome', 100, 50, 1800, 1200), W(12, 100, 'Google Chrome', 2600, 450, 1400, 900), W(30, 200, 'Notes', 2700, 500, 600, 600)]));
  assert.deepEqual(shotTarget(front, LAPTOP), { window: 12, app: 'Google Chrome', own: true }, 'the bar on the laptop: the laptop\'s Chrome window');
  assert.deepEqual(shotTarget(front, MAIN), { window: 11, app: 'Google Chrome', own: true }, 'the bar on the big display: its own');
});

test('the app in front has no window there: the window in front on that display, any app\'s; none: the display itself', () => {
  const front = describeFront(raw([W(11, 100, 'Google Chrome', 100, 50, 1800, 1200), W(30, 200, 'Notes', 2700, 500, 600, 600), W(31, 300, 'Mail', 2600, 420, 1400, 900)]));
  assert.deepEqual(shotTarget(front, LAPTOP), { window: 30, app: 'Notes' });
  const empty = describeFront(raw([W(11, 100, 'Google Chrome', 100, 50, 1800, 1200)]));
  assert.deepEqual(shotTarget(empty, LAPTOP), { rect: { x: 2560, y: 400, width: 1512, height: 982 } });
  // a window lying across both is on the one most of it is on
  const across = describeFront(raw([W(11, 100, 'Google Chrome', 2000, 400, 1000, 800)]));
  assert.deepEqual(shotTarget(across, LAPTOP), { rect: { x: 2560, y: 400, width: 1512, height: 982 } }, '440 of 1000 on the laptop: not its');
  assert.deepEqual(shotTarget(across, MAIN), { window: 11, app: 'Google Chrome', own: true });
});

test('no list from the helper (an older one) or no display: the app in front\'s first window, as before', () => {
  assert.deepEqual(shotTarget(describeFront({ app: 'Preview', window: 41 }), LAPTOP), { window: 41, app: 'Preview' });
  assert.deepEqual(shotTarget(describeFront(raw([W(12, 100, 'Google Chrome', 2600, 450, 1400, 900)])), null), { window: 11, app: 'Google Chrome' });
  assert.equal(shotTarget(describeFront({ app: 'Preview' }), LAPTOP), null);
  assert.deepEqual(windowsOf([{ n: 1, x: 0, y: 0, w: 0, h: 9 }, { n: -2, x: 0, y: 0, w: 9, h: 9 }, 'x', { n: 3, x: 1, y: 2, w: 3, h: 4, pid: 7, app: 'A' }]), [{ n: 3, pid: 7, app: 'A', x: 1, y: 2, w: 3, h: 4 }]);
});

test('screencapture is given the window by number, or the display\'s rectangle', async () => {
  assert.deepEqual(shotArgs(12, 'f.png'), ['-x', '-o', '-l', '12', '-t', 'png', 'f.png']);
  assert.deepEqual(shotArgs({ window: 12 }, 'f.png'), ['-x', '-o', '-l', '12', '-t', 'png', 'f.png']);
  assert.deepEqual(shotArgs({ rect: LAPTOP }, 'f.png'), ['-x', '-R2560,400,1512,982', '-t', 'png', 'f.png']);
  assert.equal(shotArgs({}, 'f.png'), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-shot-'));
  const calls = [];
  const run = (bin, args, _options, done) => { calls.push([bin, args.slice(0, -1)]); fs.writeFileSync(args.at(-1), 'PNG'); done(null); };
  const bytes = await shootWindow({ rect: LAPTOP }, { run, dir });
  assert.deepEqual([String(bytes), calls], ['PNG', [['/usr/sbin/screencapture', ['-x', '-R2560,400,1512,982', '-t', 'png']]]]);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing left on disk');
});

test('the picture is named for what it is of', async () => {
  const { createCapture } = require('../src/main/capture/actions.cjs');
  const taken = [];
  const capture = createCapture({ context: async () => ({}), projects: {}, library: {}, search: {}, changeDoc: async () => {}, addLink: async () => {}, reveal: () => true, shoot: async (target) => { taken.push(target); return Buffer.from('png'); } });
  const front = describeFront(raw([W(11, 100, 'Google Chrome', 100, 50, 1800, 1200), W(30, 200, 'Notes', 2700, 500, 600, 600)]));
  assert.equal((await capture.shot({ front, target: shotTarget(front, MAIN) })).name, 'Screenshot of Paper - Google Chrome');
  assert.equal((await capture.shot({ front, target: shotTarget(front, LAPTOP) })).name, 'Screenshot of Notes');
  assert.equal((await capture.shot({ front, target: { rect: LAPTOP } })).name, 'Screenshot of the screen');
  assert.deepEqual(taken, [11, 30, { rect: LAPTOP }]);
});
