// Zooming a file drawn on the Stage in the app's own page (2026-11-30, Hudson, with his daily note open on the Stage:
// "allow me to zoom in on md files as well"). A web page zooms in main (browser/views.cjs: ⌘+ ⌘− ⌘0 while the page has the
// keyboard, a pinch on it); a Markdown file, a text file and a table are drawn here (Stage.jsx `view`), so their zoom is
// the page's here, by the same steps and the same pinch (shared/page-zoom.cjs). Pure, but for the zooms kept.

import { nextZoom, zoomCommand, zoomAfter } from '../../shared/page-zoom.cjs';

/** The kinds of file drawn on the Stage that zoom: text, reflowed as a web page's is. */
export const ZOOMS = new Set(['md', 'text', 'table']);

/**
 * What a keydown in the app's page does to the file on the Stage: 'zoom-in', 'zoom-out', 'zoom-reset', or null to leave
 * it alone. `stageKeys`: whether the Stage has the keyboard (it was clicked last, or the middle canvas is not shown:
 * Workspace.jsx keysToDoc says no), as a web page's zoom needs the page to have it; `terminal`: the key was pressed in
 * the terminal; `kind`: the file in front's (a pdf, a page or a picture: none).
 */
export function fileZoomKey(event, { stageKeys = false, terminal = false, kind = null } = {}) {
  if (!event || !event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return null;
  if (!stageKeys || terminal || !ZOOMS.has(kind)) return null;
  return zoomCommand(event.key, !!event.shiftKey);
}

/** Whether a wheel event over the file zooms it: a trackpad pinch, which arrives with ctrlKey, as ⌃ + the wheel does (a
 * web page's rule, page-preload.cjs). */
export const pinchZooms = (event) => !!(event && event.ctrlKey && !event.defaultPrevented);

/** The zoom a pinch's wheel distance `by` takes `now` to (negative zooms in). */
export const pinchZoom = (now, by) => nextZoom(now, { by });

export { zoomAfter };

/**
 * Where the pane scrolls to keep a point still across a zoom from `from` to `to`: `top` the scroll now, `at` the point's
 * distance from the pane's top edge (the pointer for a pinch, the middle for a key). Text reflows at a new zoom, so this
 * keeps the place near, not exact.
 */
export function anchoredScroll(top, at, from, to) {
  if (!(from > 0) || !(to > 0)) return Math.max(0, top || 0);
  return Math.max(0, Math.round(((top || 0) + (at || 0)) * (to / from) - (at || 0)));
}

/**
 * The zooms kept for files by their path, for as long as the app runs, as Chromium keeps a site's zoom for a web page:
 * the file opened again, in this tab or another, comes back at the zoom it was left at. 1 is not kept.
 */
export function createFileZooms() {
  const kept = new Map();
  return {
    get: (path) => (path && kept.get(path)) || 1,
    set(path, zoom) {
      if (!path) return;
      if (!(zoom > 0) || Math.abs(zoom - 1) < 0.001) kept.delete(path);
      else kept.set(path, zoom);
    },
  };
}

/** The app's one memory of file zooms (every Stage's). */
export const fileZooms = createFileZooms();
