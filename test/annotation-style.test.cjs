'use strict';

// How annotations look, and which look a source's new ones get (2026-11-11): src/shared/annotation-style.cjs and
// src/main/store/annotation-settings.cjs. Hudson: "change the color AND font of my annotations for that paper, and then
// that should basically change the default to last used. it should not retroactively change tho"; "it needs to detect
// the background color … dark mode (white annotations) or light mode default (black annotations)".

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const style = require('../src/shared/annotation-style.cjs');
const settings = require('../src/main/store/annotation-settings.cjs');

const home = () => ({ dataRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'annotation-settings-')) });
const ACADEMIC = style.PRESETS.find((p) => p.id === 'academic').style, LIGHT = style.PRESETS.find((p) => p.id === 'light').style;

test('three presets: paper (handwriting over a blue marker, as marks always were), academic (Times over a flat yellow band), light (grey sans over an underline)', () => {
  assert.deepEqual(style.PRESETS.map((p) => p.id), ['paper', 'academic', 'light']);
  assert.deepEqual(style.PRESETS[0].style, { font: 'hand', ink: 'auto', highlight: 'blue', highlightStyle: 'marker' });
  assert.deepEqual(style.LEGACY_PDF, style.PRESETS[0].style, 'a pdf mark from before styles is drawn as the Paper preset');
  assert.match(style.noteType(ACADEMIC), /Times New Roman/);
  assert.equal(style.highlightPaint(ACADEMIC).kind, 'flat');
  assert.match(style.noteType(LIGHT), /font-sans/);
  assert.deepEqual([style.highlightPaint(LIGHT).kind, style.highlightPaint(LIGHT).fill], ['underline', 0], 'nothing over the words');
  for (const preset of style.PRESETS) assert.equal(style.presetOf(preset.style), preset.id);
  assert.equal(style.presetOf({ ...ACADEMIC, ink: 'red' }), null, 'a mix of its own is no preset');
});

test('a style is four known ids or nothing; a mark keeps its own and one without is drawn as marks were', () => {
  assert.deepEqual(style.cleanStyle({ ...ACADEMIC, extra: 1 }), ACADEMIC, 'only its four parts');
  for (const bad of [null, 'paper', [], {}, { ...ACADEMIC, font: 'comic' }, { ...ACADEMIC, highlightStyle: 'wavy' }, { font: 'hand' }]) assert.equal(style.cleanStyle(bad), null);
  assert.deepEqual(style.styleOfMark({ id: 'm', style: LIGHT }), LIGHT);
  assert.deepEqual(style.styleOfMark({ id: 'm' }), style.LEGACY_PDF);
  assert.deepEqual(style.styleOfMark({ id: 'm', style: { font: 'nope' } }, style.LEGACY_WEB), style.LEGACY_WEB, 'a style that is none is not read');
});

