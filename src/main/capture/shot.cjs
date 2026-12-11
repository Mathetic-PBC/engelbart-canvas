'use strict';

// What ⌘K in the bar takes a picture of (2026-12-04, Hudson: "also a screenshot should be of my laptop if i did `cmd cmd`
// there"). Until then it was the app in front's first window wherever it was, so with the bar opened on the laptop the
// picture could be of a window on the other display. Now it is of the display the bar is on:
//
//   1. the app in front's own window in front there,
//   2. else the window in front there, any app's,
//   3. else the display itself (nothing open on it).
//
// A window is on a display when most of it is. The helper lists the windows (src/native/keys.swift `windows`: front to
// back, layer 0, the window server's points from the main display's top left, as Electron's screen counts them). With
// no list (an older helper) or no display, the app in front's first window, as before.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const SHOT_MS = 8000;
const MAX_WINDOWS = 40;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
/** The helper's list, as main keeps it: [{ n, pid, app, x, y, w, h }], front to back. */
function windowsOf(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const one of raw.slice(0, MAX_WINDOWS)) {
    if (!one || !Number.isInteger(one.n) || one.n <= 0 || ![one.x, one.y, one.w, one.h].every(finite) || one.w <= 0 || one.h <= 0) continue;
    out.push({ n: one.n, pid: Number.isInteger(one.pid) ? one.pid : 0, app: typeof one.app === 'string' ? one.app.slice(0, 200) : '', x: one.x, y: one.y, w: one.w, h: one.h });
  }
  return out;
}

/** How much of `win` lies on `area` ({ x, y, width, height }), as a share of the window. */
function shareOn(win, area) {
  const w = Math.max(0, Math.min(win.x + win.w, area.x + area.width) - Math.max(win.x, area.x));
  const h = Math.max(0, Math.min(win.y + win.h, area.y + area.height) - Math.max(win.y, area.y));
  return (w * h) / (win.w * win.h);
}

/**
 * What to take → { window: number, app } | { rect: { x, y, width, height } } | null. `front`: what was in front as main
 * keeps it ({ window, windows, pid, app, title }); `display`: the bounds of the display the bar is on.
 */
function shotTarget(front, display) {
  const first = front && Number.isInteger(front.window) && front.window > 0 ? front.window : 0;
  const windows = windowsOf(front && front.windows);
  const area = display && [display.x, display.y, display.width, display.height].every(finite) && display.width > 0 && display.height > 0 ? display : null;
  if (!area || !windows.length) return first ? { window: first, app: (front && front.app) || '' } : null;
  const here = windows.filter((win) => shareOn(win, area) > 0.5);
  const pid = front && Number.isInteger(front.pid) ? front.pid : 0;
  const own = pid ? here.find((win) => win.pid === pid) : null;
  if (own) return { window: own.n, app: (front && front.app) || own.app, own: true };
  if (here.length) return { window: here[0].n, app: here[0].app };
  return { rect: { x: Math.round(area.x), y: Math.round(area.y), width: Math.round(area.width), height: Math.round(area.height) } };
}

/** The arguments screencapture is given for `target` (a window by number, or a rectangle of the screen). */
function shotArgs(target, file) {
  const number = Number.isInteger(target) ? target : target && Number.isInteger(target.window) ? target.window : 0;
  if (number > 0) return ['-x', '-o', '-l', String(number), '-t', 'png', file];
  const r = target && target.rect;
  if (r && [r.x, r.y, r.width, r.height].every(finite)) return ['-x', `-R${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`, '-t', 'png', file];
  return null;
}

/** A png of `target` (a window number, { window }, or { rect }), or null (none came back: Screen Recording not allowed). */
function shootWindow(target, { run = execFile, dir = os.tmpdir() } = {}) {
  const file = path.join(dir, `engelbart-shot-${process.pid}-${Date.now()}.png`);
  const args = shotArgs(target, file);
  if (!args) return Promise.resolve(null);
  return new Promise((resolve) => {
    run('/usr/sbin/screencapture', args, { timeout: SHOT_MS }, () => {
      let bytes = null;
      try { bytes = fs.readFileSync(file); } catch { bytes = null; }
      try { fs.rmSync(file, { force: true }); } catch { /* left for the system to clear */ }
      resolve(bytes && bytes.length ? bytes : null);
    });
  });
}

module.exports = { shotTarget, shotArgs, shootWindow, windowsOf, shareOn };
