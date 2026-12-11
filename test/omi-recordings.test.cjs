'use strict';

// The Recordings panel (2026-12-11, src/main/omi/*, src/renderer/model/recordings.js): the voice recordings' days read from
// a fixture folder laid out as the Omi importer (Engelbart Recorder) lays out Hudson's, sessions by time, the readable
// page, and Engelbart Recorder opened. Never his real folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { HELD } = require('../src/main/bart/day-record.cjs');
const rec = require('../src/main/omi/recordings.cjs');
const { openRecorder, BUNDLE_ID } = require('../src/main/omi/recorder.cjs');
const { registerRecordings } = require('../src/main/omi/ipc.cjs');

const model = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/recordings.js')).href);
const tmp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `engelbart-omi-${name}-`)));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

// A note as the importer writes one from the pendant: a paragraph per line said, split at every pause.
const pendant = (started, length, audio, lines) => [
  `# ${started}`, '', `- Started: ${started} -08:00`, `- Length: ${length}`, '- Speakers: Hudson, Voice 39',
  `- Audio: ${audio.map((a) => `[${a}](${encodeURI(a)})`).join(', ')}`, '- Pendant: Omi, firmware 3.0.21', '- Imported: 2026-12-09 09:44', '', '## Transcript', '',
  ...lines.flatMap(([who, at, words]) => [`**${who}** (${at}) ${words}`, '']),
].join('\n');
// A note copied from Omi's cloud: a title, its summary, then "**Speaker A** · m:ss" with the words on the next line.
const cloud = (title, started, length, lines) => [
  `# 💬 ${title}`, '', `- Started: ${started} -08:00`, `- Length: ${length}`, "- From: Omi's cloud, recorded on omi", '- Category: social', '', '## What it was', '', '- Someone talked.', '', '## Transcript', '',
  ...lines.flatMap(([who, at, words]) => [`**${who}** · ${at}`, words, '']),
].join('\n');

/** Hudson's folder in small: two days of notes and audio, a day of audio alone, the importer's own folder with a held note. */
function fixture() {
  const home = tmp('home');
  const dir = path.join(home, 'personal', 'Omi');
  const d9 = path.join(dir, '2026-12-09');
  write(path.join(d9, '2026-12-09 09-39-34.md'), pendant('2026-12-09 09:39:34', '25 min 53 s in 2 parts', ['2026-12-09 09-39-34.opus', '2026-12-09 09-40-34.opus'], [
    ['Voice 39', '09:39:34', 'If we hope'],
    ['Voice 39', '09:39:40', 'to engage'],
    ['Voice 39', '09:39:44', 'deeply with the speakers at the conference.'],
    ['Hudson', '09:40:02', 'Translation is the extraneous load.'],
    ['Hudson', '09:52:00', 'Back after a long quiet stretch.'],
  ]));
  for (const name of ['2026-12-09 09-39-34.opus', '2026-12-09 09-40-34.opus', '2026-12-09 11-00-00.opus', '2026-12-09 11-05-00.opus']) write(path.join(d9, name), 'OggS');
  write(path.join(d9, '2026-12-09 13-14-00.md'), pendant('2026-12-09 13:14:00', '26 min', ['2026-12-09 13-14-00.opus'], [['Hudson', '13:14:05', 'Every component would be less coupled.']]));
  write(path.join(d9, '2026-12-09 13-14-00.opus'), 'OggS');
  const d21 = path.join(dir, '2026-11-21');
  write(path.join(d21, '2026-11-21 10-16-31 A Coffee Shop Visit.md'), cloud('A Coffee Shop Visit', '2026-11-21 10:16:31', '5 min 5 s', [['Speaker A', '0:14', 'Hey,'], ['Speaker B', '0:20', "I'm about to go to the coffee shop."], ['Speaker B', '1:02', 'Want anything?']]));
  // Omi's cloud cut the same talk into pieces that overlap, and one starts eight minutes after the last ended.
  write(path.join(d21, '2026-11-21 10-19-00 Ordering.md'), cloud('Ordering', '2026-11-21 10:19:00', '4 min', [['Hudson', '0:05', 'A flat white, please.']]));
  write(path.join(d21, '2026-11-21 10-31-00 Walking Back.md'), cloud('Walking Back', '2026-11-21 10:31:00', '3 min', [['Hudson', '0:10', 'That was quick.']]));
  write(path.join(d21, '2026-11-21 14-00-00 Later.md'), cloud('Later', '2026-11-21 14:00:00', '1 min', [['Speaker A', '0:01', 'Hello again.']]));
  write(path.join(dir, '2026-12-03', '2026-12-03 08-00-00.opus'), 'OggS');
  write(path.join(dir, '2026-12-03', '2026-12-03 08-05-00.opus'), 'OggS');
  write(path.join(dir, HELD, 'held', '2026-12-09', '2026-12-09 11-00-00.md'), pendant('2026-12-09 11:00:00', '2 min', ['2026-12-09 11-00-00.opus'], [['Unknown', '11:00:02', 'A television about fishing boats.']]));
  write(path.join(dir, HELD, 'ledger.json'), '{}');
  const rows = [
    { id: 'omi', type: 'folder', name: 'Omi', folder_path: dir, path: null },
    { id: 'plain', type: 'folder', name: 'Plain', folder_path: path.join(home, 'plain'), path: null },
  ];
  fs.mkdirSync(path.join(home, 'plain', '2026-12-09'), { recursive: true });
  return { home, dir, rows, dataRoot: path.join(home, '.engelbart') };
}

