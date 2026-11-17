'use strict';
// Dark mode (2026-11-17, Hudson: "add dark mode to engelbart and allow me to toggle it in the settings").
//
// The renderer writes its colours where they are used: about 2,000 literals of 160 colours, in style objects, in html
// built as strings (the document editor), in css kept in js, and in the css files. None of that is rewritten by hand.
// The build (scripts/build.mjs, themePlugin below) gives every colour literal under src/renderer its dark twin as it
// bundles: `#171717` leaves as `light-dark(#171717,#ededed)`. CSS takes the first where the element's colour scheme is
// light and the second where it is dark, so one attribute on <html> (data-theme, src/preload.cjs; styles.css sets
// `color-scheme` from it) turns the whole window, with nothing drawn again. A part that stays as it is on paper (a pdf
// page) sets `color-scheme: light` on itself and everything in it reads the first colour.
//
// The source keeps its plain colours: a colour written tomorrow is turned too, and nothing here conflicts with a merge.
// The tests compile the renderer themselves, without this, and see the plain ones.
//
// The twin of a colour (darkOf): a grey goes down the scale the design system's dark tokens name (tokens/colors.css:
// white → #0a0a0a, #fafafa → #1a1a1a, #eaeaea → #2e2e2e, #8f8f8f stays, #171717 → #ededed), by straight lines between
// those. A colour with a hue keeps its hue and chroma and takes the lightness a grey as light would (OKLCH), pulled into
// sRGB. Black behind a blurred shadow stays black (a white glow is not a shadow); black or ink over the whole window (a
// dialog's veil) stays dark.
//
// What is not a css colour is left alone: a line that sets a canvas's paint, a file in SKIP (the terminal's palette goes
// to xterm as numbers, and has a dark one of its own), a line or a file that says `theme-keep`.

const path = require('node:path');

// grey in → grey out (0–255), the dark tokens' anchors
const SCALE = [[0, 255], [23, 237], [77, 160], [143, 143], [201, 69], [226, 52], [234, 46], [242, 31], [245, 29], [250, 26], [252, 18], [255, 10]];
const greyTwin = (g) => {
  for (let i = 1; i < SCALE.length; i += 1) {
    const [a, x] = SCALE[i - 1], [b, y] = SCALE[i];
    if (g <= b) return x + ((g - a) / (b - a)) * (y - x);
  }
  return SCALE[SCALE.length - 1][1];
};
// the design system's own pairs, where they differ from the rule
const NAMED = new Map([['0070f3', '3291ff'], ['e70022', 'ff5e63']]);

const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const gam = (v) => { const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; return c * 255; };
function toOklab([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
const inGamut = (rgb) => rgb.every((c) => c >= -0.5 && c <= 255.5);
const round = (rgb) => rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))));
const greyL = (g) => Math.cbrt(lin(g)); // a grey's OKLab lightness
const greyOfL = (L) => gam(L ** 3);

/** The dark twin of [r, g, b] (0–255). */
function twinRgb(rgb) {
  const [r, g, b] = rgb;
  if (Math.max(r, g, b) - Math.min(r, g, b) <= 2) { const v = Math.round(greyTwin((r + g + b) / 3)); return [v, v, v]; }
  const [L, a, bb] = toOklab(rgb);
  const L2 = greyL(greyTwin(Math.max(0, Math.min(255, greyOfL(L)))));
  for (let k = 1; k >= 0; k -= 0.02) { const out = fromOklab([L2, a * k, bb * k]); if (inGamut(out)) return round(out); }
  const v = Math.round(greyOfL(L2)); return [v, v, v];
}

const hex2 = (n) => n.toString(16).padStart(2, '0');
const num = (n) => String(Math.round(n * 1000) / 1000).replace(/^0\./, '.');

/** A colour literal read: { rgb: [r, g, b], alpha (0–1) }, or null for what is none (a hex of a wrong length, a var()). */
function parseColor(text) {
  const t = String(text).trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(t);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) return { rgb: [0, 1, 2].map((i) => parseInt(h[i] + h[i], 16)), alpha: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1 };
    if (h.length === 6 || h.length === 8) return { rgb: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)), alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
    return null;
  }
  m = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*(\d*\.?\d+%?)\s*)?\)$/.exec(t);
  if (m) {
    const rgb = [m[1], m[2], m[3]].map(Number);
    if (rgb.some((c) => c > 255)) return null;
    const alpha = m[4] == null ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    return Number.isFinite(alpha) ? { rgb, alpha: Math.max(0, Math.min(1, alpha)) } : null;
  }
  return null;
}

/**
 * The dark twin of a colour literal, as css. `role`: 'shadow' (the colour of a shadow that has a blur or an offset),
 * 'veil' (a wash over the whole window), else none. → null for what is no colour.
 */
