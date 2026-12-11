'use strict';

// The capture bar's windows (2026-11-17). Two, because macOS blurs what is behind a window only for the whole window:
//
//   glass     a panel exactly the bar's shape with the system's own blur (vibrancy) and shadow, and nothing in it;
//   overlay   a transparent panel over it, larger, that draws everything: the bar's contents on the glass, and around it
//             what cannot be glass (the project picker, a note's preview, the pill under the bar), as the design's one
//             page does. It is the glass's child, so it stays above it.
//
// Both are panels: a panel takes the keyboard without making Engelbart the app in front, so the page behind keeps its
// selection painted and stays what ⌘S saves ("it should stay highlighted, and then this should kind of overlay over
// it"). Outside what the overlay draws, the mouse goes through it to the app behind (the page says where it is solid:
// setSolid), and a press there takes the keyboard to that app, which closes the bar (2026-11-28, Hudson: "it should
// disappear if i hit outside the box like i know i told u to keep it so undo that"; from 2026-11-22 it stayed up). It
// closes too by its ×, Escape, ⌘⌘, or once what was sent is done. Its own surface, a press away from the field and the
// buttons, drags it (2026-11-28, Hudson: "i should be able to drag the cmd cmd window"): `dragStart` and `dragTo`, for
// that opening; the next one is placed as always.
//
// Made the first time the bar opens, or a little after launch so the first opening is not slow; in a headless run (the
// smokes) made and told everything but never put on the desktop, and never made before the app's own first window
// (they take the first window there is).

const BAR_WIDTH = 560;
const BAR_HEIGHT = 48;
const PAD = { left: 24, top: 14, right: 24, bottom: 24 };
const SIDE = 352;   // room beside the bar for a note's preview (340 and its gap)
const BELOW = 470;  // room under the bar's first row for its results, the picker and the pill
const CAPTURE_URL = 'engelbart://app/capture.html';
// Wall-clock milliseconds with a fraction, the same clock the bar's page stamps with (performance.timeOrigin + now()),
// for the bar's timing (2026-11-22, Hudson: "find a way to make it faster"; scripts/probe-capture-speed.cjs reads it).
const stamp = () => performance.timeOrigin + performance.now();

/** Where the overlay goes on a display's work area: the bar centred, in the upper part, with room around it. */
function placeOverlay(area) {
  const side = area.width >= BAR_WIDTH + 2 * (SIDE + PAD.right) ? SIDE : 0; // a narrow screen shows the preview under the bar
  const width = Math.min(area.width, PAD.left + BAR_WIDTH + side + PAD.right);
  const barX = Math.round(area.x + (area.width - Math.min(BAR_WIDTH, area.width - PAD.left - PAD.right)) / 2);
  const barY = Math.round(area.y + area.height * 0.22);
  const height = Math.min(area.height - (barY - area.y) + PAD.top, PAD.top + BAR_HEIGHT + BELOW + PAD.bottom);
  return { x: barX - PAD.left, y: barY - PAD.top, width, height, side };
}

