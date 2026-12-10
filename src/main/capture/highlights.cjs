'use strict';

// Highlights already made on a pdf, brought along when ⌘S saves it (quick capture, 2026-11-20). Two sources:
//
// 1. Highlights inside the file: `/Annot /Subtype /Highlight` (Preview, Acrobat, most readers), read with pdf.js
//    getAnnotations(). Chrome's own viewer does not write these: its strokes are page content marked GOOG:INKIsInker,
//    and until the person downloads "with changes" they live only in the viewer's memory, so they are not read here.
// 2. The Google Scholar PDF Reader extension: its background page keeps every highlight of the signed-in Scholar
//    account in IndexedDB ("ScholarReader<userId>"), keyed by the first 16 bytes of the SHA-256 of the pdf's bytes.
//    Chrome holds that LevelDB open, so a copy is read raw (log and table files, own snappy), keys decoded as Chromium's
//    IndexedDB codes them and values with v8.deserialize (Blink's envelope stripped).
//
// A mark comes out as PaperView.addMark and marks.js partMarks write one (see `markOf`), in page units: every number is
// a fraction of the page's width at pdf.js scale 1 (getViewport({ scale: 1 }), so /Rotate included), from the page's
// top-left. Never throws: anything that cannot be read is left out and said in `notes`.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const v8 = require('node:v8');
const { HIGHLIGHTS, LEGACY_PDF, cleanStyle } = require('../../shared/annotation-style.cjs');

const SCHOLAR_ID = 'dahenjhkoodjbpjheillcadbppiidmhp';
const SCHOLAR_IDB = `IndexedDB/chrome-extension_${SCHOLAR_ID}_0.indexeddb.leveldb`;
/** Where Chrome keeps its profiles on this computer (Windows and Linux since 2026-12-09). */
function chromeRootFor(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Google', 'Chrome', 'User Data');
  if (platform === 'linux') return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'google-chrome');
  return path.join(home, 'Library', 'Application Support', 'Google', 'Chrome');
}
const DEFAULT_CHROME_ROOT = chromeRootFor();
const MATCH = 0.5; // share of a highlight's words that must be under its rects for it to count as placed
const NEAR = 3; // pages either side of the stored one searched first when a highlight is not where it says

// pdf.js, loaded on first use as main/context/pdf-text.cjs loads it.
let pdfjsPromise = null;
const loadPdfjs = () => { pdfjsPromise = pdfjsPromise || import('pdfjs-dist/legacy/build/pdf.mjs'); return pdfjsPromise; };

/* ------------------------------------------------------------------------------------------ rects, as marks.js */
// The renderer's marks.js is ESM and is bundled for the renderer, so main does not import it: these are copies of
// mergeLineRects, bandRects and sideOf (src/renderer/pdf/marks.js, same constants), so an imported mark's rects are
// the bands a hand-made one has.
const LINE = 0.5, GAP = 0.6, BAND_GAP = 1.6, SIDE = 0.45;
const top = (r) => r.y;
const bottom = (r) => r.y + r.h;
const sameLine = (a, b) => Math.min(bottom(a), bottom(b)) - Math.max(top(a), top(b)) >= LINE * Math.min(a.h, b.h);
const usable = (r) => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0;
const union = (list) => {
  const x = Math.min(...list.map((r) => r.x)), y = Math.min(...list.map(top));
  return { x, y, w: Math.max(...list.map((r) => r.x + r.w)) - x, h: Math.max(...list.map(bottom)) - y };
};
function mergeLineRects(rects) {
  const lines = [];
  for (const r of [...(rects || [])].filter(usable).sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const line = lines.find((l) => sameLine(l.band, r));
    if (line) { line.members.push(r); line.band = union([line.band, r]); } else lines.push({ band: { ...r }, members: [r] });
  }
  lines.sort((a, b) => a.band.y - b.band.y);
  const out = [];
  for (const { band, members } of lines) {
    let box = null;
    for (const r of members.sort((a, b) => a.x - b.x)) {
      if (box && r.x - (box.x + box.w) < GAP * band.h) box = union([box, r]);
      else { if (box) out.push(box); box = { x: r.x, y: r.y, w: r.w, h: r.h }; }
    }
    if (box) out.push(box);
  }
  return out;
}
function bandRects(rects) {
  const out = [];
  for (const b of mergeLineRects(rects)) {
    const prev = out[out.length - 1];
    if (prev && sameLine(prev, b) && b.x >= prev.x && b.x - (prev.x + prev.w) < BAND_GAP * Math.min(prev.h, b.h)) out[out.length - 1] = union([prev, b]);
    else out.push({ ...b });
  }
  return out;
}
function sideOf(boxes, width = 1) {
  if (!boxes.length) return 'right';
  const cx = boxes.reduce((a, r) => a + r.x + r.w / 2, 0) / boxes.length;
  return cx / width < SIDE ? 'left' : 'right';
}
const round = (v) => Math.round(v * 1e6) / 1e6;

