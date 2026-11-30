import React from 'react';
import { createPortal } from 'react-dom';
import { dragWindow, placeWindow, leftApp, outBox, outFeatures, OUT_NAME } from '../model/bart-window.js';

// A Bart conversation in a window of its own (2026-11-22, model/bart-window.js): over the app, wherever it is dragged (the
// document, the sidebar, the Stage), sized from any edge or corner. Its bar moves it and holds its name and its ×. What
// it shows is given (`children`: the document's editor, read-only, on the conversation's lines). `data-overlay`: a page
// on the Stage under it gives way, as under any popup.
// Dragged by its bar to the app window's edge or past it (2026-11-30, Hudson: "allow me t drag these prompt windows outside
// engelbart, just like cmd cmd works on any screen"), it leaves the app: a window on the desktop, under the pointer, that
// goes on following it until it is let go (useOwnWindow). Then it is moved by its bar and sized from its edges as any
// window is, stays over other apps and on every desktop as the ⌘⌘ bar does (main/bart-window-out.cjs), and closes with its
// ×. It stays out until it is closed.
const EDGE = 6, CORNER = 14;
const HANDLES = [
  ['n', { top: -EDGE / 2, left: CORNER, right: CORNER, height: EDGE, cursor: 'ns-resize' }],
  ['s', { bottom: -EDGE / 2, left: CORNER, right: CORNER, height: EDGE, cursor: 'ns-resize' }],
  ['w', { left: -EDGE / 2, top: CORNER, bottom: CORNER, width: EDGE, cursor: 'ew-resize' }],
  ['e', { right: -EDGE / 2, top: CORNER, bottom: CORNER, width: EDGE, cursor: 'ew-resize' }],
  ['nw', { left: -EDGE / 2, top: -EDGE / 2, width: CORNER, height: CORNER, cursor: 'nwse-resize' }],
  ['ne', { right: -EDGE / 2, top: -EDGE / 2, width: CORNER, height: CORNER, cursor: 'nesw-resize' }],
  ['sw', { left: -EDGE / 2, bottom: -EDGE / 2, width: CORNER, height: CORNER, cursor: 'nesw-resize' }],
  ['se', { right: -EDGE / 2, bottom: -EDGE / 2, width: CORNER, height: CORNER, cursor: 'nwse-resize' }],
];
const viewNow = () => ({ width: window.innerWidth, height: window.innerHeight });
// The document's editor inside the window: close under the bar (no room for a title over it, the plain line it is given
// before the conversation not drawn), and without the buttons that change the document (the window is for reading: the
// conversation is regenerated, folded and deleted where it is written).
// Its words fill the window (2026-11-22, Hudson: "It shouldn't just add a black margin. It should resize the actual
// note. It shouldn't have to be that vertically thin if I don't want it to"): the document's reading column (65ch) is
// let go, so a wider window is wider lines.
const BODY_CSS = '[data-bart-window-body]>div{padding:2px 14px 16px !important}'
  + '[data-bart-window-body]>div>div{max-width:none !important;padding-inline:0 !important}'
  + '[data-bart-window-body] [data-editor]{margin-top:0 !important;min-height:0 !important}'
  + '[data-bart-window-body] [data-editor]>[data-line="0"]{display:none !important}'
  + '[data-bart-window-body] [data-act="regen"],[data-bart-window-body] [data-act="dropturn"],[data-bart-window-body] [data-act="foldturn"],[data-bart-window-body] [data-act="foldthread"],[data-bart-window-body] [data-act="editturn"]{display:none !important}';

const moveOwn = (id, win, at) => {
  const bridge = window.engelbartWindow;
  if (bridge && typeof bridge.moveBartWindow === 'function') bridge.moveBartWindow(id, at.x, at.y);
  else win.moveTo(at.x, at.y);
};

/**
 * The window of its own a conversation dragged out is drawn in, while `out` ({ x, y, w, h } on the screen, where it went
 * out) is given. This page opens it (main lets a window of OUT_NAME open, and floats it) and draws into it itself, so
 * what it shows stays the app's: an answer still being written goes on, a link opens on the Stage. It takes the app's
 * styles and the marks on its <html> (dark mode), and keeps them as they change. `onGone(closed)`: it was closed (its ×
 * is the page's; ⌘⇧W, or the page in it reloaded), or (false) it could not be opened. → { host, place(at), focus() }:
 * where to draw, where on the screen it goes (while dragged out; before it is open, where it opens), and to bring it forward.
 */
