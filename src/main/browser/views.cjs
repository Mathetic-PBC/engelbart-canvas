'use strict';
const { isGithubSignIn, endedGithubSession, GITHUB_SESSION_COOKIES } = require('../../shared/github.cjs');
const { isPreviewAddress } = require('../../shared/address-key.cjs');
const PAGE = require('./page-preload.cjs');
const BOX = require('./boxes.cjs');
const LAYER = require('./box-layer-preload.cjs');
const CARD = require('./box-card-preload.cjs');
const SEL = require('../../shared/selection-card.cjs');
const STYLE = require('../../shared/annotation-style.cjs');
const { noteAsk } = require('../../shared/note-ask.cjs');
const { assertTrustedRenderer } = require('../ipc-validation.cjs');
const OVERLEAF = require('../overleaf/editor.cjs');

// The Browser pane's pages (decision 48). Each browser tab is a WebContentsView: a native view
// with its own top-level webContents, laid over a placeholder the renderer measures. A page is
// therefore never framed, so X-Frame-Options and CSP frame-ancestors do not apply to it, and
// web security stays on. Pages live in their own persistent session, apart from the app's. Electron
// is passed in so the rules below can be tested without it.
//
// Signing in (decision 49): a page that opens a window keeps its opener, because OAuth and 2FA
// flows finish by talking back to it (postMessage, then window.close()). A popup (window.open
// with features) is a real child window, as in Chrome; any other new window is a tab whose view
// is built around the webContents Chromium already made. HTTP authentication asks the person.
// So do camera, microphone, location, notifications and reading the clipboard (once per site per
// run), and a link into another app (slack://, vscode://): sign-ins to desktop apps end on one.
//
// Pages on disk (decision 51): a file: address opens when the file is inside the home directory,
// the same line the text viewer draws. The person can type one and a page on disk can link to
// another; a page from the web can do neither.
//
// Pdfs (2026-09-22): a tab never shows Chromium's pdf viewer. A page that answers with a pdf is
// turned into a download, a download that is a pdf (by its type, its file name, or an address
// ending .pdf: a site serving one as octet-stream) is saved to a temporary file, and its bytes go
// to the renderer, which draws them with the Paper pane's viewer. A pdf on disk is read directly.
// The page under it stays where it was, so Back leaves the pdf.
//
// Highlights on web pages (MATH-54 build 2, 2026-10-06): one preload (page-preload.cjs) is registered on the browsing
// session, so every page in it has it, a tab a page opened (adopt) and a popup as much as a typed tab; it stays sandboxed
// and isolated and gives the page nothing. It tints the page's web highlights with CSS.highlights, which main styles with
// insertCSS (MARK_CSS). It talks to main only over its tab's own `webContents.ipc`, and main answers only a tab it knows
// (tabOf), from its main frame, in the shapes below and no longer than their limits; a popup is no tab and gets nothing.
// The right-click menu's Highlight, with a selection, asks the preload for the selection's quote and saves it through
// `pageMarks` (index.cjs: the library's ink for the page, store/library.cjs addWebMark), then has it tinted. A sandbox
// preview or a local server (isPreviewAddress) is never filed, so it offers no Highlight and gets no marks.
//
// What @bart sees of the page in front (MATH-54 build 3a, 2026-10-06): its selection as it is now (pageSelection: the
// preload's quote and the page's text around it, answered within SELECTION_TIMEOUT_MS or not at all, kept nowhere) and
// what it looks like (screenshot: capturePage as a PNG, its longer edge at most SHOT_MAX_EDGE). A preview's selection is
// read too: nothing of it is filed.
//
// Boxes (MATH-70 build 1, 2026-10-07; ./boxes.cjs): the Stage's Box button, or ⌥ held while the page has the keyboard and
// no text field of its own does, lays a transparent drawing layer over the tab (box-layer-preload.cjs) until a box is
// drawn, Esc is pressed or ⌥ let go: a native view cannot let clicks through to the page below, so it is there only
// while drawing. A box drawn is given to the page's preload, which says what it is kept by (its anchor) and what text is
// under it; its picture is captured from the page (capturePage of its rectangle) and the mark saved with it through
// `pageMarks`. The page reports where its boxes are, and main draws them with one inserted rule (boxesCss), replaced as
// they move. A click on a box's edge selects it (the preload's), and Backspace or Delete removes it; the Stage shows
// "Box removed · Undo" (browser:box-removed), and Undo or ⌘Z in the page puts it back, picture and all.
//
// MATH-70 build 2 (2026-10-07): a box is selected by its edge alone, and one just drawn is selected. Its handles resize it
// (the page's): the page reports the new rectangle as it is dragged, and on release says what it is kept by now
// (boxResize); main draws the page's boxes without that one, waits for the page to paint, takes the new picture under a
// new name (boxes.cjs nextCropName; the old one is kept for the answers about it) and updates the mark (`pageMarks.update`,
// store/library.cjs updateWebMark). A rule inserted while the pointer is over a handle gives it the handle's cursor.
// MATH-70 build 3 (2026-10-07): a box being resized is drawn as the drawing layer draws one (a flat fill, its size beside
// the pointer: boxes.cjs readoutCss, in the same rule), and the pointer is a hand over any box's edge.
// The selected box has a card beside it: one small view per window (`card`, like `layer`; box-card-preload.cjs, the
// renderer's box-card/BoxCard.jsx), shown while a box is selected on the tab in front and in view, to the box's right when
// there is room, else its left (boxes.cjs cardPlace), following it as the page scrolls; gone on navigating, another tab,
// hide or close. Its note is saved on the mark; @bart from it goes to the window's renderer (browser:box-ask), which asks
// as for any highlight, and Stop too (browser:box-stop); the Stage gives back what it has running (setBoxAsks) for the
// card to show. Keys typed in the card are the card's: Backspace there never removes the box.
// Overleaf (MATH-65, Overleaf part 1, 2026-10-07; ../overleaf/): the tabs showing an Overleaf editor (overleafTabs), and
// the open file read live from one (readOverleaf): a script run in the page's main world with executeJavaScript, which
// reads CodeMirror's state (the preload's isolated world cannot see the page's objects, and the DOM holds only the lines
// in view). Within OVERLEAF.READ_TIMEOUT_MS or not at all; nothing is kept here.
// Web annotations like a pdf's (Hudson, 2026-11-11; page-preload.cjs says how the page draws them): no card on a
// selection (the selection's card of 2026-10-18 is gone, and the highlight's note symbol); every note is drawn in the page
// itself, beside its passage. Main keeps what the page asks it to (`keep`, `patch`, `remove`), stamps a new mark with the
// style its source's new marks get (`pageMarks.style`, store/annotation-settings.cjs; a mark keeps it for good, one from
// before has none and is drawn as it always was), computes how a style looks (MARK_CSS, pageTypes, from
// shared/annotation-style.cjs: one source of truth) and gives the page Caveat's bytes (caveatFaces). @bart from a note goes
// to the Stage as a box's card's did (`browser:box-ask`), and what runs comes back (setBoxAsks) for the page to show in
// its wave. A click on an answer's line opens the card view as a popup over the page (`card` in mode 'thread'): the
// whole exchange, in the note's type; Escape or a click outside closes it. `styleChanged` (annotationSettingsChanged)
// gives every open page the style its next marks get. A guide's suggested sections (`sections`, browser:sections) are
// tinted on the page, again after it navigates within its document or reloads.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { randomUUID } = require('node:crypto');
const { matches: matchesShortcut } = require('../../shared/shortcuts.cjs');

