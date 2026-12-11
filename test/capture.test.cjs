'use strict';

// Quick capture (2026-11-17): the parts that can be held without a window. The bar itself, opened in the real app and
// driven end to end, is scripts/smoke-capture.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const db = require('../src/main/store/db.cjs');
const projects = require('../src/main/store/projects.cjs');
const daily = require('../src/main/store/daily.cjs');
const keys = require('../src/shared/shortcuts.cjs');
const words = require('../src/shared/capture-text.cjs');
const { describeFront, entryLines, appended, answered, shownAnswer, titleLine, fromLine, keywords, createCapture } = require('../src/main/capture/actions.cjs');
const { classifyStep, parseKind, createClassifier, createFakeClassifier, CLASSIFY_PROMPT } = require('../src/main/capture/classify.cjs');
const models = require('../src/main/bart/models.cjs');
const { saveSettingsModels } = require('../src/main/bart/settings.cjs');
const { createShortcuts } = require('../src/main/capture/shortcuts.cjs');
const { createKeys, helperPath } = require('../src/main/capture/keys.cjs');
const { placeOverlay, BAR_WIDTH, PAD, SIDE } = require('../src/main/capture/window.cjs');

test.after(async () => { await db.closeAll(); });

/* ------------------------------------------------------------------ shortcuts, as they are written and matched */

test('shortcuts: the three changeable ones and their defaults (⌘ twice, ⌘J, ⌃1–9)', () => {
  assert.deepEqual(keys.ROWS.map((row) => row.id), ['capture', 'next', 'projects']);
  const binds = keys.withDefaults(null);
  assert.deepEqual(binds, { capture: { double: 'cmd' }, next: { mods: ['cmd'], key: 'J' }, projects: { mods: ['ctrl'], digits: true } });
  assert.deepEqual([keys.comboText(binds.capture), keys.comboLabel(binds.capture), keys.caps(binds.capture)], ['⌘⌘', '⌘ twice', ['⌘']]);
  assert.deepEqual([keys.comboText(binds.next), keys.caps(binds.next)], ['⌘J', ['⌘', 'J']]);
  assert.deepEqual([keys.comboText(binds.projects), keys.caps(binds.projects)], ['⌃1–9', ['⌃', '1–9']]);
});

test('shortcuts: what is stored is kept only where it is a binding of the row\'s kind', () => {
  const stored = keys.withDefaults({ capture: { mods: ['shift', 'cmd'], key: 'Space' }, next: { double: 'ctrl' }, projects: { mods: ['opt'], key: 'P' }, other: { mods: ['cmd'], key: 'X' } });
  assert.deepEqual(stored.capture, { mods: ['cmd', 'shift'], key: 'Space' }, 'modifiers in the order they are written');
  assert.deepEqual(stored.next, { mods: ['cmd'], key: 'J' }, 'a double tap is quick capture\'s alone');
  assert.deepEqual(stored.projects, { mods: ['ctrl'], digits: true }, 'Go to a project is a modifier with a number');
  assert.equal(stored.other, undefined);
  assert.equal(keys.normalize({ mods: [], key: 'J' }), null, 'a letter alone is typing');
  assert.equal(keys.normalize({ mods: ['shift'], key: 'J' }), null, 'so is a capital');
  assert.deepEqual(keys.normalize({ mods: [], key: 'F5' }), { mods: [], key: 'F5' });
  assert.equal(keys.normalize({ double: 'fn' }), null);
});

test('shortcuts: a chord that is taken says by what', () => {
  const binds = keys.withDefaults(null);
  assert.equal(keys.conflictFor('capture', { mods: ['opt'], key: 'Space' }, binds), '⌥Space is used by ChatGPT. Choose another.');
  assert.equal(keys.conflictFor('capture', { mods: ['cmd'], key: 'J' }, binds), '⌘J is already “Next agent needing attention”. Choose another.');
  assert.equal(keys.conflictFor('next', { double: 'cmd' }, binds), 'A double tap works only for Quick capture.');
  assert.equal(keys.conflictFor('projects', { mods: ['cmd'], digits: true }, binds), '⌘1–9 already switches Stage and Terminal tabs. Choose another.');
  assert.equal(keys.conflictFor('next', { mods: ['cmd'], key: '\\' }, binds), '⌘\\ already does “Show or hide the sidebar”. Choose another.');
  assert.equal(keys.conflictFor('capture', { mods: ['ctrl', 'opt'], key: 'Space' }, binds), '');
  assert.equal(keys.conflictFor('next', { mods: ['cmd'], key: 'J' }, binds), '', 'its own binding is no clash');
});

test('shortcuts: a key press matched, from a page\'s event and from main\'s before-input-event', () => {
  const next = { mods: ['cmd'], key: 'J' }, projects = { mods: ['ctrl'], digits: true };
  assert.equal(keys.matches({ code: 'KeyJ', key: 'j', metaKey: true }, next), true);
  assert.equal(keys.matches({ code: 'KeyJ', key: 'J', metaKey: true, shiftKey: true }, next), false, 'another modifier held is another chord');
  assert.equal(keys.matches({ code: 'KeyJ', key: 'j', meta: true, control: false, alt: false, shift: false }, next), true, 'Electron\'s input');
  assert.equal(keys.matches({ code: 'KeyK', key: 'k', metaKey: true }, next), false);
  assert.equal(keys.matches({ code: 'Digit3', key: '3', ctrlKey: true }, projects), 3);
  assert.equal(keys.matches({ code: 'Digit0', key: '0', ctrlKey: true }, projects), 0);
  assert.equal(keys.matches({ code: 'Digit3', key: '3', ctrlKey: true, metaKey: true }, projects), 0);
  assert.equal(keys.matches({ code: 'KeyJ', metaKey: true }, { double: 'cmd' }), false, 'a double tap is never a key press');
  assert.equal(keys.accelerator({ mods: ['cmd', 'shift'], key: 'Space' }), 'Command+Shift+Space');
  assert.equal(keys.accelerator({ mods: ['ctrl', 'opt'], key: '↵' }), 'Control+Alt+Return');
  assert.equal(keys.accelerator({ double: 'cmd' }), null);
});

/* ------------------------------------------------------------------ what is typed into the bar */

test('the bar: a "?" asks, /ask asks, /remember keeps (also a line that ends in "?")', () => {
  assert.equal(words.parseMode('Captures should keep the app they came from'), 'capture');
  assert.equal(words.parseMode('What did I write about provenance?'), 'ask');
  assert.equal(words.parseMode('/ask provenance'), 'ask');
  // An agent named at the start is asked, as a document's line asks it (2026-11-24); what follows is its to read.
  assert.deepEqual(['@discover tutors that fade --deep', '/ask @create a one-page summary', '@Chat hello', '@orient', '@bart x', 'email @discover later', '@discovery of x', '@[Note](lib:1) y'].map((typed) => [words.agentOf(typed).agent, words.agentOf(typed).rest, words.parseMode(typed)]),
    [['discover', 'tutors that fade --deep', 'ask'], ['create', 'a one-page summary', 'ask'], ['bart', 'hello', 'ask'], ['brainstorm', '', 'ask'], ['bart', 'x', 'ask'], ['', 'email @discover later', 'capture'], ['', '@discovery of x', 'capture'], ['', '@[Note](lib:1) y', 'capture']]);
  assert.equal(words.parseMode('/remember @discover is good'), 'capture', '/remember wins');
  assert.equal(words.parseMode('/remember does a capture need a home?'), 'capture');
  assert.equal(words.parseMode('/remember does a capture need a home?', true), 'capture', '/remember wins over ⌘↵');
  assert.equal(words.parseMode('a thought', true), 'ask', '⌘↵ asks whatever is typed');
  assert.equal(words.parseMode('   '), 'capture');
  assert.equal(words.bodyOf('/remember  keep this'), 'keep this');
  assert.equal(words.bodyOf('/asking is not a command'), '/asking is not a command');
  assert.deepEqual([words.urlOf('see inkandswitch.com/embark today'), words.firstLink('see inkandswitch.com/embark today')], ['inkandswitch.com/embark', 'https://inkandswitch.com/embark']);
  assert.equal(words.urlOf('no address here, e.g. none'), null);
});

