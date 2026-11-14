'use strict';

// The daily journals' clock (src/main/journal-clock.cjs, 2026-11-13): the day's projects are made when the app starts,
// when the person's day changes while it runs, and when the computer wakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournalClock, msToNextDay } = require('../src/main/journal-clock.cjs');

test('msToNextDay: to the person\'s next midnight, and a little past it', () => {
  assert.equal(msToNextDay(new Date(2026, 10, 13, 23, 59, 0), 5000), 65000);
  assert.equal(msToNextDay(new Date(2026, 10, 13, 0, 0, 0), 5000), 24 * 3600000 + 5000);
});

test('the clock: makes the day\'s at the start, at each midnight and on waking; says which projects changed; goes on after a failure', async () => {
  let now = new Date(2026, 10, 13, 23, 0, 0);
  const timers = [];
  const calls = [];
  const told = [];
  let fail = false;
  const clock = createJournalClock({
    getContext: async () => 'ctx',
    ensure: async (ctx, at) => { calls.push([ctx, at.getDate()]); if (fail) throw new Error('disk'); return at.getDate() === 14 ? [{ projectId: 'p', workspaceId: 'w', parentId: 'j', name: '11-14-2026' }, { projectId: 'p', workspaceId: 'x', parentId: 'k', name: '11-14-2026' }, { projectId: 'q', workspaceId: 'y', parentId: 'l', name: '11-14-2026' }] : []; },
    onMade: (projectId) => told.push(projectId),
    now: () => now,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: (id) => { timers[id - 1].cleared = true; },
    log: () => {},
  });
  await clock.start();
  assert.deepEqual(calls, [['ctx', 13]]);
  assert.deepEqual(told, []);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 3600000 + 5000, 'the next run is just past midnight');

  now = new Date(2026, 10, 14, 0, 0, 5);
  await timers[0].fn();
  assert.deepEqual(calls[1], ['ctx', 14]);
  assert.deepEqual(told, ['p', 'q'], 'each project once');
  assert.equal(timers.length, 2, 'and the midnight after is waited for');

  // Waking: asleep through midnight, the timer is late; it runs now and waits again.
  now = new Date(2026, 10, 15, 8, 0, 0);
  await clock.wake();
  assert.deepEqual(calls[2], ['ctx', 15]);
  assert.equal(timers[1].cleared, true);
  assert.equal(timers.length, 3);

  fail = true;
  await clock.wake();
  assert.equal(timers.length, 4, 'a failure does not stop the clock');
  clock.stop();
  assert.equal(timers[3].cleared, true);
});