const PARTITION = 'persist:browser';
// A copy run from a checkout (`npm start`, `electron .`) keeps the Stage's cookies apart (2026-10-06). A package turns on
// Electron's EnableCookieEncryption fuse (electron-builder.config.cjs) and encrypts this store on write; a checkout runs
// the stock Electron, without the fuse, on the same userData folder, and cannot read what a package encrypted (Electron:
// "effectively corrupt"), while what it wrote would sit in the clear beside it. So each keeps its own: a developer signs
// in to the Stage once in each. Only the cookie store is split; settings, threads and the single-instance lock stay shared.
const DEV_PARTITION = 'persist:browser-dev';
/** The Stage's partition for this copy: `packaged` is app.isPackaged. */
const stagePartition = (packaged) => (packaged ? PARTITION : DEV_PARTITION);
const ERR_ABORTED = -3;
const ERR_BLOCKED_BY_CLIENT = -20; // a request a webRequest listener cancelled (the adult block, for a page)
const ERR_GONE = -1000; // not Chromium's: the page's process went twice running (render-process-gone)
const GONE_AGAIN_MS = 15000;
const SNAPSHOT_TIMEOUT_MS = 250;
const HIDDEN_SNAPSHOT_TIMEOUT_MS = 1000; // a hidden page draws a frame for the picture first
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);
const WEB_PREFERENCES = Object.freeze({ partition: PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const COOKIE_FLUSH_MS = 1000;
const ASKED_PERMISSIONS = { media: 'the camera or microphone', geolocation: 'your location', notifications: 'notifications', 'clipboard-read': 'the clipboard' };
// Never handed to another app: these either reach into this one or are not addresses at all.
const INTERNAL_SCHEMES = new Set(['http:', 'https:', 'file:', 'about:', 'blob:', 'data:', 'javascript:', 'chrome:', 'devtools:', 'view-source:', 'engelbart:']);
const MAX_PDF_BYTES = 200 * 1024 * 1024; // the library's limit
const PDF_TYPE = /^\s*application\/(?:x-)?pdf\b/i;
const FIND_MAX = 1000;
const SAVE_TIMEOUT_MS = 2 * 60 * 1000;
const PAGE_PRELOAD = path.join(__dirname, 'page-preload.cjs');
const PAGE_PRELOAD_ID = 'engelbart-page';
// A web highlight (2026-10-18, David's picture): a soft yellow with a thin yellow line under each of its lines (until then
// the PDF's blue). An author sheet: Chromium leaves ::highlight() out of a user one (cssOrigin 'user' paints nothing,
// checked 2026-10-06 on Electron 44). !important, so a page's own rule for the name wins only with !important of its own.
// Since 2026-11-11 that is a mark from before styles (no `style`); one in focus (a click on it) is a little stronger.
const MARK_LOOK = 'background-color:rgba(255,214,0,.22);text-decoration-line:underline;text-decoration-style:solid;text-decoration-color:rgba(240,190,0,.9);text-decoration-thickness:2px;text-underline-offset:3px';
const important = (decls) => decls.split(';').filter(Boolean).map((p) => `${p} !important`).join(';');
/**
 * A styled highlight's paint (2026-11-11, STYLE.highlightPaint) on `ground`, as declarations: a band (`fill`), and for an
 * underline its line. A 'marker' is a flat band here: a CSS Custom Highlight paints only a background and text
 * decorations, never the pdf's hand-drawn zigzag. `focus`: the band stronger by the paint's focus alpha.
 */
function paintCss(style, ground, focus = false) {
  const p = STYLE.highlightPaint(style, ground), parts = [];
  const fill = focus ? Math.min(0.85, Math.round((p.fill + p.focus) * 100) / 100) : p.fill;
  if (fill > 0) parts.push(`background-color:${STYLE.rgba(p.rgb, fill)}`);
  if (p.kind === 'underline') parts.push(`text-decoration-line:underline;text-decoration-style:solid;text-decoration-color:${STYLE.rgba(p.rgb, p.line)};text-decoration-thickness:2px;text-underline-offset:3px`);
  return important(parts.join(';'));
}
// One rule for every colour, kind, ground and focus there is (5 × 3 × 2 × 2): the page picks the name (PAGE.paintName).
const STYLED_CSS = STYLE.HIGHLIGHTS.flatMap((h) => STYLE.HIGHLIGHT_STYLES.flatMap((k) => ['light', 'dark'].flatMap((ground) => [false, true].map((focus) => {
  const style = { highlight: h.id, highlightStyle: k.id };
  return `::highlight(${PAGE.paintName(style, ground, focus)}){${paintCss(style, ground, focus)}}`;
})))).join('');
const MARK_CSS = `::highlight(${PAGE.HIGHLIGHT}){${important(MARK_LOOK)}}::highlight(${PAGE.HIGHLIGHT}-focus){${important(MARK_LOOK.replace('.22)', '.4)'))}}`
  + `::highlight(${PAGE.SECTION}){background-color:rgba(255,196,0,.13) !important}` // a guide's section as a pdf's (PaperView)
  + `::highlight(${PAGE.SECTIONS}){background-color:rgba(255,196,0,.07) !important}` // every section a guide suggested, lighter
  + STYLED_CSS
  // other people's Curius highlights (2026-12-11, page-preload theirsPaint): a dotted grey line, unlike any style of the person's own
  + ['light', 'dark'].map((ground) => `::highlight(${PAGE.theirsPaint(ground)}){${important(`text-decoration-line:underline;text-decoration-style:dotted;text-decoration-color:${ground === 'dark' ? 'rgba(235,235,235,.75)' : 'rgba(60,60,60,.7)'};text-decoration-thickness:2px;text-underline-offset:3px`)}}`).join('');
/** A note's type for every font and ink (STYLE.noteType), [on a light ground, on a dark one], keyed `<font>-<ink>`, with
 *  Caveat under the name the page knows it by (caveatFaces). */
const PAGE_TYPES = Object.freeze(Object.fromEntries(STYLE.FONTS.flatMap((f) => STYLE.INKS.map((i) => [`${f.id}-${i.id}`, ['light', 'dark'].map((ground) => STYLE.noteType({ font: f.id, ink: i.id }, ground).replace("'Caveat'", `'${PAGE.FONT_NAME}','Caveat'`))]))));
// Caveat for notes in a page (2026-11-11): its latin and latin-ext faces, from the build's assets (a package has no
// @fontsource in node_modules) or else the checkout's node_modules, with the unicode ranges @fontsource gives them.
const CAVEAT = [
  ['caveat-latin-500-normal', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'],
  ['caveat-latin-ext-500-normal', 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'],
];
let caveat = null;
/** [{ bytes (Uint8Array), range }]: Caveat's faces, read once. */
function caveatFaces(assets = path.join(__dirname, '../../../dist/assets')) {
  if (caveat) return caveat;
  const out = [];
  let files = [];
  try { files = fs.readdirSync(assets); } catch { files = []; }
  for (const [name, range] of CAVEAT) {
    const built = files.find((f) => f.startsWith(`${name}-`) && f.endsWith('.woff2'));
    let file = built ? path.join(assets, built) : null;
    if (!file) { try { file = require.resolve(`@fontsource/caveat/files/${name}.woff2`); } catch { file = null; } }
    if (!file) continue;
    try { const buf = fs.readFileSync(file); out.push({ bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), range }); } catch { /* that face: the fallback's letters */ }
  }
  caveat = out;
  return out;
}
const NOTE_MAX = 200000; // a note's characters, at most: only a bound on what a page may send (it was 20,000 until 2026-11-12, and a longer note was dropped without a word)
const TITLE_MAX = 90; // an answer's line in its note: about this many characters, cut at a word
/** An answer's line in its note (2026-11-11): its first words (links as their words, citations and marks left out), else
 *  its question. */
function askTitle(ask) {
  const plain = (text) => String(text || '').replace(/[ \t]?\[[^\]\n]*\]\([^)\n]*[#&]cite=[^)\n]*\)/g, '').replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1').replace(/[*_`~]+/g, '').replace(/^\s*(?:#{1,6}|[-•]|\d+\.)\s+/gm, '');
  const line = (text) => plain(text).split('\n').map((one) => one.replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  const first = line(ask && ask.answer) || line(ask && ask.question) || 'Bart';
  if (first.length <= TITLE_MAX) return first;
  const cut = first.lastIndexOf(' ', TITLE_MAX);
  return `${first.slice(0, cut > 40 ? cut : TITLE_MAX)}…`;
}
/** What Bart is doing, as a run's line says it (pdf/canvas.js runningLabel's words). */
function runningLabel(run) {
  if (!run) return 'Bart · Thinking';
  if (run.error != null) return 'Bart · No answer';
  if (run.activity) return `Bart · ${run.activity}`;
  if (run.movedUp && run.name) return `Bart · Moving up to ${[run.name, run.effort].filter(Boolean).join(' ')}`;
  return 'Bart · Thinking';
}
const QUOTE_TIMEOUT_MS = 2000;
const SELECTION_TIMEOUT_MS = 300; // an @bart turn does not wait on a page that does not answer
const MAX_PAGE_TEXT = 2 * PAGE.PAGE_TEXT + 2 * PAGE.MAX_EXACT; // the most page text main takes with a selection
const SHOT_TIMEOUT_MS = 1500;
const SHOT_MAX_EDGE = 1568; // pixels on the longer edge: what the models look at without scaling it down themselves
const MAX_PAGE_MARKS = 2000;
const BOX_LAYER_PRELOAD = path.join(__dirname, 'box-layer-preload.cjs');
const BOX_LAYER_PAGE = 'data:text/html;charset=utf-8,%3C!doctype%20html%3E%3Chtml%3E%3Chead%3E%3Cmeta%20charset%3D%22utf-8%22%3E%3C%2Fhead%3E%3Cbody%3E%3C%2Fbody%3E%3C%2Fhtml%3E';
const BOX_TIMEOUT_MS = 2000; // how long the page has to say what a box drawn on it is
const FRAME_TIMEOUT_MS = 150; // how long a resize waits for the page to have painted without the box's lines
const BOX_CARD_PRELOAD = path.join(__dirname, 'box-card-preload.cjs');
const BOX_CARD_URL = 'engelbart://app/box-card.html';
const CARD_W = 336; // the card's widest, in the app's CSS pixels: BoxCard's ASK_W (320) and its shadow's room; it says how
// wide it is (only as wide as its note when it has no answers, 2026-10-07), and is never wider than this
const CARD_MIN_H = 64; // its height until it says how tall it is
// A note's exchange with Bart in a popup over the page (2026-11-11, mode 'thread'): THREAD_W wide (BoxCard's THREAD_W) with
// its shadow's room about it (selection-card.cjs CARD_SHADE), centred over the page, as tall as it says, never taller
// than the page; its answers scroll inside past that.
const THREAD_W = 560;
const THREAD_VIEW_W = THREAD_W + 2 * SEL.CARD_SHADE.side;
/**
 * A link clicked in a card's answer (box-card-preload openLink) as the Stage may be asked to open it: a web address, a
 * file:// address, or an absolute path (a citation of a project's document or a note is its file, #find=…&cite=…), at
 * most 8192 characters with no control character; anything else (javascript:, data:, the app's own pages) → null.
 */
function cardLink(href) {
  if (typeof href !== 'string' || !href || href.length > 8192 || /[\u0000-\u001f\u007f]/.test(href)) return null;
  return /^(https?:\/\/|file:\/\/)/i.test(href) || (href.startsWith('/') && !href.startsWith('//')) ? href : null;
}
const THREAD_MIN_H = 160;
const THREAD_SETTLE_MS = 400; // the popup's own opening can blur it once: a blur this soon after does not close it
/** What a note asks Bart: the words after a leading @bart, or null for a note that asks nothing (pdf/canvas.js noteQuestion). */
function bartQuestion(note) {
  const ask = noteAsk(note); // anywhere in the note since 2026-11-15 (shared/note-ask.cjs), not its start alone
  return (ask && ask.question) || null;
}
/** Which agent a note asks: 'create' when it starts with @create (2026-11-11), else 'bart'. */
/** A web mark's passage as a question carries it: its quote's words; '' for a note with no passage (`spot`); null for anything else. */
const passageOfMark = (m) => (m && m.quote && typeof m.quote.exact === 'string' ? m.quote.exact : m && !m.quote && PAGE.spotInput(m.spot) ? '' : null);
const agentOfNote = (note) => { const ask = noteAsk(note); return ask ? ask.agent : 'bart'; };
const CARD_MAX_H = 1600;
// Whether the card is hidden while the page scrolls and shown again where the box is once it stops (the page says when:
// page-preload.cjs SCROLL_END_MS). Off: it follows. Measured on GitHub and Wikipedia (2026-10-07, a 240px wheel scroll
// sampled every few ms), the card's bounds kept within 0.5px of the box as the page reported it; how it looks against
// the page's own compositor scrolling is not measured, and this is the one switch should it trail on screen.
const CARD_HIDE_WHILE_SCROLLING = false;
const CURSOR_VALUES = new Set(['nwse-resize', 'nesw-resize', 'ns-resize', 'ew-resize', 'pointer']);
const RUN_LINES = 400, RUN_LINE = 4000;

/** http(s) only. 0.0.0.0 is what dev servers print, not an address to visit. */
function parseBrowserUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) throw new TypeError('URL must be a bounded string');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('URL is invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError('URL protocol must be http or https');
  if (url.hostname === '0.0.0.0') url.hostname = 'localhost';
  return url;
}

/** A file: address inside `root`, links followed. A file that is not there yet is judged by where it would be. */
function parseFileUrl(value, root) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) throw new TypeError('URL must be a bounded string');
  let url;
  let target;
  try {
    url = new URL(value);
    if (url.protocol !== 'file:' || url.hostname) throw new TypeError('not a local file');
    target = fileURLToPath(url);
  } catch {
    throw new TypeError('URL is invalid');
  }
  if (typeof root !== 'string' || !root) throw new TypeError('Files cannot be opened here');
  const real = (file) => { try { return fs.realpathSync(file); } catch { return path.resolve(file); } };
  const home = real(root);
  const resolved = real(target);
  if (resolved !== home && !resolved.startsWith(home + path.sep)) throw new TypeError('Only files inside your home directory can be opened');
  return url;
}

const isFileUrl = (value) => /^file:/i.test(String(value || ''));
/** The file a file: address names, without its ?query and #fragment; '' when it cannot be read. */
const diskPath = (value) => { try { return new URL(String(value)).pathname; } catch { return ''; } };
// What Chromium shows as a page of its own when a page on disk links to it; any other file on disk (a note, a text file,
// a folder) is Engelbart's to open (2026-12-01).
const DISK_PAGE = /\.(?:x?html?|shtml)$/i;

/**
 * A file: address as a link in a document spells it (2026-12-01): its path, and the passage it points at as
 * `#find=…&cite=you` (../../shared/passage-link.cjs). The passage is a text fragment's first words (`#:~:text=`, prefix,
 * end and suffix let go), or Engelbart's own `#find=` kept as it came; an ordinary anchor is no passage. The words are
 * the person's: a page that links into their notes quotes them.
 */
function passageLink(url) {
  const at = new URL(url);
  const file = fileURLToPath(new URL(at.href.split('#')[0]));
  const fragment = at.hash.slice(1);
  if (/^(?:find|cite)=/.test(fragment)) return `${file}#${fragment}`;
  const text = /(?:^|:~:|&)text=([^&]*)/.exec(fragment.includes(':~:') ? fragment.slice(fragment.indexOf(':~:')) : '');
  if (!text) return file;
  const terms = text[1].split(',');
  if (terms.length > 1 && terms[0].endsWith('-')) terms.shift(); // prefix-,
  let words = '';
  try { words = decodeURIComponent(terms[0] || '').replace(/\s+/g, ' ').trim(); } catch { words = ''; }
  return words ? `${file}#find=${encodeURIComponent(words)}&cite=you` : file;
}

/** `slack://…`, `mailto:…`: an address some other app owns. */
function externalScheme(value) {
  try {
    const url = new URL(String(value));
    return INTERNAL_SCHEMES.has(url.protocol) ? '' : url.protocol;
  } catch {
    return '';
  }
}

function originOf(value) {
  try { return new URL(String(value)).origin; } catch { return ''; }
}

/** This machine only: the one place a self-signed certificate is accepted. */
function isLoopback(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

/**
 * Sites sniff "Electron/x" and serve a refusal, so it goes; the app's own token ("Engelbart/x") stays (2026-10-12). Google
 * refuses a sign-in from a user agent shaped exactly like desktop Chrome's that is not Chrome (Orca and Otter Mail found
 * the same): with either token kept it shows its password page.
 */
function cleanUserAgent(userAgent) {
  return String(userAgent || '').replace(/ Electron\/\S+/gi, '');
}

/** An address whose path ends in .pdf. */
function pdfAddress(value) {
  try { return /\.pdf$/i.test(new URL(String(value)).pathname); } catch { return false; }
}

function headerValue(headers, name) {
  for (const [key, value] of Object.entries(headers || {})) if (key.toLowerCase() === name) return [].concat(value).join(', ');
  return '';
}

/** A pdf response as a download, file name kept: that is how its bytes reach the viewer. Anything else: null. */
function pdfAsDownload(headers) {
  if (!PDF_TYPE.test(headerValue(headers, 'content-type'))) return null;
  const name = headerValue(headers, 'content-disposition').replace(/^\s*(?:inline|attachment)\b\s*;?\s*/i, '').trim(); // `filename="…"`, if any
  const out = {};
  for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() !== 'content-disposition') out[key] = value;
  out['Content-Disposition'] = [name ? `attachment; ${name}` : 'attachment'];
  return out;
}

/** What a pdf's tab is called: its file name without .pdf, else the last part of its address. */
function pdfName(fileName, url) {
  let name = String(fileName || '');
  if (!name) { try { name = decodeURIComponent(new URL(String(url)).pathname.split('/').filter(Boolean).pop() || ''); } catch { name = ''; } }
  return name.replace(/\.pdf$/i, '') || 'pdf';
}

function readPdf(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('The pdf is not a file');
  if (stat.size > MAX_PDF_BYTES) throw new Error('The pdf is larger than 200 MB');
  const buffer = fs.readFileSync(file);
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function boundsFrom(rect, zoom) {
  if (!rect || typeof rect !== 'object') throw new TypeError('Bounds are required');
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const out = {};
  for (const key of ['x', 'y', 'width', 'height']) {
    const value = Number(rect[key]);
    if (!Number.isFinite(value) || Math.abs(value) > 100000) throw new TypeError('Bounds must be finite numbers');
    out[key] = Math.round(value * scale);
  }
  out.width = Math.max(1, out.width);
  out.height = Math.max(1, out.height);
  return out;
}

/** Whether ink on the page at `url` is kept: a page on the web or on disk; never a preview or a local server. */
function fileablePage(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return false; }
  if (u.protocol === 'file:') return true;
  return (u.protocol === 'http:' || u.protocol === 'https:') && !isPreviewAddress(u.href);
}

/** A quote as a page's preload sends it: { exact, prefix, suffix } of strings within their limits; anything else is null. */
function quoteInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { exact, prefix = '', suffix = '' } = value;
  if (typeof exact !== 'string' || typeof prefix !== 'string' || typeof suffix !== 'string') return null;
  if (!exact.trim() || exact.length > PAGE.MAX_EXACT || prefix.length > PAGE.MAX_AFFIX || suffix.length > PAGE.MAX_AFFIX) return null;
  return { exact, prefix, suffix };
}

// A highlight's words as Curius's extension finds them on the page (2026-12-11, PAGE.curiusForm; curius.cjs rawOf): kept
// on the mark as `curius`, the raw text at most twice a quote's longest (its spaces kept), each side's context at most
// what the page grows.
const CURIUS_RAW_MAX = PAGE.MAX_EXACT * 2;
const CURIUS_SIDE_MAX = 4100;
function curiusInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { rawText, contextBefore, contextAfter } = value;
  if (typeof rawText !== 'string' || typeof contextBefore !== 'string' || typeof contextAfter !== 'string') return null;
  if (!rawText.trim() || rawText.length > CURIUS_RAW_MAX || contextBefore.length > CURIUS_SIDE_MAX || contextAfter.length > CURIUS_SIDE_MAX) return null;
  return { rawText, contextBefore, contextAfter };
}

/** A live selection as a page's preload sends it: { quote (quoteInput's), pageText (at most MAX_PAGE_TEXT) }, or null. */
function selectionInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const quote = quoteInput(value.quote);
  if (!quote) return null;
  const pageText = typeof value.pageText === 'string' ? value.pageText.slice(0, MAX_PAGE_TEXT) : '';
  return { quote, pageText };
}

/**
 * A page's web marks as its preload is given them: [{ id, box }] for a box (MATH-70), and for a highlight (2026-11-11, its
 * note drawn in the page) { id, quote, style?, note?, asks? ([{ id, title }]: each answer's line), pos?, w? }; only the
 * well-formed, at most MAX_PAGE_MARKS.
 */
function marksForPage(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_PAGE_MARKS) break;
    if (!m || typeof m.id !== 'string' || m.id.length > 64) continue;
    if (BOX.isBox(m)) { const box = BOX.boxInput(m.box); if (box) out.push({ id: m.id, box }); continue; }
    const one = forPage(m);
    if (one) out.push(one);
  }
  return out;
}

/** A web highlight as its page is given it (marksForPage), or null for one with no quote that holds. */
function forPage(m) {
  if (!m || typeof m.id !== 'string' || m.id.length > 64) return null;
  // a note with no passage (2026-11-11): where it was typed (page-preload.cjs spotInput)
  const spot = !m.quote ? PAGE.spotInput(m.spot) : null;
  if (!m.quote && !spot) return null;
  const quote = spot ? null : quoteInput({ exact: m.quote.exact, prefix: String(m.quote.prefix || '').slice(-PAGE.MAX_AFFIX), suffix: String(m.quote.suffix || '').slice(0, PAGE.MAX_AFFIX) });
  if (!quote && !spot) return null;
  const out = spot ? { id: m.id, spot } : { id: m.id, quote };
  if (!spot && curiusInput(m.curius)) out.curius = true; // its Curius form is kept: the page need not work it out
  const style = STYLE.cleanStyle(m.style);
  if (style) out.style = style;
  if (typeof m.note === 'string' && m.note.trim()) out.note = m.note.slice(0, NOTE_MAX);
  const asks = cardAsks(m.asks).filter((a) => a.answer.trim()).map((a) => ({ id: a.id, title: askTitle(a) }));
  if (asks.length) out.asks = asks;
  const pos = posInput(m.pos);
  if (pos) out.pos = pos;
  const w = widthInput(m.w);
  if (w) out.w = w;
  const h = heightInput(m.h);
  if (h) out.h = h;
  return out;
}
const finiteIn = (n, max) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= max;
/** A note's place moved by hand, { x, y } from its passage's first line (CSS px), or null. */
const posInput = (v) => (v && typeof v === 'object' && finiteIn(v.x, 1e5) && finiteIn(v.y, 1e5) ? { x: Math.round(v.x), y: Math.round(v.y) } : null);
/** A note's width (CSS px, 60–2000), or null. */
const widthInput = (v) => (finiteIn(v, 2000) && v >= 60 ? Math.round(v) : null);
/** A note's own height, sized by its corner (CSS px, 16–4000; 2026-11-22), or null. */
const heightInput = (v) => (finiteIn(v, 4000) && v >= 16 ? Math.round(v) : null);

/**
 * A change a page asks for to one of its highlights (2026-11-11): { id, note?, pos? (posInput's, or null for its own
 * place), w? } → { id, patch }, or null for anything else.
 */
function patchInput(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id)) return null;
  const patch = {};
  if ('note' in value) { if (typeof value.note !== 'string' || value.note.length > NOTE_MAX) return null; patch.note = value.note; }
  if ('pos' in value) { const pos = posInput(value.pos); if (!pos && value.pos !== null) return null; patch.pos = pos; }
  if ('w' in value) { const w = widthInput(value.w); if (!w) return null; patch.w = w; }
  if ('h' in value) { const h = heightInput(value.h); if (!h) return null; patch.h = h; }
  if ('curius' in value) { const curius = curiusInput(value.curius); if (!curius) return null; patch.curius = curius; }
  return Object.keys(patch).length ? { id: value.id, patch } : null;
}

/** A guide's sections for a page (2026-11-11): [{ label, find, to }], at most PAGE.MAX_SECTIONS; null or [] for none. */
function sectionsInput(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > PAGE.MAX_SECTIONS) throw new TypeError(`Sections must be a list of at most ${PAGE.MAX_SECTIONS}`);
  return list.map((one) => {
    if (!one || typeof one !== 'object' || typeof one.find !== 'string' || !one.find.trim() || one.find.length > FIND_MAX) throw new TypeError('A section needs the words it starts with');
    const to = one.to == null ? '' : one.to;
    if (typeof to !== 'string' || to.length > FIND_MAX) throw new TypeError('A section\'s end must be a bounded string');
    return { label: typeof one.label === 'string' ? one.label.slice(0, 300) : '', find: one.find, to };
  });
}

/** What a page's preload says of a box drawn on it: { box (boxInput's), text (at most TEXT_MAX) }, or null. */
function boxReplyInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const box = BOX.boxInput(value.box);
  if (!box) return null;
  return { box, text: typeof value.text === 'string' ? value.text.replace(/\s+/g, ' ').trim().slice(0, BOX.TEXT_MAX) : '' };
}

/** Where a page says its boxes are: { rects: [{ id, x, y, w, h }], selected, size }, only the well-formed; null for anything else. */
function boxReportInput(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.rects)) return null;
  const ok = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6;
  const rects = value.rects.slice(0, BOX.MAX_BOXES).filter((r) => r && typeof r.id === 'string' && r.id.length <= 64 && [r.x, r.y, r.w, r.h].every(ok) && r.w > 0 && r.h > 0)
    .map((r) => ({ id: r.id, x: r.x, y: r.y, w: r.w, h: r.h }));
  const selected = typeof value.selected === 'string' && value.selected.length <= 64 ? value.selected : null;
  const size = value.size && ok(value.size.width) && ok(value.size.height) ? { width: value.size.width, height: value.size.height } : null;
  // the box being resized, where the pointer is in the viewport and how big that is (build 3)
  const z = value.resizing, v = z && z.viewport;
  const resizing = z && typeof z.id === 'string' && rects.some((r) => r.id === z.id) && ok(z.x) && ok(z.y) && v && ok(v.width) && ok(v.height)
    ? { id: z.id, x: z.x, y: z.y, viewport: { width: v.width, height: v.height } } : null;
  // the notes' symbols on the page's highlights (2026-10-18): { id, x, y, size }, as rects are
  const notes = Array.isArray(value.notes) ? value.notes.slice(0, BOX.MAX_NOTES).filter((c) => c && typeof c.id === 'string' && c.id.length <= 64 && [c.x, c.y, c.size].every(ok) && c.size > 0 && c.size <= 64)
    .map((c) => ({ id: c.id, x: c.x, y: c.y, size: c.size })) : [];
  return notes.length ? { rects, selected, size, resizing, notes } : { rects, selected, size, resizing };
}