/* ------------------------------------------------------------------------------------------ colour */
// A mark's look is `mark.style` (shared/annotation-style.cjs): four ids, one of them the highlight colour from a fixed
// set. An imported mark keeps the source's colour as the nearest of HIGHLIGHTS; the other three parts are the paper's
// style when the caller gives it, else LEGACY_PDF (what a mark with no style is drawn as).
// Scholar's colours by colorId (its reader-prod.css --highlight-color-1…5, light theme): #ffe09d its yellow, #91edd0
// green, #bed2f4 blue, #f8bfbf red, #d8bef4 purple. Named, not measured: its pale yellow is nearer orange by hue. Purple,
// which the app has not, goes to blue.
const SCHOLAR_HIGHLIGHT = { 1: 'yellow', 2: 'green', 3: 'blue', 4: 'pink', 5: 'blue' };
const scholarStyle = (base, colorId) => (SCHOLAR_HIGHLIGHT[colorId] ? { ...base, highlight: SCHOLAR_HIGHLIGHT[colorId] } : { ...base });
function nearestHighlight(rgb) {
  if (!rgb || rgb.length < 3 || ![0, 1, 2].every((i) => Number.isFinite(Number(rgb[i])))) return null;
  // compared by hue and saturation, not raw distance: readers draw pale tints of the colour they mean
  const hsv = ([r, g, b]) => {
    const [R, G, B] = [r, g, b].map((v) => Math.max(0, Math.min(255, Number(v))) / 255);
    const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
    let h = 0;
    if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0 };
  };
  const want = hsv(rgb);
  if (want.s < 0.08) return null; // grey: no colour to keep
  let best = null, bestD = Infinity;
  for (const each of HIGHLIGHTS) {
    const hue = Math.abs(hsv(each.rgb).h - want.h), d = Math.min(hue, 360 - hue);
    if (d < bestD) { bestD = d; best = each.id; }
  }
  return best;
}
function styleWith(base, rgb) {
  const highlight = nearestHighlight(rgb);
  return highlight ? { ...base, highlight } : { ...base };
}

/* ------------------------------------------------------------------------------------------ the mark */
/**
 * One page's part of a highlight as the Stage keeps it. Fields and defaults, as a hand-made highlight has them:
 *   id     marks.js partMarks / PaperView markId; here stable (scholar-<serverId>, pdf-<page>-<hash>) so a second ⌘S
 *          finds the same ids
 *   rects  partMarks: [{ x, y, w, h }] over the page's width; selectionParts gives them as bandRects (one band a stretch
 *          of a line)
 *   side   selectionParts: sideOf(boxes, width) — over page units the width is 1
 *   y      partMarks: the boxes' top (selectionParts' Math.min of tops), over the page's width
 *   note   partMarks: the note on the first part of a selection, null on the others and when there is none
 *   text   partMarks: the selected text
 *   pos    partMarks: null (a highlight's note has not been moved)
 *   group  partMarks: only on a highlight across pages, the same id on each part
 *   style  PaperView.addMark: the paper's style when it has one (`stamp`); here always set, to carry the colour
 * Never set: asks (answers come later), w (a free note's width).
 */
function markOf({ id, rects, note, text, group, style }) {
  const boxes = bandRects(rects).map((r) => ({ x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) }));
  if (!boxes.length) return null;
  const mark = { id, rects: boxes, side: sideOf(boxes, 1), y: Math.min(...boxes.map(top)), note: note == null || note === '' ? null : String(note), text: String(text || ''), pos: null };
  if (group) mark.group = group;
  if (style) mark.style = style;
  return mark;
}

/* ------------------------------------------------------------------------------------------ a page's text */
const wordsOf = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/-\s+/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const mulTransform = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

/**
 * A text item's box in viewport px (top-left origin) as Scholar's reader measures it (its function Yf): the item's
 * transform times the viewport's, height the font size, its top the baseline less the font's ascent (or 1 + descent).
 */
function itemBox(viewport, item, style) {
  const d = mulTransform(viewport.transform, item.transform);
  let width = item.width;
  let angle = Math.atan2(d[1], d[0]);
  const height = Math.hypot(d[2], d[3]);
  let h = height;
  if (style) {
    if (style.vertical) { width = item.height; angle += Math.PI / 2; }
    if (style.ascent) h *= style.ascent; else if (style.descent) h *= 1 + style.descent;
  }
  let left = d[4], topY;
  if (angle === 0) topY = d[5] - h; else { left += h * Math.sin(angle); topY = d[5] - h * Math.cos(angle); }
  return { left, top: topY, width: width * viewport.scale, height, angle };
}

/** A page read once: its viewport at scale 1, its text items and their boxes. */
async function readPage(doc, n) {
  const page = await doc.getPage(n);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((it) => typeof it.str === 'string');
  const boxes = items.map((it) => itemBox(viewport, it, content.styles && content.styles[it.fontName]));
  return { n, page, viewport, items, styles: content.styles || {}, boxes };
}