function darkOf(text, role = '') {
  const got = parseColor(text);
  if (!got) return null;
  const { rgb, alpha } = got;
  const dark = Math.max(...rgb) <= 40;
  let out, a = alpha;
  if (alpha < 1 && dark && role === 'shadow') { out = [0, 0, 0]; a = Math.min(0.6, alpha * 3 + 0.1); }
  else if (alpha < 1 && dark && role === 'veil') { out = [0, 0, 0]; a = Math.min(0.7, alpha + 0.35); }
  else {
    const key = rgb.map(hex2).join('');
    out = NAMED.has(key) ? parseColor(`#${NAMED.get(key)}`).rgb : twinRgb(rgb);
    // a faint black wash (a ring, a hover) is fainter still as white on near-black: a little more of it
    if (alpha < 1 && dark) a = Math.min(1, alpha * 1.5);
  }
  return a >= 1 ? `#${out.map(hex2).join('')}` : `rgba(${out.join(',')},${num(a)})`;
}

// A colour literal, standing where a css value can: after a quote, a space, a colon, a comma, a bracket (the end of a
// template's hole included), and before one. `&#…;` is an entity, `a#b` an address, `#add-row` an id: none of them is one.
const COLOR = /(^|[\s'"`:,(}>=])(#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*\d*\.?\d+\s*)?\))(?![\w-])/g;
// lines whose colours are not css: a canvas's paint, an element looked up by an id that reads as a colour
const NOT_CSS = /\b(?:fillStyle|strokeStyle|shadowColor)\s*=|\b(?:querySelector(?:All)?|getElementById|closest|matches)\(\s*['"`]#|theme-keep/;
// a shadow with somewhere to fall: an offset or a blur before its colour (`0 8px 24px `), not a ring's `0 0 0 3px `
const SHADOW_BEFORE = /(?:^|[\s,'"`:(])(-?\d*\.?\d+)(?:px)?\s+(-?\d*\.?\d+)(?:px)?\s+(\d*\.?\d+)(?:px)?(?:\s+-?\d*\.?\d+(?:px)?)?\s+$/;
const SHADOW_AFTER = /^\s+(-?\d*\.?\d+)(?:px)?\s+(-?\d*\.?\d+)(?:px)?\s+(\d*\.?\d+)(?:px)?/;
const VEIL_LINE = /position:\s*['"]?fixed['"]?[,;]\s*inset:\s*['"]?0\b/;

function roleAt(line, start, end) {
  const before = SHADOW_BEFORE.exec(line.slice(0, start)), after = before ? null : SHADOW_AFTER.exec(line.slice(end));
  const lengths = before || after;
  if (lengths && (Number(lengths[1]) !== 0 || Number(lengths[2]) !== 0 || Number(lengths[3]) !== 0)) return 'shadow';
  if (VEIL_LINE.test(line) && /background(?:Color)?:\s*['"`]?$/.test(line.slice(0, start))) return 'veil';
  return '';
}

/** One line's colour literals given their twins. `seen` (optional) hears of each: (colour, twin, start). */
function themeLine(line, seen = null) {
  if (NOT_CSS.test(line)) return line;
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return line; // a comment's are words
  return line.replace(COLOR, (all, lead, color, offset) => {
    const start = offset + lead.length;
    if (/light-dark\((?:[^()]|\([^()]*\))*$/.test(line.slice(0, start)) || /url\([^)]*$/.test(line.slice(0, start))) return all; // paired already; inside an address
    const twin = darkOf(color, roleAt(line, start, start + color.length));
    if (!twin || twin.toLowerCase() === color.toLowerCase()) return all;
    if (seen) seen(color, twin, start);
    return `${lead}light-dark(${color},${twin})`;
  });
}

/** A source file's text (js, jsx or css) with every colour literal paired. A file that says `theme-keep-file` is left whole. */
function themeText(text, seen = null) {
  if (text.includes('theme-keep-file')) return text;
  return text.split('\n').map((line, index) => themeLine(line, seen && ((color, twin, column) => seen(color, twin, index + 1, column)))).join('\n');
}

// Files whose colours are not css. The terminal's palette is xterm's, numbers to it.
const SKIP = ['src/renderer/terminal/sessions.js'];

/** The esbuild plugin: every js, jsx and css file under src/renderer, read with its colours paired. */
function themePlugin({ root = process.cwd() } = {}) {
  const fs = require('node:fs');
  const base = path.join(root, 'src', 'renderer') + path.sep;
  const skip = new Set(SKIP.map((file) => path.join(root, file)));
  return {
    name: 'engelbart-theme',
    setup(build) {
      build.onLoad({ filter: /\.(?:jsx?|css)$/ }, async (args) => {
        if (!args.path.startsWith(base) || skip.has(args.path)) return null;
        const contents = themeText(await fs.promises.readFile(args.path, 'utf8'));
        return { contents, loader: args.path.endsWith('.css') ? 'css' : args.path.endsWith('.jsx') ? 'jsx' : 'js' };
      });
    },
  };
}

module.exports = { darkOf, parseColor, themeLine, themeText, themePlugin, SKIP };