test('the bar: a note\'s preview is its headings, lists and paragraphs, a chat read as asked and answered, the words marked', () => {
  const html = words.previewHtml(['## 16:14 UTC', 'Provenance matters <b>here</b>', '- one **bold** item', '- [ ] a task', '> quoted', 'bart# [chat 2026-11-17T16:14:00Z] On provenance', '@chat --sonnet what is provenance?', 'bart~> abc', 'bart> It is where a thing came from.', 'See @[A note](lib:1234) and [a page](https://example.com)'].join('\n'), ['provenance']);
  assert.match(html, /<h4>16:14 UTC<\/h4>/);
  assert.match(html, /<p><em>Provenance<\/em> matters &lt;b&gt;here&lt;\/b&gt;<\/p>/, 'the note\'s own text is never markup');
  assert.match(html, /<ul><li>one <b>bold<\/b> item<\/li><li>a task<\/li><\/ul>/);
  assert.match(html, /<blockquote>quoted<\/blockquote>/);
  assert.match(html, /<h4>On <em>provenance<\/em><\/h4>/);
  assert.match(html, /<span class="pk-q">@bart<\/span> what is <em>provenance<\/em>\?/, 'flags are left out');
  assert.ok(!html.includes('bart~>') && !html.includes('abc'), 'a run\'s pending line is not shown');
  assert.match(html, /<p>It is where a thing came from\.<\/p>/);
  assert.match(html, /<p>See A note and a page<\/p>/);
  assert.equal(words.markWords('desktop and Desk', ['desk']), '<em>desktop</em> and <em>Desk</em>');
});

/* ------------------------------------------------------------------ what was in front, and an entry */

test('what is in front: a page, a pdf, a file, another app, Engelbart itself, nothing', () => {
  const page = describeFront({ app: 'Google Chrome', bundle: 'com.google.Chrome', title: 'As We May Think - The Atlantic - Google Chrome', url: 'https://www.theatlantic.com/magazine/archive/1945/07/as-we-may-think/303881/', selection: '  trails  ' });
  assert.deepEqual([page.kind, page.noun, page.title, page.where, page.selection], ['page', 'page', 'As We May Think - The Atlantic', 'theatlantic.com', 'trails']);
  const pdf = describeFront({ app: 'Google Chrome', title: 'AugmentingHumanIntellect.pdf', url: 'https://dougengelbart.org/pubs/AugmentingHumanIntellect.pdf' });
  assert.deepEqual([pdf.kind, pdf.noun], ['pdf', 'PDF']);
  const file = describeFront({ app: 'Preview', title: 'paper.pdf', document: 'file:///Users/someone/My%20Papers/paper.pdf' });
  assert.deepEqual([file.kind, file.noun, file.file], ['pdf', 'PDF', '/Users/someone/My Papers/paper.pdf']);
  const other = describeFront({ app: 'Terminal', title: 'zsh' });
  assert.deepEqual([other.kind, other.noun, other.title], ['app', '', 'zsh']);
  const own = describeFront({ app: 'Engelbart', title: 'x' }, { title: 'Quick capture of thoughts', where: 'Engelbart › Library', workspaceId: 'w1', projectId: 'p1' });
  assert.deepEqual([own.kind, own.title, own.workspaceId, own.noun], ['engelbart', 'Quick capture of thoughts', 'w1', '']);
  assert.equal(describeFront(null).kind, '');
  assert.equal(describeFront({ app: 'Safari', url: 'file:///etc/passwd' }).url, '', 'only a web address is a page');
});

test('an entry: a heading that says when (UTC), what was typed, where it was written, what was selected', () => {
  const at = new Date('2026-11-17T18:42:09Z');
  assert.deepEqual(entryLines({ at, text: 'A thought' }), ['## 18:42 UTC', 'A thought']);
  assert.deepEqual(entryLines({ at, withDate: true, text: 'A thought\n\nits second line\n\n' }), ['## 2026-11-17 18:42 UTC', 'A thought', '', 'its second line'], 'a project\'s document says the day too');
  const page = describeFront({ app: 'Arc', title: 'As We May Think', url: 'https://example.com/awmt', selection: 'a web of trails\ncarried by the cells' });
  assert.deepEqual(entryLines({ at, text: 'Trails are the unit', front: page }), ['## 18:42 UTC', 'Trails are the unit', 'From [As We May Think](https://example.com/awmt)', '> a web of trails', '> carried by the cells']);
  assert.equal(fromLine(describeFront({ app: 'Engelbart' }, { title: 'Sidebar [v2]', workspaceId: 'w9' })), 'From @[Sidebar v2](ws:w9)', 'a mention of the workspace, its brackets taken out');
  assert.equal(fromLine(describeFront({ app: 'Terminal', title: 'zsh' })), 'From Terminal: zsh');
  assert.equal(fromLine(describeFront({ app: 'Finder' })), 'From Finder');
  assert.equal(fromLine(describeFront(null)), '');
  assert.deepEqual(entryLines({ at, front: page, question: 'what is\na trail?' }).slice(-1), ['@chat what is a trail?'], 'a question is one line, asked of Chat');
  assert.deepEqual(entryLines({ at, text: 'with a note', front: { selection: 'the quote' }, saved: { id: 'abc', name: 'A [page]' } }), ['## 18:42 UTC', 'Saved @[A page](lib:abc)', 'with a note', '> the quote']);
  assert.equal(appended('', ['## x', 'y']), '## x\ny\n');
  assert.equal(appended('before\n\n\n', ['## x', 'y']), 'before\n\n## x\ny\n', 'one blank line between what was there and the entry');
});

test('a question\'s words worth searching for', () => {
  assert.deepEqual(keywords('What did I write about provenance?'), ['provenance']);
  assert.deepEqual(keywords('/ask how does the memex link trails'), ['memex', 'link', 'trails']);
  assert.deepEqual(keywords('?'), []);
});

/* ------------------------------------------------------------------ the daily note */

