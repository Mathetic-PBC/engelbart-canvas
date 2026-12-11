// The capture bar's @ menu and its text keys (2026-11-30, Hudson's capture, Sat 11:37: "i should be able to @mention and
// use the same keybindings within the cmd cmd thing"). Pure: the page (./capture.js) hands in what is typed and where the
// caret is, and gets back what to show and what to write. The rest of the bar's grammar is shared/capture-text.cjs.
//
// The menu is the document's (workspace/DocEditor.jsx with model/rail.js): the same rows, by the same search, picked by
// the same keys (↑ ↓, Enter or Tab, Escape closes it alone, a press on a row), a library folder or Zotero opened in place
// (`@Folder/` in the field, Backspace after its `/` goes up), and the same token written for a pick (model/mention.js
// mentionToken): `@[Name](ws:<id>)` for a project, `@[Name](lib:<id>)` for a source or a note, so the entry is a live
// mention in today's note. What the bar's menu leaves out of the document's: Note (`@Note name` + Enter makes a note in a
// document; Enter in the bar sends), and a page in front the library does not hold yet (the document adds it to the
// library when it is picked; in the bar ⌘S is what saves a page). The projects listed are those of the project today's
// note opens in (src/main/capture/actions.cjs mentionData), as its own @ menu there lists them.
//
// The field shows a mention as `@Name` (a textarea has no chips); the token is kept beside it (`Picks`) and written in
// its place when the bar sends (wire). A name edited is no longer a mention, as typing into a document's mention opens
// its source.
import { mentionRows, folderRows, firstPick, isFolderRow, contentHolds, BRAINSTORM_VERB, NOTE_VERB } from '../model/rail.js';
import { mentionToken } from '../model/mention.js';
import { mentionAt, folderPath, folderMentionAt, BART_RE, libMention } from '../model/doc.js';

/* ------------------------------------------------------------------ the rows */

/**
 * What the menu lists for `query`: the document's rows (mentionRows), without Note. `data` is main's answer
 * (mentionData: { library, workspaces, zotero, page, pageRow }); `bodies` the search's (model/rail.js hitMaps), or null.
 * `@orient`, a word the bar asks Brainstorm by (shared/capture-text.cjs), lists Brainstorm first, so Enter on it keeps
 * it asking Brainstorm.
 */
export function barRows(query, data, bodies = null) {
  const d = data || {};
  const rows = mentionRows({ query, library: d.library || [], page: d.pageRow ? d.page : null, pageRow: d.pageRow || null, workspaces: d.workspaces || [], hereId: null, bodies, zotero: !!d.zotero, here: null })
    .filter((row) => row.key !== NOTE_VERB.key);
  return String(query || '').trim().toLowerCase() === 'orient' ? [BRAINSTORM_VERB, ...rows] : rows;
}

/**
 * Whether a name the menu offers holds `query`, spaces and all (DocEditor namesHold): a library row's or a project's,
 * never an agent's, so `@chat why` is still a question; past a space too while the search finds the words in what is
 * known about a thing (model/rail.js contentHolds), when the @ stands free and its first word is no agent's.
 */
export function namesHold(query, data, bodies, free = false) {
  const q = String(query || '').toLowerCase();
  const rows = barRows(q, data, bodies);
  const words = q.trim().split(/\s+/).filter(Boolean);
  const startsEach = (name) => { const parts = String(name || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean); return words.length > 0 && words.every((w) => parts.some((part) => part.startsWith(w))); };
  if (rows.some((r) => r && r.kind !== 'verb' && r.type !== 'chat' && (String(r.name || '').toLowerCase().includes(q) || startsEach(r.name)))) return true;
  if (!free) return false;
  const first = q.trim().split(/\s+/)[0] || '';
  const agent = barRows(first, data, bodies).some((r) => r && r.kind === 'verb' && String(r.name || '').toLowerCase() === first);
  return !agent && contentHolds(bodies, q) && rows.some((r) => r && r.kind !== 'verb');
}

