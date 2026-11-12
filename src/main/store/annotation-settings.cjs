'use strict';
// How a source's new annotations look, and whether its suggested sections show (Hudson, 2026-11-11; the styles are
// ../../shared/annotation-style.cjs). One small file, <data root>/annotations/settings.json:
//   { default: style, sources: { "<key>": { style?, sectionsHidden?, curiusOff? } } }
// `curiusOff`: the page's highlights do not go to Curius (main/curius/curius.cjs; Hudson: "toggle curius off for that page").
// kept apart from the ink (annotations/<id>.json), which the pdf viewer writes whole from its marks alone.
// A source is kept by its library row (`row:<id>`) when the library holds it, else by its address as ink is filed
// (`url:<addressKey>`): a page annotated before it was saved keeps its setting once it is a row (read falls back to the
// address). The style picked last, on any source, is `default`: what a source with none of its own gets ("that should
// basically change the default to last used"). Nothing here touches a mark: a mark keeps the style it was made with.

const fs = require('node:fs');
const path = require('node:path');
const { addressKey, isPreviewAddress } = require('../../shared/address-key.cjs');
const { cleanStyle, DEFAULT_STYLE } = require('../../shared/annotation-style.cjs');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SOURCES = 5000; // the oldest go past this: a setting is cheap to pick again

const fileOf = (ctx) => path.join(ctx.dataRoot, 'annotations', 'settings.json');

function read(ctx) {
  let held = null;
  try { held = JSON.parse(fs.readFileSync(fileOf(ctx), 'utf8')); } catch { held = null; }
  const sources = held && held.sources && typeof held.sources === 'object' && !Array.isArray(held.sources) ? held.sources : {};
  return { default: cleanStyle(held && held.default) || { ...DEFAULT_STYLE }, sources };
}

function write(ctx, value) {
  const file = fileOf(ctx);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const keys = Object.keys(value.sources);
  if (keys.length > MAX_SOURCES) for (const key of keys.slice(0, keys.length - MAX_SOURCES)) delete value.sources[key];
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
  return true;
}

/** The keys a source is looked for under, the first the one it is written under: its row, then its address. [] for none. */
function keysOf(where) {
  const out = [];
  if (where && typeof where.rowId === 'string' && UUID_RE.test(where.rowId)) out.push(`row:${where.rowId.toLowerCase()}`);
  const url = where && typeof where.url === 'string' ? where.url : '';
  if (url && url.length <= 8192 && !isPreviewAddress(url)) { const key = addressKey(url); if (key) out.push(`url:${key}`); }
  return out;
}

/**
 * A source's settings: { style (its own, else the default), own (whether the style is its own), sectionsHidden }.
 * `where` is { rowId } and / or { url }, as the Stage knows its tab.
 */
function get(ctx, where) {
  const held = read(ctx);
  const found = keysOf(where).map((key) => held.sources[key]).filter((each) => each && typeof each === 'object');
  const own = found.map((each) => cleanStyle(each.style)).find(Boolean) || null;
  const hidden = found.find((each) => typeof each.sectionsHidden === 'boolean');
  const curius = found.find((each) => typeof each.curiusOff === 'boolean');
  return { style: own || held.default, own: !!own, sectionsHidden: hidden ? hidden.sectionsHidden : false, curiusOff: curius ? curius.curiusOff : false };
}

/** `style` for the source's new annotations, and the default from now on. → the source's settings, or null for a style that is none. */
function setStyle(ctx, where, style) {
  const clean = cleanStyle(style);
  if (!clean) return null;
  const held = read(ctx), [key] = keysOf(where);
  if (key) { const was = held.sources[key]; delete held.sources[key]; held.sources[key] = { ...(was && typeof was === 'object' ? was : {}), style: clean }; } // last written, last kept
  held.default = clean;
  write(ctx, held);
  return get(ctx, where);
}

/** Whether the source's suggested sections are hidden. → its settings; null for a source that cannot be kept (a preview). */
function setSectionsHidden(ctx, where, hidden) {
  const held = read(ctx), [key] = keysOf(where);
  if (!key) return null;
  const was = held.sources[key];
  delete held.sources[key];
  held.sources[key] = { ...(was && typeof was === 'object' ? was : {}), sectionsHidden: !!hidden };
  write(ctx, held);
  return get(ctx, where);
}

/** Whether the source's highlights stay off Curius. → its settings; null for a source that cannot be kept (a preview). */
function setCuriusOff(ctx, where, off) {
  const held = read(ctx), [key] = keysOf(where);
  if (!key) return null;
  const was = held.sources[key];
  delete held.sources[key];
  held.sources[key] = { ...(was && typeof was === 'object' ? was : {}), curiusOff: !!off };
  write(ctx, held);
  return get(ctx, where);
}

module.exports = { get, setStyle, setSectionsHidden, setCuriusOff, keysOf };
