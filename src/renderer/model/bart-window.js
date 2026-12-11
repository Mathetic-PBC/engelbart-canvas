// A Bart conversation in a window of its own (2026-11-22, Hudson: "add ... the new window icon ... in the bottom right to
// the left of the trash can on Bart responses ... it should basically like open up ... that whole Bart chat in like a
// window ... and I should be able to drag it anywhere in the Engelbart canvas ... resize ... so that I can see the
// response and like kind of like split screen it ... and then also edit"). Pure: which conversation of a document the
// window shows, and its lines as the document has them now. The window is drawn by workspace/BartWindow.jsx with the
// document's own editor, read-only; the document stays the one place the conversation is kept.

import { threads, parseLine } from './doc.js';

const linesOf = (text) => String(text ?? '').split('\n');
const startOf = (thread) => (thread.titleLine >= 0 ? thread.titleLine : thread.from);

/**
 * The conversation line `q` of `text` is in (its question, an answer's line or its foot) → what finds it again: `anchor`
 * (its first line as written), `nth` (which of the conversations that start with that line: two may), `title`. null when
 * `q` is in none.
 */
export function threadAt(text, q) {
  const lines = linesOf(text), all = threads(lines);
  const thread = all.find((t) => startOf(t) <= q && q <= t.to);
  if (!thread) return null;
  const anchor = lines[startOf(thread)];
  const nth = all.filter((t) => lines[startOf(t)] === anchor).indexOf(thread);
  return { anchor, nth, title: titleOf(lines, thread) };
}