function createCaptureWindow({ BrowserWindow, screen, preload, headless = false, onClosed = () => {}, url = CAPTURE_URL }) {
  let glass = null, overlay = null, shown = false, ready = null, solid = false, barRect = null, dragFrom = null;
  // Held up (2026-12-01, Hudson: "if bart is still responding in a cmd cmd window clicking elsewhere on screen shouldnt
  // close this … if ive hovered once its done generating then clicking elsewhere dismisses it"): while the page says so
  // (an answer coming, or done and not yet looked at), the keyboard going elsewhere leaves the bar up, `away`.
  let held = false, away = false;
  let shownOn = null; // the bounds of the display the bar opened on

  const alive = () => overlay && !overlay.isDestroyed() && glass && !glass.isDestroyed();
  const common = { frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, type: 'panel', alwaysOnTop: true };

  function make() {
    if (alive()) return ready;
    glass = new BrowserWindow({ ...common, width: BAR_WIDTH, height: BAR_HEIGHT, focusable: false, hasShadow: true, vibrancy: 'popover', visualEffectState: 'active', backgroundColor: '#00000000' });
    overlay = new BrowserWindow({
      ...common, parent: glass, width: PAD.left + BAR_WIDTH + SIDE + PAD.right, height: PAD.top + BAR_HEIGHT + BELOW + PAD.bottom, hasShadow: false, backgroundColor: '#00000000', acceptFirstMouse: true,
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false },
    });
    for (const win of [glass, overlay]) {
      win.setAlwaysOnTop(true, 'pop-up-menu');
      // Over a full-screen app too, on whichever desktop is in front; the Dock icon is left as it is.
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      if (typeof win.setHiddenInMissionControl === 'function') win.setHiddenInMissionControl(true);
    }
    glass.setIgnoreMouseEvents(true);
    overlay.setIgnoreMouseEvents(true, { forward: true });
    solid = false;
    overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    overlay.webContents.on('will-navigate', (event) => event.preventDefault());
    // The keyboard went elsewhere (a press outside the bar, another app brought forward, Engelbart's window brought
    // forward by the bar itself): the bar closes. A question still being answered goes on into today's note, as with
    // "Answer in background" (./index.cjs background).
    overlay.on('blur', () => { if (!shown) return; if (held) { away = true; return; } hide('blur'); });
    overlay.on('focus', () => { away = false; });
    overlay.on('closed', () => { overlay = null; shown = false; if (glass && !glass.isDestroyed()) glass.destroy(); glass = null; });
    ready = new Promise((resolve) => {
      overlay.webContents.once('did-finish-load', () => resolve(true));
      overlay.webContents.once('did-fail-load', () => resolve(false));
    });
    overlay.loadURL(url);
    return ready;
  }

  function fitGlass() {
    if (!alive() || !barRect) return;
    const at = overlay.getBounds();
    glass.setBounds({ x: at.x + Math.round(barRect.x), y: at.y + Math.round(barRect.y), width: Math.max(40, Math.round(barRect.width)), height: Math.max(24, Math.round(barRect.height)) });
  }

  /** Shows the bar on the display the pointer is on, telling its page `payload` (what is in front, the shortcut). */
  async function show(payload = {}) {
    await make();
    if (!alive()) return false;
    const timing = payload.timing && typeof payload.timing === 'object' ? payload.timing : null;
    if (timing) timing.made = stamp();
    const on = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), area = on.workArea;
    shownOn = on.bounds || area;
    const at = placeOverlay(area);
    overlay.setBounds({ x: at.x, y: at.y, width: at.width, height: at.height });
    barRect = { x: PAD.left, y: PAD.top, width: Math.min(BAR_WIDTH, at.width - PAD.left - PAD.right), height: BAR_HEIGHT };
    fitGlass();
    if (timing) timing.sent = stamp();
    overlay.webContents.send('capture:open', { ...payload, layout: { left: PAD.left, top: PAD.top, barWidth: barRect.width, side: at.side } });
    shown = true; dragFrom = null; held = false; away = false;
    // The pointer may already be where the bar is: its first press must not go through to the app behind.
    const pointer = screen.getCursorScreenPoint(), bar = glass.getBounds();
    setSolid(pointer.x >= bar.x && pointer.x <= bar.x + bar.width && pointer.y >= bar.y && pointer.y <= bar.y + bar.height);
    if (headless) return true; // a smoke's run: the page is told and answers, and nothing is put on the desktop
    glass.showInactive();
    // A panel's show() makes it the key window and leaves the app in front as it is. Not focus(): that brings Engelbart
    // itself forward, and the page behind would lose its selection.
    overlay.show();
    overlay.webContents.focus();
    return true;
  }

  /** Whether the pointer is over something the overlay draws: elsewhere the mouse goes through to the app behind. */
  function setSolid(on) {
    if (!alive() || solid === !!on) return;
    solid = !!on;
    overlay.setIgnoreMouseEvents(!solid, { forward: true });
  }

  function hide(why = '') {
    if (!alive()) { shown = false; return; }
    const was = shown;
    shown = false; dragFrom = null; held = false; away = false;
    overlay.setIgnoreMouseEvents(true, { forward: true });
    solid = false;
    overlay.hide();
    glass.hide();
    if (was) { overlay.webContents.send('capture:closed', { why }); onClosed(why); }
  }

  return {
    make,
    show,
    hide,
    toggle: (payload) => (shown ? (hide('toggle'), Promise.resolve(false)) : show(payload)),
    get shown() { return shown; },
    /** Whether the bar, shown, has the keyboard (a hidden run's has it while it is shown: a 'blur' closes it). */
    focused: () => shown && alive() && !away && (headless || overlay.isFocused()),
    /** The keyboard given to the bar, shown and left as it was (⌘⌘ while it is shown without it, should it ever be). */
    refocus() {
      if (!shown || !alive()) return false;
      away = false;
      if (!headless) { overlay.show(); overlay.webContents.focus(); }
      return true;
    },
    /**
     * The page's word on whether a press elsewhere may close the bar: held while Bart answers and until the pointer has
     * been over the finished answer. Let go while the keyboard is elsewhere (a press elsewhere while it was held), the
     * bar takes the keyboard back, so the next press elsewhere closes it. → whether it took the keyboard back
     */
    hold(on) {
      held = on === true;
      if (held || !away || !shown || !alive()) return false;
      away = false;
      if (!headless) { overlay.show(); overlay.webContents.focus(); }
      return true;
    },
    get held() { return held; },
    get away() { return away; },
    /** A drag of the bar begun on its page: where the overlay is now, which `dragTo` moves from. */
    dragStart() {
      if (!shown || !alive()) return false;
      const at = overlay.getBounds();
      dragFrom = { x: at.x, y: at.y };
      return true;
    },
    /** The drag `dx`, `dy` screen points from where it began: both windows moved by it. The glass first: it is the
     *  overlay's parent, and macOS may carry a child along when its parent moves; the overlay is then put where it goes. */
    dragTo(dx, dy) {
      if (!dragFrom || !shown || !alive() || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      const x = Math.round(dragFrom.x + dx), y = Math.round(dragFrom.y + dy);
      if (barRect) glass.setBounds({ x: x + Math.round(barRect.x), y: y + Math.round(barRect.y), width: Math.max(40, Math.round(barRect.width)), height: Math.max(24, Math.round(barRect.height)) });
      overlay.setPosition(x, y);
      return true;
    },
    dragEnd() { dragFrom = null; },
    contents: () => (alive() ? overlay.webContents : null),
    send: (channel, payload) => { if (alive()) overlay.webContents.send(channel, payload); },
    /** The bar's own rectangle inside the overlay, as its page measures it: the glass follows it. */
    setBar(rect) {
      if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
      barRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      fitGlass();
    },
    setSolid,
    /** The bounds of the display the bar is on now (where it was opened, or dragged to), or null. */
    display() {
      if (!alive() || !shown) return null;
      try { const on = typeof screen.getDisplayMatching === 'function' ? screen.getDisplayMatching(overlay.getBounds()) : null; return (on && on.bounds) || shownOn; } catch { return shownOn; }
    },
    /** `work` done with the bar out of sight (a picture of the whole display it is on), then the bar as it was. */
    async hiddenFor(work, settle = 120) {
      if (!alive() || headless) return work();
      for (const w of [glass, overlay]) w.setOpacity(0);
      await new Promise((resolve) => setTimeout(resolve, settle));
      try { return await work(); } finally { if (alive()) for (const w of [glass, overlay]) w.setOpacity(1); }
    },
    destroy() {
      shown = false;
      if (overlay && !overlay.isDestroyed()) overlay.destroy();
      if (glass && !glass.isDestroyed()) glass.destroy();
      overlay = null; glass = null;
    },
  };
}

module.exports = { createCaptureWindow, placeOverlay, stamp, CAPTURE_URL, BAR_WIDTH, BAR_HEIGHT, PAD, SIDE };
