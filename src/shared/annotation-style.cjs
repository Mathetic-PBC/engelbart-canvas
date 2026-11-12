'use strict';
// How an annotation looks (Hudson, 2026-11-11: "I should … be able to change the color AND font of my annotations for
// that paper … in addition to annotation color i should also be able to select like highlight color and highlight
// style"). One place for the pdf's cards (renderer/pdf/PaperView.jsx), a web page's (main/browser) and the Stage's
// menu that picks it (renderer/workspace/Stage.jsx), so the three cannot drift apart.
//
// A style is four ids: { font, ink, highlight, highlightStyle }. A source (a pdf, a web page) has the style its NEW
// annotations get; every mark keeps the style it was made with (`mark.style`), so changing a paper's style changes
// nothing already written ("it should not retroactively change"). A mark from before this has no `style` and is drawn
// as it always was (LEGACY_PDF, LEGACY_WEB). The style last picked anywhere is the default for a source that has none
// of its own (main/store/annotation-settings.cjs).
//
// Colours come in two: for a light ground and for a dark one ("it needs to detect the background color … dark mode
// (white annotations) or light mode default (black annotations)"). Which ground a page is, is measured where it is
// drawn (groundOf) and never kept: the same note is dark ink on a white paper and light ink on a dark one.

// A note's type, in note px (a pdf's card is laid out at these and drawn at its page's noteScale; a web card at them).
// The three are sized to one x-height (about 8.6px, Caveat 24's), so a paper's notes take the same room in any of them.
const FONTS = Object.freeze([
  Object.freeze({ id: 'hand', name: 'Hand', family: "'Caveat',cursive", weight: 500, size: 24, line: 1.2, tracking: '.2px' }),
  Object.freeze({ id: 'serif', name: 'Times', family: "'Times New Roman',Times,serif", weight: 400, size: 18, line: 1.3, tracking: '0' }),
  Object.freeze({ id: 'sans', name: 'Sans', family: "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif)", weight: 400, size: 15.5, line: 1.4, tracking: '0' }),
]);

// The ink a note is written in: [on a light ground, on a dark ground].
const INKS = Object.freeze([
  Object.freeze({ id: 'auto', name: 'Ink', light: '#1f2633', dark: '#f2f2f2' }),
  Object.freeze({ id: 'grey', name: 'Grey', light: '#6b6b6b', dark: '#b4b4b4' }),
  Object.freeze({ id: 'blue', name: 'Blue', light: '#1d4ed8', dark: '#8ab4ff' }),
  Object.freeze({ id: 'red', name: 'Red', light: '#c4372d', dark: '#ff8f85' }),
  Object.freeze({ id: 'green', name: 'Green', light: '#1a7f37', dark: '#7ee787' }),
]);

// A highlight's colour, as r, g, b; how strong it is drawn depends on its style and the ground (highlightPaint).
const HIGHLIGHTS = Object.freeze([
  Object.freeze({ id: 'yellow', name: 'Yellow', rgb: Object.freeze([255, 214, 0]) }),
  Object.freeze({ id: 'blue', name: 'Blue', rgb: Object.freeze([0, 112, 243]) }),
  Object.freeze({ id: 'green', name: 'Green', rgb: Object.freeze([52, 199, 89]) }),
  Object.freeze({ id: 'pink', name: 'Pink', rgb: Object.freeze([255, 92, 147]) }),
  Object.freeze({ id: 'orange', name: 'Orange', rgb: Object.freeze([255, 149, 0]) }),
]);

// How a highlight is drawn: a hand-drawn marker's zigzag (the pdf's since the first build), a flat band (what any pdf
// reader draws), or a thin line under the words and nothing over them.
const HIGHLIGHT_STYLES = Object.freeze([
  Object.freeze({ id: 'marker', name: 'Marker' }),
  Object.freeze({ id: 'flat', name: 'Flat' }),
  Object.freeze({ id: 'underline', name: 'Underline' }),
]);

// The three to start from (Hudson: "one similar to paper-like we have, one more academic like times new roman/standard
// highlighting you'd find on normal pdf, and then another more like tools-for-thought andy matuschak lightweight
// geoffrey litt style").
const PRESETS = Object.freeze([
  Object.freeze({ id: 'paper', name: 'Paper', style: Object.freeze({ font: 'hand', ink: 'auto', highlight: 'blue', highlightStyle: 'marker' }) }),
  Object.freeze({ id: 'academic', name: 'Academic', style: Object.freeze({ font: 'serif', ink: 'auto', highlight: 'yellow', highlightStyle: 'flat' }) }),
  Object.freeze({ id: 'light', name: 'Light', style: Object.freeze({ font: 'sans', ink: 'grey', highlight: 'yellow', highlightStyle: 'underline' }) }),
]);

const DEFAULT_STYLE = PRESETS[0].style;
// A mark made before styles: a pdf's was Caveat over a blue zigzag; a web page's Caveat (its card's) over a soft yellow
// band with a yellow line under it (main/browser/views.cjs MARK_LOOK, which still draws those).
const LEGACY_PDF = PRESETS[0].style;
const LEGACY_WEB = Object.freeze({ font: 'hand', ink: 'auto', highlight: 'yellow', highlightStyle: 'flat' });

