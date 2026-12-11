'use strict';

// npm run build && npx electron scripts/smoke-doc-selection.cjs
// Text selected in the middle canvas is quoted whole (2026-12-11; Hudson, 2026-11-28: "Figure out why these were not
// highlighted and fix it", with a capture whose quote was one bullet of a Bart answer). The real app, hidden, disposable
// data, a real mouse drag: a selection in an own line, in one line of an answer, and down an answer's bullets; what quick
// capture reads of the window (window.__engelbartCaptureState, Workspace.jsx) holds every line of it. The browser's own
// String(getSelection()) ends at the first answer line (each is contenteditable="false"); the editor reads the selection
// as ⌘C does (DocEditor.selectedText). The bar itself is the Mac's alone and is not opened here.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-doc-selection-smoke-'));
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

const DOC = ['The plan', 'A plain line of my own words to select here.', '', '@bart Do you like the structure of section 3?', 'bart> Five essays faced the same problem:', 'bart>', 'bart> - **Framework first.** Engelbart does this in [his report](https://example.org/e).', 'bart> - **Principles as a scorecard.** Ink & Switch\'s *Local-first software* states seven ideals and grades tools against them.', 'bart>', 'bart> *Chat · Opus · xhigh · 40 s*', '', 'After the answers.', ''].join('\n');
const textAt = (wc, line, word) => js(wc, `(()=>{const row=document.querySelector('${PANE(0)} [data-editor] [data-line="${line}"]');if(!row)return null;const w=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){const i=n.data.indexOf(${JSON.stringify(word)});if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+${word.length});const b=r.getBoundingClientRect();return{x:Math.round(b.left+2),y:Math.round(b.top+b.height/2),x2:Math.round(b.right-1)}}}return null})()`);
const drag = async (wc, a, b) => {
  wc.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y });
  wc.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1 });
  for (let k = 1; k <= 8; k++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(a.x + (b.x - a.x) * k / 8), y: Math.round(a.y + (b.y - a.y) * k / 8), button: 'left', modifiers: ['leftButtonDown'] }); await pause(20); }
  wc.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pause(300);
};

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Doc selection smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify(DOC)})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await until(() => textAt(wc, 7, 'Ink'), 'the answer drawn');
    await pause(800);
    const cases = [
      ['an own line', 1, 'plain', 1, 'select', ['plain line of my own words to select']],
      ['one line of an answer', 7, 'Ink', 7, 'ideals', ["Ink & Switch's", 'states seven ideals']],
      ['down an answer\'s bullets', 6, 'Engelbart', 7, 'Switch', ['Engelbart does this in', 'Principles as a scorecard', 'Ink & Switch']],
    ];
    for (const [name, la, wa, lb, wb, want] of cases) {
      const a = await textAt(wc, la, wa), b = await textAt(wc, lb, wb);
      await drag(wc, a, { x: b.x2, y: b.y });
      await shot(wc, `selected-${cases.findIndex((c) => c[0] === name) + 1}`);
      const said = await js(wc, 'window.__engelbartCaptureState()');
      assert.equal(said.selectionIn, 'doc');
      for (const words of want) assert.ok(said.selection.includes(words), `${name}: ${JSON.stringify(said.selection)} holds ${JSON.stringify(words)}`);
      console.log(`PASS ${name}: quick capture reads ${JSON.stringify(said.selection)}`);
      await js(wc, 'getSelection().removeAllRanges()'); await pause(200);
    }
    console.log('doc selection smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
