'use strict';

// The model and effort in the ⌘⌘ bar (board card bar-effort; Hudson, 2026-12-11: "It should also like show the selector
// picker like a Bart chat because I don't see that here. It should also be able to escalate to a harder model, just like a
// Bart chat."): a pick from the bar's selector goes with the question or reply as the document's Regenerate sends one
// (`choice`), and the last answer can be asked again on another model, in place in today's note. The selector itself is
// the document's (src/renderer/workspace/BartPicker.jsx); scripts/smoke-capture-effort.cjs drives it in the bar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const db = require('../src/main/store/db.cjs');
const projects = require('../src/main/store/projects.cjs');
const { findThread, withoutLastAnswer } = require('../src/main/capture/thread.cjs');
const { createCapture, describeFront } = require('../src/main/capture/actions.cjs');

test.after(async () => { await db.closeAll(); });

const AT = '2026-12-11T09:00:00.000Z';
const NOTE = ['## 09:00 UTC', `bart#+ [chat ${AT}] Ways`, '@chat what are other ways?', 'bart> One.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*', '@chat and on paper? --opus', 'bart> Two.', 'bart> *Chat · Opus · high · 4 s*', '', '## 09:05 UTC', 'a thought', ''].join('\n');

test('the last answer taken out of the note, its question left where it is to be asked again', () => {
  const out = withoutLastAnswer(NOTE, AT);
  assert.deepEqual([out.asked, out.question, out.turns], ['@chat and on paper? --opus', 'and on paper? --opus', [{ question: 'what are other ways?', answer: 'One.' }]]);
  assert.equal(out.text, ['## 09:00 UTC', `bart#+ [chat ${AT}] Ways`, '@chat what are other ways?', 'bart> One.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*', '@chat and on paper? --opus', '', '## 09:05 UTC', 'a thought', ''].join('\n'));
  assert.equal(findThread(out.text, AT).open, true, 'read as a question still to be answered');
  // nothing to take: still being answered, a pending line under it, or the conversation gone
  assert.equal(withoutLastAnswer(out.text, AT), null);
  assert.equal(withoutLastAnswer(NOTE.replace('bart> Two.\nbart> *Chat · Opus · high · 4 s*', 'bart~> a1'), AT), null);
  assert.equal(withoutLastAnswer(NOTE, '2026-12-11T09:00:01.000Z'), null);
});

test('a pick goes with the question and the reply; the last answer is asked again on another model, in place', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-effort-'));
  const ctx = { homeDir: root, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
  const asks = [];
  let n = 0;
  const capture = createCapture({
    context: async () => ctx, projects, library: {}, search: { searchLibrary: async () => ({ items: [] }) },
    changeDoc: async (pid, ref, change) => { const text = change(await projects.readDoc(ctx, pid, ref)); await projects.writeDoc(ctx, pid, ref, text); return { text, changed: true }; },
    addLink: async () => ({ row: null }), reveal: () => true, placeNow: () => null,
    bart: () => ({
      ask: async (_ctx, pid, question) => {
        asks.push({ ...question, note: await projects.readDoc(ctx, pid, question.ref) });
        n += 1;
        const on = question.choice ? `${question.choice.model} · ${question.choice.effort}` : 'Sonnet · high';
        return { lines: [`bart> Answer ${n}.`, `bart> *Chat · ${on} · ${n} s*`], meta: {} };
      },
      stop: () => false,
    }),
    nameChat: () => null,
    now: () => new Date(AT),
  });
  const first = await capture.ask({ text: 'what are other ways?', front: describeFront({ app: 'Finder' }), choice: { model: 'opus', effort: 'max' } });
  await first.done;
  assert.deepEqual(asks[0].choice, { model: 'opus', effort: 'max' }, 'the pick goes with the question');
  const thread = { at: first.at, ref: first.ref, noteId: first.noteId, title: first.title, turns: [] };
  await (await capture.followUp({ thread, text: 'and on paper?', choice: { model: 'sonnet', effort: 'low' } })).done;
  assert.deepEqual(asks[1].choice, { model: 'sonnet', effort: 'low' }, 'and with a reply');
  await (await capture.followUp({ thread, text: 'and then?' })).done;
  assert.equal(asks[2].choice, null, 'none picked: Chat\'s own start, its flags');
  // ask the last answer again on a harder model
  const again = await capture.regenerate({ thread, choice: { model: 'opus', effort: 'max' } });
  const out = await again.done;
  assert.deepEqual([asks[3].text, asks[3].choice, asks[3].turns.map((turn) => turn.question)], ['and then?', { model: 'opus', effort: 'max' }, ['what are other ways?', 'and on paper?']]);
  assert.equal(asks[3].note.includes('Answer 3.'), false, 'the answer that gave way is out of the note while it is asked');
  assert.deepEqual([out.body, out.foot], [['Answer 4.'], 'Chat · opus · max · 4 s']);
  const note = fs.readFileSync(path.join(root, 'assets', 'daily', '12-11-2026.md'), 'utf8');
  assert.match(note, /\n@chat and then\?\nbart> Answer 4\.\nbart> \*Chat · opus · max · 4 s\*\n$/, 'the new answer where the old one was');
  assert.equal((note.match(/^@chat and then\?$/gm) || []).length, 1, 'the question is not asked twice in the note');
  await assert.rejects(() => capture.regenerate({ thread: null }), /conversation is gone/);
  await assert.rejects(() => capture.regenerate({ thread: { ...thread, at: '2026-12-11T10:00:00.000Z' } }), /not in today's note/);
});