test('the daily note: named by the UTC date, tagged note and daily, of no project; made once a day', async () => {
  // 9pm in San Diego on the 16th is already the 17th in UTC: the note is the 17th's.
  const at = new Date('2026-11-17T05:00:00Z');
  assert.equal(daily.dailyName(at), '11-17-2026');
  assert.equal(daily.dailyTime(at), '05:00 UTC');
  assert.equal(daily.msToNextUtcDay(new Date('2026-11-17T23:59:00Z'), 5000), 65000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-daily-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const first = await daily.ensureDaily(ctx, at);
  assert.equal(first.made, true);
  assert.deepEqual([first.row.name, first.row.type, [...first.row.tags].sort(), first.row.project_id, first.row.source, first.row.item_date], ['11-17-2026', 'md', ['daily', 'note'], null, 'engelbart', '2026-11-17']);
  assert.equal(first.row.path, path.join(root, 'assets', 'daily', '11-17-2026.md'));
  const again = await daily.ensureDaily(ctx, new Date('2026-11-17T23:00:00Z'));
  assert.deepEqual([again.made, again.row.id], [false, first.row.id], 'the same day, the same note');
  assert.equal((await daily.ensureDaily(ctx, new Date('2026-11-18T00:00:01Z'))).row.name, '11-18-2026');
  assert.equal((await ctx.libraryDb.list()).length, 2);

  // It is read and saved by its row alone, with no project (the main process) or whichever project's window has it open.
  const ref = { kind: 'note', id: first.row.id };
  assert.equal(await projects.readDoc(ctx, null, ref), '');
  const saved = await projects.writeDoc(ctx, null, ref, '## 05:00 UTC\nA thought\n');
  assert.ok(saved.lastEdited);
  assert.equal(fs.readFileSync(first.row.path, 'utf8'), '## 05:00 UTC\nA thought\n');
  assert.equal((await ctx.libraryDb.get(first.row.id)).char_count, 23, 'its length is counted as any note\'s is');
  assert.ok(await daily.looseNote(ctx, first.row.id));
  assert.equal(await daily.looseNote(ctx, 'no-such-note'), null);
  await assert.rejects(() => ctx.libraryDb.insert({ id: 'x1', name: 'x', type: 'md', tags: ['daily'] }), /daily goes with note/);
});

test('remember and ⌘S write through the document\'s own save, to today\'s note or the project picked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const made = await projects.createProject(ctx, { name: 'Memex' });
  const workspace = await projects.createWorkspace(ctx, made.id, { name: 'Trails' });
  const changes = [], told = [], revealed = [], asks = [], imported = [], ink = new Map();
  let chatFails = false, nextId = 'mark-1';
  const ROW = '0b0f6f0e-3c1d-4c56-9a51-6f0c8a1d2e3f', PIC = '0b6f6a52-7c1e-4f0a-9d5e-2f4d3c1b7a90';
  const at = new Date('2026-11-17T18:42:00Z');
  const toCurius = [];
  const capture = createCapture({
    context: async () => ctx, projects, library: {
      lookupItem: async () => ({ row: null }), addWebMark: async (_ctx, url, mark) => { told.push(['mark', url, mark.quote.exact]); return true; },
      readAnnotations: async (_ctx, id) => ink.get(id) || null, writeAnnotations: async (_ctx, id, value) => { ink.set(id, JSON.parse(JSON.stringify(value))); },
    },
    // The highlights already made on a pdf (./highlights.cjs), here two on page 3.
    importHighlights: async ({ bytes }) => { imported.push(bytes.length); return { marks: { 3: [{ id: 'scholar-7', rects: [], text: 'a' }, { id: 'pdf-3-ab', rects: [], text: 'b' }] } }; },
    search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const before = await projects.readDoc(ctx, pid, ref), text = change(before); await projects.writeDoc(ctx, pid, ref, text); changes.push([pid, ref.kind]); return { text, revision: changes.length, changed: true }; },
    addLink: async (input) => ({ row: await ctx.libraryDb.insert({ id: ROW, name: 'As We May Think', type: 'website', url: input }), existed: false }),
    reveal: (target) => { revealed.push(target); return true; },
    placeNow: () => ({ projectId: made.id }),
    announce: (channel, payload) => told.push([channel, payload && payload.projectId]),
    // Chat as main holds it (bart/ask.cjs): the note as it is when the run starts, progress, then the answer's lines.
    bart: () => ({
      ask: async (_ctx, pid, question, { onProgress }) => {
        asks.push({ pid, ...question, note: await projects.readDoc(ctx, pid, question.ref) });
        onProgress({ step: 1, of: 3, name: 'Sonnet', effort: 'high' });
        onProgress({ lines: ['A trail is'] });
        if (chatFails) throw new Error('Claude Code is signed out');
        return { lines: ['bart> A trail is a path.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*'], meta: { level: { name: 'Sonnet', effort: 'high' } } };
      },
      stop: (id) => id === 'capture-mark-1',
    }),
    nameChat: () => async ({ text }) => ({ title: `Named: ${text}`, named: true }),
    savedPage: (url, title) => { toCurius.push([url, title]); },
    now: () => at,
    newId: () => nextId,
  });
  const page = describeFront({ app: 'Google Chrome', title: 'As We May Think', url: 'https://example.com/awmt', selection: 'a web of trails' });

  const kept = await capture.remember({ text: '/remember Trails are the unit?', front: page });
  assert.deepEqual([kept.name, kept.daily, kept.projectId], ['11-17-2026', true, null]);
  const note = fs.readFileSync(path.join(root, 'assets', 'daily', '11-17-2026.md'), 'utf8');
  assert.equal(note, '## 18:42 UTC\nTrails are the unit?\nFrom [As We May Think](https://example.com/awmt)\n> a web of trails\n');
  assert.deepEqual(changes[0], [null, 'note']);

  const filed = await capture.remember({ text: 'For the project', dest: { projectId: made.id, workspaceId: workspace.id } });
  assert.deepEqual([filed.name, filed.daily, filed.workspaceId], ['Trails', false, workspace.id]);
  assert.match(await projects.readDoc(ctx, made.id, { kind: 'workspace', workspaceId: workspace.id }), /## 2026-11-17 18:42 UTC\nFor the project\n$/);
  assert.ok(told.some(([channel, id]) => channel === 'engelbart:project-changed' && id === made.id));
  await assert.rejects(() => capture.remember({ text: '/remember   ' }), /nothing to remember/);

  // ⌘S: the page is added, its selection is a highlight on it, and today's note mentions it.
  const out = await capture.savePage({ front: page, note: 'read this' });
  assert.deepEqual([out.name, out.noun, out.marks, out.noted, out.daily, out.where], ['As We May Think', 'page', 1, true, '11-17-2026', '']);
  assert.deepEqual(told.find(([channel]) => channel === 'mark'), ['mark', 'https://example.com/awmt', 'a web of trails']);
  assert.match(fs.readFileSync(path.join(root, 'assets', 'daily', '11-17-2026.md'), 'utf8'), /\n\n## 18:42 UTC\nSaved @\[As We May Think\]\(lib:[0-9a-f-]{36}\)\nread this\n> a web of trails\n$/);
  await assert.rejects(() => capture.savePage({ front: describeFront({ app: 'Terminal' }) }), /no page or PDF in front/);
  // (2026-12-11) a web page saved with ⌘S is handed to Curius too, under its library name
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(toCurius, [['https://example.com/awmt', 'As We May Think']]);

  // ⌘S on a pdf: the highlights already made on it come with it, added to its ink once however often it is saved.
  const PDF = '7c9e6679-7425-40de-944b-e07fc1f90ae7', pdfFile = path.join(root, 'paper.pdf');
  fs.writeFileSync(pdfFile, '%PDF-1.4 not really');
  await ctx.libraryDb.insert({ id: PDF, name: 'A paper', type: 'pdf', path: pdfFile });
  const pdfCapture = createCapture({
    context: async () => ctx, projects, library: { readAnnotations: async (_ctx, id) => ink.get(id) || null, writeAnnotations: async (_ctx, id, value) => { ink.set(id, JSON.parse(JSON.stringify(value))); } },
    search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text, revision: 1, changed: true }; },
    addLink: async () => ({ row: await ctx.libraryDb.get(PDF), existed: true }),
    importHighlights: async ({ bytes }) => { imported.push(bytes.length); return { marks: { 3: [{ id: 'scholar-7', rects: [], text: 'a' }, { id: 'pdf-3-ab', rects: [], text: 'b' }], 4: [] } }; },
    savedPage: (url, title) => { toCurius.push([url, title]); },
    now: () => at,
  });
  ink.set(PDF, { 3: [{ id: 'mine', rects: [] }, { id: 'scholar-7', rects: [], text: 'a' }], web: [] });
  const pdfFront = describeFront({ app: 'Preview', title: 'paper.pdf', document: `file://${pdfFile}` });
  const savedPdf = await pdfCapture.savePage({ front: pdfFront });
  assert.deepEqual([savedPdf.noun, savedPdf.marks, imported.at(-1)], ['PDF', 1, 19], 'one of the two was there already');
  assert.deepEqual([ink.get(PDF)[3].map((mark) => mark.id), ink.get(PDF).web, ink.get(PDF)[4]], [['mine', 'scholar-7', 'pdf-3-ab'], [], undefined]);
  assert.equal((await pdfCapture.savePage({ front: pdfFront })).marks, 0, 'saved again, nothing is added twice');
  const webPdf = describeFront({ app: 'Google Chrome', title: 'paper.pdf', url: 'https://example.com/paper.pdf' });
  assert.equal(webPdf.noun, 'PDF');
  await pdfCapture.savePage({ front: webPdf });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(toCurius.length, 1, 'a pdf is not a website, from the web or not: not handed to Curius');

  // A question is written into today's note under a title line, with what was in front, and Chat answers it there with
  // no window: asked of no project (the whole library is Chat's to read, bart/context.cjs), on Sonnet high whatever was
  // picked last, the answer put under the question and the conversation named. Nothing is brought forward.
  const seen = [];
  const started = await capture.ask({ text: '/ask What is a trail?', front: page, onProgress: (progress) => seen.push(progress) });
  assert.deepEqual([started.askId, started.name, typeof started.noteId], ['capture-mark-1', '11-17-2026', 'string']);
  const done = await started.done;
  assert.deepEqual(done, { body: ['A trail is a path.'], foot: 'Chat · Sonnet · high · 3 s', names: {}, failed: false, stopped: false });
  assert.deepEqual(seen, [{ step: 1, of: 3, name: 'Sonnet', effort: 'high' }, { lines: ['A trail is'] }]);
  assert.deepEqual([asks[0].pid, asks[0].workspaceId, asks[0].ref.kind, asks[0].text, asks[0].agent, asks[0].fixedStart, asks[0].turns, asks[0].found], [null, null, 'note', 'What is a trail?', 'bart', true, [], []], 'no project, though the window last showed one');
  assert.match(asks[0].note, /## 18:42 UTC\nFrom \[As We May Think\]\(https:\/\/example\.com\/awmt\)\n> a web of trails\nbart# \[chat 2026-11-17T18:42:00\.000Z\] What is a trail\?\n@chat What is a trail\?\n$/, 'Chat reads the question where it was asked, with what was in front');
  const after = fs.readFileSync(path.join(root, 'assets', 'daily', '11-17-2026.md'), 'utf8');
  assert.match(after, /\nbart#\+ \[chat 2026-11-17T18:42:00\.000Z\] Named: What is a trail\?\n@chat What is a trail\?\nbart> A trail is a path\.\nbart>\nbart> \*Chat · Sonnet · high · 3 s\*\n$/);
  assert.equal(revealed.length, 0, 'a question asked from the bar opens nothing');
  assert.equal(capture.stopAsk('capture-mark-1'), true);
  // A run that fails still answers, as one asked in a document does.
  chatFails = true;
  const failed = await (await capture.ask({ text: 'And a memex?' })).done;
  assert.deepEqual([failed.failed, failed.body], [true, ['**No answer.** Claude Code is signed out']]);
  assert.match(fs.readFileSync(path.join(root, 'assets', 'daily', '11-17-2026.md'), 'utf8'), /\n@chat And a memex\?\nbart> \*\*No answer\.\*\* Claude Code is signed out\n$/);

  // A question with a picture the bar held (2026-11-23): the picture is kept, and is in the question's own line, in the
  // note and as Chat is asked it; sent, it is the path of its file (bart/ask.cjs withImagePaths), with no project.
  chatFails = false;
  nextId = PIC; // an image's row is held by a uuid
  const pictured = await (await capture.ask({ text: 'What does this show?', pictures: [{ name: 'Screenshot of [paper].pdf', mime: 'image/png', bytes: Buffer.from('89504e470d0a1a0a', 'hex') }] })).done;
  assert.equal(pictured.failed, false);
  assert.equal(asks.at(-1).text, `What does this show? ![Screenshot of paper.pdf](img:${PIC})`);
  assert.match(asks.at(-1).note, /\nbart# \[chat [^\]]+\] What does this show\?\n@chat What does this show\? !\[Screenshot of paper\.pdf\]\(img:0b6f6a52-7c1e-4f0a-9d5e-2f4d3c1b7a90\)\n$/);
  const kept1 = path.join(root, 'assets', 'images', `${PIC}.png`);
  assert.equal(fs.existsSync(kept1), true);
  const { imagePaths, projectSource } = require('../src/main/context/expand-mentions.cjs');
  assert.equal(imagePaths(asks.at(-1).text, projectSource(ctx, null, await ctx.libraryDb.list())), `What does this show? ![Screenshot of paper.pdf](${kept1})`);

  // An agent named (2026-11-24): asked as a document's line asks it, in the project the window last showed and the first
  // project in it (they work in one), on a document's own levels, its flags left on the line; written in today's note.
  nextId = 'mark-2';
  const searched = await capture.ask({ text: '/ask @discover tutors that fade --deep', front: page });
  assert.deepEqual([searched.askId, searched.agent, searched.projectId, searched.workspaceId, searched.ref.kind], ['capture-mark-2', 'discover', made.id, workspace.id, 'note']);
  await searched.done;
  const discover = asks.at(-1);
  assert.deepEqual([discover.pid, discover.workspaceId, discover.agent, discover.text, discover.fixedStart, discover.found, discover.ref.kind], [made.id, workspace.id, 'discover', 'tutors that fade --deep', undefined, undefined, 'note']);
  assert.match(discover.note, /\nbart# \[discover [^\]]+\] Tutors that fade\n@discover tutors that fade --deep\n$/, 'the title has no flag, the line keeps it');
  // Chat with a level picked: the flags go to it as typed; the library is searched for the words alone.
  await (await capture.ask({ text: '@chat What is a memex? --opus --max' })).done;
  assert.deepEqual([asks.at(-1).pid, asks.at(-1).agent, asks.at(-1).text, asks.at(-1).fixedStart], [null, 'bart', 'What is a memex? --opus --max', true]);
  await assert.rejects(() => capture.ask({ text: '@create' }), /nothing to make/);

  // The picker's tree: top-level projects and what is in each.
  const tree = await capture.tree();
  assert.deepEqual(tree.map((node) => [node.name, node.workspaceId, node.children.map((kid) => [kid.name, kid.workspaceId === workspace.id])]), [['Memex', null, [['Trails', true]]]]);
});

test('a question from the bar is asked of no project: the whole library, every project\'s, and the note it was written in', async () => {
  const { buildContext, buildLibraryContext, HERE } = require('../src/main/bart/context.cjs');
  const { checkCitations } = require('../src/main/bart/cite.cjs');
  const { createFakeBart } = require('../src/main/bart/ask.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-library-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const code = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-code-'));
  const memex = await projects.createProject(ctx, { name: 'Memex', directory: code });
  const trails = await projects.createWorkspace(ctx, memex.id, { name: 'Trails' });
  const tutors = await projects.createProject(ctx, { name: 'Tutors' });
  await projects.writeDoc(ctx, memex.id, { kind: 'workspace', workspaceId: trails.id }, 'A trail is a named path through what was read.\n');
  const inMemex = await projects.createNote(ctx, memex.id, { name: 'Trail notes', text: 'trails join items' });
  const inTutors = await projects.createNote(ctx, tutors.id, { name: 'Hints', text: 'hints come late' });
  await ctx.libraryDb.insert({ id: '5f0c8a1d-3c1d-4c56-9a51-0b0f6f0e2e3f', name: 'A picture', type: 'image', path: path.join(root, 'p.png') });
  const today = (await daily.ensureDaily(ctx, new Date('2026-11-21T10:00:00Z'))).row, ref = { kind: 'note', id: today.id };
  await projects.writeDoc(ctx, null, ref, '## 09:00 UTC\nAn earlier thought\n\n## 10:00 UTC\nFrom [A page](https://example.com/a)\n> what was selected\nbart# [chat 2026-11-21T10:00:00.000Z] What is this\n@chat what is this?\n');

  const context = await buildContext(ctx, null, { ref, workspaceId: null, askId: 'capture-1', agent: 'bart', question: 'what is this?', first: [inTutors.id] });
  assert.equal(context.project, null);
  const head = context.head.split('\n');
  assert.deepEqual(head.slice(0, 2), ['<engelbart>', 'project: none']);
  const file = path.join(root, 'assets', 'context', 'library.json');
  assert.ok(head[2].startsWith(`library: the person's whole library, all 3 items of every project, is the file ${file}. None of it is listed here: query it.`), head[2]);
  assert.match(head[2], /search that file with Grep .+ Grep over .+ Never cite the file itself\./);
  assert.deepEqual(head.slice(3, 5).sort(), [`project "Memex": ${projects.findProject(ctx, memex.id).dir}`, `project "Tutors": ${projects.findProject(ctx, tutors.id).dir}`]);
  assert.match(context.head, /\nasked from: the quick capture bar, outside any project\. The question is written in the note "11-21-2026"/);
  assert.doesNotMatch(context.head, /code directory|this workspace's document/, 'no project\'s code and no project\'s document');
  assert.equal(context.documents, `<note name="11-21-2026">\n## 09:00 UTC\nAn earlier thought\n\n## 10:00 UTC\nFrom [A page](https://example.com/a)\n> what was selected\n@chat what is this?\n${HERE}\n</note>\n\n<stage>none</stage>`, 'the note alone, the question\'s place marked under what was in front');
  // None of the list is sent, however short: all of it is the file Chat is told to query, one field to a line.
  assert.equal(context.contextJson, '');
  const written = fs.readFileSync(file, 'utf8'), listed = JSON.parse(written);
  assert.deepEqual(listed.map((entry) => [entry.name, entry.projects, entry.mentioned]), [['Hints', ['Tutors'], false], ['11-21-2026', [], true], ['Trail notes', ['Memex'], false]], 'every project\'s items and the note of none, what the question\'s words were found in first, no picture');
  assert.deepEqual(context.entries, listed);
  assert.equal(listed.find((entry) => entry.name === 'Trail notes').path, (await ctx.libraryDb.get(inMemex.id)).path, 'by its absolute path');
  assert.deepEqual(written.split('\n').slice(0, 6), ['[', '{', ' "name": "Hints",', ' "type": "md",', ' "tags": ["note"],', ' "projects": ["Tutors"],'], 'a match comes with its item\'s other lines');
  assert.deepEqual(context.dirs, [ctx.dataRoot], 'the library, and no project\'s code directory');
  assert.deepEqual([context.library.items, context.library.file], [3, file]);

  // The file cannot be written: the list is sent instead.
  const blocked = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-blocked-'));
  fs.writeFileSync(path.join(blocked, 'assets'), 'in the way');
  const sent = await buildLibraryContext({ ...ctx, dataRoot: blocked }, { ref, question: 'what is this?', found: [inTutors.id] });
  assert.deepEqual([sent.library.file, JSON.parse(sent.contextJson.replace(/^<context_json>\n|\n<\/context_json>$/g, '')).length], ['', 3]);
  assert.match(sent.head, /\nlibrary: <context_json> lists the person's whole library, all 3 items of every project\./);

  // Any project's document is cited, none being this question's own.
  const doc = path.join(projects.findWorkspace(ctx, memex.id, trails.id).workspace.dir, 'workspace.md');
  const body = `A trail is a path [You](${doc.split('/').map(encodeURIComponent).join('/')}#find=${encodeURIComponent('a named path through what was read')}&cite=you).`;
  const checked = await checkCitations(body, { library: await ctx.libraryDb.list(), dataRoot: ctx.dataRoot, projectId: null, workspaceId: null, workspaces: context.spaces });
  assert.deepEqual([checked.kept.map((kept) => kept.source), checked.dropped], [['Trails'], []]);
  assert.deepEqual((await checkCitations(body, { library: await ctx.libraryDb.list(), dataRoot: ctx.dataRoot, projectId: tutors.id, workspaceId: null })).dropped.map((d) => d.reason), ['other-project'], 'asked in a project, another\'s is still not');

  // The run itself takes no project (the scripted Chat, as the real one reads its context); only Chat does.
  const bart = createFakeBart({ readModels: () => models.loadModels(root), delayMs: 0 });
  const out = await bart.ask(ctx, null, { askId: 'capture-2', ref, workspaceId: null, text: 'what is this?', turns: [], choice: null, agent: 'bart', fixedStart: true, found: [] });
  assert.match(out.lines.join('\n'), /FAKE ANSWER to "what is this\?"/);
  assert.deepEqual([out.meta.level.name, out.meta.level.effort], ['Sonnet', 'high']);
  await assert.rejects(() => bart.ask(ctx, null, { askId: 'capture-3', ref, workspaceId: null, text: 'x', turns: [], choice: null, agent: 'discover' }), /Only Chat answers a question asked outside a project/);
});

test('asked or written inside Engelbart: the document in front, what the Stage shows and where the text was selected', () => {
  const at = new Date('2026-11-22T10:00:00Z');
  const own = describeFront({ app: 'Engelbart', window: 7 }, { title: 'Trails', where: 'Engelbart › Memex', workspaceId: 'w1', projectId: 'p1', stage: { kind: 'pdf', title: 'As We May Think', input: '/x/awmt.pdf', rowId: 'r1' }, selection: ' a web of trails ', selectionIn: 'stage' });
  assert.deepEqual([own.kind, own.noun, own.file, own.url, own.stage, own.selection, own.selectionIn, own.window], ['engelbart', 'PDF', '/x/awmt.pdf', '', { title: 'As We May Think', rowId: 'r1' }, 'a web of trails', 'stage', 7], 'the Stage\'s item is what ⌘S saves');
  assert.deepEqual(entryLines({ at, text: 'a thought', front: own }), ['## 10:00 UTC', 'a thought', 'From @[Trails](ws:w1)', 'On the Stage: @[As We May Think](lib:r1)', '> a web of trails'], 'selected on the Stage: quoted under it');
  assert.deepEqual(entryLines({ at, front: own, saved: { id: 'r1', name: 'As We May Think' } }), ['## 10:00 UTC', 'Saved @[As We May Think](lib:r1)', '> a web of trails', 'From @[Trails](ws:w1)'], 'saved from the Stage: the item once, its selection under it, then the document');
  const note = describeFront({ app: 'Engelbart' }, { title: 'Reading notes', noteId: 'n1', projectId: 'p1', stage: { kind: 'web', title: 'A page', input: 'https://example.com/a' }, selection: 'in the note', selectionIn: 'doc' });
  assert.deepEqual([note.noun, note.url], ['page', 'https://example.com/a']);
  assert.deepEqual(entryLines({ at, text: 't', front: note }), ['## 10:00 UTC', 't', 'From @[Reading notes](lib:n1)', '> in the note', 'On the Stage: [A page](https://example.com/a)'], 'selected in the note: quoted under the note');
  const bare = describeFront({ app: 'Engelbart' }, { title: 'Trails', workspaceId: 'w1', projectId: 'p1', selection: 'x', selectionIn: 'stage' });
  assert.deepEqual([bare.noun, bare.stage, bare.selectionIn, 'window' in bare], ['', undefined, 'doc', false], 'no Stage: nothing to save, and a selection is the document\'s');
  assert.deepEqual(entryLines({ at, text: 'see', front: { kind: 'app', app: 'Preview', title: 'x' }, pictures: [{ id: 'i1', name: 'Screenshot of [x]' }, { id: 'i2', name: 'Pasted image' }] }), ['## 10:00 UTC', 'see', '![Screenshot of x](img:i1)', '![Pasted image](img:i2)', 'From Preview: x'], 'pictures under what was typed');
});

test('⌘K\'s picture and pasted ones go with what is typed; a citation or link of an answer opens in Engelbart; ⌘S\'s row is what Open in Engelbart shows', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-shot-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const memex = await projects.createProject(ctx, { name: 'Memex' });
  const tutors = await projects.createProject(ctx, { name: 'Tutors' });
  const note = await projects.createNote(ctx, memex.id, { name: 'Trail notes', text: 'trails join items' });
  const PAGE = '5f0c8a1d-3c1d-4c56-9a51-0b0f6f0e2e3f';
  await ctx.libraryDb.insert({ id: PAGE, name: 'As We May Think', type: 'website', url: 'https://www.example.com/awmt/' });
  const revealed = [], shots = [], told = [];
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const capture = createCapture({
    context: async () => ctx, projects, library: {}, search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text, changed: true }; },
    addLink: async () => { throw new Error('not asked for'); },
    reveal: (target) => { revealed.push(target); return true; },
    placeNow: () => ({ projectId: tutors.id }),
    announce: (channel) => told.push(channel),
    shoot: async (number) => { shots.push(number); return number === 9 ? null : png; },
    now: () => new Date('2026-11-22T10:00:00Z'),
  });

  // ⌘K: a picture of the window in front, handed to the bar; nothing is kept or written until the bar sends.
  const front = describeFront({ app: 'Preview', title: 'paper.pdf', window: 41 });
  const taken = await capture.shot({ front });
  assert.deepEqual([shots, taken.name, taken.mime, taken.bytes.equals(png)], [[41], 'Screenshot of paper.pdf', 'image/png', true]);
  assert.equal((await ctx.libraryDb.list()).filter((row) => row.type === 'image').length, 0, 'nothing kept yet');
  assert.equal(fs.existsSync(path.join(root, 'assets', 'daily', '11-22-2026.md')), false, 'nothing written yet');
  // Sent with what was typed, into today's note: images of the library, shown in the entry under the words.
  const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');
  const kept = await capture.remember({ text: 'the figure', front, pictures: [taken, { name: 'Pasted image', mime: 'image/jpeg', bytes: new Uint8Array(jpeg) }] });
  assert.deepEqual([kept.name, kept.daily, kept.projectId], ['11-22-2026', true, null]);
  const images = (await ctx.libraryDb.list()).filter((row) => row.type === 'image').sort((x, y) => (x.name < y.name ? 1 : -1));
  assert.deepEqual(images.map((row) => [row.name, row.project_id, path.dirname(row.path), path.extname(row.path)]), [['Screenshot of paper.pdf', null, path.join(root, 'assets', 'images'), '.png'], ['Pasted image', null, path.join(root, 'assets', 'images'), '.jpg']]);
  assert.equal(fs.readFileSync(images[0].path).equals(png) && fs.readFileSync(images[1].path).equals(jpeg), true);
  assert.equal(fs.readFileSync(path.join(root, 'assets', 'daily', '11-22-2026.md'), 'utf8'), `## 10:00 UTC\nthe figure\n![Screenshot of paper.pdf](img:${images[0].id})\n![Pasted image](img:${images[1].id})\nFrom Preview: paper.pdf\n`);
  assert.equal((await projects.readImage(ctx, images[1].id)).mime, 'image/jpeg', 'read back as a pasted image is');
  // A picture alone, into a project picked: the project's own image, as a pasted one is.
  const filed = await capture.remember({ text: '', dest: { projectId: memex.id }, front, pictures: [taken] });
  assert.deepEqual([filed.name, filed.projectId], ['Memex', memex.id]);
  assert.equal((await ctx.libraryDb.list()).filter((row) => row.type === 'image' && row.project_id === memex.id).length, 1);
  assert.match(await projects.readDoc(ctx, memex.id, { kind: 'project' }), /## 2026-11-22 10:00 UTC\n!\[Screenshot of paper\.pdf\]\(img:[\w-]+\)\nFrom Preview: paper\.pdf\n$/);
  // Nothing typed and no picture, a kind that is not a picture, nothing in front, no picture back (the screen may not be recorded yet).
  await assert.rejects(() => capture.remember({ text: '  ', front }), /nothing to remember/);
  await assert.rejects(() => capture.remember({ text: 'x', front, pictures: [{ name: 'a', mime: 'image/tiff', bytes: png }] }), /Only png, jpeg, gif and webp/);
  await assert.rejects(() => capture.shot({ front: describeFront({ app: 'Preview' }) }), /no window in front/);
  await assert.rejects(() => capture.shot({ front: describeFront({ app: 'Preview', window: 9 }) }), /Screen & System Audio Recording/);

  // A citation of a project's note: the window on its project is told the link as it was written.
  const cited = `${(await ctx.libraryDb.get(note.id)).path.split('/').map(encodeURIComponent).join('/')}#find=trails%20join&cite=you`;
  assert.deepEqual(await capture.openLink(cited), { name: 'Trail notes' });
  assert.deepEqual(revealed.pop(), { place: { projectId: memex.id, ref: { kind: 'link', href: cited } }, flash: false });
  // A page of no project: the window used last. Found by its address however it is spelled.
  assert.deepEqual(await capture.openLink('https://example.com/awmt#cite=source'), { name: 'As We May Think' });
  assert.equal(revealed.pop().place.projectId, tutors.id);
  // A file inside a project's folder that the library does not hold: that project's window.
  await capture.openLink(`${projects.findProject(ctx, memex.id).dir}/workspace.md#find=x&cite=you`);
  assert.equal(revealed.pop().place.projectId, memex.id);
  await assert.rejects(() => capture.openLink('javascript:alert(1)'), /cannot be opened/);

  // What ⌘S saved is shown itself, on the Stage: not the note that links it.
  await capture.openPlace({ rowId: PAGE, noteId: note.id });
  assert.deepEqual(revealed.pop().place.ref, { kind: 'mark', rowId: PAGE, id: PAGE });
});

test('the bar draws an answer\'s links through the hook it is given, and as their words without one', () => {
  const link = (label, href) => (href.startsWith('/') ? `<a href="${href}">${label}</a>` : null);
  assert.equal(words.answerHtml('It is **so** [A b](/x/y.pdf#cite=source), per [them](mailto:x).\n- one [c](/z#find=q&cite=you)', { link }),
    '<p>It is <b>so</b> <a href="/x/y.pdf#cite=source">A b</a>, per them.</p><ul><li>one <a href="/z#find=q&amp;cite=you">c</a></li></ul>'.replace('&amp;', '&'));
  assert.equal(words.answerHtml('See [A b](/x/y.pdf#cite=source).'), '<p>See A b.</p>');
});

test('an answer in the bar cites as Chat\'s does in a document: numbered circles, its sources by the library\'s names, none while it is still coming', async () => {
  const { answerBody } = await import(require('node:url').pathToFileURL(path.join(__dirname, '../src/renderer/capture/answer.js')).href);
  const paper = '/Users/me/Papers/kay%201977.pdf', text = `It is a metamedium [Kay p. 3](${paper}#find=a%20metamedium%20whose%20content&cite=source). Kay says so twice [Kay p. 9](${paper}#find=can%20be%20all%20other%20media&cite=source).\n\nYou noted it [You · Nov 2](/Users/me/n.md#find=dynabook%20first&cite=you), and [their site](https://example.com/kay) has more.`;
  const html = answerBody(text, true, { '/Users/me/Papers/kay 1977.pdf': 'Personal Dynamic Media' });
  const circles = [...html.matchAll(/<a href="([^"]+)" data-link="1" data-cite="(\w+)" data-n="(\d)"/g)].map((m) => [m[2], m[3]]);
  assert.deepEqual(circles, [['source', '1'], ['source', '2'], ['you', '3']], 'a number a passage, in the order cited');
  assert.match(html, /<a class="alink" href="https:\/\/example\.com\/kay">their site<\/a>/, 'any other link is a link');
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ''), /\/Users\/me|Kay p\. 3/, 'no path and no label is shown: a circle holds no text');
  const sources = html.slice(html.indexOf('<div class="ans-src">'));
  assert.deepEqual([...sources.matchAll(/data-cite-name="1"[^>]*>([^<]+)</g)].map((m) => m[1]), ['Personal Dynamic Media', 'n.md'], 'each source once, by the library\'s name');
  assert.equal((sources.match(/data-cite-source=/g) || []).length, 3, 'with the numbers quoting it');
  // Still arriving: no citation yet, nor the link being written at its end, and no sources.
  const coming = answerBody(`It is a metamedium [Kay p. 3](${paper}#find=a%20metamedium&cite=source). And [You · N`, false, {});
  assert.equal(coming, '<p>It is a metamedium. And</p>');
});

