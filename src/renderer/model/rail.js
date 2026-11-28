// What the library searches (the sidebar's Search and Library, Add context's search) and the document's @ menu list
// (Claude Design "Canvas.dc.html" and "Add - Mention.dc.html", 2026-09-22). Pure: the rows come in, the lists go out; the
// screen does the adding. What the sidebar itself lists is model/sidebar.js's.

import { kindLabel, libraryFilter } from './kind.js';
import { findWorkspaces } from './nav.js';
import { letGo } from '../../shared/project-holds.cjs';
import { webName } from './web-name.js';

// A web address without its scheme (github.com, example.org/page), as the main process reads one (store/library.cjs).
const BARE_HOST = /^(?:www\.)?(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,24}(?::\d{1,5})?(?:[/?#]\S*)?$/i;
const FILE_NAME = /^[^./]+\.(?:md|markdown|txt|pdf|html?|png|jpe?g|gif|webp|svg|docx?|pptx?|xlsx?|csv|json|ya?ml|py|js|ts|ipynb|tex|bib|zip)$/i;

/** Something the library could add, by its spelling alone: a web address, an arXiv or DOI id, a git remote, a path from / or ~/. The main process decides for real. */
export function looksAddable(value) {
  const v = String(value || '').trim().replace(/^["'](.*)["']$/, '$1').trim();
  if (!v || /\s/.test(v)) return false;
  return /^https?:\/\/\S+\.\S*/i.test(v) || /^(arxiv:\s*)?\d{4}\.\d{4,5}(v\d+)?$/i.test(v) || /^(doi:\s*)?10\.\d{4,9}\/\S+$/i.test(v)
    || /^(?:ssh|git):\/\//i.test(v) || /^[\w.-]+@[\w.-]+:\S+/.test(v) || /^(~\/|\/|file:\/\/)\S/.test(v)
    || bareAddress(v);
}

const bareAddress = (v) => BARE_HOST.test(v) && !FILE_NAME.test(v);

/**
 * What is pasted into the add picker's "Upload URL or path" (the sidebar mockup, Hudson 2026-10-15: several at once):
 * split on commas, lines and spaces, each judged by its spelling → [{ text, ok, why, split }]. A path from ~/ or / whose
 * words are not all links or paths may be one name with spaces (a screenshot's has them): it is tried whole, and `split`
 * holds its words, judged, for when nothing is at it. The main process decides for real.
 */
export function parseSources(raw) {
  const shaped = (text) => looksAddable(text) || /^(~\/|\/)\S/.test(text);
  const judged = (text) => (shaped(text) ? { text, ok: true } : { text, ok: false, why: `"${text}" is not a link or a path` });
  const out = [];
  for (const chunk of String(raw || '').split(/[\n,]+/).map((one) => one.trim()).filter(Boolean)) {
    const pieces = chunk.split(/\s+/);
    if (pieces.length > 1 && /^(~\/|\/|file:\/\/)/.test(chunk) && !pieces.every(shaped)) out.push({ text: chunk, ok: true, split: pieces.map(judged) });
    else out.push(...pieces.map(judged));
  }
  return out;
}

/** What a row is searched by: its name, where it is, the words shown beside it, and its summary. */
const hay = (row) => [row.name, row.url || '', row.path || '', row.folder_path || '', kindLabel(row), row.summary || ''].join(' ').toLowerCase();

// What things say (MATH-29, 2026-10-05; since 2026-11-11 the main process's search, store/search.cjs): `bodies` is its
// answer for what was typed, { query, items, workspaces }, Maps of library id and workspace id → { order, field, fuzzy,
// snippet }, best first, over the whole library whichever project holds a row: its name with a typo, what is known about
// it, the person's highlights and notes on it, its text (a pdf's, a page's, a note's). Optional: without it, only what
// `hay` holds is matched. A row found only by the main process comes after every row found by `hay` (matchRank), in the
// main process's order, and looks the same.
const entries = (list) => new Map((Array.isArray(list) ? list : []).filter((hit) => hit && typeof hit.id === 'string').map((hit, order) => [hit.id, { order, field: hit.field || null, fuzzy: !!hit.fuzzy, snippet: hit.snippet || '' }]));
/** `bodies` from the main process's answer (store/search.cjs searchLibrary: { query, items: [...], workspaces: [...] }). */
export const hitMaps = (reply) => ({ query: String((reply && reply.query) || '').trim().toLowerCase(), items: entries(reply && reply.items), workspaces: entries(reply && reply.workspaces) });
/**
 * `bodies` when they answer `needle`: the answer for it, or, while the answer for what was typed since is on its way,
 * the one for what it goes on from ("beyond the" while "beyond the d" is asked), so the list does not empty and fill
 * again at each key; null otherwise.
 */
export function hitsFor(bodies, needle) {
  if (!bodies || !bodies.items) return null;
  const asked = typeof bodies.query === 'string' ? bodies.query : null;
  return asked != null && (asked === needle || (asked && needle.startsWith(asked))) ? bodies : null;
}
// The @ menu past a space (2026-11-11, Hudson: `@irene hau` and `@beyond the desk` found nothing): words no name holds
// used to close the menu at the first space (doc.js mentionAt), so a paper could never be reached by its author or its
// title's words. It stays open while the main process's search finds them in what is known about a thing or in the
// person's notes on it (its title and authors, its summary, a highlight, a note), for up to HOLD_WORDS words. Words found
// only in a thing's running text do not hold it: with a whole library's text behind it, most sentences typed after an @
// would, and Enter would then pick a row in place of ending the line.
const HOLD_WORDS = 5;
export function contentHolds(bodies, query) {
  const needle = String(query || '').trim().toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > HOLD_WORDS) return false;
  const hits = hitsFor(bodies, needle);
  if (!hits) return false;
  for (const hit of hits.items.values()) if (hit.field && hit.field !== 'body') return true;
  return false;
}
const said = (hits, kind, id) => !!(hits && hits[kind] && hits[kind].has(id));
const saidOrder = (hits, kind, id) => (said(hits, kind, id) ? hits[kind].get(id).order : Infinity);
// How well a row matches what is typed (MATH-59, 2026-10-06; by its words since 2026-11-22), best first, → { rank, some }:
//   0 its name starts with what is typed, 1 its name holds it, 2 its name holds every word in any order;
//   3 the main process's search found it by its name (a typo, an accent: `hits`, hitsFor);
//   4 where it is or its kind holds every word, 5 the rest of `hay` (its summary) does;
//   6 the search found it by what is known about it (a paper's title and authors);
//   7 its name holds some of the words (`some` of them, each of three letters or more, at a word's start), offered only
//     when no name holds them all (rankedHits);
//   8 the search found it only in the person's notes on it or its text; null, not at all.
// 2026-11-22, Hudson: "I have literally a document that says notes from meeting with Andy or something and it's not
// showing up ... And then I have to ask Bart to find it." What was typed was matched as one phrase, so `@andy meeting`
// never matched "Notes from meeting with Andy" by its name; it came, if at all, only from the main process's search,
// level with every row that search found by a typo in its text, and the open project's rows were put ahead of it.
const WORD_EDGE = '(?:^|[^\\p{L}\\p{N}])';
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Each word at the start of a word, as the main process's search reads them too: `meeting with a` is not in "Meeting
// with David" for the "a" in "David" (scripts/smoke-quote-mention.cjs).
const wordStarts = (words) => words.map((word) => new RegExp(WORD_EDGE + escapeRe(word), 'u'));
const wordEdges = (words) => wordStarts(words.filter((word) => word.length >= 3));
function matchRank(row, needle, hits, words = needle.split(/\s+/).filter(Boolean), edges = wordEdges(words), starts = wordStarts(words)) {
  const name = String(row.name || '').toLowerCase();
  const every = (text) => starts.length > 0 && starts.every((start) => start.test(text));
  const found = hits && hits.items ? hits.items.get(row.id) : null;
  if (name.startsWith(needle)) return { rank: 0 };
  if (name.includes(needle)) return { rank: 1 };
  if (every(name)) return { rank: 2 };
  if (found && found.field === 'name') return { rank: 3 };
  const place = [row.url || '', row.path || '', row.folder_path || '', kindLabel(row)].join(' ').toLowerCase();
  if (place.includes(needle) || every(place)) return { rank: 4 };
  const all = hay(row);
  if (all.includes(needle) || every(all)) return { rank: 5 };
  if (found && found.field === 'about') return { rank: 6 };
  if (words.length > 1) {
    const some = edges.filter((edge) => edge.test(name)).length;
    if (some) return { rank: 7, some };
  }
  return found ? { rank: 8 } : null;
}
const SAID_RANKS = new Set([3, 6, 8]);
/**
 * The rows that match `needle`, best first (matchRank) → [{ row, rank }]. Within a rank: the search's order where the
 * search found them; a name holding more of the words first, and one the search found too (every word, the rest in its
 * text) before one it did not; then, with `here` (a Set of library ids), what the open project holds (2026-10-16, a
 * tie-breaker only since 2026-11-22: a row of this project that barely matches no longer comes before one that does);
 * then the rows' own order.
 */
function rankedHits(rows, needle, bodies, here = null) {
  const hits = hitsFor(bodies, needle);
  const words = needle.split(/\s+/).filter(Boolean);
  const home = (row) => (here && here.has(row.id) ? 0 : 1);
  const edges = wordEdges(words), starts = wordStarts(words);
  const all = rows.map((row, i) => ({ row, i, ...(matchRank(row, needle, hits, words, edges, starts) || { rank: null }) }));
  // A name holding only some of the words is offered when no name holds them all: `@Meeting with A` narrows to "Meeting
  // with Amir" as it is typed, not to every "Meeting with …" too (scripts/smoke-quote-mention.cjs).
  // One of them the search found by every word (the rest in its text) stays, as what it says found it.
  const whole = all.some((hit) => hit.rank != null && hit.rank <= 3);
  if (whole) for (const hit of all) if (hit.rank === 7) hit.rank = said(hits, 'items', hit.row.id) ? 8 : null;
  return all.filter((hit) => hit.rank != null)
    .sort((a, b) => a.rank - b.rank
      || (SAID_RANKS.has(a.rank) ? saidOrder(hits, 'items', a.row.id) - saidOrder(hits, 'items', b.row.id) : 0)
      || (a.rank === 7 ? (said(hits, 'items', a.row.id) ? 0 : 1) - (said(hits, 'items', b.row.id) ? 0 : 1) || b.some - a.some : 0)
      || home(a.row) - home(b.row) || a.i - b.i);
}
const ranked = (rows, needle, bodies) => rankedHits(rows, needle, bodies).map((hit) => hit.row);

/**
 * The search field under the workspace's name (Canvas.dc.html `results`): it finds anything the library holds and brings
 * it into this workspace. Empty, it offers four things from the library that are not here yet; typed, every match in the
 * library (no cap; ranked as the @ menu is, by matchRank: names that start with the words first, what holds them only in
 * what it says last), what is here already included (`here`: picking one opens it). An address or a path is the one row the library has for it (`here` when it is on the
 * rail already) or a new one — that needs `found`, the main process's answer (library.lookupItem): undefined while it is
 * on its way; what things say plays no part there. Making a note or a nested workspace is the +'s job (2026-09-22).
 * Rows: { kind: 'item' | 'fresh', key, name, tag, row?, found? }; a tag that starts with "new" draws a +.
 */
export function searchRows({ query, library, inRail, found, bodies = null }) {
  const typed = String(query || '').trim();
  const item = (row) => ({ kind: 'item', key: row.id, row, name: row.name, tag: inRail(row.id) ? 'here' : kindLabel(row) });
  const answered = () => {
    if (!found || found.error) return null;
    if (found.row) return item(found.row);
    return found.found ? { kind: 'fresh', key: `fresh:${typed}`, found: found.found, name: found.found.name, tag: `new ${kindLabel(found.found)}` } : null;
  };
  // A bare address (anthropic.com) is still searched for as text first, then is the row the main process found for it.
  const bare = bareAddress(typed);
  if (looksAddable(typed) && !bare) { const one = answered(); return one ? [one] : []; }
  const needle = typed.toLowerCase();
  const hits = needle
    ? ranked(library, needle, bodies)
    : library.filter((row) => !inRail(row.id) && !row.tags.includes('note') && row.type !== 'image').slice(0, 4);
  const rows = hits.map(item);
  const one = bare ? answered() : null;
  return one && !rows.some((row) => row.key === one.key) ? [...rows, one] : rows;
}

/** How many rows the sidebar's Library panel lists before anything is typed. */
export const LIBRARY_RECENT = 40;
const edited = (row) => Date.parse(row.last_edited || row.created || '') || 0;

/**
 * The sidebar's Library panel (2026-10-09): `chip` (kind.js LIBRARY_CHIPS) narrows the library first, so it holds in both
 * modes. Nothing typed, the LIBRARY_RECENT last edited of what is left; typed, searchRows over only that, in its order. A
 * pasted link or path is searchRows' answer whatever the chip: it is not looked for in the library.
 */
export function libraryPanelRows({ query, library, chip = 'all', inRail, found, bodies = null }) {
  const things = (library || []).filter((row) => libraryFilter(row, chip));
  const typed = String(query || '').trim();
  if (!typed) return [...things].sort((a, b) => edited(b) - edited(a)).slice(0, LIBRARY_RECENT).map((row) => ({ kind: 'item', key: row.id, row, name: row.name, tag: inRail(row.id) ? 'here' : '' }));
  return searchRows({ query: typed, library: things, inRail, found, bodies });
}

/**
 * The notes let go of (MATH-58, 2026-10-06): trashed from a workspace (meta.json `removed`) and held by none of the
 * project's workspaces any more, neither in its context nor made in it (`notes`, the tree's, `workspaceId`) unless that
 * one threw it away too. The @ menu and the sidebar's search leave them out; the library keeps them, nothing is deleted,
 * and a mention already written still opens one. Only notes: a paper, a link or a file in no workspace is still found,
 * and so is a note never put in one (a post-it's +Note). `workspaces` is the tree's, nested. The rule is
 * shared/project-holds.cjs letGo, the one the catalog an agent is shown uses. → Set of library ids.
 */
export function letGoNotes({ workspaces = [], notes = [] }) {
  const all = [];
  const walk = (list) => { for (const workspace of list || []) { all.push(workspace); walk(workspace.children); } };
  walk(workspaces);
  return letGo(all, new Map((notes || []).map((note) => [note.id, note.workspaceId || null])));
}

const ATTACH_RECENT = 8; // what "Add from library" lists before anything is typed
const when = (row) => Date.parse(row.last_edited || row.created || '') || 0;

/**
 * "Add from library" in the Build panel (2026-09-27): what can be attached to a Build. Empty, the things written in last;
 * typed, everything whose name, place, kind or summary holds all the words, names that start with them first, then (with
 * `bodies`) what holds them only in what it says. Never an image (a Build is not given pictures) nor what is attached
 * already (`taken`, ids). Rows: { key, row, name, tag }.
 */
export function attachRows({ query, library, taken = [], inRail = () => false, bodies = null }) {
  const typed = String(query || '').trim().toLowerCase();
  const words = typed.split(/\s+/).filter(Boolean);
  const held = new Set(taken);
  const pool = library.filter((row) => row.type !== 'image' && !held.has(row.id));
  // Every word in the name, place or kind; after those, what the main process's search found (MATH-29; every word in the
  // row's name, what is known about it, the person's notes on it or its text, since 2026-11-11), in its order.
  const inHay = (row) => { const text = hay(row); return words.every((word) => text.includes(word)); };
  const hits = words.length ? pool.filter(inHay) : pool;
  const found = new Set(hits);
  const answer = words.length ? hitsFor(bodies, typed) : null;
  const saidRows = answer ? pool.filter((row) => !found.has(row) && said(answer, 'items', row.id)).sort((a, b) => saidOrder(answer, 'items', a.id) - saidOrder(answer, 'items', b.id)) : [];
  const starts = (row) => (words.length && String(row.name).toLowerCase().startsWith(words[0]) ? 0 : 1);
  const order = (rows) => [...rows].sort((a, b) => starts(a) - starts(b) || when(b) - when(a));
  const sorted = [...order(hits), ...saidRows];
  return (words.length ? sorted : sorted.slice(0, ATTACH_RECENT)).map((row) => ({ key: row.id, row, name: row.name, tag: inRail(row.id) ? 'here' : kindLabel(row) }));
}

// @bart is the router since 2026-10-12: it picks Chat, Brainstorm, Discover or Build for the line, then steps aside. A
// highlight's note still asks with @bart, and there it is the question-answering agent (PaperView).
export const BART_VERB = { kind: 'verb', verb: 'bart', key: 'verb:bart', name: 'Bart', glyph: 'chat', token: '@Bart ' };
// @chat (2026-10-12): the question-answering agent, which @bart was until the router took its name.
export const CHAT_VERB = { kind: 'verb', verb: 'chat', key: 'verb:chat', name: 'Chat', glyph: 'chat', token: '@Chat ' };
export const NOTE_VERB = { kind: 'verb', verb: 'note', key: 'verb:note', name: 'Note', glyph: 'note', token: '@Note ' };
// @brainstorm (2026-09-30; @orient folded in 2026-10-05): helps the person think something through. Until 2026-10-13 it
// asked a card at a time, toward a research question; since 2026-10-14 it is a conversation in prose, as Chat's is.
export const BRAINSTORM_VERB = { kind: 'verb', verb: 'brainstorm', key: 'verb:brainstorm', name: 'Brainstorm', glyph: 'chat', token: '@Brainstorm ' };
// @discover (2026-09-30): what to read about a problem, and where in it to look.
export const DISCOVER_VERB = { kind: 'verb', verb: 'discover', key: 'verb:discover', name: 'Discover', glyph: 'chat', token: '@Discover ' };
// @create (2026-10-13): makes a new file (a page, a chart, a document) and keeps it in the library; it never edits one.
export const CREATE_VERB = { kind: 'verb', verb: 'create', key: 'verb:create', name: 'Create', glyph: 'chat', token: '@Create ' };
const MAX_MENTIONS = 10;
const MAX_WORKSPACES = 6; // typed
const FIRST_WORKSPACES = 3; // before anything is typed

/**
 * The @ menu (Add - Mention.dc.html `menu`): Bart, Chat, Brainstorm, Discover, Create and Note first (Chat came on 2026-10-12, Create on 2026-10-13) (Task went on 2026-09-29;
 * Brainstorm and Discover came on 2026-09-30; Orient, of 2026-10-04, went into Brainstorm on 2026-10-05), matched from
 * their first letter; then the page open in the Browser, which the library may not hold yet (`page` { input, title }, `pageRow` its row or null); then the
 * project's other workspaces (2026-09-25; `workspaces` as model/nav.js flatWorkspaces gives them, the ones written in
 * last first, never `hereId`): three before anything is typed, else up to six whose names hold the words, then (with
 * `bodies`) whose documents hold what is typed; then up to ten things from the library, ranked before they are cut
 * (MATH-59, matchRank): names that start with what is typed, names that hold it, names that hold its words in any order,
 * where they are or their kind, their summary, names that hold some of the words, and last (with `bodies`) only what
 * they say. The whole library is offered, pictures included, whatever project holds a row; with `here`, what this
 * workspace holds first among rows that match as well (2026-10-16; 2026-11-22). Since 2026-11-22 a workspace found only
 * by its document comes after the library's rows found by their names, before those found only by what they say.
 */
export function mentionRows({ query, library, page, pageRow, workspaces = [], hereId = null, bodies = null, zotero = false, here = null }) {
  const needle = String(query || '').trim().toLowerCase();
  const verbs = [BART_VERB, CHAT_VERB, BRAINSTORM_VERB, DISCOVER_VERB, CREATE_VERB, NOTE_VERB].filter((verb) => !needle || verb.name.toLowerCase().startsWith(needle));
  // A picture is offered too (2026-10-17), but before anything is typed it comes after every other row, so the
  // pasted "Attachment n" rows do not fill the first ten; typed, it is ranked by its name like the rest.
  const pool = needle ? library : [...library.filter((row) => row.type !== 'image'), ...library.filter((row) => row.type === 'image')];
  // What this workspace holds (`here`, a Set of library ids) comes first (2026-10-16), then the rest of the library: a
  // note of another project, or a source no project holds, is offered as well. Since 2026-11-22 only among rows that
  // match as well (rankedHits): a row of this project found by a typo in its text no longer comes before a row of
  // another project whose name holds every word.
  const hits = needle ? hitsFor(bodies, needle) : null;
  const found = needle ? rankedHits(pool, needle, bodies, here) : pool.map((row) => ({ row, rank: null }));
  const ordered = !needle && here ? found.map((hit, i) => ({ ...hit, i, t: (here.has(hit.row.id) ? 0 : 1) + (hit.row.type === 'image' ? 4 : 0) })).sort((a, b) => a.t - b.t || a.i - b.i) : found;
  const byText = new Set(ordered.filter((hit) => hit.rank === 8).map((hit) => hit.row.id)); // found only by what they say
  let items = ordered.map((hit) => ({ kind: 'item', key: hit.row.id, row: hit.row, name: hit.row.name }));
  const out = [...verbs];
  const pageText = page ? `${page.title} ${page.input}`.toLowerCase() : '';
  if (page && page.title && (!needle || pageText.includes(needle) || needle.split(/\s+/).every((word) => pageText.includes(word)))) {
    if (pageRow) { out.push({ kind: 'item', key: pageRow.id, row: pageRow, name: pageRow.name, open: true }); items = items.filter((hit) => hit.key !== pageRow.id); }
    // A page with no title yet is called by its address's host and path, not the address (2026-10-17, model/web-name.js).
    else out.push({ kind: 'fresh', key: `page:${page.input}`, name: /^https?:\/\//i.test(page.input || '') ? webName(page.title, page.input) : mentionName(page.title), input: page.input, open: true });
  }
  const others = workspaces.filter((workspace) => workspace.id !== hereId);
  const named = needle ? findWorkspaces(others, needle) : [];
  // Found by their documents: in the search's order (what holds the words as typed before a typo, store/search.cjs).
  const byDocument = needle ? others.filter((workspace) => !named.includes(workspace) && said(hits, 'workspaces', workspace.id))
    .sort((a, b) => saidOrder(hits, 'workspaces', a.id) - saidOrder(hits, 'workspaces', b.id)) : [];
  const spaceRow = (workspace) => ({ kind: 'workspace', key: `ws:${workspace.id}`, id: workspace.id, name: workspace.name, above: workspace.above || [] });
  const spaces = needle ? [...named, ...byDocument].slice(0, MAX_WORKSPACES) : others.slice(0, FIRST_WORKSPACES);
  // The connected Zotero library (MATH-65 build 2): one row, opened like a library folder, before the library's own.
  const zoteroRow = zotero && (!needle || ZOTERO_ROW.name.toLowerCase().startsWith(needle)) ? [{ kind: 'item', key: ZOTERO_ROW.id, row: ZOTERO_ROW, name: ZOTERO_ROW.name }] : [];
  const shown = items.slice(0, MAX_MENTIONS);
  const byName = shown.filter((hit) => !byText.has(hit.key));
  const nameSpaces = spaces.filter((workspace) => !needle || named.includes(workspace)).map(spaceRow);
  const textSpaces = spaces.filter((workspace) => needle && !named.includes(workspace)).map(spaceRow);
  return [...out, ...nameSpaces, ...zoteroRow, ...byName, ...textSpaces, ...shown.filter((hit) => byText.has(hit.key))];
}

/* ------------------------------------------------------------ files in a folder (MATH-22) */

/**
 * The connected Zotero library in the @ menu (MATH-65 build 2): no library row, but opened as one of its folders is
 * (`@Zotero/` in the line), its collections then its items listed by main from the mirror (zotero-list). An item picked
 * is mentioned as `@[Title](zotero:<key>)` (model/doc.js zoteroMention); the library itself is not mentioned. Build 5:
 * its top is My Library and then each group by name, each opened the same way; a group's item is
 * `@[Title](zotero:g<groupID>:<key>)`.
 */
export const ZOTERO_ROW = Object.freeze({ id: 'zotero', type: 'folder', name: 'Zotero', zotero: true, tags: [] });
export const isZotero = (row) => !!row && row.zotero === true;
/** A library row the @ menu goes into rather than mentions: a folder on this Mac, a repository's clone included; Zotero. */
export const isBrowsable = (row) => !!row && (isZotero(row) || (row.type === 'folder' && !!row.folder_path));
/** The @ menu's row for a library folder: picked, it opens (MF-01). */
export const isFolderRow = (m) => !!m && m.kind === 'item' && isBrowsable(m.row);

/**
 * The @ menu inside a library folder (MF-01, MF-02). Before anything is typed: a row back up a level, "Mention this
 * folder" (the folder's own mention at its top, a subfolder's below it), then what the level holds, subfolders first.
 * Typed: what of it holds the words, the first one ready for Enter. Cut at MAX_MENTIONS, with a row saying how many more.
 * `browse` { row, rel }: the folder's library row and the path of the level inside it ('' at its top). `listing`: main's
 * answer for that level (store/folder-files.cjs listFolder), undefined while it is on its way, { error } when it could
 * not be read. Rows: { kind: 'back' | 'self' | 'entry' | 'note', key, name, … }; a 'note' row says something and is never
 * picked.
 */
export function folderRows({ browse, listing, query }) {
  const { row, rel = '' } = browse;
  const parts = rel ? rel.split('/') : [];
  const needle = String(query || '').trim().toLowerCase();
  const out = needle ? [] : [{ kind: 'back', key: 'back', name: parts.length ? parts[parts.length - 2] || row.name : 'All', hint: [row.name, ...parts].join(' / ') }];
  const say = (key, name) => [...out, { kind: 'note', key: `note:${key}`, name }];
  if (listing === undefined) return say('loading', 'Opening…');
  if (!listing || listing.error) return say('error', (listing && listing.error) || 'This folder could not be read');
  if (listing.missing) return say('missing', isZotero(row) ? 'This collection is no longer in Zotero' : rel ? 'This folder is no longer there' : 'This folder is not on this Mac any more');
  if (!needle && !isZotero(row)) {
    out.push(rel
      ? { kind: 'self', key: `self:${rel}`, name: 'Mention this folder', row, rel, entryName: parts[parts.length - 1], dir: true }
      : { kind: 'self', key: 'self', name: 'Mention this folder', row });
  }
  // A Zotero item is found by its authors and year too (`find`), and says them beside its title (`hint`).
  const hits = (listing.entries || []).filter((entry) => !needle || entry.name.toLowerCase().includes(needle) || (entry.find || '').includes(needle));
  for (const entry of hits.slice(0, MAX_MENTIONS)) out.push({ kind: 'entry', key: `entry:${entry.rel}`, name: entry.name, row, rel: entry.rel, dir: !!entry.dir, type: entry.type || null, ...(entry.zotero ? { zotero: entry.zotero, hint: entry.hint || '' } : {}) });
  // More than shown: those cut here, and (nothing typed) those main left out of a very large folder.
  const more = hits.length - Math.min(hits.length, MAX_MENTIONS) + (needle ? 0 : Math.max(0, (listing.total || 0) - (listing.entries || []).length));
  if (more > 0) out.push({ kind: 'note', key: 'note:more', name: `${more} more${needle ? '' : ': type to narrow'}` });
  else if (!hits.length) out.push({ kind: 'note', key: 'note:none', name: needle ? 'Nothing here by that name' : 'Nothing here to mention' });
  return out;
}
/** The row the keyboard starts on in a folder: its first file or subfolder, else "Mention this folder", else the first. */
export const firstPick = (rows) => { const at = rows.findIndex((m) => m.kind === 'entry'); return at >= 0 ? at : Math.max(0, rows.findIndex((m) => m.kind === 'self')); };
/**
 * A name the @ menu may have to cut, in two (MATH-22 follow-up): its start, which the row cuts with an ellipsis when it
 * runs out of room, and its end, the extension and the ten characters before it, always shown. Long names that start
 * the same ("_FutureHCI_26__The_Illusion…", "…-2.pdf") then still differ on screen. A short name is not split.
 */
export function nameParts(name) {
  const s = String(name || ''); if (s.length <= 24) return { head: s, tail: '' };
  const ext = (s.match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0], keep = Math.min(ext.length + 10, Math.floor(s.length / 2));
  return { head: s.slice(0, s.length - keep), tail: s.slice(s.length - keep) };
}
/** The path of the level above `rel` ('' at the folder's top), or null when `rel` is the top already. */
export const parentRel = (rel) => (rel ? rel.split('/').slice(0, -1).join('/') : null);

/** A row the line keeps as a word (Bart, Chat, Note, Brainstorm, Discover, Create) rather than a mention; an editor's own list names the agents by id. */
export const isVerbRow = (row) => !!row && (row.kind === 'verb' || row.id === 'bart' || row.id === 'chat' || row.id === 'brainstorm' || row.id === 'discover' || row.id === 'create');
/** The @ menu of a follow-up field (2026-10-02): the field already asks its thread's agent, so only what can be mentioned. */
export const fieldRows = (rows) => rows.filter((row) => row && !isVerbRow(row));

/** A name a mention can carry: `@[…]` ends at the first `]` and stays on one line. */
export const mentionName = (value) => String(value || '').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Untitled page';

// Which rows a document mentions: shared/mentions.cjs, the grammar main reads them by too.
export { mentionedIds } from '../../shared/mentions.cjs';

/**
 * What an edit of a workspace's document does to its links (MATH-57), from the ids mentioned `before` and `after` it:
 * an item the @ menu linked (`picked`) whose last mention went is unlinked; one this window unlinked that way (`dropped`)
 * whose mention came back, by ⌘Z or typed again, is linked again. An item linked from the sidebar, or still mentioned,
 * is left alone. → { unlink, relink }, ids. Main runs the two in the order asked, so a quick ⌘Z after a delete ends linked.
 */
export function pickedChanges({ before, after, picked = [], dropped = new Set() }) {
  const unlink = [...before].filter((id) => !after.has(id) && picked.includes(id));
  const relink = [...after].filter((id) => !before.has(id) && dropped.has(id));
  return { unlink, relink };
}