/** What a conversation is called: its title, else its first question's words. */
function titleOf(lines, thread) {
  if (thread.title) return thread.title;
  const first = parseLine(lines[thread.from] || '');
  return String(first.text || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Chat';
}

/**
 * The conversation's lines as `text` has them now, every answer shown (the document may hold it folded: the window is for
 * reading it) → { text, title, from, to }; null when the conversation is no longer in the document. Found by its first
 * line, which a title's edit or a question's edit changes: then by where it stood among the conversations (`at`, the
 * index it had when it was last found), when one is still there.
 */
export function threadLines(text, found, at = -1) {
  const lines = linesOf(text), all = threads(lines);
  if (!found) return null;
  const same = all.filter((t) => lines[startOf(t)] === found.anchor);
  const thread = same[found.nth] || same[0] || (at >= 0 ? all[at] : null) || null;
  if (!thread) return null;
  const from = startOf(thread);
  const shown = lines.slice(from, thread.to + 1).map((line) => line.replace(/^bart\+>/, 'bart>').replace(/^bart#\+/, 'bart#'));
  return { text: shown.join('\n'), title: titleOf(lines, thread), from, to: thread.to, at: all.indexOf(thread), anchor: lines[from] };
}

/* Where the window is, in the app's window (px): kept whole inside reach, never smaller than it can be used. */
export const WINDOW_MIN = { w: 420, h: 240 }; // (not much thinner than a column of text reads well in)
export function placeWindow(box, view) {
  const vw = Math.max(320, view.width), vh = Math.max(240, view.height);
  const w = Math.round(Math.max(WINDOW_MIN.w, Math.min(box.w, vw))), h = Math.round(Math.max(WINDOW_MIN.h, Math.min(box.h, vh)));
  // its bar stays in reach: at least 80px of it across, and all of it down
  const x = Math.round(Math.max(80 - w, Math.min(box.x, vw - 80))), y = Math.round(Math.max(0, Math.min(box.y, vh - 40)));
  return { x, y, w, h };
}
/** The window after a drag by `how` ('move', or the edges 'e', 's', 'w', 'n' and corners 'se', 'sw', 'ne', 'nw') of (dx, dy) from `start`. */
export function dragWindow(start, how, dx, dy, view) {
  if (how === 'move') return placeWindow({ ...start, x: start.x + dx, y: start.y + dy }, view);
  let { x, y, w, h } = start;
  if (how.includes('e')) w = Math.max(WINDOW_MIN.w, start.w + dx);
  if (how.includes('s')) h = Math.max(WINDOW_MIN.h, start.h + dy);
  if (how.includes('w')) { w = Math.max(WINDOW_MIN.w, start.w - dx); x = start.x + start.w - w; }
  if (how.includes('n')) { h = Math.max(WINDOW_MIN.h, start.h - dy); y = start.y + start.h - h; if (y < 0) { h += y; y = 0; } }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.min(w, view.width)), h: Math.round(Math.min(h, view.height)) };
}

/* Out of the app's window (2026-11-30, Hudson: "allow me t drag these prompt windows outside engelbart, just like cmd cmd
 * works on any screen"). A window dragged by its bar to the app window's edge or past it leaves it: it becomes a window of
 * its own on the desktop (BartWindow.jsx opens it, main/bart-window-out.cjs lets it open), under the pointer
 * where the bar was held, its size kept. The edge counts as past it: a window that fills the screen (full screen, or as
 * wide as the display) has no outside the pointer can reach. */
export const OUT_NAME = 'engelbart-bart-window:'; // the name main lets such a window open under, with the window's id after it
/** Whether a pointer at (x, y), in the app window's own px, is at its edge or past it. */
export function leftApp(x, y, view) { return x <= 0 || y <= 0 || x >= view.width - 1 || y >= view.height - 1; }
/** Where the window goes on the screen: `screen` the pointer there, `grab` where in the window it holds it, `box` its size. */
export function outBox(screen, grab, box) {
  return { x: Math.round(screen.x - grab.x), y: Math.round(screen.y - grab.y), w: Math.round(Math.max(WINDOW_MIN.w, box.w)), h: Math.round(Math.max(WINDOW_MIN.h, box.h)) };
}
/** window.open's features for it. */
export function outFeatures(box) { return `left=${box.x},top=${box.y},width=${box.w},height=${box.h}`; }

/* Kept in the sidebar (2026-11-30, Hudson: "allow me to drag these windows into the sidebar. To essentially hide them, but
 * then I can grab them very easily again ... if I drag them into the sidebar, a new section should appear that says
 * Windows, and then I can drag each one there or drag it back out"). A window let go with the pointer over the sidebar,
 * from the app or from the desktop, is kept there as a row of a Windows section; the row dragged off the sidebar is a
 * window again under the pointer, and pressed, it is back where it was before it was dragged in. While a window is held
 * over the sidebar it is drawn as its bar alone, so the section under it shows.
 * Remembered (2026-11-30, Hudson: "ensures windows reopen when i run eng-dev"): every window, kept or open, in the app or
 * on the desktop, per project in this machine's storage, with what finds its conversation again; at the next start (a
 * reload, a restart) each opens again where it was, and the kept ones are rows again. Only closing one forgets it. */
export const BAR_H = 38; // a window's bar (BartWindow.jsx), and all of it that shows while held over the sidebar
export const WINDOWS_KEY = 'engelbart.keptWindows'; // { [project id]: [window] } (named when it held the kept ones alone)
const WINDOWS_MOST = 40; // per project: past it, the ones furthest back go

/** Whether `point` ({ x, y }) is inside `rect` (a DOMRect or { left, top, right, bottom }); a rect with no size holds nothing. */
export function within(point, rect) {
  if (!point || !rect || !(rect.right > rect.left) || !(rect.bottom > rect.top)) return false;
  return point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom;
}

/**
 * A point on the screen in the app window's own px: `frame` is the app window's { screenX, screenY, outerWidth,
 * outerHeight, innerWidth, innerHeight } (its window object). What the frame adds around the page (none on the Mac, where
 * the page fills the window under its inset title bar) is taken off: the sides share the width it adds, the top the rest.
 */
export function toAppPoint(screen, frame) {
  const side = Math.max(0, (Number(frame.outerWidth) - Number(frame.innerWidth)) / 2) || 0;
  const top = Math.max(0, Number(frame.outerHeight) - Number(frame.innerHeight) - side) || 0;
  return { x: Math.round(screen.x - Number(frame.screenX) - side), y: Math.round(screen.y - Number(frame.screenY) - top) };
}

/** Where a window pulled off the sidebar at `point` goes (app px): its bar under the pointer, held where a bar is. */
export function pulledBox(box, point, view) {
  const w = Math.round(Math.max(WINDOW_MIN.w, box.w)), h = Math.round(Math.max(WINDOW_MIN.h, box.h));
  return placeWindow({ x: point.x - Math.min(60, Math.round(w / 2)), y: point.y - Math.round(BAR_H / 2), w, h }, view);
}

const isBox = (box) => !!box && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(box[k]));
const cleanBox = (box) => ({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });

/**
 * A window as it is remembered: what finds its conversation, its name, where it is in the app (`box`), on the desktop
 * (`out`, when it is a window of its own), and, kept in the sidebar, since when and where it goes back to (`kept`).
 */