test('parseNote reads both forms: the pendant\'s clock times, the cloud\'s minutes into the talk', () => {
  const p = rec.parseNote(pendant('2026-12-09 09:39:34', '25 min 53 s in 2 parts', ['a.opus', 'b c.opus'], [['Hudson', '09:40:02', 'Words.']]), 'x.md', { turns: true });
  assert.equal(p.source, 'pendant');
  assert.equal(p.seconds, 25 * 60 + 53);
  assert.deepEqual(p.audio, ['a.opus', 'b c.opus']);
  assert.deepEqual(p.speakers, ['Hudson', 'Voice 39']);
  assert.equal(new Date(p.turns[0].at).toISOString(), '2026-12-09T09:40:02.000Z', 'a wall-clock time as written');
  const c = rec.parseNote(cloud('A Coffee Shop Visit', '2026-11-21 10:16:31', '1 min 5 s', [['Speaker A', '0:14', 'Hey,'], ['Speaker B', '1:02:03', 'Long.']]), 'y.md', { turns: true });
  assert.equal(c.source, 'cloud');
  assert.equal(c.title, 'A Coffee Shop Visit', 'the emoji in front of the title left out');
  assert.deepEqual(c.turns.map((t) => [t.who, new Date(t.at).toISOString().slice(11, 19), t.text]), [['Speaker A', '10:16:45', 'Hey,'], ['Speaker B', '11:18:34', 'Long.']]);
  assert.deepEqual(c.speakers, ['Speaker A', 'Speaker B'], 'with no Speakers line, who spoke, most first');
  const bare = rec.parseNote('just words a person typed', '2026-12-09 08-01-02.md');
  assert.equal(new Date(bare.start).toISOString(), '2026-12-09T08:01:02.000Z', 'a note edited by hand still has its time from its name');
});

test('joinTurns: a speaker\'s lines are one turn, unless a long quiet comes between them', () => {
  const at = (s) => Date.UTC(2026, 11, 9, 9, 0, s);
  const out = rec.joinTurns([
    { who: 'A', at: at(0), text: 'If we hope' }, { who: 'A', at: at(5), text: 'to engage' }, { who: 'B', at: at(9), text: 'Yes.' },
    { who: 'A', at: at(12), text: 'So.' }, { who: 'A', at: at(12) + rec.JOIN_MS + 1000, text: 'Later.' },
  ]);
  assert.deepEqual(out.map((t) => [t.who, t.text]), [['A', 'If we hope to engage'], ['B', 'Yes.'], ['A', 'So.'], ['A', 'Later.']]);
});

test('groupSessions: conversations less than ten minutes apart are one session; overlapping pieces too', () => {
  const m = (min) => Date.UTC(2026, 10, 21, 10, min);
  const sessions = rec.groupSessions([
    { file: 'c', start: m(31), end: m(34) },
    { file: 'a', start: m(16), end: m(21) },
    { file: 'b', start: m(19), end: m(23) }, // overlaps a
    { file: 'd', start: m(44), end: m(45) }, // 10 minutes after c ended: a session of its own
  ]);
  assert.deepEqual(sessions.map((s) => s.conversations.map((c) => c.file)), [['a', 'b', 'c'], ['d']]);
  assert.equal(sessions[0].id, 'a');
  assert.equal(sessions[0].end, m(34));
  assert.equal(rec.SESSION_GAP_MS, 10 * 60 * 1000);
});

