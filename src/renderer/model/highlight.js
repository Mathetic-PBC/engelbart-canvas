// Highlights in a note (2026-12-11; Hudson, 2026-11-28: "Highlights on the middle canvas aren't saved. Fix."; 2026-12-08:
// "add highlights and annotations to notes in center canvas"). A highlight is Obsidian's `==text==` in the note's own
// Markdown (./doc.js HIGHLIGHT_RE, drawn by inlineHtml). ⌘⇧H in the editor, and ⌘S in quick capture with text selected
// in the note in front, toggle one over a selection: toggleHighlight below, one edit of the note's lines.
//
// The rule: within the lines selected, each line's part is highlighted on its own (a highlight never crosses a line). A
// line's own mark (a heading's `#`, a quote's `>`, a list's mark, an answer's `bart> `) is never inside one, so the line
// keeps its kind; code, fences, a question, a title, a run at work, a Build and an answer's closing line are left as
// they are. When every part already lies inside a highlight, the highlights it touches are taken off; otherwise each
// part is highlighted, taking in the highlights it touches (one highlight, not two side by side) and any token it cuts
// (a link, bold, a mention: whole, never split). A part that is only spaces, or holds `==` itself, is left as it is.

import { INLINE, parseLines, lineText, sameLine, threads, shownFrom, highlightOf } from './doc.js';

// The lines whose words may be highlighted.
const CAN = new Set(['p', 'h', 'quote', 'list', 'todo', 'reply', 'fndef']);

/** `text`'s pieces as INLINE splits it: { piece, start, end, token }. */
function pieces(text) {
  const out = []; let at = 0;
  String(text).split(INLINE).forEach((piece, k) => { if (piece) out.push({ piece, start: at, end: at + piece.length, token: k % 2 === 1 }); at += piece.length; });
  return out;
}
/** The highlights in `text`: [{ start, end }] of their sources, `==` included. */
export const highlightsIn = (text) => pieces(text).filter((x) => x.token && highlightOf(x.piece) != null).map(({ start, end }) => ({ start, end }));

/** The lines from `start` to `end` ({ line, offset } into lineText, either order) that can take a highlight, each with its part. */
function partsOf(lines, start, end) {
  if (end.line < start.line || (end.line === start.line && end.offset < start.offset)) [start, end] = [end, start];
  const ps = parseLines(lines), feet = new Set(), out = [];
  for (const thread of threads(lines, ps)) for (const turn of thread.turns) if (turn.foot >= 0) feet.add(turn.foot);
  for (let i = Math.max(0, start.line); i <= Math.min(end.line, lines.length - 1); i++) {
    const p = ps[i], line = String(lines[i]);
    if (!CAN.has(p.type) || (p.type === 'reply' && p.code) || feet.has(i)) continue;
    const text = lineText(p, line), clamp = (o) => Math.max(0, Math.min(text.length, Number.isFinite(o) ? o : text.length));
    const a = Math.max(shownFrom(p, line), i === start.line ? clamp(start.offset) : 0), b = i === end.line ? clamp(end.offset) : text.length;
    if (a < b && text.slice(a, b).trim()) out.push({ i, p, text, a, b });
  }
  return out;
}

/** `text` with the `==` of the highlights in `hs` taken out. → { text, gone(offset) → offset after } */
function unmark(text, hs) {
  let out = text;
  for (const h of [...hs].sort((x, y) => y.start - x.start)) out = out.slice(0, h.start) + out.slice(h.start + 2, h.end - 2) + out.slice(h.end);
  const gone = (o) => o - hs.reduce((n, h) => n + (o >= h.end ? 4 : o > h.start + 2 ? 2 : o > h.start ? o - h.start : 0), 0);
  return { text: out, gone };
}

/** One line's part highlighted. → { text, sel: [a, b] of the words now inside it } or null when it cannot be. */
function markPart(text, a, b) {
  const touched = highlightsIn(text).filter((h) => h.start < b && h.end > a);
  for (const h of touched) { a = Math.min(a, h.start); b = Math.max(b, h.end); }
  const u = unmark(text, touched);
  let x = u.gone(a), y = u.gone(b);
  const t = u.text;
  for (const tok of pieces(t)) {
    if (!tok.token) continue;
    if (tok.start < x && x < tok.end) x = tok.start;
    if (tok.start < y && y < tok.end) y = tok.end;
  }
  while (x < y && /\s/.test(t[x])) x += 1;
  while (y > x && /\s/.test(t[y - 1])) y -= 1;
  const words = t.slice(x, y);
  if (!words || words.includes('==') || words.startsWith('=') || words.endsWith('=')) return touched.length ? { text: t, sel: [x, y] } : null;
  return { text: `${t.slice(0, x)}==${words}==${t.slice(y)}`, sel: [x + 2, y + 2] };
}

/**
 * ⌘⇧H over the selection from `start` to `end` (offsets into lineText, as the editor's caretInfo and selEnds give them).
 * `onlyOn`: highlight only (quick capture's ⌘S); a selection already highlighted is left as it is.
 * → { lines, caret, on } (`on`: whether it highlighted or took highlights off; `caret` the editor's: the words selected
 * again within one line, the end of the last part across lines), or null when nothing in the selection can change.
 */
export function toggleHighlight(lines, start, end, { onlyOn = false } = {}) {
  if (!start || !end) return null;
  const parts = partsOf(lines, start, end); if (!parts.length) return null;
  const on = !parts.every(({ text, a, b }) => highlightsIn(text).some((h) => h.start <= a && b <= h.end));
  if (onlyOn && !on) return null; // quick capture's ⌘S highlights, never takes one off
  const out = [...lines];
  let caret = null, changed = false;
  for (const { i, p, text, a, b } of parts) {
    let next, sel;
    if (on) { const r = markPart(text, a, b); if (!r) continue; next = r.text; sel = r.sel; }
    else {
      const touched = highlightsIn(text).filter((h) => h.start < b && h.end > a);
      const u = unmark(text, touched); next = u.text;
      sel = [u.gone(Math.min(...touched.map((h) => h.start))), u.gone(Math.max(...touched.map((h) => h.end)))];
    }
    if (next === text) continue;
    out[i] = sameLine(p, next); changed = true;
    caret = parts.length === 1 ? { line: i, sel } : { line: i, offset: sel[1] + (on ? 2 : 0) }; // across lines: after the last
  }
  return changed ? { lines: out, caret, on } : null;
}
