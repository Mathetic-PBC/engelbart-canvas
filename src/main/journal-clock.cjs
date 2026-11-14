'use strict';

// The daily journals' clock (2026-11-13): a journal's project for the day (store/projects.cjs ensureJournals) is made
// when the app starts, a little past each of the person's midnights while it runs, and when the computer wakes (a timer
// set before sleep fires late, and the day may have changed meanwhile). `onMade(projectId)` is told once for each
// project that got one, so its windows read their tree again.

const PAST_MIDNIGHT_MS = 5000;

/** From `now` to the next midnight in the computer's time zone, and `past` beyond it. */
function msToNextDay(now = new Date(), past = PAST_MIDNIGHT_MS) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime() + past;
}

function createJournalClock({ getContext, ensure, onMade = () => {}, now = () => new Date(), setTimer = setTimeout, clearTimer = clearTimeout, log = console.error }) {
  let timer = null;
  let stopped = false;
  const run = async () => {
    try {
      const made = await ensure(await getContext(), now());
      for (const projectId of new Set(made.map((entry) => entry.projectId))) onMade(projectId);
    } catch (error) {
      log(`[engelbart] daily journals: ${error && error.message ? error.message : error}`);
    }
  };
  const wait = () => {
    if (timer !== null) clearTimer(timer);
    timer = stopped ? null : setTimer(tick, msToNextDay(now())); // eslint-disable-line no-use-before-define
    if (timer && typeof timer.unref === 'function') timer.unref();
  };
  async function tick() {
    await run();
    wait();
  }
  return {
    start: () => { stopped = false; return tick(); },
    wake: () => (stopped ? Promise.resolve() : tick()),
    stop: () => { stopped = true; if (timer !== null) clearTimer(timer); timer = null; },
  };
}

module.exports = { createJournalClock, msToNextDay, PAST_MIDNIGHT_MS };
