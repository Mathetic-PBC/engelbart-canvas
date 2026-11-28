'use strict';

// YouTube pages saved before 2026-11-21 (Hudson: "fix the saving of youtube links … and also fix retroactively").
//
// Until then the Stage's Save kept a YouTube page as a copy on disk (library.addPageCopy), and a link pasted into the
// rail was named by its address ("youtube.com/watch"). shared/live-page.cjs says why a copy of such a page does not
// work. Each time a library opens (main/index.cjs afterOpen, before the pdf check) every row of a page that plays is
// brought to what Save makes now:
//   - a copy (`html`, its file under <data root>/assets/pages/<id>/) becomes its address: the same row (id, address,
//     projects, @mentions, ink, summary), a `website` with no file. The copy's folder is not deleted: it is moved to
//     <data root>/.backups/page-copies/<id>/, or left where it is when it cannot be moved;
//   - a name loses the count YouTube puts before a title and " - YouTube" after it (liveTitle);
//   - a row still named by its address is given the page's title, asked for once (`describe`, as addItem asks), tried
//     again on later opens at most MAX_ATTEMPTS times.
// The record, <data root>/.migrations/live-pages.json, holds per row what was done, so a settled library is one read of
// it and of the rows; nothing is asked of the network twice for a row that answered.

const fs = require('node:fs');
const path = require('node:path');
const library = require('./library.cjs');
const { isLivePage, liveTitle } = require('../../shared/live-page.cjs');

const RECORD_VERSION = 1;
const MAX_ATTEMPTS = 3;
const recordFile = (ctx) => path.join(ctx.dataRoot, '.migrations', 'live-pages.json');

function readRecord(ctx) {
  try {
    const value = JSON.parse(fs.readFileSync(recordFile(ctx), 'utf8'));
    if (value && value.version === RECORD_VERSION && value.rows && typeof value.rows === 'object') return value;
  } catch { /* none yet, or unreadable: start over */ }
  return { version: RECORD_VERSION, rows: {} };
}

function writeRecord(ctx, record) {
  const file = recordFile(ctx);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 1), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** The folder of a row's page copy when it is the library's own (<data root>/assets/pages/<id>/index.html), else null. */
function copyDir(ctx, row) {
  if (!row.path || path.basename(row.path) !== 'index.html') return null;
  const dir = path.dirname(row.path);
  if (path.basename(dir) !== row.id) return null;
  let pages;
  try { pages = fs.realpathSync(path.join(ctx.dataRoot, 'assets', 'pages')); } catch { return null; }
  return path.dirname(dir) === pages || path.dirname(dir) === path.join(ctx.dataRoot, 'assets', 'pages') ? dir : null;
}

/** The name the library gives an address nobody named: what a row is still called when it has no title. */
function addressName(ctx, row) {
  try { return library.resolveAddition(row.url, { homeDir: ctx.homeDir }).name; } catch { return null; }
}

/**
 * → { unkept, renamed, titled, failed }: how many copies became addresses, names were cleaned, titles were found, and
 * titles could not be had this time. `describe(found)` answers { title } for an address (none: no title is asked for);
 * `onChange()` after each row that changed.
 */
async function settleLivePages(ctx, { describe = null, onChange = () => {}, log = () => {} } = {}) {
  const report = { unkept: 0, renamed: 0, titled: 0, failed: 0 };
  const record = readRecord(ctx);
  let wrote = false;
  const note = (id, fields) => { record.rows[id] = { ...(record.rows[id] || {}), ...fields }; wrote = true; };
  for (let row of await ctx.libraryDb.list()) {
    if (!row.url || !isLivePage(row.url) || (Array.isArray(row.tags) && row.tags.includes('note'))) continue;
    const clean = liveTitle(row.name).slice(0, 200);
    const name = clean && clean !== row.name ? clean : null;
    if (row.type === 'html' && row.path) {
      const dir = copyDir(ctx, row);
      if (!dir) continue; // a file of the person's own that happens to carry such an address: left as it is
      const changed = await ctx.libraryDb.unkeepPage(row.id, name);
      if (!changed) continue;
      let kept = dir;
      try {
        const aside = path.join(ctx.dataRoot, '.backups', 'page-copies');
        fs.mkdirSync(aside, { recursive: true, mode: 0o700 });
        const to = path.join(aside, row.id);
        if (fs.existsSync(dir) && !fs.existsSync(to)) { fs.renameSync(dir, to); kept = to; }
      } catch { /* left where it is */ }
      note(row.id, { unkept: new Date().toISOString(), copy: kept, ...(name ? { was: row.name } : {}) });
      report.unkept += 1;
      if (name) report.renamed += 1;
      log(`live pages: ${row.url} is its address again (its copy is kept at ${kept})`);
      row = changed;
      onChange();
    } else if (row.type === 'website' && !row.path && name) {
      const was = row.name;
      row = await ctx.libraryDb.setTitle(row.id, name, null);
      note(row.id, { renamed: new Date().toISOString(), was });
      report.renamed += 1;
      onChange();
    }
    // still called by its address: its title, asked for once
    if (!describe || row.type !== 'website' || row.name !== addressName(ctx, row)) continue;
    const before = record.rows[row.id] || {};
    if (before.titled || (before.attempts || 0) >= MAX_ATTEMPTS) continue;
    let title = '';
    try { const about = await describe({ url: row.url }); title = about && typeof about.title === 'string' ? liveTitle(about.title).slice(0, 200) : ''; } catch { title = ''; }
    if (title && title !== row.name) {
      await ctx.libraryDb.setTitle(row.id, title, null);
      note(row.id, { titled: new Date().toISOString(), was: row.name });
      report.titled += 1;
      onChange();
    } else {
      note(row.id, { attempts: (before.attempts || 0) + 1 });
      report.failed += 1;
    }
  }
  if (wrote) writeRecord(ctx, record);
  return report;
}

module.exports = { settleLivePages, copyDir, MAX_ATTEMPTS };
