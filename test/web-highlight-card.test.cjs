'use strict';

// A web page's highlights (2026-10-18): what a click lands on (page-preload's inRects, highlightAt), a selection inside a
// highlight being that highlight (holdingHighlight: never a second mark for one passage), and boxes.cjs's note chips in the
// boxes' html::after rule. Since 2026-11-11 a highlight's note is drawn in the page (test/web-notes.test.cjs) and a click on
// an answer's line opens the popup (BoxCard.jsx ThreadCard, below): the note symbol and the selection card's Save are gone.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');

const PAGE = require('../src/main/browser/page-preload.cjs');
const BOXES = require('../src/main/browser/boxes.cjs');

test('the hit test: a point inside a highlight\'s rects is on it, one outside is not; an empty rect holds nothing', () => {
  const rects = [{ left: 100, top: 50, width: 200, height: 20 }, { left: 20, top: 72, width: 120, height: 20 }];
  assert.equal(PAGE.inRects(rects, 150, 60), true, 'its first line');
  assert.equal(PAGE.inRects(rects, 30, 80), true, 'its second');
  assert.equal(PAGE.inRects(rects, 100, 50), true, 'its corner');
  assert.equal(PAGE.inRects(rects, 50, 60), false, 'left of the first line, above the second');
  assert.equal(PAGE.inRects(rects, 310, 60), false, 'past its end');
  assert.equal(PAGE.inRects(rects, 150, 71), false, 'between the lines');
  assert.equal(PAGE.inRects(rects, 310, 60, 12), true, 'within the slop given');
  assert.equal(PAGE.inRects([{ left: 10, top: 10, width: 0, height: 20 }], 10, 15), false, 'an empty box');
  assert.equal(PAGE.inRects([{ x: 0, y: 0, w: 10, h: 10 }], 5, 5), true, 'a measured rect ({ x, y, w, h }) too');
  assert.equal(PAGE.inRects(null, 5, 5), false);
});

test('highlightAt: the highlight under a point, the last painted (the one on top) where two overlap, null off them all', () => {
  const list = [
    { id: 'a', rects: [{ left: 0, top: 0, width: 100, height: 20 }] },
    { id: 'b', rects: [{ left: 50, top: 0, width: 100, height: 20 }] },
  ];
  assert.equal(PAGE.highlightAt(list, 10, 10), 'a');
  assert.equal(PAGE.highlightAt(list, 120, 10), 'b');
  assert.equal(PAGE.highlightAt(list, 75, 10), 'b', 'both: the later');
  assert.equal(PAGE.highlightAt(list, 75, 30), null);
  assert.equal(PAGE.highlightAt([], 1, 1), null);
});

// A Range as far as holdingHighlight asks of it: its boundaries as offsets into the page's text
function range(start, end) {
  return {
    start, end,
    compareBoundaryPoints(how, other) {
      const mine = how === 0 ? this.start : this.end, theirs = how === 0 ? other.start : other.end;
      return Math.sign(mine - theirs);
    },
    toString() { return 'x'.repeat(this.end - this.start); },
  };
}

test('a selection wholly inside a highlight is that highlight (its card opens, no new mark); one reaching past it is new', () => {
  const painted = new Map([['wide', range(10, 80)], ['narrow', range(20, 40)], ['other', range(100, 120)]]);
  assert.equal(PAGE.holdingHighlight(painted, range(25, 30)), 'narrow', 'inside two: the smallest');
  assert.equal(PAGE.holdingHighlight(painted, range(20, 40)), 'narrow', 'the very passage again (as the duplicates were)');
  assert.equal(PAGE.holdingHighlight(painted, range(12, 18)), 'wide');
  assert.equal(PAGE.holdingHighlight(painted, range(35, 90)), null, 'past its end');
  assert.equal(PAGE.holdingHighlight(painted, range(5, 15)), null, 'before its start');
  assert.equal(PAGE.holdingHighlight(painted, range(90, 95)), null, 'between them');
  assert.equal(PAGE.holdingHighlight(new Map(), range(1, 2)), null);
  assert.equal(PAGE.holdingHighlight(painted, null), null);
  const broken = new Map([['gone', { compareBoundaryPoints() { throw new Error('WrongDocumentError'); }, toString: () => '' }]]);
  assert.equal(PAGE.holdingHighlight(broken, range(1, 2)), null, 'another document\'s range is none');
});