test('an answer goes under its question, wherever the note has got to; a question taken out is written again', () => {
  const at = new Date('2026-11-18T10:00:00Z'), title = titleLine('What is a trail', at), named = titleLine('Trails', at);
  assert.equal(title, 'bart# [chat 2026-11-18T10:00:00.000Z] What is a trail');
  const lines = ['bart> A path.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*'];
  const note = `## 10:00 UTC\n${title}\n@chat What is a trail?\n\n## 10:01 UTC\nwritten while it ran\n`;
  assert.equal(answered(note, { title, asked: '@chat What is a trail?', lines, named }), `## 10:00 UTC\n${named.replace('bart# ', 'bart#+ ')}\n@chat What is a trail?\n${lines.join('\n')}\n\n## 10:01 UTC\nwritten while it ran\n`, 'named, and folded as the editor leaves a conversation it did not ask');
  assert.equal(answered(note, { title, asked: '@chat What is a trail?', lines }).split('\n')[1], title.replace('bart# ', 'bart#+ '));
  // asked twice: the one with no answer yet takes it
  const twice = `@chat Why?\nbart> Because.\n\n@chat Why?\n`;
  assert.equal(answered(twice, { asked: '@chat Why?', lines: ['bart> Again.'] }), '@chat Why?\nbart> Because.\n\n@chat Why?\nbart> Again.\n');
  assert.equal(answered('other\n', { title, asked: '@chat Gone?', lines: ['bart> Yes.'] }), `other\n\n${title.replace('bart# ', 'bart#+ ')}\n@chat Gone?\nbart> Yes.\n`);
  assert.deepEqual(shownAnswer(['bart> ```js', 'bart> a()', 'bart> ```', 'bart>', 'bart> *Chat · Sol · high · 9 s*'], {}), { body: ['```js', 'a()', '```'], foot: 'Chat · Sol · high · 9 s' });
  assert.deepEqual(shownAnswer(['bart> **No answer.** Signed out'], null), { body: ['**No answer.** Signed out'], foot: '' });
  assert.equal(words.answerHtml('It *is* **so**.\n```\na < b\n```'), '<p>It <i>is</i> <b>so</b>.</p><pre>a &lt; b</pre>');
});

