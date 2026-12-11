'use strict';

// Reminders (board card `reminders`, 2026-12-11): set from the ⌘⌘ bar (the reader's third answer, or the time pill) and
// by Chat (a REMIND line in its answer, ./bart/remind.cjs). Kept in one JSON file under the data root, no tables
// (Hudson, today: "No Supabase, no MCP servers, no new database tables"): <dataRoot>/reminders.json,
//   { "version": 1, "reminders": [{ id, text, at, made, from, fired, late }] }
// `at`, `made` and `fired` are ISO times; `from` is 'bar' or 'bart'; `fired` is null until it is shown.
//
// Main schedules each as a timer and shows it (`notify`, an Electron Notification in ../index.cjs) when it is due. They
// are kept across restarts: start() reads the file at launch and schedules every one not yet shown; one whose time passed
// while the app was closed is shown at once, marked late. A timer is at most MAX_DELAY_MS (a Node timer cannot wait
// longer than 2^31 − 1 ms, about 24.8 days), then looks again. After sleep, recheck() shows what fell due meanwhile
// (a timer can come back late after the computer slept, or not at all).
//
// The file is written whole, to a temporary file renamed over it. A file that cannot be read is moved aside
// (reminders.json.unreadable-<time>) before anything is written, so nothing in it is lost to the next save. Shown
// reminders are kept KEEP_FIRED_DAYS, then dropped.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_DELAY_MS = 2 ** 31 - 1;
// Shown more than this after its time is "late" (the app was closed, or the computer asleep).
const LATE_MS = 60_000;
const KEEP_FIRED_DAYS = 30;
const MAX_TEXT = 500;

/**
 * → { start(), stop(), add({ text, at, from }), remove(id), list(), recheck() }.
 * `file()`: the file's path (the data root can change with test mode). `notify(reminder)`: show it ({ id, text, at,
 * late }). `now()`, `timers` { set, clear }: stand-ins in tests.
 */
function createReminders({ file, notify = () => {}, now = () => new Date(), timers = { set: setTimeout, clear: clearTimeout }, log = () => {} } = {}) {
  const fileNow = () => (typeof file === 'function' ? file() : file);
  let items = [], loadedFrom = null, started = false;
  const waiting = new Map(); // id → timer

  function read() {
    const where = fileNow();
    let raw = null;
    try { raw = fs.readFileSync(where, 'utf8'); } catch { return []; }
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.reminders) ? parsed.reminders : null;
      if (!list) throw new Error('no reminders list');
      return list.filter((r) => r && typeof r.id === 'string' && typeof r.text === 'string' && !Number.isNaN(new Date(r.at).getTime()));
    } catch (error) {
      const aside = `${where}.unreadable-${now().getTime()}`;
      try { fs.renameSync(where, aside); } catch { /* left where it was */ }
      log(`reminders: ${where} could not be read (${error.message}); moved to ${aside}`);
      return [];
    }
  }
  function write() {
    const where = fileNow();
    const cutoff = now().getTime() - KEEP_FIRED_DAYS * 86_400_000;
    items = items.filter((r) => !r.fired || new Date(r.fired).getTime() >= cutoff);
    fs.mkdirSync(path.dirname(where), { recursive: true });
    const tmp = `${where}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, reminders: items }, null, 2)}\n`);
    fs.renameSync(tmp, where);
    loadedFrom = where;
  }
  // The file as it is now, when the data root moved since it was read.
  function fresh() {
    if (loadedFrom === fileNow()) return;
    for (const timer of waiting.values()) timers.clear(timer);
    waiting.clear();
    items = read();
    loadedFrom = fileNow();
    if (started) for (const r of items) if (!r.fired) schedule(r);
  }

  function fire(r) {
    if (r.fired) return;
    const late = now().getTime() - new Date(r.at).getTime() > LATE_MS;
    r.fired = now().toISOString();
    r.late = late;
    waiting.delete(r.id);
    try { write(); } catch (error) { log(`reminders: not saved after showing ${r.id}: ${error.message}`); }
    try { notify({ id: r.id, text: r.text, at: r.at, late, from: r.from }); } catch (error) { log(`reminders: not shown: ${error.message}`); }
  }
  function schedule(r) {
    if (waiting.has(r.id)) timers.clear(waiting.get(r.id));
    const ms = new Date(r.at).getTime() - now().getTime();
    if (ms <= 0) { fire(r); return; }
    const timer = timers.set(() => {
      waiting.delete(r.id);
      if (new Date(r.at).getTime() - now().getTime() > 1000) schedule(r); // a long wait in parts, or a clock moved back
      else fire(r);
    }, Math.min(ms, MAX_DELAY_MS));
    if (timer && timer.unref) timer.unref();
    waiting.set(r.id, timer);
  }

  return {
    /** At launch: every reminder not yet shown is scheduled; one already due is shown now, late. */
    start() {
      started = true;
      items = read();
      loadedFrom = fileNow();
      for (const r of items.slice()) if (!r.fired) schedule(r);
    },
    stop() {
      started = false;
      for (const timer of waiting.values()) timers.clear(timer);
      waiting.clear();
    },
    /** A new reminder: `text`, `at` (a Date or ISO time, ahead of now), `from`. → the reminder kept. Throws on a bad one. */
    add({ text, at, from = 'bar' } = {}) {
      fresh();
      const words = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
      const when = new Date(at);
      if (!words) throw new Error('A reminder needs words.');
      if (Number.isNaN(when.getTime())) throw new Error('That is not a time.');
      if (when.getTime() <= now().getTime() - LATE_MS) throw new Error('That time has passed.');
      const r = { id: randomUUID(), text: words, at: when.toISOString(), made: now().toISOString(), from: from === 'bart' ? 'bart' : 'bar', fired: null, late: false };
      items.push(r);
      write();
      if (started) schedule(r);
      return { ...r };
    },
    /** Takes a reminder away (shown or not). → whether there was one. */
    remove(id) {
      fresh();
      const i = items.findIndex((r) => r.id === id);
      if (i < 0) return false;
      if (waiting.has(id)) { timers.clear(waiting.get(id)); waiting.delete(id); }
      items.splice(i, 1);
      write();
      return true;
    },
    list() { fresh(); return items.map((r) => ({ ...r })); },
    /** After sleep or a clock change: what is due is shown, the rest scheduled again. */
    recheck() { if (!started) return; fresh(); for (const r of items.slice()) if (!r.fired) schedule(r); },
  };
}

module.exports = { createReminders, MAX_DELAY_MS, LATE_MS, KEEP_FIRED_DAYS };
