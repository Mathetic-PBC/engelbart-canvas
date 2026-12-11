'use strict';

// A conversation the capture bar started, as today's note holds it (2026-11-30, Hudson: "i should be able to respond to
// cmd cmd questions"). The bar writes a question as a conversation of the note (./actions.cjs ask: a title line
// `bart# [chat <ISO>] …`, then `@chat <question>`, then the answer's `bart> ` lines); a reply typed into the bar under
// the answer is the next turn of that conversation: its `@chat` line goes right under the last answer, as a follow-up
// typed under an answer in the document does, and its answer under that.
//
// The conversation is found by its title line's time, which the bar wrote and nothing renames (a model renames the
// title's words). The turns are read as the editor reads them (src/renderer/model/doc.js threads, turnText: the
// question after `@chat`, the answer without its prefixes and without its closing `*Chat · …*` line), so the session
// Chat kept after the last answer is found by what the note says was said (../bart/ask.cjs threadKey) and resumed.
// The editor's module is not in a packaged app (only src/main and src/shared are), so its grammar for these lines is
// read here again; test/capture-thread.test.cjs holds the two to the same turns.

const QUESTION_RE = /^@(bart|chat|brainstorm|orient|discover|create)(?:\s(.*))?$/i;
const PENDING_RE = /^bart~> ?([\w-]*)$/;
const DRAFT_RE = /^bart\?> ?(.*)$/;
const REPLY_RE = /^bart(\+?)> ?(.*)$/;
const ATTRIBUTION_RE = /^\*[^*]+\*$/;
const CHAT = new Set(['chat', 'bart']);

/** One line as the editor reads the lines of a conversation: 'question' (with its agent word), 'pending', 'reply' or null. */
function lineOf(line) {
  let m = QUESTION_RE.exec(line);
  if (m) return { type: 'question', word: m[1].toLowerCase(), text: m[2] || '' };
  if (PENDING_RE.test(line)) return { type: 'pending' };
  if ((m = DRAFT_RE.exec(line))) return { type: 'reply', text: m[1] };
  if ((m = REPLY_RE.exec(line))) return { type: 'reply', text: m[2] };
  return null;
}

const titleTimeRe = (at) => new RegExp(`^bart#\\+? ?\\[[a-z]+(?: build)? ${String(at).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`);

/**
 * The conversation whose title line carries `at` (the ISO time the bar asked its first question) in `text` → { title,
 * end, turns, open } or null. `title` and `end` are line indexes (its title line, its last line); `turns` are its
 * answered turns [{ question, answer }] (the question as typed after `@chat`, the answer without prefixes or closing
 * line); `open`: its last question has nothing under it yet (still being answered, or never).
 */
function findThread(text, at) {
  const lines = String(text || '').split('\n'), re = titleTimeRe(at);
  const title = lines.findIndex((line) => re.test(line));
  if (title < 0) return null;
  let i = title + 1;
  const first = lineOf(lines[i] || '');
  if (!first || first.type !== 'question') return null;
  const turns = [];
  let end = i, open = false, last = i;
  for (;;) {
    const q = i, said = [];
    last = q;
    let foot = -1, pending = false;
    while (i + 1 < lines.length) {
      const next = lineOf(lines[i + 1]);
      if (!next || (next.type !== 'reply' && next.type !== 'pending')) break;
      i += 1;
      if (next.type === 'pending') pending = true; else said.push({ at: i, text: next.text });
    }
    end = i;
    if (i === q) { open = true; break; } // asked, nothing under it yet
    if (!pending) {
      const last = said[said.length - 1];
      if (last && ATTRIBUTION_RE.test(last.text)) foot = last.at;
      turns.push({ question: lineOf(lines[q]).text.trim(), answer: said.filter((line) => line.at !== foot).map((line) => line.text).join('\n').trim() });
    }
    // A follow-up goes on with it once it is asked (an answer or a pending line under it), Chat's or Bart's, as in the editor.
    const next = lineOf(lines[i + 1] || ''), after = lineOf(lines[i + 2] || '');
    if (!next || next.type !== 'question' || !CHAT.has(next.word)) break;
    if (!after || (after.type !== 'reply' && after.type !== 'pending')) {
      // A Chat question right under the last answer with nothing under it: a reply the bar wrote that is still being
      // answered, or was stopped. The editor reads it as a line of its own until it is answered; a reply after it goes
      // after it, so the note keeps the order they were asked in.
      end = i + 1; open = true; last = i + 1;
      break;
    }
    i += 1;
  }
  return { title, end, turns, open, last };
}

/**
 * `text` with the last answer of the conversation asked at `at` taken out, its question left to be answered again
 * (escalated to another model from the bar, 2026-12-11, as Regenerate does in a document) → { text, asked (the question's
 * line as it stands), question (its words), turns (the turns before it) } or null: not found, or its last question is
 * not answered yet.
 */
function withoutLastAnswer(text, at) {
  const held = String(text || ''), found = findThread(held, at);
  if (!found || found.open || !found.turns.length || found.end <= found.last) return null;
  const lines = held.replace(/\n$/, '').split('\n'), asked = lines[found.last], read = lineOf(asked);
  if (!read || read.type !== 'question') return null;
  if (lines.slice(found.last + 1, found.end + 1).some((line) => { const one = lineOf(line); return !one || one.type === 'pending'; })) return null; // still being answered
  lines.splice(found.last + 1, found.end - found.last);
  return { text: `${lines.join('\n')}\n`, asked, question: read.text.trim(), turns: found.turns.slice(0, -1) };
}

/**
 * `text` with the follow-up `asked` (its `@chat …` line) under the conversation asked at `at` → { text, turns, found }.
 * `turns`: the turns before it as the note holds them now (what Chat is given). Not found (the person deleted its title
 * line, or the whole conversation), it is written at the end as a conversation of its own under `title`, and `turns` are
 * `remembered` (what the bar showed), so Chat still has them.
 */
function withFollowUp(text, { at, asked, title = '', remembered = [] }) {
  const held = String(text || '');
  const found = findThread(held, at);
  if (!found) {
    const before = held.replace(/\s+$/, '');
    return { text: `${before ? `${before}\n\n` : ''}${[title, asked].filter(Boolean).join('\n')}\n`, turns: remembered.map((turn) => ({ question: turn.question, answer: turn.answer })), found: false };
  }
  const lines = held.replace(/\n$/, '').split('\n');
  lines.splice(found.end + 1, 0, asked);
  return { text: `${lines.join('\n')}\n`, turns: found.turns, found: true };
}

module.exports = { lineOf, findThread, withFollowUp, withoutLastAnswer };
