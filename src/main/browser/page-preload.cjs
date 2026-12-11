'use strict';
// What runs in every Stage page (MATH-54 build 2, 2026-10-06): the tints of the page's web highlights. Registered once on
// the Stage's browsing session (views.cjs joinSession), so a tab a page opened (adopt) has it as a typed one does. It runs
// in the page's isolated world, sandboxed, and gives the page nothing: no contextBridge, no globals, and the page's DOM is
// never changed. Tints are CSS Custom Highlights (`CSS.highlights`, the document's one registry: the page's own scripts
// can see them there) over Ranges of the page's text, styled by main's insertCSS.
//
// A highlight is kept by its quote, { exact, prefix, suffix }, as a W3C TextQuoteSelector: the passage and some words on
// each side, in the page's text with every run of whitespace one space. On load the page's highlights come from main
// (`engelbart-page:marks`) and each is found again by its quote: where the passage is more than once, the words around it
// pick which. One not found is skipped, for now. The right-click menu's Highlight asks for the selection's quote
// (`engelbart-page:quote`, answered with main's nonce) and, once main has saved it, tints it (`engelbart-page:add`).
// MATH-54 build 3a (2026-10-06): an @bart turn with the page in front asks for the selection as it is now
// (`engelbart-page:selection`): its quote and about PAGE_TEXT characters of the page's text around it, kept nowhere. A
// page keeps its selection while the person types in the document (another webContents; checked on Electron 44), so it
// is read as it stands, not remembered. A selection that starts or ends inside a word is taken to the whole word, for
// both (snapWords): what began at "he futur" is "the future".
// MATH-70 build 1 (2026-10-07): boxes. Given a rectangle drawn over the page (main's drawing layer), it says what the box
// is kept by (chooseAnchor: the element under it; fractionsOf its rectangle) and what text is under it, then finds each
// of the page's boxes again on load and reflow (refind) and tells main where they are, for main to draw them with an
// inserted html::after rule (boxes.cjs): the page's DOM is still never changed. A click on a box's edge selects it
// (boxAt) and goes no further into the page. It tells main whether a text field has the keyboard, so ⌥ stays the field's.
// MATH-70 build 2 (2026-10-07): a box is selected by its edge alone, from the page or the drawing layer: a click inside
// one is the page's (a link in it opens). A box drawn is selected. The selected box's handles resize it: a press on one
// takes the drag (mousedown, mouseup and click go no further, as the edge's click), the new rectangle goes to main at most
// once a frame (LIVE_RESIZE) and is kept inside the visible page, and on release its anchor and text are worked out again
// (boxHere) and main takes a new picture and updates the mark (boxResize). Where the selected box is in the viewport goes
// to main as it moves or the page scrolls (boxView, once a frame), for the card beside it. The text under a box is only
// what shows (shows): a word whose centre is in the box and the viewport, whose element is visible (checkVisibility) and
// is what is at that point (elementFromPoint), and the alt text of a picture by the same rule over its visible part. A
// cover with pointer-events:none is not seen by elementFromPoint (a known gap). An inserted rule (main's) gives the
// pointer the handle's cursor; the page's DOM is still never changed.
// MATH-70 build 3 (2026-10-07): a box being resized is reported with where the pointer is (resizing), for main to draw it
// as ⌘⇧4 draws one (boxes.cjs: a flat fill and its size beside the pointer). Over a box's edge, where a click selects it
// (boxAt's band), the pointer is a hand (EDGE_CURSOR); off it, the page's own again.
//
// A guide's section (2026-10-15, David: an essay's Read link lit one line): main gives the words a link's passage starts
// with (`engelbart-page:section`, views.cjs section); they are found in the page's text as find would (any case, any
// spacing) and the stretch from them to just before the next heading at the level of the one above them, or higher, is
// tinted (SECTION) as a pdf's section is; inside what holds both the words and that heading (else the page's <article>
// or <main>), whose end ends the last section; with no end in SECTION_MAX characters, the paragraph they are in.
// Another passage, or none, takes its place; a new document has none.
//
// A selection's card (2026-10-18, David) and a highlight's note symbol are gone (2026-11-11, below).
//
// Notes in the page, as on a paper (Hudson, 2026-11-11: "the annotations on html pages and websites are terrible, so
// please just make them like PDFs"). The page's DOM is no longer wholly untouched: ONE inert element, <engelbart-ink>, is
// appended under <html> (ensureInk), absolutely placed at the document's origin, size 0, with a closed shadow root that
// holds every note. A native view over the page (the card before this) cannot scroll with the page, and shows one card at
// a time; a note in the document scrolls natively and every note shows at once. It is styled through a constructed
// stylesheet (adoptedStyleSheets) and CSSOM alone, never a <style> element or a style attribute, so no page's style-src
// refuses it; it is put back if a page's script takes it out. Its type is the mark's style (main's `look`: noteType per
// font and ink, for a light and a dark ground, from shared/annotation-style.cjs), its handwriting Caveat given to the page
// as bytes (`font`) and added with FontFace (no fetch, so no font-src applies).
// - A settled selection is just a selection: no card. Enter keeps it as a highlight; a printable character keeps it with
//   that character as its note, which opens where it will live with the caret in it; Esc lets it go (pageKey). Only for a
//   selection outside any field, no ⌘ ⌃ ⌥ held, and only on a page whose ink is kept. A selection inside a highlight is
//   that highlight. Keys typed in a note go no further into the page (its own shortcuts never see them).
// - A note sits beside its passage (notePlace): in the free margin right of the text column that holds it, else the left
//   one, else under the passage's last line (on the ground's own colour there, so the text it lies over does not show
//   through); notes never overlap (spaceNotes). Moved by hand (`pos`, from its passage's first line) or resized (`w`),
//   it stays so: both kept on the mark. Moved, it keeps the width it was drawn at; the handle held stays under the pointer.
// - Pointed at, a note shows a faint container, a move handle at its lower left and a resize handle at its lower right,
//   each a 22px target in a container of its own. A press on its words that moves past PRESS_MOVE moves it; a click edits it.
// - A note that starts with @bart asks on Enter (Shift+Enter is a new line), through main as the card asked
//   (`engelbart-page:ask`). What Bart is doing is said under it in a moving grey wave (no spinner); each answer is one
//   line in the note's own type, a chat glyph and its first words in blue; a click opens the exchange in main's popup
//   (`engelbart-page:open`).
// - The ground (groundBehind): the background of what is behind the passage, out to html (transparent ones passed over),
//   the page's dark canvas when none has one; measured where it is drawn, never kept, and again when the page's colour
//   scheme changes. Dark: white ink and the highlight's dark paint; light: black ink.
// - A click on a highlight's text puts it in focus (its tint stronger); Backspace or Delete then removes it (⌘Z puts it
//   back, main's), Enter or a character edits its note, Esc lets it go.
// A guide's suggested sections (2026-11-11, `engelbart-page:sections`): every { find, to } tinted, lighter than the one a
// link asked for, apart from it, found again after the page's text changes.
//
// Sandboxed, this can require only 'electron'. The finding is plain functions over text, exported below for the tests
// when Node loads this file; in a page, `module` is no CommonJS module and the page part runs instead.

const CHANNELS = Object.freeze({
  marks: 'engelbart-page:marks', quote: 'engelbart-page:quote', add: 'engelbart-page:add', selection: 'engelbart-page:selection',
  // boxes (MATH-70 build 1): main asks where a box drawn over the page is (box: anchor and text, answered with its nonce),
  // gives the page's boxes (boxSet), one more (boxAdd) or one fewer (boxRemove), and which is selected (boxSelect, boxHit:
  // a click on the drawing layer); the page says where its boxes are now (boxes) and whether a text field has the keyboard
  // (editing).
  box: 'engelbart-page:box', boxes: 'engelbart-page:boxes', boxSet: 'engelbart-page:box-set', boxAdd: 'engelbart-page:box-add',
  boxRemove: 'engelbart-page:box-remove', boxSelect: 'engelbart-page:box-select', boxHit: 'engelbart-page:box-hit', editing: 'engelbart-page:editing',
  // build 2: a box resized (invoked: { id, rect, box, text } → { box } or null), the selected box's place in the viewport
  // (boxView), a frame drawn (frame: main's nonce back once the page has painted twice), the cursor over a handle (cursor).
  boxResize: 'engelbart-page:box-resize', boxView: 'engelbart-page:box-view', frame: 'engelbart-page:frame', cursor: 'engelbart-page:cursor',
  // a guide's section (2026-10-15): the words it starts with, or '' to clear it
  section: 'engelbart-page:section',
  // a highlight removed (unmark: its id)
  unmark: 'engelbart-page:unmark',
  // a pinch on the trackpad (2026-11-11): how far, as the wheel says it; main zooms the page
  zoom: 'engelbart-page:zoom',
  // the @ menu in a note (2026-11-11): what the library holds for the words typed (invoked → [{ id, name, type }]), and a
  // mention clicked in a note (openItem: its library id)
  mention: 'engelbart-page:mention', openItem: 'engelbart-page:open-item',
  // notes in the page (2026-11-11). Page → main: look (invoked: { fileable, current, types }), font (invoked: Caveat's
  // bytes), keep (invoked: { quote, note } → the mark kept, or null), patch ({ id, note?, pos?, w? }), ask ({ id, question,
  // note, pageText }), remove (an id), open ({ id, askId }: the exchange's popup). Main → page: look ({ current }: the
  // style new marks get now), mark (one highlight as kept now), running ([{ markId, askId, label, failed }]: what Bart is
  // doing, for every mark), sections ([{ label, find, to }] or null).
  look: 'engelbart-page:look', font: 'engelbart-page:font', keep: 'engelbart-page:keep', patch: 'engelbart-page:patch', ask: 'engelbart-page:ask',
  remove: 'engelbart-page:remove', open: 'engelbart-page:open', mark: 'engelbart-page:mark', running: 'engelbart-page:running', sections: 'engelbart-page:sections',
  // Curius (2026-11-22): what others highlighted on this page (invoked → [{ id, quote, who, comment, me }], theirsInput);
  // main → page with nothing: ask again (reading was switched on or off, or the page's own switch was).
  theirs: 'engelbart-page:theirs',
  // a person of Curius's pressed in the page (invoked: { act: 'profile' | 'twitter' | 'save', userLink, twitter, name } →
  // { ok } | { exists }): their profile or Twitter in a tab, or their profile saved to the library
  theirsAct: 'engelbart-page:theirs-act',
});
const HIGHLIGHT = 'engelbart-web-mark'; // a mark from before styles: the ::highlight() name main's insertCSS styles as it always did
// A mark with a style: `engelbart-web-<colour>-<kind>-<ground>`, `-focus` after it while it is in focus (main's MARK_CSS
// has a rule for every one; paintName).
const PAINT = 'engelbart-web';
const SECTION = 'engelbart-web-section'; // a guide's section, styled by main's insertCSS as a pdf's (PaperView pdf-section)
const SECTIONS = 'engelbart-web-sections'; // every section a guide suggested (2026-11-11), lighter, under the one asked for
const MAX_SECTIONS = 100;
// What Curius has on the page from other people (2026-11-22, Hudson: "pull from Curius and overlay how it is in Chrome
// ... It should kind of just look like how Chrome looks, but using whatever highlight style I last used on that
// website"): each of their highlights tinted as the page's own new marks are (the style picked last for this source).
// Who made one shows only with the pointer on it: round faces (a person's picture when Curius gives one, else their
// initial on the pale colour Curius gives their name), and a face pointed at says who it is (runInPage, below). THEIRS
// names them in the page's highlight registry too, with no paint of its own: which passages are Curius's can be read
// there.
const THEIRS = 'engelbart-curius';
// Other people's are drawn in a look of their own (2026-12-11; Hudson, Dec 1: "curius highlights from others should look
// different"): a dotted grey underline, as a reader's popular highlights are, where the person's own are a band or a solid
// line in their colour. The person's own highlights there (made in Chrome) keep the page's style, as before.
/** The ::highlight() name another person's Curius highlight is painted under, on its passage's ground (main's MARK_CSS). */
const theirsPaint = (ground) => `${THEIRS}-${ground === 'dark' ? 'dark' : 'light'}`;
/** The hue Curius gives a name (its extension's own sum over the first name's letters), for a person's pale colour. */
function curiusHue(name) {
  let sum = 0;
  for (const ch of String(name || '')) sum = ch.charCodeAt(0) + ((sum << 5) - sum);
  return ((sum % 360) + 360) % 360;
}
const MAX_THEIRS = 500;
/** Main's list as the page takes it: [{ id, quote: { exact, prefix, suffix }, who, first, picture, userLink, twitter, comment, me }], each whole or left out. */
function theirsInput(list) {
  const out = [], text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  for (const one of Array.isArray(list) ? list.slice(0, MAX_THEIRS) : []) {
    if (!one || typeof one.id !== 'string' || !one.quote || typeof one.quote.exact !== 'string' || !one.quote.exact.trim()) continue;
    const picture = text(one.picture, 2000), userLink = text(one.userLink, 80), twitter = text(one.twitter, 40);
    out.push({ id: one.id.slice(0, 80), quote: { exact: one.quote.exact.slice(0, 20000), prefix: text(one.quote.prefix, 400), suffix: text(one.quote.suffix, 400) }, who: text(one.who, 120), first: text(one.first, 60), picture: /^https:\/\//i.test(picture) ? picture : '', userLink: /^[\w.-]+$/.test(userLink) ? userLink : '', twitter: /^[A-Za-z0-9_]{1,15}$/.test(twitter) ? twitter : '', comment: text(one.comment, 4000), me: one.me === true });
  }
  return out;
}
/**
 * Where a highlight of Curius's is in the page's text ({ start, end }, or null). Its words as one passage (anchor); a
 * highlight over several paragraphs has line breaks where the page's text has none, so failing that its first and last
 * lines are found and it runs from the one to the other (its extension looks for a highlight by its lines too).
 */
function anchorTheirs(text, quote) {
  const whole = anchor(text, quote);
  if (whole) return whole;
  const lines = String((quote && quote.exact) || '').split(/[\r\n]+/).map((line) => spaced(line).trim()).filter((line) => line.length >= 8);
  if (lines.length < 2) return null;
  const first = anchor(text, { exact: lines[0], prefix: quote.prefix, suffix: '' });
  if (!first) return null;
  const last = lines[lines.length - 1], at = text.indexOf(last, first.end);
  // (never further than the highlight is long, and half again: a last line found far below is another passage)
  if (at < 0 || at + last.length - first.start > spaced(quote.exact).length * 1.5 + 80) return null;
  return { start: first.start, end: at + last.length };
}
// Notes (2026-11-11), in CSS pixels of the document.
const NOTE_W = 240; // a note's width when it has none of its own
const NOTE_MIN = 120; // the narrowest a note is resized to, and is under its passage
const NOTE_H_MIN = 16, NOTE_H_MAX = 4000; // a note's own height, sized by its corner (its words' height is the least it shows)
const NOTE_THIN = 72; // the narrowest a note makes itself to stay in a margin, off the page's words (Hudson, 2026-11-11: "it can auto get thinner to avoid overlap too")
const NOTE_MAX = 640;
const NOTE_GAP = 20; // between the text column and a note in its margin
const NOTE_EDGE = 16; // kept clear of the page's edge (a handle, half outside a note's corner, still shows whole)
const NOTE_SPACE = 10; // between two notes one above the other
const UNDER_GAP = 6; // a note under its passage, below its last line
const COLUMN_SHARE = 0.85; // an element this share of the page wide, or wider, is the page, not the text's column
const COLUMN_SLACK = 48; // an element around the text may reach this far right of it (a card's padding) and still be its column
const PRESS_MOVE = 4; // pixels a press on a note's words moves before it is a move, not a click (canvas.js PRESS_MOVE)
const HANDLE = 16; // a handle's target, in the foot of its note's container
const FONT_NAME = 'Engelbart Caveat'; // the notes' handwriting as this page knows it, apart from any Caveat of the page's own
const NOTE_SAVE_MS = 300; // a note being typed is saved this long after the last key
const LIGHT_CANVAS = [255, 255, 255], DARK_CANVAS = [18, 18, 18]; // Chromium's canvas with no background: light, dark scheme
const SECTION_MAX = 30000; // characters a section runs to at most before it is taken to be its paragraph alone
const SECTION_WAIT = 3000; // ms a section's words not in the page yet are watched for (text a script draws after load)
const BLOCKS = 'p,li,blockquote,dd,dt,td,th,figcaption,pre,h1,h2,h3,h4,h5,h6';
const ARTICLE = 'article,main,[role="main"]';
const CONTEXT = 32; // characters of prefix and of suffix a new quote keeps
const MAX_EXACT = 100000; // a longer selection is not highlighted (views.cjs says the same). It was 5,000 until 2026-11-12: a long passage dragged over was silently not kept.
const MAX_AFFIX = 64;
const PAGE_TEXT = 4000; // characters of the page's text a live selection comes with, itself included
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION']);
const SPACE = /\s/;
const BOX_TEXT = 2000; // characters of the page's text under a box (boxes.cjs TEXT_MAX)
const ANCHOR_TEXT = 80; // characters of the anchor element's own text kept to check it again (boxes.cjs)
const HOLD = 0.6; // an element holds a box when this share of the box is inside it
const MEDIA = new Set(['img', 'svg', 'canvas', 'video', 'picture', 'figure', 'table']); // preferred as a box's anchor
const EDGE = 8; // pixels either side of a box's edge that a click selects it by
// The selected box's handles (boxes.cjs HANDLES, the same names and places): a press this near one's centre takes it.
const HANDLES = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
const HANDLE_HIT = 6;
const MIN_BOX = 6; // pixels: a box is never resized smaller (box-layer-preload.cjs MIN)
const EDGE_CURSOR = 'pointer'; // over the edge band of any box: it can be clicked
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
// Whether a box being resized is drawn at its new size as it is dragged (main redraws its rule each frame), or only once
// it is let go. Live: measured on a GitHub repository page and a Wikipedia article (2026-10-07, Electron 44, 40 pointer
// moves 16 ms apart), each move's new outline was drawn 3–10 ms after it (median 6 on GitHub, 3 on Wikipedia), inside a
// frame, and main skips a report a newer one has overtaken; so it does not lag behind the pointer.
const LIVE_RESIZE = true;
const SCROLL_END_MS = 150; // the page has stopped scrolling when it has not scrolled for this long
const VISIBILITY = Object.freeze({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });

/**
 * Text nodes ([{ data }]) → the page's text with each run of whitespace one space, none at its start: { text, segs },
 * a seg { node, start, map } per node with text, `map[k]` the offset in node.data of its k-th character in `text`.
 */
function textMap(nodes) {
  let text = '', space = true; // nothing yet: leading whitespace goes
  const segs = [];
  for (const node of nodes) {
    const data = String((node && node.data) || '');
    const map = [];
    let out = '';
    for (let i = 0; i < data.length; i += 1) {
      if (SPACE.test(data[i])) {
        if (space) continue;
        space = true; out += ' ';
      } else {
        space = false; out += data[i];
      }
      map.push(i);
    }
    if (!out) continue;
    segs.push({ node, start: text.length, map });
    text += out;
  }
  return { text, segs };
}

// Typography a guide's words and a page differ in (2026-10-16, Hudson: a Read link into an HTML file that did not
// scroll): curly quotes and primes, and dashes and hyphens, each one character for one, so offsets are the text's own.
const FOLD = { '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'", '\u2032': "'", '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u201f': '"', '\u2033': '"', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-' };
const fold = (text) => String(text || '').toLowerCase().replace(/[\u2018-\u201f\u2032\u2033\u2010-\u2015\u2212]/g, (c) => FOLD[c] || c);

/**
 * Every place `words` are in the text, from the first: [{ start, end }]. As find matches them (any case, any run of
 * whitespace one space, curly or straight quotes, any dash); where that matches nowhere, with no regard to whitespace at
 * all, for text whose nodes run together with none between them (a table's cells, a list's items).
 */
function matchWords(text, words) {
  const want = fold(String(words || '').replace(/\s+/g, ' ').trim());
  if (!want) return [];
  const hay = fold(text), out = [];
  for (let at = hay.indexOf(want); at >= 0; at = hay.indexOf(want, at + 1)) out.push({ start: at, end: at + want.length });
  if (out.length) return out;
  const bare = want.replace(/ /g, ''), index = [];
  let flat = '';
  for (let i = 0; i < hay.length; i += 1) if (!SPACE.test(hay[i])) { flat += hay[i]; index.push(i); }
  for (let at = flat.indexOf(bare); at >= 0; at = flat.indexOf(bare, at + 1)) out.push({ start: index[at], end: index[at + bare.length - 1] + 1 });
  return out;
}

/** Where `words` start in the text (matchWords' first), -1 when nowhere. */
function findWords(text, words) {
  const all = matchWords(text, words);
  return all.length ? all[0].start : -1;
}

/**
 * Where a section ends, from the headings in the page's order ([{ at, level }], `at` the offset in the text where each
 * starts) and the offset of its start words → the offset it runs to, or -1 for its paragraph alone: just before the first
 * heading after the start at the level of the last heading before it, or higher (any heading when none is before it),
 * within SECTION_MAX characters.
 */
function sectionEnd(headings, start, max = SECTION_MAX) {
  const above = [...headings].reverse().find((h) => h.at <= start);
  const next = headings.find((h) => h.at > start && (!above || h.level <= above.level));
  return next && next.at - start <= max ? next.at : -1;
}

/** How many of a seg's characters start before `raw` in its node. */
function before(seg, raw) {
  let lo = 0, hi = seg.map.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (seg.map[mid] < raw) lo = mid + 1; else hi = mid; }
  return lo;
}

/** The seg holding character `index` of the text (the last one for the text's end). */
function segAt(segs, index) {
  let lo = 0, hi = segs.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid].start <= index) lo = mid; else hi = mid - 1; }
  return segs[lo];
}