/**
 * What the menu reads before `caret` in `text` (DocEditor readMention): inside a folder opened from it (`browse`
 * { start, path, … }), the path the field keeps and what follows; else an `@` and what follows it. → { found: { query,
 * start } | null, browse: the folder still open or null, into: the subfolder to enter when its name and a `/` were typed }.
 */
export function readMention(text, caret, { browse = null, data = null, bodies = null } = {}) {
  if (browse) {
    const f = folderMentionAt(text, caret, browse), entries = (browse.listing && browse.listing.entries) || [];
    if (f && f.into != null) {
      const dir = entries.find((e) => e.dir && e.name === f.into);
      if (dir) return { found: { query: '', start: browse.start }, browse, into: dir.rel };
    } else if (f && !(/\s/.test(f.query) && browse.listing !== undefined && !entries.some((e) => e.name.toLowerCase().includes(f.query.trim().toLowerCase())))) {
      return { found: f, browse };
    }
  }
  return { found: mentionAt(text, caret, (query) => namesHold(query, data, bodies, /(?:^|\s)$/.test(text.slice(0, Math.max(0, caret - query.length - 1))))), browse: null };
}

/** The rows the menu shows now: a folder's level when one is open (model/rail.js folderRows), else barRows. */
export const menuRows = (menu, data, bodies) => (menu && menu.browse ? folderRows({ browse: menu.browse, listing: menu.browse.listing, query: (menu.query || '').toLowerCase() }) : barRows((menu && menu.query) || '', data, bodies));
/** The row the keyboard starts on: a folder's first entry, else the top. */
export const startIndex = (menu) => (menu && menu.browse ? firstPick(folderRows({ browse: menu.browse, listing: menu.browse.listing, query: (menu.query || '').toLowerCase() })) : 0);

/**
 * What picking `row` does (DocEditor pickMention). → one of
 *   { open: { row, rel } }     a library folder (or Zotero, or a subfolder) opens in the menu
 *   { up: true }               the back row: a level up
 *   { write: text, token }     `text` takes the place of the `@…` (from the @ to the caret); `token` the mention it stands
 *                              for (null for an agent's word, which the field keeps as it is)
 *   null                       a row that only says something
 */
export function pickOf(row) {
  if (!row) return null;
  if (isFolderRow(row)) return { open: { row: row.row, rel: '' } };
  if (row.kind === 'entry' && row.dir) return { open: { row: row.row, rel: row.rel } };
  if (row.kind === 'back') return { up: true };
  if (row.kind === 'note') return null;
  const picked = row.kind === 'self' && !row.rel ? { kind: 'item', key: row.row.id, row: row.row, name: row.row.name } : row;
  const verb = picked.kind === 'verb' ? picked.verb : null;
  if (verb) return { write: picked.token, token: null };
  // A library row by its id too (2026-11-30, the card: "sources and notes are @[Name](lib:id)"): a document writes a
  // note's or a paper's mention by name and links the row into its project, which makes the name find it; today's note
  // has no project to link into, so the id is what keeps the mention live there (DocEditor findRes reads it first), and
  // through a rename. Everything else as the document writes it.
  const plain = mentionToken(picked);
  const token = picked.kind === 'item' && picked.row && picked.row.id && /^@\[[^\]\n]+\]$/.test(plain) ? libMention(plain.slice(2, -1), picked.row.id) : plain;
  return { write: shownOf(token), token };
}

/** What a folder level writes into the field (`@Folder/sub/`): model/doc.js folderPath. */
export { folderPath };

/* ------------------------------------------------------------------ mentions in the field */

// A mention as a document holds it: `@[Name]`, then `(ws:…)`, `(lib:…)`, `(zotero:…)` or `(made:…)` (model/doc.js INLINE).
const TOKEN_RE = /@\[([^\]\n]+)\](?:\((?:ws|lib|zotero|made):[^)\s]*\))?/g;
/** The field's text for a token: `@Name`. */
export const shownOf = (token) => { const m = /^@\[([^\]\n]+)\]/.exec(String(token || '')); return m ? `@${m[1]}` : String(token || ''); };
/** Text with every mention token as its name (`Paper`), for what the library is searched for and the Ask row. */
export const namesOf = (text) => String(text || '').replace(TOKEN_RE, '$1');