function pageCache(doc) {
  const held = new Map();
  return (n) => {
    if (n < 1 || n > doc.numPages) return Promise.resolve(null);
    if (!held.has(n)) held.set(n, readPage(doc, n).catch(() => null));
    return held.get(n);
  };
}

/** The text under rects given in viewport px ({ left, top, width, height }): the part of each item a rect covers. */
function textUnder(pg, rects) {
  const got = [];
  pg.items.forEach((it, i) => {
    if (!it.str) return;
    const r = pg.boxes[i];
    if (!(r.width > 0) || Math.abs(r.angle) > 0.01) return;
    // the stretch of the item every rect over it covers, from the first's start to the last's end
    let a = Infinity, b = -Infinity;
    for (const R of rects) {
      const vo = Math.min(r.top + r.height, R.top + R.height) - Math.max(r.top, R.top);
      const ho = Math.min(r.left + r.width, R.left + R.width) - Math.max(r.left, R.left);
      if (vo > 0.5 * Math.min(r.height, R.height) && ho > 0) {
        a = Math.min(a, Math.max(0, (R.left - r.left) / r.width));
        b = Math.max(b, Math.min(1, (R.left + R.width - r.left) / r.width));
      }
    }
    if (b > a) got.push(it.str.slice(Math.floor(a * it.str.length), Math.ceil(b * it.str.length)));
  });
  return got.join(' ');
}

/** The share of `want`'s words found in `got` (1 when `want` has none). */
function wordShare(want, got) {
  const W = wordsOf(want);
  if (!W.length) return 1;
  const G = new Set(wordsOf(got));
  return W.filter((w) => G.has(w)).length / W.length;
}

/**
 * Where `text` is printed on a page, as viewport px rects: the page's words in reading order, matched to the text's
 * first and last words (the shortest span whose length is near the text's own), each word's box its share of its item.
 * Written here because marks.js findPassage is renderer ESM and works on the text layer's DOM. → rects, or null.
 */
function findOnPage(pg, text) {
  const want = wordsOf(text);
  if (!want.length) return null;
  const words = [];
  pg.items.forEach((it, i) => {
    const r = pg.boxes[i];
    if (!it.str || !(r.width > 0) || Math.abs(r.angle) > 0.01) return;
    const re = /[\p{L}\p{N}]+/gu;
    let m;
    const lower = it.str.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
    while ((m = re.exec(lower))) {
      const a = m.index / lower.length, b = (m.index + m[0].length) / lower.length;
      words.push({ w: m[0], box: { left: r.left + a * r.width, top: r.top, width: (b - a) * r.width, height: r.height } });
    }
  });
  // a word broken by a hyphen at a line's end is two words on the page: join a pair when the text has the whole word
  const wanted = new Set(want);
  for (let i = 0; i + 1 < words.length; i += 1) {
    const joined = words[i].w + words[i + 1].w;
    if (wanted.has(joined) && !wanted.has(words[i].w)) { words.splice(i, 2, { w: joined, box: words[i].box, more: words[i + 1].box }); }
  }
  const k = Math.min(3, want.length);
  const head = want.slice(0, k), tail = want.slice(-k);
  const at = (j, seq) => seq.every((w, q) => words[j + q] && words[j + q].w === w);
  let best = null;
  for (let s = 0; s < words.length; s += 1) {
    if (!at(s, head)) continue;
    for (let e = s + want.length - k; e <= Math.min(words.length - k, s + Math.ceil(want.length * 1.6)); e += 1) {
      if (e < s) continue;
      if (at(e, tail)) { const span = e + k - s; if (!best || Math.abs(span - want.length) < Math.abs(best.span - want.length)) best = { s, e: e + k, span }; break; }
    }
  }
  if (!best) return null;
  const rects = [];
  for (const w of words.slice(best.s, best.e)) { rects.push(w.box); if (w.more) rects.push(w.more); }
  return rects;
}

const toUnits = (rects, viewport) => rects.map((r) => ({ x: r.left / viewport.width, y: r.top / viewport.width, w: r.width / viewport.width, h: r.height / viewport.width }));

/* ------------------------------------------------------------------------------------------ 1. in the file */
const quadHash = (page, quads) => crypto.createHash('sha256').update(`${page}:${Array.from(quads || [], (v) => Math.round(v * 100) / 100).join(',')}`).digest('hex').slice(0, 12);

/** A Highlight annotation's quads (pdf.js: 8 numbers a quad, pdf user space) as viewport px rects. */
function quadRects(annotation, viewport) {
  const q = annotation.quadPoints && annotation.quadPoints.length >= 8 ? Array.from(annotation.quadPoints) : null;
  const sets = [];
  if (q) for (let i = 0; i + 7 < q.length; i += 8) sets.push(q.slice(i, i + 8));
  else if (Array.isArray(annotation.rect) || ArrayBuffer.isView(annotation.rect)) { const [x1, y1, x2, y2] = Array.from(annotation.rect); sets.push([x1, y2, x2, y2, x1, y1, x2, y1]); }
  return sets.map((s) => {
    const pts = [0, 2, 4, 6].map((i) => viewport.convertToViewportPoint(s[i], s[i + 1]));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const left = Math.min(...xs), topY = Math.min(...ys);
    return { left, top: topY, width: Math.max(...xs) - left, height: Math.max(...ys) - topY };
  }).filter((r) => r.width > 0 && r.height > 0);
}

