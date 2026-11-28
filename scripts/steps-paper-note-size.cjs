'use strict';

// npx electron scripts/probe-paper-steps.cjs fixtures/hypocompass.pdf <out-dir> scripts/steps-paper-note-size.cjs
// A pdf note sized by its lower-right corner (2026-11-22, Hudson: "On dragging text annotations on PDFs and websites, the
// arrow, the 2-directional arrow that I use to drag, goes off of the corner, which is annoying. It should just stay
// attached to the corner."): a note typed on the page and a highlight's note, at 100% and at 150% (scrolled to the left
// margin, where the notes show), each dragged by its corner across, down and across, straight down, down then back up,
// and narrower, with real mouse events. After every step the handle's centre is measured against the pointer; the stray
// is how far it has moved from where it was held at the press, across (x) and down (y). Prints each drag's worst strays
// (px), the stray once let go, and the mark's w / h after it. Throws when the corner strays more than STRAY px, except
// below the pointer while a narrower card's words need more height than the drag gives (a card is never shorter than its
// words), and right of it once a narrower card is FREE_MIN wide (./src/renderer/pdf/canvas.js: no card is narrower).
const STRAY = 2;
const FREE_MIN = 80; // ../src/renderer/pdf/canvas.js FREE_MIN, note px
module.exports = async ({ js, pause, steps, wc }) => {
  const r = (x, y) => ({ x, y, w: 0.3, h: 0.015 });
  const marksFor = () => ({
    1: [
      { id: 'free', rects: [], side: null, y: 0.62, note: 'a note typed on the page, long enough to wrap onto a few lines when it is narrow', text: '', pos: { x: 0.08, y: 0.62 }, w: 150 },
      { id: 'hl', rects: [r(0.15, 0.36)], side: 'left', y: 0.36, note: 'a note on a highlight, a few words', text: 'passage' },
    ],
  });
  const reset = async (pct, id) => {
    await js(`(() => { const p = window.paper.current; p.zoomTo(${pct}); p.marks = ${JSON.stringify(marksFor())}; p.focusMark(null); p.renderAllMarks(); const h = document.querySelector('[data-pdf]'); h.scrollTop = 0; h.scrollLeft = 0; })()`);
    await pause(500);
    // the card a quarter of the way down the pane
    await js(`(() => { const h = document.querySelector('[data-pdf]'), c = document.querySelector('[data-box-mark="${id}"]'); h.scrollTop += c.getBoundingClientRect().top - h.getBoundingClientRect().top - 200; })()`);
    await pause(400);
  };
  const handleOf = (id) => js(`(() => { const h = document.querySelector('[data-box-mark="${id}"] [data-handle="size"]'); if (!h) return null; const b = h.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const cardOf = (id) => js(`(() => { const c = document.querySelector('[data-box-mark="${id}"]'); const b = c.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), shown: getComputedStyle(c).visibility !== 'hidden' }; })()`);
  const markOf = (id) => js(`(() => { const f = window.paper.current.findMark('${id}'); return f ? { w: f.m.w, h: f.m.h, wide: !!f.m.wide } : null; })()`);
  const results = [];
  const round = (v) => Math.round(v * 10) / 10;
  for (const pct of [100, 150]) {
    for (const id of ['free', 'hl']) {
      for (const [label, path] of [['across', [[120, 0]]], ['down-and-across', [[80, 70]]], ['straight down', [[0, 90]]], ['down then back up', [[0, 90], [0, 30]]], ['narrower', [[-50, 0]]]]) {
        await reset(pct, id);
        const card = await cardOf(id);
        if (!card.shown) throw new Error(`${pct}% ${id}: the card is hidden`);
        // the pointer onto the card, so its handles show
        wc.sendInputEvent({ type: 'mouseMove', x: Math.round(card.x + card.w / 2), y: Math.round(card.y + card.h / 2) });
        await pause(250);
        const h0 = await handleOf(id);
        if (!h0) throw new Error(`${id}: no size handle`);
        const p0 = { x: Math.round(h0.x), y: Math.round(h0.y) }, grab = { x: h0.x - p0.x, y: h0.y - p0.y };
        wc.sendInputEvent({ type: 'mouseDown', x: p0.x, y: p0.y, button: 'left', clickCount: 1 });
        await pause(30);
        let sx = 0, sy = 0, below = 0, at = { ...p0 }, from = { ...p0 };
        for (const [dx, dy] of path) {
          const to = { x: p0.x + dx, y: p0.y + dy };
          for (let i = 1; i <= 10; i += 1) {
            at = { x: Math.round(from.x + ((to.x - from.x) * i) / 10), y: Math.round(from.y + ((to.y - from.y) * i) / 10) };
            wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y, button: 'left', modifiers: ['leftButtonDown'] });
            await pause(40);
            const h = await handleOf(id), ex = h.x - at.x - grab.x, ey = h.y - at.y - grab.y;
            sx = Math.max(sx, Math.abs(ex)); sy = Math.max(sy, Math.abs(ey)); if (ey > 0) below = Math.max(below, ey);
          }
          from = to;
        }
        wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
        await pause(300);
        const after = await handleOf(id), mark = await markOf(id);
        const dropX = after ? round(Math.abs(after.x - at.x - grab.x)) : null, dropY = after ? round(after.y - at.y - grab.y) : null;
        results.push({ pct, id, drag: label, strayX: round(sx), strayY: round(sy), wordsBelow: round(below), dropX, dropY, mark, card: await cardOf(id) });
      }
    }
  }
  for (const x of results) steps.push({ step: 'size', ...x });
  // A narrower card may only stray below the pointer (its words), never across or above.
  const atLeast = (x) => x.drag === 'narrower' && x.mark && x.mark.w === FREE_MIN; // stopped at the narrowest a card is
  const bad = results.filter((x) => (!atLeast(x) && (x.strayX > STRAY || x.dropX > STRAY)) || (x.drag === 'narrower' ? x.strayY - x.wordsBelow > STRAY || x.dropY < -STRAY : x.strayY > STRAY || Math.abs(x.dropY) > STRAY));
  if (bad.length) throw new Error(`the corner left the pointer in ${bad.length} of ${results.length} drags: ${JSON.stringify(bad.map((b) => [b.pct, b.id, b.drag, b.strayX, b.strayY, b.dropX, b.dropY]))}`);
  // The last drag's width and height are what is saved (onMarksChange, a moment after it is let go).
  await pause(700);
  const saved = await js(`(() => { const list = (window.saved || {})['1'] || []; const m = list.find((x) => x.id === 'hl'); return m ? { w: m.w, h: m.h, wide: m.wide } : null; })()`);
  const last = results[results.length - 1];
  steps.push({ step: 'saved', saved, kept: last.mark });
  if (!saved || saved.w !== last.mark.w || saved.h !== last.mark.h || !(saved.h > 0)) throw new Error('the size was not saved: ' + JSON.stringify({ saved, kept: last.mark }));
  steps.push({ step: 'ALL PASS' });
};
