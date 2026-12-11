'use strict';

// Replying in the capture bar (2026-11-30, Hudson: "i should be able to respond to cmd cmd questions"): a reply typed
// under an answer is the next turn of the conversation the bar wrote into today's note. And what decides that a line is
// a question at all ("a less primitive way of questions than the literal presence of a question mark"). The bar itself is
// scripts/smoke-capture.cjs; the measurement behind the reader is prototype/PROTOTYPE.md on overnight-11-30/barreply.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const db = require('../src/main/store/db.cjs');
const projects = require('../src/main/store/projects.cjs');
const daily = require('../src/main/store/daily.cjs');
const { findThread, withFollowUp } = require('../src/main/capture/thread.cjs');
const { createCapture, describeFront } = require('../src/main/capture/actions.cjs');
const { createShortcuts } = require('../src/main/capture/shortcuts.cjs');

const loadDoc = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/doc.js')).href);

test.after(async () => { await db.closeAll(); });

const AT = '2026-11-30T03:54:10.000Z';
// The shapes a bar conversation takes in a note: as the bar writes it, answered once; with a reply the bar wrote and one
// typed in the document (`@bart`, under the answer); folded replies; a turn still being answered.
const NOTES = {
  once: ['## 03:54 UTC', 'From @[A note](lib:abc)', `bart#+ [chat ${AT}] Ways to keep a notebook`, '@chat what are other ways to keep a lab notebook?', 'bart> Activity is one axis.', 'bart>', 'bart> - **Attention.** What you read.', 'bart>', 'bart> *Chat · Sonnet · high · 13 s*', '', '## 03:55 UTC', 'a thought'],
  twice: ['## 03:54 UTC', `bart#+ [chat ${AT}] Ways`, '@chat what are other ways?', 'bart> One.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*', '@chat and on paper?', 'bart> Two.', 'bart> *Chat · Sonnet · high · 4 s*', '@bart How much would it cost?', 'bart+> Three, folded.', 'bart+>', 'bart+> *Chat · Sonnet · high · 9 s*', ''],
  open: ['## 03:54 UTC', `bart# [chat ${AT}] Ways`, '@chat what are other ways?', 'bart> One.', 'bart> *Chat · Sonnet · high · 3 s*', '@chat and then?', '', 'next'],
};

test('a bar conversation is read as the editor reads it: the same turns, the same last line', async () => {
  const doc = await loadDoc();
  for (const [name, lines] of Object.entries(NOTES)) {
    const found = findThread(lines.join('\n'), AT);
    const thread = doc.threads(lines).find((t) => t.from === found.title + 1);
    assert.ok(thread, `${name}: the editor reads a conversation there too`);
    const theirs = thread.turns.filter((turn) => turn.answered && !turn.pending).map((turn) => doc.turnText(lines, turn));
    assert.deepEqual(found.turns, theirs, `${name}: the same turns`);
    // A reply with nothing under it yet is the bar's open turn; the editor reads it as a line of its own until answered.
    assert.equal(found.end, thread.to + (found.open ? 1 : 0), `${name}: the same last line`);
  }
  assert.equal(findThread(NOTES.once.join('\n'), '2026-11-30T03:54:11.000Z'), null, 'another time is another conversation');
  assert.equal(findThread(NOTES.open.join('\n'), AT).open, true, 'a question with nothing under it is still being answered');
});

test('a reply goes right under the last answer; with its conversation gone, it starts one again with what the bar showed', async () => {
  const doc = await loadDoc();
  const text = NOTES.once.join('\n') + '\n';
  const out = withFollowUp(text, { at: AT, asked: '@chat i mean on paper', title: `bart# [chat ${AT}] Ways` });
  assert.equal(out.found, true);
  assert.deepEqual(out.turns, [{ question: 'what are other ways to keep a lab notebook?', answer: 'Activity is one axis.\n\n- **Attention.** What you read.' }]);
  const lines = out.text.split('\n');
  assert.equal(lines[9], '@chat i mean on paper');
  assert.deepEqual(lines.slice(10, 13), ['', '## 03:55 UTC', 'a thought'], 'the next entry is where it was');
  // Answered (actions.answered puts the lines under it), the editor reads one conversation of two turns.
  const answered = lines.slice(); answered.splice(10, 0, 'bart> ActivityWatch.', 'bart> *Chat · Sonnet · high · 5 s*');
  const thread = doc.threads(answered).find((t) => t.from === 3);
  assert.deepEqual(thread.turns.map((turn) => doc.turnText(answered, turn).question), ['what are other ways to keep a lab notebook?', 'i mean on paper']);

  const gone = withFollowUp('## 03:54 UTC\nsomething else\n', { at: AT, asked: '@chat and then?', title: `bart# [chat ${AT}] Ways`, remembered: [{ question: 'q', answer: 'a', extra: 1 }] });
  assert.equal(gone.found, false);
  assert.equal(gone.text, `## 03:54 UTC\nsomething else\n\nbart# [chat ${AT}] Ways\n@chat and then?\n`);
  assert.deepEqual(gone.turns, [{ question: 'q', answer: 'a' }]);
  assert.equal(findThread(gone.text, AT).open, true, 'found again by its time for the turn after');
});