test('folders and listDays: the days newest first, with what in each has no transcript; never the importer\'s own folder', () => {
  const { home, dir, rows } = fixture();
  const list = rec.folders(rows, home);
  assert.equal(list.length, 1, 'a folder with no .omi-import is no recordings folder');
  assert.deepEqual(list[0].days, [
    { day: '2026-12-09', conversations: 2, audio: 5, untranscribed: 2 },
    { day: '2026-12-03', conversations: 0, audio: 2, untranscribed: 2 },
    { day: '2026-11-21', conversations: 4, audio: 0, untranscribed: 0 },
  ]);
  assert.equal(list[0].dir, dir);
});

test('readDay: sessions newest first, each with its conversations and their times; the held note is not among them', () => {
  const { home, rows } = fixture();
  const folder = rec.folderById(rows, home, 'omi');
  const nov = rec.readDay(folder, '2026-11-21');
  assert.deepEqual(nov.sessions.map((s) => [s.clock, s.conversations.map((c) => c.title)]), [
    ['14:00–14:01', ['Later']],
    ['10:16–10:34', ['A Coffee Shop Visit', 'Ordering', 'Walking Back']],
  ]);
  assert.equal(nov.sessions[1].seconds, 18 * 60 - 31);
  const dec = rec.readDay(folder, '2026-12-09');
  assert.deepEqual(dec.sessions.map((s) => s.id), ['2026-12-09 13-14-00.md', '2026-12-09 09-39-34.md']);
  assert.equal(dec.untranscribed, 2);
  assert.ok(!JSON.stringify(dec).includes('fishing'), 'nothing from .omi-import');
  assert.throws(() => rec.readDay(folder, '2026-12-31'), /No such day/);
  assert.throws(() => rec.readDay(folder, '../x'), /No such day/);
  assert.throws(() => rec.folderById(rows, home, 'plain'), /no longer in the library/);
});