test('the ground decides the ink: dark ink on a light page, light ink on a dark one, for every ink', () => {
  assert.equal(style.groundOf([255, 255, 255]), 'light');
  assert.equal(style.groundOf([250, 244, 228]), 'light', 'a sepia page');
  assert.equal(style.groundOf([18, 18, 23]), 'dark');
  assert.equal(style.groundOf([40, 44, 52]), 'dark', 'a dark theme\'s grey');
  assert.equal(style.groundOf(null), 'light', 'unknown is paper');
  assert.equal(style.inkColor({ ink: 'auto' }, 'light'), '#1f2633');
  assert.equal(style.inkColor({ ink: 'auto' }, 'dark'), '#f2f2f2');
  const lum = (hex) => { const c = style.parseColor(hex); return style.groundOf(c) === 'dark' ? 0 : 1; };
  for (const ink of style.INKS) {
    assert.notEqual(ink.light, ink.dark, `${ink.id} has an ink for each ground`);
    if (ink.id !== 'grey') assert.equal(lum(ink.light), 0, `${ink.id} on white is a dark ink`);
  }
  assert.match(style.noteType(ACADEMIC, 'dark'), /color:#f2f2f2/);
  // A band is never so strong on a dark page that light words are lost on it.
  for (const preset of style.PRESETS) assert.ok(style.highlightPaint(preset.style, 'dark').fill <= 0.42);
  assert.ok(style.highlightPaint(style.PRESETS[0].style, 'dark').fill > style.highlightPaint(style.PRESETS[0].style, 'light').fill, 'but stronger than on white, to be seen at all');
});

test('a colour as a page gives it: rgb(), rgba(), hex, transparent', () => {
  assert.deepEqual(style.parseColor('rgb(18, 18, 23)'), [18, 18, 23, 1]);
  assert.deepEqual(style.parseColor('rgba(0, 0, 0, 0)'), [0, 0, 0, 0]);
  assert.deepEqual(style.parseColor('rgb(18 18 23 / 50%)'), [18, 18, 23, 0.5]);
  assert.deepEqual(style.parseColor('#fff'), [255, 255, 255, 1]);
  assert.deepEqual(style.parseColor('#101418'), [16, 20, 24, 1]);
  assert.deepEqual(style.parseColor('transparent'), [0, 0, 0, 0]);
  assert.equal(style.parseColor('color(display-p3 1 1 1)'), null);
});

test('a source with no style of its own gets the default; a pick is the source\'s and the default from then on', () => {
  const ctx = home();
  const paper = { url: 'https://arxiv.org/abs/2603.19504' }, other = { url: 'https://example.com/essay' };
  assert.deepEqual(settings.get(ctx, paper), { style: style.DEFAULT_STYLE, own: false, sectionsHidden: false, curiusOff: false });
  assert.deepEqual(settings.setStyle(ctx, paper, ACADEMIC), { style: ACADEMIC, own: true, sectionsHidden: false, curiusOff: false });
  assert.deepEqual(settings.get(ctx, other), { style: ACADEMIC, own: false, sectionsHidden: false, curiusOff: false }, 'the default is the style picked last');
  settings.setStyle(ctx, other, LIGHT);
  assert.deepEqual(settings.get(ctx, paper).style, ACADEMIC, 'the paper keeps its own');
  assert.deepEqual(settings.get(ctx, { url: 'https://example.com/never-seen' }).style, LIGHT);
  assert.equal(settings.setStyle(ctx, paper, { font: 'comic' }), null, 'a style that is none changes nothing');
  assert.deepEqual(settings.get(ctx, paper).style, ACADEMIC);
});

test('a source is found by its address however it is spelled, and by its row once the library holds it', () => {
  const ctx = home(), row = '0b9c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f';
  settings.setStyle(ctx, { url: 'https://www.arxiv.org/abs/2603.19504/?utm_source=x#find=a' }, ACADEMIC);
  assert.equal(settings.get(ctx, { url: 'http://arxiv.org/abs/2603.19504' }).own, true, 'www., the scheme, a trailing slash, tracking and the fragment are not the address');
  // Saved to the library later: its row answers through the address it was set under.
  assert.deepEqual(settings.get(ctx, { rowId: row, url: 'https://arxiv.org/abs/2603.19504' }), { style: ACADEMIC, own: true, sectionsHidden: false, curiusOff: false });
  settings.setStyle(ctx, { rowId: row, url: 'https://arxiv.org/abs/2603.19504' }, LIGHT);
  assert.deepEqual(settings.get(ctx, { rowId: row }).style, LIGHT, 'written under the row, which is read first');
  assert.deepEqual(settings.keysOf({ rowId: 'not-a-row', url: '' }), []);
  // A local preview's address changes from run to run: it is never kept.
  assert.deepEqual(settings.keysOf({ url: 'http://localhost:5173/' }), []);
  assert.equal(settings.setSectionsHidden(ctx, { url: 'http://localhost:5173/' }, true), null);
});

test('hiding a source\'s suggested sections is kept with it and leaves its style, and the default, alone', () => {
  const ctx = home(), paper = { url: 'https://arxiv.org/abs/2603.19504' };
  assert.deepEqual(settings.setSectionsHidden(ctx, paper, true), { style: style.DEFAULT_STYLE, own: false, sectionsHidden: true, curiusOff: false });
  settings.setStyle(ctx, paper, ACADEMIC);
  assert.deepEqual(settings.get(ctx, paper), { style: ACADEMIC, own: true, sectionsHidden: true, curiusOff: false });
  assert.equal(settings.setSectionsHidden(ctx, paper, false).sectionsHidden, false);
  assert.equal(settings.get(ctx, { url: 'https://example.com' }).sectionsHidden, false, 'another source\'s show');
  // The file is the one place: <data root>/annotations/settings.json, readable by hand.
  const held = JSON.parse(fs.readFileSync(path.join(ctx.dataRoot, 'annotations', 'settings.json'), 'utf8'));
  assert.deepEqual(held.default, ACADEMIC);
  assert.deepEqual(Object.keys(held.sources), ['url:arxiv.org/abs/2603.19504'], 'by its address as ink is filed (shared/address-key.cjs)');
});