function useOwnWindow(id, out, title, onGone) {
  const [host, setHost] = React.useState(null);
  const child = React.useRef(null), at = React.useRef(null);
  const gone = React.useRef(onGone);
  gone.current = onGone;
  if (out && !at.current) at.current = out;
  const isOut = !!out;
  React.useLayoutEffect(() => {
    if (!isOut) return undefined;
    let win = null, doc = null;
    try { win = window.open('about:blank', OUT_NAME + id, outFeatures(at.current)); doc = win && !win.closed ? win.document : null; } catch { doc = null; }
    if (!doc) { try { if (win) win.close(); } catch { /* gone already */ } at.current = null; gone.current(false); return undefined; }
    child.current = win;
    const mirror = (node) => {
      if (node.nodeName === 'LINK' && /stylesheet/i.test(node.rel || '')) { const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = node.href; return link; }
      return node.nodeName === 'STYLE' ? doc.importNode(node, true) : null;
    };
    for (const node of document.head.children) { const copy = mirror(node); if (copy) doc.head.appendChild(copy); }
    const marks = () => {
      const html = doc.documentElement, from = document.documentElement;
      for (const { name } of [...html.attributes]) if (name !== 'data-out-window' && !from.hasAttribute(name)) html.removeAttribute(name);
      for (const { name, value } of [...from.attributes]) html.setAttribute(name, value);
    };
    marks();
    doc.documentElement.setAttribute('data-out-window', id);
    const watch = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') marks();
        else for (const node of record.addedNodes) { const copy = mirror(node); if (copy) doc.head.appendChild(copy); }
      }
    });
    watch.observe(document.head, { childList: true });
    watch.observe(document.documentElement, { attributes: true });
    doc.title = title || 'Chat';
    doc.body.style.margin = '0';
    const root = doc.createElement('div');
    root.id = 'root'; // the app's ground, ink and type (styles.css #root)
    doc.body.appendChild(root);
    let done = false;
    const left = () => { if (!done) { done = true; gone.current(true); } };
    win.addEventListener('pagehide', left);
    const poll = setInterval(() => { if (win.closed) left(); }, 800);
    const shut = () => { done = true; try { win.close(); } catch { /* gone already */ } };
    window.addEventListener('pagehide', shut); // the app's page going (a reload) takes it along
    setHost(root);
    moveOwn(id, win, at.current); // (where it was asked to open may have been held to this screen)
    return () => {
      done = true;
      clearInterval(poll); watch.disconnect(); window.removeEventListener('pagehide', shut);
      child.current = null; at.current = null; setHost(null);
      try { win.close(); } catch { /* gone already */ }
    };
  }, [isOut, id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { const win = child.current; if (win && !win.closed) win.document.title = title || 'Chat'; }, [title, host]);
  // (set by main: a page's own moveTo is held to the screen it is on, and it may be dragged to another)
  const place = React.useCallback((next) => { at.current = next; const win = child.current; if (win && !win.closed) moveOwn(id, win, next); }, [id]);
  // (one never shown, as in a smoke's run, stays so)
  const focus = React.useCallback(() => { const win = child.current; if (win && !win.closed && win.document.visibilityState === 'visible') win.focus(); }, []);
  return { host, place, focus };
}

/**
 * `box` { x, y, w, h } and `onBox(next)` (kept by the caller); `title`; `front` (drawn over the other windows);
 * `onFront()` a press anywhere in it; `onClose()`. `out` (the caller keeps it): it is a window of its own, gone there at
 * { x, y, w, h } on the screen; `onOut(at)` its bar dragged to the app window's edge (no `onOut`: it stays in);
 * `onIn()` its window of its own could not be opened; `raise` (a count): opened again while out, its window comes forward.
 */
