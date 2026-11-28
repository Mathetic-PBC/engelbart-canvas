'use strict';

// npx electron scripts/probe-paper-steps.cjs fixtures/hypocompass.pdf <out-dir> scripts/steps-paper-text.cjs
// A page's text layer after it was made off the page and put in at once (2026-11-22, the scroll-lag round): its words lie
// over the printed ones (the layer as wide as the page, each run scaled to its printed width), a find counts them, and a
// drag across a line, kept with Enter, is a highlight with that line's words. Throws on the first that is not so.
module.exports = async ({ js, pause, until, shot, steps, wc }) => {
  const layer = await js(`(() => {
    const tl = document.querySelector('[data-text-layer="1"]'), page = document.querySelector('[data-page="1"] canvas');
    const a = tl.getBoundingClientRect(), b = page.getBoundingClientRect();
    const spans = [...tl.querySelectorAll('span')].filter((s) => s.textContent.trim().length > 3);
    return { spans: spans.length, scaled: spans.filter((s) => s.style.getPropertyValue('--scale-x')).length, end: !!tl.querySelector('.endOfContent'),
      rotation: tl.getAttribute('data-main-rotation'), minFont: tl.style.getPropertyValue('--min-font-size'), widthGap: Math.round(Math.abs(a.width - b.width)), leftGap: Math.round(Math.abs(a.left - b.left)) };
  })()`);
  steps.push({ step: 'layer', ...layer });
  if (!(layer.spans > 20 && layer.scaled > layer.spans * 0.8 && layer.end && layer.rotation === '0' && layer.minFont && layer.widthGap <= 1 && layer.leftGap <= 1)) throw new Error('text layer not as before: ' + JSON.stringify(layer));
  const found = await js('window.paper.current.find("the", 0, { scroll: false })');
  steps.push({ step: 'find the', ...found });
  if (!(found.matches > 0)) throw new Error('find found nothing');
  await js('window.paper.current.find("", 0)');
  // A drag over the first long run of page 1, from its first letter to its last.
  const run = await js(`(() => {
    const s = [...document.querySelectorAll('[data-text-layer="1"] span')].find((x) => x.textContent.trim().length > 25 && x.getBoundingClientRect().top > 80);
    const r = s.getBoundingClientRect();
    return { text: s.textContent, x0: Math.round(r.left + 2), x1: Math.round(r.right - 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  wc.sendInputEvent({ type: 'mouseDown', x: run.x0, y: run.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 8; i += 1) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(run.x0 + ((run.x1 - run.x0) * i) / 8), y: run.y, button: 'left', modifiers: ['leftButtonDown'] }); await pause(20); }
  wc.sendInputEvent({ type: 'mouseUp', x: run.x1, y: run.y, button: 'left', clickCount: 1 });
  await pause(200);
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode: 'Return' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  const saved = await until(() => js('window.saved && window.saved["1"] && window.saved["1"][0]'), 'the highlight saved');
  await shot('highlight');
  steps.push({ step: 'highlight', run: run.text, kept: saved.text, rects: (saved.rects || []).length });
  const words = (t) => String(t).replace(/\s+/g, ' ').trim();
  if (!words(run.text).includes(words(saved.text)) || words(saved.text).length < words(run.text).length * 0.8) throw new Error(`highlight is not the run dragged over: ${JSON.stringify({ run: run.text, kept: saved.text })}`);
  steps.push({ step: 'ALL PASS' });
};
