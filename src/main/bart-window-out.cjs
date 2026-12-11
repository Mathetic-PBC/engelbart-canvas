'use strict';

// A Bart conversation's window dragged out of the app's (2026-11-30, Hudson: "allow me t drag these prompt windows outside
// engelbart, just like cmd cmd works on any screen"). The app's page opens it (renderer workspace/BartWindow.jsx: a
// window.open of about:blank under a name of this kind) and draws into it itself, so its words, its links and an answer
// still being written stay the page's. Main lets that one kind of window open from the app's page and makes it a window
// of its own: no frame, moved by its bar and sized from its edges, and shown without taking the keyboard (it appears under
// a drag). It goes when the page that drew it goes (a reload, the window closed, the page's process gone).
// It is an ordinary window of the app's (2026-12-11; Hudson, Dec 1: "Rather than being fixed to the screen on every
// desktop like the Command command is, which makes sense for this, it shouldn't be fixed to anywhere. It should just be on
// whatever desktop, like an application."): on the desktop it was dragged out on, at the normal level, so another app's
// window goes over it, and among Engelbart's windows (the Window menu, ⌘`). Until then it was kept over other apps and
// on every desktop, full-screen ones too, as the ⌘⌘ bar is (capture/window.cjs). Neither is set here, so neither is on:
// a window made by window.open has no parent, and a BrowserWindow is made at the normal level, on one desktop.

const NAME = /^engelbart-bart-window:[a-z0-9]{1,40}$/;
const PREFIX = 'engelbart-bart-window:';
const open = new Map(); // `${opener webContents id} ${window id}` → the window
const MIN = Object.freeze({ width: 420, height: 240 }); // renderer model/bart-window.js WINDOW_MIN

/** Whether a window the app's page asks for is one of these. */
function isBartWindow({ url, frameName } = {}) {
  return url === 'about:blank' && NAME.test(String(frameName || ''));
}

/** What it is made with (the features the page asked with give where it goes and how large). */
function bartWindowOptions({ dark = false } = {}) {
  return {
    show: false,
    frame: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // its bar is moved by the page (renderer BartWindow.jsx), so the press that starts a drag must reach the page even
    // while another app is in front (macOS otherwise spends it on bringing the window forward)
    acceptFirstMouse: true,
    hasShadow: true,
    minWidth: MIN.width,
    minHeight: MIN.height,
    backgroundColor: dark ? '#0a0a0a' : '#ffffff',
    title: 'Chat',
  };
}

/**
 * `child` the window made, `opener` the app window's webContents. `openLink(url)` where a link it would open in a new
 * window, or follow in place, goes (as the app window's own would). `headless`: put nothing on the desktop. `quitting()`:
 * whether the app is closing its windows to quit.
 * Closed by the person (⌘⇧W), the page is told (bart-window:closed), and forgets it. Closed by the app going (the page
 * reloaded or gone, the app quitting) it is not told: the page remembers its windows and opens them again at the next
 * start (2026-11-30, Hudson: "ensures windows reopen when i run eng-dev"); a close the page asked for it knows already.
 */
function attachBartWindow(child, opener, { name = '', openLink = () => {}, headless = false, quitting = () => false } = {}) {
  const id = String(name).slice(PREFIX.length);
  const key = `${opener.id} ${id}`;
  open.set(key, child);
  child.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  child.webContents.on('will-navigate', (event, url) => { event.preventDefault(); openLink(event.url || url); });
  let byApp = false;
  const shut = () => { byApp = true; if (!child.isDestroyed()) child.close(); };
  child.on('close', () => {
    if (byApp || quitting() || opener.isDestroyed()) return;
    try { opener.send('bart-window:closed', id); } catch { /* the page is going */ }
  });
  const reloading = (details, _url, inPlace, mainFrame) => {
    const main = details && typeof details.isMainFrame === 'boolean' ? details.isMainFrame : mainFrame;
    const same = details && typeof details.isSameDocument === 'boolean' ? details.isSameDocument : inPlace;
    if (main && !same) shut();
  };
  opener.on('did-start-navigation', reloading);
  opener.on('render-process-gone', shut);
  opener.once('destroyed', shut);
  child.once('closed', () => {
    if (open.get(key) === child) open.delete(key);
    if (opener.isDestroyed()) return;
    opener.removeListener('did-start-navigation', reloading);
    opener.removeListener('render-process-gone', shut);
    opener.removeListener('destroyed', shut);
  });
  if (!headless) child.showInactive();
}

/**
 * While it is dragged its window follows the pointer (`x`, `y`: where its top left goes on the screen), set here: a
 * page's own window.moveTo is held to the screen it is on, and a window dragged out may go to another. `h` (when given):
 * its height too, its width kept. Held over the app's sidebar it is its bar alone (2026-11-30, the Windows section), below
 * the least height it may be sized to, which holds again once it is whole.
 */
const BAR_LEAST = 24;
function moveBartWindow(opener, id, x, y, h = null) {
  const child = open.get(`${opener.id} ${String(id)}`);
  if (!child || child.isDestroyed() || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e5 || Math.abs(y) > 1e5) return false;
  if (h == null || !Number.isFinite(h) || h <= 0 || h > 1e5) { child.setPosition(Math.round(x), Math.round(y)); return true; }
  const height = Math.max(BAR_LEAST, Math.round(h));
  const [width] = child.getSize();
  if (height < MIN.height) child.setMinimumSize(MIN.width, height);
  child.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
  if (height >= MIN.height) child.setMinimumSize(MIN.width, MIN.height);
  return true;
}

module.exports = { isBartWindow, bartWindowOptions, attachBartWindow, moveBartWindow, NAME };