export default function BartWindow({ id, title, box, onBox, front = false, onFront, onClose, out = null, raise = 0, onOut, onIn, children }) {
  const drag = React.useRef(null);
  const [held, setHeld] = React.useState(null); // what is being dragged: 'move' or a handle
  const onCloseRef = React.useRef(onClose), onOutRef = React.useRef(onOut), onInRef = React.useRef(onIn);
  onCloseRef.current = onClose; onOutRef.current = onOut; onInRef.current = onIn;
  const own = useOwnWindow(id, out, title, (closed) => { if (closed) onCloseRef.current(); else if (onInRef.current) onInRef.current(); });
  React.useEffect(() => { if (raise) own.focus(); }, [raise]); // eslint-disable-line react-hooks/exhaustive-deps
  // the app's window made smaller: the window stays in reach (one of its own is wherever it was put)
  React.useEffect(() => {
    if (out) return undefined;
    const fit = () => { const next = placeWindow(box, viewNow()); if (next.x !== box.x || next.y !== box.y || next.w !== box.w || next.h !== box.h) onBox(next); };
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [box, onBox, out]);
  // A drag is followed on the window, not on the bar or the handle that began it: the pointer runs ahead of what it
  // drags between two draws, and off it the moves went nowhere.
  const onBoxRef = React.useRef(onBox);
  onBoxRef.current = onBox;
  const stop = React.useRef(null);
  React.useEffect(() => () => { if (stop.current) stop.current(); }, []);
  const down = (how) => (event) => {
    if (event.button !== 0) return;
    if (how === 'move' && event.target.closest && event.target.closest('button')) return; // its ×
    event.preventDefault();
    event.stopPropagation();
    if (onFront) onFront();
    if (stop.current) stop.current();
    const d = { how, from: { x: event.clientX, y: event.clientY }, start: box, grab: { x: event.clientX - box.x, y: event.clientY - box.y }, out: false };
    drag.current = d;
    setHeld(how);
    // At the app window's edge it goes out, and from then on its window of its own follows the pointer on the screen (the
    // press began in the app's window, which goes on being told where the pointer is until it is let go).
    const move = (e) => {
      if (d.how === 'move' && onOutRef.current && (d.out || leftApp(e.clientX, e.clientY, viewNow()))) {
        const at = outBox({ x: e.screenX, y: e.screenY }, d.grab, d.start);
        own.place(at);
        if (!d.out) { d.out = true; onOutRef.current(at); }
        return;
      }
      onBoxRef.current(dragWindow(d.start, d.how, e.clientX - d.from.x, e.clientY - d.from.y, viewNow()));
    };
    const end = () => { if (stop.current) stop.current(); };
    stop.current = () => {
      stop.current = null; drag.current = null; setHeld(null);
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', end, true); window.removeEventListener('pointercancel', end, true); window.removeEventListener('blur', end);
    };
    window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true); window.addEventListener('blur', end);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the window's own listeners follow it */ }
  };
  const handlers = (how) => ({ onPointerDown: down(how) });
  const name = <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '500 13px/1.4 var(--font-sans)', color: '#171717' }}>{title || 'Chat'}</span>;
  const close = (
    <button type="button" className="hov-x" data-bart-window-close="1" aria-label="Close" title="Close" onClick={onClose}
      style={{ flex: 'none', width: 24, height: 24, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8f8f8f', WebkitAppRegion: 'no-drag' }}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
    </button>
  );
  const body = (
    <div data-bart-window-body="1" style={{ flex: '1 1 0', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: out ? 0 : '0 0 12px 12px' }}>
      {children}
    </div>
  );
  // Out: the whole of its own window, its bar the window's to drag (the system moves it, across screens too), its edges
  // the window's to size.
  if (out) {
    return own.host && createPortal(
      <div data-bart-window={id} data-bart-window-out="1" role="dialog" aria-label={title || 'Chat'}
        style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: '#fff' }}>
        <style>{BODY_CSS}</style>
        <div data-bart-window-bar="1" style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, height: 38, padding: '0 8px 0 14px', WebkitAppRegion: 'drag', userSelect: 'none' }}>
          {name}{close}
        </div>
        {body}
      </div>,
      own.host,
    );
  }
  return (
    <div data-overlay="1" data-bart-window={id} role="dialog" aria-label={title || 'Chat'} onPointerDownCapture={() => { if (onFront) onFront(); }}
      style={{ position: 'fixed', left: box.x, top: box.y, width: box.w, height: box.h, zIndex: front ? 72 : 71, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', background: '#fff', border: '1px solid #e2e2e2', borderRadius: 12, boxShadow: '0 14px 44px rgba(0,0,0,.16), 0 2px 6px rgba(0,0,0,.06)', userSelect: held ? 'none' : undefined }}>
      <style>{BODY_CSS}</style>
      <div data-bart-window-bar="1" {...handlers('move')}
        style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, height: 38, padding: '0 8px 0 14px', cursor: held === 'move' ? 'grabbing' : 'grab', touchAction: 'none' }}>
        {name}{close}
      </div>
      {body}
      {HANDLES.map(([how, at]) => <div key={how} data-bart-window-size={how} {...handlers(how)} style={{ position: 'absolute', zIndex: 2, touchAction: 'none', ...at }} />)}
    </div>
  );
}