test('a reply in the bar: asked of Chat with the turns before it, written and answered under the last answer', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-thread-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const asks = [];
  let n = 0;
  const at = new Date('2026-11-30T03:52:34Z');
  const capture = createCapture({
    context: async () => ctx, projects, library: {}, search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text, changed: true }; },
    addLink: async () => ({ row: null }), reveal: () => true, placeNow: () => null,
    bart: () => ({
      ask: async (_ctx, pid, question, { onProgress }) => {
        asks.push({ pid, ...question, note: await projects.readDoc(ctx, pid, question.ref) });
        onProgress({ lines: ['…'] });
        n += 1;
        return { lines: [`bart> Answer ${n}.`, 'bart>', `bart> *Chat · Sonnet · high · ${n} s*`], meta: {} };
      },
      stop: () => false,
    }),
    nameChat: () => async () => ({ title: 'Ways to keep a notebook', named: true }),
    now: () => at,
  });
  const first = await capture.ask({ text: 'what are other ways to keep a lab notebook?', front: describeFront({ app: 'Finder' }) });
  assert.deepEqual([first.at, first.question], ['2026-11-30T03:52:34.000Z', 'what are other ways to keep a lab notebook?']);
  const firstOut = await first.done;
  const file = path.join(root, 'assets', 'daily', '11-30-2026.md');
  fs.appendFileSync(file, '\n## 03:53 UTC\na thought kept after it\n');

  const thread = { at: first.at, ref: first.ref, noteId: first.noteId, title: first.title, turns: [{ question: first.question, answer: firstOut.body.join('\n').trim() }] };
  const seen = [];
  const second = await capture.followUp({ thread, text: 'i mean on paper', onProgress: (p) => seen.push(p) });
  const out = await second.done;
  assert.equal(asks[1].note.split('\n').filter((line) => line.startsWith('@chat')).length, 2, 'Chat reads the reply where it was written');
  assert.deepEqual([asks[1].pid, asks[1].ref.kind, asks[1].text, asks[1].agent, asks[1].fixedStart], [null, 'note', 'i mean on paper', 'bart', true]);
  assert.deepEqual(asks[1].turns, [{ question: 'what are other ways to keep a lab notebook?', answer: 'Answer 1.' }], 'the turn before it, as the note holds it');
  assert.deepEqual([out.body, out.foot, out.failed], [['Answer 2.'], 'Chat · Sonnet · high · 2 s', false]);
  assert.deepEqual(seen, [{ lines: ['…'] }]);
  // A third turn, flags and all; `@chat` before a reply is the same reply.
  await (await capture.followUp({ thread, text: '@chat and the cheapest? --opus' })).done;
  assert.deepEqual(asks[2].turns.map((turn) => turn.question), ['what are other ways to keep a lab notebook?', 'i mean on paper']);
  assert.equal(asks[2].text, 'and the cheapest? --opus');
  const note = fs.readFileSync(file, 'utf8');
  assert.match(note, /\nbart#\+ \[chat 2026-11-30T03:52:34\.000Z\] Ways to keep a notebook\n@chat what are other ways to keep a lab notebook\?\nbart> Answer 1\.\nbart>\nbart> \*Chat · Sonnet · high · 1 s\*\n@chat i mean on paper\nbart> Answer 2\.\nbart>\nbart> \*Chat · Sonnet · high · 2 s\*\n@chat and the cheapest\? --opus\nbart> Answer 3\.\nbart>\nbart> \*Chat · Sonnet · high · 3 s\*\n\n## 03:53 UTC\na thought kept after it\n$/);
  // The editor reads it as one conversation of three turns.
  const doc = await loadDoc(), lines = note.split('\n');
  const read = doc.threads(lines).find((t) => t.title === 'Ways to keep a notebook');
  assert.equal(read.turns.length, 3);
  await assert.rejects(() => capture.followUp({ thread: null, text: 'x' }), /conversation is gone/);
  await assert.rejects(() => capture.followUp({ thread, text: '   ' }), /no question/);
});