async function embeddedMarks(doc, pageOf, base, notes) {
  const out = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    let annotations = [];
    try { annotations = await (await doc.getPage(n)).getAnnotations(); } catch (error) { notes.push(`page ${n}: annotations unreadable (${error.message})`); continue; }
    const highlights = annotations.filter((a) => a && a.subtype === 'Highlight');
    if (!highlights.length) continue;
    const pg = await pageOf(n);
    if (!pg) continue;
    for (const a of highlights) {
      const rects = quadRects(a, pg.viewport);
      if (!rects.length) continue;
      const overlaid = typeof a.overlaidText === 'string' ? a.overlaidText.trim() : '';
      const text = (overlaid || textUnder(pg, rects)).replace(/\s+/g, ' ').trim();
      const note = a.contentsObj && typeof a.contentsObj.str === 'string' ? a.contentsObj.str.trim() : '';
      const mark = markOf({ id: `pdf-${n}-${quadHash(n, a.quadPoints || a.rect)}`, rects: toUnits(rects, pg.viewport), note, text, style: styleWith(base, a.color && Array.from(a.color)) });
      if (mark) out.push({ page: n, mark });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ 2. Scholar: LevelDB */
// CRC-32C (Castagnoli), as LevelDB checks its log records and table blocks with, masked as LevelDB masks it.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32c(...parts) {
  let c = 0xffffffff;
  for (const buf of parts) for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const maskCrc = (c) => ((((c >>> 15) | (c << 17)) >>> 0) + 0xa282ead8) >>> 0;

/** A varint at `pos` → [value, next pos]; throws past the end. */
function varint(buf, pos) {
  let value = 0, scale = 1, b;
  do {
    if (pos >= buf.length) throw new RangeError('varint runs past the end');
    b = buf[pos++]; value += (b & 0x7f) * scale; scale *= 128;
  } while (b & 0x80 && scale < 2 ** 63);
  return [value, pos];
}

/** Snappy's raw format (what LevelDB compresses table blocks with): a varint length, then literals and copies. */
function snappyUncompress(src) {
  let [len, pos] = varint(src, 0);
  const out = Buffer.alloc(len);
  let o = 0;
  while (pos < src.length) {
    const tag = src[pos++];
    const kind = tag & 3;
    if (kind === 0) {
      let n = tag >>> 2;
      if (n >= 60) { const bytes = n - 59; n = 0; for (let i = 0; i < bytes; i += 1) n += src[pos + i] * 2 ** (8 * i); pos += bytes; }
      n += 1;
      if (pos + n > src.length || o + n > len) throw new RangeError('snappy literal runs past the end');
      src.copy(out, o, pos, pos + n); pos += n; o += n;
      continue;
    }
    let n, offset;
    if (kind === 1) { n = ((tag >>> 2) & 7) + 4; offset = ((tag >>> 5) << 8) | src[pos++]; }
    else if (kind === 2) { n = (tag >>> 2) + 1; offset = src.readUInt16LE(pos); pos += 2; }
    else { n = (tag >>> 2) + 1; offset = src.readUInt32LE(pos); pos += 4; }
    if (!offset || offset > o || o + n > len) throw new RangeError('snappy copy out of range');
    for (let i = 0; i < n; i += 1, o += 1) out[o] = out[o - offset]; // byte by byte: a copy may overlap itself
  }
  if (o !== len) throw new RangeError('snappy length mismatch');
  return out;
}

const BLOCK = 32768;
/** A log file's records (full, or joined from first/middle/last fragments); a record whose CRC fails is skipped. */
function logRecords(buf, bad) {
  const out = [];
  let pos = 0, frag = null;
  while (pos + 7 <= buf.length) {
    const left = BLOCK - (pos % BLOCK);
    if (left < 7) { pos += left; continue; }
    const crc = buf.readUInt32LE(pos), len = buf.readUInt16LE(pos + 4), type = buf[pos + 6];
    if (type === 0 && len === 0) { pos += left; continue; } // zeroed rest of a block
    if (pos + 7 + len > buf.length || 7 + len > left) break; // cut short: the rest is not there
    const data = buf.subarray(pos + 7, pos + 7 + len);
    pos += 7 + len;
    if (maskCrc(crc32c(Buffer.from([type]), data)) !== crc) { bad.count += 1; frag = null; continue; }
    if (type === 1) out.push(Buffer.from(data));
    else if (type === 2) frag = [data];
    else if (type === 3) { if (frag) frag.push(data); }
    else if (type === 4) { if (frag) { frag.push(data); out.push(Buffer.concat(frag)); } frag = null; }
  }
  return out;
}

/** A write batch: sequence (8), count (4), then put (1, key, value) or delete (0, key) records. */
function batchEntries(b) {
  const out = [];
  if (b.length < 12) return out;
  const seq = Number(b.readBigUInt64LE(0)), count = b.readUInt32LE(8);
  let pos = 12;
  try {
    for (let i = 0; i < count && pos < b.length; i += 1) {
      const type = b[pos++];
      let kl, vl; [kl, pos] = varint(b, pos);
      const key = Buffer.from(b.subarray(pos, pos + kl)); pos += kl;
      let value = null;
      if (type === 1) { [vl, pos] = varint(b, pos); value = Buffer.from(b.subarray(pos, pos + vl)); pos += vl; }
      else if (type !== 0) break;
      if (pos > b.length) break;
      out.push({ key, value, seq: seq + i, type });
    }
  } catch { /* the rest of a broken batch */ }
  return out;
}

/** A table block by its handle: checked against its CRC, uncompressed when snappy (type 1). */
function tableBlock(buf, offset, size, bad) {
  if (offset + size + 5 > buf.length) throw new RangeError('block past the end');
  const raw = buf.subarray(offset, offset + size), type = buf[offset + size];
  if (maskCrc(crc32c(raw, Buffer.from([type]))) !== buf.readUInt32LE(offset + size + 1)) { bad.count += 1; return null; }
  if (type === 0) return raw;
  if (type === 1) return snappyUncompress(raw);
  throw new RangeError(`block compression ${type}`);
}

function blockEntries(block) {
  const out = [];
  if (!block || block.length < 4) return out;
  const restarts = block.readUInt32LE(block.length - 4);
  const end = block.length - 4 - 4 * restarts;
  let pos = 0, last = Buffer.alloc(0);
  while (pos < end) {
    let shared, own, vlen;
    [shared, pos] = varint(block, pos); [own, pos] = varint(block, pos); [vlen, pos] = varint(block, pos);
    const key = Buffer.concat([last.subarray(0, shared), block.subarray(pos, pos + own)]); pos += own;
    out.push([key, block.subarray(pos, pos + vlen)]); pos += vlen; last = key;
  }
  return out;
}

const TABLE_MAGIC = 0xdb4775248b80fb57n;
function tableEntries(buf, bad) {
  const out = [];
  if (buf.length < 48 || buf.readBigUInt64LE(buf.length - 8) !== TABLE_MAGIC) { bad.count += 1; return out; }
  const footer = buf.subarray(buf.length - 48);
  let p = 0, io, is;
  [, p] = varint(footer, p); [, p] = varint(footer, p); [io, p] = varint(footer, p); [is, p] = varint(footer, p);
  for (const [, handle] of blockEntries(tableBlock(buf, io, is, bad))) {
    let q = 0, bo, bs;
    [bo, q] = varint(handle, q); [bs, q] = varint(handle, q);
    let block;
    try { block = tableBlock(buf, bo, bs, bad); } catch { bad.count += 1; continue; }
    for (const [ikey, value] of blockEntries(block)) {
      if (ikey.length < 8) continue;
      const trailer = ikey.readBigUInt64LE(ikey.length - 8);
      out.push({ key: Buffer.from(ikey.subarray(0, ikey.length - 8)), value: Buffer.from(value), seq: Number(trailer >> 8n), type: Number(trailer & 0xffn) });
    }
  }
  return out;
}

/** Every live key of a LevelDB folder: the highest sequence of each key wins, and a deletion removes it. */
function readLevelDb(dir, bad = { count: 0 }) {
  const latest = new Map();
  const take = (e) => { const k = e.key.toString('latin1'); const prev = latest.get(k); if (!prev || e.seq >= prev.seq) latest.set(k, e); };
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (name.endsWith('.log')) { for (const r of logRecords(fs.readFileSync(file), bad)) batchEntries(r).forEach(take); }
      else if (name.endsWith('.ldb') || name.endsWith('.sst')) tableEntries(fs.readFileSync(file), bad).forEach(take);
    } catch { bad.count += 1; }
  }
  return [...latest.values()].filter((e) => e.type === 1 && e.value);
}

