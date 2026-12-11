'use strict';

// The Recordings panel (2026-12-11, the board's "omi" card). Hudson, 2026-11-30: "make omiimport on mac a engelbart app
// too" and "the Omi sync with Engelbart isn't working well; group conversations by meaning and by time". The card's plan:
// the recordings in Engelbart, days and then the conversations in a day, each opening on the Stage as a readable
// transcript page; Omi Import (installed as Engelbart Recorder) stays the importer and is opened from here, not
// rewritten; conversations a few minutes apart are one session. Grouping by meaning waits.
//
// The folder is the one Chat reads (../bart/day-record.cjs recordingFolders: a library folder holding the importer's
// `.omi-import`), a yyyy-mm-dd folder a day by the local date where it was recorded, in it the audio (.opus) and a note
// per conversation (.md). Only the day folders are read here, never `.omi-import` (the importer keeps there what the
// person kept out of Engelbart). The notes come in two forms:
//   the importer's own, from the pendant: "- Started: 2026-12-09 09:39:34 -08:00", "- Length: 25 min 53 s in 8 parts",
//     "- Audio: [a.opus](a.opus), …", then under "## Transcript" a paragraph a line said: "**Voice 68** (09:39:34) words";
//   copied from Omi's cloud (2026-11-21 to 11-29): a title, "- From: Omi's cloud, …", its own summary sections, then
//     "**Speaker A** · 0:14" with the words on the next line, minutes into the conversation.
//
// What was wrong with the folder as Engelbart met it (counted 2026-12-11 from the day folders alone): the importer splits
// a turn into a paragraph per pause (64% of the pendant's lines are the same speaker as the line before, 17% are three
// words or fewer), so the page joins a speaker's lines into one turn; Omi's cloud cut one talk into overlapping pieces
// (60 of its 178 neighbours overlap) and two of them also came from the pendant, so pieces close in time are one
// session; and most audio has no note in the day folder (held or not transcribed yet: 121 recordings on 2026-12-03 and
// no note), which the panel says rather than showing an empty day.
//
// SESSION_GAP: a conversation that starts less than ten minutes after the one before it ended joins its session. Ten is
// the importer's own rule for joining recordings into a conversation (its Conversation.gap), so a pendant conversation
// is a session by itself, and what this joins is what came cut finer than that rule: Omi's cloud pieces, and a
// conversation in both the cloud and the pendant.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { HELD, DAY_RE, recordingFolders } = require('../bart/day-record.cjs');

const SESSION_GAP_MS = 10 * 60 * 1000;
const JOIN_MS = 90 * 1000; // a speaker's next line within this of their last is the same turn
const HEAD_BYTES = 16 * 1024; // a note's header, read to list a day: its Audio line names up to a few dozen parts
const MAX_NOTE_BYTES = 4 * 1024 * 1024;
const PREVIEW = 140;
const NAME_RE = /^[^/\\\0]+$/;

const two = (n) => String(n).padStart(2, '0');
const listing = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

/** A wall-clock time as written ("2026-12-09", "09:39:34") → ms on a clock with no zone: what is shown is what was written. */
const wall = (day, time) => {
  const [y, m, d] = day.split('-').map(Number), [h = 0, mi = 0, s = 0] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi, s);
};
const clockOf = (ms, seconds = false) => { const t = new Date(ms); return `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}${seconds ? `:${two(t.getUTCSeconds())}` : ''}`; };
const dayOf = (ms) => { const t = new Date(ms); return `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`; };

/** "25 min 53 s in 8 parts" / "1 h 2 min" / "45 s" → seconds, 0 when there is none. */
function secondsOf(length) {
  let total = 0;
  for (const [, n, unit] of String(length || '').matchAll(/(\d+)\s*(h|min|s)\b/g)) total += Number(n) * (unit === 'h' ? 3600 : unit === 'min' ? 60 : 1);
  return total;
}

