'use strict';

// A page's zoom on the Stage, shared by the two places that draw one: a web page (main's browser/views.cjs, since
// 2026-11-11) and a Markdown or text file drawn in the app's own page (renderer workspace/Stage.jsx, 2026-11-30, Hudson:
// "allow me to zoom in on md files as well"). The steps ⌘+ and ⌘− move through, as Chrome's, and a pinch's continuous
// change, between a quarter and five times.

const ZOOM_STEPS = Object.freeze([0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]);

/** The zoom after `now`: `step` +1 / −1 to the next step up or down; `by` a pinch's wheel distance (negative zooms in). */
function nextZoom(now, { step = 0, by = 0 } = {}) {
  const lo = ZOOM_STEPS[0], hi = ZOOM_STEPS[ZOOM_STEPS.length - 1], at = Math.max(lo, Math.min(hi, Number(now) || 1));
  if (step > 0) return ZOOM_STEPS.find((z) => z > at + 0.005) || hi;
  if (step < 0) return [...ZOOM_STEPS].reverse().find((z) => z < at - 0.005) || lo;
  return Math.round(Math.max(lo, Math.min(hi, at * Math.exp(-(Number(by) || 0) * 0.01))) * 1000) / 1000;
}

/**
 * What a key pressed with ⌘ (the caller checks the modifiers) does to the zoom: 'zoom-in' for ⌘+ and ⌘= (the same key,
 * with or without ⇧), 'zoom-out' for ⌘− (and ⌘_), 'zoom-reset' for ⌘0 without ⇧; null for any other key.
 */
function zoomCommand(key, shift = false) {
  const k = String(key || '').toLowerCase();
  if (k === '=' || k === '+') return 'zoom-in';
  if (k === '-' || k === '_') return 'zoom-out';
  if (k === '0' && !shift) return 'zoom-reset';
  return null;
}

/** The zoom a command takes `now` to. */
function zoomAfter(now, command) {
  if (command === 'zoom-in') return nextZoom(now, { step: 1 });
  if (command === 'zoom-out') return nextZoom(now, { step: -1 });
  if (command === 'zoom-reset') return 1;
  return Number(now) || 1;
}

module.exports = { ZOOM_STEPS, nextZoom, zoomCommand, zoomAfter };