/**
 * The mentions picked into the field while the bar is open: each `@Name` shown and the token it stands for. Where the
 * field holds that `@Name` (longest first, at an @), the token is written when the bar sends; two picks of one name
 * are told apart by order, the first in the field the first picked there.
 */
export class Picks {
  constructor() { this.list = []; }
  clear() { this.list = []; }
  get size() { return this.list.length; }
  /** `token`, shown as `shown`, picked into the field at `at`. */
  add(shown, token, at = 0) { if (shown && token && shown !== token) this.list.push({ shown, token, at }); }
  /** The mentions `text` holds, left to right → [{ from, to, token }]. */
  spans(text) {
    const s = String(text || ''), out = [];
    if (!this.list.length || !s.includes('@')) return out;
    const names = [...new Set(this.list.map((p) => p.shown))].sort((a, b) => b.length - a.length);
    const byName = new Map(names.map((name) => [name, this.list.filter((p) => p.shown === name).sort((a, b) => a.at - b.at).map((p) => p.token)]));
    const seen = new Map();
    for (let i = s.indexOf('@'); i >= 0 && i < s.length; i = s.indexOf('@', i + 1)) {
      const name = names.find((n) => s.startsWith(n, i));
      if (!name) continue;
      const k = seen.get(name) || 0, tokens = byName.get(name);
      seen.set(name, k + 1);
      out.push({ from: i, to: i + name.length, token: tokens[Math.min(k, tokens.length - 1)] });
      i += name.length - 1;
    }
    return out;
  }
  /** `text` as it is sent: each mention shown as `@Name` written as its token. */
  wire(text) {
    const s = String(text || ''), spans = this.spans(s);
    if (!spans.length) return s;
    let out = '', at = 0;
    for (const span of spans) { out += s.slice(at, span.from) + span.token; at = span.to; }
    return out + s.slice(at);
  }
  /**
   * Text coming into the field (a paste) with its tokens as `@Name`, each kept as a pick placed from `at`: a mention
   * copied from a document stays one. → the text to put in the field
   */
  adopt(text, at = 0) {
    let shift = 0;
    return String(text || '').replace(TOKEN_RE, (token, name, offset) => {
      if (!/\]\(/.test(token)) return token; // a mention by name alone stays as written
      const shown = `@${name}`;
      this.add(shown, token, at + offset - shift);
      shift += token.length - shown.length;
      return shown;
    });
  }
  /** The mention that ends at `caret` (`before`) or starts there → { from, to } or null (Backspace and Delete take it whole). */
  beside(text, caret, before) {
    return this.spans(text).find((span) => (before ? span.to === caret : span.from === caret)) || null;
  }
}

/* ------------------------------------------------------------------ the document's text keys, on a field */

// An edit of the field: what stands from `from` to `to` becomes `text`, then the selection is `sel` [start, end].
const edit = (from, to, text, sel) => ({ from, to, text, sel });
const lineStart = (value, at) => value.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (value, at) => { const n = value.indexOf('\n', at); return n < 0 ? value.length : n; };
// A line's marks, as model/doc.js parseLine reads a list row, a checkbox and a quote: its indent (two spaces a step),
// then `- `, `* `, `+ `, `1. `, `1) `, with `[ ] ` or `[x] ` after a bullet; or `> `.
const ROW_RE = /^( *)(?:([-*+])( \[[ xX]\])? |(\d+)([.)]) )/;
const QUOTE_RE = /^( *)> ?/;
const STEP = '  ', MOST = 8;

/** ⌘B and ⌘I (DocEditor wrap): `mark` on each side of the selection, which stays on the same characters. */
export function wrapEdit(value, a, b, mark) {
  return edit(a, b, mark + value.slice(a, b) + mark, [a + mark.length, b + mark.length]);
}