export function windowEntry(win) {
  return {
    id: win.id,
    docKey: win.docKey,
    found: { anchor: win.found.anchor, nth: win.found.nth },
    at: Number.isFinite(win.at) ? win.at : -1,
    title: String(win.title || 'Chat').slice(0, 200),
    box: cleanBox(win.box),
    out: !win.kept && isBox(win.out) ? cleanBox(win.out) : null,
    kept: win.kept && Number.isFinite(win.kept.at) ? { at: win.kept.at, out: isBox(win.kept.out) ? cleanBox(win.kept.out) : null } : null,
  };
}

/** A project's windows read back from storage (`all`, the whole stored object): what does not read as one is left out. */
export function readWindows(all, projectId) {
  const list = all && typeof all === 'object' && Array.isArray(all[projectId]) ? all[projectId] : [];
  const seen = new Set();
  return list.filter((one) => one && typeof one.id === 'string' && /^[a-z0-9]{1,40}$/.test(one.id) && !seen.has(one.id) && seen.add(one.id)
    && typeof one.docKey === 'string' && !!refOfKey(one.docKey)
    && one.found && typeof one.found.anchor === 'string' && Number.isInteger(one.found.nth) && one.found.nth >= 0
    && isBox(one.box) && (one.kept == null || (typeof one.kept === 'object' && Number.isFinite(one.kept.at))))
    .slice(-WINDOWS_MOST)
    .map(windowEntry);
}

/** `all` with this project's windows set to `list` (as they are drawn: what is only drawn, a drag going on, is not kept). */
export function writeWindows(all, projectId, list) {
  const kept = list.slice(-WINDOWS_MOST).map(windowEntry);
  const next = { ...(all && typeof all === 'object' && !Array.isArray(all) ? all : {}) };
  if (kept.length) next[projectId] = kept; else delete next[projectId];
  return next;
}

/** What a document's key (Workspace.jsx docOf) reads it by: a workspace's, a note's, the project page's, an archived version's. */
export function refOfKey(key) {
  const s = String(key || '');
  if (s === 'project') return { kind: 'project' };
  let m = /^ws:([^:\s]+)$/.exec(s);
  if (m) return { kind: 'workspace', workspaceId: m[1] };
  m = /^note:([^:\s]+)$/.exec(s);
  if (m) return { kind: 'note', id: m[1] };
  m = /^archive:([^:\s]+):(.+)$/.exec(s);
  if (m) return { kind: 'archive', workspaceId: m[1], file: m[2] };
  return null;
}

/* Zoom (2026-12-11; Hudson, Dec 4: "allow zoom in on chat windows"). ⌘+ (⌘=), ⌘− and ⌘0 make a conversation's words
 * larger, smaller and as they were, in that window alone, in the app or out of it; the rest of the app keeps its size.
 * The steps are a browser's. Each window's is kept while the app's page lives (here, by the window's id), through being
 * kept in the sidebar, pulled out of the app and back; a reload or a restart starts it at 100% again. */
export const ZOOM_STEPS = Object.freeze([0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]);

/**
 * What a keydown asks of a window's zoom → 'in' | 'out' | 'reset' | null. `mac`: ⌘ is the key held with it there, Ctrl
 * elsewhere. ⌘+ is ⌘⇧= on most keyboards, so either does; by the key's place too (`code`), for layouts that put = elsewhere.
 */
export function zoomKey(e, mac = true) {
  if (!e || e.altKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return null;
  const key = String(e.key || ''), code = String(e.code || '');
  if (key === '=' || key === '+' || code === 'NumpadAdd') return 'in';
  if (key === '-' || key === '_' || key === '\u2212' || code === 'NumpadSubtract') return 'out';
  if ((key === '0' || code === 'Numpad0') && !e.shiftKey) return 'reset';
  if (code === 'Equal') return 'in';
  if (code === 'Minus') return 'out';
  if (code === 'Digit0' && !e.shiftKey) return 'reset';
  return null;
}

/** The zoom after `how` ('in', 'out', 'reset') from `zoom`: the next step up or down (from between two, the nearer side's). */
export function nextZoom(zoom, how) {
  const now = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (how === 'reset') return 1;
  if (how === 'in') return ZOOM_STEPS.find((step) => step > now + 1e-6) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  if (how === 'out') return [...ZOOM_STEPS].reverse().find((step) => step < now - 1e-6) ?? ZOOM_STEPS[0];
  return now;
}

const zooms = new Map(); // window id → its zoom, while not 1
/** A window's zoom (1 when it was never changed). */
export const zoomOf = (id) => zooms.get(String(id)) || 1;
/** Keeps a window's zoom → it. */
export function keepZoom(id, zoom) {
  if (zoom === 1) zooms.delete(String(id)); else zooms.set(String(id), zoom);
  return zoom;
}