/* ------------------------------------------------------------------ the reader: a question, or a thing to keep */

test('the reader runs on Haiku or Luna at medium, the default provider\'s, and Settings changes it', () => {
  const held = models.normalizeModels({});
  assert.deepEqual(held.capture.providers, { openai: { model: 'luna', effort: 'medium' }, anthropic: { model: 'haiku', effort: 'medium' } });
  assert.deepEqual(classifyStep(held), { provider: 'anthropic', key: 'haiku', model: 'claude-haiku-5-5', name: 'Haiku', effort: 'medium' });
  assert.deepEqual(classifyStep({ ...held, provider: 'openai' }), { provider: 'openai', key: 'luna', model: 'gpt-6-luna', name: 'Luna', effort: 'medium' });
  // a step the file no longer offers gives way to the default
  assert.deepEqual(models.normalizeModels({ capture: { providers: { anthropic: { model: 'gone', effort: 'high' } } } }).capture.providers.anthropic, { model: 'haiku', effort: 'medium' });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-models-'));
  const saved = saveSettingsModels(root, { capture: { anthropic: { model: 'sonnet', effort: 'low' } } });
  assert.deepEqual(saved.models.capture.providers.anthropic, { model: 'sonnet', effort: 'low' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, models.MODELS_FILE), 'utf8')).capture.providers, { anthropic: { model: 'sonnet', effort: 'low' }, openai: { model: 'luna', effort: 'medium' } });
  assert.throws(() => saveSettingsModels(root, { capture: { anthropic: { model: 'nope', effort: 'low' } } }), /Quick capture on anthropic/);
  // a file written before it gains the step, the rest left as it was
  const before = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-models-'));
  fs.writeFileSync(path.join(before, models.MODELS_FILE), JSON.stringify(models.PAST_DEFAULT_MODELS.at(-1)));
  assert.equal(models.PAST_DEFAULT_MODELS.at(-1).capture, undefined);
  models.loadModels(before);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(before, models.MODELS_FILE), 'utf8')), models.DEFAULT_MODELS);
});

