'use strict';

// The person's days (2026-12-05, src/main/bart/day-record.cjs): Chat is told where the quick notes and the voice
// recordings are, may read the recordings' folder, and its citations of them are checked like any other.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const daily = require('../src/main/store/daily.cjs');
const { dayRecord, quickNotes, voiceRecordings, recordingFolders, nowLine, localDay, withDirs, isHeld, HELD } = require('../src/main/bart/day-record.cjs');
const { buildContext } = require('../src/main/bart/context.cjs');
const { checkCitations, resolveSource } = require('../src/main/bart/cite.cjs');
const { BART_SYSTEM_PROMPT } = require('../src/main/bart/system-prompt.cjs');
const { createBart, closedRule } = require('../src/main/bart/ask.cjs');
const models = require('../src/main/bart/models.cjs');
const { citeHref } = require('../src/shared/passage-link.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `engelbart-days-${name}-`));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const link = (label, address, find, cite, extra = {}) => `[${label}](${citeHref({ address, find, cite, ...extra })})`;

// A transcript as the Omi importer writes one.
const transcript = (started, turns) => [
  `# A recording`, '', `- Started: ${started} -08:00`, '- Length: 2 min 0 s', '- Speakers: Hudson, Voice 12', '- Pendant: Omi, firmware 3.0.21', '', '## Transcript', '',
  ...turns.flatMap(([who, at, words]) => [`**${who}** (${at}) ${words}`, '']),
].join('\n');

/** A recordings folder: two days of transcripts, the importer's own folder with one held back. */
function recordings() {
  const dir = path.join(tmp('voice'), 'Omi');
  const shown = write(path.join(dir, '2026-12-04', '2026-12-04 09-15-00.md'), transcript('2026-12-04 09:15:00', [
    ['Hudson', '09:15:04', 'I think the tutor should fade its hints once the learner starts testing on their own.'],
    ['Voice 12', '09:15:20', 'Then measure how many test cases they write before and after the fade.'],
    ['Unknown', '09:15:41', 'Somebody should also check whether the pilot room is free on Thursday afternoon.'],
  ]));
  write(path.join(dir, '2026-12-05', '2026-12-05 11-15-57.md'), transcript('2026-12-05 11:15:57', [['Hudson', '11:16:00', 'Picking up two books from the library hold shelf today.']]));
  write(path.join(dir, '2026-12-05', '2026-12-05 11-15-57.opus'), 'OggS');
  const held = write(path.join(dir, HELD, 'held', '2026-12-04', '2026-12-04 21-00-00.md'), transcript('2026-12-04 21:00:00', [['Unknown', '21:00:02', 'A television programme about deep sea fishing boats was playing loudly.']]));
  write(path.join(dir, HELD, 'ledger.json'), '{}');
  return { dir, shown, held };
}

test('dayRecord: the time now, a line per folder, and the recordings\' folder to grant; nothing when the person keeps neither', () => {
  const root = tmp('root'), now = new Date(2026, 11, 5, 14, 40); // 5 December 2026, 14:40 where the tests run
  assert.deepEqual(dayRecord({ dataRoot: root, rows: [], now }), { lines: [], dirs: [], closed: [] });
  assert.equal(quickNotes(root), null);

  const notes = path.join(root, daily.DAILY_DIR);
  for (const name of ['12-01-2026', '11-22-2026', '01-02-2027']) write(path.join(notes, `${name}.md`), '## 10:00 UTC\na thought\n');
  write(path.join(notes, 'not a day.md'), 'x');
  assert.deepEqual(quickNotes(root), { dir: notes, days: ['11-22-2026', '12-01-2026', '01-02-2027'] }, 'oldest first by the date, not by the name');

  const voice = recordings(), plain = tmp('plain');
  write(path.join(plain, '2026-12-04', 'notes.md'), 'a folder of the library that no importer keeps');
  // 2026-12-11: a day of audio alone (not transcribed yet, or every conversation held) is no day Chat can read.
  write(path.join(voice.dir, '2026-12-06', '2026-12-06 08-00-00.opus'), 'OggS');
  const rows = [
    { id: 'a', type: 'folder', name: 'Omi', folder_path: voice.dir, path: null },
    { id: 'b', type: 'folder', name: 'Plain', folder_path: plain, path: null },
    { id: 'c', type: 'folder', name: 'Gone', folder_path: path.join(plain, 'missing'), path: null },
    { id: 'd', type: 'md', name: 'A note', path: path.join(voice.dir, 'x.md') },
    { id: 'e', type: 'folder', name: 'Omi again', folder_path: voice.dir, path: null },
  ];
  assert.deepEqual(voiceRecordings(rows), [{ name: 'Omi', dir: voice.dir, days: ['2026-12-04', '2026-12-05'] }], 'the folder the importer keeps, once, and only its days with a transcript');
  assert.deepEqual(recordingFolders(rows), [{ id: 'a', name: 'Omi', dir: voice.dir, dayFolders: ['2026-12-04', '2026-12-05', '2026-12-06'] }], 'every day folder, for the Recordings panel');
  assert.deepEqual(voiceRecordings([{ type: 'folder', name: 'Home', folder_path: voice.dir }], voice.dir), [], 'never the home folder');

  const today = daily.dailyName(now), out = dayRecord({ dataRoot: root, rows, now });
  assert.deepEqual([out.dirs, out.closed], [[voice.dir], [path.join(voice.dir, HELD)]], 'the folder is granted, the importer\'s own inside it closed');
  assert.equal(out.lines.length, 3);
  assert.equal(out.lines[0], nowLine(now));
  assert.match(out.lines[0], /^now: Saturday,? 5 December 2026, 14:40 where the person is \(UTC[+-]\d\d:\d\d\); \d\d:\d\d UTC on \d\d-\d\d-2026$/);
  assert.equal(out.lines[1], `quick notes: ${notes} (what the person typed into the quick capture bar; a file a day named mm-dd-yyyy.md by the UTC date; 3 days from 11-22-2026 to 01-02-2027; none yet for today, ${today})`);
  assert.equal(out.lines[2], `voice recordings: ${voice.dir} ("Omi": transcripts of what was said around the person; a folder a day named yyyy-mm-dd by their local date, a .md per conversation named by when it started; those from Omi's cloud mark a turn "**Speaker A** · m:ss", minutes into the conversation, its words on the next line; 2 days from 2026-12-04 to 2026-12-05; today's is 2026-12-05; never open its .omi-import folder)`);
  assert.match(dayRecord({ dataRoot: root, rows, now: new Date(2026, 11, 6, 9) }).lines[2], /; none yet for today, 2026-12-06;/, 'a day of audio alone is not sent to as today\'s');
  assert.equal(localDay(now), '2026-12-05');

  // Today's note, once there is one; a single day reads as one.
  write(path.join(notes, `${today}.md`), '## 22:40 UTC\ntoday\n');
  assert.match(dayRecord({ dataRoot: root, rows: [], now }).lines[1], new RegExp(`; today's is ${today}\\.md\\)$`));
  const one = tmp('one');
  write(path.join(one, daily.DAILY_DIR, '12-01-2026.md'), 'x');
  assert.match(dayRecord({ dataRoot: one, rows: [], now }).lines[1], /; 1 day, 12-01-2026; none yet for today/);

  assert.deepEqual(withDirs(['/a', '/b'], ['/a/inside', '/c', '/b']), ['/a', '/b', '/c'], 'nothing already inside a granted folder');
  assert.deepEqual([isHeld(voice.held), isHeld(voice.shown), isHeld(path.join(voice.dir, HELD))], [true, false, true]);
});

test('Chat\'s and Create\'s context carries the lines and may read the recordings, in a project and outside one (Chat\'s); Brainstorm\'s and Discover\'s does not', async (t) => {
  const homeDir = tmp('home'), layout = ensureHome(homeDir);
  const ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  t.after(() => db.closeAll());
  const project = await projects.createProject(ctx, { name: 'Tutors' });
  const workspace = await projects.createWorkspace(ctx, project.id, { name: 'Hints' });
  const ref = { kind: 'workspace', workspaceId: workspace.id };
  await projects.writeDoc(ctx, project.id, ref, '@bart what did I say about fading hints?\nbart~> d1\n');
  const asked = (agent) => buildContext(ctx, project.id, { ref, workspaceId: workspace.id, askId: 'd1', agent });

  // Neither kept: the head says nothing of them.
  const bare = await asked('bart');
  assert.doesNotMatch(bare.head, /\nnow: |quick notes:|voice recordings:/);
  assert.deepEqual(bare.closed, []);

  // The CLI, stubbed: what it is run with.
  const calls = [];
  const run = (shell, args, options, callback) => {
    calls.push({ command: args[args.length - 1], env: options.env });
    callback(null, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'said' })}\n`);
  };
  const bart = createBart({ readModels: () => models.loadModels(ctx.dataRoot), environment: { PATH: '/usr/bin', SHELL: '/bin/zsh', HOME: homeDir }, runDirectory: path.join(homeDir, 'runs'), run });
  const ask = (askId) => bart.ask(ctx, project.id, { askId, ref, workspaceId: workspace.id, text: '--opus what did I say about fading hints?' });
  await ask('d0');
  assert.doesNotMatch(calls.at(-1).command, /--disallowedTools/, 'with no recordings nothing is refused: the command is as it was');

  const voice = recordings();
  await ctx.libraryDb.insert({ id: randomUUID(), name: 'Omi', type: 'folder', tags: [], path: null, folder_path: voice.dir, project_id: null });
  const today = (await daily.ensureDaily(ctx)).row;
  await projects.writeDoc(ctx, null, { kind: 'note', id: today.id }, '## 09:00 UTC\nallow me to drag these prompt windows outside engelbart\n');

  const chat = await asked('bart');
  const lines = chat.head.split('\n'), end = lines.indexOf('</engelbart>');
  assert.deepEqual(lines.slice(end - 3, end).map((line) => line.split(':')[0]), ['now', 'quick notes', 'voice recordings'], 'the last lines of <engelbart>');
  assert.ok(lines[end - 2].startsWith(`quick notes: ${path.join(ctx.dataRoot, daily.DAILY_DIR)} (`) && lines[end - 2].endsWith(`; today's is ${today.name}.md)`), lines[end - 2]);
  assert.ok(lines[end - 1].startsWith(`voice recordings: ${voice.dir} ("Omi": `), lines[end - 1]);
  assert.ok(chat.dirs.includes(voice.dir), 'the recordings\' folder is granted');
  assert.deepEqual(chat.closed, [path.join(voice.dir, HELD)], 'and the importer\'s own folder in it closed');

  // Claude Code is refused that folder: a Read deny rule, after the folders it is granted.
  await ask('d1');
  const last = calls.at(-1), granted = Object.keys(last.env).filter((key) => /^ENGELBART_BART_DIR\d+$/.test(key));
  assert.match(last.command, new RegExp(`--add-dir "\\$ENGELBART_BART_DIR${granted.length - 1}" --disallowedTools "\\$ENGELBART_BART_CLOSED0" --model `));
  assert.ok(granted.some((key) => last.env[key] === voice.dir));
  assert.equal(last.env.ENGELBART_BART_CLOSED0, `Read(/${path.join(voice.dir, HELD)}/**)`);
  assert.equal(closedRule('/a/b c'), 'Read(//a/b c/**)');
  assert.ok(!JSON.parse(chat.contextJson.replace(/^<context_json>\n|\n<\/context_json>$/g, '')).some((entry) => entry.name === 'Omi' || entry.name === today.name), 'neither is listed: they are no project\'s, and nothing summarizes them');

  // Create reads them too (2026-12-05, Hudson: "create should also be able to read omi"), the importer's folder closed.
  const create = await asked('create');
  assert.match(create.head, /\nnow: .+\nquick notes: .+\nvoice recordings: .+\n<\/engelbart>/, 'create');
  assert.ok(create.dirs.includes(voice.dir), 'create: the recordings\' folder is granted');
  assert.deepEqual(create.closed, [path.join(voice.dir, HELD)], 'create: and the importer\'s own folder in it closed');
  for (const agent of ['brainstorm', 'discover']) {
    const other = await asked(agent);
    assert.doesNotMatch(other.head, /quick notes:|voice recordings:|\nnow: /, agent);
    assert.ok(!other.dirs.includes(voice.dir), agent);
    assert.deepEqual(other.closed, [], agent);
  }

  // From the quick capture bar, of no project.
  const bar = await buildContext(ctx, null, { ref: { kind: 'note', id: today.id }, workspaceId: null, askId: 'd2', agent: 'bart', question: 'x' });
  assert.match(bar.head, /\nnow: .+\nquick notes: .+\nvoice recordings: .+\n<\/engelbart>/);
  assert.ok(bar.dirs.includes(voice.dir));
  assert.deepEqual(bar.closed, [path.join(voice.dir, HELD)]);

  // The instructions say what the lines are, when to search and how to cite.
  for (const said of ['"quick notes:" is the folder', '"voice recordings:" is the folder', '- The person\'s days: search the quick notes and the voice recordings when', 'never search it, read it or cite it', 'A quick note and a voice recording are citable by their own paths']) assert.ok(BART_SYSTEM_PROMPT.includes(said), said);
});

test('citations: a transcript is cited by its path, its speaker and day the transcript\'s; a held one is not; a quick note is the person\'s', async (t) => {
  const homeDir = tmp('cite'), layout = ensureHome(homeDir);
  const ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  t.after(() => db.closeAll());
  const project = await projects.createProject(ctx, { name: 'Tutors' });
  const workspace = await projects.createWorkspace(ctx, project.id, { name: 'Hints' });
  const voice = recordings();
  await ctx.libraryDb.insert({ id: randomUUID(), name: 'Omi', type: 'folder', tags: [], path: null, folder_path: voice.dir, project_id: null });
  const note = (await daily.ensureDaily(ctx, new Date('2026-11-30T21:16:00Z'))).row;
  await projects.writeDoc(ctx, null, { kind: 'note', id: note.id }, '## 21:16 UTC\nallow me to drag these prompt windows outside engelbart\n');
  const library = await ctx.libraryDb.list();
  const check = (body) => checkCitations(body, { library, dataRoot: ctx.dataRoot, projectId: project.id, workspaceId: workspace.id, today: new Date(2026, 11, 6) });

  // A folder's row keeps its place as folder_path: a file inside it resolves (it never did while only `path` was read).
  assert.deepEqual([resolveSource(voice.shown, { library, dataRoot: ctx.dataRoot }).kind, resolveSource(voice.held, { library, dataRoot: ctx.dataRoot }).reason], ['folder-file', 'held']);

  const out = await check([
    `You wanted the hints to fade ${link('You', voice.shown, 'the tutor should fade its hints once the learner starts testing', 'you')}.`,
    `They proposed a measure ${link('Meeting · today', voice.shown, 'measure how many test cases they write before and after', 'other')}.`,
    `Someone asked about the room ${link('Someone', voice.shown, 'check whether the pilot room is free on Thursday', 'other')}.`,
    `A television was on ${link('Unknown', voice.held, 'A television programme about deep sea fishing boats', 'other')}.`,
    `You asked for it ${link('You', note.path, 'drag these prompt windows outside engelbart', 'you')}.`,
    `Not said ${link('You', voice.shown, 'the tutor should never fade its hints at all', 'you')}.`,
  ].join('\n'));
  assert.deepEqual(out.kept.map((kept) => [kept.label, kept.cite, path.basename(kept.address)]), [
    ['You · Dec 4', 'you', '2026-12-04 09-15-00.md'],
    ['Voice 12 · Dec 4', 'other', '2026-12-04 09-15-00.md'], // the transcript names the speaker, whatever the label said
    ['Someone · Dec 4', 'other', '2026-12-04 09-15-00.md'], // a voice nobody named
    [`You · ${new Date(note.created).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(new Date(note.created).getFullYear() !== 2026 ? { year: 'numeric' } : {}) })}`, 'you', `${note.name}.md`],
  ], 'dated by when the recording started, not by when its file was written');
  assert.deepEqual(out.dropped.map((dropped) => dropped.reason), ['held', 'not-found']);
  assert.match(out.body, /^A television was on\.$/m, 'the sentence stays, its citation gone');
});