/** Characters [start, end) of the text → where they are in the nodes: { startNode, startOffset, endNode, endOffset }. */
function rangeOf({ segs }, start, end) {
  if (!segs.length || end <= start) return null;
  const a = segAt(segs, start), b = segAt(segs, end - 1);
  return { startNode: a.node, startOffset: a.map[start - a.start], endNode: b.node, endOffset: b.map[end - 1 - b.start] + 1 };
}

// A letter, a digit or a joining mark; an apostrophe between two letters ("don't") is inside the word too.
const LETTER = /[\p{L}\p{N}\p{M}_]/u;
const inWord = (text, i) => i >= 0 && i < text.length && (LETTER.test(text[i]) || (/['\u2019]/.test(text[i]) && LETTER.test(text[i - 1] || '') && LETTER.test(text[i + 1] || '')));

/**
 * Characters [start, end) of the text taken out to whole words: a start inside a word goes back to its first letter, an
 * end inside one on to its last. Only within the text node each end is in: two nodes run together with no space between
 * them (a block's last word and the next block's first) are not one word.
 */
function snapWords({ text, segs }, start, end) {
  if (!segs.length || end <= start) return { start, end };
  const a = segAt(segs, start), b = segAt(segs, end - 1);
  const first = a.start, last = b.start + b.map.length;
  while (start > first && inWord(text, start - 1) && inWord(text, start)) start -= 1;
  while (end < last && inWord(text, end - 1) && inWord(text, end)) end += 1;
  return { start, end };
}

/**
 * A selection from (seg `from`, offset `fromRaw` in its node) to (seg `to`, `toRaw`) → its quote, whitespace at either end
 * left out and each end taken to the whole word (snapWords): { quote: { exact, prefix, suffix }, start, end }, or null
 * when it holds no text or more than MAX_EXACT.
 */
function quoteOf(map, from, fromRaw, to, toRaw) {
  const { text, segs } = map;
  let start = segs[from].start + before(segs[from], fromRaw), end = segs[to].start + before(segs[to], toRaw);
  while (start < end && text[start] === ' ') start += 1;
  while (end > start && text[end - 1] === ' ') end -= 1;
  if (end <= start) return null;
  ({ start, end } = snapWords(map, start, end));
  if (end - start > MAX_EXACT) return null;
  return { quote: { exact: text.slice(start, end), prefix: text.slice(Math.max(0, start - CONTEXT), start), suffix: text.slice(end, end + CONTEXT) }, start, end };
}

/**
 * The page's text around characters [start, end): about `size` characters, the passage in the middle of them (a passage
 * longer than that, with a little on each side), cut at spaces so no word is broken at either edge.
 */
function textAround(text, start, end, size = PAGE_TEXT) {
  const side = Math.max(200, Math.floor((size - (end - start)) / 2));
  let from = Math.max(0, start - side), to = Math.min(text.length, end + side);
  if (from > 0) { const space = text.indexOf(' ', from); from = space >= 0 && space < start ? space + 1 : from; }
  if (to < text.length) { const space = text.lastIndexOf(' ', to); to = space >= end ? space : to; }
  return text.slice(from, to).trim();
}

// A highlight as Curius's extension finds it on a page (2026-12-11; its content script, 0.3.18: the selection's text nodes
// as they are, and context grown a letter at a time on each side until the whole is one of a kind in the page's text and
// has more than CURIUS_MIN letters each side). Its page text is every text node under <body> joined, script and style
// included, nothing collapsed but a carriage return made a line feed. Engelbart's quote (textMap) spaces the words out, so
// a highlight sent with it was found in Chrome only where the source had no line break inside it.
const CURIUS_MIN = 15;
const CURIUS_GROW = 4000; // letters of context grown at most (the extension has no limit; a passage the page repeats endlessly stops here)
const curiusLetters = (value) => String(value).replace(/\r/g, '\n');
/** Whether `part` is in `text` once and only once (the extension's own test: split's pieces, so not overlapping). */
function onceIn(text, part) {
  const at = text.indexOf(part);
  return at >= 0 && text.indexOf(part, at + part.length) < 0;
}
/**
 * Curius's form of a highlight → { rawText, contextBefore, contextAfter }, or null. `texts`: every text node under the
 * body, in order, as they are; the highlight runs from `startOffset` in texts[from] to `endOffset` in texts[to].
 */
function curiusForm(texts, from, startOffset, to, endOffset) {
  if (!Array.isArray(texts) || !(from >= 0) || !(to >= from) || to >= texts.length) return null;
  const nodes = texts.slice(from, to + 1).map(String);
  const rawText = curiusLetters(nodes.map((v, i) => (nodes.length === 1 ? v.slice(startOffset, endOffset) : i === 0 ? v.slice(startOffset) : i === nodes.length - 1 ? v.slice(0, endOffset) : v)).join(''));
  if (!rawText.trim()) return null;
  const page = curiusLetters(texts.join(''));
  let grown = rawText, left = 0, grew = 0;
  let back = from, r = startOffset - 1; // the letter before, walking back through the nodes before
  let ahead = to, i = endOffset; // the letter after, walking on
  while ((!onceIn(page, grown) || (left <= CURIUS_MIN && back != null) || (grown.length - left - rawText.length <= CURIUS_MIN && ahead != null)) && (ahead != null || back != null) && grew < CURIUS_GROW) {
    if (ahead != null) {
      if (i < texts[ahead].length) { grown += curiusLetters(texts[ahead][i]); i += 1; grew += 1; } else { ahead = ahead + 1 < texts.length ? ahead + 1 : null; i = 0; }
    }
    if (back != null) {
      if (r >= 0) { grown = curiusLetters(texts[back][r]) + grown; r -= 1; left += 1; grew += 1; } else { back = back > 0 ? back - 1 : null; if (back != null) r = texts[back].length - 1; }
    }
  }
  return { rawText, contextBefore: grown.slice(0, left), contextAfter: grown.slice(left + rawText.length) };
}

/** A quote as main keeps it, spaced as the text is: each run of whitespace one space. */
const spaced = (value) => String(value || '').replace(/\s+/g, ' ');

/** How alike two short strings are, 0–1: the share of their pairs of letters they have in common (Dice). */
function alike(a, b) {
  if (!a || !b) return 0;
  const pairs = new Map();
  for (let i = 0; i < a.length - 1; i += 1) { const p = a.slice(i, i + 2); pairs.set(p, (pairs.get(p) || 0) + 1); }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i += 1) { const p = b.slice(i, i + 2), n = pairs.get(p) || 0; if (n) { shared += 1; pairs.set(p, n - 1); } }
  return (2 * shared) / Math.max(1, a.length - 1 + b.length - 1);
}

/** How well the text around an occurrence [at, end) fits the quote's prefix and suffix. */
function fit(text, at, end, prefix, suffix) {
  const slack = 8; // a word put in or taken out beside the passage
  const near = text.slice(Math.max(0, at - prefix.length - slack), at), after = text.slice(end, end + suffix.length + slack);
  let tail = 0;
  while (tail < prefix.length && tail < near.length && prefix[prefix.length - 1 - tail] === near[near.length - 1 - tail]) tail += 1;
  let head = 0;
  while (head < suffix.length && head < after.length && suffix[head] === after[head]) head += 1;
  return tail + head + alike(prefix, near) * prefix.length + alike(suffix, after) * suffix.length;
}

/**
 * Where a quote is in the text: { start, end }, or null when its passage is not there. Where the passage is more than
 * once, the occurrence whose surroundings best fit its prefix and suffix (fit); the first of equals.
 */
function anchor(text, quote) {
  const exact = spaced(quote && quote.exact).trim();
  if (!exact) return null;
  const prefix = spaced(quote.prefix), suffix = spaced(quote.suffix);
  let best = null, bestFit = -1;
  for (let at = text.indexOf(exact); at >= 0; at = text.indexOf(exact, at + 1)) {
    const score = fit(text, at, at + exact.length, prefix, suffix);
    if (score > bestFit) { best = { start: at, end: at + exact.length }; bestFit = score; }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------- boxes (MATH-70)
// A box is kept by the element under it when it was drawn (its anchor: a selector, the tag, an image's src and the first
// ANCHOR_TEXT characters of its text) and where in that element's rectangle it was, as fractions; and by where it was in
// the document, with how wide the page was. Found again: the selector, when what it finds is still that element (same
// tag, src and much the same text); else an image with the same src; else the document coordinates, when the page is
// about as wide as it was; else it is not found and not drawn.

const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
function overlap(a, b) {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left), h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The element a box is kept by: of `candidates` ([{ tag, rect: { left, top, width, height } }], the elements under the box's
 * centre), the smallest that holds most of the box (HOLD), a picture, figure or table before anything else; null for none.
 */
function chooseAnchor(candidates, box) {
  const size = area(box);
  if (!(size > 0)) return null;
  const held = (candidates || []).filter((c) => c && c.rect && area(c.rect) > 0 && overlap(c.rect, box) / size >= HOLD);
  const media = held.filter((c) => MEDIA.has(c.tag));
  return (media.length ? media : held).reduce((best, c) => (!best || area(c.rect) < area(best.rect) ? c : best), null);
}

/** Where `box` is in `rect`, as fractions of it: { x, y, w, h }. */
const fractionsOf = (box, rect) => ({ x: (box.left - rect.left) / rect.width, y: (box.top - rect.top) / rect.height, w: box.width / rect.width, h: box.height / rect.height });

/** A box's fractions placed in `rect` (an element's, in document coordinates) → { x, y, w, h }. */
const placeIn = (box, rect) => ({ x: rect.x + box.x * rect.w, y: rect.y + box.y * rect.h, w: box.w * rect.w, h: box.h * rect.h });

/** Whether `found` ({ tag, src, text }) is the element `anchor` describes: the same tag, the same src, much the same text. */
function sameElement(anchor, found) {
  if (!anchor || !found || found.tag !== anchor.tag) return false;
  if (anchor.src && found.src !== anchor.src) return false;
  const a = spaced(anchor.text).trim(), b = spaced(found.text).trim().slice(0, ANCHOR_TEXT);
  return !a || a === b || alike(a, b) >= 0.6;
}

/**
 * Where box `box` ({ anchor, doc }) is on the page now: { how, el }. `look`: { bySelector(selector) → element, describe(el)
 * → { tag, src, text }, bySrc(src) → an image, width (the page's width now) }. `how` is 'selector', 'src', 'doc' (its
 * document coordinates, `el` null) or 'none'.
 */
function refind(box, look) {
  const anchor = box && box.anchor;
  if (anchor && anchor.selector) {
    let el = null;
    try { el = look.bySelector(anchor.selector); } catch { el = null; }
    if (el && sameElement(anchor, look.describe(el))) return { how: 'selector', el };
  }
  if (anchor && anchor.src) {
    const el = look.bySrc(anchor.src);
    if (el) return { how: 'src', el };
  }
  const doc = box && box.doc;
  if (doc && Number.isFinite(look.width) && Math.abs(look.width - doc.width) <= Math.max(16, doc.width * 0.05)) return { how: 'doc', el: null };
  return { how: 'none', el: null };
}

/**
 * The box whose edge is at (x, y) of `rects` ([{ id, x, y, w, h }]): one whose edge is within `band` of the point, the
 * smallest of several. A point well inside a box is not on it: that click is the page's. → its id, or null.
 */
function boxAt(rects, x, y, { band = EDGE } = {}) {
  let best = null;
  for (const r of rects || []) {
    const out = x >= r.x - band && x <= r.x + r.w + band && y >= r.y - band && y <= r.y + r.h + band;
    if (!out) continue;
    const deep = x > r.x + band && x < r.x + r.w - band && y > r.y + band && y < r.y + r.h - band;
    if (deep) continue;
    if (!best || r.w * r.h < best.w * best.h) best = r;
  }
  return best ? best.id : null;
}

/** The handle of box `r` ({ x, y, w, h }) whose centre is within `reach` of (x, y): its name ('nw' … 'w'), or null. */
function handleAt(r, x, y, reach = HANDLE_HIT) {
  if (!r) return null;
  let best = null, bestD = Infinity;
  for (const [name, fx, fy] of HANDLES) {
    const dx = Math.abs(x - (r.x + fx * r.w)), dy = Math.abs(y - (r.y + fy * r.h));
    if (dx > reach || dy > reach) continue;
    if (dx + dy < bestD) { best = name; bestD = dx + dy; }
  }
  return best;
}

/** The pointer's cursor: a handle's (its name) before a box's edge (an id), the page's own ('') over neither. */
const cursorFor = (handle, edge) => (handle && CURSORS[handle]) || (edge ? EDGE_CURSOR : '');

/**
 * Box `start` ({ x, y, w, h }) with handle `handle` dragged by (dx, dy): the edges the handle holds move, never past the
 * other side less `min`, and the whole box is kept inside `bounds` (the visible page, { x, y, w, h }). → { x, y, w, h }.
 */
function resizeRect(start, handle, dx, dy, bounds, min = MIN_BOX) {
  const name = String(handle || '');
  const bx = bounds.x, by = bounds.y, br = bounds.x + bounds.w, bb = bounds.y + bounds.h;
  let l = start.x, t = start.y, r = start.x + start.w, b = start.y + start.h;
  if (name.includes('w')) l = Math.min(l + dx, r - min);
  if (name.includes('e')) r = Math.max(r + dx, l + min);
  if (name.includes('n')) t = Math.min(t + dy, b - min);
  if (name.includes('s')) b = Math.max(b + dy, t + min);
  l = Math.max(bx, Math.min(l, br - min)); r = Math.min(br, Math.max(r, l + min));
  t = Math.max(by, Math.min(t, bb - min)); b = Math.min(bb, Math.max(b, t + min));
  return { x: l, y: t, w: r - l, h: b - t };
}

// A highlight from the highlight itself (2026-10-18, David): a selection wholly inside one is that one (selecting highlighted
// text again had saved the same passage a second and third time), and a click on its tinted text finds it.
const CLICK_SLOP = 4; // pixels a press may move and still be a click, not a drag
const START_TO_START = 0, END_TO_END = 2; // Range's compareBoundaryPoints how (Range is not there in node)

/** A box as the page's DOMRects have it or as ours do ({ x, y, w, h }) → { left, top, width, height }, or null. */
function boxOf(r) {
  if (!r) return null;
  const left = Number.isFinite(r.left) ? r.left : r.x, top = Number.isFinite(r.top) ? r.top : r.y;
  const width = Number.isFinite(r.width) ? r.width : r.w, height = Number.isFinite(r.height) ? r.height : r.h;
  return [left, top, width, height].every(Number.isFinite) ? { left, top, width, height } : null;
}
/** Whether (x, y) is in one of `rects` (boxOf's either shape), `slop` pixels about each counted in. Empty boxes hold nothing. */
function inRects(rects, x, y, slop = 0) {
  for (const one of rects || []) {
    const b = boxOf(one);
    if (b && b.width > 0 && b.height > 0 && x >= b.left - slop && x <= b.left + b.width + slop && y >= b.top - slop && y <= b.top + b.height + slop) return true;
  }
  return false;
}
/** The highlight at (x, y): of `list` ([{ id, rects }], each its Range's client rects), the last one whose text is there (the
 *  one painted over the others), or null. */
function highlightAt(list, x, y) {
  let hit = null;
  for (const one of list || []) if (one && inRects(one.rects, x, y)) hit = one.id;
  return hit;
}
/** The highlight `range` lies wholly inside, of `painted` (Map id → Range): its id, the smallest such if several, or null.
 *  A range that reaches past every highlight is a new passage. */
function holdingHighlight(painted, range) {
  if (!range) return null;
  let best = null, bestLen = Infinity;
  for (const [id, held] of painted || []) {
    try {
      if (held.compareBoundaryPoints(START_TO_START, range) > 0 || held.compareBoundaryPoints(END_TO_END, range) < 0) continue;
    } catch { continue; } // another document's range, or one gone
    const len = String(held).length;
    if (len < bestLen) { best = id; bestLen = len; }
  }
  return best;
}

// ------------------------------------------------------------------------------------------- notes in the page (2026-11-11)

/**
 * A passage's client rects (boxOf's either shape) → { first, last, left, right } ({ left, top, width, height } each, and
 * the leftmost and rightmost edge of them all), or null when none has a size: its first line (the boxes level with the
 * highest) and its last (level with the lowest).
 */
function lineBoxes(rects) {
  const boxes = (rects || []).map(boxOf).filter((b) => b && b.width > 0.5 && b.height > 0.5);
  if (!boxes.length) return null;
  const span = (list) => {
    const left = Math.min(...list.map((b) => b.left)), top = Math.min(...list.map((b) => b.top));
    return { left, top, width: Math.max(...list.map((b) => b.left + b.width)) - left, height: Math.max(...list.map((b) => b.top + b.height)) - top };
  };
  const high = boxes.reduce((a, b) => (b.top < a.top ? b : a)), low = boxes.reduce((a, b) => (b.top + b.height > a.top + a.height ? b : a));
  const level = (line) => (b) => b.top < line.top + line.height && b.top + b.height > line.top;
  return { first: span(boxes.filter(level(high))), last: span(boxes.filter(level(low))), left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.left + b.width)) };
}

/** 'rgb(…)', 'rgba(…)', '#rgb', '#rrggbb' or 'transparent' → [r, g, b, a]; null for anything else. The page can require
 *  nothing, so this is shared/annotation-style.cjs parseColor's twin (test/web-notes.test.cjs holds the two equal). */
function colorOf(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'transparent') return [0, 0, 0, 0];
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const m = text.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(a) ? a : 1];
}
/** 'dark' or 'light' for [r, g, b]: annotation-style.cjs groundOf's twin (relative luminance under 0.4 is dark). */
function groundOfRgb(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return 'light';
  const lin = (v) => { const c = Math.max(0, Math.min(255, Number(v) || 0)) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]) < 0.4 ? 'dark' : 'light';
}
/**
 * The ground behind something (2026-11-11): `backgrounds`, the computed background-color of it and of each element around
 * it out to html, innermost first. The first at least half opaque is the ground (a fainter one is a tint over what is
 * under it, passed over); with none, the page's canvas, dark when `dark` (its colour scheme is). → { ground: 'dark' |
 * 'light', rgb }.
 */