const byId = (list, id) => list.find((each) => each.id === id) || null;

/** `value` as a style with every part one of the ids above, or null when any part is not. */
function cleanStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { font, ink, highlight, highlightStyle } = value;
  if (!byId(FONTS, font) || !byId(INKS, ink) || !byId(HIGHLIGHTS, highlight) || !byId(HIGHLIGHT_STYLES, highlightStyle)) return null;
  return { font, ink, highlight, highlightStyle };
}

/** The style a mark is drawn in: its own, else `legacy` (LEGACY_PDF, LEGACY_WEB). */
function styleOfMark(mark, legacy = LEGACY_PDF) {
  return (mark && cleanStyle(mark.style)) || legacy;
}

const sameStyle = (a, b) => !!a && !!b && a.font === b.font && a.ink === b.ink && a.highlight === b.highlight && a.highlightStyle === b.highlightStyle;

/** The preset `style` is exactly, by its id, or null for a mix of its own. */
function presetOf(style) {
  const found = PRESETS.find((preset) => sameStyle(preset.style, style));
  return found ? found.id : null;
}

/** 'dark' or 'light' for a ground of colour [r, g, b] (0–255), by its relative luminance (WCAG's): under 0.4 is dark. */
function groundOf(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return 'light';
  const lin = (v) => { const c = Math.max(0, Math.min(255, Number(v) || 0)) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]) < 0.4 ? 'dark' : 'light';
}

/** 'rgb(…)', 'rgba(…)' or '#rgb' / '#rrggbb' as [r, g, b, a], a 0–1; null for anything else ('transparent' is a 0). */
function parseColor(value) {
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

/** A note's colour for `style` on a 'light' or 'dark' ground. */
function inkColor(style, ground = 'light') {
  const ink = byId(INKS, style && style.ink) || INKS[0];
  return ground === 'dark' ? ink.dark : ink.light;
}

/** A note's type as a declaration list ("font:…;letter-spacing:…;color:…"), for `style` on `ground`. */
function noteType(style, ground = 'light') {
  const font = byId(FONTS, style && style.font) || FONTS[0];
  return `font:${font.weight} ${font.size}px/${font.line} ${font.family};letter-spacing:${font.tracking};color:${inkColor(style, ground)};-webkit-font-smoothing:antialiased`;
}

/**
 * An answer's type under a note in `style` (Hudson: "i hate that @bart and bart response is in a standard font, it
 * should match the font of the other [annotations]"): the note's own family, size and ink. `soft`: the grey of a
 * question over its answer and of an answer still being written.
 */
function answerType(style, ground = 'light', { soft = false } = {}) {
  const font = byId(FONTS, style && style.font) || FONTS[0];
  const color = soft ? (ground === 'dark' ? '#a3a3a3' : '#8f8f8f') : inkColor(style, ground);
  return `font:${font.weight} ${font.size}px/${font.line} ${font.family};letter-spacing:${font.tracking};color:${color};-webkit-font-smoothing:antialiased`;
}

/**
 * What a highlight in `style` is painted with on `ground`: { kind ('marker' | 'flat' | 'underline'), rgb, fill (the
 * band's alpha; 0 for an underline), line (the alpha of the line under the words; 0 for none), focus (the band's
 * alpha while its mark is pointed at or in focus) }. Yellow needs more than blue to be seen on white; on a dark ground
 * a band multiplies to nothing, so it is drawn stronger and not multiplied (PaperView's highlight layer).
 */
function highlightPaint(style, ground = 'light') {
  const colour = byId(HIGHLIGHTS, style && style.highlight) || HIGHLIGHTS[0];
  const kind = (byId(HIGHLIGHT_STYLES, style && style.highlightStyle) || HIGHLIGHT_STYLES[0]).id;
  const pale = colour.id === 'yellow' ? 1.9 : colour.id === 'blue' ? 1 : 1.5; // how much a colour needs to read as blue does
  // On a dark ground a band lightens the page under light words: stronger than on white to be seen at all, and never
  // so strong that the words are lost on it (DARK_MOST; yellow at full strength under white text reads as nothing).
  const dark = ground === 'dark', DARK_MOST = 0.42;
  const cap = (v) => Math.round(Math.min(dark ? DARK_MOST : 0.85, v * (dark ? 2.4 : 1)) * 100) / 100;
  if (kind === 'underline') return { kind, rgb: colour.rgb, fill: 0, line: Math.round(Math.min(0.9, 0.5 * pale * (dark ? 1.4 : 1)) * 100) / 100, focus: cap(0.14 * pale) };
  if (kind === 'flat') return { kind, rgb: colour.rgb, fill: cap(0.2 * pale), line: 0, focus: cap(0.14 * pale) };
  return { kind, rgb: colour.rgb, fill: cap(0.16 * pale), line: 0, focus: cap(0.14 * pale) };
}

const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

module.exports = {
  FONTS, INKS, HIGHLIGHTS, HIGHLIGHT_STYLES, PRESETS, DEFAULT_STYLE, LEGACY_PDF, LEGACY_WEB,
  cleanStyle, styleOfMark, sameStyle, presetOf, groundOf, parseColor, inkColor, noteType, answerType, highlightPaint, rgba,
};
