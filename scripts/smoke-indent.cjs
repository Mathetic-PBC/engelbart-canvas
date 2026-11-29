'use strict';

// npx electron scripts/smoke-indent.cjs
// Tab sets a paragraph in (2026-11-21, Hudson: "add support for indentation like hitting tab"). The real editor in a
// hidden window, real keys: Tab and Shift+Tab on a paragraph wherever the caret is in it, typing in one set in, Enter
// (continued at its depth; an empty one steps back), Backspace at its start, two spaces typed at a line's start, a click
// into one not being edited, a wrapped one (its first line set in, the rest at the margin: 2026-11-22, as Google Docs
// does), a bullet as before, and an @bart typed or pasted on a line Enter continued set in (2026-11-28: the question
// drops the steps and is asked as one at the margin is).
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const models = require('../src/main/bart/models.cjs').normalizeModels(null);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'indent-smoke-'));
app.setPath('userData', scratch);
const LONG = 'a long paragraph that has to wrap over more than one line of the column it is drawn in so that the second line of it can be measured against the first one';
const START = ['Title line', '- bullet row', 'plain words here', 'another line', LONG, ''].join('\n');
const bundle = buildSync({
  stdin: { resolveDir: path.join(__dirname, '..'), loader: 'jsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import DocEditor from './src/renderer/workspace/DocEditor.jsx';
    function Fixture() {
      const [text, change] = React.useState(${JSON.stringify(START)});
      const ref = React.useRef();
      window.docText = text; window.editor = ref; window.setDocText = change;
      return <div style={{ width: 520 }}><DocEditor ref={ref} docKey="test" text={text} onChange={change}
        models={JSON.parse(${JSON.stringify(JSON.stringify(models))})} images={{}} onAsk={(ask) => { (window.asks = window.asks || []).push(ask); }} /></div>;
    }
    createRoot(document.getElementById('root')).render(<Fixture />);
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
});
fs.writeFileSync(path.join(scratch, 'fixture.js'), bundle.outputFiles[0].text);
fs.writeFileSync(path.join(scratch, 'fixture.html'), `<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"></head><body style="margin:0"><div id="root"></div><script src="fixture.js"></script></body></html>`);
const pause = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 900, height: 800, webPreferences: { backgroundThrottling: false } });
    win.webContents.on('console-message', (event) => console.log(event.message));
    win.setFocusable(false);
    await win.loadFile(path.join(scratch, 'fixture.html'));
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code, true);
    await pause(250);
    const key = async (keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await pause(); };
    const type = async (text) => { for (const ch of text) { const code = ch === ' ' ? 'Space' : ch; wc.sendInputEvent({ type: 'keyDown', keyCode: code }); wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: code }); await pause(30); } await pause(); };
    const lines = async () => (await js('window.docText')).split('\n');
    const caretTo = async (line, a, b = a) => { await js(`(() => { document.querySelector('[data-editor]').focus(); window.editor.current.placeCaret({ line: ${line}, sel: [${a}, ${b}] }); })()`); await pause(120); };
    const caret = () => js('(() => { const c = window.editor.current.caretInfo(); return c ? [c.anchor.line, c.anchor.offset, c.focus.offset] : null; })()');
    // a row's box and where its text starts and what it shows
    const row = (i) => js(`(() => { const d = document.querySelector('[data-line="${i}"]'), t = d.querySelector('.t'), r = document.createRange(); r.selectNodeContents(t); const rects = [...r.getClientRects()].filter((x) => x.width > 0); return { raw: d.dataset.raw, shown: t.textContent, pad: parseFloat(getComputedStyle(d).textIndent) || 0, padLeft: parseFloat(getComputedStyle(d).paddingLeft) || 0, left: Math.round(d.getBoundingClientRect().left), lefts: [...new Set(rects.map((x) => Math.round(x.left)))], tops: [...new Set(rects.map((x) => Math.round(x.top)))].length }; })()`);

    /* ---------------------------------------------------------------- Tab, Shift+Tab */
    await caretTo(2, 5);
    await key('Tab');
    assert.equal((await lines())[2], '  plain words here', 'Tab in the middle of a paragraph sets the paragraph in a step');
    let r = await row(2);
    assert.equal(r.shown, 'plain words here', 'the steps are not on the page');
    assert.equal(r.pad, 24, 'a step is 24px, of its first line');
    assert.equal(r.padLeft, 0, 'the paragraph itself stays at the margin');
    assert.deepEqual(await caret(), [2, 5, 5], 'the caret is on the character it was on');
    const bulletText = await js(`Math.round(document.querySelector('[data-line="1"] .t').getBoundingClientRect().left)`);
    assert.equal(r.lefts[0], bulletText, 'one step in stands under the words of the bullet above');
    await type('X');
    assert.equal((await lines())[2], '  plainX words here', 'typing in it keeps it set in');
    assert.deepEqual(await caret(), [2, 6, 6]);
    await key('Tab');
    assert.equal((await lines())[2], '    plainX words here');
    assert.equal((await row(2)).pad, 48);
    await key('Tab', ['shift']);
    assert.equal((await lines())[2], '  plainX words here', 'Shift+Tab takes a step off');
    assert.deepEqual(await caret(), [2, 6, 6]);
    // a selection in the line stays on its characters
    await caretTo(2, 0, 6);
    await key('Tab');
    assert.equal((await lines())[2], '    plainX words here');
    assert.deepEqual(await caret(), [2, 0, 6], 'the selection is kept');
    await key('Tab', ['shift']); await key('Tab', ['shift']); await key('Tab', ['shift']);
    assert.equal((await lines())[2], 'plainX words here', 'Shift+Tab past the margin does nothing');
    assert.equal((await row(2)).pad, 0);
    console.log('PASS Tab and Shift+Tab set a paragraph in and out; the caret and the selection stay on their characters');

    /* ---------------------------------------------------------------- nine Tabs: eight steps */
    await caretTo(3, 2);
    for (let n = 0; n < 9; n += 1) await key('Tab');
    assert.equal((await lines())[3], `${' '.repeat(16)}another line`, 'eight steps at most');
    for (let n = 0; n < 7; n += 1) await key('Tab', ['shift']);
    assert.equal((await lines())[3], '  another line');

    /* ---------------------------------------------------------------- Enter, Backspace */
    await caretTo(3, 'another line'.length);
    await key('Enter');
    assert.equal((await lines())[4], '  ', 'Enter at the end: the next line is set in the same');
    assert.deepEqual(await caret(), [4, 0, 0]);
    await type('next');
    assert.equal((await lines())[4], '  next');
    await caretTo(4, 2);
    await key('Enter');
    assert.deepEqual((await lines()).slice(4, 6), ['  ne', '  xt'], 'Enter in the middle splits it, both halves set in');
    await caretTo(5, 0);
    await key('Backspace');
    assert.equal((await lines())[5], 'xt', 'Backspace at its start takes the step off');
    assert.deepEqual(await caret(), [5, 0, 0]);
    await key('Backspace');
    assert.deepEqual((await lines()).slice(4, 6), ['  next', LONG], 'and once more joins it to the line above, which stays set in');
    assert.deepEqual(await caret(), [4, 2, 2]);
    await caretTo(4, 4);
    await key('Enter');
    assert.equal((await lines())[5], '  ');
    await key('Enter');
    assert.equal((await lines())[5], '', 'Enter on an empty one steps back out');
    assert.deepEqual(await caret(), [5, 0, 0]);
    console.log('PASS Enter continues it at its depth, an empty one steps out; Backspace at its start takes a step off');

    /* ---------------------------------------------------------------- two spaces typed at a line's start */
    await type('  ');
    assert.equal((await lines())[5], '  ', 'two spaces at the start of a line set it in');
    assert.deepEqual(await caret(), [5, 0, 0], 'the caret is at the start of its text');
    await type('typed');
    assert.equal((await lines())[5], '  typed');
    assert.equal((await row(5)).pad, 24);
    console.log('PASS two spaces typed at the start of a line set it in');

    /* ---------------------------------------------------------------- a wrapped one; a click into one not edited */
    const longAt = (await lines()).indexOf(LONG);
    await caretTo(longAt, 10);
    await key('Tab'); await key('Tab');
    r = await row(longAt);
    assert.equal(r.raw, `    ${LONG}`);
    assert.ok(r.tops > 1, 'the paragraph wraps');
    assert.equal(r.lefts[0], r.left + 48, `its first line starts two steps in (${r.lefts} from ${r.left})`);
    assert.equal(Math.min(...r.lefts), r.left, 'the lines it wraps onto start at the margin');
    await caretTo(0, 0); // edit another line: the long one is drawn, not edited
    r = await row(longAt);
    assert.equal(r.shown, LONG); assert.equal(r.pad, 48);
    assert.equal(r.lefts[0], r.left + 48, 'drawn, its first line is still two steps in');
    assert.equal(Math.min(...r.lefts), r.left, 'and the rest at the margin');
    const at = await js(`(() => { const t = document.querySelector('[data-line="${longAt}"] .t'), w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT), n = w.nextNode(), g = document.createRange(); g.setStart(n, 7); g.setEnd(n, 8); const b = g.getBoundingClientRect(); return { x: Math.round(b.left + 1), y: Math.round(b.top + b.height / 2) }; })()`);
    wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await pause(200);
    assert.deepEqual(await caret(), [longAt, 7, 7], 'a click lands on the character clicked');
    await type('Z');
    assert.equal((await lines())[longAt], `    ${LONG.slice(0, 7)}Z${LONG.slice(7)}`);
    console.log('PASS a wrapped paragraph has its first line set in and the rest at the margin, and a click into it lands on the character clicked');

    /* ---------------------------------------------------------------- a bullet, as before */
    await caretTo(1, 3);
    await key('Tab');
    assert.equal((await lines())[1], '- bullet row', 'a first bullet has no row to go under: Tab leaves it');
    await caretTo(1, 'bullet row'.length);
    await key('Enter'); await type('child');
    await key('Tab');
    assert.deepEqual((await lines()).slice(1, 3), ['- bullet row', '  - child'], 'a bullet under a bullet nests, as it did');
    await key('Tab', ['shift']);
    assert.equal((await lines())[2], '- child');
    console.log('PASS bullets nest as before');

    /* ---------------------------------------------------------------- an empty line keeps no indent the caret did not give it (2026-11-22) */
    const typedAt = (await lines()).indexOf('  typed');
    await caretTo(typedAt, 'typed'.length);
    await key('Enter');
    assert.equal((await lines())[typedAt + 1], '  ', 'Enter from a line set in: the new line is set in');
    await caretTo(0, 0); // the caret goes elsewhere, nothing typed
    await pause(200);
    assert.equal((await lines())[typedAt + 1], '', 'left empty, it is a plain empty line again');
    // one left set in before (a note written earlier): gone to with the caret, it is plain
    await js(`window.setDocText(window.docText.split('\\n').map((l, i) => (i === ${typedAt + 1} ? '    ' : l)).join('\\n'))`);
    await pause(200);
    assert.equal((await lines())[typedAt + 1], '    ');
    await caretTo(typedAt + 1, 0);
    await pause(200);
    assert.equal((await lines())[typedAt + 1], '', 'an empty line that was set in is plain once the caret is put on it');
    await type('plain');
    assert.equal((await lines())[typedAt + 1], 'plain', 'and what is typed there starts at the margin');
    console.log('PASS an empty line keeps its indent only when Enter or Tab put the caret on it');
    /* ---------------------------------------------------------------- an @bart on a line set in (2026-11-28) */
    // Hudson: "Bart should not auto-indent, or if I type Bart, it should like remove the auto-indentation."
    const setDoc = async (ls) => { await js(`window.setDocText(${JSON.stringify(ls.join('\n'))})`); await pause(200); };
    const PARA = 'an indented paragraph';
    await setDoc([`  ${PARA}`, 'after']);
    await caretTo(0, PARA.length);
    await key('Enter');
    assert.equal((await lines())[1], '  ', 'Enter from the paragraph continues its indent');
    await type('@bar');
    assert.equal((await lines())[1], '  @bar', 'not yet a question: still set in');
    await type('t synonym');
    assert.equal((await lines())[1], '@bart synonym', 'typed @bart on the continued indent: stored without the steps');
    assert.deepEqual(await caret(), [1, '@bart synonym'.length, '@bart synonym'.length], 'the caret stays at the end of what was typed');
    r = await row(1);
    assert.equal(r.pad, 0, 'drawn at the margin, with no first-line indent');
    assert.equal((await lines())[0], `  ${PARA}`, 'the paragraph above keeps its indent');
    await js('window.asks = []');
    await key('Escape'); await caretTo(1, '@bart synonym'.length);
    await key('Enter');
    await pause(200);
    const asked = await js('JSON.stringify((window.asks || []).map((a) => ({ text: a.text, agent: a.agent })))');
    // the same words typed on a line never set in, for what an un-indented @bart line is asked as
    await setDoc(['plain', '']);
    await js('window.asks = []');
    await caretTo(1, 0); await type('@bart synonym'); await key('Escape'); await caretTo(1, '@bart synonym'.length); await key('Enter'); await pause(200);
    const plainAsked = await js('JSON.stringify((window.asks || []).map((a) => ({ text: a.text, agent: a.agent })))');
    assert.equal(JSON.parse(asked).length, 1, 'Enter asks it');
    assert.deepEqual(JSON.parse(asked), JSON.parse(plainAsked), `asked as an un-indented @bart line is (${plainAsked})`);
    console.log('PASS @bart typed on a continued indent drops the indent, is drawn at the margin and is asked');

    // the same typed as @chat, and picked from nothing but keys: one more trigger
    await setDoc([`  ${PARA}`, '']);
    await caretTo(0, PARA.length);
    await key('Enter');
    await type('@chat why');
    assert.equal((await lines())[1], '@chat why', '@chat drops the indent too');

    // pasted: one line, and several lines (a question is one line), onto a line Enter continued set in
    const paste = (text) => js(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('[data-editor]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
    await setDoc([`  ${PARA}`, '']);
    await caretTo(0, PARA.length);
    await key('Enter');
    assert.equal((await lines())[1], '  ');
    await paste('@bart pasted question'); await pause(200);
    assert.equal((await lines())[1], '@bart pasted question', 'a pasted @bart line drops the indent');
    assert.deepEqual(await caret(), [1, '@bart pasted question'.length, '@bart pasted question'.length]);
    assert.equal((await row(1)).pad, 0);
    await setDoc([`  ${PARA}`, '']);
    await caretTo(0, PARA.length);
    await key('Enter');
    await paste('@bart first line\nsecond line'); await pause(200);
    assert.deepEqual((await lines()).slice(1), ['@bart first line second line', ''], 'several pasted lines starting with @bart join into one question at the margin, as on an empty line');
    // pasted text that does not ask keeps the indent
    await setDoc([`  ${PARA}`, '']);
    await caretTo(0, PARA.length);
    await key('Enter');
    await paste('plain words'); await pause(200);
    assert.equal((await lines())[1], '  plain words', 'pasted words that do not ask stay set in');
    console.log('PASS @chat typed, and @bart pasted (one line or several), drop the indent; other pastes keep it');
    console.log('indent smoke: ok');
    app.exit(0);
  } catch (error) { console.error(error && error.stack ? error.stack : error); console.log('indent smoke: FAILED'); app.exit(1); }
});
app.on('quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