function groundBehind(backgrounds, { dark = false } = {}) {
  for (const value of backgrounds || []) {
    const c = colorOf(value);
    if (c && c[3] >= 0.5) return { ground: groundOfRgb(c), rgb: c.slice(0, 3) };
  }
  return dark ? { ground: 'dark', rgb: DARK_CANVAS } : { ground: 'light', rgb: LIGHT_CANVAS };
}

/**
 * Which element around a passage is its text's column: of `chain` ([{ width }], its block and each element around it out
 * to body, innermost first), the outermost before the first that is COLUMN_SHARE of the page's width or wider (that one
 * is the page); the block itself when it is that wide. → its index in `chain`.
 * The column also ends where empty room begins (Hudson, 2026-11-11: "why is it so far": text 650 wide in an 850 wrapper
 * put the note 200 from the words): an element reaching more than COLUMN_SLACK right of the one inside it is not the
 * column when `free(inner, outer)` says nothing is drawn in that room beside the passage (a sidebar there is, and the
 * note goes past it as before). `chain` then holds { width, right }.
 */
function columnIndex(chain, page, free = null) {
  let at = 0;
  for (let i = 1; i < (chain || []).length; i += 1) {
    const w = chain[i] && chain[i].width;
    if (!(w > 0)) continue;
    if (w >= page * COLUMN_SHARE) break;
    if (free && chain[i].right - chain[at].right > COLUMN_SLACK && free(at, i)) break;
    at = i;
  }
  return at;
}

const clampTo = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Where a note goes, in document pixels: `first` and `last`, its passage's first and last lines ({ left, top, width,
 * height }); `column`, the left and right of the text column that holds it; `page`, the document's width; `w`, the
 * note's own width (or null); `pos`, where it was moved to, { x, y } from its passage's first line (or null).
 * In the free margin right of the column when there is NOTE_THIN of it (as wide as the margin lets it be), else the left one, else under the passage's last
 * line, never over the passage. → { side: 'moved' | 'right' | 'left' | 'under', x, y, w }.
 */
function notePlace({ first, last, column, page, w = null, pos = null }) {
  const want = clampTo(Number.isFinite(w) ? w : NOTE_W, NOTE_MIN, NOTE_MAX);
  // moved by hand: where it was put, but never out past the page's sides (a narrower window, a reflow), which would also
  // give the page a sideways scroll it does not have
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    // its own width down to NOTE_THIN: one moved out of a thin margin is as wide as it was there (2026-11-20)
    const own = Number.isFinite(w) ? clampTo(w, NOTE_THIN, NOTE_MAX) : want;
    const width = Math.min(own, Math.max(NOTE_MIN, page - 2 * NOTE_EDGE));
    return { side: 'moved', x: clampTo(first.left + pos.x, NOTE_EDGE, Math.max(NOTE_EDGE, page - NOTE_EDGE - width)), y: first.top + pos.y, w: width };
  }
  const right = page - NOTE_EDGE - (column.right + NOTE_GAP);
  if (right >= NOTE_THIN) return { side: 'right', x: column.right + NOTE_GAP, y: first.top, w: Math.min(want, right) };
  const left = column.left - NOTE_GAP - NOTE_EDGE;
  if (left >= NOTE_THIN) { const width = Math.min(want, left); return { side: 'left', x: column.left - NOTE_GAP - width, y: first.top, w: width }; }
  const x = clampTo(Math.min(first.left, last.left, column.left), NOTE_EDGE, Math.max(NOTE_EDGE, page - NOTE_EDGE - NOTE_MIN));
  return { side: 'under', x, y: last.top + last.height + UNDER_GAP, w: clampTo(want, NOTE_MIN, Math.max(NOTE_MIN, page - NOTE_EDGE - x)) };
}

/**
 * Notes spaced so none overlaps another (canvas.js spaceBoxes' rule, one box a note): `notes` [{ id, x, w, want, h, fixed
 * }]. A fixed one (moved by hand) stays at `want` and the rest keep clear of it; the rest, in the order they want to be,
 * each as high as it can be at or below `want`, `gap` clear of every note placed before it that it shares any x with,
 * and of every box in `keepOff` ([{ x, w, top, h }]: the highlights' passages, which a note under its own passage must
 * not cover; a note in a margin shares no x with them). → Map id → its top.
 */
function spaceNotes(notes, gap = NOTE_SPACE, keepOff = []) {
  const placed = (keepOff || []).map((r) => ({ x: r.x, w: r.w, top: r.top, h: r.h })), out = new Map();
  for (const n of notes || []) if (n.fixed) { placed.push({ x: n.x, w: n.w, top: n.want, h: n.h }); out.set(n.id, n.want); }
  const order = (notes || []).map((n, i) => ({ n, i })).filter(({ n }) => !n.fixed).sort((a, b) => a.n.want - b.n.want || a.i - b.i);
  for (const { n } of order) {
    let top = n.want;
    for (let guard = 0; guard < 1000; guard += 1) {
      let push = null;
      for (const r of placed) {
        if (r.x >= n.x + n.w || n.x >= r.x + r.w) continue; // no x in common
        if (top + n.h + gap <= r.top || r.top + r.h + gap <= top) continue; // far enough apart
        const below = r.top + r.h + gap;
        if (push == null || below > push) push = below;
      }
      if (push == null || push <= top) break;
      top = push;
    }
    out.set(n.id, top);
    placed.push({ x: n.x, w: n.w, top, h: n.h });
  }
  return out;
}

/**
 * What a key in the page does (2026-11-11), before the page sees it: `k` { key, meta, ctrl, alt, composing }; `at` {
 * selection (a settled selection with text, outside any field, on a page whose ink is kept), focused (a highlight in
 * focus), field (a field has the keyboard: the page's or a note's) }. With a selection: Enter 'keep's it as a highlight,
 * a printable character ('type') keeps it with that character as its note, Esc 'drop's it. With a highlight in focus:
 * Backspace or Delete 'remove's it, Esc lets it go ('blur'), Enter 'edit's its note, a character 'type's into it. A
 * space is never the first character (it scrolls the page). → that, or null: the key is the page's.
 */
function pageKey(k, at) {
  if (!k || !at || at.field || k.composing || k.meta || k.ctrl || k.alt) return null;
  const key = String(k.key || '');
  const printable = [...key].length === 1 && key.trim() !== '';
  // → and ← go to the next and the previous of the person's highlights and notes (2026-11-22, Hudson: "I should be able
  // to easily navigate using my left and right arrows to next annotations ... that I've made or notes that I've made"),
  // on a page that has any (`at.marks`) and with no selection being made; a page with none keeps its arrows.
  if (at.marks && !at.selection && !k.shift && (key === 'ArrowRight' || key === 'ArrowLeft')) return key === 'ArrowRight' ? 'next' : 'prev';
  if (at.selection) {
    if (key === 'Enter') return 'keep';
    if (key === 'Escape') return 'drop';
    return printable ? 'type' : null;
  }
  if (at.focused) {
    if (key === 'Backspace' || key === 'Delete') return 'remove';
    if (key === 'Escape') return 'blur';
    if (key === 'Enter') return 'edit';
    return printable ? 'type' : null;
  }
  // an empty place of the page was clicked (2026-11-11, `at.spot`): typing starts a note there; Escape lets it go
  if (at.spot) {
    if (key === 'Escape') return 'unspot';
    return printable ? 'spot' : null;
  }
  return null;
}
/**
 * The mark an arrow goes to: `list` [{ id, top, left }] (document px), `focus` the one in focus (or null), `dir` 1 or -1,
 * `top` the top of what is in view. In reading order (down the page, then across): from the one in focus, the one after
 * or before it; with none in focus, the first at or below the top of the view (→) or the last above it (←). → its id,
 * or null at either end (no going round).
 */
function stepMark(list, focus, dir, top = 0) {
  const order = (list || []).filter((m) => m && typeof m.id === 'string' && Number.isFinite(m.top)).sort((a, b) => a.top - b.top || (a.left || 0) - (b.left || 0));
  if (!order.length) return null;
  const at = order.findIndex((m) => m.id === focus);
  if (at >= 0) { const next = order[at + (dir > 0 ? 1 : -1)]; return next ? next.id : null; }
  if (dir > 0) { const next = order.find((m) => m.top >= top); return next ? next.id : null; }
  const before = order.filter((m) => m.top < top);
  return before.length ? before[before.length - 1].id : null;
}
/**
 * Where a note with no passage is (Hudson, 2026-11-11: "add the click anywhere and type if there isnt text to webpages
 * and html too like pdf has"): { x, y } in the document's pixels and `vw`, how wide the document was then (a page laid
 * out wider or narrower moves it across in proportion). → the three as numbers, or null.
 */
function spotInput(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x), y = Number(value.y), vw = Number(value.vw);
  if (![x, y, vw].every(Number.isFinite) || x < 0 || y < 0 || vw <= 0 || x > 1e6 || y > 1e8 || vw > 1e6) return null;
  // `room`: how far right of it the page was empty when it was typed, so the note keeps off the words beside it
  const room = Number(value.room);
  return { x: Math.round(x), y: Math.round(y), vw: Math.round(vw), ...(Number.isFinite(room) && room > 0 && room < 1e6 ? { room: Math.round(room) } : {}) };
}

/**
 * Where a note asks an agent: its first @bart or @create, anywhere in it (Hudson, 2026-11-15: "It only lets me @bart in
 * an annotation at the top, not in line"), at the note's start or after a space or a line break, and never inside a
 * library mention's words. → { start, end, token, agent, before, question } or null. shared/note-ask.cjs's rule, which
 * a page's own script cannot load: the two are held to the same answers by test/note-ask.test.cjs.
 */
function askOf(note) {
  const text = String(note == null ? '' : note);
  if (!text.includes('@')) return null;
  const held = [...text.matchAll(/@\[[^\]\n]+\]\(lib:[\w-]+(?::[^)\s]+)?\)/g)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of text.matchAll(/(^|\s)(@(bart|create))(?=\s|$)/gi)) {
    const start = m.index + m[1].length, end = start + m[2].length;
    if (held.some(([from, to]) => start > from && start < to)) continue;
    return { start, end, token: m[2], agent: m[3].toLowerCase(), before: text.slice(0, start), question: text.slice(end).trim() };
  }
  return null;
}
/** A note's words split for drawing: the person's own before the agent's name, the name (the document's blue label)
 *  and the question after it. → { lead, label, rest }; a note that asks nothing is all `rest`. */
function noteParts(note) {
  const text = String(note == null ? '' : note), ask = askOf(text);
  return ask ? { lead: ask.before, label: ask.token, rest: text.slice(ask.end) } : { lead: '', label: '', rest: text };
}
/**
 * A note's words as they are drawn while no one types in it (Hudson, 2026-11-11: "add back the md formatting to the
 * annotations"): the marks a person writes by hand, and nothing else. → [{ kind: 'text' | 'bold' | 'italic' | 'code' |
 * 'link', text, href? }], line breaks kept in the text. `**bold**`, `*italic*` / `_italic_`, `` `code` ``,
 * `[words](https://…)`; a line's leading `- ` or `* ` is a bullet, and `# ` (to six) makes the line bold. A line that
 * starts `- [ ]`, `- []` or `[]` (x inside: done) is a checkbox, as in a document ({ kind: 'check', done, line: its
 * line in the text }; Hudson, 2026-11-11: "this should have been a checkbox"). Anything unclosed is left as typed.
 * While the note is typed in, it shows as typed.
 */
const MD_CHECK = /^(\s*)(?:[-*] )?\[([ xX]?)\](?: (.*))?$/;
/** `note` with the checkbox on its line `line` ticked or cleared; the note itself when that line has none. */
function toggleCheck(note, line) {
  const lines = String(note == null ? '' : note).split('\n');
  const m = lines[line] != null ? lines[line].match(MD_CHECK) : null;
  if (!m) return String(note == null ? '' : note);
  lines[line] = lines[line].replace(/\[([ xX]?)\]/, m[2] && m[2] !== ' ' ? '[ ]' : '[x]');
  return lines.join('\n');
}
const MD_MENTION = /^@\[([^\]\n]+)\]\(lib:([\w-]+)(?::[^)\s]+)?\)$/;
/**
 * The @ menu's query in a note being typed: what stands between the last `@` and the caret (no space, at most 30
 * characters, as a document's menu reads it; model/doc.js mentionAt) → { query, start }, or null.
 */
function mentionQuery(text, caret) {
  const before = String(text == null ? '' : text).slice(0, caret);
  const m = before.match(/@([^\s@[\]]{0,30})$/);
  return m ? { query: m[1], start: caret - m[0].length } : null;
}
/** What picking a library item writes into a note (model/doc.js libMention). */
const mentionToken = (name, id) => `@[${String(name || '').replace(/[[\]\n]/g, '').trim() || 'Untitled'}](lib:${id})`;
const MD_INLINE = /(@\[[^\]\n]+\]\(lib:[\w-]+(?::[^)\s]+)?\)|\*\*[^*\n]+?\*\*|`[^`\n]+?`|\*[^*\s][^*\n]*?\*|(?<![\w])_[^_\s][^_\n]*?_(?![\w])|\[[^\]\n]+?\]\(https?:\/\/[^\s)]+\))/;
function mdTokens(text) {
  const out = [];
  const push = (kind, value, href) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (kind === 'text' && last && last.kind === 'text') last.text += value; else out.push(href ? { kind, text: value, href } : { kind, text: value });
  };
  const inline = (line, bold) => {
    for (const p of line.split(MD_INLINE)) {
      if (!p) continue;
      const mention = p.match(MD_MENTION);
      if (mention) { out.push({ kind: 'mention', text: `@${mention[1]}`, id: mention[2] }); continue; }
      const link = p.match(/^\[([^\]\n]+?)\]\((https?:\/\/[^\s)]+)\)$/);
      if (link) push('link', link[1], link[2]);
      else if (/^\*\*[^*\n]+\*\*$/.test(p)) push('bold', p.slice(2, -2));
      else if (/^`[^`\n]+`$/.test(p)) push('code', p.slice(1, -1));
      else if (/^\*[^*\n]+\*$/.test(p) || /^_[^_\n]+_$/.test(p)) push(bold ? 'bold' : 'italic', p.slice(1, -1));
      else push(bold ? 'bold' : 'text', p);
    }
  };
  String(text == null ? '' : text).split('\n').forEach((line, i) => {
    if (i) push('text', '\n');
    const check = line.match(MD_CHECK);
    if (check) { push('text', check[1]); out.push({ kind: 'check', text: '', done: !!check[2] && check[2] !== ' ', line: i }); push('text', ' '); inline(check[3] || '', false); return; }
    const item = line.match(/^(\s*)[-*] (.*)$/), head = line.match(/^\s*#{1,6} (.*)$/);
    if (item) { push('text', `${item[1]}\u2022 `); inline(item[2], false); } else if (head) inline(head[1], true); else inline(line, false);
  });
  return out;
}
/** What a note asks Bart: the words after its @bart, or null (views.cjs bartQuestion, pdf/canvas.js noteQuestion). */
function noteQuestion(note) {
  const ask = askOf(note);
  return (ask && ask.question) || null;
}

/** The ::highlight() name a mark is painted under: one from before styles HIGHLIGHT as ever; else its colour, kind and
 *  ground's (main's MARK_CSS); `-focus` while in focus. */
function paintName(style, ground, focus = false) {
  const base = style && style.highlight && style.highlightStyle ? `${PAINT}-${style.highlight}-${style.highlightStyle}-${ground === 'dark' ? 'dark' : 'light'}` : HIGHLIGHT;
  return focus ? `${base}-focus` : base;
}

const inRect = (x, y, r) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
function intersect(a, b) {
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width), bottom = Math.min(a.top + a.height, b.top + b.height);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

/**
 * Whether something on the page counts as showing under a box: `rect` (a word's, or with `part` a picture's, of which its
 * part inside the box and the viewport is judged), `box` and `viewport` ({ width, height }) in viewport pixels. Its
 * centre must be inside the box and the viewport, then `probe.visible()` (its element's checkVisibility) true, then
 * `probe.hits(x, y)` (what elementFromPoint finds there is its element or inside it). The probes are asked last, and
 * only when the geometry holds.
 */
function shows(rect, box, viewport, probe, { part = false } = {}) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0) || !box || !viewport) return false;
  const screen = { left: 0, top: 0, width: viewport.width, height: viewport.height };
  const r = part ? intersect(rect, box) && intersect(intersect(rect, box), screen) : rect;
  if (!r) return false;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (!inRect(cx, cy, box) || !inRect(cx, cy, screen)) return false;
  if (!probe.visible()) return false;
  return !!probe.hits(cx, cy);
}

// ------------------------------------------------------------------------------------------------- in the page