test('writePage: the readable page in the data root\'s cache, its lines joined into turns and its notes linked; nothing outside the day', () => {
  const { home, dir, rows, dataRoot } = fixture();
  const folder = rec.folderById(rows, home, 'omi');
  const file = rec.writePage({ dataRoot, folder, day: '2026-12-09', names: ['2026-12-09 09-39-34.md'] });
  assert.equal(file, path.join(dataRoot, '.cache', 'recordings', 'Recording 2026-12-09 09.39.md'));
  const page = fs.readFileSync(file, 'utf8');
  assert.equal(page, [
    '# Wednesday 9 December 2026, 09:39–10:05',
    '',
    '26 min · Hudson, Voice 39',
    '',
    `[2026-12-09 09-39-34.md](${pathToFileURL(path.join(dir, '2026-12-09', '2026-12-09 09-39-34.md')).href})`,
    '',
    '**Voice 39** (09:39:34) If we hope to engage deeply with the speakers at the conference.',
    '',
    '**Hudson** (09:40:02) Translation is the extraneous load.',
    '',
    '**Hudson** (09:52:00) Back after a long quiet stretch.',
    '',
  ].join('\n'));
  // A session of three cloud pieces: one page, a heading for each, in time order whatever order they were named in.
  const many = fs.readFileSync(rec.writePage({ dataRoot, folder, day: '2026-11-21', names: ['2026-11-21 10-31-00 Walking Back.md', '2026-11-21 10-16-31 A Coffee Shop Visit.md', '2026-11-21 10-19-00 Ordering.md'] }), 'utf8');
  assert.match(many, /^# Saturday 21 November 2026, 10:16–10:34\n\n17 min · Speaker B, Speaker A, Hudson · 3 conversations\n/);
  assert.deepEqual([...many.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['10:16–10:21 · A Coffee Shop Visit', '10:19–10:23 · Ordering', '10:31–10:34 · Walking Back']);
  assert.match(many, /\*\*Speaker B\*\* \(10:16:51\) I'm about to go to the coffee shop\. Want anything\?/);
  for (const names of [['../2026-12-09/2026-12-09 09-39-34.md'], [`${HELD}/held/2026-12-09/2026-12-09 11-00-00.md`], ['2026-12-09 09-39-34.opus'], ['.hidden.md'], [], 'x']) {
    assert.throws(() => rec.writePage({ dataRoot, folder, day: '2026-12-09', names }), TypeError, JSON.stringify(names));
  }
  assert.throws(() => rec.writePage({ dataRoot, folder, day: '2026-12-09', names: ['2026-12-09 23-00-00.md'] }), /ENOENT|gone/);
});

test('the channels: a folder by its library row, a day, a page; Engelbart Recorder opened', async () => {
  const { home, rows, dataRoot } = fixture();
  const handlers = new Map();
  const ctx = { homeDir: home, dataRoot, libraryDb: { list: async () => rows } };
  const str = (value, what, max) => { if (typeof value !== 'string' || !value || value.length > max) throw new TypeError(`${what} is invalid`); return value; };
  registerRecordings({ handle: (name, fn) => handlers.set(name, fn), withCtx: (fn) => async (...args) => fn(ctx, ...args), str });
  assert.deepEqual([...handlers.keys()], ['recordings', 'recordings-day', 'recordings-page', 'open-recorder']);
  const folders = await handlers.get('recordings')();
  assert.equal(folders[0].id, 'omi');
  const day = await handlers.get('recordings-day')('omi', '2026-11-21');
  assert.equal(day.sessions.length, 2);
  const file = await handlers.get('recordings-page')('omi', '2026-11-21', ['2026-11-21 14-00-00 Later.md']);
  assert.ok(file.startsWith(path.join(dataRoot, '.cache', 'recordings') + path.sep));
  await assert.rejects(handlers.get('recordings-page')('omi', '2026-11-21', '2026-11-21 14-00-00 Later.md'), TypeError);
  await assert.rejects(handlers.get('recordings-day')('nope', '2026-11-21'), /no longer in the library/);
});

test('openRecorder: by its bundle identifier on a Mac; said plainly when it is not installed, or off a Mac', async () => {
  const calls = [];
  assert.deepEqual(await openRecorder({ platform: 'darwin', run: async (...args) => { calls.push(args); } }), { opened: true });
  assert.deepEqual(calls, [['/usr/bin/open', ['-b', BUNDLE_ID]]]);
  assert.equal(BUNDLE_ID, 'com.mathetic.OmiImport');
  const missing = async () => { throw Object.assign(new Error('Command failed'), { stderr: 'Unable to find application with bundle identifier com.mathetic.OmiImport' }); };
  await assert.rejects(openRecorder({ platform: 'darwin', run: missing }), /Engelbart Recorder is not installed on this Mac/);
  await assert.rejects(openRecorder({ platform: 'darwin', run: async () => { throw new Error('boom'); } }), /Engelbart Recorder did not open/);
  await assert.rejects(openRecorder({ platform: 'linux', run: async () => assert.fail('nothing is run off a Mac') }), /is a Mac app/);
});

test('the panel\'s words: a day\'s name and line, a session\'s row', async () => {
  const { dayLabel, dayMeta, sessionRow, lengthLabel } = await model();
  const now = new Date(2026, 11, 11, 15, 0);
  assert.equal(dayLabel('2026-12-11', now), 'Today');
  assert.equal(dayLabel('2026-12-10', now), 'Yesterday');
  assert.equal(dayLabel('2026-12-09', now), 'Wednesday 9 December');
  assert.equal(dayLabel('2025-12-09', now), 'Tuesday 9 December 2025');
  assert.equal(dayMeta({ conversations: 3, audio: 102, untranscribed: 29 }), '3 conversations · 29 recordings without a transcript');
  assert.equal(dayMeta({ conversations: 1, audio: 1, untranscribed: 0 }), '1 conversation');
  assert.equal(dayMeta({ conversations: 0, audio: 121, untranscribed: 121 }), 'No transcripts yet · 121 recordings');
  assert.equal(lengthLabel(3720), '1 h 2 min');
  const row = sessionRow({ clock: '10:16–10:34', seconds: 1049, conversations: [
    { title: 'A Coffee Shop Visit', speakers: ['Speaker A', 'Speaker B'] }, { title: 'Ordering', speakers: ['Hudson'] }, { title: '', preview: 'That was quick.', speakers: ['Hudson', 'Voice 2'] },
  ] });
  assert.deepEqual(row, { title: '10:16–10:34  A Coffee Shop Visit', meta: '17 min · Speaker A, Speaker B, Hudson +1 · 3 conversations' });
});
