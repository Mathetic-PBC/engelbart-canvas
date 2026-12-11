'use strict';

// npm run build && npx electron scripts/smoke-highlights.cjs
// Highlights in a note (2026-12-11; Hudson, 2026-11-28: "Highlights on the middle canvas aren't saved. Fix."; 2026-12-08:
// "add highlights and annotations to notes in center canvas"): Obsidian's `==text==` in the note's Markdown
// (model/highlight.js, doc.js). The real app, hidden, disposable data, a real mouse drag and real keys: a selection across
// two lines and ⌘⇧H draws a highlight on each, the file holds `==…==`, a reload draws them again, the same selection and
// ⌘⇧H takes them off, ⌘Z puts them back; in a Bart answer ⌘⇧H highlights too, its line still an answer's.
// OUT=<dir> saves pictures.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-highlights-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 200) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const PANE = (i) => `main [data-doc-pane="${i}"]`;
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(200);
};
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(200);
};
const cmd = (wc, letter, more = []) => key(wc, letter, { modifiers: ['meta', ...more] });
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+Math.min(r.width/2,20)),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const count = (wc, selector) => js(wc, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
const docTabs = (wc) => js(wc, `[...document.querySelectorAll('[data-doc-tab]')].map((t)=>t.dataset.docTab)`);
const stageTabs = (wc) => count(wc, '[data-stage-tab]');
const termTabs = (wc) => count(wc, '[data-term-tab]');
const findCount = (wc) => js(wc, `(document.querySelector('[data-doc-find] [data-find-count]')||{}).textContent||null`);
// What the find highlights cover now: the match in front and the others.
const SHOTS = process.env.OUT;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}

const textAt = (wc, line, word) => js(wc, `(()=>{const row=document.querySelector('${PANE(0)} [data-editor] [data-line="${line}"]');if(!row)return null;const w=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){const i=n.data.indexOf(${JSON.stringify(word)});if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+${word.length});const b=r.getBoundingClientRect();return{x:Math.round(b.left+2),y:Math.round(b.top+b.height/2),x2:Math.round(b.right-1)}}}return null})()`);
const drag = async (wc, a, b) => {
  wc.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y });
  wc.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1 });
  for (let k = 1; k <= 8; k++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(a.x + (b.x - a.x) * k / 8), y: Math.round(a.y + (b.y - a.y) * k / 8), button: 'left', modifiers: ['leftButtonDown'] }); await pause(20); }
  wc.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pause(300);
};


const DOC = ['Highlights', 'The first line of my words.', 'The second line goes on here.', '', '@bart Do you like it?', 'bart> An answer worth keeping.', 'bart>', 'bart> *Chat · Sonnet · high · 3 s*', '', 'After.', ''].join('\n');
const marks = (wc, line) => js(wc, `[...document.querySelectorAll('${PANE(0)} [data-editor] [data-line="${line}"] mark[data-highlight]')].map((m)=>m.textContent)`);
const shown = (wc, line) => js(wc, `(document.querySelector('${PANE(0)} [data-editor] [data-line="${line}"]')||{}).textContent||''`);

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Highlights smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const REF = JSON.stringify({ kind: 'workspace', workspaceId: wid });
    const saved = () => api(`readDoc(${JSON.stringify(pid)}, ${REF})`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${REF}, ${JSON.stringify(DOC)})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await until(() => textAt(wc, 5, 'worth'), 'the answer drawn');
    await pause(800);
    const across = async () => { const a = await textAt(wc, 1, 'first'), b = await textAt(wc, 2, 'goes'); await drag(wc, a, { x: b.x2, y: b.y }); };

    await across();
    await cmd(wc, 'H', ['shift']);
    const ON = ['Highlights', 'The ==first line of my words.==', '==The second line goes== on here.'];
    await until(async () => (await saved()).startsWith(ON.join('\n') + '\n'), 'the file holding ==…==');
    await until(async () => (await marks(wc, 1)).join() === 'first line of my words.', 'the first line drawn highlighted');
    assert.doesNotMatch(await shown(wc, 1), /==/, 'its == are not shown');
    await pause(300); await shot(wc, '1-highlighted');
    console.log('PASS a selection across two lines and ⌘⇧H: each line highlighted, the file holds ==…==');

    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen again');
    await until(async () => (await marks(wc, 1)).join() === 'first line of my words.' && (await marks(wc, 2)).join() === 'The second line goes', 'both drawn after a reload');
    assert.doesNotMatch(await shown(wc, 2), /==/);
    console.log('PASS after a reload both highlights are drawn, their == hidden');

    await across();
    await cmd(wc, 'H', ['shift']);
    await until(async () => (await saved()) === DOC, 'the highlights taken off');
    await until(async () => !(await marks(wc, 1)).length, 'none drawn');
    console.log('PASS the same selection and ⌘⇧H again takes them off');
    await cmd(wc, 'Z');
    await until(async () => (await saved()).startsWith(ON.join('\n') + '\n'), 'undone: highlighted again');
    console.log('PASS ⌘Z puts them back in one step');

    const w = await textAt(wc, 5, 'worth'), k = await textAt(wc, 5, 'keeping');
    await drag(wc, w, { x: k.x2, y: k.y });
    await cmd(wc, 'H', ['shift']);
    await until(async () => (await saved()).includes('\nbart> An answer ==worth keeping==.\n'), 'the answer highlighted');
    await until(async () => (await marks(wc, 5)).join() === 'worth keeping', 'drawn in the answer');
    assert.equal(await count(wc, `${PANE(0)} [data-editor] [data-line="5"][data-readonly]`), 1, 'still an answer\'s line');
    await pause(300); await shot(wc, '2-answer');
    console.log('PASS in a Bart answer ⌘⇧H highlights its words, the line still the answer\'s');
    console.log('highlights smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
