// Footnotes in the middle canvas (2026-11-30, Hudson: "add support for footnotes using cmd option f and normal md
// footnote formatting in main canvas"). The syntax is read in ./doc.js (FOOT_REF_RE, FOOT_DEF_RE, parseLine's `fndef`);
// this is what ⌘⌥F writes, where a click on a footnote goes, and how the numbers follow the text.
//
// Numbering (2026-12-11, reversing 2026-11-30's Obsidian rule of keeping each label as written; Hudson, 2026-12-04:
// footnotes "need to update their number based on the footnotes before and after"): after ⌘⌥F, a deleted reference or a
// paste, the numbered footnotes are numbered again in reading order (renumberFootnotes): the first reference in the
// person's own lines is 1, the next new one 2, and each definition takes its reference's new number; a run of definitions
// is put in that order. A definition left with no reference keeps its words and follows the referenced ones. Labels that
// are words (`[^note]`) are kept as written. A number only an answer uses (`bart>` lines are never rewritten) is passed over.
// A paste (2026-12-11, HUDSON NOTE: "pasting one document with footnotes into another document with footnotes. You need to
// just fix it and make it work") brings its definitions along: its labels are made new first (pastedFootnotes), so none
// lands on a footnote already in the note, its definitions join the note's own (addDefinitions), and then it is all
// numbered in reading order. A copy carries the definitions of the references it holds (withDefinitions).
import { parseLines, parseLine, lineText, sameLine, isCode, isFence, INLINE, footLine, footRefOf, highlightOf } from './doc.js';

// Lines ⌘⌥F never writes a reference into: a question and everything an agent wrote or keeps (locked in the editor),
// a picture's line, code, and a footnote's own definition (a footnote inside a footnote reads as nothing in Markdown).
const NO_REF = new Set(['bart', 'reply', 'pending', 'title', 'build', 'img', 'fence', 'code', 'fndef']);
const skipped = (p) => isCode(p) || isFence(p) || p.type === 'fence' || p.type === 'code';