function runInPage() {
  const { ipcRenderer } = require('electron');
  const painted = new Map(); // mark id → Range
  const theirs = new Map(); // Curius's highlights on this page: id → { range, who, first, picture, userLink, twitter, comment, me, ground }
  const quotes = new Map(); // mark id → its quote, for the page's text around it when its note asks @bart
  // mark id → what the page draws of a highlight (2026-11-11): { style (null: one from before styles), note, asks
  // ([{ id, title }]), pos, w, ground (its passage's, 'light' | 'dark') }
  const info = new Map();
  let focusId = null; // the highlight in focus (a click on its text): Backspace removes it
  let waiting = []; // marks not found yet: tried again once the page has loaded
  let pending = null; // { nonce, range }: the selection main asked for, until it says it was saved

  const registry = () => (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' ? CSS.highlights : null);
  // Each highlight under its paint's name (paintName: its colour, kind and ground, or HIGHLIGHT for one from before
  // styles), the one in focus under that name's -focus, over the rest; a name no highlight has any more is taken out.
  const names = new Set();
  function paint() {
    const h = registry();
    if (!h) return;
    const groups = new Map();
    for (const [id, range] of painted) {
      const m = info.get(id), name = paintName(m && m.style, m && m.ground, id === focusId);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(range);
    }
    // Curius's: the person's own in the style this page's new marks get, other people's in their own look (theirsPaint);
    // never in focus: they are not the person's to remove
    for (const one of theirs.values()) {
      const name = one.me ? paintName(ink.current, one.ground, false) : theirsPaint(one.ground);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(one.range);
    }
    if (theirs.size) h.set(THEIRS, new Highlight(...[...theirs.values()].map((one) => one.range))); else h.delete(THEIRS);
    for (const name of names) if (!groups.has(name)) h.delete(name);
    names.clear();
    for (const [name, ranges] of groups) {
      const tint = new Highlight(...ranges);
      if (name.endsWith('-focus')) tint.priority = 1;
      h.set(name, tint);
      names.add(name);
    }
  }

  function textNodes() {
    const root = document.body || document.documentElement;
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.parentElement && SKIP.has(node.parentElement.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    const out = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node);
    return out;
  }

  function domRange(at) {
    if (!at) return null;
    const range = document.createRange();
    try { range.setStart(at.startNode, at.startOffset); range.setEnd(at.endNode, at.endOffset); } catch { return null; }
    return range;
  }

  /**
   * Curius's form (curiusForm) of each [id, Range], over the body's text nodes as its extension walks them (every one,
   * nothing skipped) → Map id → form. A range that does not start and end in text is left out (sent with its words).
   */
  function curiusForms(pairs) {
    const out = new Map(), body = document.body;
    if (!body || !pairs.length) return out;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), index = new Map(), texts = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { index.set(n, texts.length); texts.push(n.nodeValue || ''); }
    for (const [id, range] of pairs) {
      try {
        const a = index.get(range.startContainer);
        let b = index.get(range.endContainer), end = range.endOffset;
        if (b != null && end === 0 && b > 0) { b -= 1; end = texts[b].length; } // ends where a text node begins: the one before, whole
        if (a == null || b == null || b < a) continue;
        const form = curiusForm(texts, a, range.startOffset, b, end);
        if (form) out.set(id, form);
      } catch { /* left without: sent with its words, as before */ }
    }
    return out;
  }
  // The marks kept before Curius's form was (main says which have it, `curius`): theirs worked out once, as the page shows
  // them, and kept on the mark, so a highlight Curius was sent that its extension cannot find goes again (curius.cjs).
  function formsLater(pairs) {
    if (!pairs.length) return;
    const run = () => { for (const [id, form] of curiusForms(pairs.filter(([id]) => painted.has(id)))) ipcRenderer.send(CHANNELS.patch, { id, curius: form }); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5000 }); else setTimeout(run, 500);
  }

  /** Each mark found and tinted; → the ones not found. */
  function place(marks) {
    if (!marks.length) return [];
    const map = textMap(textNodes()), missed = [], formless = [];
    for (const m of marks) {
      // a note with no passage (2026-11-11): where it was typed; its "passage" is an empty range that paints nothing
      if (m && !m.quote && !m.box && spotInput(m.spot)) { painted.set(m.id, noPassage()); spots.set(m.id, spotInput(m.spot)); learn(m); continue; }
      if (!m || !m.quote || m.box) continue; // a box is no passage (boxes, below)
      const at = anchor(map.text, m.quote), range = at && domRange(rangeOf(map, at.start, at.end));
      if (range) { painted.set(m.id, range); quotes.set(m.id, m.quote); learn(m); if (!m.curius) formless.push([m.id, range]); } else missed.push(m);
    }
    reground();
    formsLater(formless);
    return missed;
  }

  /**
   * The selection's quote, Range and the page's text around it (textAround), or null: no selection, none in this page's
   * text, or longer than MAX_EXACT.
   */
  function selected() {
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0), map = textMap(textNodes());
    let from = -1, to = -1;
    for (let i = 0; i < map.segs.length; i += 1) {
      if (!range.intersectsNode(map.segs[i].node)) { if (from >= 0) break; continue; }
      if (from < 0) from = i;
      to = i;
    }
    if (from < 0) return null;
    const a = map.segs[from].node, b = map.segs[to].node;
    const got = quoteOf(map, from, a === range.startContainer ? range.startOffset : 0, to, b === range.endContainer ? range.endOffset : b.data.length);
    return got && { quote: got.quote, range: domRange(rangeOf(map, got.start, got.end)), pageText: textAround(map.text, got.start, got.end) };
  }

  ipcRenderer.on(CHANNELS.quote, (_event, nonce) => {
    let got = null;
    try { got = selected(); } catch { got = null; }
    pending = got ? { nonce, range: got.range } : null;
    ipcRenderer.send(CHANNELS.quote, { nonce, quote: got ? got.quote : null });
  });
  // the selection as it is now, for an @bart turn: nothing is tinted or kept
  ipcRenderer.on(CHANNELS.selection, (_event, nonce) => {
    let got = null;
    try { got = selected(); } catch { got = null; }
    ipcRenderer.send(CHANNELS.selection, { nonce, quote: got ? got.quote : null, pageText: got ? got.pageText : '' });
  });
  // A guide's section: found in the text, run to its next heading (sectionEnd) or its paragraph's end, tinted, and scrolled
  // to its start, a little below the window's top (2026-10-15, David: the tint alone, not find's orange on its first
  // words, which Stage no longer runs once this has shown it). → whether it was found and shown
  // 2026-10-16 (Hudson: a Read link into an HTML file sometimes did not scroll): the first place the words are that is
  // drawn; one in a hidden menu or a display:none copy is passed over.
  const drawn = (range) => {
    const el = range.startContainer.parentElement;
    if (el && typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) return false;
    return [...range.getClientRects()].some((r) => r.width > 0 || r.height > 0);
  };
  /**
   * A section's tint (2026-10-15; 2026-11-11 for a guide's list too): the first drawn place `words` are in the page, run
   * to just before `to` (the words the next section starts with: a guide's, within SECTION_MAX characters after it), else
   * to just before the next heading at the level of the one above it or higher, inside what holds both (else the page's
   * article or main), else its paragraph. → { tint (a Range), range (the start words'), from (their element) }, or null.
   */
  function sectionOf(map, words, to = '') {
    let range = null, start = -1, startEnd = -1;
    for (const one of matchWords(map.text, words)) {
      const r = domRange(rangeOf(map, one.start, one.end));
      if (r && drawn(r)) { range = r; start = one.start; startEnd = one.end; break; }
    }
    if (!range) return null;
    const from = range.startContainer.parentElement;
    const tint = document.createRange();
    tint.setStart(range.startContainer, range.startOffset);
    // a guide's `to`: the next section's words, after these (sectionSpans' rule, ../../renderer/model/find.js)
    const next = to ? matchWords(map.text, to).find((one) => one.start >= startEnd && one.start - start <= SECTION_MAX) : null;
    const stopAt = next && rangeOf(map, next.start, next.end);
    if (stopAt) { tint.setEnd(stopAt.startNode, stopAt.startOffset); return { tint, range, from }; }
    // The section stays inside what holds both its words and the heading above them (an article's body), else inside the
    // page's article or main: a sidebar, the tags or the footer are no part of it, even inside the same <article>.
    const offsetOf = (node) => { const seg = map.segs.find((one) => node.contains(one.node)); return seg ? seg.start : -1; };
    const headingsIn = (root) => [...root.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((el) => ({ el, at: offsetOf(el), level: Number(el.tagName[1]) })).filter((one) => one.at >= 0).sort((a, b) => a.at - b.at);
    const above = [...headingsIn(document)].reverse().find((one) => one.at <= start);
    let holder = from && above ? from : null;
    while (holder && !holder.contains(above.el)) holder = holder.parentElement;
    if (!holder || holder === document.body || holder === document.documentElement) holder = (from && from.closest(ARTICLE)) || null;
    const headings = headingsIn(holder || document), end = sectionEnd(headings, start);
    const stop = end >= 0 && headings.find((one) => one.at === end);
    const inside = holder ? map.segs.filter((one) => holder.contains(one.node)) : [];
    const last = inside[inside.length - 1], holderEnd = last ? last.start + last.map.length : -1;
    if (stop) tint.setEndBefore(stop.el);
    else if (holder && holderEnd - start <= SECTION_MAX) tint.setEndAfter(holder.lastChild || holder); // its last section
    else {
      const block = from && from.closest(BLOCKS);
      if (block) tint.setEndAfter(block.lastChild || block); else tint.setEnd(range.endContainer, range.endOffset);
    }
    return { tint, range, from };
  }
  function showSection(words) {
    const h = registry();
    if (!h) return false;
    h.delete(SECTION);
    if (!words) return false;
    const got = sectionOf(textMap(textNodes()), words);
    if (!got) return false;
    const shown = new Highlight(got.tint);
    shown.priority = -1; // under find's matches (⌘F's), as a pdf's section is
    h.set(SECTION, shown);
    scrollToWords(got.range, got.from);
    return true;
  }
  // Every section a guide suggested for the page (2026-11-11): tinted together, lighter and under the one a link asked for
  // (SECTION), and found again when the page's text changes (a range whose words left the document); nothing scrolls.
  let sectionList = [], sectionTints = [];
  function showSections() {
    const h = registry();
    if (!h) return;
    sectionTints = [];
    if (sectionList.length) {
      const map = textMap(textNodes());
      for (const one of sectionList) { let got = null; try { got = sectionOf(map, one.find, one.to); } catch { got = null; } if (got) sectionTints.push(got.tint); }
    }
    if (!sectionTints.length) { h.delete(SECTIONS); return; }
    const shown = new Highlight(...sectionTints);
    shown.priority = -2;
    h.set(SECTIONS, shown);
  }
  const sectionsGone = () => sectionList.length > 0 && (sectionTints.length < sectionList.length || sectionTints.some((r) => !r.startContainer.isConnected || !r.endContainer.isConnected));
  ipcRenderer.on(CHANNELS.sections, (_event, list) => {
    sectionList = (Array.isArray(list) ? list : []).slice(0, MAX_SECTIONS).filter((one) => one && typeof one.find === 'string' && one.find.trim())
      .map((one) => ({ find: one.find.slice(0, MAX_EXACT), to: typeof one.to === 'string' ? one.to.slice(0, MAX_EXACT) : '' }));
    try { showSections(); } catch { /* the page's own tints stay */ }
  });
  // The section's start words a little below the top of each box that scrolls around them, the innermost first, then the
  // page: the date or heading above them in view too. The words' own place, not their block's (2026-10-16, David: an old
  // page, cs.brown.edu's, holds its whole text loose in one table cell, its "block", whose top is the page's), and at once
  // (a page's `scroll-behavior: smooth` let the second scroll cancel the first, which left the page at its top).
  function scrollToWords(range, from) {
    const pad = Math.round(Math.min(120, window.innerHeight / 6));
    const page = document.scrollingElement || document.documentElement;
    const boxes = [];
    for (let el = from; el && el !== page && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const y = getComputedStyle(el).overflowY;
      if ((y === 'auto' || y === 'scroll' || y === 'overlay') && el.scrollHeight > el.clientHeight) boxes.push(el);
    }
    boxes.push(page);
    for (const box of boxes) {
      const rect = (range.getClientRects && range.getClientRects()[0]) || range.getBoundingClientRect();
      if (!rect || (!rect.height && !rect.width)) { const at = from && from.closest(BLOCKS) || from; if (at && at.scrollIntoView) at.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }); return; }
      const top = box === page ? 0 : box.getBoundingClientRect().top;
      const by = Math.round(rect.top - top - pad);
      if (box === page) window.scrollBy({ top: by, behavior: 'instant' }); else box.scrollBy({ top: by, behavior: 'instant' });
    }
  }
  // Words not in the page yet (2026-10-16: text a page's script draws after it has loaded): the page is watched for
  // SECTION_WAIT ms, and the section shown as soon as they are there. Another passage, the person scrolling, typing or
  // clicking, or a new document ends the wait; the page is left where it is.
  let watching = null;
  function stopWatching() {
    if (!watching) return;
    watching.stop();
    watching = null;
  }
  function watchFor(words) {
    if (typeof MutationObserver !== 'function' || !document.documentElement) return;
    let queued = 0;
    const check = () => { queued = 0; let shown = false; try { shown = showSection(words); } catch { shown = false; } if (shown) stopWatching(); };
    const observer = new MutationObserver(() => { if (!queued) queued = setTimeout(check, 50); });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    const timer = setTimeout(stopWatching, SECTION_WAIT);
    const quit = () => stopWatching();
    const events = ['wheel', 'keydown', 'pointerdown', 'touchstart', 'pagehide'];
    for (const name of events) window.addEventListener(name, quit, { capture: true, passive: true });
    watching = { stop() { observer.disconnect(); clearTimeout(timer); clearTimeout(queued); for (const name of events) window.removeEventListener(name, quit, { capture: true }); } };
  }
  // { nonce, words } → { nonce, shown } (a bare string, as before 2026-10-15: no reply). Not found: answered at once, so
  // Stage's find runs as before, and watched for (watchFor).
  ipcRenderer.on(CHANNELS.section, (_event, asked) => {
    const nonce = asked && typeof asked === 'object' ? asked.nonce : null, words = nonce ? asked.words : asked;
    const text = typeof words === 'string' ? words.slice(0, MAX_EXACT) : '';
    stopWatching();
    let shown = false;
    try { shown = showSection(text); } catch { /* the page's own tints stay */ }
    if (nonce) ipcRenderer.send(CHANNELS.section, { nonce, shown: !!shown });
    if (!shown && text.trim()) watchFor(text);
  });
  // A highlight kept by the right-click menu's Highlight (its nonce) or put back by ⌘Z (none: found by its quote).
  ipcRenderer.on(CHANNELS.add, (_event, value) => {
    const { nonce, mark } = value || {};
    if (!mark || typeof mark.id !== 'string') return;
    const range = pending && pending.nonce === nonce ? pending.range : null;
    if (pending && pending.nonce === nonce) pending = null;
    if (range) { painted.set(mark.id, range); if (mark.quote) quotes.set(mark.id, mark.quote); learn(mark); reground(); } else place([mark]);
    drawNotes();
  });
  // a highlight as kept now (2026-11-11): its note saved elsewhere (the popup), an answer landed, one deleted
  ipcRenderer.on(CHANNELS.mark, (_event, mark) => {
    if (!mark || typeof mark.id !== 'string' || !painted.has(mark.id)) return;
    learn(mark);
    drawNotes();
  });
  ipcRenderer.on(CHANNELS.unmark, (_event, id) => {
    if (typeof id !== 'string') return;
    forget(id);
    paint();
    drawNotes();
  });

  /* ------------------------------------------------------------------------------------------- boxes (MATH-70) */
  const boxes = new Map(); // mark id → { box, el, how }
  let picked = null, sent = '', measuring = 0, lastRects = [];
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;
  const describe = (el) => ({
    tag: String(el.tagName || '').toLowerCase(),
    src: (el.getAttribute && el.getAttribute('src')) || '',
    text: spaced(el.textContent || (el.getAttribute && (el.getAttribute('alt') || el.getAttribute('aria-label'))) || '').trim().slice(0, ANCHOR_TEXT),
  });
  const unique = (selector) => { try { return document.querySelectorAll(selector).length === 1; } catch { return false; } };
  /** A selector that finds `el`: its id when that is the page's only one, else tag:nth-of-type steps up to one that has. */
  function selectorOf(el) {
    const steps = [];
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) {
      const tag = at.tagName.toLowerCase();
      if (at.id && typeof CSS !== 'undefined' && CSS.escape && unique(`#${CSS.escape(at.id)}`)) { steps.unshift(`#${CSS.escape(at.id)}`); break; }
      if (tag === 'html' || tag === 'body') { steps.unshift(tag); break; }
      let n = 1;
      for (let sib = at.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.tagName === at.tagName) n += 1;
      steps.unshift(`${tag}:nth-of-type(${n})`);
    }
    return steps.join(' > ').slice(0, 1000);
  }
  const look = () => ({
    bySelector: (selector) => document.querySelector(selector),
    describe,
    bySrc: (src) => { for (const img of document.images) if (img.getAttribute('src') === src) return img; return null; },
    width: document.documentElement ? document.documentElement.clientWidth : 0,
  });
  const docRect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height }; };
  // html::after is placed in html's containing block: the document's origin, unless html is positioned itself
  function origin() {
    const html = document.documentElement;
    if (!html || getComputedStyle(html).position === 'static') return { x: 0, y: 0 };
    const r = html.getBoundingClientRect();
    return { x: r.left + window.scrollX + html.clientLeft, y: r.top + window.scrollY + html.clientTop };
  }
  function findBox(held) {
    if (held.el && held.el.isConnected) return;
    if (held.el && resized) resized.unobserve(held.el);
    const got = refind(held.box, look());
    held.el = got.el;
    held.how = got.how;
    if (held.el && resized) resized.observe(held.el);
  }
  /** Each box found and measured; main is told where they are now (in html's containing block), when that changed. */
  function measure() {
    measuring = 0;
    const at = origin(), rects = [], missing = [];
    for (const [id, held] of boxes) {
      findBox(held);
      let r = null;
      // a box being resized is where the drag has it, and once let go, there until main has its new anchor
      if (drag && drag.id === id && drag.rect) r = { x: drag.rect.x + window.scrollX, y: drag.rect.y + window.scrollY, w: drag.rect.w, h: drag.rect.h };
      else if (held.pending) r = held.pending;
      else if (held.el) { const e = docRect(held.el); if (e.w > 0 && e.h > 0) r = placeIn(held.box, e); }
      else if (held.how === 'doc') r = held.box.doc;
      if (r) rects.push({ id, x: r.x - at.x, y: r.y - at.y, w: r.w, h: r.h }); else missing.push(id);
    }
    if (picked && !boxes.has(picked)) picked = null;
    // the notes follow the page as it reflows (2026-11-11), and a guide's sections are found again if its text changed
    try { placeNotes(); } catch { /* the page's own layout stays */ }
    try { if (sectionsGone()) showSections(); } catch { /* as it was */ }
    const html = document.documentElement;
    const size = html ? { width: html.scrollWidth, height: html.scrollHeight } : null;
    const round = (n) => Math.round(n * 10) / 10;
    const report = { rects: rects.map((r) => ({ id: r.id, x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) })), selected: picked, size, missing };
    // the box being resized and where the pointer is in the viewport: main draws its size beside it
    if (drag && drag.pointer) report.resizing = { id: drag.id, x: round(drag.pointer.x), y: round(drag.pointer.y), viewport: viewportSize() };
    lastRects = report.rects.map((r) => ({ ...r, x: r.x + at.x, y: r.y + at.y }));
    sendView();
    const text = JSON.stringify(report);
    if (text === sent) return;
    sent = text;
    ipcRenderer.send(CHANNELS.boxes, report);
  }
  function schedule() { if (!measuring) measuring = setTimeout(measure, 50); }
  function setBoxes(marks) {
    for (const held of boxes.values()) if (held.el && resized) resized.unobserve(held.el);
    boxes.clear();
    for (const m of marks) if (m && typeof m.id === 'string' && m.box) boxes.set(m.id, { box: m.box, el: null, how: 'none', pending: null });
    schedule();
  }
  const viewportSize = () => { const html = document.documentElement; return { width: html ? html.clientWidth : window.innerWidth, height: html ? html.clientHeight : window.innerHeight }; };
  /** The selected box in the viewport (CSS pixels), or null: where it is in the document, less how far the page is scrolled. */
  function pickedView() {
    const r = picked ? lastRects.find((x) => x.id === picked) : null;
    return r ? { x: r.x - window.scrollX, y: r.y - window.scrollY, w: r.w, h: r.h } : null;
  }

  // Where the selected box is in the viewport, for its card (main, views.cjs): when it changes, at most once a frame, and
  // whether the page is scrolling (main may hide the card meanwhile).
  let viewSent = '', viewFrame = 0, scrolling = false, scrollEnd = 0;
  function sendView() {
    if (viewFrame) { cancelAnimationFrame(viewFrame); viewFrame = 0; }
    const rect = pickedView();
    const round = (n) => Math.round(n * 10) / 10;
    const value = rect ? { id: picked, rect: { x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h) }, viewport: viewportSize(), scrolling } : { id: null };
    const text = JSON.stringify(value);
    if (text === viewSent) return;
    viewSent = text;
    ipcRenderer.send(CHANNELS.boxView, value);
  }
  const viewSoon = () => { if (!viewFrame) viewFrame = requestAnimationFrame(() => { viewFrame = 0; sendView(); }); };

  /**
   * Where a box drawn at `rect` (the viewport's CSS pixels) is: { box: { x, y, w, h (fractions of its anchor), anchor, doc },
   * text: the page's text under it, at most BOX_TEXT characters }.
   */
  function boxHere(rect) {
    const view = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
    const stack = document.elementsFromPoint(rect.x + rect.w / 2, rect.y + rect.h / 2);
    const chosen = chooseAnchor(stack.map((el) => ({ el, tag: String(el.tagName || '').toLowerCase(), rect: el.getBoundingClientRect() })), view);
    const doc = { x: rect.x + window.scrollX, y: rect.y + window.scrollY, w: rect.w, h: rect.h, width: document.documentElement.clientWidth };
    const box = chosen ? { ...fractionsOf(view, chosen.rect), anchor: { selector: selectorOf(chosen.el), ...describe(chosen.el) }, doc } : { x: 0, y: 0, w: 1, h: 1, anchor: null, doc };
    return { box, text: textUnder(view) };
  }
  /**
   * The words that show under `view` (viewport pixels), in the page's order, and the alt text of the pictures that show
   * there (shows: centre in the box and the viewport, visible, not covered).
   */
  function textUnder(view) {
    const parts = [];
    let length = 0;
    const viewport = viewportSize();
    const seen = new Map(); // element → whether it is visible (checkVisibility), asked once each
    const visible = (el) => {
      if (!seen.has(el)) { let on = true; try { on = typeof el.checkVisibility === 'function' ? el.checkVisibility(VISIBILITY) : true; } catch { on = true; } seen.set(el, on); }
      return seen.get(el);
    };
    const probe = (el) => ({ visible: () => visible(el), hits: (x, y) => { const at = document.elementFromPoint(x, y); return !!at && (at === el || el.contains(at)); } });
    const range = document.createRange();
    for (const node of textNodes()) {
      if (length >= BOX_TEXT) break;
      const parent = node.parentElement;
      if (!parent || !overlap(parent.getBoundingClientRect(), view)) continue;
      const words = [], look = probe(parent);
      for (const match of node.data.matchAll(/\S+/g)) {
        try { range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length); } catch { continue; }
        if (shows(range.getBoundingClientRect(), view, viewport, look)) words.push(match[0]);
      }
      if (words.length) { parts.push(words.join(' ')); length += words.join(' ').length + 1; }
    }
    for (const img of document.images) {
      const alt = spaced(img.getAttribute('alt')).trim();
      if (alt && shows(img.getBoundingClientRect(), view, viewport, probe(img), { part: true })) parts.push(`[image: ${alt}]`);
    }
    return parts.join(' ').slice(0, BOX_TEXT);
  }
  const select = (id) => {
    if (drag && drag.id !== id) endDrag(false);
    picked = id && boxes.has(id) ? id : null;
    sent = '';
    if (!picked) setCursor('');
    measure();
  };

  ipcRenderer.on(CHANNELS.box, (_event, value) => {
    const { nonce, rect } = value || {};
    let got = null;
    try { got = rect && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w > 0 && rect.h > 0 ? boxHere(rect) : null; } catch { got = null; }
    ipcRenderer.send(CHANNELS.box, { nonce, box: got ? got.box : null, text: got ? got.text : '' });
  });
  ipcRenderer.on(CHANNELS.boxSet, (_event, marks) => setBoxes(Array.isArray(marks) ? marks : []));
  // one more box, or one whose anchor main has anew (a resize): a box just drawn (`select`) is the one selected
  ipcRenderer.on(CHANNELS.boxAdd, (_event, mark) => {
    if (!mark || typeof mark.id !== 'string' || !mark.box) return;
    const held = boxes.get(mark.id);
    if (held && held.el && resized) resized.unobserve(held.el);
    boxes.set(mark.id, { box: mark.box, el: null, how: 'none', pending: null });
    if (mark.select) select(mark.id); else schedule();
  });
  ipcRenderer.on(CHANNELS.boxRemove, (_event, id) => { const held = boxes.get(id); if (held && held.el && resized) resized.unobserve(held.el); boxes.delete(id); if (drag && drag.id === id) endDrag(false); schedule(); });
  ipcRenderer.on(CHANNELS.boxSelect, (_event, id) => select(id));
  // a click on the drawing layer: a box's edge selects it, as a click on the page does; inside it, nothing
  ipcRenderer.on(CHANNELS.boxHit, (_event, point) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    select(boxAt(lastRects, point.x + window.scrollX, point.y + window.scrollY));
  });
  // main waits for the page to have painted (twice: the frame the change is in is then on screen) before a picture
  ipcRenderer.on(CHANNELS.frame, (_event, nonce) => { requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send(CHANNELS.frame, nonce))); });

  // The pointer's cursor over a handle of the selected box, or over any box's edge: main inserts a rule for it, and takes
  // it out again.
  let cursor = '';
  function setCursor(value) { if (value === cursor) return; cursor = value; ipcRenderer.send(CHANNELS.cursor, value); }
  const cursorAt = (x, y) => cursorFor(picked ? handleAt(pickedView(), x, y) : null, boxAt(lastRects, x + window.scrollX, y + window.scrollY));

  // Resizing (build 2): a press on a handle of the selected box. Its rectangle follows the pointer in the viewport (kept
  // inside it), drawn by main once a frame (LIVE_RESIZE); let go, the page says what it is kept by now and the text under
  // it, and main takes its picture and updates the mark. Until main answers it stays where it was let go.
  let drag = null, dragFrame = 0;
  function pressHandle(event) {
    const r = pickedView();
    const handle = r && handleAt(r, event.clientX, event.clientY);
    if (!handle) return false;
    drag = { id: picked, handle, start: r, from: { x: event.clientX, y: event.clientY }, rect: r, pointer: { x: event.clientX, y: event.clientY } };
    setCursor(CURSORS[handle]);
    return true;
  }
  function moveHandle(event) {
    const { width, height } = viewportSize();
    drag.rect = resizeRect(drag.start, drag.handle, event.clientX - drag.from.x, event.clientY - drag.from.y, { x: 0, y: 0, w: width, h: height });
    drag.pointer = { x: event.clientX, y: event.clientY };
    if (LIVE_RESIZE && !dragFrame) dragFrame = requestAnimationFrame(() => { dragFrame = 0; if (drag) measure(); });
  }
  function endDrag(keep = true) {
    const was = drag;
    drag = null;
    if (dragFrame) { cancelAnimationFrame(dragFrame); dragFrame = 0; }
    if (!was) return;
    const held = boxes.get(was.id), r = was.rect;
    const moved = r && (Math.abs(r.x - was.start.x) + Math.abs(r.y - was.start.y) + Math.abs(r.w - was.start.w) + Math.abs(r.h - was.start.h)) >= 1;
    if (!keep || !held || !moved) { measure(); return; }
    held.pending = { x: r.x + window.scrollX, y: r.y + window.scrollY, w: r.w, h: r.h };
    measure();
    let got = null;
    try { got = boxHere(r); } catch { got = null; }
    if (!got) { held.pending = null; measure(); return; }
    ipcRenderer.invoke(CHANNELS.boxResize, { id: was.id, rect: r, box: got.box, text: got.text }).then((answer) => answer, () => null).then((answer) => {
      if (boxes.get(was.id) !== held) return;
      if (answer && answer.box) { held.box = answer.box; if (held.el && resized) resized.unobserve(held.el); held.el = null; held.how = 'none'; }
      held.pending = null;
      measure();
    });
  }

  // A click on a box's edge selects it, and goes no further into the page; anywhere else, what was selected is not. A
  // press on the selected box's handle takes the drag the same way.
  let swallow = false;
  const stop = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  window.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !boxes.size) return;
    if (picked && pressHandle(event)) { stop(event); swallow = true; return; }
    const id = boxAt(lastRects, event.clientX + window.scrollX, event.clientY + window.scrollY);
    if (id) { stop(event); swallow = true; select(id); } else if (picked) select(null);
  }, true);
  window.addEventListener('mousemove', (event) => {
    if (drag) { stop(event); moveHandle(event); return; }
    setCursor(boxes.size ? cursorAt(event.clientX, event.clientY) : '');
  }, true);
  window.addEventListener('mouseup', (event) => {
    if (drag && event.button === 0) { stop(event); endDrag(true); setCursor(cursorAt(event.clientX, event.clientY)); return; }
    if (swallow) stop(event);
  }, true);
  window.addEventListener('click', (event) => { if (!swallow) return; stop(event); swallow = false; }, true);
  window.addEventListener('blur', () => { if (drag) endDrag(false); });
  // the page reflows, scrolls inside a box of its own, or changes size: the boxes are measured again. The page itself
  // scrolling moves no box in the document (the rule scrolls with it), but moves the selected one in the viewport.
  window.addEventListener('resize', schedule);
  // A pinch on the trackpad reaches a page as wheel events with ctrlKey, as does Ctrl + the wheel (Hudson, 2026-11-11:
  // "allow me to zoom in and out of websites and html pages too"). A page that takes them itself (a map, a canvas app:
  // it prevents the default) keeps them; else main zooms the page (views.cjs), once a frame.
  let pinched = 0, pinchFrame = 0;
  window.addEventListener('wheel', (event) => {
    if (!event.ctrlKey || event.defaultPrevented) return;
    event.preventDefault();
    pinched += event.deltaY;
    if (!pinchFrame) pinchFrame = requestAnimationFrame(() => { pinchFrame = 0; const by = pinched; pinched = 0; if (by) ipcRenderer.send(CHANNELS.zoom, by); });
  }, { passive: false });
  document.addEventListener('scroll', (event) => {
    if (!boxes.size && !ink.els.size && !sectionList.length) return;
    if (event.target !== document) { schedule(); return; }
    if (!picked) return;
    scrolling = true;
    clearTimeout(scrollEnd);
    scrollEnd = setTimeout(() => { scrolling = false; viewSoon(); }, SCROLL_END_MS);
    viewSoon();
  }, true);
  // a page given back from the back-forward cache: main has forgotten what it was told, and is told again
  window.addEventListener('pageshow', (event) => { if (!event.persisted) return; sent = ''; viewSent = ''; cursor = ''; schedule(); });
  const watchRoot = () => { if (!resized) return; if (document.documentElement) resized.observe(document.documentElement); if (document.body) resized.observe(document.body); };

  // Whether a text field has the keyboard: ⌥ is then the field's (views.cjs draws no box). A frame's own field is not seen
  // from here, so a frame with the keyboard counts as one.
  let editing = false;
  const isField = (el) => {
    if (!el) return false;
    if (ink.host && el === ink.host) return !!ink.editing; // a note being typed in (2026-11-11)
    if (el.isContentEditable) return true;
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'select' || tag === 'iframe') return true;
    return tag === 'input' && !/^(button|checkbox|radio|submit|reset|image|range|color|file|hidden)$/i.test(el.type || '');
  };
  const focusChanged = () => setTimeout(() => {
    const now = isField(document.activeElement);
    if (now !== editing) { editing = now; ipcRenderer.send(CHANNELS.editing, now); }
  }, 0);
  window.addEventListener('focusin', focusChanged, true);
  window.addEventListener('focusout', focusChanged, true);

  /* ------------------------------------------------------------------------------- notes in the page (2026-11-11) */
  // The one element this adds to the page (see the head of this file), its closed shadow root and every note in it.
  // `types`: main's note type for each font and ink ([on a light ground, on a dark one]); `current`: the style a new mark
  // gets now; `fileable`: whether this page's ink is kept at all (no keys are taken on a page whose is not); `editing`:
  // { id, field } while a note is typed in; `press`: a press on a note, { id, kind: 'press' | 'move' | 'size', … }.
  const ink = { host: null, root: null, layer: null, els: new Map(), types: null, current: null, fileable: false, font: null, editing: null, press: null, mention: null, caret: null, seq: 0, timers: new Map(), sent: new Map() };
  const running = new Map(); // mark id → [{ askId, label, failed }]: what Bart is doing on it (main's `running`)
  let pointerDown = false, down = null;
  const isTemp = (id) => String(id).startsWith('new-'); // a highlight being kept, until main answers with its id
  // Notes with no passage (2026-11-11): id → { x, y, vw } (spotInput). Each has an empty range in `painted`, so every
  // list of the page's notes holds it, and nothing of it is tinted.
  const spots = new Map();
  const noPassage = () => { const range = document.createRange(); range.setStart(document.documentElement, 0); range.collapse(true); return range; };
  let spot = null; // the empty place clicked last, until something is typed there or anything else is pressed
  const elementOf = (node) => (node ? (node.nodeType === 1 ? node : node.parentElement) : null);

  /** A mark as main gives it, into `info`: a note being typed keeps what is typed. */
  function learn(m) {
    const was = info.get(m.id);
    const typing = ink.editing && ink.editing.id === m.id;
    const note = typeof m.note === 'string' ? m.note : '';
    if (!typing) ink.sent.set(m.id, note);
    const style = m.style && typeof m.style === 'object' && ['font', 'ink', 'highlight', 'highlightStyle'].every((k) => typeof m.style[k] === 'string') ? m.style : null;
    info.set(m.id, {
      style,
      note: typing && was ? was.note : note,
      asks: Array.isArray(m.asks) ? m.asks.filter((a) => a && typeof a.id === 'string').map((a) => ({ id: a.id, title: String(a.title || '') })) : [],
      pos: m.pos && Number.isFinite(m.pos.x) && Number.isFinite(m.pos.y) ? { x: m.pos.x, y: m.pos.y } : null,
      w: Number.isFinite(m.w) ? m.w : null,
      h: Number.isFinite(m.h) ? m.h : null, // its own height (2026-11-22): the least it is, when it was sized by its corner
      ground: was ? was.ground : 'light',
    });
  }
  /** Highlight `id` gone from the page: its tint, its note, its focus. */
  function forget(id) {
    painted.delete(id); quotes.delete(id); info.delete(id); running.delete(id); spots.delete(id);
    if (focusId === id) focusId = null;
    if (ink.editing && ink.editing.id === id) ink.editing = null;
    clearTimeout(ink.timers.get(id)); ink.timers.delete(id);
    const held = ink.els.get(id);
    if (held) { held.el.remove(); ink.els.delete(id); }
  }

  // The ground (groundBehind): what is behind an element, out to html; with nothing there, the canvas, which is dark when
  // the page asks for a dark scheme only, or for either while the system's is dark.
  function darkCanvas() {
    const html = document.documentElement;
    if (!html) return false;
    const meta = document.querySelector('meta[name="color-scheme"]');
    const scheme = `${getComputedStyle(html).colorScheme || ''} ${meta ? meta.getAttribute('content') || '' : ''}`;
    if (!/\bdark\b/.test(scheme)) return false;
    return !/\blight\b/.test(scheme) || (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function groundAt(el, dark) {
    const list = [];
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) list.push(getComputedStyle(at).backgroundColor);
    return groundBehind(list, { dark });
  }
  /** Every highlight's ground measured again, its tint painted for it, its note placed again. */
  function reground() {
    const dark = darkCanvas();
    for (const [id, range] of painted) { const m = info.get(id); if (m) m.ground = groundAt(elementOf(range.startContainer), dark).ground; }
    for (const one of theirs.values()) one.ground = groundAt(elementOf(one.range.startContainer), dark).ground;
    paint();
    schedule();
  }
  // A page that changes its scheme (the system's turned dark, a theme switch setting a class on html or body): measured again.
  function watchScheme() {
    let timer = 0;
    const again = () => { clearTimeout(timer); timer = setTimeout(() => { try { reground(); } catch { /* as it was */ } }, 80); };
    try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', again); } catch { /* none */ }
    if (typeof MutationObserver !== 'function') return;
    const watcher = new MutationObserver(again);
    for (const el of [document.documentElement, document.body]) if (el) watcher.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode', 'data-color-scheme', 'data-mode', 'theme'] });
  }

  // The notes' own look, in the shadow root alone. A note has no box: a container (1px edge, small corners, a faint tint
  // that suits its ground) only while pointed at, typed in or its highlight in focus (then a 1.5px edge, the selected
  // state). The container (::before) reaches HANDLE under the note, and its handles are in that foot, part of it
  // (Hudson, 2026-11-11: "the pills on the corners are tacky they should be integrated within the container"): a grip of
  // dots at its lower left moves it, the corner's two strokes at its lower right size it; no box, edge or shadow of
  // their own. A note typed in that asks Bart lies over its own words drawn again (.ink), @bart blue as it is typed
  // ("it should turn blue immediately not after i hit send"): the field's own text is then transparent, its caret not.
  const INK_CSS = `
.layer{position:absolute;left:0;top:0;width:0;height:0;--font-sans:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Helvetica,Arial,sans-serif}
.note{position:absolute;box-sizing:border-box;margin:0;padding:2px 6px 4px;border-radius:6px;pointer-events:auto;text-align:left;text-transform:none;text-indent:0;white-space:normal;cursor:text;user-select:none;-webkit-user-select:none;
  --edge:rgba(0,0,0,.14);--tint:rgba(0,0,0,.025);--chip:#fff;--icon:#4d4d4d;--select:#000;--blue:#0070f3;--wave-lo:#a8a8a8;--wave-hi:#171717}
.note.dark{--edge:rgba(255,255,255,.24);--tint:rgba(255,255,255,.05);--chip:#262626;--icon:#d4d4d4;--select:#fff;--blue:#3291ff;--wave-lo:#6b6b6b;--wave-hi:#f2f2f2}
.note.under{background:var(--paper);box-shadow:0 0 0 1px var(--edge),0 2px 6px rgba(0,0,0,.08)}
.note::before{content:"";position:absolute;inset:0 0 -${HANDLE}px 0;z-index:-1;border-radius:6px;box-shadow:0 0 0 1px var(--edge);background:var(--tint);opacity:0;pointer-events:none}
.note.under::before{background:var(--paper);box-shadow:0 0 0 1px var(--edge),0 2px 6px rgba(0,0,0,.08)}
.note:hover::before,.note.editing::before,.note.moving::before,.note.sizing::before,.note.active::before{opacity:1;pointer-events:auto}
.note.under:hover,.note.under.editing,.note.under.moving,.note.under.active{box-shadow:none}
.note.active::before{box-shadow:0 0 0 1.5px var(--select)}
.words{position:relative}
.words b{font-weight:700}
.words i{font-style:italic}
.words code{padding:0 .25em;border-radius:4px;background:var(--edge);font:.82em/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
.words .check{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:.72em;height:.72em;min-width:13px;min-height:13px;vertical-align:-.06em;border:1.5px solid #c9c9c9;border-radius:4px;background:var(--chip);color:#fff;cursor:pointer}
.words .check.done{border-color:#0070f3;background:#0070f3}
.words .check svg{width:76%;height:76%;pointer-events:none}
.spot{position:absolute;width:1.5px;height:20px;pointer-events:none;animation:eb-spot 1.06s steps(1) infinite}
@keyframes eb-spot{50%{opacity:0}}
.words .mention{color:var(--blue);cursor:pointer}
.menu{position:absolute;z-index:3;box-sizing:border-box;min-width:220px;max-width:320px;padding:4px;border:1px solid #eaeaea;border-radius:8px;background:#fff;box-shadow:0 8px 24px rgba(0,0,0,.12);font:13px/1.4 var(--font-sans);color:#171717;pointer-events:auto;text-align:left;user-select:none;-webkit-user-select:none}
.menu .row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;white-space:nowrap}
.menu .row.on{background:#f2f2f2}
.menu .row .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.menu .row .k{flex:none;color:#8f8f8f;font-size:12px}
.menu .row.bartrow .n{color:#0070f3}
.words .link{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.15em}
.ink{position:absolute;inset:0;white-space:pre-wrap;overflow-wrap:break-word;pointer-events:none}
.field.asking{-webkit-text-fill-color:transparent}
.words{white-space:pre-wrap;overflow-wrap:break-word}
.words:empty{display:none}
.bart{color:var(--blue)}
.field{all:unset;display:block;box-sizing:border-box;width:100%;margin:0;padding:0;resize:none;overflow:hidden;white-space:pre-wrap;overflow-wrap:break-word;font:inherit;letter-spacing:inherit;color:inherit;caret-color:currentColor;cursor:text;user-select:text;-webkit-user-select:text}
.fold{display:flex;align-items:center;gap:.3em;min-width:0;color:var(--blue);white-space:nowrap;cursor:pointer}
.fold .t{min-width:0;overflow:hidden;text-overflow:ellipsis}
.fold svg{flex:none;width:.62em;height:.62em}
.fold:hover .t{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.15em}
.fold.run,.fold.failed{color:inherit}
.fold.failed .t{color:#c4372d}
.wave{color:transparent;background-image:linear-gradient(90deg,var(--wave-lo) 0%,var(--wave-lo) 38%,var(--wave-hi) 50%,var(--wave-lo) 62%,var(--wave-lo) 100%);background-size:260% 100%;background-repeat:no-repeat;-webkit-background-clip:text;background-clip:text;animation:eb-wave 2s cubic-bezier(.45,.05,.55,.95) infinite}
@keyframes eb-wave{from{background-position:100% 0}to{background-position:0 0}}
@media(prefers-reduced-motion:reduce){.wave{animation:none;background-position:50% 0}}
.grip{position:absolute;top:100%;width:${HANDLE}px;height:${HANDLE}px;display:none;align-items:center;justify-content:center;color:var(--icon);opacity:.55}
.grip svg{width:12px;height:12px;pointer-events:none}
.grip:hover{opacity:1}
.note:hover .grip,.note.editing .grip,.note.moving .grip,.note.sizing .grip,.note.active .grip{display:flex}
.grip:hover{color:var(--select)}
.move{left:3px;cursor:grab}
.size{right:0;cursor:nwse-resize}
.layer.through .note,.layer.through .note::before,.layer.through .note *{pointer-events:none!important}
.note.moving,.note.moving *{cursor:grabbing}
.note.sizing,.note.sizing *{cursor:nwse-resize}
`;
  // !important on every part: the page's own rules for `html > *` cannot move or show it.
  const HOST_LOOK = 'all:initial;display:block;position:absolute;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;overflow:visible;z-index:2147483646;pointer-events:none;transform:none;contain:none;visibility:visible;opacity:1;filter:none'.split(';').map((p) => `${p} !important`).join(';');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const GLYPH = {
    // the collapsed conversation's pointer (renderer/ui/SidebarIcons.jsx AGENTS_PATH, 24 px drawn at two thirds): the
    // document's folded chat and a pdf's folded line show the same one
    chat: 'M2.69 3.13a.33.33 0 0 1 .43-.43l10.67 4.33a.33.33 0 0 1-.04.63l-4.09 1.05a1.33 1.33 0 0 0-.95.96l-1.05 4.08a.33.33 0 0 1-.63.05z',
    move: 'M3.5 6h.01M8 6h.01M12.5 6h.01M3.5 10h.01M8 10h.01M12.5 10h.01', // a grip of six dots
    size: 'M13 5.5 5.5 13M13 10 10 13', // the corner's two strokes
    tick: 'M3.3 8.5 6.7 11.7l6-7.2', // a ticked checkbox's
  };
  function glyph(name, width = 1.5) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 16 16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', String(width)], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', GLYPH[name]);
    svg.append(path);
    return svg;
  }
  const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };

  /** The element the notes are in, made the first time a note is drawn and put back if the page took it out. */
  function ensureInk() {
    const html = document.documentElement;
    if (!html) return false;
    if (!ink.host) {
      const host = document.createElement('engelbart-ink');
      host.style.cssText = HOST_LOOK; // CSSOM, which no style-src refuses
      const root = host.attachShadow({ mode: 'closed' });
      try { const sheet = new CSSStyleSheet(); sheet.replaceSync(INK_CSS); root.adoptedStyleSheets = [sheet]; } catch { /* no constructed sheets: unstyled */ }
      const layer = make('div', 'layer');
      root.append(layer);
      Object.assign(ink, { host, root, layer });
      if (typeof MutationObserver === 'function') new MutationObserver(() => { if (ink.els.size && !ink.host.isConnected && document.documentElement) { document.documentElement.appendChild(ink.host); schedule(); } }).observe(html, { childList: true });
    }
    if (!ink.host.isConnected) html.appendChild(ink.host);
    return true;
  }

  /** Main's look ({ fileable, current, types }, or a part of it). */
  function takeLook(value) {
    if (!value || typeof value !== 'object') return;
    if (value.types && typeof value.types === 'object') ink.types = value.types;
    if ('current' in value) ink.current = value.current && typeof value.current === 'object' ? value.current : null;
    if ('fileable' in value) ink.fileable = value.fileable === true;
  }
  /** A note's type for its mark's style on a ground (main's noteType); one from before styles is Caveat in the ink. */
  function typeOf(style, ground) {
    const key = style ? `${style.font}-${style.ink}` : 'hand-auto', pair = ink.types && ink.types[key];
    const got = Array.isArray(pair) ? pair[ground === 'dark' ? 1 : 0] : '';
    return typeof got === 'string' && got ? got : `font:500 24px/1.2 '${FONT_NAME}','Caveat',cursive;letter-spacing:.2px;color:${ground === 'dark' ? '#f2f2f2' : '#1f2633'}`;
  }
  /** Caveat for the notes, once a note is drawn: its bytes from main, added to the page's fonts (FontFace: no fetch, so
   *  no font-src of the page's applies). The notes are placed again once it is in. */
  function loadFont() {
    if (ink.font) return;
    ink.font = 'loading';
    ipcRenderer.invoke(CHANNELS.font).then(async (faces) => {
      for (const one of Array.isArray(faces) ? faces : []) {
        try {
          const bytes = one.bytes;
          const face = new FontFace(FONT_NAME, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { weight: '500', style: 'normal', ...(one.range ? { unicodeRange: one.range } : {}) });
          await face.load();
          document.fonts.add(face);
        } catch { /* that part of it: the fallback's letters */ }
      }
      ink.font = 'loaded';
      fitField();
      placeNotes();
    }, () => { ink.font = null; });
  }

  /** Whether highlight `id` has a note to show: words, answers, Bart at work, or it is being typed in. */
  const hasNote = (id) => { const m = info.get(id); return !!m && ((ink.editing && ink.editing.id === id) || m.note.trim() !== '' || m.asks.length > 0 || (running.get(id) || []).length > 0); };
  function noteNode(id) {
    let held = ink.els.get(id);
    if (held) return held;
    const el = make('div', 'note'), words = make('div', 'words'), asks = make('div', 'asks');
    const move = make('span', 'grip move'), size = make('span', 'grip size');
    move.append(glyph('move', 2.2)); size.append(glyph('size', 1.5));
    move.title = 'Move'; size.title = 'Resize';
    el.dataset.id = id;
    el.append(words, asks, move, size);
    ink.layer.append(el);
    held = { el, words, asks, look: '', place: null };
    ink.els.set(id, held);
    return held;
  }
  /** A note's words (a leading @bart in blue) or its field, and a line a answer: the chat glyph and its first words; what
   *  Bart is doing in the wave. */
  function fill(id, held) {
    const m = info.get(id);
    if (ink.editing && ink.editing.id === id) {
      const e = ink.editing;
      if (!e.under) e.under = make('div', 'ink');
      if (e.field.parentNode !== held.words) held.words.replaceChildren(e.under, e.field);
      else if (e.under.parentNode !== held.words) held.words.insertBefore(e.under, e.field); // the field stays where it is: moved, it would lose the keyboard
      inkField();
    } else {
      const parts = noteParts(m.note), nodes = [];
      // a question to Bart that has its exchange under it is not drawn again above it (Hudson, 2026-11-11: "dont show the
      // og prompt since there is a hyperlink"): the line is the note now, and the popup shows the question
      const asked = !!parts.label && (m.asks.length > 0 || (running.get(id) || []).length > 0);
      // the note's line a token's line is: the words drawn start after whatever stands before them (a leading @bart)
      const whole = String(m.note == null ? '' : m.note), lineBase = (whole.slice(0, whole.length - parts.rest.length).match(/\n/g) || []).length;
      // the person's own words before the question stay, with no space left where the question was (2026-11-15)
      if (asked) { parts.label = parts.rest = ''; parts.lead = parts.lead.replace(/\s+$/, ''); }
      const words = (text, base) => {
        for (const t of mdTokens(text)) {
          if (t.kind === 'text') nodes.push(document.createTextNode(t.text));
          else if (t.kind === 'check') {
            const box = make('span', t.done ? 'check done' : 'check');
            box.dataset.line = String(t.line + base);
            box.setAttribute('role', 'checkbox');
            box.setAttribute('aria-checked', String(t.done));
            if (t.done) box.append(glyph('tick', 2));
            nodes.push(box);
          } else if (t.kind === 'mention') { const chip = make('span', 'mention', t.text); chip.dataset.lib = t.id; nodes.push(chip); }
          else nodes.push(make(t.kind === 'bold' ? 'b' : t.kind === 'italic' ? 'i' : t.kind === 'code' ? 'code' : 'span', t.kind === 'link' ? 'link' : '', t.text));
        }
      };
      if (parts.lead) words(parts.lead, 0);
      if (parts.label) nodes.push(make('span', 'bart', parts.label));
      if (parts.rest) words(parts.rest, lineBase);
      held.words.replaceChildren(...nodes);
    }
    // One line for the whole exchange (Hudson, 2026-11-11: "one response should be the conversation hyperlink, right
    // now there is a hyperlink for each message"), as a pdf's note has: what Bart is doing now, else his last answer's
    // first words, else that he gave none. It opens the exchange.
    const lines = [], runs = running.get(id) || [];
    const run = runs.find((r) => !r.failed), failed = !run && !m.asks.length && runs.find((r) => r.failed);
    if (run || failed) {
      const r = run || failed, line = make('div', r.failed ? 'fold failed' : 'fold run');
      line.dataset.run = r.askId;
      line.append(make('span', r.failed ? 't' : 't wave', r.label));
      lines.push(line);
    } else if (m.asks.length) {
      const a = m.asks[m.asks.length - 1], line = make('div', 'fold');
      line.dataset.ask = a.id;
      line.title = a.title || 'Bart';
      line.append(glyph('chat', 1.6), make('span', 't', a.title || 'Bart'));
      lines.push(line);
    }
    held.asks.replaceChildren(...lines);
    held.el.classList.toggle('editing', !!(ink.editing && ink.editing.id === id));
    held.el.classList.toggle('active', id === focusId);
  }
  /** Every note drawn as its mark has it now, and placed. */
  function drawNotes() {
    const ids = [...painted.keys()].filter(hasNote);
    if (!ids.length && !ink.host) return;
    if (!ensureInk()) return;
    for (const [id, held] of ink.els) if (!ids.includes(id)) { held.el.remove(); ink.els.delete(id); }
    for (const id of ids) fill(id, noteNode(id));
    if (ids.length) loadFont();
    placeNotes();
  }

  /** The text column a passage is in (columnIndex), in the document: { left, right, el }. */
  function columnOf(range, page, top, bottom) {
    const el = elementOf(range.startContainer);
    const block = (el && el.closest && el.closest(BLOCKS)) || el;
    const chain = [];
    for (let at = block; at && at !== document.body && at !== document.documentElement; at = at.parentElement) chain.push(at);
    if (!chain.length) return { left: 0, right: page, el: null };
    const rects = chain.map((one) => one.getBoundingClientRect());
    // Whether nothing is drawn right of `inner`, inside `outer`, beside the passage (viewport `top` to `bottom`).
    const free = (inner, outer) => {
      const x0 = rects[inner].right + 4, x1 = rects[outer].right;
      for (let up = inner; up < outer; up += 1) {
        for (const other of chain[up + 1].children) {
          if (other === chain[up] || other === ink.host) continue;
          const r = other.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0) || r.right <= x0 || r.left >= x1 || r.bottom <= top || r.top >= bottom) continue;
          if ((other.textContent || '').trim() || /^(IMG|SVG|VIDEO|CANVAS|IFRAME)$/i.test(other.tagName) || (other.querySelector && other.querySelector('img,svg,video,canvas,iframe'))) return false;
        }
      }
      return true;
    };
    // The right edge is where empty room begins; the left edge is the whole column's, as before (2026-11-11, Hudson:
    // "restore auto-no-overlap": measured from an indented block, the left margin looked wide enough for a note that
    // then lay over the paragraphs beside it).
    const i = columnIndex(rects, page, free), whole = columnIndex(rects, page);
    return { left: Math.min(rects[whole].left, rects[i].left) + window.scrollX, right: rects[i].right + window.scrollX, el: chain[i] };
  }
  /** Each note where it goes (notePlace) and clear of the others (spaceNotes), in its ground's ink. */
  function placeNotes() {
    if (!ink.layer || !ink.els.size) return;
    const html = document.documentElement, page = html.clientWidth, at = origin(), dark = darkCanvas();
    const sx = window.scrollX, sy = window.scrollY, plan = [];
    for (const [id, held] of ink.els) {
      const m = info.get(id), range = painted.get(id);
      const where = spots.get(id);
      if (where && m) {
        // where it was typed (and from there where it was moved to), across in proportion to the page's width now
        const first = { left: where.vw ? (where.x * page) / where.vw : where.x, top: where.y, width: 0, height: 0 };
        const p = notePlace({ first, last: first, column: { left: first.left, right: first.left }, page, w: m.w, pos: m.pos || { x: 0, y: 0 } });
        // until it is moved or sized by hand it is only as wide as the empty room it was typed in
        if (!Number.isFinite(m.w) && !m.pos && where.room) p.w = Math.max(NOTE_THIN, Math.min(p.w, (where.room * page) / (where.vw || page)));
        plan.push({ id, held, m, p, first, g: groundAt(html, dark) });
        continue;
      }
      let lines = null;
      try { lines = range && range.startContainer.isConnected ? lineBoxes([...range.getClientRects()]) : null; } catch { lines = null; }
      if (!m || !lines) { held.el.style.display = 'none'; held.place = null; continue; }
      const doc = (b) => ({ left: b.left + sx, top: b.top + sy, width: b.width, height: b.height });
      const first = doc(lines.first), last = doc(lines.last), col = columnOf(range, page, lines.first.top, lines.last.top + lines.last.height + 160);
      const column = { left: Math.min(col.left, lines.left + sx), right: Math.max(col.right, lines.right + sx) };
      const p = notePlace({ first, last, column, page, w: m.w, pos: m.pos });
      // in a margin, the ground of what holds the column; under the passage, the passage's own
      const behind = p.side === 'right' || p.side === 'left' ? (col.el && col.el.parentElement) || html : elementOf(range.startContainer);
      plan.push({ id, held, m, p, first, g: groundAt(behind, dark) });
    }
    // widths and type first, then every height read at once, then the tops
    for (const { id, held, m, p, g } of plan) {
      const look = typeOf(m.style, g.ground), key = `${look}|${g.rgb.join(',')}`;
      if (held.look !== key) { held.el.style.cssText = look; held.el.style.setProperty('--paper', `rgb(${g.rgb.join(',')})`); held.look = key; }
      held.el.classList.toggle('dark', g.ground === 'dark');
      held.el.classList.toggle('under', p.side === 'under');
      held.el.classList.toggle('active', id === focusId);
      held.el.style.display = '';
      held.el.style.left = `${Math.round(p.x - at.x)}px`;
      held.el.style.width = `${Math.round(p.w)}px`;
      held.el.style.minHeight = Number.isFinite(m.h) ? `${Math.round(m.h)}px` : '';
    }
    fitField();
    for (const one of plan) one.h = one.held.el.offsetHeight;
    // a note under its passage keeps off every highlighted passage, its own and the others' near it
    const passages = [];
    if (plan.some((one) => one.p.side === 'under')) {
      for (const range of painted.values()) {
        let rects = [];
        try { rects = [...range.getClientRects()]; } catch { rects = []; }
        for (const r of rects) if (r.width > 0.5 && r.height > 0.5) passages.push({ x: r.left + sx, w: r.width, top: r.top + sy, h: r.height });
      }
    }
    const tops = spaceNotes(plan.map((one) => ({ id: one.id, x: one.p.x, w: one.p.w, want: one.p.y, h: one.h, fixed: one.p.side === 'moved' })), NOTE_SPACE, passages);
    for (const one of plan) {
      const top = tops.get(one.id);
      one.held.el.style.top = `${Math.round(top - at.y)}px`;
      one.held.place = { x: one.p.x, y: top, w: one.p.w, side: one.p.side, first: one.first };
    }
  }
  let placeFrame = 0;
  const placeSoon = () => { if (!placeFrame) placeFrame = requestAnimationFrame(() => { placeFrame = 0; placeNotes(); }); };

  /* typing a note */
  function fitField() {
    const field = ink.editing && ink.editing.field;
    if (!field || !field.isConnected) return;
    field.style.height = '0px';
    field.style.height = `${field.scrollHeight}px`;
  }
  /** The field's words drawn again under it while they ask Bart, @bart in blue as it is typed; else the field's own show. */
  function inkField() {
    const e = ink.editing;
    if (!e || !e.under) return;
    const parts = noteParts(e.field.value);
    e.field.classList.toggle('asking', !!parts.label);
    if (!parts.label) { e.under.replaceChildren(); return; }
    const lead = e.field.value.slice(0, e.field.value.length - parts.rest.length - parts.label.length);
    // a last line break shows as a line only with something after it
    e.under.replaceChildren(document.createTextNode(lead), make('span', 'bart', parts.label), document.createTextNode(/\n$/.test(parts.rest) ? `${parts.rest}\u200b` : parts.rest));
  }
  /** Highlight `id`'s note typed in, `append` put at its end, the caret after it. */
  function editNote(id, append = '') {
    const m = info.get(id);
    if (!m || !ensureInk()) return;
    if (ink.editing && ink.editing.id !== id) endEdit();
    if (!ink.editing) {
      const field = make('textarea', 'field');
      field.rows = 1;
      field.spellcheck = false;
      field.value = m.note || '';
      ink.editing = { id, field };
    }
    const { field } = ink.editing;
    if (append) { field.value += append; m.note = field.value; saveSoon(id); }
    drawNotes();
    try { field.focus({ preventScroll: true }); const n = field.value.length; field.setSelectionRange(n, n); } catch { /* gone */ }
    focusChanged();
    askMention(); // the letter that opened the note may be an `@` (no input event tells of it: it was put in, not typed)
  }
  /** The note being typed in left: kept as it is, and drawn. */
  function endEdit() {
    const e = ink.editing;
    if (!e) return;
    closeMention();
    ink.editing = null;
    const m = info.get(e.id);
    if (m) { m.note = e.field.value; flushNote(e.id); }
    try { e.field.blur(); } catch { /* gone */ }
    // a note with no passage is its words: emptied, it goes (one main has not named yet goes once it has, rekey)
    if (m && spots.has(e.id) && !m.note.trim() && !m.asks.length && !isTemp(e.id)) { removeHighlight(e.id); focusChanged(); return; }
    drawNotes();
    focusChanged();
  }
  /* the @ menu (2026-11-11, Hudson: "allow me to @mention things in annotations too and have the search modal pop up
     like it does in middle canvas"): under the note being typed in, the library's rows for the words after the `@` (main
     finds them), and Bart at the start of a note. A pick writes the mention as a document does. */
  function closeMention() {
    const open = ink.mention;
    ink.mention = null;
    if (open && open.el) open.el.remove();
  }
  function askMention() {
    const e = ink.editing;
    const at = e ? mentionQuery(e.field.value, e.field.selectionStart) : null;
    if (!at) { closeMention(); return; }
    const seq = (ink.seq += 1), was = ink.mention;
    ink.mention = { id: e.id, start: at.start, query: at.query, rows: was && was.id === e.id ? was.rows : [], idx: 0, seq, el: was ? was.el : null };
    // the agents a note may start with, as a document's menu offers them (not Brainstorm or Discover). A note with no
    // passage asks too (Hudson, 2026-11-12: "@bart and @create dont work with the type anywhere annotations"): about the
    // page, with the words nearest where it was typed.
    // Anywhere in the note since 2026-11-15, after a space or a line break, while nothing before it asks already.
    const before = e.field.value.slice(0, at.start), first = !/\S$/.test(before) && !askOf(before);
    const verbs = first ? ['bart', 'create'].filter((name) => name.startsWith(at.query.toLowerCase())) : [];
    Promise.resolve(ipcRenderer.invoke(CHANNELS.mention, at.query)).catch(() => []).then((rows) => {
      const open = ink.mention;
      if (!open || open.seq !== seq) return;
      const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r.id === 'string' && typeof r.name === 'string').slice(0, 8);
      open.rows = [...verbs.map((name) => ({ bart: true, verb: name, name: name === 'create' ? 'Create' : 'Bart', type: name === 'create' ? 'Make a file' : 'Ask' })), ...list];
      open.idx = 0;
      drawMention();
    });
  }
  function drawMention() {
    const open = ink.mention, held = open && ink.els.get(open.id);
    if (!open || !held || !ink.layer) return;
    if (!open.rows.length) { if (open.el) { open.el.remove(); open.el = null; } return; }
    if (!open.el) { open.el = make('div', 'menu'); ink.layer.append(open.el); }
    open.el.replaceChildren(...open.rows.map((row, i) => {
      const el = make('div', `row${i === open.idx ? ' on' : ''}${row.bart ? ' bartrow' : ''}`);
      el.dataset.row = String(i);
      el.append(make('span', 'n', row.bart ? `@${row.verb}` : row.name), make('span', 'k', String(row.type || '')));
      return el;
    }));
    const box = held.el.getBoundingClientRect(), at = origin();
    open.el.style.left = `${Math.round(box.left + window.scrollX - at.x)}px`;
    open.el.style.top = `${Math.round(box.bottom + window.scrollY - at.y + HANDLE + 4)}px`;
  }
  function pickMention(row) {
    const open = ink.mention, e = ink.editing;
    if (!open || !e || !row) return;
    const field = e.field, end = field.selectionStart;
    field.setRangeText(row.bart ? `@${row.verb} ` : `${mentionToken(row.name, row.id)} `, open.start, Math.max(open.start, end), 'end');
    const m = info.get(e.id);
    if (m) { m.note = field.value; saveSoon(e.id); }
    closeMention();
    inkField(); fitField(); placeSoon();
    try { field.focus({ preventScroll: true }); } catch { /* gone */ }
  }
  function saveSoon(id) {
    clearTimeout(ink.timers.get(id));
    ink.timers.set(id, setTimeout(() => flushNote(id), NOTE_SAVE_MS));
  }
  function flushNote(id) {
    clearTimeout(ink.timers.get(id));
    ink.timers.delete(id);
    const m = info.get(id);
    if (!m || isTemp(id) || ink.sent.get(id) === m.note) return;
    ink.sent.set(id, m.note);
    ipcRenderer.send(CHANNELS.patch, { id, note: m.note });
  }
  /** The page's text around highlight `id`, as a selection's comes with it, for an @bart asked from its note. */
  function pageTextOf(id) {
    const quote = quotes.get(id);
    if (!quote) return spots.has(id) ? pageTextAt(spots.get(id)) : '';
    const map = textMap(textNodes()), at = anchor(map.text, quote);
    return at ? textAround(map.text, at.start, at.end) : '';
  }
  /** The page's text around a note with no passage: about PAGE_TEXT characters from the first words at or under where it was typed. */
  function pageTextAt(where) {
    const map = textMap(textNodes());
    if (!map.segs.length) return '';
    const y = where.y - window.scrollY, range = document.createRange();
    let start = map.segs[map.segs.length - 1].start;
    for (const seg of map.segs) {
      let box = null;
      try { range.selectNodeContents(seg.node); box = range.getBoundingClientRect(); } catch { box = null; }
      if (box && (box.width || box.height) && box.bottom >= y) { start = seg.start; break; }
    }
    return textAround(map.text, start, start);
  }
  /** @bart from highlight `id`'s note (Enter): main saves the note and asks (views.cjs, as the card asked). */
  function askFrom(id) {
    const m = info.get(id), question = m && noteQuestion(m.note);
    if (!question) return;
    if (isTemp(id)) { m.askAfter = true; return; } // asked once main has kept it
    let pageText = '';
    try { pageText = pageTextOf(id); } catch { pageText = ''; }
    clearTimeout(ink.timers.get(id)); ink.timers.delete(id);
    ink.sent.set(id, m.note);
    ipcRenderer.send(CHANNELS.ask, { id, question, note: m.note, pageText });
  }

  /* keeping a selection */
  /** The selection kept as a highlight in the style of the moment, `note` its first words (the note opened, typed in);
   *  tinted at once, and named by main once it has kept it. */
  function keepSelection(got, note) {
    const id = `new-${(ink.seq += 1)}`;
    painted.set(id, got.range); quotes.set(id, got.quote);
    info.set(id, { style: ink.current, note, asks: [], pos: null, w: null, ground: 'light' });
    const selection = document.getSelection();
    if (selection) selection.removeAllRanges();
    reground();
    if (note) editNote(id); else focusHighlight(id);
    let curius = null;
    try { curius = curiusForms([[id, got.range]]).get(id) || null; } catch { curius = null; }
    ipcRenderer.invoke(CHANNELS.keep, { quote: got.quote, note, ...(curius ? { curius } : {}) }).then((mark) => mark, () => null).then((mark) => {
      if (!painted.has(id)) return;
      if (!mark || typeof mark.id !== 'string') { forget(id); paint(); drawNotes(); return; }
      rekey(id, mark, note);
    });
  }
  /** A note started at an empty place of the page (`at`, a spot), `note` its first letter; named by main once kept. */
  function keepSpot(at, note) {
    if (!ensureInk()) return;
    const id = `new-${(ink.seq += 1)}`;
    painted.set(id, noPassage()); spots.set(id, at);
    info.set(id, { style: ink.current, note, asks: [], pos: null, w: null, ground: 'light' });
    editNote(id);
    ipcRenderer.invoke(CHANNELS.keep, { spot: at, note }).then((mark) => mark, () => null).then((mark) => {
      if (!painted.has(id)) return;
      if (!mark || typeof mark.id !== 'string') { forget(id); drawNotes(); return; }
      rekey(id, mark, note);
    });
  }
  /** The empty place clicked (or none): a caret blinks there until something is typed or pressed. */
  function setSpot(at) {
    spot = at;
    if (!at) { if (ink.caret) { ink.caret.remove(); ink.caret = null; } return; }
    if (!ensureInk()) { spot = null; return; }
    if (!ink.caret) { ink.caret = make('div', 'spot'); ink.layer.append(ink.caret); }
    const o = origin();
    ink.caret.style.left = `${Math.round(at.x - o.x)}px`;
    ink.caret.style.top = `${Math.round(at.y - o.y - 10)}px`;
    ink.caret.style.background = darkCanvas() ? '#f2f2f2' : '#171717';
  }
  /** Whether a click at (x, y) in the viewport is on none of the page's words or pictures: an empty place. */
  function emptyAt(target, x, y) {
    if (!target || !target.closest || target.closest('a[href],button,input,textarea,select,label,summary,img,svg,video,audio,canvas,iframe,object,embed,[contenteditable],[role="button"],[role="link"],[role="tab"],[onclick]')) return false;
    try {
      const range = document.createRange();
      range.selectNodeContents(target);
      return ![...range.getClientRects()].some((r) => r.width > 0 && r.height > 0 && x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2);
    } catch { return false; }
  }
  /** A highlight being kept named by main (`mark`, as kept: the same passage kept before is that one, its note first). */
  function rekey(temp, mark, sent) {
    const range = painted.get(temp), was = info.get(temp), held = ink.els.get(temp);
    const twin = painted.has(mark.id);
    const field = ink.editing && ink.editing.id === temp ? ink.editing.field : null;
    const where = spots.get(temp);
    painted.delete(temp); quotes.delete(temp); info.delete(temp); ink.els.delete(temp); spots.delete(temp);
    if (where && !twin) spots.set(mark.id, where);
    clearTimeout(ink.timers.get(temp)); ink.timers.delete(temp);
    if (!twin) painted.set(mark.id, range);
    if (mark.quote) quotes.set(mark.id, mark.quote);
    if (held) { if (twin) held.el.remove(); else { held.el.dataset.id = mark.id; ink.els.set(mark.id, held); } }
    if (focusId === temp) focusId = mark.id;
    if (field) ink.editing = null; // learn() takes main's note as kept
    learn(mark);
    const now = info.get(mark.id), kept = now.note, typed = field ? field.value : was.note;
    now.ground = was.ground;
    // what was typed is the note; under a note the same passage had before, after it
    now.note = kept && kept !== sent ? `${kept}\n${typed}`.trim() : typed;
    if (field) { ink.editing = { id: mark.id, field }; if (field.value !== now.note) field.value = now.note; }
    paint();
    drawNotes();
    flushNote(mark.id);
    if (was.askAfter) askFrom(mark.id);
    // a note with no passage left empty before main had named it: it goes
    if (spots.has(mark.id) && !now.note.trim() && !(ink.editing && ink.editing.id === mark.id)) removeHighlight(mark.id);
  }
  function focusHighlight(id) {
    if (focusId === id) return;
    focusId = id;
    paint();
    for (const [one, held] of ink.els) held.el.classList.toggle('active', one === id);
  }
  function removeHighlight(id) {
    if (!id || isTemp(id)) return;
    ipcRenderer.send(CHANNELS.remove, id); // ⌘Z (main's) puts it back
    forget(id);
    paint();
    drawNotes();
  }

  /* the page's events, before the page's own (registered first: this runs before any script of the page's) */
  const fieldNode = (node) => { const el = elementOf(node); return !!(el && el.closest && el.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')); };
  const onInk = (event) => !!ink.host && event.target === ink.host; // in the notes (the shadow root's events reach the page as its host's)
  const inkAt = (event) => { const el = ink.root && typeof ink.root.elementFromPoint === 'function' ? ink.root.elementFromPoint(event.clientX, event.clientY) : null; return el && el.closest ? el : null; };
  /** A settled selection with text, outside any field and the notes, on a page whose ink is kept. */
  function settledSelection() {
    if (!ink.fileable || pointerDown) return false;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    if (ink.host && (selection.anchorNode === ink.host || selection.focusNode === ink.host)) return false;
    return !fieldNode(selection.anchorNode) && !fieldNode(selection.focusNode) && String(selection).trim() !== '';
  }
  function onKey(event) {
    if (onInk(event)) {
      // a key in a note: the note's alone, the page's shortcuts never see it (its default, the typing, still happens)
      event.stopImmediatePropagation();
      const e = ink.editing;
      if (event.type !== 'keydown' || !e || event.isComposing) return;
      // the @ menu's keys first, while it is open: ↑ ↓ move, Enter or Tab picks, Escape closes it alone (as a document's)
      const menu = ink.mention && ink.mention.rows.length ? ink.mention : null;
      if (menu) {
        const n = menu.rows.length;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); menu.idx = (menu.idx + (event.key === 'ArrowDown' ? 1 : n - 1)) % n; drawMention(); return; }
        if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pickMention(menu.rows[menu.idx] || menu.rows[0]); return; }
        if (event.key === 'Escape') { event.preventDefault(); closeMention(); return; }
      }
      if (event.key === 'Escape') { event.preventDefault(); endEdit(); return; }
      // Enter asks with the caret at or after the agent's name; before it, it is a new line in the person's own words
      const ask = event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey ? askOf(e.field.value) : null;
      if (ask && e.field.selectionStart >= ask.start) {
        event.preventDefault();
        const m = info.get(e.id);
        if (!m || !noteQuestion(e.field.value)) return;
        m.note = e.field.value;
        const id = e.id;
        endEdit();
        askFrom(id);
      }
      return;
    }
    if (event.type !== 'keydown') return;
    const action = pageKey({ key: event.key, meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, composing: event.isComposing },
      { selection: settledSelection(), focused: !!focusId && painted.has(focusId), spot: !!spot, field: editing || isField(document.activeElement), marks: painted.size > 0 });
    if (!action) return;
    if (action === 'next' || action === 'prev') {
      // the person's highlights and notes, each where its passage (or, with none, its place) is; the one gone to is in
      // focus as a click on it puts it, and brought into view with room over it
      const list = [];
      for (const [id, range] of painted) {
        const at = spots.get(id);
        if (at) { list.push({ id, top: at.y, left: at.x }); continue; }
        let box = null;
        try { box = range.getClientRects()[0] || null; } catch { box = null; }
        if (box) list.push({ id, top: box.top + window.scrollY, left: box.left + window.scrollX });
      }
      const to = stepMark(list, focusId, action === 'next' ? 1 : -1, window.scrollY);
      if (!to) return; // none that way: the key is the page's
      stop(event);
      const where = list.find((m) => m.id === to);
      focusHighlight(to);
      const view = window.innerHeight || document.documentElement.clientHeight;
      if (where.top < window.scrollY + 60 || where.top > window.scrollY + view - 120) window.scrollTo({ top: Math.max(0, where.top - Math.round(view / 3)), behavior: 'smooth' });
      return;
    }
    if (action === 'spot' || action === 'unspot') {
      stop(event);
      const at = spot;
      setSpot(null);
      if (action === 'spot' && at) keepSpot(at, event.key);
      return;
    }
    if (action === 'keep' || (action === 'type' && settledSelection())) {
      let got = null;
      try { got = selected(); } catch { got = null; }
      if (!got || !got.range) return; // not this page's text: the key is the page's
      event.preventDefault(); event.stopImmediatePropagation();
      const held = holdingHighlight(painted, got.range); // inside a highlight kept already: that one, never a second
      if (held) { document.getSelection().removeAllRanges(); if (action === 'type') editNote(held, event.key); else focusHighlight(held); return; }
      keepSelection(got, action === 'type' ? event.key : '');
      return;
    }
    event.preventDefault(); event.stopImmediatePropagation();
    if (action === 'drop') { const selection = document.getSelection(); if (selection) selection.removeAllRanges(); }
    else if (action === 'remove') removeHighlight(focusId);
    else if (action === 'blur') focusHighlight(null);
    else if (action === 'edit') editNote(focusId);
    else if (action === 'type') editNote(focusId, event.key);
  }
  function onInput(event) {
    if (!onInk(event)) return;
    event.stopImmediatePropagation();
    const e = ink.editing;
    if (event.type !== 'input' || !e) return;
    const m = info.get(e.id);
    if (m) { m.note = e.field.value; saveSoon(e.id); }
    inkField();
    fitField();
    placeSoon();
    askMention();
  }
  /** Where a note is now from its passage's first line (a `pos`). */
  const offsetOf = (held) => (held && held.place ? { x: Math.round(held.place.x - held.place.first.left), y: Math.round(held.place.y - held.place.first.top) } : { x: 0, y: 0 });
  function onDown(event) {
    if (event.type === 'mousedown') { pointerDown = event.button === 0; down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null; if (spot) setSpot(null); }
    if (!onInk(event)) {
      // a press anywhere else: the note being typed is left (kept), the highlight in focus let go (a click on one puts it
      // back, on the press's end)
      if (event.type === 'mousedown' && event.button === 0) {
        if (ink.editing) endEdit();
        if (focusId) focusHighlight(null);
        // a press in the page may drag a selection on: until it is let go the notes let the pointer through (Hudson,
        // 2026-11-11: "it wont let me keep highlighting because there is a note there")
        if (ink.layer) ink.layer.classList.add('through');
      }
      return;
    }
    event.stopImmediatePropagation();
    if (event.type !== 'mousedown') return;
    pointerDown = false;
    if (event.button !== 0) return;
    const el = inkAt(event), note = el && el.closest('.note'), id = note && note.dataset.id, held = id && ink.els.get(id);
    const menuRow = el && el.closest('.menu .row');
    if (menuRow) { event.preventDefault(); const open = ink.mention; if (open) pickMention(open.rows[Number(menuRow.dataset.row)]); return; } // the field keeps the keyboard
    if (!held || isTemp(id)) return;
    if (el.closest('.field')) return; // the caret goes where it was pressed
    event.preventDefault(); // no selection starts in the page from a note
    if (ink.editing && ink.editing.id !== id) endEdit();
    const fold = el.closest('[data-ask],[data-run]');
    const check = el.closest('.check');
    const chip = el.closest('.mention');
    const kind = el.closest('.grip.move') ? 'move' : el.closest('.grip.size') ? 'size' : 'press';
    // off the note's own words (its edge, its foot, the room after a line's end): a click there opens its exchange
    let onWords = false;
    try { const range = document.createRange(); range.selectNodeContents(held.words); onWords = !!el.closest('.check') || [...range.getClientRects()].some((r) => event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top && event.clientY <= r.bottom); } catch { onWords = !!el.closest('.words'); }
    // (how far under the pointer the note's lower edge is: sized, the edge is kept that far under it)
    const under = held.el.getBoundingClientRect().bottom - event.clientY;
    ink.press = { id, kind, onWords, under, lib: chip ? chip.dataset.lib : null, check: check ? Number(check.dataset.line) : null, from: inDoc(event), start: offsetOf(held), w: held.place ? held.place.w : NOTE_W, left: held.place ? held.place.x : null, fold: fold ? { ask: fold.dataset.ask || null, run: fold.dataset.run || null } : null };
    if (kind !== 'press') held.el.classList.add(kind === 'move' ? 'moving' : 'sizing');
  }
  // A handle stays under the pointer that holds it (2026-11-20, Hudson: "when I'm dragging the annotation … where my
  // cursor is should be where the corner is"). A note in a thin margin is drawn narrower than its own width, and one
  // moved or sized went to that width at the first step: 84px became 240, its words took a third of the lines, and the
  // handle under it was 300px from the pointer. A note dragged is now as wide as it is drawn (kept on its mark with
  // where it was put, as a pdf's is), a sizing starts from that width and goes under NOTE_MIN only as far as it was,
  // and stops at the page's side (past it the note's left edge went the other way). The pointer is read in the
  // document, so a page scrolled under a drag leaves the handle where it is held.
  // 2026-11-22 (Hudson: "the 2-directional arrow that I use to drag, goes off of the corner ... It should just stay
  // attached to the corner"): a note's height was its words' alone, so sized, its lower edge went up as they wrapped into
  // fewer lines and stayed put when the pointer went down, and the corner left the pointer. The corner now sizes both
  // ways: the note's own height (`h`, kept on its mark with its width) is where the pointer holds its lower edge. It is
  // never less than its words need: narrowed until they need more room than that, the note grows past the pointer.
  const inDoc = (event) => ({ x: event.clientX + window.scrollX, y: event.clientY + window.scrollY });
  const ownWidth = (m, p) => { if (!Number.isFinite(m.w)) { m.w = Math.round(p.w); p.kept = true; } };
  function onMove(event) {
    const p = ink.press;
    if (!p) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const at = inDoc(event), dx = at.x - p.from.x, dy = at.y - p.from.y, m = info.get(p.id), held = ink.els.get(p.id);
    if (!m || !held) return;
    if (p.kind === 'press') {
      if (Math.abs(dx) <= PRESS_MOVE && Math.abs(dy) <= PRESS_MOVE) return;
      p.kind = 'move'; // a press on the words that moves is a move
      held.el.classList.add('moving');
    }
    p.dragged = true;
    ownWidth(m, p);
    if (p.kind === 'move') m.pos = { x: Math.round(p.start.x + dx), y: Math.round(p.start.y + dy) };
    else {
      m.pos = p.start; // sized, it stays where it is and grows to the right
      const room = p.left == null ? NOTE_MAX : document.documentElement.clientWidth - NOTE_EDGE - p.left;
      m.w = Math.round(clampTo(p.w + dx, Math.min(NOTE_MIN, p.w), Math.max(p.w, Math.min(NOTE_MAX, room))));
      // its lower edge under the pointer, measured from where the note's top is now: a note at the page's end makes the
      // page longer or shorter as it is sized, and the page moves under the pointer
      m.h = Math.round(clampTo(event.clientY + p.under - held.el.getBoundingClientRect().top, NOTE_H_MIN, NOTE_H_MAX));
    }
    placeSoon();
  }
  function onUp(event) {
    const p = ink.press;
    if (p || onInk(event)) event.stopImmediatePropagation();
    if (event.type === 'mouseup' && event.button === 0) { pointerDown = false; if (ink.layer) ink.layer.classList.remove('through'); }
    if (!p || event.type !== 'mouseup' || event.button !== 0) return;
    ink.press = null;
    const held = ink.els.get(p.id), m = info.get(p.id);
    if (held) held.el.classList.remove('moving', 'sizing');
    if (!m) return;
    if (p.kind === 'press') {
      // a click: on an answer's line its exchange (main's popup), else the note is typed in
      // (Hudson, 2026-11-11: "clicking on note whitespace … should open it as a popup modal like clicking on the hyperlink does")
      const last = m.asks.length ? m.asks[m.asks.length - 1].id : ((running.get(p.id) || [])[0] || {}).askId;
      if (p.lib) ipcRenderer.send(CHANNELS.openItem, p.lib); // a mention: its item opens, as in a document
      else if (p.check != null && Number.isFinite(p.check)) {
        // a checkbox ticked or cleared: the note's text changes, as a document's does
        const next = toggleCheck(m.note, p.check);
        if (next !== m.note) { m.note = next; ipcRenderer.send(CHANNELS.patch, { id: p.id, note: next }); drawNotes(); }
      } else if (p.fold) ipcRenderer.send(CHANNELS.open, { id: p.id, askId: p.fold.ask || p.fold.run });
      else if (!p.onWords && last) ipcRenderer.send(CHANNELS.open, { id: p.id, askId: last });
      else editNote(p.id);
      return;
    }
    // a handle pressed and let go where it was changes nothing
    if (p.dragged) ipcRenderer.send(CHANNELS.patch, p.kind === 'move' && !p.kept ? { id: p.id, pos: m.pos } : { id: p.id, w: m.w, pos: m.pos, ...(p.kind === 'size' && Number.isFinite(m.h) ? { h: m.h } : {}) });
    placeNotes();
  }
  for (const name of ['keydown', 'keyup', 'keypress']) window.addEventListener(name, onKey, true);
  for (const name of ['beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'paste', 'copy', 'cut', 'select', 'selectstart']) window.addEventListener(name, onInput, true);
  for (const name of ['mousedown', 'pointerdown', 'touchstart', 'dblclick', 'auxclick', 'contextmenu']) window.addEventListener(name, onDown, true);
  window.addEventListener('mousemove', onMove, true);
  for (const name of ['mouseup', 'pointerup', 'click']) window.addEventListener(name, onUp, true);
  ipcRenderer.on(CHANNELS.look, (_event, value) => takeLook(value));
  // what Bart is doing on each mark ([{ markId, askId, label, failed }]): its note says so, in the wave
  ipcRenderer.on(CHANNELS.running, (_event, list) => takeRunning(list));
  function takeRunning(list) {
    const was = new Set(running.keys());
    running.clear();
    for (const r of Array.isArray(list) ? list.slice(0, 500) : []) {
      if (!r || typeof r.markId !== 'string' || typeof r.askId !== 'string') continue;
      if (!running.has(r.markId)) running.set(r.markId, []);
      running.get(r.markId).push({ askId: r.askId, label: String(r.label || 'Bart · Thinking').slice(0, 200), failed: r.failed === true });
    }
    if (running.size || was.size) drawNotes();
  }

  /** A click's end (2026-11-11): on a highlight's tinted text (no selection made, no link or control) that highlight is in
   *  focus, for Backspace to remove or a key to write its note. */
  function clicked(event, from) {
    const selection = document.getSelection();
    const plain = from && event.button === 0 && event.detail <= 1 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && Math.abs(event.clientX - from.x) <= CLICK_SLOP && Math.abs(event.clientY - from.y) <= CLICK_SLOP;
    const target = elementOf(event.target);
    if (!plain || (selection && !selection.isCollapsed) || (target && target.closest && target.closest('a[href],button,input,textarea,select,label,summary'))) return;
    let id = null;
    if (painted.size) { try { id = highlightAt([...painted].map(([one, range]) => ({ id: one, rects: [...range.getClientRects()] })), event.clientX, event.clientY); } catch { id = null; } }
    if (id) { focusHighlight(id); return; }
    // a plain click on an empty place of a page whose ink is kept: typing next starts a note there (as on a pdf)
    if (ink.fileable && !isField(document.activeElement) && emptyAt(target, event.clientX, event.clientY)) {
      // how far right the page stays empty from there (to its edge at most): the note's width until it is sized by hand
      const edge = document.documentElement.clientWidth - NOTE_EDGE;
      let room = 0;
      for (let x = event.clientX + 8; x < edge && x - event.clientX <= NOTE_MAX; x += 8) {
        const under = elementOf(document.elementFromPoint(x, event.clientY));
        if (!under || (ink.host && under === ink.host) || !emptyAt(under, x, event.clientY)) break;
        room = x - event.clientX;
      }
      setSpot({ x: Math.round(event.clientX + window.scrollX), y: Math.round(event.clientY + window.scrollY), vw: document.documentElement.clientWidth, room: Math.max(0, room - 8) });
    }
  }
  window.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    if (swallow || drag) return; // a box's edge or handle: no selection was made
    const from = down;
    down = null;
    setTimeout(() => clicked(event, from), 0); // the selection as the press left it (a double or triple click's too)
  }, true);
  window.addEventListener('blur', () => {
    pointerDown = false;
    if (ink.layer) ink.layer.classList.remove('through');
    const p = ink.press;
    if (p) { ink.press = null; const held = ink.els.get(p.id); if (held) held.el.classList.remove('moving', 'sizing'); }
  });
  // leaving the page: what was typed is kept
  window.addEventListener('pagehide', () => { endEdit(); for (const id of [...ink.timers.keys()]) flushNote(id); });

  /* ------------------------------------------------------------------ Curius: what others marked (2026-11-22) */
  // Only the highlights are on the page (Hudson, with a page two dozen people had marked, a name beside every one: "This is
  // so overwhelming. I should probably just show highlights and then if I hover over the highlight, it shows the ... icons.
  // Then I can hover over the icon and then I can see the name"). The pointer on a highlight shows, under that line, the
  // faces of the people who made it (every highlight of Curius's under the pointer, each person once); the pointer on a
  // face shows who it is and what they wrote there, with their Curius profile, their Twitter when Curius gives it, and
  // Save, which puts their profile in the library ("hover over people and see their profile on Curious and go to their
  // Twitter or save their profile to my library"). It stays while the pointer is on the highlight or on it.
  let theirsWaiting = [], theirsLook = 0, theirsGone = 0;
  const pop = { el: null, key: '', at: null }; // the faces shown now: for which highlights, and where (viewport px)
  /** Each found; → the ones not found. Tinted by paint, with the page's own marks. */
  function placeTheirs(list) {
    if (!list.length) return [];
    const map = textMap(textNodes()), missed = [], dark = darkCanvas();
    for (const one of list) {
      const at = anchorTheirs(map.text, one.quote), range = at && domRange(rangeOf(map, at.start, at.end));
      if (range) theirs.set(one.id, { ...one, range, ground: groundAt(elementOf(range.startContainer), dark).ground });
      else missed.push(one);
    }
    paint();
    return missed;
  }
  function hideTheirs() { clearTimeout(theirsGone); theirsGone = 0; if (pop.el) pop.el.style.display = 'none'; pop.key = ''; pop.at = null; }
  function setTheirs(list) {
    theirs.clear(); hideTheirs(); paint();
    theirsWaiting = placeTheirs(theirsInput(list));
  }
  function faceOf(one, dark, size = 22) {
    const first = one.me ? 'You' : (one.first || one.who || 'Someone'), hue = curiusHue(one.first || one.who);
    const face = document.createElement('span');
    face.style.cssText = `flex:none;width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:hsl(${hue},55%,${dark ? 30 : 87}%);color:hsl(${hue},55%,${dark ? 88 : 28}%);font:600 ${Math.round(size * 0.5)}px/1 var(--font-sans);cursor:default;pointer-events:auto`;
    const initial = () => { face.textContent = (first.trim()[0] || '?').toUpperCase(); };
    if (one.picture) {
      const img = document.createElement('img');
      img.alt = ''; img.referrerPolicy = 'no-referrer'; img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
      img.addEventListener('error', () => { img.remove(); initial(); }, { once: true }); // a page that lets no picture in: the initial
      img.src = one.picture;
      face.append(img);
    } else initial();
    return face;
  }
  // The faces of the people whose highlights are `ids`, under the line at `line` (a client rect); a face pointed at opens
  // who it is under the row.
  function showTheirs(ids, line, x) {
    if (!ensureInk()) return;
    if (!pop.el) { pop.el = document.createElement('div'); pop.el.setAttribute('data-curius-people', '1'); ink.layer.append(pop.el); }
    const el = pop.el, dark = ids.some((id) => (theirs.get(id) || {}).ground === 'dark');
    const people = new Map(); // a person once, with everything they wrote on these highlights
    for (const id of ids) {
      const one = theirs.get(id);
      if (!one) continue;
      const key = one.me ? 'me' : (one.userLink || one.who || id);
      if (!people.has(key)) people.set(key, { ...one, comments: [] });
      if (one.comment) people.get(key).comments.push(one.comment);
    }
    el.textContent = '';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:4px;flex-wrap:wrap';
    const about = document.createElement('div');
    about.style.cssText = 'display:none';
    const tell = (person) => {
      about.textContent = '';
      about.style.cssText = `display:block;margin-top:6px;max-width:260px`;
      const name = make('div', null, person.me ? 'You' : (person.who || person.first || 'Someone'));
      name.style.cssText = 'font-weight:600';
      about.append(name);
      for (const said of person.comments) { const line2 = make('div', null, said); line2.style.cssText = `margin-top:3px;white-space:pre-wrap;overflow-wrap:anywhere;color:${dark ? '#d4d4d4' : '#4d4d4d'}`; about.append(line2); }
      if (person.userLink && !person.me) {
        const acts = document.createElement('div');
        acts.style.cssText = 'display:flex;gap:10px;margin-top:6px';
        const act = (label, what) => {
          const b = make('span', null, label);
          b.setAttribute('data-curius-act', what);
          b.style.cssText = `cursor:pointer;pointer-events:auto;color:${dark ? '#8ab4ff' : '#0070f3'}`;
          b.addEventListener('mousedown', (event) => { event.preventDefault(); event.stopPropagation(); });
          b.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            Promise.resolve(ipcRenderer.invoke(CHANNELS.theirsAct, { act: what, userLink: person.userLink, twitter: person.twitter || '', name: person.who || '' })).then((done) => { if (what === 'save') b.textContent = done && done.ok ? 'Saved' : done && done.exists ? 'In library' : 'Not saved'; }, () => { if (what === 'save') b.textContent = 'Not saved'; });
          });
          acts.append(b);
        };
        act('Curius', 'profile');
        if (person.twitter) act('Twitter', 'twitter');
        act('Save', 'save');
        about.append(acts);
      }
    };
    const list = [...people.values()];
    for (const person of list.slice(0, 12)) {
      const face = faceOf(person, dark);
      face.addEventListener('mouseenter', () => tell(person));
      row.append(face);
    }
    if (list.length > 12) { const more = make('span', null, `+${list.length - 12}`); more.style.cssText = `color:${dark ? '#a3a3a3' : '#8f8f8f'};margin-left:2px`; row.append(more); }
    el.append(row, about);
    const room = document.documentElement.clientWidth;
    const left = Math.max(8, Math.min(x - 16, room - 280)), top = line.top + line.height + 4;
    el.style.cssText = `display:block;position:absolute;left:${Math.round(left + window.scrollX)}px;top:${Math.round(top + window.scrollY)}px;box-sizing:border-box;padding:5px 6px;border-radius:10px;background:${dark ? '#262626' : '#fff'};color:${dark ? '#f2f2f2' : '#171717'};box-shadow:0 0 0 1px ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.08)'},0 6px 18px rgba(0,0,0,.14);font:12.5px/1.4 var(--font-sans);text-align:left;pointer-events:auto;z-index:4`;
    pop.at = { left, top };
  }
  const overPop = (x, y) => {
    if (!pop.key || !pop.el || !pop.at) return false;
    const w = pop.el.offsetWidth || 0, h = pop.el.offsetHeight || 0;
    return x >= pop.at.left - 6 && x <= pop.at.left + w + 6 && y >= pop.at.top - 10 && y <= pop.at.top + h + 6; // (and the little way from the line to it)
  };
  window.addEventListener('mousemove', (event) => {
    if (!theirs.size || theirsLook) return;
    const x = event.clientX, y = event.clientY;
    // (a timer, not a frame: a page that is not being drawn gets no frames, and the pointer would never be looked at again)
    theirsLook = setTimeout(() => {
      theirsLook = 0;
      if (overPop(x, y)) { clearTimeout(theirsGone); theirsGone = 0; return; }
      const ids = []; let line = null;
      for (const [id, one] of theirs) {
        let rects = [];
        try { rects = [...one.range.getClientRects()]; } catch { rects = []; }
        const hit = rects.map(boxOf).find((b) => b && b.width > 0 && x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height);
        if (hit) { ids.push(id); if (!line || hit.top + hit.height > line.top + line.height) line = hit; }
      }
      if (!ids.length) { if (pop.key && !theirsGone) theirsGone = setTimeout(hideTheirs, 260); return; } // a moment to reach the faces
      clearTimeout(theirsGone); theirsGone = 0;
      const key = ids.join('|');
      if (key !== pop.key) { showTheirs(ids, line, x); pop.key = key; }
    }, 40);
  }, true);
  document.addEventListener('scroll', () => { if (pop.key) hideTheirs(); }, true);
  window.addEventListener('blur', () => { if (pop.key) hideTheirs(); });
  const pullTheirs = () => ipcRenderer.invoke(CHANNELS.theirs).then(setTheirs, () => {});
  ipcRenderer.on(CHANNELS.theirs, () => { void pullTheirs(); });

  // the page's marks, and how notes look here (2026-11-11: main's `look`, asked alongside)
  const load = () => Promise.all([ipcRenderer.invoke(CHANNELS.marks), ipcRenderer.invoke(CHANNELS.look).catch(() => null)]).then(([marks, look]) => {
    takeLook(look);
    if (look && Array.isArray(look.running) && look.running.length) takeRunning(look.running); // asked before this page loaded
    const list = Array.isArray(marks) ? marks : [];
    waiting = place(list);
    watchRoot();
    setBoxes(list);
    focusChanged();
    drawNotes();
    watchScheme();
    void pullTheirs(); // after the person's own marks: Curius's go under them
  }, () => {});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load, { once: true }); else void load();
  // text a page writes after its document has loaded: what was not found is looked for once more
  window.addEventListener('load', () => { setTimeout(() => { if (waiting.length) { waiting = place(waiting); drawNotes(); } if (theirsWaiting.length) theirsWaiting = placeTheirs(theirsWaiting); for (const held of boxes.values()) if (!held.el) held.how = 'none'; schedule(); }, 0); }, { once: true });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof require === 'function') runInPage();
