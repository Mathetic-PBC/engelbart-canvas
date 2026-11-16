'use strict';
// Where a note asks an agent (Hudson, 2026-11-15: "It only lets me @bart in an annotation at the top, not in line"):
// at its first @bart or @create, wherever in the note that is, as long as it stands at the note's start or after a
// space or a line break and ends at one ("me@bart.com" and "@barty" ask nothing). What is written before it is the
// person's own note and stays one; what follows is the question, lines and flags and all. Until now the name had to be
// the note's first word, so a thought written first and a question under it asked nothing.
//
// One rule for a pdf's notes (renderer/pdf/canvas.js, renderer/model/doc.js), a web page's (main/browser/views.cjs; the
// page's own script, main/browser/page-preload.cjs, cannot load this file and keeps a copy: askOf), a box's card
// (renderer/box-card) and Curius (main/curius/curius.cjs).

const LIB_TOKEN = /@\[[^\]\n]+\]\(lib:[\w-]+(?::[^)\s]+)?\)/g; // a library mention: an agent's name inside its words is not asked
const ASK = /(^|\s)(@(bart|create))(?=\s|$)/gi;

/**
 * → { start, end (of the name in the note), token (as typed: "@Bart"), agent ('bart' | 'create'), before (the note's
 * own words, as typed), question (trimmed; '' when nothing follows yet) }, or null for a note that asks nothing.
 */
function noteAsk(note) {
  const text = String(note == null ? '' : note);
  if (!text.includes('@')) return null;
  const held = [...text.matchAll(LIB_TOKEN)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of text.matchAll(ASK)) {
    const start = m.index + m[1].length, end = start + m[2].length;
    if (held.some(([from, to]) => start > from && start < to)) continue;
    return { start, end, token: m[2], agent: m[3].toLowerCase(), before: text.slice(0, start), question: text.slice(end).trim() };
  }
  return null;
}

module.exports = { noteAsk };
