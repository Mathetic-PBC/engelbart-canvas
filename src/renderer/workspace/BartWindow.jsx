import React from 'react';
import { dragWindow, placeWindow } from '../model/bart-window.js';

// A Bart conversation in a window of its own (2026-11-22, model/bart-window.js): over the app, wherever it is dragged (the
// document, the sidebar, the Stage), sized from any edge or corner. Its bar moves it and holds its name and its ×. What
// it shows is given (`children`: the document's editor, read-only, on the conversation's lines). `data-overlay`: a page
// on the Stage under it gives way, as under any popup.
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

/**
 * `box` { x, y, w, h } and `onBox(next)` (kept by the caller); `title`; `front` (drawn over the other windows);
 * `onFront()` a press anywhere in it; `onClose()`.
 */
export default function BartWindow({ id, title, box, onBox, front = false, onFront, onClose, children }) {
  const drag = React.useRef(null);
  const [held, setHeld] = React.useState(null); // what is being dragged: 'move' or a handle
  // the app's window made smaller: the window stays in reach
  React.useEffect(() => {
    const fit = () => { const next = placeWindow(box, viewNow()); if (next.x !== box.x || next.y !== box.y || next.w !== box.w || next.h !== box.h) onBox(next); };
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [box, onBox]);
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
    const d = { how, from: { x: event.clientX, y: event.clientY }, start: box };
    drag.current = d;
    setHeld(how);
    const move = (e) => { onBoxRef.current(dragWindow(d.start, d.how, e.clientX - d.from.x, e.clientY - d.from.y, viewNow())); };
    const end = () => { if (stop.current) stop.current(); };
    stop.current = () => {
      stop.current = null; drag.current = null; setHeld(null);
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', end, true); window.removeEventListener('pointercancel', end, true); window.removeEventListener('blur', end);
    };
    window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true); window.addEventListener('blur', end);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the window's own listeners follow it */ }
  };
  const handlers = (how) => ({ onPointerDown: down(how) });
  return (
    <div data-overlay="1" data-bart-window={id} role="dialog" aria-label={title || 'Chat'} onPointerDownCapture={() => { if (onFront) onFront(); }}
      style={{ position: 'fixed', left: box.x, top: box.y, width: box.w, height: box.h, zIndex: front ? 72 : 71, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', background: '#fff', border: '1px solid #e2e2e2', borderRadius: 12, boxShadow: '0 14px 44px rgba(0,0,0,.16), 0 2px 6px rgba(0,0,0,.06)', userSelect: held ? 'none' : undefined }}>
      <style>{BODY_CSS}</style>
      <div data-bart-window-bar="1" {...handlers('move')}
        style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, height: 38, padding: '0 8px 0 14px', cursor: held === 'move' ? 'grabbing' : 'grab', touchAction: 'none' }}>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '500 13px/1.4 var(--font-sans)', color: '#171717' }}>{title || 'Chat'}</span>
        <button type="button" className="hov-x" data-bart-window-close="1" aria-label="Close" title="Close" onClick={onClose}
          style={{ flex: 'none', width: 24, height: 24, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8f8f8f' }}>
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div data-bart-window-body="1" style={{ flex: '1 1 0', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '0 0 12px 12px' }}>
        {children}
      </div>
      {HANDLES.map(([how, at]) => <div key={how} data-bart-window-size={how} {...handlers(how)} style={{ position: 'absolute', zIndex: 2, touchAction: 'none', ...at }} />)}
    </div>
  );
}