test('the reader: what the model said is read, and anything else keeps what was typed', async () => {
  assert.equal(parseKind('{"kind":"question"}'), 'question');
  assert.equal(parseKind('Sure:\n```json\n{ "kind": "Remember" }\n```'), 'remember');
  assert.equal(parseKind('question.'), 'question');
  assert.equal(parseKind('{"kind":"other"}'), '');
  assert.equal(parseKind('The capital of France is Paris.'), '');
  assert.match(CLASSIFY_PROMPT, /When unsure, "remember"/);
  const ran = [];
  // `run` stands in for the CLI: it is given the shell's command and answers what Claude Code prints.
  const runWith = (reply) => (_shell, _args, options, done) => { ran.push(options.env.ENGELBART_NAME_MODEL); done(reply instanceof Error ? reply : null, reply instanceof Error ? '' : `${JSON.stringify({ type: 'result', is_error: false, result: reply })}\n`); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-runs-'));
  const reader = (reply) => createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run: runWith(reply) });
  assert.deepEqual(await reader('{"kind":"question"}')('difference between BKT and KCM').then(({ kind, by, model }) => [kind, by, model]), ['question', 'model', { name: 'Haiku', effort: 'medium' }]);
  assert.deepEqual(ran, ['claude-haiku-5-5']);
  assert.deepEqual(await reader('{"kind":"remember"}')('margin notes as retrieval cues').then(({ kind, by }) => [kind, by]), ['remember', 'model']);
  assert.deepEqual(await reader('BKT is a hidden Markov model.')('difference between BKT and KCM').then(({ kind, by }) => [kind, by]), ['remember', 'fallback'], 'an answer is not a reading');
  assert.deepEqual(await reader(new Error('spawn claude ENOENT'))('difference between BKT and KCM').then(({ kind, by }) => [kind, by]), ['remember', 'fallback'], 'no CLI keeps it');
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing typed is left on disk');
  // A run held ready (started when the bar opens): what is typed goes down its pipe, never to disk, and its result is
  // read; one that says nothing gives way to a run from cold; a bar closed with nothing sent drops it.
  const children = [];
  const spawn = (reply) => (_shell, _args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.killed = false; child.sent = []; child.env = options.env;
    child.stdin = Object.assign(new EventEmitter(), { write: (line) => { child.sent.push(JSON.parse(line)); if (reply != null) setImmediate(() => child.stdout.emit('data', `{"type":"system"}\n${JSON.stringify({ type: 'result', is_error: false, result: reply })}\n`)); } });
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close')); };
    children.push(child);
    return child;
  };
  const held = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run: runWith(new Error('cold must not run')), spawn: spawn('{"kind":"question"}') });
  held.warm(); held.warm();
  assert.equal(children.length, 1, 'one run per opening');
  assert.deepEqual([children[0].env.ENGELBART_CAPTURE_MODEL, fs.readdirSync(dir).length], ['claude-haiku-5-5', 1], 'its instructions are its only file');
  assert.deepEqual(await held('what year was the mother of all demos').then(({ kind, by, warm }) => [kind, by, warm]), ['question', 'model', true]);
  assert.match(children[0].sent[0].message.content, /<typed>\nwhat year was the mother of all demos\n<\/typed>/);
  assert.deepEqual([children[0].killed, fs.readdirSync(dir)], [true, []]);
  const silent = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run: runWith('{"kind":"remember"}'), spawn: spawn(null), warmTimeoutMs: 20 });
  silent.warm();
  assert.deepEqual(await silent('margin notes as retrieval cues').then(({ kind, by, warm }) => [kind, by, warm]), ['remember', 'model', false], 'a held run that says nothing gives way to one from cold');
  const closed = createClassifier({ readModels: () => models.normalizeModels({}), runDirectory: dir, run: runWith('{"kind":"remember"}'), spawn: spawn('{"kind":"question"}') });
  closed.warm(); closed.cool();
  assert.deepEqual([children.at(-1).killed, children.at(-1).sent, fs.readdirSync(dir)], [true, [], []], 'closed with nothing sent: the run asked nothing');
  // Codex has no such run: asked from cold
  const codex = createClassifier({ readModels: () => ({ ...models.normalizeModels({}), provider: 'openai' }), runDirectory: dir, spawn: spawn('{"kind":"question"}') });
  const before = children.length; codex.warm();
  assert.equal(children.length, before);
  const fake = createFakeClassifier({ readModels: () => models.normalizeModels({}), delayMs: 0 });
  assert.deepEqual([(await fake('explain transfer-appropriate processing')).kind, (await fake('margin notes as retrieval cues')).kind, (await fake('is transfer the right lens, revisit')).kind], ['question', 'remember', 'remember']);
});