/* ------------------------------------------------------------------------------------------ 2. Scholar: IndexedDB */
// Chromium's IndexedDB on LevelDB: a key starts with a prefix — one byte of lengths ((db−1)<<5 | (store−1)<<2 |
// (index−1)), then the three ids little-endian — and a record of a store is at index 1, its key coded after it. An
// object store's name is metadata at (db, 0, 0): 50, the store's id, 0.
function idbPrefix(k) {
  if (!k.length) return null;
  const f = k[0], dl = (f >> 5) + 1, ol = ((f >> 2) & 7) + 1, il = (f & 3) + 1;
  if (1 + dl + ol + il > k.length) return null;
  let p = 1;
  const rd = (n) => { let v = 0; for (let i = 0; i < n; i += 1) v += k[p + i] * 2 ** (8 * i); p += n; return v; };
  return { db: rd(dl), store: rd(ol), index: rd(il), rest: k.subarray(p) };
}
const utf16be = (b) => { const s = Buffer.from(b); if (s.length % 2) return null; s.swap16(); return s.toString('utf16le'); };
function idbKey(b) {
  const t = b[0];
  if (t === 1) { const [n, p] = varint(b, 1); return utf16be(b.subarray(p, p + 2 * n)); }
  if (t === 3) return b.length >= 9 ? b.readDoubleLE(1) : null;
  return null;
}
/** A record's value: its version varint, Blink's envelope (0xFF, version, and from 21 on a 0xFE trailer of 12 bytes), then V8's. */
function idbValue(v) {
  let [, p] = varint(v, 0);
  if (v[p] !== 0xff) throw new Error('no Blink header');
  [, p] = varint(v, p + 1);
  if (v[p] === 0xfe) p += 13;
  if (v[p] !== 0xff) throw new Error('no V8 header');
  return v8.deserialize(v.subarray(p));
}