else if (typeof module === 'object' && module && module.exports) module.exports = { CHANNELS, HIGHLIGHT, PAINT, THEIRS, theirsPaint, theirsInput, curiusForm, CURIUS_MIN, anchorTheirs, curiusHue, stepMark, SECTION, SECTIONS, MAX_SECTIONS, SECTION_MAX, SECTION_WAIT, findWords, matchWords, sectionEnd, CONTEXT, MAX_EXACT, MAX_AFFIX, PAGE_TEXT, BOX_TEXT, EDGE, HANDLES, HANDLE_HIT, MIN_BOX, CURSORS, EDGE_CURSOR, LIVE_RESIZE, VISIBILITY, CLICK_SLOP, inRects, highlightAt, holdingHighlight, textMap, rangeOf, snapWords, quoteOf, textAround, anchor, alike, chooseAnchor, fractionsOf, placeIn, sameElement, refind, boxAt, handleAt, cursorFor, resizeRect, shows, NOTE_W, NOTE_MIN, NOTE_MAX, NOTE_GAP, NOTE_EDGE, NOTE_SPACE, UNDER_GAP, NOTE_THIN, COLUMN_SHARE, COLUMN_SLACK, PRESS_MOVE, HANDLE, FONT_NAME, lineBoxes, colorOf, groundOfRgb, groundBehind, columnIndex, notePlace, spaceNotes, pageKey, noteParts, askOf, mdTokens, toggleCheck, mentionQuery, mentionToken, spotInput, noteQuestion, paintName };
