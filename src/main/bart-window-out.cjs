'use strict';

// A Bart conversation's window dragged out of the app's (2026-11-30, Hudson: "allow me t drag these prompt windows outside
// engelbart, just like cmd cmd works on any screen"). The app's page opens it (renderer workspace/BartWindow.jsx: a
// window.open of about:blank under a name of this kind) and draws into it itself, so its words, its links and an answer
// still being written stay the page's. Main lets that one kind of window open from the app's page and makes it a window
// of its own: no frame, moved by its bar and sized from its edges, over other apps and on every desktop, full-screen ones
// too, as the ⌘⌘ bar is (capture/window.cjs), and shown without taking the keyboard (it appears under a drag). It goes
// when the page that drew it goes (a reload, the window closed, the page's process gone).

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
    hasShadow: true,
    minWidth: MIN.width,
    minHeight: MIN.height,
    backgroundColor: dark ? '#0a0a0a' : '#ffffff',
    title: 'Chat',
  };
}

/**
 * `child` the window made, `opener` the app window's webContents. `openLink(url)` where a link it would open in a new
 * window, or follow in place, goes (as the app window's own would). `headless`: put nothing on the desktop.
 */
function attachBartWindow(child, opener, { name = '', openLink = () => {}, headless = false } = {}) {
  const key = `${opener.id} ${String(name).slice(PREFIX.length)}`;
  open.set(key, child);
  child.setAlwaysOnTop(true, 'floating');
  child.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  child.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  child.webContents.on('will-navigate', (event, url) => { event.preventDefault(); openLink(event.url || url); });
  const shut = () => { if (!child.isDestroyed()) child.close(); };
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
 * While it is dragged out its window follows the pointer (`x`, `y`: where its top left goes on the screen), set here:
 * a page's own window.moveTo is held to the screen it is on, and a window dragged out may go to another.
 */
function moveBartWindow(opener, id, x, y) {
  const child = open.get(`${opener.id} ${String(id)}`);
  if (!child || child.isDestroyed() || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e5 || Math.abs(y) > 1e5) return false;
  child.setPosition(Math.round(x), Math.round(y));
  return true;
}

module.exports = { isBartWindow, bartWindowOptions, attachBartWindow, moveBartWindow, NAME };
