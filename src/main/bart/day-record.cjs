'use strict';

// What the person noted and said, day by day (2026-12-05). Hudson: "give bart tools to search these two folders, right
// now they are not accessible unless ecplictly @mentioned. do not have summaries for each of them, though."
//
// The two folders:
//   - the quick notes: what was typed into the quick capture bar (⌘ twice), <dataRoot>/assets/daily, a file a day named
//     mm-dd-yyyy.md by the UTC date (../store/daily.cjs);
//   - the voice recordings: a folder of the library that the Omi importer keeps (Hudson's omi-macbook-import), a
//     folder a day named yyyy-mm-dd by the local date, in it a .md per conversation ("**Speaker** (HH:MM:SS) words").
// Both are library rows of no project, so a question asked in a project never listed them (its <context_json> is the
// project's), and the recordings' folder was outside what Chat may read unless a line mentioned it.
//
// Nothing is summarized and no tool is added. As with the Zotero mirror (../zotero/mirror.cjs pointerLine), every Chat
// turn carries a line per folder (where it is, how it is laid out, which file or folder is today's) and the time now,
// the recordings' folder is granted to its file tools, and its instructions say when to search there and how to cite
// what it finds (./system-prompt.cjs, "The person's days"). Only the folders' listings are read here.
//
// The importer keeps what should not reach Engelbart inside the folder's own `.omi-import` (conversations with under a
// minute of speech, ones that sound like a television, ones the person left out by hand, and older copies of notes):
// "in its day's folder, which Engelbart reads, or in .omi-import/held/, which it doesn't" (its Conversations.swift).
// That folder is how a recordings folder is told from any other (HELD). Chat is told never to read it; Claude Code is
// refused it outright (`closed`, ./ask.cjs: a Read deny rule, which Grep and Glob obey too; checked 2026-12-05 on Claude
// Code 2.1.337, where without the rule a Grep of the folder returned the held transcripts, hidden folder or not); Codex,
// whose read-only sandbox reads the whole disk, has the instruction alone; and a citation of a file in it is never kept
// (./cite.cjs notCitable).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DAILY_DIR, dailyName } = require('../store/daily.cjs');

const HELD = '.omi-import';
const NOTE_RE = /^(\d{2})-(\d{2})-(\d{4})\.md$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const two = (n) => String(n).padStart(2, '0');
const clean = (value) => String(value == null ? '' : value).replace(/[\r\n"]/g, ' ').trim().slice(0, 80);
const listing = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; } };
const within = (dir, root) => { const inside = path.relative(root, dir); return inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside)); };

/** A day where the person is, as a recordings folder names it: yyyy-mm-dd. */
const localDay = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** "UTC-08:00": how far the person's clock is from UTC at `date`. */
function offsetOf(date) {
  const minutes = -date.getTimezoneOffset(), size = Math.abs(minutes);
  return `UTC${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`;
}

/** The line that says what time it is: where the person is, which a recording's times are in, and in UTC, which a note's are. */
function nowLine(now) {
  const where = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `now: ${where}, ${two(now.getHours())}:${two(now.getMinutes())} where the person is (${offsetOf(now)}); ${two(now.getUTCHours())}:${two(now.getUTCMinutes())} UTC on ${dailyName(now)}`;
}

/** The quick notes' folder → { dir, days: the files' names without .md, oldest first }, or null when it holds none. */
function quickNotes(dataRoot) {
  if (!dataRoot) return null;
  const dir = path.join(dataRoot, DAILY_DIR);
  const days = (listing(dir) || []).filter((entry) => entry.isFile() && NOTE_RE.test(entry.name))
    .map((entry) => { const [, month, day, year] = NOTE_RE.exec(entry.name); return { name: entry.name.slice(0, -3), at: `${year}-${month}-${day}` }; })
    .sort((a, b) => a.at.localeCompare(b.at)).map((entry) => entry.name);
  return days.length ? { dir, days } : null;
}

/**
 * The library's folders of voice recordings → [{ id, name, dir, dayFolders }]: a folder row whose folder holds the
 * importer's own (HELD); `dayFolders` every yyyy-mm-dd folder in it, oldest first, whatever it holds. Never the home
 * folder or the disk's root. The Recordings panel (../omi/recordings.cjs) lists these; Chat is told of voiceRecordings.
 */
