'use strict';

// Search over what things say (2026-11-11). Hudson: "it is not searching the actual content of the pdf or website or
// anything, just the file name. For example, I tried searching 'irene hau' and 'beyond the desk' for
// arxiv.org/abs/2603.19504 and nothing came up, even though this was in my library and I had annotations."
//
// What had been there (MATH-29, 2026-10-05): when a search or the @ menu opened, the main process sent the renderer the
// whole text of the pdfs and md files *the open project holds* (library.bodiesForProject), and the renderer looked for
// what was typed as one substring. So a paper the project did not hold was found by its name alone (the arXiv paper was
// held by two projects; Hudson searched from a third), a page known by its address, an html copy and every highlight,
// note and answer were never read, a phrase had to be typed exactly as printed ("irene hau" is not "Irene Hou"), and
// megabytes crossed IPC each time.
//
// Now every row of the library has one Postgres full-text document (library_search, db.cjs), built here in the main
// process and kept current by stamps, and one query answers every surface (the sidebar's search, its Library panel, the
// all-projects screen, the @ menu, "Add from library"):
//   - the document's fields, by weight: A its name; B what is known about it (address, summary, source, place, date, and
//     for a pdf, a page or an html copy the start of its text, where a paper prints its title and authors); C the
//     person's highlights, notes and @bart answers on it (its ink, wherever library.inkFileOf finds it); D its text (a
//     pdf's and a page's as library_text keeps them, an md's, an html's or a data file's read from disk);
//   - every word typed must be in the document, as the start of a word there ("desk" finds "desktop"), or, for a word of
//     letters only, as a word one typo away (two for six letters or more): Elasticsearch's AUTO fuzziness, the edit
//     distance a person's typing errors mostly fall within (Damerau 1964: ~80% are one insertion, deletion, substitution
//     or transposition). Looked up in the words the documents hold (ts_stat), never guessed;
//   - best first: the words as typed and next to each other, then next to each other with a typo, then as typed
//     anywhere, then with a typo anywhere; within each, the row whose name holds them all, then what is known about it,
//     then the person's notes, then its text; then Postgres's own ts_rank. A typo anywhere (not inside the phrase) is a
//     guess, so those rows come only when the words as typed found fewer than TYPO_FLOOR rows. Since 2026-11-22 a row
//     whose name holds every word as typed, in any order, comes before all of these; a typed word the library holds is
//     not read as a typo of a far commoner one (typoVariants); and a word's stem counts as a typo of it (stemsOf).
// Each hit says which field it was found by and the stretch of it around the words (`snippet`), for whoever wants to
// show it; the renderer's rows look the same as before (no new subtext, Hudson's standing rule).

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { htmlText } = require('../connect/gmail.cjs');
const { readHtmlMeta } = require('./page-meta.cjs');
const projects = require('./projects.cjs');
const library = require('./library.cjs');

// Bump when what goes into a document changes: every row is built again at the next pass.
const INDEX_VERSION = 1;
const MAX_NAME = 1000;
const MAX_ABOUT = 20_000;
const MAX_NOTES = 200_000;
const MAX_BODY = 500_000; // as library.MAX_BODY_CHARS: what search read of a thing before
const MAX_BODY_BYTES = MAX_BODY * 4;
const HEAD_CHARS = 600; // the start of a paper's or a page's text, read as what is known about it (its title, its authors)
const MAX_HITS = 200;
const SNIPPETS = 24; // hits given a snippet; the rest only their field
const TYPO_FLOOR = 10; // fewer rows than this with the words as typed: rows with a typo anywhere are added after them
const MAX_WORDS = 12;
const MAX_VARIANTS = 40; // typo variants of one word
const STALE_MS = 60_000; // a search this long after the last pass looks again even when nothing said it changed (an md edited outside)
const WAIT_MS = 400; // and waits at most this long for them
const BATCH = 8; // kept texts read at once while building

// Types whose text is a file on disk, read as it is; html is read for its words, not its markup.
const FILE_BODIES = new Set(['md', 'csv', 'tsv', 'json', 'jsonl']);
// Types whose text is kept in library_text (a pdf's by the sweep, a page's by context/page-texts.cjs or by Chat).
const KEPT_BODIES = new Set(['pdf', 'website']);
// Types whose text starts with what a reader would call what it is: a paper's title and authors, a page's heading.
const HEADED = new Set(['pdf', 'website', 'html']);