/* ------------------------------------------------------------------ the shortcut, kept and registered */

test('quick capture\'s shortcut: a double tap is the helper\'s to watch, a chord is macOS\'s, and one that is taken says so', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-shortcuts-')), file = path.join(dir, 'shortcuts.json');
  const held = new Map(), watched = [], opened = [], states = [];
  let refuse = '';
  const globalShortcut = { register: (accel, fn) => { if (accel === refuse) return false; held.set(accel, fn); return true; }, unregister: (accel) => held.delete(accel) };
  const helper = { available: true, trusted: false, watch: (mod) => { watched.push(mod); return true; } };
  const shortcuts = createShortcuts({ file, globalShortcut, keys: helper, onCapture: () => opened.push(1), changed: (state) => states.push(state) });
  assert.deepEqual(shortcuts.apply(), { ok: true, why: '' });
  assert.deepEqual([watched, held.size], [['cmd'], 0], 'the default, ⌘ twice, is watched for by the helper');

  const chord = shortcuts.save('capture', { mods: ['ctrl', 'opt'], key: 'Space' });
  assert.deepEqual([chord.ok, chord.capture.ok, chord.capture.label], [true, true, '⌃⌥Space']);
  assert.deepEqual([...held.keys()], ['Control+Alt+Space']);
  assert.equal(watched[watched.length - 1], '', 'and the double tap no longer is');
  held.get('Control+Alt+Space')();
  assert.equal(opened.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).capture, { mods: ['ctrl', 'opt'], key: 'Space' });
  assert.equal(states.length, 1, 'every window is told');

  refuse = 'Command+Shift+Space';
  const taken = shortcuts.save('capture', { mods: ['cmd', 'shift'], key: 'Space' });
  assert.deepEqual([taken.ok, taken.capture.ok, taken.capture.why], [true, false, 'taken'], 'kept, with the banner\'s reason');
  assert.equal(held.size, 0, 'the one before is let go');

  const clash = shortcuts.save('next', { mods: ['cmd', 'shift'], key: 'Space' });
  assert.deepEqual([clash.ok, clash.error], [false, '⌘⇧Space is already “Quick capture”. Choose another.']);
  assert.equal(shortcuts.save('projects', { mods: ['opt'], key: 'P' }).ok, false, 'Go to a project takes a modifier with a number');
  assert.equal(shortcuts.save('projects', { mods: ['opt'], digits: true }).ok, true);

  const back = shortcuts.reset('capture');
  assert.deepEqual([back.binds.capture, back.capture.ok, watched[watched.length - 1]], [{ double: 'cmd' }, true, 'cmd']);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), ['about', 'projects'], 'only what differs from the defaults is kept');
  // read again from the file
  assert.deepEqual(createShortcuts({ file, globalShortcut, keys: helper, onCapture: () => {} }).read().projects, { mods: ['opt'], digits: true });

  // with no helper a double tap cannot be watched
  const none = createShortcuts({ file: path.join(dir, 'other.json'), globalShortcut, keys: null, onCapture: () => {} });
  assert.deepEqual(none.apply(), { ok: false, why: 'helper' });
  // a hidden run registers nothing
  const off = createShortcuts({ file: path.join(dir, 'off.json'), globalShortcut, keys: helper, onCapture: () => {}, enabled: false });
  assert.deepEqual(off.apply(), { ok: false, why: 'off' });
});