/**
 * Tab and Shift+Tab (DocEditor indent, 2026-11-21: "add support for indentation like hitting tab"): each line the
 * selection touches a step in (two spaces) or back, eight steps at most; a line that asks (@chat, @bart, …) is never set
 * in (model/doc.js insetLine). The selection stays on the same characters. → an edit, or null when nothing moves.
 */
export function indentEdit(value, a, b, dir) {
  const from = lineStart(value, a), to = lineEnd(value, Math.max(a, b - (b > a && value[b - 1] === '\n' ? 1 : 0)));
  const lines = value.slice(from, to).split('\n');
  let changed = false, shiftA = 0, shiftB = 0, at = from;
  const out = lines.map((line) => {
    const lead = /^ */.exec(line)[0].length;
    let next = line;
    if (dir > 0) { if (lead < STEP.length * MOST && !BART_RE.test(line.trimStart())) next = STEP + line; }
    else next = line.slice(Math.min(lead, STEP.length));
    const moved = next.length - line.length;
    if (moved) {
      changed = true;
      // the selection's ends keep their characters: a shift before them moves them, inside the indent clamps them
      const keep = (pos) => (pos < at ? 0 : pos >= at + lead ? moved : Math.max(moved, at - pos));
      shiftA += keep(a); shiftB += keep(b);
    }
    at += line.length + 1;
    return next;
  });
  if (!changed) return null;
  return edit(from, to, out.join('\n'), [Math.max(from, a + shiftA), Math.max(from, b + shiftB)]);
}

/**
 * Shift+Enter, the bar's new line, as Enter is in a document's list (DocEditor editorKey): on a list row it starts the
 * next row at the same depth (a number counts on, a checkbox comes unchecked); on an empty row it steps back a level,
 * or takes the mark away at the margin. A paragraph set in is not carried on (Enter's auto-indent in a document is its
 * own), nor a quote. → an edit, or null for the field's own new line.
 */
export function newLineEdit(value, a, b) {
  const from = lineStart(value, a), to = lineEnd(value, b), line = value.slice(from, lineEnd(value, a));
  const m = ROW_RE.exec(line);
  if (!m) return null;
  const [mark, lead, bullet, box, num, delim] = m;
  if (!line.slice(mark.length).trim() && b <= from + line.length) {
    if (lead.length >= STEP.length) return edit(from, from + line.length, line.slice(STEP.length), [a - STEP.length, a - STEP.length]);
    return edit(from, from + line.length, '', [from, from]);
  }
  if (a < from + mark.length) return null;
  const next = bullet ? `${lead}${bullet}${box ? ' [ ]' : ''} ` : `${lead}${Number(num) + 1}${delim} `;
  const text = `\n${next}`;
  return edit(a, Math.min(b, to), text, [a + text.length, a + text.length]);
}

/**
 * Backspace and Delete with nothing selected (DocEditor editorKey): right after a mention (or right before it), the
 * whole of it; at the start of a list row's text its mark, or a step when it is set in; at the start of a quote's text
 * its `> `; at the start of a paragraph set in, a step. → an edit, or null for the field's own.
 */
export function deleteEdit(value, caret, back, picks = null) {
  const mention = picks && picks.beside(value, caret, back);
  if (mention) return edit(mention.from, mention.to, '', [mention.from, mention.from]);
  if (!back) return null;
  const from = lineStart(value, caret), line = value.slice(from, lineEnd(value, caret));
  const row = ROW_RE.exec(line);
  if (row && caret === from + row[0].length) {
    if (row[1].length >= STEP.length) return edit(from, from + STEP.length, '', [caret - STEP.length, caret - STEP.length]);
    return edit(from, caret, '', [from, from]);
  }
  const quote = QUOTE_RE.exec(line);
  if (quote && quote[0].length > quote[1].length && caret === from + quote[0].length) return edit(from + quote[1].length, caret, '', [from + quote[1].length, from + quote[1].length]);
  const lead = /^ */.exec(line)[0].length;
  if (lead >= STEP.length && caret === from + lead && line.length > lead) return edit(from, from + STEP.length, '', [caret - STEP.length, caret - STEP.length]);
  return null;
}