test('today\'s note is this data root\'s: a library copied from another root does not hand over the other root\'s file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-daily-copy-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const now = new Date('2026-11-30T07:00:00Z');
  // As scripts/dev-copy.sh leaves it: the real root's row for today, its path in the real root.
  await ctx.libraryDb.insert({ id: 'b1e1f8a4-5d2c-4c3b-9a7e-1f2e3d4c5b6a', name: '11-30-2026', type: 'md', tags: ['note', 'daily'], path: '/Users/someone/.engelbart/assets/daily/11-30-2026.md', project_id: null, source: 'engelbart', category: 'note' });
  const { row, made } = await daily.ensureDaily(ctx, now);
  assert.equal(made, true);
  assert.equal(row.path, path.join(root, 'assets', 'daily', '11-30-2026.md'));
  assert.ok(await daily.looseNote(ctx, row.id), 'and it opens as a note of no project');
  assert.equal((await daily.ensureDaily(ctx, now)).row.id, row.id, 'found again the next time');
});

test('a window on a copy of the data opens its bar on ⌥ twice unless its shortcuts file says otherwise', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-shortcuts-copy-'));
  const keys = { available: true, watched: [], watch(mod) { this.watched.push(mod); return true; } };
  const shortcuts = createShortcuts({ file: path.join(dir, 'shortcuts.json'), globalShortcut: { register: () => true, unregister() {} }, keys, onCapture() {}, captureDefault: { double: 'opt' } });
  assert.deepEqual(shortcuts.read().capture, { double: 'opt' });
  shortcuts.apply();
  assert.deepEqual(keys.watched, ['opt']);
  fs.writeFileSync(path.join(dir, 'shortcuts.json'), JSON.stringify({ capture: { double: 'ctrl' } }));
  assert.deepEqual(createShortcuts({ file: path.join(dir, 'shortcuts.json'), globalShortcut: {}, keys, onCapture() {}, captureDefault: { double: 'opt' } }).read().capture, { double: 'ctrl' });
  assert.deepEqual(createShortcuts({ file: path.join(dir, 'none.json'), globalShortcut: {}, keys, onCapture() {} }).read().capture, { double: 'cmd' }, 'the real app: ⌘ twice');
});

test('a question mark alone no longer asks: a line asks at once when it opens with a word that asks; any other is read', () => {
  const words = require('../src/shared/capture-text.cjs');
  const { CLASSIFY_PROMPT } = require('../src/main/capture/classify.cjs');
  // Asked at once, with no model: a word that asks, then "?" (an agent's name before it is no word of it).
  for (const typed of ['What did I write about provenance?', 'how long does sourdough proof?  ', "didn't I save that paper?", '@chat is there a local screen recorder?', 'Whats the export path?']) {
    assert.equal(words.asksOutright(typed), true, typed);
    assert.equal(words.parseMode(typed), 'ask', typed);
  }
  // Kept unless the reader says otherwise: "?" without a word that asks, a word that asks without "?", neither.
  for (const typed of ['the export breaks on big files?', 'idea: sync over bonjour?', 'is transfer the right lens? revisit', 'what I learned today', 'find alternatives to Readwise', 'whatever happened to that idea?']) {
    assert.equal(words.asksOutright(typed), false, typed);
    assert.equal(words.parseMode(typed), 'capture', typed);
  }
  assert.equal(words.parseMode('/remember what did I write?'), 'capture', '/remember still wins');
  assert.equal(words.parseMode('the export breaks?', true), 'ask', '⌘↵ still asks anything');
  // The reader's instructions ask who the line is addressed to (prototype/PROTOTYPE.md on overnight-11-30/barreply).
  assert.match(CLASSIFY_PROMPT, /addressed to/);
  assert.match(CLASSIFY_PROMPT, /When unsure, "remember"/);
  assert.match(CLASSIFY_PROMPT, /look into/);
});
