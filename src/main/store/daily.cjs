'use strict';

// The daily note (2026-11-17, quick capture): one note a day that belongs to no project, where a capture goes unless a
// project is picked for it. Hudson: "Engelbart needs to create a note of the form mm-dd-yyyy for everyday"; "Add a field
// to tags that is daily … it should have the md type … the project_id should be null"; "Since this is a backend note, we
// can just have the title and date tied to the note be in UTC"; "daily note gets created same way the journal works".
//
//   - Named mm-dd-yyyy by the UTC date, as a journal's day is named by the computer's (projects.cjs journalName).
//   - A library row of type md tagged note and daily, project_id null, its text in <dataRoot>/assets/daily/<name>.md.
//   - Made when a capture first needs it and, as the journal's day is, by the clock (../daily-clock.cjs): when the app
//     starts, just past each UTC midnight while it runs, and when the computer wakes.
//
// Every other note is kept by the project that made it (its folder, its notes database: projects.cjs noteHome). A daily
// note has none, so projects.cjs resolveDoc asks here first (looseNote): it is read and saved by its library row alone,
// from whichever project's window has it open.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Beside the library's other files of its own (assets/md, assets/pdfs), never where a project named Daily would be.
const DAILY_DIR = path.join('assets', 'daily');
const DAILY_TAG = 'daily';

const two = (n) => String(n).padStart(2, '0');
/** A day's name: mm-dd-yyyy, by the UTC date. */
const dailyName = (date = new Date()) => `${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}-${date.getUTCFullYear()}`;
/** The time of day an entry is headed with: HH:MM UTC. */
const dailyTime = (date = new Date()) => `${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;
const isDaily = (row) => !!row && !row.project_id && row.type === 'md' && Array.isArray(row.tags) && row.tags.includes(DAILY_TAG) && row.tags.includes('note');
// A day's note is this data root's when its file is in this root's daily folder (as looseNote reads it). A library copied
// from another root (scripts/dev-copy.sh: a window on a copy of ~/.engelbart) keeps the other root's paths; such a row is
// not taken for today's, or a capture there would be written to no note it can open, or to the real root's file.
const ownDaily = (ctx, row) => isDaily(row) && !!row.path && path.dirname(row.path) === path.join(ctx.dataRoot, DAILY_DIR);

// Which notes are no project's, by id, for as long as the library is this one: asked on every save of every note.
const known = new WeakMap(); // libraryDb → Map(id → row | null)
const cacheOf = (ctx) => { let held = known.get(ctx.libraryDb); if (!held) { held = new Map(); known.set(ctx.libraryDb, held); } return held; };

/** The library row of a note that belongs to no project (a daily note), or null: such a note's file is `row.path`. */
async function looseNote(ctx, noteId) {
  if (!ctx || !ctx.libraryDb || typeof noteId !== 'string') return null;
  const cache = cacheOf(ctx);
  if (cache.has(noteId)) return cache.get(noteId);
  let row = null;
  try { row = await ctx.libraryDb.get(noteId); } catch { row = null; }
  const loose = isDaily(row) && row.path && path.dirname(row.path) === path.join(ctx.dataRoot, DAILY_DIR) ? row : null;
  cache.set(noteId, loose);
  return loose;
}

// Which row is which day's note, by its name, for as long as the library is this one (2026-11-22, for quick capture's
// speed): every capture asks for today's, and looking through the whole library for it took 14 ms on 1,600 rows, a
// row by its id 0.1 ms. The row is read again by its id each time, so a note deleted or renamed is looked for anew.
const byDay = new WeakMap(); // libraryDb → Map(name → id)
const daysOf = (ctx) => { let held = byDay.get(ctx.libraryDb); if (!held) { held = new Map(); byDay.set(ctx.libraryDb, held); } return held; };

/** The day's note, made if there is none yet. → { row, made } */
async function ensureDaily(ctx, now = new Date()) {
  const name = dailyName(now), days = daysOf(ctx);
  if (days.has(name)) {
    let row = null;
    try { row = await ctx.libraryDb.get(days.get(name)); } catch { row = null; }
    if (ownDaily(ctx, row) && row.name === name) { cacheOf(ctx).set(row.id, row); return { row, made: false }; }
    days.delete(name);
  }
  const held = (await ctx.libraryDb.list()).find((row) => ownDaily(ctx, row) && row.name === name);
  if (held) { cacheOf(ctx).set(held.id, held); days.set(name, held.id); return { row: held, made: false }; }
  const dir = path.join(ctx.dataRoot, DAILY_DIR), file = path.join(dir, `${name}.md`);
  fs.mkdirSync(dir, { recursive: true });
  // A file left from a library that lost its row keeps what it says.
  if (!fs.existsSync(file)) fs.writeFileSync(file, '');
  const id = randomUUID();
  const row = await ctx.libraryDb.insert({
    id, name, type: 'md', tags: ['note', DAILY_TAG], path: file, project_id: null, source: 'engelbart', category: 'note',
    item_date: `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())}`,
  });
  try { await ctx.libraryDb.setCharCount(id, fs.readFileSync(file, 'utf8').length); } catch { /* counted at its first save */ }
  cacheOf(ctx).set(id, row);
  days.set(name, id);
  return { row, made: true };
}

/** From `now` to the next UTC midnight, and `past` beyond it. */
function msToNextUtcDay(now = new Date(), past = 5000) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return next - now.getTime() + past;
}

module.exports = { DAILY_DIR, DAILY_TAG, dailyName, dailyTime, isDaily, looseNote, ensureDaily, msToNextUtcDay };