/* ------------------------------------------------------------------ words */

/**
 * Text as it is indexed and as a query is read: lowercase, without accents (NFKD, combining marks dropped: "Hôu" is
 * "hou"), ligatures spelled out ("ﬁ" is "fi"), curly quotes and dashes made plain, no NUL. Length is kept for most text.
 */
function fold(text) {
  return String(text == null ? '' : text)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\u0000/g, '');
}

/** How many edits a typed word may be from a word the library holds (Elasticsearch AUTO:3,6): none under 3 letters. */
const editsFor = (word) => (word.length < 3 ? 0 : word.length < 6 ? 1 : 2);

/**
 * Optimal string alignment distance (Damerau–Levenshtein without re-editing a transposed pair) between `a` and `b`, or
 * `max + 1` as soon as it is known to be more than `max`.
 */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = null;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, before[j - 2] + 1);
      current.push(value);
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    before = previous;
    previous = current;
  }
  return previous[b.length];
}

/**
 * The words the documents hold one typo from `word` (editsFor): closest first, then the most common.
 * 2026-11-22, Hudson: "I have literally a document that says notes from meeting with Andy or something and it's not
 * showing up". `@andy meeting` listed a dozen unrelated things: "and" is one letter from "andy", and "setting", "seeing"
 * and "feeling" two from "meeting", so nearly every text in the library held the pair "and setting" or the like, and it
 * outranked the note. A word the documents hold as typed was most likely typed as meant. So when `word` is itself one of
 * the documents' words, a variant many times more common than it (COMMONER) is left out: a misprint of it ("lanterm"
 * for "lantern") is kept, the common word it is a letter from ("and" for "andy") is not. The counts are occurrences
 * (ts_stat's nentry), so a variant written twice in one row still counts as rare.
 */
const COMMONER = 4;
// `typing` (2026-11-22): the last word of what is typed may be a word not finished, with a typo in what there is of it
// ("meetn", on the way to "meetng"): the words that start one typo from it are added too, the first letter as typed
// (Elasticsearch's fuzzy prefix_length 1, which keeps it cheap and the guesses few). Without it the @ menu, which
// stays open past a space only while the search finds something, closed at "andy meetn" and stayed closed.
const PREFIX_MIN = 4;
function typoVariants(word, terms, { typing = false } = {}) {
  const max = editsFor(word);
  if (!max || !/^\p{L}+$/u.test(word) || !terms) return [];
  const held = (terms.get(word.length) || []).find((term) => term.word === word);
  const ceiling = held ? held.count * COMMONER : Infinity;
  const out = [];
  for (let length = Math.max(3, word.length - max); length <= word.length + max; length += 1) {
    for (const term of terms.get(length) || []) {
      if (term.word === word || term.word.startsWith(word)) continue; // the word itself, and what it starts, match already
      if (term.count > ceiling) continue;
      const distance = editDistance(word, term.word, max);
      if (distance <= max) out.push({ word: term.word, distance, count: term.count });
    }
  }
  if (typing && word.length >= PREFIX_MIN) {
    const taken = new Set(out.map((v) => v.word));
    for (const [length, list] of terms) {
      if (length <= word.length) continue;
      for (const term of list) {
        if (term.word[0] !== word[0] || term.word.startsWith(word) || taken.has(term.word) || term.count > ceiling) continue;
        const distance = editDistance(word, term.word.slice(0, word.length), 1);
        if (distance <= 1) { out.push({ word: term.word, distance: distance + 1, count: term.count }); taken.add(term.word); }
      }
    }
  }
  return out.sort((a, b) => a.distance - b.distance || b.count - a.count || (a.word < b.word ? -1 : 1)).slice(0, MAX_VARIANTS).map((v) => v.word);
}