/** The Scholar stores of one copied folder: { [db]: { [store name]: [{ key, value }] } }, unreadable values counted. */
function scholarStores(dir, tally) {
  const entries = readLevelDb(dir, tally.bad);
  const names = {};
  for (const e of entries) {
    const pre = idbPrefix(e.key);
    if (!pre || pre.store !== 0 || pre.index !== 0 || pre.db === 0 || pre.rest[0] !== 50) continue;
    try { const [id, p] = varint(pre.rest, 1); if (pre.rest[p] === 0 && pre.rest.length === p + 1) names[`${pre.db}/${id}`] = utf16be(e.value); } catch { /* not a store's name */ }
  }
  const dbs = {};
  for (const e of entries) {
    const pre = idbPrefix(e.key);
    if (!pre || pre.db === 0 || pre.store === 0 || pre.index !== 1) continue;
    const name = names[`${pre.db}/${pre.store}`];
    if (!['CitationIdToPdfIds', 'Highlight', 'PendingUpdates'].includes(name)) continue;
    let key, value;
    try { key = idbKey(pre.rest); } catch { continue; }
    try { value = idbValue(e.value); } catch { tally.unreadable += 1; continue; }
    ((dbs[pre.db] ||= {})[name] ||= []).push({ key, value });
  }
  return dbs;
}

/** Profiles under `chromeRoot` that have the Scholar PDF Reader's store. */
function scholarFolders(chromeRoot) {
  let names = [];
  try { names = fs.readdirSync(chromeRoot); } catch { return []; }
  return names.map((name) => path.join(chromeRoot, name, SCHOLAR_IDB)).filter((dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } });
}

/** A highlight record as the extension keeps it (its own validator, function Va), or null. */
function scholarRecord(v) {
  if (!v || typeof v !== 'object') return null;
  const list = v.pageHighlightBoundsList;
  if (!Number.isFinite(v.serverId) || !Array.isArray(list) || !list.length || typeof v.text !== 'string') return null;
  const pages = [];
  for (const pg of list) {
    if (!pg || !Number.isInteger(pg.pageIndex) || !Array.isArray(pg.bounds)) return null;
    const bounds = pg.bounds.filter((b) => b && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite(b[k])) && b.width > 0 && b.height > 0);
    if (bounds.length) pages.push({ pageIndex: pg.pageIndex, bounds: bounds.map((b) => ({ ...b, angle: Number(b.angle) || 0 })) });
  }
  return pages.length ? { serverId: v.serverId, colorId: v.colorId, text: v.text, comment: typeof v.comment === 'string' ? v.comment : '', pages } : null;
}

/** The highlights of the pdf whose byte id is `hash`: its citation's version list that holds it, whose first id is what highlights are filed under. */
function highlightsFor(db, hash) {
  let primary = null;
  for (const { value } of db.CitationIdToPdfIds || []) {
    const lists = value && Array.isArray(value.pdfIdsList) ? value.pdfIdsList : [];
    const list = lists.find((l) => Array.isArray(l) && l.includes(hash));
    if (list) { primary = list[0]; break; }
  }
  const ids = new Set([primary, hash].filter(Boolean));
  return (db.Highlight || []).filter(({ key }) => typeof key === 'string' && ids.has(key.split(':')[0])).map(({ value }) => scholarRecord(value)).filter(Boolean);
}

