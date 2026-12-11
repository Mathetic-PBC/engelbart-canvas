'use strict';

// npx electron scripts/smoke-numbering.cjs            (NUMBERING_OBSERVE=1: print what is drawn and written, assert nothing)
// Numbered rows nested (2026-11-30, Hudson: "Fix the numbers in Engelbart. Children of a parent number should be a, and
// then a child of that should be i. It should not go 1 and then 2 is the child."). The real editor in a hidden window,
// real keys: `1. ` typed, Enter, Tab and Shift+Tab through three levels, `1. ` typed under an indented paragraph and
// under a nested bullet, Enter in the middle of a nested row, and files opened with nested ordered lists as Engelbart
// writes them (two spaces a step) and as CommonMark writes them (three), a lazy `1. 1. 1.` list, a list started at 3, and
// letters typed as text. What a row draws is read from the page; what it writes from the document.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const models = require('../src/main/bart/models.cjs').normalizeModels(null);
const OBSERVE = !!process.env.NUMBERING_OBSERVE;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'numbering-smoke-'));
app.setPath('userData', scratch);
const bundle = buildSync({
  stdin: { resolveDir: path.join(__dirname, '..'), loader: 'jsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import DocEditor from './src/renderer/workspace/DocEditor.jsx';
    function Fixture() {
      const [text, change] = React.useState('');
      const ref = React.useRef();
      window.docText = text; window.editor = ref; window.setDocText = change;
      return <div style={{ width: 520 }}><DocEditor ref={ref} docKey="test" text={text} onChange={change}
        models={JSON.parse(${JSON.stringify(JSON.stringify(models))})} images={{}} onAsk={() => {}} /></div>;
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
    const setDoc = async (ls) => { await js(`window.setDocText(${JSON.stringify(ls.join('\n'))})`); await pause(200); };
    const caretTo = async (line, a, b = a) => { await js(`(() => { document.querySelector('[data-editor]').focus(); window.editor.current.placeCaret({ line: ${line}, sel: [${a}, ${b}] }); })()`); await pause(120); };
    const caret = () => js('(() => { const c = window.editor.current.caretInfo(); return c ? [c.anchor.line, c.anchor.offset, c.focus.offset] : null; })()');
    // What each line draws in front of its text (a list row's mark), '' for a line that draws none.
    const marks = () => js(`[...document.querySelectorAll('[data-editor] [data-line]')].map((d) => { const m = d.querySelector(':scope > span[contenteditable="false"]'); return m ? m.textContent : ''; })`);
    const look = async (what) => { const ls = await lines(), ms = await marks(); console.log(`-- ${what}`); ls.forEach((l, i) => console.log(`   ${JSON.stringify(l).padEnd(34)} draws ${JSON.stringify(ms[i] ?? '')}`)); return { ls, ms }; };
    const expect = (actual, wanted, message) => { if (!OBSERVE) assert.deepEqual(actual, wanted, message); };

    /* ---------------------------------------------------------------- typed: Enter, Tab, Shift+Tab through three levels */
    await setDoc(['']);
    await caretTo(0, 0);
    await type('1. first');
    await key('Enter');
    await key('Tab');
    let seen = await look('1. first, Enter, Tab');
    expect(seen.ls, ['1. first', '  1. '], 'Tab on the row Enter made: the child starts its own count, written 1.');
    expect(seen.ms, ['1.', 'a.'], 'and draws a.');
    await type('child one');
    await key('Enter'); await type('child two');
    await key('Enter'); await key('Tab'); await type('grand one');
    await key('Enter'); await type('grand two');
    await key('Enter'); await key('Tab', ['shift']); await type('child three');
    await key('Enter'); await key('Tab', ['shift']); await type('second');
    seen = await look('three levels typed');
    expect(seen.ls, ['1. first', '  1. child one', '  2. child two', '    1. grand one', '    2. grand two', '  3. child three', '2. second'], 'each level counts its own rows; Shift+Tab continues the count it returns to');
    expect(seen.ms, ['1.', 'a.', 'b.', 'i.', 'ii.', 'c.', '2.'], '1. a. i., the parent count going on after its children');
    // a fourth level comes round to numbers again
    await caretTo(4, 'grand two'.length);
    await key('Enter'); await key('Tab'); await type('deeper');
    seen = await look('a fourth level');
    expect(seen.ls[5], '      1. deeper');
    expect(seen.ms[5], '1.', 'the fourth level is numbers again');
    if (!OBSERVE) console.log('PASS typed: 1. a. i. and 1. again; children restart, the parent goes on after them');

    /* ---------------------------------------------------------------- Enter in the middle of a nested row */
    await setDoc(['1. top', '  1. alpha beta', '  2. gamma', '2. next']);
    await caretTo(1, 'alpha'.length);
    await key('Enter');
    seen = await look('Enter in the middle of a.');
    expect(seen.ls, ['1. top', '  1. alpha', '  2.  beta', '  3. gamma', '2. next'], 'the split row is the next child, and the row after it is written as it is drawn');
    expect(seen.ms, ['1.', 'a.', 'b.', 'c.', '2.']);
    expect(await caret(), [2, 0, 0]);
    if (!OBSERVE) console.log('PASS Enter in a nested row makes the next letter');

    /* ---------------------------------------------------------------- 1. typed under an indented paragraph, under a nested bullet */
    await setDoc(['1. top', '  set in words']);
    await caretTo(1, 'set in words'.length);
    await key('Enter'); await type('1. typed');
    seen = await look('1. typed on the line under an indented paragraph');
    expect(seen.ls, ['1. top', '  set in words', '  1. typed']);
    expect(seen.ms, ['1.', '', 'a.'], 'a row set in under a numbered row is its child');
    await setDoc(['- bullet', '  - sub bullet']);
    await caretTo(1, 'sub bullet'.length);
    await key('Enter'); await type('1. typed');
    seen = await look('1. typed into the row Enter made under a nested bullet');
    expect(seen.ls, ['- bullet', '  - sub bullet', '  1. typed']);
    expect(seen.ms, ['•', '•', '1.'], 'a numbered row under bullets is the first level of numbering');
    await key('Enter'); await key('Tab'); await type('under it');
    seen = await look('and a child of that');
    expect(seen.ms.slice(2), ['1.', 'a.']);
    if (!OBSERVE) console.log('PASS 1. typed under an indented paragraph is a child (a.); under bullets it is 1.');

    /* ---------------------------------------------------------------- files opened */
    const opened = async (ls, wanted, what) => { await setDoc(ls); await caretTo(ls.length - 1, 0); seen = await look(what); expect(seen.ls, ls, `${what}: opening it writes nothing`); expect(seen.ms, wanted, what); };
    await opened(['1. x', '2. y', '  3. z', '  4. w', '5. v', ''], ['1.', '2.', 'a.', 'b.', '3.', ''], 'the file the bug wrote (Welcome!.md in a test copy)');
    await opened(['1. one', '   1. sub a', '   2. sub b', '      1. deep', '2. two', ''], ['1.', 'a.', 'b.', 'i.', '2.', ''], 'CommonMark nesting, three spaces');
    await opened(['1. one', '1. two', '1. three', ''], ['1.', '2.', '3.', ''], 'a lazy list counts by position, as Markdown does');
    await opened(['Intro', '3. three', '4. four', '', 'words', '1) new', '2) list', ''], ['', '3.', '4.', '', '', '1)', '2)', ''], 'a list keeps the number it starts at and its delimiter');
    await opened(['1. one', '  a. typed letter', 'a. at the margin', ''], ['1.', '', '', ''], 'letters typed are text, drawn as typed');
    if (!OBSERVE) console.log('PASS files open drawn by their nesting; nothing is written on opening');

    console.log(OBSERVE ? 'numbering smoke: observed' : 'numbering smoke: ok');
    app.exit(0);
  } catch (error) { console.error(error && error.stack ? error.stack : error); console.log('numbering smoke: FAILED'); app.exit(1); }
});
app.on('quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