/** Each piece of `text` as INLINE splits it, with where it starts and whether it is markup (a token) or plain text. */
// A highlight's `==` are pieces of their own and what it holds is split again, so a reference inside a highlight
// (`==as Bush says[^2]==`) is one (2026-12-11).
function pieces(text, from = 0) {
  const out = []; let at = from;
  String(text).split(INLINE).forEach((piece, k) => {
    if (!piece) return;
    const inner = k % 2 === 1 ? highlightOf(piece) : null;
    if (inner != null) {
      out.push({ piece: '==', start: at, end: at + 2, token: false }, ...pieces(inner, at + 2), { piece: '==', start: at + 2 + inner.length, end: at + piece.length, token: false });
    } else out.push({ piece, start: at, end: at + piece.length, token: k % 2 === 1 });
    at += piece.length;
  });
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
  // Numbered by where it stands (2026-12-11): the number written above is only one no footnote has, and becomes its place.
  const r = renumberFootnotes(out), now = r.labels.get(label) ?? label;
  return { lines: r.lines, label: now, ref: { line: r.at[line], offset: footShift(cur.slice(0, at), r.labels).length + `[^${now}]`.length }, def: { line: r.at[defLine], offset: 0 } };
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

/* ------------------------------------------------------------------------------------- numbering (2026-12-11) */

const NUMBER = /^\d{1,9}$/;
// Lines that are not the person's own: a question once asked and what an agent wrote or keeps. Never rewritten.
const NOT_OWN = new Set(['bart', 'reply', 'pending', 'title', 'build']);

/** `text` with each reference whose label `labels` maps written with its new label; the rest as it was. */
export function footShift(text, labels) {
  return pieces(text).map(({ piece, token }) => { const label = token ? footRefOf(piece) : null; return label != null && labels.has(label) ? `[^${labels.get(label)}]` : piece; }).join('');
}

/**
 * The note's numbered footnotes numbered again in reading order → { lines, labels: Map old label → new (only those that
 * change), at: [new line index of each old line] }. The same `lines` (and an empty map) when nothing changes.
 * Order: the first reference to each number in the person's own lines (not code, not a definition's words), then numbers
 * only a definition has, as their definitions stand. A number an answer or question uses and the person's lines do not is
 * reserved: it is never given. Definitions take their reference's number, each run of definition lines sorted by it (the
 * label that are words keep their places after the numbered ones of their run). A second definition of one number is a
 * duplicate Markdown ignores; it keeps the number with the first.
 */
export function renumberFootnotes(lines) {
  const ls = lines.map(String), ps = parseLines(ls), order = [], seen = new Set(), reserved = new Set(), own = new Set();
  ls.forEach((line, i) => {
    const p = ps[i]; if (!p || skipped(p)) return;
    if (p.type === 'fndef') { if (NUMBER.test(p.label)) own.add(p.label); return; }
    for (const { piece, token } of pieces(lineText(p, line))) {
      const label = token ? footRefOf(piece) : null; if (label == null || !NUMBER.test(label)) continue;
      if (NOT_OWN.has(p.type)) { reserved.add(label); continue; }
      own.add(label); if (!seen.has(label)) { seen.add(label); order.push(label); }
    }
  });
  ls.forEach((line, i) => { const p = ps[i]; if (p && p.type === 'fndef' && NUMBER.test(p.label) && !seen.has(p.label)) { seen.add(p.label); order.push(p.label); } });
  for (const label of own) reserved.delete(label);
  const labels = new Map(); let n = 0;
  for (const label of order) { do n += 1; while (reserved.has(String(n))); if (String(n) !== label) labels.set(label, String(n)); }
  const same = ls.map((_, i) => i);
  // Rewrite the references and definitions; then sort each run of definitions.
  let out = ls;
  if (labels.size) out = ls.map((line, i) => {
    const p = ps[i]; if (!p || skipped(p) || NOT_OWN.has(p.type) || !line.includes('[^')) return line;
    if (p.type === 'fndef') return footLine(labels.get(p.label) ?? p.label, footShift(p.text, labels));
    const text = lineText(p, line), next = footShift(text, labels);
    return next === text ? line : sameLine(p, next);
  });
  const at = [...same], sorted = [...out];
  const key = (i) => { const q = parseLine(out[i]); return NUMBER.test(q.label) ? Number(q.label) : Infinity; };
  for (let i = 0; i < out.length;) {
    if (!ps[i] || ps[i].type !== 'fndef' || skipped(ps[i])) { i += 1; continue; }
    let j = i; while (j + 1 < out.length && ps[j + 1] && ps[j + 1].type === 'fndef') j += 1;
    const run = []; for (let k = i; k <= j; k++) run.push(k);
    const by = [...run].sort((a, b) => key(a) - key(b) || a - b);
    by.forEach((from, k) => { sorted[i + k] = out[from]; at[from] = i + k; });
    i = j + 1;
  }
  if (!labels.size && sorted.every((line, i) => line === ls[i])) return { lines, labels, at: same };
  return { lines: sorted, labels, at };
}

/**
 * A caret ({ line, offset } or { line, sel: [a, b] }, offsets in the line's lineText) in `before` where it is after
 * renumberFootnotes gave `r`: its line moved with the sorting, its offsets past each reference whose label got longer or
 * shorter before them.
 */
export function footCaret(before, r, caret) {
  if (!caret || caret.line == null || !r || r.lines === before) return caret;
  const raw = String(before[caret.line] ?? ''), p = parseLine(raw), text = lineText(p, raw);
  const labels = NOT_OWN.has(p.type) || skipped(p) ? new Map() : r.labels; // what renumberFootnotes rewrote on that line
  const shift = (off) => { const o = Math.max(0, Number(off) || 0); return footShift(text.slice(0, Math.min(o, text.length)), labels).length + Math.max(0, o - text.length); };
  const out = { ...caret, line: r.at[caret.line] ?? caret.line };
  if (caret.offset != null) out.offset = shift(caret.offset);
  if (Array.isArray(caret.sel)) out.sel = caret.sel.map(shift);
  return out;
}

/**
 * Definitions put among the note's own: after the last run of definition lines it has, else at its end after a blank
 * line, as ⌘⌥F places one → { lines, at: [new line index of each old line] }.
 */
export function addDefinitions(lines, defs) {
  const ls = lines.map(String), at = ls.map((_, i) => i); if (!defs.length) return { lines, at };
  const ps = parseLines(ls), add = defs.map((d) => footLine(d.label, d.text));
  let last = -1; ps.forEach((p, i) => { if (p.type === 'fndef' && !skipped(p)) last = i; });
  if (last >= 0) { const out = [...ls]; out.splice(last + 1, 0, ...add); return { lines: out, at: at.map((i) => (i > last ? i + add.length : i)) }; }
  let end = ls.length - 1; while (end > 0 && !ls[end].trim()) end -= 1;
  const out = [...ls], room = ls[end + 1] === '' ? [] : [''];
  out.splice(end + 1, 0, ...room, ...add);
  return { lines: out, at: at.map((i) => (i > end ? i + room.length + add.length : i)) };
}

/**
 * Text being pasted into `lines`: its footnotes given labels the note does not use, its definition lines taken out →
 * { text, defs: [{ label, text }] } (defs to go among the note's own, addDefinitions), or null when it has no footnote.
 * A pasted definition whose words a definition of the note already has is that one (a sentence cut and pasted back, a
 * paragraph copied twice): its references point there and it is not added again. A reference pasted without its
 * definition gets a new label of its own, never one of the note's (it shows grey, without a definition, as typed).
 */
export function pastedFootnotes(lines, text) {
  const src = String(text); if (!src.includes('[^')) return null;
  const parts = src.split('\n'), ps = parseLines(parts), mine = footnotes(lines.map(String));
  const theirs = new Set(); const defs = [];
  parts.forEach((line, i) => { const p = ps[i]; if (!p || skipped(p)) return; if (p.type === 'fndef') { theirs.add(p.label); defs.push({ i, label: p.label, text: p.text }); } for (const { piece, token } of pieces(lineText(p, line))) { const l = token ? footRefOf(piece) : null; if (l != null) theirs.add(l); } });
  if (!theirs.size) return null;
  const used = new Set([...mine.refs.keys(), ...mine.defs.keys(), ...theirs]);
  let top = 0; for (const l of used) if (NUMBER.test(l)) top = Math.max(top, Number(l));
  // the note's definitions by their words, for a pasted one that is the same
  const ls = lines.map(String), lps = parseLines(ls), words = new Map();
  for (const [label, i] of mine.defs) { const w = String(lps[i].text).trim(); if (w && !words.has(w)) words.set(w, label); }
  const labels = new Map(), kept = [];
  for (const d of defs) {
    if (labels.has(d.label)) continue; // a second definition of one label in the paste: Markdown reads the first
    const there = words.get(String(d.text).trim());
    if (there != null) { labels.set(d.label, there); continue; }
    top += 1; labels.set(d.label, String(top)); kept.push({ label: String(top), text: d.text });
  }
  for (const l of theirs) if (!labels.has(l)) { top += 1; labels.set(l, String(top)); }
  // The lines of the paste that are not definitions, their references relabelled; blank lines left at its end where the
  // definitions were go with them.
  const out = [];
  parts.forEach((line, i) => {
    const p = ps[i]; if (p && p.type === 'fndef' && !skipped(p)) return;
    out.push(!p || skipped(p) || !line.includes('[^') ? line : (() => { const t = lineText(p, line), n = footShift(t, labels); return n === t ? line : sameLine(p, n); })());
  });
  while (out.length > 1 && out[out.length - 1].trim() === '' && defs.length) out.pop();
  return { text: out.join('\n'), defs: kept.map((d) => ({ label: d.label, text: footShift(d.text, labels) })) };
}

/**
 * Markdown copied from the note with the definitions of the references it holds that it does not hold itself, after a
 * blank line, so a paste elsewhere brings them along. Only definitions the note has; the text as it was when none.
 */
export function withDefinitions(text, lines) {
  const src = String(text); if (!src.includes('[^')) return src;
  const parts = src.split('\n'), ps = parseLines(parts), refs = [], have = new Set();
  parts.forEach((line, i) => { const p = ps[i]; if (!p || skipped(p)) return; if (p.type === 'fndef') { have.add(p.label); return; } for (const { piece, token } of pieces(lineText(p, line))) { const l = token ? footRefOf(piece) : null; if (l != null && !refs.includes(l)) refs.push(l); } });
  const ls = lines.map(String), lps = parseLines(ls), defs = footnotes(ls, lps).defs;
  const add = refs.filter((l) => !have.has(l) && defs.has(l)).map((l) => footLine(l, lps[defs.get(l)].text));
  return add.length ? `${src.replace(/\n+$/, '')}\n\n${add.join('\n')}` : src;
}

/** How many references and definitions the text writes (`[^`): fewer after an edit means one may have been deleted. */
export const footMarks = (text) => { let n = 0, i = -1; const s = String(text); while ((i = s.indexOf('[^', i + 1)) >= 0) n += 1; return n; };