/** "0:14", "12:03", "1:02:03" → seconds. */
const offsetOf = (text) => text.split(':').map(Number).reduce((sum, n) => sum * 60 + n, 0);

/** 1505 → "25 min", 45 → "45 s", 3720 → "1 h 2 min". */
function lengthLabel(seconds) {
  const total = Math.round(seconds || 0);
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600), m = Math.round((total % 3600) / 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

/**
 * A note's text (and its file's name, for a note with no Started line) → { title, source: 'pendant' | 'cloud', start,
 * end (ms on the wall clock), seconds, speakers, audio: the audio files it covers, turns: [{ who, at (ms), text }] }.
 * `turns` only with `{ turns: true }`. Tolerant: a note edited by hand still gives what it can.
 */
function parseNote(text, file = '', { turns: wantTurns = false } = {}) {
  const cloud = /^- From: Omi's cloud/m.test(text);
  const started = /^- Started: (\d{4}-\d\d-\d\d) (\d\d:\d\d(?::\d\d)?)/m.exec(text) || /(\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d)/.exec(path.basename(file));
  const start = started ? (started.length > 3 ? wall(started[1], `${started[2]}:${started[3]}:${started[4]}`) : wall(started[1], started[2])) : 0;
  const seconds = secondsOf((/^- Length: ([^\n]+)/m.exec(text) || [])[1]);
  const heading = (/^# (.+)$/m.exec(text) || [])[1] || '';
  const audio = [...((/^- Audio: ([^\n]+)/m.exec(text) || [])[1] || '').matchAll(/\[([^\]]+?\.opus)\]/g)].map((m) => m[1]);
  const listed = ((/^- Speakers: ([^\n]+)/m.exec(text) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const out = { title: cloud ? heading.replace(/^[^\p{L}\p{N}]+/u, '').trim() : '', source: cloud ? 'cloud' : 'pendant', start, end: start + seconds * 1000, seconds, speakers: listed, audio };
  const said = [];
  const body = text.slice(Math.max(0, text.search(/^## Transcript\s*$/m)));
  if (cloud) {
    for (const m of body.matchAll(/^\*\*([^*\n]+)\*\* · (\d+(?::\d\d){1,2})\s*\n([^\n]*)/gm)) said.push({ who: m[1].trim(), at: start + offsetOf(m[2]) * 1000, text: m[3].trim() });
  } else if (started) {
    const day = dayOf(start);
    let last = start;
    for (const m of body.matchAll(/^\*\*([^*\n]+)\*\* \((\d\d:\d\d:\d\d)\) ?([^\n]*)/gm)) {
      let at = wall(day, m[2]);
      while (at < last - 12 * 3600 * 1000) at += 24 * 3600 * 1000; // past midnight
      last = at;
      said.push({ who: m[1].trim(), at, text: m[3].trim() });
    }
  }
  if (!out.speakers.length) {
    const counts = new Map();
    for (const turn of said) counts.set(turn.who, (counts.get(turn.who) || 0) + 1);
    out.speakers = [...counts].sort((a, b) => b[1] - a[1]).map(([who]) => who);
  }
  out.preview = said.map((turn) => turn.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, PREVIEW);
  out.lines = said.length;
  if (wantTurns) out.turns = said;
  return out;
}

/**
 * Lines said one after another by the same voice → one turn, at the first one's time. A line more than JOIN_MS after the
 * one before it starts a turn of its own, so a long silence keeps its time.
 */
function joinTurns(turns, join = JOIN_MS) {
  const out = [];
  let previous = null;
  for (const turn of turns) {
    const last = out[out.length - 1];
    if (last && last.who === turn.who && turn.at - previous < join) { if (turn.text) last.text = last.text ? `${last.text} ${turn.text}` : turn.text; } else out.push({ ...turn });
    previous = turn.at;
  }
  return out;
}

/** Conversations (each with start and end) in time order → sessions: each starts less than `gap` after the last ended. */
function groupSessions(conversations, gap = SESSION_GAP_MS) {
  const sessions = [];
  for (const one of [...conversations].sort((a, b) => a.start - b.start || a.file.localeCompare(b.file))) {
    const last = sessions[sessions.length - 1];
    if (last && one.start - last.end < gap) { last.conversations.push(one); last.end = Math.max(last.end, one.end); } else sessions.push({ start: one.start, end: one.end, conversations: [one] });
  }
  return sessions.map((s) => ({ id: s.conversations[0].file, start: s.start, end: s.end, conversations: s.conversations }));
}

/** The first `bytes` of a file as text. */
function head(file, bytes = HEAD_BYTES) {
  const fd = fs.openSync(file, 'r');
  try { const buffer = Buffer.alloc(bytes); const read = fs.readSync(fd, buffer, 0, bytes, 0); return buffer.subarray(0, read).toString('utf8'); } finally { fs.closeSync(fd); }
}

/** One day folder → its notes (.md) and audio (.opus) by name; never anything hidden. */
function dayFiles(dir) {
  const files = listing(dir).filter((entry) => entry.isFile() && !entry.name.startsWith('.'));
  return { notes: files.filter((e) => e.name.endsWith('.md')).map((e) => e.name).sort(), audio: files.filter((e) => e.name.endsWith('.opus')).map((e) => e.name).sort() };
}

/** A recordings folder → its days, newest first: { day, conversations (notes), audio, untranscribed (audio no note covers) }. */
function listDays(folder) {
  return folder.dayFolders.slice().reverse().map((day) => {
    const { notes, audio } = dayFiles(path.join(folder.dir, day));
    const covered = new Set();
    for (const name of notes) { try { for (const one of parseNote(head(path.join(folder.dir, day, name)), name).audio) covered.add(one); } catch { /* unreadable: nothing covered */ } }
    return { day, conversations: notes.length, audio: audio.length, untranscribed: audio.filter((name) => !covered.has(name)).length };
  });
}

/** One day → { day, sessions: [{ id, start, end, clock, seconds, conversations: [{ file, title, source, clock, seconds, speakers, preview }] }], audio, untranscribed }. */
function readDay(folder, day) {
  if (!DAY_RE.test(day) || !folder.dayFolders.includes(day)) throw new Error('No such day in the recordings');
  const dir = path.join(folder.dir, day);
  const { notes, audio } = dayFiles(dir);
  const covered = new Set();
  const conversations = [];
  for (const file of notes) {
    let note;
    try { const full = path.join(dir, file); note = parseNote(fs.statSync(full).size > MAX_NOTE_BYTES ? head(full) : fs.readFileSync(full, 'utf8'), file); } catch { continue; }
    for (const one of note.audio) covered.add(one);
    conversations.push({ file, title: note.title, source: note.source, start: note.start, end: Math.max(note.end, note.start), seconds: note.seconds, speakers: note.speakers, preview: note.preview, lines: note.lines });
  }
  const sessions = groupSessions(conversations).map((s) => ({
    ...s,
    clock: span(s.start, s.end),
    seconds: Math.round((s.end - s.start) / 1000),
    conversations: s.conversations.map((c) => ({ ...c, clock: span(c.start, c.end) })),
  })).reverse();
  return { day, sessions, audio: audio.length, untranscribed: audio.filter((name) => !covered.has(name)).length };
}

const span = (start, end) => { const a = clockOf(start), b = clockOf(end); return end - start >= 60000 && a !== b ? `${a}–${b}` : a; };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Wednesday 9 December 2026", as the importer heads its notes. */
const longDay = (ms) => { const t = new Date(ms); return `${WEEKDAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
const linkTo = (file) => `[${path.basename(file)}](${pathToFileURL(file).href})`;

/**
 * Notes of one day (full paths, in any order) → the readable page: the day and the times, then each conversation (under
 * its own heading when there are several) with its note linked, a speaker's lines joined into turns, each turn
 * "**Name** (HH:MM:SS) words". Plain Markdown, as the Stage draws a .md.
 */
function transcriptPage(files) {
  const notes = files.map((file) => ({ file, ...parseNote(fs.readFileSync(file, 'utf8'), file, { turns: true }) })).sort((a, b) => a.start - b.start);
  if (!notes.length) return '';
  const start = notes[0].start, end = Math.max(...notes.map((n) => Math.max(n.end, n.start)));
  const speakers = [...new Set(notes.flatMap((n) => n.speakers))];
  const meta = [lengthLabel((end - start) / 1000), speakers.join(', '), notes.length > 1 ? `${notes.length} conversations` : notes[0].source === 'cloud' ? 'from Omi\'s cloud' : ''].filter(Boolean);
  const lines = [`# ${longDay(start)}, ${span(start, end)}`, '', meta.join(' · ')];
  for (const note of notes) {
    if (notes.length > 1) {
      lines.push('', `## ${span(note.start, note.end)}${note.title ? ` · ${note.title}` : ''}`, '', [lengthLabel(note.seconds), note.speakers.join(', '), note.source === 'cloud' ? 'from Omi\'s cloud' : ''].filter(Boolean).join(' · '));
    } else if (note.title) {
      lines.push('', `**${note.title}**`);
    }
    lines.push('', linkTo(note.file));
    const turns = joinTurns(note.turns).filter((turn) => turn.text);
    if (!turns.length) lines.push('', 'No speech in this one.');
    for (const turn of turns) lines.push('', `**${turn.who}** (${clockOf(turn.at, true)}) ${turn.text}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The library's recordings folders → [{ id, name, dir, days }] for the panel (`days` from listDays). */
function folders(rows, home) {
  return recordingFolders(rows, home).filter((folder) => folder.id).map((folder) => ({ id: folder.id, name: folder.name, dir: folder.dir, days: listDays(folder) }));
}

/** The recordings folder that the library row `id` is, or an error. */
function folderById(rows, home, id) {
  const folder = recordingFolders(rows, home).find((one) => one.id && one.id === id);
  if (!folder) throw new Error('That recordings folder is no longer in the library');
  return folder;
}

/**
 * The page for some notes of one day, written to <dataRoot>/.cache/recordings and given as its path, for the Stage to
 * open as it opens any .md. `names`: the notes' file names in that day's folder (nothing else is taken: no path, nothing
 * hidden, nothing in the importer's own folder). Named by the first one's day and time, so opening it again rewrites it.
 */
function writePage({ dataRoot, folder, day, names }) {
  if (!DAY_RE.test(day) || !folder.dayFolders.includes(day)) throw new Error('No such day in the recordings');
  if (!Array.isArray(names) || !names.length || names.length > 200) throw new TypeError('Name the conversations to open');
  const dir = path.join(folder.dir, day);
  const files = names.map((name) => {
    if (typeof name !== 'string' || !NAME_RE.test(name) || name.startsWith('.') || !name.endsWith('.md') || name.includes(HELD)) throw new TypeError('That is not a conversation of this day');
    const file = path.join(dir, name);
    if (!fs.statSync(file).isFile()) throw new Error('That conversation is gone');
    return file;
  });
  const text = transcriptPage(files);
  const start = Math.min(...files.map((file) => parseNote(head(file), file).start));
  const out = path.join(dataRoot, '.cache', 'recordings', `Recording ${day} ${clockOf(start).replace(':', '.')}${files.length > 1 ? ` (${files.length})` : ''}.md`);
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  fs.writeFileSync(out, text);
  return out;
}

module.exports = { SESSION_GAP_MS, JOIN_MS, longDay, parseNote, joinTurns, groupSessions, listDays, readDay, transcriptPage, writePage, folders, folderById, lengthLabel };