test('the helper: started when first needed, told what to watch, its tap and its answers taken from its lines', async () => {
  const children = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.sent = [];
    child.stdin = Object.assign(new EventEmitter(), { writable: true, write: (line) => { child.sent.push(JSON.parse(line)); return true; }, end: () => {} });
    child.kill = () => {};
    children.push(child);
    return child;
  };
  const taps = [];
  const helper = createKeys({ file: '/somewhere/engelbart-keys', onTap: (front) => taps.push(front), spawn });
  assert.equal(helper.available, true);
  assert.equal(helper.watch('cmd'), true);
  const child = children[0];
  assert.deepEqual(child.sent, [], 'not told before it says it is ready');
  child.stdout.emit('data', '{"ready":true,"ax":false}\n');
  assert.deepEqual(child.sent, [{ watch: 'cmd' }]);
  child.stdout.emit('data', '{"tap":"cmd","front":{"app":"Google Chrome","ax":true,"url":"https://exa');
  child.stdout.emit('data', 'mple.com"}}\n');
  assert.deepEqual(taps, [{ app: 'Google Chrome', ax: true, url: 'https://example.com' }], 'a line that came in two pieces');
  assert.equal(helper.trusted, true);
  const asked = helper.front();
  const id = child.sent[child.sent.length - 1].front;
  child.stdout.emit('data', `${JSON.stringify({ front: { app: 'Preview', ax: true }, id })}\n`);
  assert.deepEqual(await asked, { app: 'Preview', ax: true });
  // a helper that died answers nothing, and is not waited on
  const pending = helper.front();
  child.emit('exit');
  assert.deepEqual(await pending, {});
  helper.stop();

  assert.equal(createKeys({ file: null }).available, false);
  assert.deepEqual(await createKeys({ file: null }).front(), {});
  assert.equal(helperPath({ platform: 'linux' }), null);
  assert.equal(helperPath({ platform: 'darwin', packaged: true, resourcesPath: '/App/Resources', exists: () => true }), '/App/Resources/keys/engelbart-keys');
  assert.equal(helperPath({ platform: 'darwin', packaged: false, root: '/repo', arch: 'arm64', exists: () => true }), '/repo/vendor/keys/darwin-arm64/engelbart-keys');
  assert.equal(helperPath({ platform: 'darwin', packaged: false, root: '/repo', arch: 'arm64', exists: () => false }), null);
});

test('the bar\'s window: centred in the upper part of the screen, with room for a preview beside it where the screen has it', () => {
  const wide = placeOverlay({ x: 0, y: 25, width: 1728, height: 1000 });
  assert.equal(wide.x + PAD.left, Math.round((1728 - BAR_WIDTH) / 2), 'the bar is centred');
  assert.equal(wide.y + PAD.top, 25 + 220);
  assert.deepEqual([wide.side, wide.width], [SIDE, PAD.left + BAR_WIDTH + SIDE + PAD.right]);
  const narrow = placeOverlay({ x: 0, y: 25, width: 1100, height: 700 });
  assert.equal(narrow.side, 0, 'a narrow screen shows the preview under the bar');
  assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 1100);
});

test('⌘S with text selected in the note in front highlights it there, through the window; Enter and a Stage selection do not', async () => {
  // 2026-12-11; Hudson, 2026-11-28: "Highlights on the middle canvas aren't saved. Fix." The note is changed by the window
  // that holds it (markOwn: its editor's ⌘⇧H, Workspace.jsx), never written from here.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-mark-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const memex = await projects.createProject(ctx, { name: 'Memex' });
  const PAGE = '6f0c8a1d-3c1d-4c56-9a51-0b0f6f0e2e3f';
  await ctx.libraryDb.insert({ id: PAGE, name: 'You and Your Research', type: 'website', url: 'https://example.com/hamming' });
  const marked = [], webMarks = [];
  let markWorks = true;
  const capture = createCapture({
    context: async () => ctx, projects, library: { addWebMark: async (_ctx, url, mark) => { webMarks.push(mark.quote.exact); return true; } },
    search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text, changed: true }; },
    addLink: async () => { throw new Error('not asked for'); },
    reveal: () => true, placeNow: () => ({ projectId: memex.id }), announce: () => {},
    markOwn: async () => { marked.push('note'); return markWorks; },
    now: () => new Date('2026-11-28T18:40:00Z'),
  });
  const stage = { kind: 'web', title: 'You and Your Research', input: 'https://example.com/hamming', rowId: PAGE };
  const inNote = describeFront({ app: 'Engelbart' }, { title: 'Cosmos essay', noteId: 'n1', projectId: memex.id, stage, selection: 'synonym to quite a lot', selectionIn: 'doc' });
  const saved = await capture.savePage({ front: inNote });
  assert.deepEqual([marked, saved.marks, webMarks], [['note'], 1, []], 'the note\'s selection highlighted by its window; the page gets no mark of it');
  markWorks = false; // nothing the window could highlight (the selection gone, the note read-only): saved all the same
  assert.equal((await capture.savePage({ front: inNote })).marks, 0);
  marked.length = 0;
  await capture.remember({ text: 'a thought', front: inNote });
  assert.deepEqual(marked, [], 'Enter leaves the note as it is');
  const onStage = describeFront({ app: 'Engelbart' }, { title: 'Cosmos essay', noteId: 'n1', projectId: memex.id, stage, selection: 'the important problems', selectionIn: 'stage' });
  await capture.savePage({ front: onStage });
  assert.deepEqual([marked, webMarks], [[], ['the important problems']], 'a Stage selection is the page\'s highlight, as before');
});