/** Where a page says its selected box is in its viewport: { id, rect: { x, y, w, h }, viewport, scrolling }, or { id: null }. */
function boxViewInput(value) {
  const ok = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6;
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || value.id.length > 64) return { id: null };
  const r = value.rect, v = value.viewport;
  if (!r || ![r.x, r.y, r.w, r.h].every(ok) || !(r.w > 0) || !(r.h > 0) || !v || !ok(v.width) || !ok(v.height)) return { id: null };
  return { id: value.id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, viewport: { width: v.width, height: v.height }, scrolling: value.scrolling === true };
}

/** A box resized as its page says it: { id, rect (its viewport's CSS pixels), box, text } (boxReplyInput's), or null. */
function boxResizeInput(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id)) return null;
  const r = value.rect;
  if (!r || ![r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e5) || !(r.w > 0) || !(r.h > 0)) return null;
  const got = boxReplyInput(value);
  return got ? { id: value.id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, ...got } : null;
}

/**
 * What the Stage has running from boxes' cards, as the card is given it: [{ askId, markId, question, activity, name,
 * effort, movedUp, lines, log, error }], only the well-formed and within bounds.
 */
function boxAsksInput(list) {
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const out = [];
  for (const p of Array.isArray(list) ? list.slice(0, 200) : []) {
    if (!p || typeof p !== 'object' || typeof p.askId !== 'string' || p.askId.length > 64 || typeof p.markId !== 'string' || p.markId.length > 64) continue;
    out.push({
      askId: p.askId, markId: p.markId, question: text(p.question, 8000), activity: text(p.activity, 300), name: text(p.name, 60), effort: text(p.effort, 30), movedUp: p.movedUp === true,
      lines: Array.isArray(p.lines) ? p.lines.slice(-RUN_LINES).map((l) => text(l, RUN_LINE)) : [],
      log: Array.isArray(p.log) ? p.log.slice(-60).map((l) => text(l, 300)) : [],
      error: p.error == null ? null : text(String(p.error), 2000),
    });
  }
  return out;
}

/** A mark's answers as its card shows them: [{ id, question, answer, meta, at }], the deleted ones left out. */
function cardAsks(asks) {
  return (Array.isArray(asks) ? asks : []).filter((a) => a && typeof a === 'object' && !a.deleted).slice(-100).map((a) => ({
    id: String(a.id || ''), question: String(a.question || ''), answer: String(a.answer || ''), at: a.at || null,
    meta: a.meta && typeof a.meta === 'object' ? { name: a.meta.name || null, effort: a.meta.effort || null } : null,
  }));
}

// The browsing session is the app's, one for every window (2026-10-03): its handlers are set once, by the first window's
// views, and each finds the window whose tab (or popup) the page is. A permission answered in one window is answered in
// all of them, for this run, as it is for the session.
const sessions = new WeakMap(); // browsing session -> { members: Set of a window's views, decided: Map }

function decide(shared, member, contents, permission, details) {
  if (ALLOWED_PERMISSIONS.has(permission)) return Promise.resolve(true);
  const what = ASKED_PERMISSIONS[permission];
  const origin = originOf((details && details.requestingUrl) || (contents && contents.getURL()));
  if (!what || !origin || !member) return Promise.resolve(false);
  const key = `${origin} ${permission}`; // -> the person's answer, for this run
  if (!shared.decided.has(key)) shared.decided.set(key, member.ask(`Allow ${origin} to use ${what}?`, '', 'Allow'));
  return shared.decided.get(key);
}

function joinSession(browsing, member, adblock = null, adult = null) {
  let shared = sessions.get(browsing);
  if (!shared) {
    shared = { members: new Set(), decided: new Map() };
    sessions.set(browsing, shared);
    const ownerOf = (contents) => { for (const each of shared.members) if (each.owns(contents)) return each; return null; };
    browsing.setUserAgent(cleanUserAgent(browsing.getUserAgent()));
    browsing.setPermissionRequestHandler((contents, permission, callback, details) => {
      void decide(shared, ownerOf(contents) || [...shared.members].pop() || null, contents, permission, details).then(callback, () => callback(false));
    });
    // Sign-ins are cookies, and Chromium writes them lazily: a relaunch is a kill, not a quit.
    let timer = null;
    browsing.cookies.on('changed', () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; browsing.cookies.flushStore().catch(() => {}); }, COOKIE_FLUSH_MS);
      if (typeof timer.unref === 'function') timer.unref();
    });
    // A tab's page that is a pdf becomes a download, which receivePdf hands to the renderer's viewer.
    browsing.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, (details, callback) => {
      const owner = details.resourceType === 'mainFrame' && details.webContents ? ownerOf(details.webContents) : null;
      const headers = owner && owner.tabOf(details.webContents) ? pdfAsDownload(details.responseHeaders) : null;
      // Cloudflare's check in place of the page (2026-11-11, Hudson: "this always just spins and never works"): it says so
      // itself, `cf-mitigated: challenge` (developers.cloudflare.com, "Detect a Challenge Page response"). The tab's state
      // carries it (`challenge`) for the Stage to offer the page in the person's own browser; the next answer without
      // the header takes it back. Nothing about the request or the check is changed here.
      if (owner && owner.challenged) owner.challenged(details.webContents, headerValue(details.responseHeaders, 'cf-mitigated').trim().toLowerCase() === 'challenge');
      callback(headers ? { responseHeaders: headers } : {});
    });
    browsing.on('will-download', (_event, item, contents) => { const owner = ownerOf(contents); if (owner) owner.receivePdf(item, contents); });
    // Every page in the session has the highlights' preload (MATH-54 build 2): a tab adopt() built around a webContents
    // Chromium made gets it as well, which a preload in a view's webPreferences would not reach.
    if (typeof browsing.registerPreloadScript === 'function') browsing.registerPreloadScript({ type: 'frame', id: PAGE_PRELOAD_ID, filePath: PAGE_PRELOAD });
    // The ad blocker (2026-11-30, ./adblock.cjs) takes the session's onBeforeRequest, for requests a Stage page makes; the
    // adult block (2026-12-11, ./adult.cjs) answers first, for every request of the session, the ad blocker on or off.
    const first = adult ? (details) => adult.verdict(details) : null;
    if (adblock) adblock.attach(browsing, { owns: (contents) => !!ownerOf(contents), first });
    else if (first) browsing.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => { let out = null; try { out = first(details); } catch { out = null; } callback(out || {}); });
  }
  shared.members.add(member);
  return shared;
}

// A page's zoom (2026-11-11): the steps ⌘+ and ⌘− move through and a pinch's change, shared with a Markdown file drawn on
// the Stage (2026-11-30; shared/page-zoom.cjs).
const { ZOOM_STEPS, nextZoom, zoomCommand } = require('../../shared/page-zoom.cjs');