test('the symbols are drawn in the boxes\' html::after rule, a blue chip with a white ring and lines; with no boxes too', () => {
  assert.equal(BOXES.boxesCss([], null, null, null, []), '');
  const css = BOXES.boxesCss([], null, null, null, [{ x: 100, y: 40, size: 15 }]);
  assert.match(css, /^html::after\{/);
  assert.match(css, /left:\d+px !important;top:\d+px !important/);
  assert.match(css, /pointer-events:none !important/, 'clicks go through it to the page');
  const svg = decodeURIComponent(css.match(/data:image\/svg\+xml,([^"]+)"/)[1]);
  assert.match(svg, new RegExp(`<circle [^>]*fill="${BOXES.NOTE_CHIP}"[^>]*stroke="#fff"`));
  assert.equal(BOXES.NOTE_CHIP, '#0070f3');
  // with a box: one rule for both, its picture as wide as both
  const both = BOXES.boxesCss([{ id: 'b', x: 0, y: 0, w: 50, h: 50 }], null, null, null, [{ x: 300, y: 10, size: 15 }]);
  const width = Number(both.match(/width:(\d+)px !important/)[1]);
  assert.ok(width >= 315, `${width}`);
  assert.equal((both.match(/html::after/g) || []).length, 1);
  // what is not a symbol is drawn as none
  assert.equal(BOXES.boxesCss([], null, null, null, [{ x: NaN, y: 0, size: 15 }, { x: 0, y: 0, size: 500 }, null]), '');
});

function loadCard() {
  const filename = path.join(__dirname, '__BoxCard-highlight.cjs');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/box-card/BoxCard.jsx')], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom', 'react-dom/client'], loader: { '.js': 'jsx', '.css': 'empty', '.woff2': 'empty', '.woff': 'empty', '.ttf': 'empty' }, logLevel: 'silent' });
  const compiled = new Module(filename, module);
  compiled.paths = module.paths;
  compiled.require = (id) => (id === 'react-dom/client' ? { createRoot: () => ({ render() {} }) } : module.require(id));
  globalThis.window = { boxCardAPI: {} };
  globalThis.document = { getElementById: () => ({}) };
  try { compiled._compile(bundled.outputFiles[0].text, filename); } finally { delete globalThis.window; delete globalThis.document; }
  return compiled.exports;
}

test('the popup (2026-11-11): the exchange in the note\'s own type, Sources always, Continue / Copy / Delete only on hover, no spinner, no rule', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const card = loadCard();
  const type = { note: "font:500 24px/1.2 'Caveat',cursive;letter-spacing:.2px;color:#1f2633", answer: "font:500 24px/1.2 'Caveat',cursive;letter-spacing:.2px;color:#1f2633", soft: "font:500 24px/1.2 'Caveat',cursive;letter-spacing:.2px;color:#8f8f8f" };
  const answer = 'It is the **oNLine System**. [see](https://example.com/a#cite=web&find=x)';
  const msg = { mode: 'thread', mark: { id: 'h1', note: '@bart what is this', quote: 'the oNLine System', asks: [{ id: 'a1', question: 'what is this', answer }] }, running: [{ askId: 'r1', markId: 'h1', question: 'and then?', activity: 'Reading' }], type, focusAsk: 'a1', maxHeight: 700 };
  const html = renderToStaticMarkup(React.createElement(card.ThreadCard, { msg }));
  assert.match(html, /font:500 24px\/1\.2 &#x27;Caveat&#x27;,cursive|font:500 24px\/1.2 'Caveat',cursive/, 'the note\'s type, not the sans');
  assert.match(html, /data-thread-ask="a1"/);
  assert.match(html, /data-acts="1"[^>]*>.*Continue in project.*Copy.*Delete/);
  assert.match(card.THREAD_CSS, /\[data-acts\]\{opacity:0/, 'hidden until the pointer is on the answer');
  assert.match(card.THREAD_CSS, /\[data-thread-ask\]:hover \[data-acts\]/);
  assert.match(html, /class="eb-wave"/, 'Bart at work: the wave');
  assert.doesNotMatch(html, /card-spin|border-radius:50%/, 'no spinner');
  assert.doesNotMatch(html, /border-top|border-bottom/, 'no horizontal rule');
  assert.match(html, /“the oNLine System”/);
  assert.equal(card.THREAD_W, require('../src/main/browser/views.cjs').THREAD_W, 'main sizes the view for the card it is');
  // looksOf: the mark's type, else as before
  assert.equal(card.looksOf(null).answer.font, '15px/1.55 var(--font-sans)');
  assert.equal(card.looksOf(type).answer.font, "500 24px/1.2 'Caveat',cursive");
});