/* ------------------------------------------------------------------------------------------ 2. Scholar: placing */
// Scholar's reader keeps a highlight's boxes in pdf points at scale 1, unrotated, from the top-left, and RELATIVE to an
// anchor on its page: the top-left of the first text item whose origin lies inside the page less 6% at each edge (its
// function ap), with no anchor on a few publishers' cover pages (Do) and JSTOR's footer allowed for (Co). Ported as is.
const str = (it) => it.str || '';
function jstorFooter(items, y0) {
  const c = items.length;
  return c > 5 && str(items[c - 1]) === 'All use subject to https://about.jstor.org/terms' && str(items[c - 2]) === ''
    && ((y0 === -8 && str(items[c - 3]).startsWith('This content downloaded from')) || (y0 === -40 && c > 17 && str(items[c - 17]) === 'This content downloaded from'));
}
function coverPage(pageIndex, items, y0) {
  if (pageIndex !== 0 || items.length < 6) return false;
  const n = items.length, chars = items.reduce((s, e) => s + str(e).length, 0);
  if (chars < 2000 && str(items[n - 1]).startsWith('https://www.tandfonline.com/action/journalInformation?journalCode=') && str(items[n - 2]) === 'Full Terms & Conditions of access and use can be found at' && str(items[n - 3]) === '' && str(items[n - 4]).startsWith('Citing articles: ')) return true;
  if (chars < 2000 && jstorFooter(items, y0) && items.some((e) => str(e).startsWith('Your use of the JSTOR archive indicates your acceptance of the Terms & Conditions of Use,'))) return true;
  return chars < 3000 && str(items[0]).startsWith('DATE DOWNLOADED: ') && str(items[1]) === 'SOURCE: Content Downloaded from' && str(items[3]) === 'HeinOnline' && str(items[4]) === 'Citations:';
}
/** Its bp: a box between the scale-1 unrotated frame (`out` false → into it) and the viewport's. */
function reframe(a, vp, out) {
  const e = out ? vp.scale : 1 / vp.scale, d = (u) => u * e, r = ((vp.rotation % 360) + 360) % 360;
  let [w, h] = [vp.width, vp.height];
  if (!out) [w, h] = [w, h].map(d);
  let [m, l, n, p] = [a.left, a.top, a.width, a.height].map(d);
  if (r === 90) [m, l] = out ? [w - l, m] : [l, w - m];
  else if (r === 180) [m, l] = [w - m, h - l];
  else if (r === 270) [m, l] = out ? [l, h - m] : [h - l, m];
  return { left: m, top: l, width: n, height: p, angle: a.angle + (r * Math.PI / 180) * (out ? 1 : -1) };
}
function anchorOf(pg, pageIndex) {
  const vb = pg.viewport.viewBox, items = pg.items;
  let box = null;
  if (!coverPage(pageIndex, items, vb[1])) {
    const gw = vb[2] - vb[0], gh = vb[3] - vb[1];
    let x1 = vb[0] + 0.06 * gw, y1 = vb[1] + 0.06 * gh, x2 = vb[2] - 0.06 * gw, y2 = vb[3] - 0.06 * gh;
    if (jstorFooter(items, vb[1])) { y1 = 0.06 * vb[3]; y2 = vb[3] - 0.06 * vb[3]; }
    if (x1 > x2) [x1, x2] = [x2, x1];
    if (y1 > y2) [y1, y2] = [y2, y1];
    box = [x1, y1, x2, y2];
  }
  if (box) {
    for (let i = 0; i < items.length; i += 1) {
      const [x, y] = [items[i].transform[4], items[i].transform[5]];
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) { const l = reframe(pg.boxes[i], pg.viewport, false); return { left: l.left, top: l.top }; }
    }
  }
  return { left: 0, top: 0 };
}
/** A stored box on its page, in viewport px (an angled box by the box around it). */
function placeBox(b, K, vp) {
  const r = reframe({ left: b.left + K.left, top: b.top + K.top, width: b.width, height: b.height, angle: b.angle }, vp, true);
  if (!r.angle) return r;
  const c = Math.cos(r.angle), s = Math.sin(r.angle);
  const pts = [[0, 0], [r.width, 0], [0, r.height], [r.width, r.height]].map(([x, y]) => [r.left + x * c - y * s, r.top + x * s + y * c]);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/**
 * One Scholar highlight as marks: where its boxes say, when the words under them are its text; else its text looked
 * for on the stored page, the NEAR pages either side, then the rest (moved); else nothing (dropped).
 */
async function placeScholar(h, doc, pageOf, style) {
  const id = `scholar-${h.serverId}`;
  const note = h.comment || null;
  const parts = [];
  let under = '';
  for (const { pageIndex, bounds } of h.pages) {
    const pg = await pageOf(pageIndex + 1);
    if (!pg) continue;
    const K = anchorOf(pg, pageIndex);
    const rects = bounds.map((b) => placeBox(b, K, pg.viewport));
    under += ` ${textUnder(pg, rects)}`;
    parts.push({ page: pageIndex + 1, rects: toUnits(rects, pg.viewport) });
  }
  if (parts.length && wordShare(h.text, under) >= MATCH) {
    const group = parts.length > 1 ? `g-${id}` : null;
    const marks = parts.map((p, i) => ({ page: p.page, mark: markOf({ id: i === 0 ? id : `${id}-${p.page}`, rects: p.rects, note: i === 0 ? note : null, text: h.text, group, style }) })).filter((x) => x.mark);
    if (marks.length) return { how: 'placed', marks };
  }
  const start = h.pages[0].pageIndex + 1, order = [start];
  for (let d = 1; d <= NEAR; d += 1) order.push(start - d, start + d);
  for (let n = 1; n <= doc.numPages; n += 1) if (!order.includes(n)) order.push(n);
  for (const n of order) {
    const pg = await pageOf(n);
    if (!pg) continue;
    const rects = findOnPage(pg, h.text);
    if (!rects || wordShare(h.text, textUnder(pg, rects)) < MATCH) continue;
    const mark = markOf({ id, rects: toUnits(rects, pg.viewport), note, text: h.text, style });
    if (mark) return { how: 'moved', marks: [{ page: n, mark }] };
  }
  return { how: 'dropped', marks: [] };
}

async function scholarMarks({ hash, doc, pageOf, base, chromeRoot, tmpRoot, say }) {
  const got = { marks: [], placed: 0, moved: 0, dropped: 0 };
  const tally = { bad: { count: 0 }, unreadable: 0 };
  const records = new Map();
  for (const folder of scholarFolders(chromeRoot)) {
    let copy = null;
    try {
      copy = fs.mkdtempSync(path.join(tmpRoot, 'eb-scholar-'));
      // a copy, without Chrome's LOCK: Chrome holds the folder open, and this never writes to it
      fs.cpSync(folder, copy, { recursive: true, filter: (src) => path.basename(src) !== 'LOCK' });
      for (const db of Object.values(scholarStores(copy, tally))) {
        for (const h of highlightsFor(db, hash)) if (!records.has(h.serverId)) records.set(h.serverId, h);
        const pending = (db.PendingUpdates || []).some(({ value }) => value && Array.isArray(value.highlights) && value.highlights.length);
        if (pending) say('Scholar has highlights not yet synced; those are not read');
      }
    } catch (error) {
      say(`a Scholar store could not be read (${error.message})`);
    } finally {
      if (copy) { try { fs.rmSync(copy, { recursive: true, force: true }); } catch { /* left for the system to clear */ } }
    }
  }
  if (tally.unreadable) say(`${tally.unreadable} Scholar values could not be read (a newer V8 serializer than this runtime's)`);
  if (tally.bad.count) say(`${tally.bad.count} damaged LevelDB records skipped`);
  for (const h of records.values()) {
    let placed;
    try { placed = await placeScholar(h, doc, pageOf, scholarStyle(base, h.colorId)); } catch { placed = { how: 'dropped', marks: [] }; }
    got[placed.how] += 1;
    got.marks.push(...placed.marks);
  }
  if (got.dropped) say(`${got.dropped} Scholar highlights not found on this pdf's pages`);
  return got;
}

/* ------------------------------------------------------------------------------------------ both */
/**
 * Highlights already made on a pdf, as the app's own marks. Never throws.
 * bytes: Buffer of the pdf file as saved in the library.
 * chromeRoot: default ~/Library/Application Support/Google/Chrome (a parameter so tests use a fixture folder).
 * style: the paper's annotation style (shared/annotation-style.cjs), for the parts of a mark's look that are not its
 *        colour; LEGACY_PDF when not given.
 * → { marks: { "<page, 1-based>": Mark[] }, counts: { embedded, scholar, moved, dropped }, notes: string[] }
 */
async function importHighlights({ bytes, chromeRoot = DEFAULT_CHROME_ROOT, tmpRoot = os.tmpdir(), log = () => {}, style = null, embedded = true, scholar = true } = {}) {
  const result = { marks: {}, counts: { embedded: 0, scholar: 0, moved: 0, dropped: 0 }, notes: [] };
  const say = (line) => { result.notes.push(line); try { log(`highlights: ${line}`); } catch { /* a logger's own trouble */ } };
  let task = null;
  try {
    if (!bytes || !bytes.length) { say('no bytes'); return result; }
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
    const base = cleanStyle(style) || { ...LEGACY_PDF };
    const pdfjs = await loadPdfjs();
    // a copy: pdf.js may take the buffer it is given
    task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    const pageOf = pageCache(doc);
    const found = [];
    if (embedded) {
      try { const list = await embeddedMarks(doc, pageOf, base, result.notes); found.push(...list); result.counts.embedded = list.length; } catch (error) { say(`embedded highlights unreadable: ${error.message}`); }
    }
    if (scholar) {
      try {
        const got = await scholarMarks({ hash, doc, pageOf, base, chromeRoot, tmpRoot, say });
        found.push(...got.marks);
        result.counts.scholar = got.placed + got.moved; result.counts.moved = got.moved; result.counts.dropped = got.dropped;
      } catch (error) { say(`Scholar highlights unreadable: ${error.message}`); }
    }
    const seen = new Set();
    for (const { page, mark } of found) {
      if (seen.has(mark.id)) continue;
      seen.add(mark.id);
      (result.marks[String(page)] ||= []).push(mark);
    }
  } catch (error) {
    say(`pdf unreadable: ${error.message}`);
  } finally {
    if (task) { try { await task.destroy(); } catch { /* already gone */ } }
  }
  return result;
}

module.exports = { importHighlights, DEFAULT_CHROME_ROOT, SCHOLAR_ID, SCHOLAR_IDB, nearestHighlight, findOnPage, wordShare, crc32c, maskCrc, snappyUncompress, readLevelDb, chromeRootFor };