function createBrowserViews({ electron, getWindow, send, appName, fileRoot, onLayerChange = () => {}, pdfDir = path.join(os.tmpdir(), 'engelbart-pdf'), partition = PARTITION, pageMarks = null, pageTheirs = null, saveLink = null, pageText = null, mention = null, newId = randomUUID, nextShortcut = () => null, adblock = null, adult = null }) {
  const { WebContentsView, session, Menu, clipboard, dialog, shell, screen = null } = electron;
  const entries = new Map(); // tab id -> { view, error, requested, pending, seq, found }
  const popups = new Set(); // child windows opened by pages
  const logins = new Map(); // request id -> answer(credentials | null)
  let counter = 0;
  const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(counter += 1)}`;
  let configured = false;

  const pageUrl = (value) => (isFileUrl(value) ? parseFileUrl(value, fileRoot ? fileRoot() : '') : parseBrowserUrl(value));

  /** Where `contents` may go: http(s) from anywhere; the disk only from a page already on it. */
  function allowed(value, contents) {
    if (value === 'about:blank') return true;
    try {
      if (isFileUrl(value) && !(contents && isFileUrl(contents.getURL()))) return false;
      pageUrl(value);
      return true;
    } catch {
      return false;
    }
  }

  // This window's part in the shared session (joinSession): whose pages are whose, and where a question about one is asked.
  let shared = null;
  const member = {
    owns: (contents) => !!tabOf(contents) || [...popups].some((popup) => !popup.isDestroyed() && popup.webContents === contents),
    tabOf: (contents) => tabOf(contents),
    receivePdf: (item, contents) => receivePdf(item, contents),
    ask: (message, detail, yes) => ask(message, detail, yes),
    challenged: (contents, on) => {
      const id = tabOf(contents), entry = id ? entries.get(id) : null;
      if (!entry || !!entry.challenge === !!on) return;
      entry.challenge = !!on;
      emit(id);
    },
  };
  function configureSession() {
    if (configured) return;
    configured = true;
    shared = joinSession(session.fromPartition(partition), member, adblock, adult);
  }

  /** GitHub's sign-in cookies in the Stage's session, gone (endedGithubSession): the next GitHub page is asked for signed out. */
  async function dropGithubSession() {
    configureSession();
    const cookies = session.fromPartition(partition).cookies;
    await Promise.all(GITHUB_SESSION_COOKIES.map((name) => cookies.remove('https://github.com', name).catch(() => {})));
  }

  function tabOf(contents) {
    for (const [id, entry] of entries) if (entry.view.webContents === contents) return id;
    return null;
  }

  // What a loaded page says, for search (2026-11-11, context/page-texts.cjs keepRenderedText): a page the library holds
  // by its address is read in the background with a plain request, which a page built by its scripts, or behind a
  // sign-in, answers with nothing. Once a tab's http(s) page has stopped loading and stayed put for READ_AFTER_MS,
  // `pageText(url, read)` is offered its words as drawn (`read`, asked for only if the library holds the page): never
  // an error page's, a check's, or more than MAX_READ_CHARS.
  const READ_AFTER_MS = 2500, MAX_READ_CHARS = 500000;
  function readSoon(id, entry) {
    if (typeof pageText !== 'function') return;
    clearTimeout(entry.readTimer);
    entry.readTimer = setTimeout(() => {
      entry.readTimer = null;
      const contents = entry.view.webContents;
      if (entries.get(id) !== entry || contents.isDestroyed() || contents.isLoading() || entry.error || entry.challenge) return;
      const url = contents.getURL();
      if (!/^https?:\/\//i.test(url) || entry.readUrl === url) return;
      entry.readUrl = url;
      const read = () => contents.executeJavaScript(`document.body ? String(document.body.innerText || '').slice(0, ${MAX_READ_CHARS}) : ''`, true).then((text) => (typeof text === 'string' && !contents.isDestroyed() && contents.getURL() === url ? text : ''), () => '');
      Promise.resolve().then(() => pageText(url, read)).catch(() => {});
    }, READ_AFTER_MS);
    if (typeof entry.readTimer.unref === 'function') entry.readTimer.unref();
  }

  /** A tab's download that is a pdf goes to a temporary file and then to the viewer. Any other download is Electron's to ask about. */
  function receivePdf(item, contents) {
    const id = tabOf(contents);
    const url = item.getURL();
    if (!id || !(PDF_TYPE.test(item.getMimeType()) || /\.pdf$/i.test(item.getFilename()) || pdfAddress(url))) return false;
    fs.mkdirSync(pdfDir, { recursive: true, mode: 0o700 });
    const file = path.join(pdfDir, `${nextId('pdf')}.pdf`);
    item.setSavePath(file);
    if (entries.has(id)) entries.get(id).download = url; // its page's cancelled load is this download, not a failure
    const shown = { id, url, name: pdfName(item.getFilename(), url), under: contents.getURL() || 'about:blank' };
    send('browser:pdf', { ...shown, loading: true });
    item.on('updated', () => { if (item.getReceivedBytes() > MAX_PDF_BYTES) item.cancel(); });
    item.once('done', (_event, state) => {
      let result;
      try {
        if (state !== 'completed') throw new Error(item.getReceivedBytes() > MAX_PDF_BYTES ? 'The pdf is larger than 200 MB' : 'The pdf did not download');
        result = { bytes: readPdf(file) };
      } catch (failure) {
        result = { error: failure.message };
      }
      fs.rm(file, { force: true }, () => {});
      if (entries.has(id)) send('browser:pdf', { ...shown, ...result });
    });
    return true;
  }

  /** A pdf on disk: read here, never loaded into the page. */
  function openPdfFile(id, url) {
    const entry = entries.get(id);
    const shown = { id, url: url.href, name: pdfName('', url.href), under: (entry && entry.view.webContents.getURL()) || 'about:blank' };
    let result;
    try { result = { bytes: readPdf(fileURLToPath(url)) }; } catch (failure) { result = { error: failure.code === 'ENOENT' ? 'Nothing is at that path' : failure.message }; }
    send('browser:pdf', { ...shown, ...result });
  }

  async function ask(message, detail, yes) {
    const win = getWindow();
    const options = { type: 'question', buttons: [yes, 'Don\u2019t Allow'], defaultId: 1, cancelId: 1, message, detail, noLink: true };
    const result = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return result.response === 0;
  }

  let handing = false; // one question at a time, however often a page tries
  async function handOver(url) {
    const scheme = externalScheme(url);
    if (!scheme || handing || String(url).length > 8192) return;
    handing = true;
    try {
      if (await ask(`Open this ${scheme}// link in its app?`, String(url).slice(0, 300), 'Open')) await shell.openExternal(String(url)).catch(() => {});
    } finally {
      handing = false;
    }
  }

  function assertId(id) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 128) throw new TypeError('Tab id must be a bounded string');
  }

  function emit(id) {
    const entry = entries.get(id);
    if (!entry) return;
    const contents = entry.view.webContents;
    send('browser:state', {
      id,
      // Until a page commits, getURL() is still the page before it: report where the tab is headed.
      // (a page on disk that has just renamed itself to a file that is not there is still the file it is: see did-navigate-in-page)
      url: entry.error ? entry.error.url : entry.pending || (entry.doc && isFileUrl(entry.doc) && isFileUrl(contents.getURL()) && diskPath(contents.getURL()) !== diskPath(entry.doc) ? entry.doc : contents.getURL()),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      error: entry.error,
      drawn: entry.drawn, // a page has arrived in this tab at least once (the Stage's "Waking…" waits for the first)
      challenge: !!entry.challenge, // the site answered with Cloudflare's check, not the page (joinSession)
    });
  }

  function focusAddress() {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.focus();
    send('browser:focus-address', {});
  }

  function contextMenu(contents, params, tab) {
    const template = [];
    if (tab && params.linkURL && allowed(params.linkURL, contents)) {
      template.push({ label: 'Open Link in New Tab', click: () => send('browser:open-tab', { url: params.linkURL, from: tab, background: true }) }); // no view yet: the Stage makes the tab
    }
    if (params.linkURL) template.push({ label: 'Copy Link', click: () => clipboard.writeText(params.linkURL) }, { type: 'separator' });
    // A picture under the pointer (2026-11-22, Hudson: "I should be able to copy image within Engelbart"): the picture
    // itself, as the page drew it, and its address.
    if (params.mediaType === 'image' || params.hasImageContents) {
      template.push({ label: 'Copy Image', click: () => { try { contents.copyImageAt(params.x, params.y); } catch { /* the page went */ } } });
      if (params.srcURL && !/^(data|blob):/i.test(params.srcURL)) template.push({ label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) });
      template.push({ type: 'separator' });
    }
    if (params.isEditable) template.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    else if (params.selectionText) {
      if (canHighlight(contents, params, tab)) template.push({ label: 'Highlight', click: () => { void highlightSelection(tab, contents); } });
      template.push({ role: 'copy' }, { type: 'separator' });
    }
    template.push({ label: 'Back', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() });
    template.push({ label: 'Forward', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() });
    template.push({ label: 'Reload', click: () => { if (tab) command(tab, 'reload'); else contents.reload(); } });
    template.push({ type: 'separator' });
    template.push({ label: 'Inspect Element', click: () => { contents.inspectElement(params.x, params.y); } });
    Menu.buildFromTemplate(template).popup({ window: getWindow() || undefined });
  }

  /* ------------------------------------------------------------------ highlights on web pages (MATH-54 build 2) */

  /** Highlight is offered for a selection, in a tab (not a popup, not a field), on a page whose ink is kept. */
  function canHighlight(contents, params, tab) {
    const chosen = String(params.selectionText || '').trim();
    return !!(pageMarks && tab && entries.has(tab) && !params.isEditable && chosen && chosen.length <= PAGE.MAX_EXACT && fileablePage(contents.getURL()));
  }

  /** A message from tab `id`'s page: the tab is still this one, and it came from its main frame (the preload's). */
  function fromTab(event, id, entry) {
    if (!event || entries.get(id) !== entry || tabOf(event.sender) !== id) return false;
    const frame = event.senderFrame, main = entry.view.webContents.mainFrame;
    return !!frame && !!main && (frame === main || frame.frameTreeNodeId === main.frameTreeNodeId);
  }

  /** The tab's preload is asked for the selection's quote, saved as a web mark, and told to tint it. */
  async function highlightSelection(id, contents) {
    const entry = entries.get(id);
    if (!entry || !pageMarks || contents.isDestroyed()) return false;
    const url = contents.getURL();
    if (!fileablePage(url)) return false;
    const nonce = nextId('quote');
    const quote = await new Promise((resolve) => {
      const timer = setTimeout(() => { if (entry.quoteWait && entry.quoteWait.nonce === nonce) entry.quoteWait = null; resolve(null); }, QUOTE_TIMEOUT_MS);
      if (typeof timer.unref === 'function') timer.unref();
      entry.quoteWait = { nonce, resolve: (value) => { clearTimeout(timer); entry.quoteWait = null; resolve(value); } };
      contents.send(PAGE.CHANNELS.quote, nonce);
    });
    // the page went elsewhere meanwhile: its selection is not this page's
    if (!quote || entries.get(id) !== entry || contents.isDestroyed() || contents.getURL() !== url) return false;
    const style = await styleFor(url); // the style of the moment (2026-11-11), kept by the mark for good
    const mark = { id: newId(), quote, note: null, at: new Date().toISOString(), ...(style ? { style } : {}) };
    let saved = false;
    try { saved = await pageMarks.add(url, mark); } catch { saved = false; }
    if (saved && !contents.isDestroyed()) contents.send(PAGE.CHANNELS.add, { nonce, mark: forPage(mark) });
    return !!saved;
  }

  /**
   * The selection on tab `id`'s page as it is now, for an @bart turn (MATH-54 build 3a): { quote, pageText }, or null when
   * there is none, the tab is gone, or the page does not answer within `timeoutMs`. Nothing is saved or tinted.
   */
  function pageSelection(id, { timeoutMs = SELECTION_TIMEOUT_MS } = {}) {
    const entry = entries.get(id);
    if (!entry) return Promise.resolve(null);
    const contents = entry.view.webContents;
    if (contents.isDestroyed()) return Promise.resolve(null);
    const nonce = nextId('selection');
    return new Promise((resolve) => {
      const timer = setTimeout(() => { entry.selectionWaits.delete(nonce); resolve(null); }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      entry.selectionWaits.set(nonce, (value) => { clearTimeout(timer); entry.selectionWaits.delete(nonce); resolve(value); });
      try { contents.send(PAGE.CHANNELS.selection, nonce); } catch { entry.selectionWaits.get(nonce)(null); }
    });
  }

  /**
   * What tab `id`'s page looks like now, as PNG bytes (its longer edge at most SHOT_MAX_EDGE), or null: no tab, a capture
   * that fails, takes past SHOT_TIMEOUT_MS or comes back empty.
   */
  async function screenshot(id) {
    const entry = entries.get(id);
    if (!entry || entry.view.webContents.isDestroyed()) return null;
    let timer;
    try {
      let image = await Promise.race([
        entry.view.webContents.capturePage(),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), SHOT_TIMEOUT_MS); }),
      ]);
      if (!image || image.isEmpty()) return null;
      const { width, height } = image.getSize();
      const scale = SHOT_MAX_EDGE / Math.max(width, height);
      if (scale < 1) image = image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' });
      const png = image.toPNG();
      return png && png.length ? png : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The tabs showing an Overleaf editor (overleaf.com/project/<id>) → [{ id, projectId, title, front }], `front` the one shown. */
  function overleafTabs() {
    const out = [];
    for (const [id, entry] of entries) {
      const contents = entry.view.webContents;
      if (contents.isDestroyed() || entry.error) continue;
      const projectId = OVERLEAF.overleafProjectId(contents.getURL());
      if (projectId) out.push({ id, projectId, title: contents.getTitle(), front: entry.view.getVisible() });
    }
    return out;
  }

  /**
   * The editor of tab `id`'s Overleaf page read now (../overleaf/editor.cjs readEditor): { ok: true, read } or
   * { ok: false, why }. A tab that is gone or not an Overleaf editor is { ok: false, why: 'error' }.
   */
  function readOverleaf(id, { timeoutMs = OVERLEAF.READ_TIMEOUT_MS } = {}) {
    const entry = entries.get(id);
    const contents = entry && entry.view.webContents;
    if (!contents || contents.isDestroyed() || !OVERLEAF.overleafProjectId(contents.getURL())) return Promise.resolve({ ok: false, why: 'error' });
    return OVERLEAF.readEditor(contents, { timeoutMs });
  }

  /** What tab `id`'s preload may ask (its marks) and answer (a quote or a selection main asked for), on the tab's own ipc. */
  function listenToPage(contents, id, entry) {
    if (!contents.ipc) return;
    contents.ipc.handle(PAGE.CHANNELS.marks, async (event, ...args) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      if (args.length) throw new TypeError('marks takes nothing');
      const url = contents.getURL();
      if (!pageMarks || !fileablePage(url)) return [];
      try { return marksForPage(await pageMarks.list(url)); } catch { return []; }
    });
    // What Curius has on the page from other people (2026-11-22, `pageTheirs`: curius.cjs network, [] when it is not
    // connected, reading is switched off, or the page is switched off): the page draws them under its own marks.
    contents.ipc.handle(PAGE.CHANNELS.theirs, async (event, ...args) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      if (args.length) throw new TypeError('theirs takes nothing');
      const url = contents.getURL();
      if (!pageTheirs || !/^https?:/i.test(url)) return [];
      try { return PAGE.theirsInput(await pageTheirs(url)); } catch { return []; }
    });
    // A person of Curius's pressed in the page (2026-11-22, Hudson: "hover over people and see their profile on Curious
    // and go to their Twitter or save their profile to my library"): their profile or their Twitter in a tab beside this
    // one, or their profile kept in the library (`saveLink`). Only those addresses are ever made here, from a name of
    // Curius's own shape and a handle of Twitter's.
    contents.ipc.handle(PAGE.CHANNELS.theirsAct, async (event, value) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      const input = value && typeof value === 'object' ? value : {};
      const userLink = typeof input.userLink === 'string' && /^[\w.-]{1,80}$/.test(input.userLink) ? input.userLink : '';
      const handle = typeof input.twitter === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(input.twitter) ? input.twitter : '';
      const profile = userLink ? `https://curius.app/${userLink}` : '';
      if (input.act === 'profile' && profile) { send('browser:open-tab', { url: profile, from: id, background: false }); return { ok: true }; }
      if (input.act === 'twitter' && handle) { send('browser:open-tab', { url: `https://x.com/${handle}`, from: id, background: false }); return { ok: true }; }
      if (input.act === 'save' && profile && saveLink) {
        const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
        try { await saveLink(profile, name ? `${name} on Curius` : ''); return { ok: true }; } catch (error) { return error && error.code === 'EXISTS' ? { exists: true } : { ok: false }; }
      }
      return { ok: false };
    });
    contents.ipc.on(PAGE.CHANNELS.quote, (event, reply) => {
      const waiting = entry.quoteWait;
      if (!waiting || !fromTab(event, id, entry) || !reply || typeof reply !== 'object' || reply.nonce !== waiting.nonce) return;
      waiting.resolve(quoteInput(reply.quote));
    });
    contents.ipc.on(PAGE.CHANNELS.section, (event, reply) => {
      const waiting = reply && typeof reply === 'object' ? entry.sectionWaits.get(reply.nonce) : null;
      if (!waiting || !fromTab(event, id, entry)) return;
      waiting(reply.shown === true);
    });
    contents.ipc.on(PAGE.CHANNELS.selection, (event, reply) => {
      const waiting = reply && typeof reply === 'object' ? entry.selectionWaits.get(reply.nonce) : null;
      if (!waiting || !fromTab(event, id, entry)) return;
      waiting(selectionInput(reply));
    });
    // boxes (MATH-70): what a box drawn here is, where the page's boxes are now, whether a field has the keyboard
    contents.ipc.on(PAGE.CHANNELS.box, (event, reply) => {
      const waiting = entry.boxWait;
      if (!waiting || !fromTab(event, id, entry) || !reply || typeof reply !== 'object' || reply.nonce !== waiting.nonce) return;
      waiting.resolve(boxReplyInput(reply));
    });
    contents.ipc.on(PAGE.CHANNELS.boxes, (event, report) => {
      if (!fromTab(event, id, entry)) return;
      const got = boxReportInput(report);
      if (got) drawBoxes(entry, contents, got);
    });
    contents.ipc.on(PAGE.CHANNELS.editing, (event, value) => { if (fromTab(event, id, entry)) entry.editing = value === true; });
    // build 2: a box resized, where the selected one is in the viewport, a frame painted, the cursor over a handle
    contents.ipc.handle(PAGE.CHANNELS.boxResize, async (event, value) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      const got = boxResizeInput(value);
      return got ? resizeBox(id, entry, contents, got) : null;
    });
    contents.ipc.on(PAGE.CHANNELS.boxView, (event, value) => {
      if (!fromTab(event, id, entry)) return;
      entry.boxView = boxViewInput(value);
      if (entry.view.getVisible() || card.tab === id) placeCard(id);
    });
    contents.ipc.on(PAGE.CHANNELS.frame, (event, nonce) => {
      const waiting = typeof nonce === 'string' ? entry.frameWaits.get(nonce) : null;
      if (waiting && fromTab(event, id, entry)) waiting();
    });
    contents.ipc.on(PAGE.CHANNELS.cursor, (event, value) => { if (fromTab(event, id, entry)) setCursor(entry, contents, CURSOR_VALUES.has(value) ? value : ''); });
    // notes in the page (2026-11-11): how they look here, Caveat, a selection kept, a note changed, asked, a highlight
    // removed, an answer's exchange opened
    contents.ipc.handle(PAGE.CHANNELS.look, async (event, ...args) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      if (args.length) throw new TypeError('look takes nothing');
      const url = contents.getURL(), fileable = !!pageMarks && fileablePage(url);
      return { fileable, current: fileable ? await styleFor(url) : null, types: PAGE_TYPES, running: lastRunning };
    });
    contents.ipc.handle(PAGE.CHANNELS.font, async (event, ...args) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      if (args.length) throw new TypeError('font takes nothing');
      return caveatFaces();
    });
    contents.ipc.handle(PAGE.CHANNELS.keep, async (event, value) => {
      if (!fromTab(event, id, entry)) throw new Error('Not a page in the Stage');
      return keepFromPage(id, entry, value);
    });
    contents.ipc.on(PAGE.CHANNELS.patch, (event, value) => { if (fromTab(event, id, entry)) patchFromPage(id, entry, value); });
    contents.ipc.on(PAGE.CHANNELS.ask, (event, value) => { if (fromTab(event, id, entry)) void askFromPage(id, entry, value); });
    // the @ menu in a note (2026-11-11): the library's rows for what was typed (`mention`, the app's); a mention clicked
    contents.ipc.handle(PAGE.CHANNELS.mention, async (event, query) => (fromTab(event, id, entry) ? mentionRows(query) : []));
    contents.ipc.on(PAGE.CHANNELS.openItem, (event, lib) => { if (fromTab(event, id, entry) && typeof lib === 'string' && /^[\w-]{1,64}$/.test(lib)) send('browser:open-item', { id: lib }); });
    // a pinch, or Ctrl + the wheel, on the page (page-preload.cjs): the page zooms with it
    contents.ipc.on(PAGE.CHANNELS.zoom, (event, by) => { if (fromTab(event, id, entry) && Number.isFinite(by)) zoomTo(contents, nextZoom(contents.getZoomFactor() || 1, { by })); });
    contents.ipc.on(PAGE.CHANNELS.remove, (event, markId) => { if (fromTab(event, id, entry) && typeof markId === 'string' && /^[\w-]{1,64}$/.test(markId)) void removeHighlight(id, markId); });
    contents.ipc.on(PAGE.CHANNELS.open, (event, value) => { if (fromTab(event, id, entry)) openThread(id, value); });
    // the page's tints are styled anew with each document (insertCSS lasts until the page goes)
    contents.on('dom-ready', () => {
      if (contents.isDestroyed()) return;
      contents.insertCSS(MARK_CSS).catch(() => {});
      // a guide's sections (2026-11-11) stay with the document they were given for, and come again when it is reloaded
      if (entry.sections && sameDocument(entry.sections.url, contents.getURL())) contents.send(PAGE.CHANNELS.sections, entry.sections.list);
      else entry.sections = null;
    });
    // a new document has none of the boxes' rule, nothing selected and no field with the keyboard yet
    // (the keys of the rules inserted before are kept and taken out at the next drawing: a page given back from the
    // back-forward cache still has them; for a new one, removing them does nothing)
    contents.on('did-navigate', (_event, url) => {
      entry.doc = url; // the document the tab holds (did-navigate-in-page puts a disk page back at it)
      entry.boxes = null; entry.boxCss = null; entry.editing = false; entry.boxView = { id: null }; entry.boxHide = null; entry.runningSent = '';
      setCursor(entry, contents, '');
      if (layer.tab === id) endBox(false);
      if (card.tab === id) hideCard();
    });
    // the same document at another address (a page that changes its own address): its boxes are that address's
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      // A page on disk that renames itself to a file that is not there (2026-11-21: a saved copy of a page whose scripts
      // set their own address, as a YouTube page's did: file:///watch?v=…) is put back at the file it is. The library
      // finds a tab's row by where the tab is, and Save, the note button and ink all go by that address.
      if (isMainFrame && entry.doc && isFileUrl(url) && isFileUrl(entry.doc) && diskPath(url) !== diskPath(entry.doc)) {
        contents.executeJavaScript(`try { history.replaceState(history.state, '', ${JSON.stringify(entry.doc)}); } catch (e) {}`, true).catch(() => {});
        return;
      }
      if (isMainFrame && entry.sections) contents.send(PAGE.CHANNELS.sections, entry.sections.list); // the page's text may have changed
      if (!isMainFrame || !pageMarks || !fileablePage(url)) return;
      Promise.resolve(pageMarks.list(url)).then((list) => {
        if (!contents.isDestroyed() && contents.getURL() === url) contents.send(PAGE.CHANNELS.boxSet, marksForPage(list).filter((m) => m.box));
      }, () => {});
    });
  }

  /* ------------------------------------------------------------------------------------------- boxes (MATH-70) */

  // The page's boxes drawn by one inserted rule, the new one in before the old one is taken out; one change at a time.
  function drawBoxes(entry, contents, report) {
    entry.boxes = report;
    entry.boxDraw = entry.boxDraw.then(async () => {
      if (contents.isDestroyed() || entry.boxes !== report) return;
      // a box being pictured after a resize is left out until its picture is taken
      const z = report.resizing, rect = z && report.rects.find((r) => r.id === z.id);
      // a box's picture is taken without the notes' symbols too
      const css = BOX.boxesCss(entry.boxHide ? report.rects.filter((r) => r.id !== entry.boxHide) : report.rects, report.selected, report.size, z ? z.id : null, entry.boxHide ? [] : report.notes)
        + (rect ? BOX.readoutCss({ x: z.x, y: z.y, w: rect.w, h: rect.h, zoom: contents.getZoomFactor() || 1, viewport: z.viewport }) : '');
      if (css === entry.boxCss) return;
      const old = entry.boxKey;
      entry.boxCss = css;
      entry.boxKey = css ? await contents.insertCSS(css).catch(() => null) : null;
      if (old) await contents.removeInsertedCSS(old).catch(() => {});
    });
    return entry.boxDraw;
  }
  const selectedBox = (entry) => (entry.boxes && entry.boxes.selected && entry.boxes.rects.some((r) => r.id === entry.boxes.selected) ? entry.boxes.selected : null);

  // The drawing layer: one per window, made the first time it is wanted, over the tab in front while a box is drawn.
  const layer = { view: null, ready: false, tab: null, mode: null, queued: null };
  function layerView() {
    if (layer.view) return layer.view;
    const view = new WebContentsView({ webPreferences: { preload: BOX_LAYER_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    const contents = view.webContents;
    contents.on('focus', () => send('browser:focused', { id: layer.tab })); // the Stage's, as its page is (attach)
    contents.on('did-finish-load', () => { layer.ready = true; if (layer.queued) { contents.send(LAYER.CHANNELS.start, layer.queued); layer.queued = null; } });
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (contents.ipc) {
      contents.ipc.on(LAYER.CHANNELS.done, (_event, rect) => { const tab = layer.tab; endBox(true); if (tab && rect) void makeBox(tab, rect); });
      contents.ipc.on(LAYER.CHANNELS.click, (_event, point) => {
        const tab = layer.tab, entry = tab ? entries.get(tab) : null;
        endBox(true);
        if (entry && point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
          const zoom = entry.view.webContents.getZoomFactor() || 1;
          entry.view.webContents.send(PAGE.CHANNELS.boxHit, { x: point.x / zoom, y: point.y / zoom });
        }
      });
      contents.ipc.on(LAYER.CHANNELS.cancel, () => endBox(true));
    }
    contents.loadURL(BOX_LAYER_PAGE).catch(() => {});
    layer.view = view;
    return view;
  }

  /** Whether tab `id` can be boxed now: a tab in front, showing a page whose ink is kept, not loading for the first time. */
  function canBox(id) {
    const entry = entries.get(id);
    return !!(pageMarks && entry && entry.view.getVisible() && !entry.error && !entry.view.webContents.isDestroyed() && fileablePage(entry.view.webContents.getURL()));
  }

  /** The drawing layer over tab `id` (`mode` 'button', the Stage's Box; 'alt', ⌥ held in the page), with the keyboard. */
  function startBox(id, mode = 'button') {
    assertId(id);
    const win = getWindow();
    if (!canBox(id) || !win || win.isDestroyed()) return false;
    const entry = entries.get(id);
    const view = layerView();
    if (layer.tab && layer.tab !== id) endBox(false);
    hideCardView(); // under the layer it could not be used; it comes back with the layer gone
    win.contentView.addChildView(view); // again: on top
    view.setBounds(entry.view.getBounds());
    view.setVisible(true);
    onLayerChange();
    layer.tab = id;
    layer.mode = mode;
    const start = { mode, ...pointerIn(win, entry.view.getBounds()) };
    if (layer.ready) view.webContents.send(LAYER.CHANNELS.start, start); else layer.queued = start;
    view.webContents.focus();
    send('browser:boxing', { id, on: true });
    return true;
  }

  /** Where the pointer is over a view at `bounds` as the layer comes up: { at: { x, y, screenX, screenY } }, or nothing. */
  function pointerIn(win, bounds) {
    if (!screen || typeof screen.getCursorScreenPoint !== 'function' || typeof win.getContentBounds !== 'function') return {};
    try {
      const p = screen.getCursorScreenPoint(), content = win.getContentBounds();
      const x = p.x - content.x - bounds.x, y = p.y - content.y - bounds.y;
      return x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height ? { at: { x, y, screenX: p.x, screenY: p.y } } : {};
    } catch {
      return {};
    }
  }

  /** The drawing layer gone; with `focusPage`, the page under it has the keyboard again. */
  function endBox(focusPage = true) {
    const id = layer.tab;
    if (!id) return false;
    layer.tab = null;
    layer.mode = null;
    layer.queued = null;
    if (layer.view) layer.view.setVisible(false);
    const entry = entries.get(id);
    if (focusPage && entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.focus();
    send('browser:boxing', { id, on: false });
    if (entry && entry.view.getVisible()) placeCard(id);
    return true;
  }

  /** The page's picture of `rect` (the view's pixels) as PNG bytes, its longer edge at most SHOT_MAX_EDGE; null when it fails. */
  async function cropOf(contents, rect) {
    let timer;
    try {
      const bounds = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width: Math.max(1, Math.round(rect.w)), height: Math.max(1, Math.round(rect.h)) };
      let image = await Promise.race([contents.capturePage(bounds), new Promise((resolve) => { timer = setTimeout(() => resolve(null), SHOT_TIMEOUT_MS); })]);
      if (!image || image.isEmpty()) return null;
      const { width, height } = image.getSize();
      const scale = SHOT_MAX_EDGE / Math.max(width, height);
      if (scale < 1) image = image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' });
      const png = image.toPNG();
      return png && png.length ? png : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A box drawn over tab `id` at `rect` (the layer's pixels, which are the page view's): the page says what it is kept by
   * and what text is under it, its picture is taken, and it is saved as a mark in the page's ink and drawn. → whether it
   * was saved.
   */
  async function makeBox(id, rect) {
    const entry = entries.get(id);
    if (!entry || !pageMarks || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.w <= 0 || rect.h <= 0) return false;
    const contents = entry.view.webContents;
    if (contents.isDestroyed()) return false;
    const url = contents.getURL();
    if (!fileablePage(url)) return false;
    const zoom = contents.getZoomFactor() || 1;
    const nonce = nextId('box');
    const [got, crop] = await Promise.all([
      new Promise((resolve) => {
        const timer = setTimeout(() => { if (entry.boxWait && entry.boxWait.nonce === nonce) entry.boxWait = null; resolve(null); }, BOX_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        entry.boxWait = { nonce, resolve: (value) => { clearTimeout(timer); entry.boxWait = null; resolve(value); } };
        contents.send(PAGE.CHANNELS.box, { nonce, rect: { x: rect.x / zoom, y: rect.y / zoom, w: rect.w / zoom, h: rect.h / zoom } });
      }),
      cropOf(contents, rect),
    ]);
    if (!got || entries.get(id) !== entry || contents.isDestroyed() || contents.getURL() !== url) return false;
    const markId = newId(), style = await styleFor(url);
    const mark = { id: markId, box: got.box, crop: crop ? BOX.cropName(markId) : null, text: got.text, note: null, at: new Date().toISOString(), ...(style ? { style } : {}) };
    let saved = false;
    try { saved = await pageMarks.add(url, mark, { crop }); } catch { saved = false; }
    if (saved && !contents.isDestroyed()) contents.send(PAGE.CHANNELS.boxAdd, { id: mark.id, box: mark.box, select: true }); // a box just drawn is selected
    return !!saved;
  }

  /** Tab `id`'s page painted at least once since now (its preload's two frames), or FRAME_TIMEOUT_MS gone by. */
  function pageFrame(entry, contents) {
    const nonce = nextId('frame');
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); entry.frameWaits.delete(nonce); resolve(); };
      const timer = setTimeout(done, FRAME_TIMEOUT_MS);
      if (typeof timer.unref === 'function') timer.unref();
      entry.frameWaits.set(nonce, done);
      try { contents.send(PAGE.CHANNELS.frame, nonce); } catch { done(); }
    });
  }

  /**
   * Box `got.id` resized on tab `id`'s page to `got.rect` (its viewport's CSS pixels), kept by `got.box` with `got.text`
   * under it: its picture is taken without its own lines (drawn without it, the page painted), and the mark updated with
   * them and the picture under a new name (store/library.cjs updateWebMark). → { box } as it is kept now, or null.
   */
  async function resizeBox(id, entry, contents, got) {
    if (!pageMarks || !pageMarks.update || contents.isDestroyed()) return null;
    const url = contents.getURL();
    if (!fileablePage(url)) return null;
    const zoom = contents.getZoomFactor() || 1;
    entry.boxHide = got.id;
    let crop = null;
    try {
      if (entry.boxes) await drawBoxes(entry, contents, entry.boxes);
      await pageFrame(entry, contents);
      crop = await cropOf(contents, { x: got.rect.x * zoom, y: got.rect.y * zoom, w: got.rect.w * zoom, h: got.rect.h * zoom });
    } finally {
      if (entry.boxHide === got.id) entry.boxHide = null;
      if (entry.boxes && !contents.isDestroyed()) void drawBoxes(entry, contents, entry.boxes);
    }
    if (entries.get(id) !== entry || contents.isDestroyed() || contents.getURL() !== url) return null;
    let mark = null;
    try { mark = await pageMarks.update(url, got.id, { box: got.box, text: got.text }, { crop }); } catch { mark = null; }
    if (!mark || !BOX.isBox(mark)) return null;
    if (card.tab === id && card.markId === got.id) void refreshCard();
    return { box: mark.box };
  }

  /** The cursor the pointer has over the page: a handle's (an inserted rule over everything), or the page's own (''). */
  function setCursor(entry, contents, value) {
    if (entry.cursor === value) return;
    entry.cursor = value;
    entry.cursorDraw = entry.cursorDraw.then(async () => {
      if (contents.isDestroyed() || entry.cursor !== value) return;
      const old = entry.cursorKey;
      entry.cursorKey = value ? await contents.insertCSS(`html,html *,html *::before,html *::after{cursor:${value} !important}`).catch(() => null) : null;
      if (old) await contents.removeInsertedCSS(old).catch(() => {});
    });
  }

  /* --------------------------------------------------------------------------------- the selected box's card */

  // One per window, made the first time a box is selected: { view, ready, tab, markId, height, running, note }.
  // A note's exchange (2026-11-11) is this view too, in mode 'thread' (else 'box'): a popup centred over the page, opened
  // by a click on an answer's line in a note (openThread), closed by Escape or a click anywhere else (its view losing the
  // keyboard). `last`, the mark it was for before, whose note may still come; `focusAsk`, the answer it was opened on.
  const card = { view: null, ready: false, tab: null, markId: null, mode: null, last: null, height: 0, width: 0, sizes: new Map(), running: [], note: null, saving: Promise.resolve(), queued: null, focusAsk: null, openedAt: 0, pageSent: '', continueIn: 'project' };
  /** Messages from the card's own page alone (box-card.html, its main frame). */
  function fromCard(event) {
    try { assertTrustedRenderer(event, BOX_CARD_URL); } catch { return false; }
    return !!card.view && event.sender === card.view.webContents;
  }
  function cardView() {
    if (card.view) return card.view;
    const view = new WebContentsView({ webPreferences: { preload: BOX_CARD_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    const contents = view.webContents;
    contents.on('focus', () => send('browser:focused', { id: card.tab })); // the Stage's, as its page is (attach)
    // a click anywhere else closes the popup (2026-11-11): the page, the app, another window
    // (not the blur of a popup being opened on another note: the page it gave the keyboard to for a moment)
    contents.on('blur', () => { if (card.mode === 'thread' && card.view && card.view.getVisible() && Date.now() - card.openedAt > THREAD_SETTLE_MS) closeThread(false); });
    contents.on('did-finish-load', () => { card.ready = true; if (card.queued) { contents.send(CARD.CHANNELS.state, card.queued); card.queued = null; } });
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Esc in the card gives the keyboard back to the page, the box still selected; the popup it closes
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape') return;
      const entry = card.tab ? entries.get(card.tab) : null;
      if (!entry || entry.view.webContents.isDestroyed()) return;
      event.preventDefault();
      if (card.mode === 'thread') { closeThread(true); return; }
      entry.view.webContents.focus();
    });
    if (contents.ipc) {
      contents.ipc.on(CARD.CHANNELS.ready, (event) => { if (fromCard(event)) void refreshCard(); });
      contents.ipc.on(CARD.CHANNELS.note, (event, text) => { if (fromCard(event) && typeof text === 'string' && text.length <= NOTE_MAX) saveCardNote(text); });
      contents.ipc.on(CARD.CHANNELS.ask, (event, question) => { if (fromCard(event) && typeof question === 'string' && question.trim() && question.length <= 8000) void cardAsk(question.trim()); });
      contents.ipc.handle(CARD.CHANNELS.mention, async (event, query) => (fromCard(event) ? mentionRows(query) : [])); // the popup's field's @ menu
      contents.ipc.on(CARD.CHANNELS.stop, (event, askId) => { if (fromCard(event) && typeof askId === 'string' && askId.length <= 64) send('browser:box-stop', { askId }); });
      contents.ipc.on(CARD.CHANNELS.remove, (event) => {
        if (!fromCard(event) || !card.tab || !card.markId || card.mode !== 'box') return;
        void removeBox(card.tab, card.markId);
      });
      // an answer in the popup (2026-11-11): Copy, Continue in project, Delete; and the popup closed (its ×)
      contents.ipc.on(CARD.CHANNELS.copy, (event, text) => { if (fromCard(event) && typeof text === 'string' && text.length <= 200000 && clipboard && typeof clipboard.writeText === 'function') clipboard.writeText(text); });
      contents.ipc.on(CARD.CHANNELS.continue, (event, askId) => { if (fromCard(event) && typeof askId === 'string' && askId.length <= 64) void continueAsk(askId); });
      contents.ipc.on(CARD.CHANNELS.deleteAsk, (event, askId) => { if (fromCard(event) && typeof askId === 'string' && askId.length <= 64) void deleteAsk(askId); });
      contents.ipc.on(CARD.CHANNELS.close, (event) => { if (fromCard(event) && card.mode === 'thread') closeThread(true); });
      // a link or a citation clicked in an answer (2026-11-30, Hudson: "the hyperlkinks when i open up abrt whn annotating a
      // document dont work"): the card's page never follows one, so it is handed to the window's renderer, whose Stage
      // opens it in a tab of its own as a link in a pdf note's popup opens (Stage.jsx openAnswerLink)
      contents.ipc.on(CARD.CHANNELS.openLink, (event, href) => {
        const url = cardLink(href);
        if (fromCard(event) && url && card.tab) send('browser:card-link', { tab: card.tab, url });
      });
      contents.ipc.on(CARD.CHANNELS.size, (event, value) => {
        const height = value && typeof value === 'object' ? Number(value.height) : NaN;
        const width = value && typeof value === 'object' ? Number(value.width) : NaN;
        if (!fromCard(event) || !Number.isFinite(height)) return;
        card.height = Math.max(CARD_MIN_H, Math.min(CARD_MAX_H, Math.ceil(height)));
        // the popup is as wide as main says (its `width`), never as wide as it last was: that would only ever narrow it
        card.width = card.mode === 'thread' ? 0 : Number.isFinite(width) && width > 0 ? Math.min(CARD_W, Math.ceil(width)) : 0;
        // kept a box (the last 200), so the card is placed at its own size the next time that box is selected, not first
        // at the widest and then moved (2026-10-07)
        if (card.markId && card.mode === 'box') { card.sizes.delete(card.markId); card.sizes.set(card.markId, { height: card.height, width: card.width }); }
        if (card.sizes.size > 200) card.sizes.delete(card.sizes.keys().next().value);
        if (card.tab) placeCard(card.tab);
      });
    }
    contents.loadURL(BOX_CARD_URL).catch(() => {});
    card.view = view;
    return view;
  }
  function sendCard(state) {
    if (!card.view || card.view.webContents.isDestroyed()) return;
    if (card.ready) card.view.webContents.send(CARD.CHANNELS.state, state); else card.queued = state;
  }
  /** How a mark's words look in the card, on its white (2026-11-11: the answers in the note's own type). */
  function cardType(m) {
    const style = STYLE.styleOfMark(m, STYLE.LEGACY_WEB);
    return { note: STYLE.noteType(style, 'light'), answer: STYLE.answerType(style, 'light'), soft: STYLE.answerType(style, 'light', { soft: true }) };
  }
  /**
   * The card given its mark as it is kept now ({ id, note, asks }, and for the popup its passage) and what the Stage has
   * running from it; for the popup, its page given the mark too (its note drawn as it is now).
   */
  async function refreshCard() {
    const { tab, markId, mode } = card;
    const entry = tab ? entries.get(tab) : null;
    if (!entry || !markId || !pageMarks) return;
    let list = [];
    try { list = await pageMarks.list(entry.view.webContents.getURL()); } catch { list = []; }
    if (card.tab !== tab || card.markId !== markId || card.mode !== mode) return;
    const m = (Array.isArray(list) ? list : []).find((x) => x && x.id === markId);
    const mark = m ? { id: m.id, note: typeof m.note === 'string' ? m.note : '', asks: cardAsks(m.asks) } : { id: markId, note: '', asks: [] };
    const running = card.running.filter((p) => p.markId === markId);
    if (mode === 'thread') {
      if (!m) { closeThread(true); return; } // removed meanwhile
      const win = getWindow(), appZoom = (win && win.webContents && win.webContents.getZoomFactor && win.webContents.getZoomFactor()) || 1;
      const page = entry.view.getBounds();
      const width = Math.max(240, Math.min(THREAD_W, Math.floor(page.width / appZoom) - 2 * SEL.CARD_SHADE.side));
      sendCard({ mode, mark: { ...mark, quote: m.quote ? String(m.quote.exact || '') : '' }, running, type: cardType(m), focusAsk: card.focusAsk, continueIn: card.continueIn, canAsk: mode === 'thread' && passageOfMark(m) != null, width, maxHeight: Math.max(120, Math.floor(page.height / appZoom)) });
      const contents = entry.view.webContents, one = forPage(m), text = JSON.stringify(one);
      if (one && !contents.isDestroyed() && card.pageSent !== text) { card.pageSent = text; contents.send(PAGE.CHANNELS.mark, one); }
      return;
    }
    sendCard({ mode, mark, running, type: cardType(m) });
  }
  /**
   * The card's note saved on its mark, one save after another. A note that comes once the card has gone is the mark's it
   * was showing (`card.last`): what was typed there last is kept.
   */
  function saveCardNote(text) {
    const at = card.markId ? { tab: card.tab, markId: card.markId, url: null } : card.last;
    const entry = at && at.tab ? entries.get(at.tab) : null, markId = at && at.markId;
    if (!entry || !markId || !pageMarks || !pageMarks.update) return;
    if (card.markId) card.note = { markId, text };
    const url = at.url || entry.view.webContents.getURL();
    card.saving = card.saving.then(() => pageMarks.update(url, markId, { note: text })).catch(() => null);
  }
  /** The card's mark, before it is let go of or another is shown: a note still on its way is that one's. */
  function rememberCard() {
    const entry = card.tab && card.markId ? entries.get(card.tab) : null;
    card.last = entry && !entry.view.webContents.isDestroyed() ? { tab: card.tab, markId: card.markId, url: entry.view.webContents.getURL() } : card.last;
  }
  /** Whether two quotes are the same passage, as the page is given them (marksForPage's affixes). */
  function sameQuote(a, b) {
    if (!a || !b || typeof a.exact !== 'string' || a.exact !== b.exact) return false;
    return String(a.prefix || '').slice(-PAGE.MAX_AFFIX) === String(b.prefix || '').slice(-PAGE.MAX_AFFIX) && String(a.suffix || '').slice(0, PAGE.MAX_AFFIX) === String(b.suffix || '').slice(0, PAGE.MAX_AFFIX);
  }

  /* ----------------------------------------------------------------------- notes in the page (2026-11-11) */

  /** The style a page's new marks get (its source's: store/annotation-settings.cjs, through `pageMarks.style`), or null. */
  async function styleFor(url) {
    if (!pageMarks || typeof pageMarks.style !== 'function') return null;
    try { return STYLE.cleanStyle(await pageMarks.style(url)); } catch { return null; }
  }
  /**
   * A selection tab `id`'s page keeps (Enter, or the first character of its note): { quote, note } kept as a highlight in
   * the style of the moment, after whatever the page saved before it. The same passage kept already (its quote word for
   * word) is that mark: never two marks for one passage. → the mark as the page is given it (forPage), or null.
   */
  async function keepFromPage(id, entry, value) {
    const contents = entry.view.webContents;
    const quote = value && typeof value === 'object' ? quoteInput(value.quote) : null;
    // a note typed at an empty place of the page (2026-11-11): no passage, only where it is
    const spot = !quote && value && typeof value === 'object' ? PAGE.spotInput(value.spot) : null;
    if ((!quote && !spot) || !pageMarks || contents.isDestroyed()) return null;
    const note = typeof value.note === 'string' && value.note.length <= NOTE_MAX ? value.note : '';
    const curius = quote ? curiusInput(value.curius) : null;
    const url = contents.getURL();
    if (!fileablePage(url)) return null;
    const style = await styleFor(url);
    const filed = entry.saving.then(async () => {
      if (spot) { const mark = { id: newId(), spot, note: note || null, at: new Date().toISOString(), ...(style ? { style } : {}) }; return (await pageMarks.add(url, mark)) ? mark : null; }
      let list = [];
      try { list = await pageMarks.list(url); } catch { list = []; }
      const twin = (Array.isArray(list) ? list : []).find((m) => m && !BOX.isBox(m) && sameQuote(m.quote, quote));
      if (twin) return twin;
      const mark = { id: newId(), quote, note: note || null, at: new Date().toISOString(), ...(style ? { style } : {}), ...(curius ? { curius } : {}) };
      return (await pageMarks.add(url, mark)) ? mark : null;
    }).catch(() => null);
    entry.saving = filed.then(() => null);
    const kept = await filed;
    if (!kept || entries.get(id) !== entry || contents.isDestroyed() || contents.getURL() !== url) return null;
    return forPage(kept);
  }
  /** A note changed in the page (its words, place or width), saved in turn; the popup on it shows it. */
  function patchFromPage(id, entry, value) {
    const got = patchInput(value), contents = entry.view.webContents;
    if (!got || !pageMarks || !pageMarks.update || contents.isDestroyed()) return;
    const url = contents.getURL();
    if (!fileablePage(url)) return;
    entry.saving = entry.saving.then(() => pageMarks.update(url, got.id, got.patch)).then(() => {
      if (card.tab === id && card.markId === got.id && card.mode === 'thread' && 'note' in got.patch) void refreshCard();
    }, () => null);
  }
  /**
   * @bart from a note in tab `id`'s page ({ id, question, note, pageText }): the note saved first, then asked through the
   * window's renderer, as a box's card asks (Stage.jsx onBrowserBoxAsk), with the mark's answers so far as its turns.
   */
  async function askFromPage(id, entry, value) {
    const contents = entry.view.webContents;
    if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id) || !pageMarks || contents.isDestroyed()) return;
    const question = typeof value.question === 'string' ? value.question.trim() : '';
    const note = typeof value.note === 'string' && value.note.length <= NOTE_MAX ? value.note : null;
    if (!question || question.length > 8000) return; // ipc.cjs takes a question of at most 8,000 characters, from a document too
    const url = contents.getURL();
    if (!fileablePage(url)) return;
    if (note != null && pageMarks.update) entry.saving = entry.saving.then(() => pageMarks.update(url, value.id, { note })).catch(() => null);
    await entry.saving;
    let list = [];
    try { list = await pageMarks.list(url); } catch { list = []; }
    const m = (Array.isArray(list) ? list : []).find((x) => x && x.id === value.id);
    // a note with no passage (`spot`, 2026-11-12) asks too: no quote goes, only the note and the page's words near it
    const exact = passageOfMark(m);
    if (!m || BOX.isBox(m) || exact == null || entries.get(id) !== entry || contents.isDestroyed() || contents.getURL() !== url) return;
    const turns = cardAsks(m.asks).slice(-40).map((a) => ({ question: a.question, answer: a.answer }));
    const pageText = typeof value.pageText === 'string' ? value.pageText.slice(0, MAX_PAGE_TEXT) : '';
    send('browser:box-ask', { tab: id, markId: m.id, url, title: contents.getTitle(), question, note: note != null ? note : String(m.note || ''), agent: agentOfNote(note != null ? note : m.note), turns, quote: exact, pageText });
  }
  /** A highlight removed in its page (Backspace on it in focus): out of the page's ink, kept for ⌘Z. → whether it was. */
  async function removeHighlight(id, markId) {
    const entry = entries.get(id);
    if (!entry || !pageMarks || !pageMarks.remove) return false;
    const contents = entry.view.webContents, url = contents.getURL();
    if (!fileablePage(url)) return false;
    await entry.saving;
    let removed = null;
    try { removed = await pageMarks.remove(url, markId); } catch { removed = null; }
    if (!removed) return false;
    entry.removed = { url, removed };
    if (!contents.isDestroyed()) contents.send(PAGE.CHANNELS.unmark, markId);
    if (card.tab === id && card.markId === markId) hideCard();
    return true;
  }
  /** Highlights `ids` of tab `id`'s page read again and given to it (an answer landed on them). */
  async function pushMarks(entry, ids) {
    const contents = entry.view.webContents;
    if (contents.isDestroyed() || !pageMarks) return;
    const url = contents.getURL();
    if (!fileablePage(url)) return;
    let list = [];
    try { list = await pageMarks.list(url); } catch { list = []; }
    if (contents.isDestroyed() || contents.getURL() !== url) return;
    for (const m of Array.isArray(list) ? list : []) if (m && ids.includes(m.id) && !BOX.isBox(m)) { const one = forPage(m); if (one) contents.send(PAGE.CHANNELS.mark, one); }
  }
  /** Every open page asks again what Curius has on it (reading switched on or off, or a page's own Curius switch). */
  function theirsChanged() {
    for (const entry of entries.values()) { const contents = entry.view.webContents; if (!contents.isDestroyed()) { try { contents.send(PAGE.CHANNELS.theirs); } catch { /* a page gone */ } } }
  }
  /** Every open page given the style its new marks get now (annotationSettingsChanged: a source's style changed). */
  async function styleChanged() {
    await Promise.all([...entries.values()].map(async (entry) => {
      const contents = entry.view.webContents;
      if (contents.isDestroyed()) return;
      const url = contents.getURL();
      if (!pageMarks || !fileablePage(url)) return;
      const current = await styleFor(url);
      if (!contents.isDestroyed() && contents.getURL() === url) contents.send(PAGE.CHANNELS.look, { current });
    }));
    return true;
  }
  const sameDocument = (a, b) => String(a || '').split('#')[0] === String(b || '').split('#')[0];
  /**
   * A guide's suggested sections on tab `id`'s page (2026-11-11, browser:sections): [{ label, find, to }] each tinted (the
   * page's, as a single section is), or null / [] for none. Kept with the document they were given for: sent again when it
   * navigates within itself or is reloaded; another document has none. → whether the tab is there.
   */
  /** The title of the tab showing `url` now ('' when none does): what Curius names the page it saves (curius.cjs). */
  function titleOf(url) {
    for (const entry of entries.values()) {
      const contents = entry && entry.view && entry.view.webContents;
      try { if (contents && !contents.isDestroyed() && contents.getURL() === url) return contents.getTitle() || ''; } catch { /* a view going away */ }
    }
    return '';
  }
  /** The words of the page a tab shows at `url`, as drawn, at most `max` characters ('' when no tab shows it). */
  async function wordsOf(url, max = 10000) {
    for (const entry of entries.values()) {
      const contents = entry && entry.view && entry.view.webContents;
      try {
        if (!contents || contents.isDestroyed() || contents.getURL() !== url) continue;
        const text = await contents.executeJavaScript(`(document.body ? document.body.innerText : '').slice(0, ${Math.max(0, Math.min(100000, Number(max) || 0))})`);
        return typeof text === 'string' ? text : '';
      } catch { /* a view going away, or a page that would not say */ }
    }
    return '';
  }
  /** Where Continue goes now ('project' | 'note', Stage.jsx): the popup's button says so. */
  function continueIn(kind) {
    card.continueIn = kind === 'note' ? 'note' : 'project';
    if (card.mode === 'thread' && card.tab) void refreshCard();
    return true;
  }
  function sections(id, list) {
    assertId(id);
    const clean = sectionsInput(list);
    const entry = entries.get(id);
    if (!entry) return false;
    const contents = entry.view.webContents;
    if (contents.isDestroyed()) return false;
    entry.sections = clean.length ? { url: contents.getURL(), list: clean } : null;
    try { contents.send(PAGE.CHANNELS.sections, clean); } catch { return false; } // a page whose process went: kept, and given again when it loads
    return true;
  }

  /* the popup: a note's exchange (2026-11-11) */
  /** Tab `id`'s note's exchange in the popup ({ id: its mark, askId: the answer clicked }), with the keyboard. */
  function openThread(id, value) {
    const entry = entries.get(id), win = getWindow();
    if (!entry || !value || typeof value !== 'object' || typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id)) return;
    if (!pageMarks || !win || win.isDestroyed() || !entry.view.getVisible() || layer.tab === id) return;
    const view = cardView();
    if (card.tab !== id || card.markId !== value.id || card.mode !== 'thread') { rememberCard(); hideCardView(); }
    Object.assign(card, { tab: id, markId: value.id, mode: 'thread', note: null, height: 0, width: 0, openedAt: Date.now(), pageSent: '', focusAsk: typeof value.askId === 'string' ? value.askId.slice(0, 64) : null });
    void refreshCard();
    placeThread(id);
    if (!view.webContents.isDestroyed()) view.webContents.focus();
  }
  /** The popup gone; with `focusPage`, its page has the keyboard again. */
  function closeThread(focusPage) {
    const entry = card.tab ? entries.get(card.tab) : null;
    hideCard();
    if (focusPage && entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.focus();
  }
  /** The popup centred over tab `id`'s page, at the app's zoom, as tall as it says (never taller than the page). */
  function placeThread(id) {
    const entry = entries.get(id), win = getWindow();
    if (!entry || !entry.view.getVisible() || !win || win.isDestroyed()) { if (card.tab === id) hideCardView(); return; }
    const view = cardView(), page = entry.view.getBounds();
    const appZoom = (win.webContents && win.webContents.getZoomFactor && win.webContents.getZoomFactor()) || 1;
    const width = Math.min(page.width, Math.round(THREAD_VIEW_W * appZoom));
    const height = Math.min(page.height, Math.round((card.height || THREAD_MIN_H) * appZoom));
    const at = { x: page.x + Math.round((page.width - width) / 2), y: page.y + Math.max(0, Math.round((page.height - height) / 2)), width, height };
    if (view.webContents.getZoomFactor && view.webContents.getZoomFactor() !== appZoom) view.webContents.setZoomFactor(appZoom);
    view.setBounds(at);
    if (!view.getVisible()) {
      win.contentView.addChildView(view);
      view.setVisible(true);
      onLayerChange();
    }
  }
  /** The popup's answer `askId` as Continue in project takes it: to the window's renderer (Stage.jsx: onContinueAsk). */
  async function continueAsk(askId) {
    const tab = card.tab, markId = card.markId, entry = tab ? entries.get(tab) : null;
    if (!entry || !markId || !pageMarks) return;
    const contents = entry.view.webContents, url = contents.getURL();
    let list = [];
    try { list = await pageMarks.list(url); } catch { list = []; }
    const m = (Array.isArray(list) ? list : []).find((x) => x && x.id === markId);
    const a = m && (Array.isArray(m.asks) ? m.asks : []).find((x) => x && x.id === askId && !x.deleted);
    if (!a || contents.isDestroyed()) return;
    send('browser:box-continue', { tab, markId, url, title: contents.getTitle(), quote: m.quote ? String(m.quote.exact || '') : '', question: String(a.question || ''), answer: String(a.answer || ''), foot: (a.meta && a.meta.foot) || '' });
  }
  /** The popup's answer `askId` deleted (kept on the mark as deleted: still a turn of the exchange, as a pdf's). */
  async function deleteAsk(askId) {
    const tab = card.tab, markId = card.markId, entry = tab ? entries.get(tab) : null;
    if (!entry || !markId || !pageMarks || !pageMarks.update) return;
    const url = entry.view.webContents.getURL();
    entry.saving = entry.saving.then(() => pageMarks.update(url, markId, { deleteAsk: askId })).catch(() => null);
    await entry.saving;
    if (card.tab === tab && card.markId === markId) void refreshCard();
    else void pushMarks(entry, [markId]);
  }

  /** @bart from a box's card: the window's renderer asks it as it asks from a highlight (Stage.jsx), with the mark's answers so far. */
  async function cardAsk(question) {
    const tab = card.tab, markId = card.markId, entry = tab ? entries.get(tab) : null;
    if (!entry || !markId || !pageMarks) return;
    const contents = entry.view.webContents, url = contents.getURL();
    await card.saving;
    let list = [];
    try { list = await pageMarks.list(url); } catch { list = []; }
    const m = (Array.isArray(list) ? list : []).find((x) => x && x.id === markId);
    if (!m || card.tab !== tab || contents.isDestroyed()) return;
    const turns = cardAsks(m.asks).slice(-40).map((a) => ({ question: a.question, answer: a.answer }));
    // a note's popup (2026-11-11, Hudson: "i should be able to respond without putting it in a project or note"): the
    // next question on the same passage, asked as the note's own @bart is (askFromPage)
    if (!BOX.isBox(m)) {
      const exact = passageOfMark(m);
      if (card.mode !== 'thread' || exact == null) return;
      send('browser:box-ask', { tab, markId, url, title: contents.getTitle(), question, note: String(m.note || ''), agent: agentOfNote(m.note), turns, quote: exact, pageText: '' });
      return;
    }
    const note = card.note && card.note.markId === markId ? card.note.text : String(m.note || '');
    send('browser:box-ask', { tab, markId, url, title: contents.getTitle(), question, note, turns });
  }
  /**
   * What the Stage has running from boxes' cards and pages' notes (Stage.jsx): the card shows its own mark's and reads it
   * again; every page is told what runs (its notes say so, in the wave), and a mark whose run ended is read again and
   * given to its page (its answer has landed: now, and once more a moment later, should the ink be written after).
   */
  let lastRunning = [];
  function setBoxAsks(list) {
    const before = new Set(card.running.map((p) => p.markId));
    card.running = boxAsksInput(list);
    const now = new Set(card.running.map((p) => p.markId));
    lastRunning = card.running.map((p) => ({ markId: p.markId, askId: p.askId, label: runningLabel(p), failed: p.error != null }));
    const ended = [...before].filter((markId) => !now.has(markId)), text = JSON.stringify(lastRunning);
    for (const entry of entries.values()) {
      const contents = entry.view.webContents;
      if (contents.isDestroyed()) continue;
      if (entry.runningSent !== text) { entry.runningSent = text; contents.send(PAGE.CHANNELS.running, lastRunning); }
      if (ended.length) {
        void pushMarks(entry, ended);
        const again = setTimeout(() => { if (entries.has(tabOf(contents))) void pushMarks(entry, ended); }, 1000);
        if (typeof again.unref === 'function') again.unref();
      }
    }
    if (card.markId) void refreshCard();
    return true;
  }
  /** The card out of sight, the box it is for kept: it comes back where the box is. */
  function hideCardView() {
    if (!card.view || !card.view.getVisible()) return;
    const had = card.view.webContents.isFocused();
    card.view.setVisible(false);
    const entry = card.tab ? entries.get(card.tab) : null;
    if (had && entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.focus();
  }
  /** The card gone: no box is selected on a tab in front, nor a note's exchange open. */
  function hideCard() {
    rememberCard();
    hideCardView();
    card.tab = null;
    card.markId = null;
    card.note = null;
    card.mode = null;
    card.focusAsk = null;
  }
  /**
   * The card beside the box selected on tab `id`, when that tab is in front and the box in view (BOX.cardPlace), at the
   * app's zoom; else out of sight. The popup, when it is open on the tab, centred over its page (a box selected takes its
   * place).
   */
  function placeCard(id) {
    const entry = entries.get(id), win = getWindow();
    const sel = entry && entry.boxView && entry.boxView.id ? entry.boxView : null;
    if (!sel && card.tab === id && card.mode === 'thread') { placeThread(id); return; }
    if (!sel || !entry.view.getVisible() || !pageMarks || !win || win.isDestroyed()) { if (card.tab === id) hideCard(); return; }
    if (layer.tab === id) { hideCardView(); return; }
    const view = cardView();
    if (card.tab !== id || card.markId !== sel.id || card.mode !== 'box') { rememberCard(); hideCardView(); card.tab = id; card.markId = sel.id; card.mode = 'box'; card.note = null; card.focusAsk = null; const kept = card.sizes.get(sel.id); card.height = kept ? kept.height : 0; card.width = kept ? kept.width : 0; void refreshCard(); }
    if (CARD_HIDE_WHILE_SCROLLING && sel.scrolling) { hideCardView(); return; }
    const zoom = entry.view.webContents.getZoomFactor() || 1, page = entry.view.getBounds();
    const box = { x: page.x + sel.rect.x * zoom, y: page.y + sel.rect.y * zoom, width: sel.rect.w * zoom, height: sel.rect.h * zoom };
    const appZoom = (win.webContents && win.webContents.getZoomFactor && win.webContents.getZoomFactor()) || 1;
    const at = BOX.cardPlace(box, page, { width: (card.width || CARD_W) * appZoom, height: (card.height || CARD_MIN_H) * appZoom });
    if (!at) { hideCardView(); return; }
    if (view.webContents.getZoomFactor && view.webContents.getZoomFactor() !== appZoom) view.webContents.setZoomFactor(appZoom);
    view.setBounds(at);
    if (!view.getVisible()) {
      win.contentView.addChildView(view); // on top of the page (a tab made after it went in under it)
      view.setVisible(true);
      onLayerChange();
    }
  }

  /** The box selected on tab `id`'s page taken out of its ink, picture and all, and kept for Undo. → whether it was. */
  async function removeBox(id, markId) {
    const entry = entries.get(id);
    if (!entry || !pageMarks || !pageMarks.remove) return false;
    const contents = entry.view.webContents, url = contents.getURL();
    let removed = null;
    try { removed = await pageMarks.remove(url, markId); } catch { removed = null; }
    if (!removed) return false;
    entry.removed = { url, removed };
    if (!contents.isDestroyed()) contents.send(PAGE.CHANNELS.boxRemove, markId);
    send('browser:box-removed', { id, markId });
    return true;
  }

  /** The box last removed on tab `id` put back where it was, with its picture. → whether it was. */
  async function undoBox(id) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry || !entry.removed || !pageMarks || !pageMarks.restore) return false;
    const { url, removed } = entry.removed;
    entry.removed = null;
    let back = false;
    try { back = await pageMarks.restore(url, removed); } catch { back = false; }
    const contents = entry.view.webContents, box = BOX.isBox(removed.mark);
    // a box comes back with its picture; a highlight (2026-11-11, removed in the page) is found again by its quote
    if (back && !contents.isDestroyed() && contents.getURL() === url) {
      if (box) contents.send(PAGE.CHANNELS.boxAdd, { id: removed.mark.id, box: removed.mark.box });
      else { const one = forPage(removed.mark); if (one) contents.send(PAGE.CHANNELS.add, { nonce: null, mark: one }); }
    }
    if (box) send('browser:box-restored', { id, markId: removed.mark.id });
    return !!back;
  }

  /** What every page gets, in a tab or in a popup: http(s) or the disk, loopback certificates, a sign-in prompt. */
  function protect(contents, tab) {
    const guard = (event, url) => {
      if (isGithubSignIn(url)) { event.preventDefault(); void shell.openExternal(url).catch(() => {}); return; }
      if (allowed(url, contents)) {
        if (!(isFileUrl(url) && tab && tabOf(contents) === tab)) return;
        // a page on disk linking to a pdf on disk: the viewer reads it, as when it is typed
        if (pdfAddress(url)) { event.preventDefault(); openPdfFile(tab, new URL(url)); return; }
        // ... to a note or any other file on disk that is not a page (2026-12-01: an outline Bart made, whose every
        // source was a note, opened each as raw markdown in the outline's own tab): opened as a link in a document is,
        // at the passage it points to (Workspace's openLink: a note in the middle, a library row in a tab of its own)
        if (!DISK_PAGE.test(diskPath(url)) && send('stage:open-link', { url: passageLink(url), newTab: true }) !== false) event.preventDefault();
        return;
      }
      event.preventDefault();
      void handOver(url);
    };
    contents.on('will-navigate', guard);
    // A GitHub page sent to GitHub's /login by a redirect (2026-10-05): the Stage still holds a sign-in GitHub has ended,
    // and with it GitHub shows nothing, not even a public repository. The ended session is dropped and the page asked for
    // again, once, signed out; sent to /login again, it goes to the default browser as any sign-in does.
    let started = ''; // where the page's current navigation set out for
    let retried = '';
    contents.on('did-start-navigation', (details) => { if (details && details.isMainFrame && !details.isSameDocument) started = String(details.url || ''); });
    contents.on('did-navigate', () => { retried = ''; });
    contents.on('will-redirect', (event, url) => {
      const from = started;
      if (!event.isMainFrame || retried === from || !endedGithubSession(from, url)) { guard(event, url); return; }
      event.preventDefault();
      retried = from;
      const entry = tab ? entries.get(tab) : null;
      if (entry) entry.retrying = true; // the cancelled load is no failure: the page is asked for again
      void dropGithubSession().then(() => {
        if (contents.isDestroyed()) return;
        if (entry && entries.get(tab) === entry) load(entry, from);
        else contents.loadURL(from).catch(() => {});
      });
    });
    contents.on('certificate-error', (event, url, _error, _certificate, callback) => {
      let trusted = false;
      try { trusted = isLoopback(new URL(url).hostname); } catch { trusted = false; }
      if (!trusted) return; // Chromium's own refusal stands
      event.preventDefault();
      callback(true);
    });
    contents.on('login', (event, _details, authInfo, callback) => {
      event.preventDefault();
      const requestId = nextId('login');
      const timer = setTimeout(() => answerLogin(requestId, null), LOGIN_TIMEOUT_MS);
      if (typeof timer.unref === 'function') timer.unref();
      logins.set(requestId, (credentials) => { clearTimeout(timer); if (credentials) callback(credentials.username, credentials.password); else callback(); });
      const delivered = send('browser:login', { requestId, tab: tab || null, host: String(authInfo.host || ''), realm: String(authInfo.realm || ''), proxy: !!authInfo.isProxy });
      if (delivered === false) answerLogin(requestId, null);
    });
  }

  function answerLogin(requestId, credentials) {
    const answer = logins.get(requestId);
    if (!answer) return false;
    logins.delete(requestId);
    const ok = credentials && typeof credentials.username === 'string' && typeof credentials.password === 'string'
      && credentials.username.length <= 1024 && credentials.password.length <= 1024;
    answer(ok ? { username: credentials.username, password: credentials.password } : null);
    return true;
  }

  /**
   * New windows keep their opener. With features it is a popup; otherwise a tab: around the contents Chromium made (a
   * window.open, a target=_blank link), or, when it made none, one the Stage makes and loads itself (2026-11-14). It
   * makes none for a ⌘-click on a plain link, which is a navigation sent to another tab and not a window opened: the tab
   * was made around nothing and the link never loaded. `background-tab` (a ⌘-click, a middle click) opens behind the
   * page being read, as in any browser; `foreground-tab` (⌘⇧-click, target=_blank) comes to the front.
   */
  function windowOpenHandler(from, contents) {
    return ({ url, disposition }) => {
      if (isGithubSignIn(url)) { void shell.openExternal(url).catch(() => {}); return { action: 'deny' }; }
      if (!allowed(url, contents)) return { action: 'deny' };
      if (disposition === 'new-window') {
        const parent = getWindow();
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: parent && !parent.isDestroyed() ? parent : undefined,
            minWidth: 320, minHeight: 320, // the size is the page's to ask for (window.open features)
            autoHideMenuBar: true, backgroundColor: '#ffffff', fullscreenable: false,
            webPreferences: { ...WEB_PREFERENCES, partition },
          },
        };
      }
      const background = disposition === 'background-tab';
      return {
        action: 'allow',
        createWindow: (options) => {
          if (options && options.webContents) return adopt(options, from, background);
          send('browser:open-tab', { url, from, background });
          return contents; // no contents were made, so none are expected back
        },
      };
    };
  }

  // A popup has no address bar, so its title carries the host: the person can see who is asking.
  function watchPopup(popup, from) {
    popups.add(popup);
    const contents = popup.webContents;
    protect(contents, from);
    if (adblock) adblock.page(contents);
    contents.setWindowOpenHandler(windowOpenHandler(from, contents));
    const title = () => {
      if (popup.isDestroyed()) return;
      let host = '';
      try { host = new URL(contents.getURL()).host; } catch { host = ''; }
      popup.setTitle([host, contents.getTitle()].filter(Boolean).join(' — '));
    };
    contents.on('page-title-updated', (event) => { event.preventDefault(); title(); });
    contents.on('did-navigate', title);
    contents.on('context-menu', (_event, params) => contextMenu(contents, params, null));
    popup.on('closed', () => popups.delete(popup));
  }

  function adopt(options, from, background = false) {
    const win = getWindow();
    const view = new WebContentsView({ webContents: options.webContents, webPreferences: { ...WEB_PREFERENCES, partition } });
    const id = nextId('tab');
    attach(id, view, win);
    send('browser:open-tab', { id, url: view.webContents.getURL(), from, background });
    return view.webContents;
  }

  function create(id) {
    const win = getWindow();
    if (!win || win.isDestroyed()) throw new Error('No window for the browser');
    configureSession();
    return attach(id, new WebContentsView({ webPreferences: { ...WEB_PREFERENCES, partition } }), win);
  }

  function attach(id, view, win) {
    view.setBackgroundColor('#ffffff');
    view.setVisible(false);
    win.contentView.addChildView(view);
    onLayerChange();
    const entry = { view, error: null, requested: '', pending: '', seq: 0, found: '', drawn: false, download: '', retrying: false, quoteWait: null, selectionWaits: new Map(), sectionWaits: new Map(), editing: false, boxWait: null, boxes: null, boxCss: '', boxKey: null, boxDraw: Promise.resolve(), removed: null, boxView: { id: null }, boxHide: null, frameWaits: new Map(), cursor: '', cursorKey: null, cursorDraw: Promise.resolve(), saving: Promise.resolve(), sections: null, runningSent: '' };
    entries.set(id, entry);

    const contents = view.webContents;
    protect(contents, id);
    if (adblock) adblock.page(contents);
    listenToPage(contents, id, entry);
    contents.setWindowOpenHandler(windowOpenHandler(id, contents));
    contents.on('did-create-window', (popup) => watchPopup(popup, id));
    // The page took the keyboard (a click in it, mostly): the renderer never sees a click in a native view, and ⌘T, ⌘W
    // and ⌘F go to the place clicked last (2026-10-16, renderer's model/key-side.js).
    contents.on('focus', () => send('browser:focused', { id }));
    // window.close() from the page (the last step of many sign-ins) closes the tab.
    contents.on('destroyed', () => { if (entries.get(id) === entry) { detach(id); send('browser:closed', { id }); } });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame) return;
      if (code === ERR_ABORTED) return; // a cancelled load: did-stop-loading judges it, below
      // a page the adult block kept off (./adult.cjs): said so, in place of Chromium's ERR_BLOCKED_BY_CLIENT
      const blocked = code === ERR_BLOCKED_BY_CLIENT && adult && adult.isBlocked(String(url || entry.requested));
      entry.error = { code, description: blocked ? adult.message : String(description || ''), url: String(url || entry.requested), ...(blocked ? { blocked: 'adult' } : {}) };
      entry.pending = '';
      emit(id);
    });
    contents.on('did-navigate', () => { entry.error = null; entry.pending = ''; entry.found = ''; entry.drawn = true; emit(id); });
    // The page's process went (2026-11-30, Hudson: "Sometimes websites don't load in the browser and I have to reload the
    // window"): a crash, the system ending it for memory, a kill. The view stays as it was, blank, and Chromium says
    // nothing more, so until now only reloading the window (which makes every view again) brought the page back. The
    // tab in front loads its page again at once; one behind does when it comes forward (show). One that goes again
    // within GONE_AGAIN_MS of being brought back says so, with Retry, instead of going round.
    contents.on('render-process-gone', (_event, details) => {
      if (entries.get(id) !== entry || contents.isDestroyed()) return;
      const reason = String((details && details.reason) || '');
      if (reason === 'clean-exit') return; // the tab closing, not a page lost
      const again = entry.revivedAt && Date.now() - entry.revivedAt < GONE_AGAIN_MS;
      entry.gone = { reason, url: goneUrl(entry, contents) };
      if (again) {
        entry.error = { code: ERR_GONE, description: reason === 'oom' ? 'The page ran out of memory' : 'The page stopped working', url: entry.gone.url };
        entry.pending = '';
      } else if (entry.view.getVisible()) revive(id, entry);
      emit(id);
    });
    contents.on('did-stop-loading', () => {
      // The tab's first load stopped with no page and nothing else on the way (2026-10-04): cancelled (a 204, a sandbox
      // waking), it would leave the tab blank for good, with Chromium saying nothing. A pdf turned into a download is the
      // viewer's; a load another took the place of is still loading; once a page is there, a cancel is no failure.
      if (entry.requested && !entry.drawn && !entry.error && !entry.download && !entry.retrying && !contents.isLoading()) {
        entry.error = { code: ERR_ABORTED, description: 'The page did not load', url: entry.requested };
      }
      entry.pending = ''; // a stopped load is headed nowhere
      readSoon(id, entry);
    });
    for (const name of ['did-navigate-in-page', 'did-start-loading', 'did-stop-loading', 'page-title-updated']) contents.on(name, () => emit(id));
    contents.on('context-menu', (_event, params) => contextMenu(contents, params, id));
    contents.on('found-in-page', (_event, result) => send('browser:found', { id, matches: result.matches, active: result.activeMatchOrdinal }));
    // ⌘T and ⌘W are the pane's, as in Chrome, where a page cannot take them. ⌘F is the Edit menu's
    // (shortcut below), which a page that has its own find (Google Docs) gets to first.
    contents.on('before-input-event', (event, input) => {
      if (boxKey(id, entry, event, input)) return;
      // The workspace's "Next agent needing attention" (⌘J unless changed in Settings › Keyboard shortcuts), which a page
      // in front would otherwise swallow.
      const next = nextShortcut();
      if (input.type === 'keyDown' && next && matchesShortcut(input, next)) { event.preventDefault(); send('engelbart:next-workspace', {}); return; }
      if (input.type !== 'keyDown' || input.alt || !(process.platform === 'darwin' ? input.meta : input.control)) return;
      const key = String(input.key).toLowerCase();
      // ⌘+ (and ⌘=), ⌘− and ⌘0 zoom the page, as in a browser (2026-11-11)
      const zoom = zoomCommand(key, input.shift);
      if (zoom) command(id, zoom);
      else if (key === 'r') command(id, 'reload');
      else if (key === 'l') focusAddress();
      else if (key === '[') command(id, 'back');
      else if (key === ']') command(id, 'forward');
      else if (key === 'j' && !next) send('engelbart:next-workspace', {}); // ⌘J where no binding is known (a test's views)
      else if (key === 't' && !input.shift) { focusApp(); send('browser:shortcut', { name: 'new-tab', tab: id }); }
      else if (key === 't' && input.shift) send('browser:shortcut', { name: 'reopen-tab', tab: id }); // ⌘⇧T: the tab closed last comes back
      else if (key === 'w' && !input.shift) send('browser:shortcut', { name: 'close-tab', tab: id }); // ⇧⌘W is the window's
      // ⌘1–9 in a page: the Stage was clicked last (the page has the keyboard), so its tabs switch, as in Chrome.
      else if (/^[1-9]$/.test(key) && !input.shift) send('browser:shortcut', { name: `tab-${key}`, tab: id });
      else return;
      event.preventDefault();
    });
    return entry;
  }

  /**
   * The page's keys for boxes (MATH-70): ⌥ alone, held, lays the drawing layer over it (not while a text field has the
   * keyboard) and letting go takes it away; with a box selected, Backspace or Delete removes it and Esc lets it go; ⌘Z
   * puts back the box last removed. → whether the key was the boxes'.
   */
  function boxKey(id, entry, event, input) {
    const command = process.platform === 'darwin' ? input.meta : input.control;
    if (input.key === 'Alt') {
      if (input.type === 'keyDown' && !input.isAutoRepeat && !input.shift && !input.meta && !input.control && !entry.editing && canBox(id)) startBox(id, 'alt');
      else if (input.type === 'keyUp' && layer.tab === id && layer.mode === 'alt' && layer.view) layer.view.webContents.send(LAYER.CHANNELS.altUp);
      return false; // the page sees ⌥ as ever
    }
    if (input.type !== 'keyDown' || entry.editing) return false;
    const selected = selectedBox(entry);
    if (selected && (input.key === 'Backspace' || input.key === 'Delete') && !command && !input.alt && !input.shift) {
      event.preventDefault();
      void removeBox(id, selected);
      return true;
    }
    if (selected && input.key === 'Escape') { event.preventDefault(); entry.view.webContents.send(PAGE.CHANNELS.boxSelect, null); return true; }
    if (entry.removed && command && !input.shift && !input.alt && String(input.key).toLowerCase() === 'z') { event.preventDefault(); void undoBox(id); return true; }
    return false;
  }

  function focusApp() {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.focus();
  }

  /** Find in the page: a new query starts over, the same one steps. An empty one stops. */
  function find(id, text, options) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) return false;
    const contents = entry.view.webContents;
    if (typeof text !== 'string' || text.length > FIND_MAX) throw new TypeError('Find text must be a bounded string');
    if (!text) { contents.stopFindInPage('clearSelection'); entry.found = ''; return true; }
    const forward = !(options && options.backward);
    contents.findInPage(text, { forward, findNext: entry.found !== text, matchCase: false });
    entry.found = text;
    return true;
  }

  /**
   * A guide's section on the page (2026-10-15; page-preload.cjs showSection): the words it starts with, or '' for none.
   * → whether the page found it, tinted it and scrolled to it (false: not found, no answer within SELECTION_TIMEOUT_MS,
   * or the tab gone), so Stage finds the words as ⌘F would only when the page could not.
   */
  function section(id, text, { timeoutMs = SELECTION_TIMEOUT_MS } = {}) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) return Promise.resolve(false);
    if (typeof text !== 'string' || text.length > FIND_MAX) throw new TypeError('Section text must be a bounded string');
    const contents = entry.view.webContents;
    if (contents.isDestroyed()) return Promise.resolve(false);
    const nonce = nextId('section');
    return new Promise((resolve) => {
      const timer = setTimeout(() => { entry.sectionWaits.delete(nonce); resolve(false); }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      entry.sectionWaits.set(nonce, (shown) => { clearTimeout(timer); entry.sectionWaits.delete(nonce); resolve(shown); });
      try { contents.send(PAGE.CHANNELS.section, { nonce, words: text }); } catch { entry.sectionWaits.get(nonce)(false); }
    });
  }

  function stopFind(id) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) return false;
    entry.found = '';
    entry.view.webContents.stopFindInPage('keepSelection');
    return true;
  }

  /** The Edit menu's Find items: to the renderer, with the tab whose page has the keyboard (null: the app has it). */
  function shortcut(name) {
    let tab = null;
    for (const [id, entry] of entries) if (entry.view.getVisible() && entry.view.webContents.isFocused()) tab = id;
    if (tab && name === 'find') focusApp();
    send('browser:shortcut', { name, tab });
  }

  /** Where a tab whose page went was: the page it showed, else where it was headed. */
  function goneUrl(entry, contents) {
    let url = '';
    try { url = contents.getURL(); } catch { url = ''; }
    return url && url !== 'about:blank' ? url : entry.requested || entry.pending || '';
  }

  /** A tab whose page's process went, loaded again (a crashed webContents makes a new process for it). */
  function revive(id, entry) {
    const gone = entry.gone;
    if (!gone || entries.get(id) !== entry || entry.view.webContents.isDestroyed()) return;
    entry.gone = null;
    entry.revivedAt = Date.now();
    if (gone.url) load(entry, gone.url);
    else entry.view.webContents.reload();
  }

  // A retry keeps the failure on screen until a page actually arrives (did-navigate clears it).
  function load(entry, href, keepError) {
    if (!keepError) entry.error = null;
    entry.download = '';
    entry.retrying = false;
    entry.requested = href;
    entry.pending = href;
    // A failed load is reported by did-fail-load; the promise says the same thing twice.
    entry.view.webContents.loadURL(href).catch(() => {});
  }

  function open(id, value) {
    assertId(id);
    const url = pageUrl(value);
    if (isGithubSignIn(url.href)) return shell.openExternal(url.href).then(() => true);
    if (url.protocol === 'file:' && pdfAddress(url.href)) openPdfFile(id, url);
    else load(entries.get(id) || create(id), url.href);
    return true;
  }

  /** One page shows at a time: placing a tab's view hides every other. */
  function show(id, rect) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) return false;
    const win = getWindow();
    const bounds = boundsFrom(rect, win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1);
    // The keyboard goes with the page (2026-11-15): when the page that has it is hidden for this one (a link opened a
    // tab in front of it, ⌘1–9), this one takes it. Left in a page nobody sees, its keys went there: ⌘W closed that tab.
    let keyboard = false;
    for (const [other, item] of entries) {
      if (other === id) continue;
      if (!keyboard && item.view.getVisible() && !item.view.webContents.isDestroyed() && item.view.webContents.isFocused()) keyboard = true;
      item.seq += 1; item.view.setVisible(false);
    }
    entry.seq += 1;
    entry.view.setBounds(bounds);
    entry.view.setVisible(true);
    if (entry.gone && !entry.error) { revive(id, entry); emit(id); } // its page went while it was behind
    if (keyboard && !entry.view.webContents.isDestroyed()) entry.view.webContents.focus();
    if (layer.tab && layer.tab !== id) endBox(false);
    else if (layer.tab === id && layer.view) layer.view.setBounds(bounds);
    if (card.tab && card.tab !== id) hideCard();
    onLayerChange();
    if ((entry.boxView && entry.boxView.id) || card.tab === id) placeCard(id);
    return true;
  }

  async function capture(entry, hidden = false) {
    let timer;
    try {
      const image = await Promise.race([
        hidden ? entry.view.webContents.capturePage(undefined, { stayHidden: true }) : entry.view.webContents.capturePage(),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), hidden ? HIDDEN_SNAPSHOT_TIMEOUT_MS : SNAPSHOT_TIMEOUT_MS); }),
      ]);
      if (!image || image.isEmpty()) return null;
      return `data:image/jpeg;base64,${image.toJPEG(82).toString('base64')}`;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Hides whatever shows. With `snapshot`, the page's picture comes back first, so the renderer
   *  can keep it on screen under a menu or a modal that the native view would have covered.
   *  `tab` (2026-11-30): the tab the Stage has in front. When no page was showing to be pictured (a tab opened, brought
   *  forward or gone to another page while something lay over the Stage: a chat window left over it, mostly), its own
   *  page is pictured where it stands hidden, laid out at `rect` (the place the Stage keeps for it), so the Stage shows
   *  that page and not nothing or the page before. */
  async function hide(options) {
    endBox(false);
    hideCard();
    let picture = null;
    for (const entry of entries.values()) {
      if (!entry.view.getVisible()) continue;
      const seq = entry.seq;
      if (options && options.snapshot) picture = await capture(entry);
      if (entry.seq === seq) entry.view.setVisible(false);
    }
    const tab = options && options.snapshot && typeof options.tab === 'string' ? entries.get(options.tab) : null;
    if (!picture && tab && !tab.view.getVisible() && !tab.view.webContents.isDestroyed() && !tab.error) {
      const seq = tab.seq;
      if (options.rect) {
        const win = getWindow();
        try { tab.view.setBounds(boundsFrom(options.rect, win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1)); } catch { /* no place given: as it was */ }
      }
      const got = await capture(tab, true);
      if (tab.seq === seq) picture = got; // shown meanwhile: the page itself is there
    }
    return picture;
  }

  /** The @ menu's rows for `query` → [{ id, name, type }], at most eight; [] when there is nowhere to ask or it fails. */
  async function mentionRows(query) {
    if (typeof mention !== 'function' || typeof query !== 'string' || query.length > 60) return [];
    try { const rows = await mention(query); return (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r.id === 'string').slice(0, 8).map((r) => ({ id: r.id, name: String(r.name || 'Untitled').slice(0, 200), type: String(r.type || '').slice(0, 24) })); } catch { return []; }
  }
  /** A page's zoom set (the notes drawn in it and its boxes are measured in its own pixels, so they follow). Chromium keeps it for the site. */
  function zoomTo(contents, factor) {
    try { if (!contents.isDestroyed() && Math.abs((contents.getZoomFactor() || 1) - factor) > 0.001) contents.setZoomFactor(factor); } catch { /* a view going away */ }
  }
  function command(id, name) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) return false;
    const contents = entry.view.webContents;
    if (name === 'back') { if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack(); }
    else if (name === 'forward') { if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward(); }
    else if (name === 'reload') {
      entry.gone = null;
      if (entry.error) load(entry, entry.error.url || entry.requested, true); else contents.reload();
    }
    else if (name === 'stop') contents.stop();
    else if (name === 'devtools') contents.openDevTools({ mode: 'detach' });
    else if (name === 'zoom-in' || name === 'zoom-out') zoomTo(contents, nextZoom(contents.getZoomFactor() || 1, { step: name === 'zoom-in' ? 1 : -1 }));
    else if (name === 'zoom-reset') zoomTo(contents, 1);
    else throw new TypeError('Unknown browser command');
    return true;
  }

  /**
   * The page a tab shows, written into `dir` as Chromium saves a complete page: index.html and its index_files folder
   * (the library's copy of a page, MATH-17). The page as it is now, signed in or not; a page still loading or that failed
   * to load is not saved. → { file, url, title }
   */
  async function savePage(id, dir) {
    assertId(id);
    const entry = entries.get(id);
    if (!entry) throw new Error('That tab is not open');
    const contents = entry.view.webContents;
    if (contents.isLoading()) throw new Error('The page is still loading');
    if (entry.error) throw new Error('The page did not load');
    const file = path.join(dir, 'index.html');
    let timer;
    try {
      await Promise.race([
        contents.savePage(file, 'HTMLComplete'),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The page took too long to save')), SAVE_TIMEOUT_MS); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return { file, url: contents.getURL(), title: contents.getTitle() };
  }

  function detach(id) {
    const entry = entries.get(id);
    if (!entry) return null;
    if (layer.tab === id) endBox(false);
    if (card.tab === id) hideCard();
    clearTimeout(entry.readTimer);
    entries.delete(id);
    const win = getWindow();
    try {
      if (win && !win.isDestroyed()) win.contentView.removeChildView(entry.view);
    } catch {
      // The window went first.
    }
    return entry;
  }

  function close(id) {
    assertId(id);
    const entry = detach(id);
    if (!entry) return false;
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
    return true;
  }

  function closeAll() {
    for (const id of [...entries.keys()]) close(id);
    for (const popup of [...popups]) { if (!popup.isDestroyed()) popup.destroy(); }
    popups.clear();
    for (const requestId of [...logins.keys()]) answerLogin(requestId, null);
    if (layer.view) {
      const win = getWindow();
      try { if (win && !win.isDestroyed()) win.contentView.removeChildView(layer.view); } catch { /* the window went first */ }
      if (!layer.view.webContents.isDestroyed()) layer.view.webContents.close();
      layer.view = null;
      layer.ready = false;
    }
    if (card.view) {
      hideCard();
      const win = getWindow();
      try { if (win && !win.isDestroyed()) win.contentView.removeChildView(card.view); } catch { /* the window went first */ }
      if (!card.view.webContents.isDestroyed()) card.view.webContents.close();
      card.view = null;
      card.ready = false;
    }
  }

  /** Sign-ins are cookies; Chromium writes them lazily, so quitting asks for them now. */
  async function flush() {
    const browsing = session.fromPartition(partition);
    if (configured || sessions.has(browsing)) await browsing.cookies.flushStore(); // whichever window's tabs set it up
  }

  /** The window closed: its pages are gone, and the shared session no longer asks it about any. */
  function dispose() {
    closeAll();
    if (shared) shared.members.delete(member);
  }

  return { open, show, hide, command, find, section, sections, continueIn, titleOf, wordsOf, styleChanged, theirsChanged, stopFind, shortcut, savePage, close, closeAll, answerLogin, flush, dispose, has: (id) => entries.has(id), highlightSelection, pageSelection, screenshot, overleafTabs, readOverleaf, startBox, endBox, makeBox, removeBox, undoBox, canBox, resizeBox, setBoxAsks };
}

// Each handler is registered once and acts on the views of the window that called (`viewsFor(event)`, 2026-10-03).
// `cookieImport` (MATH-18, 2026-10-06) is the one importer for the whole app — the Stage's session is shared across
// windows — so its three handlers are not per-window. They carry domains and counts only, never cookie values (CK-07,
// CK-13): import-domains gives a domain and a count, import gives { imported, skipped, sessionOnly, checks }.
function registerBrowserIpc({ ipcMain, trustedHandler, viewsFor = null, views = null, cookieImport = null }) {
  const lookup = viewsFor || (() => views);
  const handle = (channel, call) => ipcMain.handle(channel, (event, ...args) => trustedHandler((...rest) => {
    const mine = lookup(event);
    if (!mine) throw new Error('No window for the browser');
    return call(mine, ...rest);
  })(event, ...args));
  handle('browser:open', (mine, id, url) => mine.open(id, url));
  handle('browser:show', (mine, id, rect) => mine.show(id, rect));
  handle('browser:hide', (mine, options) => mine.hide(options));
  handle('browser:command', (mine, id, name) => mine.command(id, name));
  handle('browser:find', (mine, id, text, options) => mine.find(id, text, options));
  handle('browser:stop-find', (mine, id) => mine.stopFind(id));
  handle('browser:section', (mine, id, text) => mine.section(id, text));
  handle('browser:sections', (mine, id, list) => mine.sections(id, list)); // a guide's suggested sections (2026-11-11)
  handle('browser:continue-in', (mine, kind) => mine.continueIn(kind)); // the document in front: a project's or a note's
  handle('browser:close', (mine, id) => mine.close(id));
  handle('browser:login-reply', (mine, requestId, credentials) => mine.answerLogin(requestId, credentials));
  handle('browser:close-all', (mine) => { mine.closeAll(); return true; });
  handle('browser:box', (mine, id) => mine.startBox(id, 'button'));
  handle('browser:box-undo', (mine, id) => mine.undoBox(id));
  handle('browser:box-asks', (mine, list) => mine.setBoxAsks(list));

  if (cookieImport) {
    const text = (value, what) => { if (typeof value !== 'string' || !value || value.length > 256) throw new TypeError(`${what} must be a short string`); return value; };
    ipcMain.handle('browser:import-sources', trustedHandler(() => cookieImport.sources()));
    ipcMain.handle('browser:import-domains', trustedHandler((browser, profile) => cookieImport.domains(text(browser, 'A browser'), text(profile, 'A profile'))));
    ipcMain.handle('browser:import', trustedHandler((request) => {
      if (!request || typeof request !== 'object') throw new TypeError('An import needs a browser, a profile and domains');
      const domains = Array.isArray(request.domains) ? request.domains.slice(0, 500).map((d) => text(d, 'A domain')) : [];
      return cookieImport.import({ browser: text(request.browser, 'A browser'), profile: text(request.profile, 'A profile'), domains });
    }));
  }
}

module.exports = { cardLink, nextZoom, ZOOM_STEPS, PAGE_PRELOAD, BOX_LAYER_PRELOAD, BOX_CARD_PRELOAD, BOX_CARD_URL, CARD_W, CARD_HIDE_WHILE_SCROLLING, boxViewInput, boxResizeInput, boxAsksInput, cardAsks, MARK_CSS, SELECTION_TIMEOUT_MS, SHOT_MAX_EDGE, fileablePage, quoteInput, selectionInput, marksForPage, forPage, patchInput, sectionsInput, askTitle, runningLabel, paintCss, caveatFaces, PAGE_TYPES, THREAD_W, boxReplyInput, boxReportInput, PARTITION, DEV_PARTITION, stagePartition, parseBrowserUrl, parseFileUrl, passageLink, externalScheme, isLoopback, cleanUserAgent, boundsFrom, pdfAddress, pdfAsDownload, pdfName, createBrowserViews, registerBrowserIpc };
