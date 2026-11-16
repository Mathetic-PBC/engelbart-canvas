'use strict';

// npm run build && npx electron scripts/smoke-answer-select.cjs
// Runs the real app, hidden, against disposable data and the fake @bart, and selects an @bart exchange with the mouse
// (2026-11-16, Hudson: "fix copying of @bart messages they dont work"). A question once asked and each line of its
// answer cannot be typed in, and the browser keeps a selection begun in such a line inside it: a drag down an answer
// took one paragraph. DocEditor's lockedDrag does that drag itself. Here: a drag from a question into its answer, down
// an answer, from one exchange into the next, upwards, and past the pane's bottom edge (the pane scrolls); a press alone
// still puts the caret, a double press still takes a word, and a drag begun in a line of the person's own is the
// browser's as before. What ⌘C would hold is read from a copy event with a clipboard of its own: the person's is not touched.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-answer-select-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off'; // Connect your library's one-time popup would cover the workspace
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1'; // no real agent, whatever is typed
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const ED = 'main [data-editor]';
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(150);
};
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(30);
};
const typeKeys = async (wc, text) => { for (const ch of text) { if (ch === '\n') await key(wc, 'Enter', { ch: '\r' }); else await key(wc, ch === ' ' ? 'Space' : ch, { ch }); } await pause(150); };
// The document as the editor holds it: every line is a row with its source in data-raw.
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
// The centre of what `selector` finds, scrolled into view first.
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+Math.min(r.width/2,40)),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const settled = (wc) => until(async () => !(await rows(wc)).some((line) => /^bart~> /.test(line)), 'the runs answer', 400);
const drag = async (wc, a, b, { hold = 0 } = {}) => {
  wc.focus(); await pause();
  wc.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: a.x, y: a.y });
  for (let k = 1; k <= 8; k++) { wc.sendInputEvent({ type: 'mouseMove', button: 'left', modifiers: ['leftButtonDown'], x: Math.round(a.x + (b.x - a.x) * k / 8), y: Math.round(a.y + (b.y - a.y) * k / 8) }); await pause(20); }
  if (hold) await pause(hold);
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: b.x, y: b.y });
  await pause(200);
};
// The selection, and what a copy of it puts on a clipboard (the editor's own copy handler, a clipboard made for the event).
const copied = (wc) => js(wc, `(()=>{const s=getSelection(),dt=new DataTransfer(),n=s.anchorNode,el=n&&(n.nodeType===1?n:n.parentElement);const ev=new ClipboardEvent('copy',{clipboardData:dt,bubbles:true,cancelable:true});(el||document.body).dispatchEvent(ev);const ed=document.querySelector(${JSON.stringify(ED)});return{collapsed:s.isCollapsed,taken:ev.defaultPrevented,plain:dt.getData('text/plain'),inEditor:document.activeElement===ed}})()`);
// The first and last places of a line's words, as the window has them now (nothing is scrolled to).
const words = (wc, line) => js(wc, `(()=>{const t=document.querySelector('${ED} [data-line="${line}"] .t');if(!t)return null;const r=document.createRange();r.selectNodeContents(t);const rs=[...r.getClientRects()].filter((x)=>x.width>2);if(!rs.length)return null;const a=rs[0],b=rs[rs.length-1];return{x0:a.left,y0:a.top+a.height/2,x1:b.right,y1:b.top+b.height/2}})()`);
const clear = async (wc) => { await js(wc, 'getSelection().removeAllRanges()'); await pause(80); };

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Answer select smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);
    await press(wc, `${ED} [data-line="0"] .t`);
    await key(wc, 'A', { modifiers: ['meta'] });
    await key(wc, 'Backspace');
    await until(async () => (await rows(wc)).join('\n').trim() === '', 'an empty document');
    await typeKeys(wc, 'Notes\n@bart first question\n');
    await settled(wc);
    await press(wc, '[data-follow-input]');
    await typeKeys(wc, 'second question\n');
    await settled(wc);
    const ls = await rows(wc);
    const q1 = ls.indexOf('@bart first question'), a1 = q1 + 1, q2 = ls.indexOf('@bart second question'), a2 = q2 + 1;
    const bullet1 = ls.findIndex((l, n) => n > q1 && /characters of documents/.test(l)), steps1 = bullet1 + 1, bullet2 = ls.findIndex((l, n) => n > q2 && /characters of documents/.test(l));
    assert.ok(q1 > 0 && q2 > q1 && bullet1 > a1 && bullet2 > a2, `two answered turns: ${JSON.stringify(ls)}`);
    assert.equal(ls[a1], 'bart> FAKE ANSWER to "first question".');
    await js(wc, `document.querySelector('${ED} [data-line="${q1}"]').scrollIntoView({block:'start'})`);
    await pause(200);
    const from = async (line, dx) => { const w = await words(wc, line); return { x: Math.round(w.x0 + dx), y: Math.round(w.y0) }; };
    const to = async (line, dx) => { const w = await words(wc, line); return { x: Math.round(dx == null ? w.x1 - 2 : w.x0 + dx), y: Math.round(w.y1) }; };
    const pull = async (a, b, opts) => { await clear(wc); await drag(wc, await from(...a), await to(...b), opts); return copied(wc); };

    /* ------------------------------------------------ a drag that begins in the exchange leaves the line it began on */
    let got = await pull([q1, 2], [a1, 96]);
    assert.equal(got.taken, true, 'the copy is the editor\'s');
    assert.match(got.plain, /^@bart first question\nFAKE A/, `from the question into its answer: ${JSON.stringify(got.plain)}`);
    got = await pull([a1, 2], [steps1]);
    assert.equal(got.plain, 'FAKE ANSWER to "first question".\n\n## Seen\n- **140** characters of documents\n- `3` steps', 'down an answer: every line of it, as its markdown');
    assert.equal(got.inEditor, true, 'and the editor has the keyboard, so ⌘C is its copy');
    got = await pull([a1, 2], [a2, 96]);
    assert.match(got.plain, /^FAKE ANSWER to "first question"\.\n[^]*\n@bart second question\nFAKE A/, `from one exchange into the next: ${JSON.stringify(got.plain)}`);
    got = await pull([bullet2, 60], [q1, 2]);
    assert.match(got.plain, /^@bart first question\n[^]*@bart second question\nFAKE ANSWER to "second question"\.\n\n## Seen\n- /, `upwards, from the second answer to the first question: ${JSON.stringify(got.plain)}`);
    console.log('PASS a drag begun in a question or an answer takes the lines it crosses: down, into the next exchange, upwards');

    /* ------------------------------------------------ what a press alone did, it does */
    await clear(wc);
    await click(wc, await from(a1, 40));
    const put = await js(wc, `(()=>{const s=getSelection(),row=document.querySelector('${ED} [data-line="${a1}"]');return{collapsed:s.isCollapsed,inRow:!!s.rangeCount&&row.contains(s.anchorNode),inEditor:document.activeElement===document.querySelector(${JSON.stringify(ED)})}})()`);
    assert.deepEqual(put, { collapsed: true, inRow: true, inEditor: true }, 'a press in an answer puts the caret there and selects nothing');
    { const at = await from(a1, 70); for (const n of [1, 2]) { wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: n, x: at.x, y: at.y }); wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: n, x: at.x, y: at.y }); } await pause(250); }
    assert.equal((await copied(wc)).plain, 'ANSWER', 'a double press takes the word');
    await js(wc, `document.querySelector('${ED} [data-line="0"]').scrollIntoView({block:'center'})`);
    await pause(200);
    got = await pull([0, 2], [a1, 96]);
    // the browser's own drag, untouched: begun in a line that can be typed in, it takes each line of the exchange whole or not at all
    assert.match(got.plain, /^Notes\n[^]*@bart first question\n/, `a drag from a line of the person's own into the exchange: ${JSON.stringify(got.plain)}`);
    assert.deepEqual(await rows(wc), ls, 'and nothing was written by any of it');
    console.log('PASS a press alone puts the caret, a double press takes a word, a drag from one\'s own line is as it was');

    /* ------------------------------------------------ held at the pane's bottom edge, the pane scrolls and the selection goes on */
    win.setBounds({ x: 0, y: 0, width: 1440, height: 420 });
    await pause(400);
    await js(wc, `document.querySelector('${ED} [data-line="${q1}"]').scrollIntoView({block:'start'})`);
    await pause(200);
    const pane = await js(wc, `(()=>{let el=document.querySelector(${JSON.stringify(ED)});while(el&&!(el.scrollHeight>el.clientHeight+4&&/auto|scroll/.test(getComputedStyle(el).overflowY)))el=el.parentElement;if(!el)return null;el.setAttribute('data-smoke-pane','1');const r=el.getBoundingClientRect();return{top:el.scrollTop,bottom:r.bottom,max:el.scrollHeight-el.clientHeight}})()`);
    assert.ok(pane && pane.max > 40, `the document is taller than the pane: ${JSON.stringify(pane)}`);
    await clear(wc);
    const start = await from(a1, 2);
    await drag(wc, start, { x: start.x + 120, y: Math.round(pane.bottom + 30) }, { hold: 1500 });
    const after = await js(wc, `document.querySelector('[data-smoke-pane]').scrollTop`);
    got = await copied(wc);
    assert.ok(after > pane.top + 20, `the pane scrolled while the button was held past its edge: ${pane.top} → ${after}`);
    assert.match(got.plain, /^FAKE ANSWER to "first question"\.\n[^]*@bart second question/, `and the selection went with it, into the second exchange: ${JSON.stringify(got.plain)}`);
    console.log('PASS held past the pane\'s bottom edge, the pane scrolls and the selection goes with it');

    console.log('answer select smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