// A lexeme in a tsquery's text: quoted, its quotes doubled and its backslashes escaped (read by tsquery's own input,
// `$1::tsquery`, so nothing is parsed or normalized again).
const lit = (word) => `'${word.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
// Parts of a word the parser also gives whole (a hyphenated word, an address): the query keeps the parts, which the
// document holds too, so a word typed halfway still matches.
const WHOLE_ALIASES = new Set(['asciihword', 'hword', 'numhword', 'url']);

/**
 * One typed word as a tsquery group: the word as the start of a word, its stem as the start of one, or one of its typo
 * variants; `weight` restricts it to a field. `typos: false` is the word as typed alone.
 */
function group({ word, variants, stems = [] }, { weight = '', typos = true } = {}) {
  const parts = [`${lit(word)}:*${weight}`, ...(typos ? stems : []).map((s) => `${lit(s)}:*${weight}`), ...(typos ? variants : []).map((v) => `${lit(v)}${weight ? `:${weight}` : ''}`)];
  return parts.length === 1 ? parts[0] : `(${parts.join(' | ')})`;
}

/** A JS pattern that finds one typed word in folded text: the start of a word, its stem's start, or a whole typo variant. */
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function wordPattern({ word, variants, stems = [] }) {
  return `(?:${[word, ...stems].map(escapeRe).join('|')}${variants.length ? `|${variants.map((v) => `${escapeRe(v)}(?![\\p{L}\\p{N}])`).join('|')}` : ''})`;
}

// A typed word's stem (2026-11-22): "meeting" finds "meet" and "meets", "notes" finds "note". The documents keep their
// words unstemmed ('simple'), so the stem is matched as the start of a word, and only when it is the start of the typed
// word and four letters or more ("running" is not widened to "run", which would find "rune"). Postgres's english_stem
// (Porter's Snowball stemmer). It counts as a typo does: a row found by the word as typed ranks above it.
const MIN_STEM = 4;
async function stemsOf(ctx, words) {
  if (typeof ctx.libraryDb.query !== 'function') return new Map();
  try {
    const rows = await ctx.libraryDb.query("select w, ts_lexize('english_stem', w) as s from unnest($1::text[]) w", [words]);
    const out = new Map();
    for (const row of rows) {
      const stems = (Array.isArray(row.s) ? row.s : []).filter((stem) => typeof stem === 'string' && stem.length >= MIN_STEM && stem.length < row.w.length && row.w.startsWith(stem));
      if (stems.length) out.set(row.w, stems);
    }
    return out;
  } catch { return new Map(); }
}
const START = '(?<![\\p{L}\\p{N}])';

/* --------------------------------------------------------- what a row says */

const inside = (file, dir) => file === dir || file.startsWith(dir + path.sep);
const roots = (ctx) => [ctx.homeDir, ctx.dataRoot].filter(Boolean).map((dir) => { try { return fs.realpathSync(dir); } catch { return null; } }).filter(Boolean);

/** A row's file, by its real path, when it is inside the home folder or the data root (as the peek reads it); else null. */
function readable(ctx, file) {
  if (!file) return null;
  let real;
  try { real = fs.realpathSync(file); } catch { return null; }
  return roots(ctx).some((dir) => inside(real, dir)) ? real : null;
}

/** The start of a file as text, at most MAX_BODY characters; '' when it cannot be read. */
function readText(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return '';
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_BODY_BYTES));
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString('utf8').slice(0, MAX_BODY);
  } catch {
    return '';
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}

const stampOfFile = (file) => { try { const stat = fs.statSync(file); return `${stat.mtimeMs}:${stat.size}`; } catch { return ''; } };
// A markdown link's address (an @bart answer's citation, a link htmlText kept) is not what anyone searches a thing by.
const dropLinkTargets = (text) => String(text || '').replace(/\]\((?:[^()\s]|\([^()\s]*\))*\)/g, ']');

/** The words of a page's meta tags a reader would search it by: its authors (citation_author, author) and site. */
function htmlAbout(html) {
  const meta = readHtmlMeta(html);
  const authors = [];
  for (const tag of String(html || '').slice(0, 300_000).match(/<meta\b[^>]*>/gi) || []) {
    if (!/\b(?:name|property)\s*=\s*["'](?:citation_author|author|article:author|dc\.creator|og:site_name|citation_title)["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (content) authors.push(content[1] ?? content[2]);
  }
  return [meta.title, meta.description, ...authors].filter(Boolean).join('\n');
}

/**
 * The person's highlights on a thing, as text: each mark's quote (a pdf's `text`, a web page's `quote.exact`), its note,
 * a box's text, and every question asked of it with its answer (src/shared/mark-answers.cjs); pdf pages and the web list
 * alike. Answers keep their words, not their citations' addresses.
 */
function inkWords(ink) {
  if (!ink || typeof ink !== 'object' || Array.isArray(ink)) return '';
  const out = [];
  const take = (value) => { if (typeof value === 'string' && value.trim()) out.push(value.trim()); };
  for (const list of Object.values(ink)) {
    if (!Array.isArray(list)) continue;
    for (const mark of list) {
      if (!mark || typeof mark !== 'object') continue;
      take(mark.text);
      if (mark.quote && typeof mark.quote === 'object') take(mark.quote.exact); else take(mark.quote);
      take(mark.note);
      for (const ask of Array.isArray(mark.asks) ? mark.asks : []) if (ask && typeof ask === 'object') { take(ask.question); take(ask.answer); }
    }
  }
  return dropLinkTargets(out.join('\n')).slice(0, MAX_NOTES);
}

/** Where row's ink is (library.inkFileOf) and what it was when read: { file, stamp }; file null when it has none. */
function inkOf(ctx, row) {
  let file = null;
  try { file = library.inkFileOf(ctx, row); } catch { file = null; }
  return { file, stamp: file ? stampOfFile(file) : '' };
}

/** Where a row's text comes from: 'kept' (library_text), a file to read, or nowhere. */
function bodySource(ctx, row) {
  if (KEPT_BODIES.has(row.type)) return { kind: 'kept' };
  if ((FILE_BODIES.has(row.type) || row.type === 'html') && row.path) {
    const file = readable(ctx, row.path);
    return file ? { kind: 'file', file } : { kind: 'none' };
  }
  return { kind: 'none' };
}

/**
 * What a row's document was built from, as one short string: the row's own words, its ink file's time and size, and its
 * text's (library_text's time for a kept one, the file's time and size for one on disk). Cheap: no file is read.
 */
function stampOf(ctx, row, keptStamps) {
  const ink = inkOf(ctx, row);
  const source = bodySource(ctx, row);
  const body = source.kind === 'kept' ? String(keptStamps.has(row.id) ? keptStamps.get(row.id) : '') : source.kind === 'file' ? `${source.file}@${stampOfFile(source.file)}` : '';
  const parts = [INDEX_VERSION, row.name, row.type, row.url, row.origin_url, row.summary, row.source, row.category, row.place, row.item_date, row.path, ink.file, ink.stamp, body];
  return { stamp: createHash('sha1').update(JSON.stringify(parts)).digest('hex'), ink, source };
}

/** A row's fields as they are indexed, folded: { name, about, notes, body }. `kept` is its library_text, when it has one. */
function fieldsOf(row, { ink, source, kept = '' }) {
  let body = '';
  let head = '';
  if (source.kind === 'kept') body = kept || '';
  else if (source.kind === 'file') {
    const text = readText(source.file);
    if (row.type === 'html') { head = htmlAbout(text); body = htmlText(text); } else body = text;
  }
  if (row.type === 'website' || row.type === 'html') body = dropLinkTargets(body);
  if (HEADED.has(row.type)) head = [head, body.slice(0, HEAD_CHARS)].filter(Boolean).join('\n');
  let notes = '';
  if (ink.file) { try { notes = inkWords(JSON.parse(fs.readFileSync(ink.file, 'utf8'))); } catch { notes = ''; } }
  const about = [row.url, row.origin_url, row.summary, row.source, row.category, row.place, row.item_date, head].filter(Boolean).join('\n');
  return {
    name: fold(String(row.name || '').slice(0, MAX_NAME)),
    about: fold(about.slice(0, MAX_ABOUT)),
    notes: fold(notes),
    body: fold(body.slice(0, MAX_BODY)),
  };
}

/* ------------------------------------------------------------- the index */

// One state per library (a data root): the pass under way, when the last one ended, the words the documents hold.
const states = new Map();
function stateOf(ctx) {
  let state = states.get(ctx.dataRoot);
  if (!state || state.db !== ctx.libraryDb) {
    state = { db: ctx.libraryDb, running: null, since: 0, again: false, lastPass: 0, seen: null, terms: null, termsStale: true, loadingTerms: null, docs: new Map() };
    states.set(ctx.dataRoot, state);
  }
  return state;
}

const dirStamp = (dir) => { try { return String(fs.statSync(dir).mtimeMs); } catch { return ''; } };
/**
 * What says a document may be out of date, cheaply: how many writes the library's rows and kept texts have had (db.cjs
 * counted) and when the ink folders last had a file written into them (ink is written whole and renamed into place,
 * library.cjs writeJson, which changes its folder's time).
 */
function generation(ctx) {
  const ink = path.join(ctx.dataRoot, 'annotations');
  return `${typeof ctx.libraryDb.writes === 'function' ? ctx.libraryDb.writes() : ''}|${dirStamp(ink)}|${dirStamp(path.join(ink, 'pages'))}`;
}

/**
 * One pass over the library: every row whose stamp differs from its document's (new, changed, never indexed, or built
 * by an older INDEX_VERSION) is built again, newest edited first, so what was touched last is findable first. Rows that
 * are gone lose theirs with them (on delete cascade). → { checked, indexed, failed }
 */
async function indexOnce(ctx, { log = () => {} } = {}) {
  const db = ctx.libraryDb;
  stateOf(ctx).seen = generation(ctx); // a write from here on is seen by the next search
  const rows = (await db.list()).sort((a, b) => String(b.last_edited || '').localeCompare(String(a.last_edited || '')));
  const kept = await db.textStamps();
  const built = await db.searchStamps();
  const due = [];
  for (const row of rows) {
    const at = stampOf(ctx, row, kept);
    if (built.get(row.id) !== at.stamp) due.push({ row, ...at });
  }
  const report = { checked: rows.length, indexed: 0, failed: 0 };
  for (let i = 0; i < due.length; i += BATCH) {
    const batch = due.slice(i, i + BATCH);
    const ids = batch.filter((one) => one.source.kind === 'kept' && kept.has(one.row.id)).map((one) => one.row.id);
    const texts = ids.length ? await db.textsFor(ids, MAX_BODY) : new Map();
    for (const one of batch) {
      try {
        if (await db.setSearchDoc(one.row.id, fieldsOf(one.row, { ink: one.ink, source: one.source, kept: texts.get(one.row.id) || '' }), one.stamp)) report.indexed += 1;
      } catch (error) {
        report.failed += 1;
        log(`search index ${one.row.id}: ${String((error && error.message) || error).slice(0, 200)}`);
      }
    }
  }
  return report;
}

/**
 * Brings the library's documents up to date (indexOnce), one pass at a time per library; asked while one runs, one
 * more follows it (as web-pdfs.cjs checkWebPdfs does), since that one may have read the library before the change.
 */
function refreshIndex(ctx, { log = () => {} } = {}) {
  const state = stateOf(ctx);
  if (state.running) { state.again = true; return state.running; }
  state.since = Date.now();
  state.running = (async () => {
    let total = { checked: 0, indexed: 0, failed: 0 };
    do {
      state.again = false;
      const report = await indexOnce(ctx, { log });
      total = { checked: report.checked, indexed: total.indexed + report.indexed, failed: total.failed + report.failed };
      if (report.indexed) state.termsStale = true;
    } while (state.again);
    return total;
  })().finally(() => { state.running = null; state.lastPass = Date.now(); });
  return state.running;
}

/**
 * Before a search: when something was written since the last pass (generation), or that pass is a minute old, a pass
 * runs and is waited for briefly (WAIT_MS: a row just added or a note just made is found). A long pass under way (the
 * first build after an upgrade) is never waited for: what is built so far answers.
 */
async function freshEnough(ctx, log) {
  const state = stateOf(ctx);
  const changed = generation(ctx) !== state.seen || Date.now() - state.lastPass >= STALE_MS;
  if (!changed && !state.running) return;
  const pass = changed ? refreshIndex(ctx, { log }) : state.running;
  if (Date.now() - state.since > WAIT_MS) return;
  await Promise.race([pass.catch(() => {}), delay(WAIT_MS)]);
}
const delay = (ms) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); if (timer.unref) timer.unref(); });

/**
 * The words the documents hold, by length (for typoVariants): read once, and again after a pass changed something. A
 * search waits for that (`wait`, at most WAIT_MS: a word just added can be found with a typo); the indexer does not.
 */
async function termsOf(ctx, { wait = false } = {}) {
  const state = stateOf(ctx);
  const load = () => {
    if (!state.loadingTerms) {
      state.termsStale = false;
      state.loadingTerms = ctx.libraryDb.searchTerms().then((list) => {
        const byLength = new Map();
        for (const term of list) { if (!byLength.has(term.word.length)) byLength.set(term.word.length, []); byLength.get(term.word.length).push(term); }
        state.terms = byLength;
        return byLength;
      }).finally(() => { state.loadingTerms = null; });
    }
    return state.loadingTerms;
  };
  if (!state.terms) return load().catch(() => null);
  if (state.termsStale || state.loadingTerms) {
    const loading = load().catch(() => null);
    if (wait) await Promise.race([loading, delay(WAIT_MS)]);
  }
  return state.terms;
}

/* ------------------------------------------------------------- the query */

/** What is typed as words the documents can hold: the parser's, in order, each with its typo variants. */
async function readQuery(ctx, query) {
  const folded = fold(query).replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!folded) return [];
  const tokens = await ctx.libraryDb.searchTokens(folded);
  const words = [];
  for (const token of tokens) {
    if (WHOLE_ALIASES.has(token.alias)) continue;
    for (const lexeme of token.lexemes) if (lexeme) words.push(lexeme);
  }
  const unique = words.slice(0, MAX_WORDS);
  if (!unique.length) return [];
  const terms = unique.some((word) => editsFor(word) > 0 && /^\p{L}+$/u.test(word)) ? await termsOf(ctx, { wait: true }) : null;
  const stems = await stemsOf(ctx, unique.filter((word) => /^\p{L}+$/u.test(word) && word.length > MIN_STEM));
  return unique.map((word, i) => ({ word, variants: typoVariants(word, terms, { typing: i === unique.length - 1 }), stems: stems.get(word) || [] }));
}

/** The stretch of `text` around the first place `pattern` matches it: about 160 characters, its spaces collapsed. */
function around(text, pattern) {
  const source = String(text || '');
  if (!source) return '';
  const folded = fold(source);
  const match = new RegExp(pattern, 'u').exec(folded);
  const at = match ? match.index : 0;
  const same = folded.length === source.length; // folding kept every character where it was: the original reads better
  const from = Math.max(0, at - 60);
  const piece = (same ? source : folded).slice(from, at + 100).replace(/\s+/g, ' ').trim();
  return piece ? `${from > 0 ? '…' : ''}${piece}${at + 100 < source.length ? '…' : ''}` : '';
}

/** A Postgres regular expression (ARE) for where the first typed word is in kept text: the start of a word, any case. */
function keptPattern(words) {
  const first = words[0];
  const alternatives = [first.word, ...(first.stems || []), ...first.variants].map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return `(?i)\\m(?:${alternatives.join('|')})`;
}

/** A stretch db.textAround cut, as a snippet: its spaces collapsed, and an ellipsis where there is more. */
const asSnippet = (near) => { const piece = near.text.replace(/\s+/g, ' ').trim(); return piece ? `${near.before ? '…' : ''}${piece}${near.after ? '…' : ''}` : ''; };

const FIELDS = ['name', 'about', 'notes', 'body'];

/** Snippets for `hits` (the first SNIPPETS of them), from the field each was found by. */
async function snippetsFor(ctx, hits, words, rowsById) {
  const firstPattern = START + wordPattern(words[0]);
  const top = hits.slice(0, SNIPPETS);
  const first = new RegExp(firstPattern, 'u');
  // What is known about a row that is its own (the rest of `about` is the start of its text: found there, below).
  const own = (row) => [row.summary, row.url, row.origin_url, row.place, row.source, row.item_date].filter(Boolean).join(' · ');
  const fromText = (hit) => { const row = rowsById.get(hit.id); return !!row && (hit.field === 'body' || (hit.field === 'about' && !first.test(fold(own(row))))); };
  const keptIds = top.filter((hit) => fromText(hit) && KEPT_BODIES.has(rowsById.get(hit.id).type)).map((hit) => hit.id);
  const near = keptIds.length ? await ctx.libraryDb.textAround(keptIds, keptPattern(words)).catch(() => new Map()) : new Map();
  for (const hit of top) {
    const row = rowsById.get(hit.id);
    if (!row) continue;
    if (hit.field === 'name') hit.snippet = row.name;
    else if (hit.field === 'about' && !fromText(hit)) hit.snippet = around(own(row), firstPattern);
    else if (hit.field === 'notes') { const ink = inkOf(ctx, row); try { hit.snippet = ink.file ? around(inkWords(JSON.parse(fs.readFileSync(ink.file, 'utf8'))), firstPattern) : ''; } catch { hit.snippet = ''; } }
    else if (near.has(hit.id)) hit.snippet = asSnippet(near.get(hit.id));
    else {
      const source = bodySource(ctx, row);
      const text = source.kind === 'file' ? readText(source.file) : '';
      hit.snippet = around(row.type === 'html' ? htmlText(text) : text, firstPattern);
    }
  }
}

// A workspace's document (workspace.md), folded, kept while its file has not changed.
function workspaceText(state, file) {
  const stamp = stampOfFile(file);
  const known = state.docs.get(file);
  if (known && known.stamp === stamp) return known;
  const text = stamp ? readText(file) : '';
  const entry = { stamp, text, folded: fold(text) };
  state.docs.set(file, entry);
  return entry;
}

/**
 * The project's workspaces whose documents hold every typed word (as the library's documents are matched), in tree
 * order; those that hold them as typed before those found only by a typo or a stem (2026-11-22: with "and" taken for
 * "andy", every document was found, ahead of the library's rows).
 */
function workspaceHits(ctx, projectId, words) {
  let project;
  try { project = projects.findProject(ctx, projectId); } catch { return []; }
  const state = stateOf(ctx);
  const patterns = words.map((w) => new RegExp(START + wordPattern(w), 'u'));
  const typed = words.map((w) => new RegExp(START + escapeRe(w.word), 'u'));
  const exact = [];
  const near = [];
  for (const workspace of projects.flattenWorkspaces(project.dir)) {
    const doc = workspaceText(state, path.join(project.dir, workspace.path, 'workspace.md'));
    if (!doc.folded || !patterns.every((pattern) => pattern.test(doc.folded))) continue;
    (typed.every((pattern) => pattern.test(doc.folded)) ? exact : near).push({ id: workspace.id, snippet: around(doc.text, patterns[0].source) });
  }
  return [...exact, ...near];
}

/**
 * Search: what `query` finds in the library, best first (see the top of this file), at most MAX_HITS:
 * { query, items: [{ id, field: 'name' | 'about' | 'notes' | 'body', fuzzy, snippet }], workspaces: [{ id, snippet }] }.
 * `projectId`: that project's workspaces are searched too, by their documents. Every row of the library is searched,
 * whichever project holds it; the caller says which are here.
 */
async function searchLibrary(ctx, query, { projectId = null, limit = MAX_HITS, log = () => {} } = {}) {
  const typed = String(query == null ? '' : query);
  const empty = { query: typed, items: [], workspaces: [] };
  if (!typed.trim()) return empty;
  await freshEnough(ctx, log);
  const words = await readQuery(ctx, typed);
  if (!words.length) return empty;
  const join = (parts, by) => parts.join(by);
  const plain = { typos: false };
  const any = join(words.map((w) => group(w)), ' & ');
  const exact = join(words.map((w) => group(w, plain)), ' & ');
  const tiers = ['A', 'B', 'C'].map((weight) => join(words.map((w) => group(w, { weight })), ' & '));
  const several = words.length > 1;
  const found = await ctx.libraryDb.searchDocs({
    any, exact, tiers,
    phrase: several ? join(words.map((w) => group(w)), ' <-> ') : null,
    exactPhrase: several ? join(words.map((w) => group(w, plain)), ' <-> ') : null,
  });
  const klass = (hit) => (several ? (hit.exactPhrase ? 0 : hit.phrase ? 1 : hit.exact ? 2 : 3) : (hit.exact ? 0 : 3));
  // A row whose name holds every word as typed, in any order, comes before all else (2026-11-22: "Notes from meeting
  // with Andy" for `andy meeting` came after every text that held the words side by side with a typo).
  const inName = join(words.map((w) => group(w, { weight: 'A', typos: false })), ' & ');
  const named = several ? new Set((await ctx.libraryDb.searchDocs({ any: inName, exact: inName, tiers: [inName, inName, inName] })).map((hit) => hit.id)) : new Set();
  const first = (hit) => (named.has(hit.id) ? 0 : 1);
  found.sort((a, b) => first(a) - first(b) || klass(a) - klass(b) || a.tier - b.tier || b.score - a.score || (a.id < b.id ? -1 : 1));
  // A typo anywhere is a guess, and a list that is not ranked (the all-projects screen) or a long one (the Library panel)
  // would hold every word one letter from what was typed. So those rows come only when the words as typed found few
  // (TYPO_FLOOR); a typo inside the phrase as typed ("irene hau", next to each other) always counts.
  const asTyped = found.filter((hit) => klass(hit) !== 3).length;
  const kept = asTyped >= TYPO_FLOOR ? found.filter((hit) => klass(hit) !== 3) : found;
  const hits = kept.slice(0, Math.max(0, Math.min(limit, MAX_HITS))).map((hit) => ({ id: hit.id, field: FIELDS[hit.tier], fuzzy: !hit.exact, snippet: '' }));
  if (hits.length) {
    const rowsById = new Map((await ctx.libraryDb.rowsByIds(hits.slice(0, SNIPPETS).map((hit) => hit.id))).map((row) => [row.id, row]));
    try { await snippetsFor(ctx, hits, words, rowsById); } catch (error) { log(`search snippets: ${String((error && error.message) || error).slice(0, 200)}`); }
  }
  return { query: typed, items: hits, workspaces: projectId ? workspaceHits(ctx, projectId, words) : [] };
}

/**
 * The index kept up to date while the app runs (main/index.cjs): a pass soon after launch, after every change to the
 * library (`soon`), and every few minutes for what changed outside the app (an md edited elsewhere, ink written by
 * another window). `alongside(ctx, { onChange })`, when given, is started after each pass and not waited for
 * (context/page-texts.cjs, reading pages' words, which can take minutes the first time): what it keeps is indexed by the
 * pass its `onChange` asks for.
 */
function createSearchIndexer({ getContext, alongside = null, log = () => {}, firstDelayMs = 8000, intervalMs = 3 * 60_000, soonMs = 1500 } = {}) {
  let timer = null;
  let soonTimer = null;
  let stopped = false;
  const soon = (delayMs = soonMs) => {
    if (stopped) return;
    if (soonTimer) clearTimeout(soonTimer);
    soonTimer = setTimeout(() => { soonTimer = null; beat(); }, delayMs);
    if (soonTimer.unref) soonTimer.unref();
  };
  const run = async () => {
    if (stopped) return null;
    const ctx = await getContext();
    const report = await refreshIndex(ctx, { log });
    if (report.indexed || report.failed) log(`search index: ${report.indexed} built, ${report.failed} failed, of ${report.checked}`);
    await termsOf(ctx); // the words typos are looked up in, read now rather than by the first search that needs them
    if (alongside && !stopped) {
      Promise.resolve().then(() => alongside(ctx, { onChange: () => soon(5000) }))
        .catch((error) => log(`search alongside: ${String((error && error.message) || error).slice(0, 200)}`));
    }
    return report;
  };
  const beat = () => { void run().catch((error) => log(`search index: ${String((error && error.message) || error).slice(0, 200)}`)); };
  return {
    start() {
      if (timer) return;
      stopped = false;
      soon(firstDelayMs);
      timer = setInterval(beat, intervalMs);
      if (timer.unref) timer.unref();
    },
    soon,
    run,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      if (soonTimer) clearTimeout(soonTimer);
      timer = null; soonTimer = null;
    },
  };
}

module.exports = { searchLibrary, refreshIndex, indexOnce, createSearchIndexer, fold, editDistance, editsFor, typoVariants, inkWords, fieldsOf, stampOf, INDEX_VERSION, MAX_HITS };
