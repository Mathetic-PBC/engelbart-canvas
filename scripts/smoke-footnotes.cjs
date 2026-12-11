'use strict';

// npx electron scripts/smoke-footnotes.cjs
// Footnotes in the middle canvas (2026-11-30, Hudson: "add support for footnotes using cmd option f and normal md footnote
// formatting in main canvas"). The real editor in a hidden window, real keys and clicks (sendInputEvent, which reaches the
// editor's keydown as a key pressed does): ⌘⌥F at the caret writes the next number's reference and its definition at the
// end of the note, the caret in it; typing there writes the footnote; the reference is drawn as a raised number and the
// definition as a row of the footnote list; a click on the definition's number goes back after the reference, a click on
// the reference to the definition; nothing is written into a question, an answer or code; a note written elsewhere reads.
// Since 2026-12-11 (Hudson, 2026-12-04: numbers "based on the footnotes before and after"; and "pasting one document with
// footnotes into another document with footnotes … make it work"): ⌘⌥F before a footnote, a reference deleted, and a paste
// (as the note's own lines, as plain text, as a page's HTML) leave the note numbered in reading order, the paste's
// definitions brought along and nothing of the note's overwritten; a copy carries its references' definitions.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const models = require('../src/main/bart/models.cjs').normalizeModels(null);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'footnotes-smoke-'));
app.setPath('userData', scratch);
const START = ['Title', 'A claim here and more', '@chat what is it', 'bart> An answer line.', 'last words', ''].join('\n');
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
    const key = async (keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await pause(120); };
    const footKey = () => key('F', ['meta', 'alt']); // ⌘⌥F
    const type = async (text) => { for (const ch of text) { const code = ch === ' ' ? 'Space' : ch; wc.sendInputEvent({ type: 'keyDown', keyCode: code }); wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: code }); await pause(30); } await pause(); };
    const lines = async () => (await js('window.docText')).split('\n');
    const setDoc = async (ls) => { await js(`window.setDocText(${JSON.stringify(ls.join('\n'))})`); await pause(200); };
    const caretTo = async (line, a, b = a) => { await js(`(() => { document.querySelector('[data-editor]').focus(); window.editor.current.placeCaret({ line: ${line}, sel: [${a}, ${b}] }); })()`); await pause(120); };
    const caret = () => js('(() => { const c = window.editor.current.caretInfo(); return c ? [c.anchor.line, c.anchor.offset, c.focus.offset] : null; })()');
    const click = async (selector) => {
      const at = await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
      assert.ok(at, `${selector} is on the page`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await pause(250);
    };
    const look = (selector) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const s = getComputedStyle(el); return { text: el.textContent, align: s.verticalAlign, size: parseFloat(s.fontSize), color: s.color }; })()`);
    const shown = (i) => js(`document.querySelector('[data-line="${i}"] .t').textContent`);

    /* ---------------------------------------------------------------- ⌘⌥F, then typing the footnote */
    await caretTo(1, 7);
    await footKey();
    let ls = await lines();
    assert.equal(ls[1], 'A claim[^1] here and more', 'the reference is written at the caret');
    assert.deepEqual(ls.slice(4), ['last words', '', '[^1]: '], 'its definition at the end of the note, after a blank line');
    assert.deepEqual(await caret(), [6, 0, 0], 'the caret is in the definition');
    await type('First note.');
    assert.equal((await lines())[6], '[^1]: First note.', 'what is typed is the footnote');
    assert.deepEqual(await caret(), [6, 11, 11]);
    const ref = await look('[data-line="1"] sup[data-fnref="1"]');
    assert.ok(ref, 'the reference is drawn as a number');
    assert.equal(ref.text, '1'); assert.equal(ref.align, 'super', 'raised'); assert.ok(ref.size < 14, `small (${ref.size}px)`);
    assert.equal(await shown(1), 'A claim1 here and more', 'the line shows the number, not [^1]');
    const num = await look('[data-line="6"] [data-fnback="1"]');
    assert.ok(num && num.text === '1', 'the definition shows its number');
    assert.equal(num.color, 'rgb(0, 112, 243)', 'blue: it has a reference to go back to');
    assert.equal(await shown(6), 'First note.', 'and its words, without [^1]:');
    assert.equal((await look('[data-line="6"]')).size, 14, 'a size smaller than the text');
    console.log('PASS ⌘⌥F writes [^1] at the caret and [^1]: at the end, the caret in it; drawn as a raised number and a footnote row');

    /* ---------------------------------------------------------------- back and forth by clicks */
    await click('[data-line="6"] [data-fnback="1"]');
    assert.deepEqual(await caret(), [1, 11, 11], 'the number goes back to right after the reference');
    assert.ok(await js(`!!document.querySelector('[data-line="1"] sup[data-fnref="1"]')`), 'with the caret after it, the reference is still drawn');
    await type('X');
    assert.equal((await lines())[1], 'A claim[^1]X here and more', 'typing there goes after the reference');
    await key('Backspace');
    assert.equal((await lines())[1], 'A claim[^1] here and more');
    await caretTo(0, 0);
    await click('[data-line="1"] sup[data-fnref="1"]');
    assert.deepEqual(await caret(), [6, 11, 11], 'a click on the reference goes to the end of its definition');
    console.log('PASS a click on the definition\'s number goes back after the reference; a click on the reference goes to the definition');

    /* ---------------------------------------------------------------- Backspace after a reference takes it whole */
    await caretTo(1, 11);
    await key('Backspace');
    assert.equal((await lines())[1], 'A claim here and more', 'one Backspace takes the whole reference');
    assert.equal((await look('[data-line="6"] [data-fnback="1"]')).color, 'rgb(143, 143, 143)', 'a definition with no reference has a grey number');
    console.log('PASS Backspace right after a reference takes it whole; the definition left behind is grey');

    /* ---------------------------------------------------------------- the next number */
    await setDoc(['a[^1] b[^3]', '', '[^1]: x', '[^3]: y', '']);
    await caretTo(0, 11);
    await footKey();
    ls = await lines();
    assert.equal(ls[0], 'a[^1] b[^2][^3]', 'numbered in reading order: the gap closed, the new one 3 (2026-12-11)');
    assert.deepEqual(ls.slice(2), ['[^1]: x', '[^2]: y', '[^3]: ', ''], 'its definition after the others');
    assert.deepEqual(await caret(), [4, 0, 0]);
    // Enter at the end of a definition makes a plain line, not a second definition
    await type('z');
    await key('Enter');
    ls = await lines();
    assert.equal(ls[4], '[^3]: z'); assert.equal(ls[5], '', 'Enter after a definition: a plain line');
    // Backspace at the start of a definition takes its number off; its words stay
    await caretTo(3, 0);
    await key('Backspace');
    assert.equal((await lines())[3], 'y', 'Backspace at its start: the words without the number');
    assert.equal((await look('[data-line="0"] sup[data-fnref="2"]')).color, 'rgb(143, 143, 143)', 'a reference with no definition is grey');
    console.log('PASS the next number is its place; Enter after a definition and Backspace at its start');

    /* ---------------------------------------------------------------- numbered by where they stand (2026-12-11) */
    await setDoc(['First claim and second claim[^1].', '', '[^1]: Second source.']);
    await caretTo(0, 11);
    await footKey();
    ls = await lines();
    assert.deepEqual(ls, ['First claim[^1] and second claim[^2].', '', '[^1]: ', '[^2]: Second source.'], '⌘⌥F before a footnote: it is 1, the one after it 2');
    assert.deepEqual(await caret(), [2, 0, 0], 'the caret in its definition');
    await type('First source.');
    assert.equal((await lines())[2], '[^1]: First source.');
    assert.equal(await shown(0), 'First claim1 and second claim2.');
    console.log('PASS ⌘⌥F before a footnote numbers the note again in reading order');
    await setDoc(['a[^1] b[^2] c[^3] d', '', '[^1]: x', '[^2]: y', '[^3]: z']);
    await caretTo(0, 11);
    await key('Backspace');
    ls = await lines();
    assert.deepEqual(ls, ['a[^1] b c[^2] d', '', '[^1]: x', '[^2]: z', '[^3]: y'], 'a reference deleted: the one after it moves up; its definition, kept, last');
    assert.deepEqual(await caret(), [0, 7, 7], 'the caret where the reference was');
    await type('Q');
    assert.equal((await lines())[0], 'a[^1] bQ c[^2] d');
    await key('Z', ['meta']);
    await key('Z', ['meta']);
    assert.deepEqual(await lines(), ['a[^1] b[^2] c[^3] d', '', '[^1]: x', '[^2]: y', '[^3]: z'], 'one ⌘Z each: the deletion and its renumbering are one step');
    console.log('PASS a deleted reference: the note numbered again, one step of undo');

    /* ---------------------------------------------------------------- pasting a note with footnotes into another */
    const paste = async (data) => { await js(`(() => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(${JSON.stringify(data)})) dt.setData(k, v); document.querySelector('[data-editor]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`); await pause(250); };
    const clip = (kind) => js(`(() => { const dt = new DataTransfer(); document.querySelector('[data-editor]').dispatchEvent(new ClipboardEvent('${kind}', { clipboardData: dt, bubbles: true, cancelable: true })); const out = {}; for (const t of dt.types) out[t] = dt.getData(t); return out; })()`);
    const MINE = ['Mine[^1] here.', '', '', '[^1]: my source'];
    await setDoc(MINE); await caretTo(2, 0);
    await paste({ 'text/plain': 'Theirs[^1] and[^2].\n\n[^1]: their one\n[^2]: their two\n' });
    ls = await lines();
    assert.deepEqual(ls, ['Mine[^1] here.', '', 'Theirs[^2] and[^3].', '[^1]: my source', '[^2]: their one', '[^3]: their two'], 'plain text: its definitions brought along, nothing of the note overwritten, numbered by place');
    assert.deepEqual(await caret(), [2, 19, 19], 'the caret after what was pasted');
    console.log('PASS a plain-text paste with footnotes into a note with footnotes');
    await setDoc(MINE); await caretTo(0, 0);
    await paste({ 'text/plain': 'See the page[^1].\n[^1]: A source\n', 'text/html': '<p>See <a href="https://x.org/p">the page</a>[^1].</p><p>[^1]: A source</p>' });
    ls = await lines();
    assert.deepEqual(ls, ['See [the page](https://x.org/p)[^1].Mine[^2] here.', '', '', '[^1]: A source', '[^2]: my source'], 'a page\'s HTML: its link kept, its footnote first');
    console.log('PASS an HTML paste with footnotes');
    // the note's own lines (a copy across an answer carries them, application/x-engelbart-lines): read before plain text
    await setDoc(MINE); await caretTo(1, 0);
    await paste({ 'application/x-engelbart-lines': 'Own[^1] lines\n\n[^1]: own source', 'text/plain': 'ignored' });
    ls = await lines();
    assert.deepEqual(ls, ['Mine[^1] here.', 'Own[^2] lines', '', '[^1]: my source', '[^2]: own source'], 'the editor\'s own lines: the same');
    console.log('PASS a paste of the editor\'s own lines with footnotes');
    // a copy from one note pasted into another: the editor's own copy, its definitions along
    await setDoc(['Other note[^1] with a claim[^2] in it.', '', '[^1]: other one', '[^2]: the claim\'s source']);
    await caretTo(0, 14, 34);
    const copied = await clip('copy');
    assert.equal(copied['text/plain'], ' with a claim[^2] in\n\n[^2]: the claim\'s source', 'the copy carries its reference\'s definition');
    await setDoc(MINE); await caretTo(1, 0);
    await paste(copied);
    ls = await lines();
    assert.deepEqual(ls, ['Mine[^1] here.', ' with a claim[^2] in', '', '[^1]: my source', '[^2]: the claim\'s source'], 'pasted into a note with its own footnote 1: theirs 2, its definition along');
    // and pasted again: the same words are the same footnote
    await caretTo(2, 0);
    await paste(copied);
    ls = await lines();
    assert.deepEqual(ls, ['Mine[^1] here.', ' with a claim[^2] in', ' with a claim[^2] in', '[^1]: my source', '[^2]: the claim\'s source'], 'a definition the note already has is not added twice');
    // cut and pasted back somewhere else in the same note: the footnote goes with it, numbered where it lands
    await setDoc(['One[^1].', 'Two[^2].', '', '[^1]: first', '[^2]: second']);
    await caretTo(1, 0, 8);
    const cut = await clip('cut');
    await pause(200);
    ls = await lines();
    assert.deepEqual(ls, ['One[^1].', '', '', '[^1]: first', '[^2]: second'], 'cut: its reference gone, its definition kept');
    await caretTo(0, 0);
    await paste(cut);
    ls = await lines();
    assert.deepEqual(ls, ['Two[^1].One[^2].', '', '', '[^1]: second', '[^2]: first'], 'pasted before the other: it is 1 again with its own words, no copy of them');
    console.log('PASS a copy carries its definitions; pasted into another note, again, and cut and pasted back');

    /* ---------------------------------------------------------------- nowhere it does not belong */
    await setDoc(['```', 'code here', '```', '@chat a question not asked yet', '']);
    const before = await lines();
    await caretTo(1, 4); await footKey();
    assert.deepEqual(await lines(), before, 'not in code');
    await caretTo(3, 8); await footKey();
    assert.deepEqual(await lines(), before, 'not in a question');
    await setDoc(START.split('\n'));
    await js(`(() => { const t = document.querySelector('[data-line="3"] .t'), w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT), n = w.nextNode(); document.querySelector('[data-editor]').focus(); getSelection().setBaseAndExtent(n, 4, n, 4); })()`);
    await pause(120);
    await footKey();
    assert.deepEqual(await lines(), START.split('\n'), 'not in an answer');
    console.log('PASS ⌘⌥F writes nothing into code, a question or an answer');

    /* ---------------------------------------------------------------- a note written elsewhere; typed by hand */
    await setDoc(['Text[^a] more[^b].', '', '[^a]: Alpha.', '[^b]: Beta.']);
    await caretTo(1, 0);
    assert.equal(await shown(0), 'Texta moreb.', 'Obsidian\'s and GitHub\'s syntax reads: references by their labels');
    assert.equal(await shown(2), 'Alpha.'); assert.equal(await shown(3), 'Beta.');
    await click('[data-line="0"] sup[data-fnref="b"]');
    assert.deepEqual(await caret(), [3, 5, 5], 'a click on b goes to b');
    await setDoc(['words', '']);
    await caretTo(0, 5);
    await type('[^1]');
    assert.equal((await lines())[0], 'words[^1]', 'a reference typed by hand');
    await caretTo(1, 0);
    assert.ok(await js(`!!document.querySelector('[data-line="0"] sup[data-fnref="1"]')`), 'is drawn as one');
    await type('[^1]: by hand');
    assert.equal((await lines())[1], '[^1]: by hand', 'a definition typed by hand');
    await caretTo(0, 0);
    assert.equal(await shown(1), 'by hand', 'is drawn as one');
    console.log('PASS a note in Markdown\'s footnote syntax reads; references and definitions typed by hand are drawn');
    console.log('footnotes smoke: ok');
    app.exit(0);
  } catch (error) { console.error(error && error.stack ? error.stack : error); console.log('footnotes smoke: FAILED'); app.exit(1); }
});
app.on('quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
