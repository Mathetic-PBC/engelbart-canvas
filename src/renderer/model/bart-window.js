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
 * its own on the desktop (BartWindow.jsx opens it, main/bart-window-out.cjs lets it open and floats it), under the pointer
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
