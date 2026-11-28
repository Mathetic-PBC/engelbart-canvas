'use strict';

// npx electron scripts/probe-paper-steps.cjs fixtures/hypocompass.pdf <out-dir> scripts/steps-paper-arrows.cjs
// ← → through a pdf's marks (2026-11-22, PaperView arrowKey): four marks on pages 2, 5 (a highlight and a note typed on the
// page) and 9; after a press on the page's words, → goes 1→2→3→4 in reading order, each scrolled into view and in focus,
// and stops at the last; ← goes back and stops at the first; a key typed in a note's field is the field's. Throws on the
// first that is not so.
module.exports = async ({ js, pause, until, shot, steps, wc }) => {
  const r = (x, y) => ({ x, y, w: 0.3, h: 0.015 });
  const marks = {
    2: [{ id: 'a', rects: [r(0.15, 0.4)], side: 'left', y: 0.4, note: null, text: 'a' }],
    5: [{ id: 'c', rects: [], side: null, y: 0.7, note: 'typed on the page', text: '', pos: { x: 0.6, y: 0.7 } },
      { id: 'b', rects: [r(0.15, 0.3)], side: 'left', y: 0.3, note: 'on a highlight', text: 'b' }],
    9: [{ id: 'd', rects: [r(0.15, 0.6)], side: 'left', y: 0.6, note: null, text: 'd' }],
  };
  await js(`(() => { const p = window.paper.current; p.marks = ${JSON.stringify(marks)}; p.renderAllMarks(); })()`);
  await pause(400);
  // A press on page 1's words: the pane has the keyboard, and nothing is written.
  const word = await js(`(() => { const s = [...document.querySelectorAll('[data-text-layer="1"] span')].find((x) => x.textContent.trim().length > 10); const b = s.getBoundingClientRect(); return { x: Math.round(b.left + 4), y: Math.round(b.top + b.height / 2) }; })()`);
  wc.sendInputEvent({ type: 'mouseDown', x: word.x, y: word.y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: word.x, y: word.y, button: 'left', clickCount: 1 });
  await pause(200);
  const state = () => js(`(() => {
    const p = window.paper.current, h = document.querySelector('[data-pdf]'), id = p.focusId, f = id && p.findMark(id);
    let inView = null;
    if (f) {
      const o = { page: f.page }, g = p.geo[f.page], m = f.m, y = m.rects.length ? m.rects[0].y : m.pos.y;
      const top = p.tops[f.page - 1] + y * g.pageW;
      inView = top >= h.scrollTop && top <= h.scrollTop + h.clientHeight;
    }
    const card = id && document.querySelector('[data-box-mark="' + id + '"]');
    return { focus: id, inView, bands: document.querySelectorAll('[data-focus]').length, cardFocused: !!(card && card.dataset.focused), top: Math.round(h.scrollTop), page: p.currentPage(), written: Object.values(p.marks).flat().length };
  })()`);
  const press = async (key) => { wc.sendInputEvent({ type: 'rawKeyDown', keyCode: key }); wc.sendInputEvent({ type: 'keyUp', keyCode: key }); await pause(250); return state(); };
  const seen = [];
  for (const key of ['Right', 'Right', 'Right', 'Right', 'Right', 'Left', 'Left', 'Left', 'Left']) { const s = await press(key); seen.push(s.focus); steps.push({ step: key, ...s }); if (!s.inView) throw new Error(`${key}: the mark in focus is not in view: ${JSON.stringify(s)}`); }
  const last = steps[steps.length - 1];
  await shot('arrows');
  const want = ['a', 'b', 'c', 'd', 'd', 'c', 'b', 'a', 'a'];
  if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error(`order ${JSON.stringify(seen)}, wanted ${JSON.stringify(want)}`);
  if (!(last.bands > 0) || last.written !== 4) throw new Error('a highlight in focus is drawn darker, and nothing was written: ' + JSON.stringify(last));
  const atNote = steps.find((s) => s.focus === 'c');
  if (!atNote.cardFocused) throw new Error('a note typed on the page shows its container in focus: ' + JSON.stringify(atNote));
  // In a note's field the arrows move the caret: the focus stays.
  await js(`(() => { const p = window.paper.current; const f = p.findMark('b'); p.editNote(f.m, f.page); })()`);
  await pause(200);
  const typing = await js('document.activeElement && document.activeElement.tagName');
  const before = await state();
  const after = await press('Right');
  steps.push({ step: 'Right in a note', typing, before: before.focus, after: after.focus });
  if (typing !== 'TEXTAREA' || after.focus !== before.focus) throw new Error('an arrow in a note field went to another mark');
  steps.push({ step: 'ALL PASS' });
};