function recordingFolders(rows, home = os.homedir()) {
  const out = [];
  for (const row of rows || []) {
    const at = row && row.type === 'folder' ? row.folder_path || row.path : null;
    if (!at) continue;
    const dir = path.resolve(at);
    if (dir === path.parse(dir).root || dir === path.resolve(home) || out.some((held) => held.dir === dir)) continue;
    const inside = listing(dir);
    if (!inside || !inside.some((entry) => entry.name === HELD && entry.isDirectory())) continue;
    const dayFolders = inside.filter((entry) => entry.isDirectory() && DAY_RE.test(entry.name)).map((entry) => entry.name).sort();
    out.push({ id: row.id || null, name: clean(row.name) || path.basename(dir), dir, dayFolders });
  }
  return out;
}

/** Whether a day folder holds a transcript (a .md): most hold audio alone until it is transcribed, or for good when it is held. */
const hasTranscript = (dir) => (listing(dir) || []).some((entry) => entry.isFile() && entry.name.endsWith('.md'));

/**
 * The library's folders of voice recordings → [{ name, dir, days }], `days` the day folders that hold a transcript,
 * oldest first (2026-12-11: a day of audio alone, which most are until transcribed, has nothing Chat can read, and
 * "today's is …" sent it to an empty folder); a folder with no such day is left out.
 */
function voiceRecordings(rows, home = os.homedir()) {
  return recordingFolders(rows, home)
    .map(({ name, dir, dayFolders }) => ({ name, dir, days: dayFolders.filter((day) => hasTranscript(path.join(dir, day))) }))
    .filter((folder) => folder.days.length);
}

const span = (days) => `${days.length} ${days.length === 1 ? 'day' : 'days'}${days.length === 1 ? `, ${days[0]}` : ` from ${days[0]} to ${days.at(-1)}`}`;

/**
 * What a Chat turn is told of the person's days → { lines, dirs, closed }: `lines` for <engelbart> (none when there are
 * neither notes nor recordings; else the time now and a line per folder), `dirs` the recordings' folders, to grant,
 * `closed` the importer's own folder in each, which is not to be read. `rows`: the library's. `now` is for tests.
 */
function dayRecord({ dataRoot = null, rows = [], home = os.homedir(), now = new Date() } = {}) {
  const notes = quickNotes(dataRoot), voices = voiceRecordings(rows, home);
  if (!notes && !voices.length) return { lines: [], dirs: [], closed: [] };
  const lines = [nowLine(now)];
  if (notes) {
    const today = dailyName(now);
    lines.push(`quick notes: ${notes.dir} (what the person typed into the quick capture bar; a file a day named mm-dd-yyyy.md by the UTC date; ${span(notes.days)}; ${notes.days.includes(today) ? `today's is ${today}.md` : `none yet for today, ${today}`})`);
  }
  for (const voice of voices) {
    const today = localDay(now);
    lines.push(`voice recordings: ${voice.dir} ("${voice.name}": transcripts of what was said around the person; a folder a day named yyyy-mm-dd by their local date, a .md per conversation named by when it started; those from Omi's cloud mark a turn "**Speaker A** · m:ss", minutes into the conversation, its words on the next line; ${span(voice.days)}; ${voice.days.includes(today) ? `today's is ${today}` : `none yet for today, ${today}`}; never open its ${HELD} folder)`);
  }
  return { lines, dirs: voices.map((voice) => voice.dir), closed: voices.map((voice) => path.join(voice.dir, HELD)) };
}

/** `dirs` with each of `more` that is not already inside one of them. */
function withDirs(dirs, more) {
  const out = [...dirs];
  for (const dir of more) if (!out.some((root) => within(dir, root))) out.push(dir);
  return out;
}

/** Whether `file` is inside an importer's own folder: a transcript kept out of Engelbart, or the importer's records. */
const isHeld = (file) => path.resolve(String(file || '')).split(path.sep).includes(HELD);

module.exports = { HELD, DAY_RE, dayRecord, quickNotes, voiceRecordings, recordingFolders, hasTranscript, nowLine, localDay, withDirs, isHeld };
