// Footnotes in the middle canvas (2026-11-30, Hudson: "add support for footnotes using cmd option f and normal md
// footnote formatting in main canvas"). The syntax is read in ./doc.js (FOOT_REF_RE, FOOT_DEF_RE, parseLine's `fndef`);
// this is what ⌘⌥F writes and where a click on a footnote goes.
//
// Numbering: a footnote keeps the label it was written with, and nothing is renumbered when a reference is deleted or
// moved (the file says `[^2]`, the page shows 2, as Obsidian's editor does). ⌘⌥F takes one more than the highest number
// the note uses anywhere (references and definitions, an answer's included, code left out), so a number whose reference
// was deleted while its definition stayed is never handed out again and joined to a stranger's text.
import { parseLines, lineText, sameLine, isCode, isFence, INLINE, footLine, footRefOf } from './doc.js';

// Lines ⌘⌥F never writes a reference into: a question and everything an agent wrote or keeps (locked in the editor),
// a picture's line, code, and a footnote's own definition (a footnote inside a footnote reads as nothing in Markdown).
const NO_REF = new Set(['bart', 'reply', 'pending', 'title', 'build', 'img', 'fence', 'code', 'fndef']);
const skipped = (p) => isCode(p) || isFence(p) || p.type === 'fence' || p.type === 'code';

/** Each piece of `text` as INLINE splits it, with where it starts and whether it is markup (a token) or plain text. */
function pieces(text) {
  const out = []; let at = 0;
  String(text).split(INLINE).forEach((piece, k) => { if (piece) out.push({ piece, start: at, end: at + piece.length, token: k % 2 === 1 }); at += piece.length; });
  return out;
}

/**
 * A note's footnotes → { refs: Map label → [{ line, start, end }] (offsets into the line's lineText), defs: Map label →
 * the line of its first definition }. Code is left out.
 */
export function footnotes(lines, ps = parseLines(lines)) {
  const refs = new Map(), defs = new Map();
  lines.forEach((line, i) => {
    const p = ps[i];
    if (!p || skipped(p)) return;
    if (p.type === 'fndef' && !defs.has(p.label)) defs.set(p.label, i);
    for (const { piece, start, end, token } of pieces(lineText(p, String(line)))) {
      const label = token ? footRefOf(piece) : null;
      if (label != null) { if (!refs.has(label)) refs.set(label, []); refs.get(label).push({ line: i, start, end }); }
    }
  });
  return { refs, defs };
}

/** The number ⌘⌥F writes next: one more than the highest number the note uses as a label (1 when it uses none). */
export function nextFootLabel(lines, ps = parseLines(lines)) {
  const { refs, defs } = footnotes(lines, ps);
  let top = 0;
  for (const label of [...refs.keys(), ...defs.keys()]) if (/^\d{1,9}$/.test(label)) top = Math.max(top, Number(label));
  return String(top + 1);
}

/**
 * ⌘⌥F with the caret at `offset` of line `line` (an offset into lineText, as the editor counts): the next number's
 * reference goes there, and its definition at the end of the note: after the definitions the note ends with, or after
 * a blank line (Markdown reads a definition as a block of its own). → { lines, label, ref: { line, offset } (the caret
 * after the reference), def: { line, offset } (the caret in the definition) }, or null where a reference cannot go
 * (NO_REF). A caret inside a token (a link's source, a mention, bold's mark) puts the reference after that token, so no
 * markup is cut in two.
 */
export function insertFootnote(lines, { line, offset }) {
  const ls = lines.map(String), ps = parseLines(ls), p = ps[line];
  if (!p || NO_REF.has(p.type) || p.code) return null;
  const cur = lineText(p, ls[line]);
  let at = Math.max(0, Math.min(cur.length, Number(offset) || 0));
  for (const { start, end, token } of pieces(cur)) if (token && start < at && at < end) { at = end; break; }
  const label = nextFootLabel(ls, ps), ref = `[^${label}]`;
  const out = [...ls];
  out[line] = sameLine(p, cur.slice(0, at) + ref + cur.slice(at));
  const after = parseLines(out);
  let last = out.length - 1; while (last > 0 && !out[last].trim()) last -= 1;
  let defLine;
  if (after[last] && after[last].type === 'fndef') defLine = last + 1;
  else if (out[last + 1] === '') defLine = last + 2;
  else { out.splice(last + 1, 0, ''); defLine = last + 2; }
  out.splice(defLine, 0, footLine(label, ''));
  return { lines: out, label, ref: { line, offset: at + ref.length }, def: { line: defLine, offset: 0 } };
}

/** Where a click on reference `label` goes: its definition's line and the end of its words → { line, offset }, or null. */
export function definitionAt(lines, label) {
  const ps = parseLines(lines.map(String)), at = footnotes(lines, ps).defs.get(String(label));
  return at == null ? null : { line: at, offset: lineText(ps[at], String(lines[at])).length };
}

/**
 * Where a click on definition `label`'s number goes back to: right after its first reference in the person's own lines
 * → { line, offset }, or null when the note has none. A reference in an answer is used only when there is no other.
 */
export function referenceAt(lines, label, locked = () => false) {
  const ps = parseLines(lines.map(String)), found = footnotes(lines, ps).refs.get(String(label)) || [];
  const own = found.find((r) => ps[r.line].type !== 'fndef' && !NO_REF.has(ps[r.line].type) && !locked(r.line))
    || found.find((r) => ps[r.line].type !== 'fndef') || found[0];
  return own ? { line: own.line, offset: own.end } : null;
}
