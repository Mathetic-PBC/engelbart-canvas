'use strict';

// npm run build && npx electron scripts/smoke-search-words.cjs
// Runs the real app, hidden, against disposable data, and types with real key events (2026-11-22). Hudson: "I have
// literally a document that says notes from meeting with Andy or something and it's not showing up". A note of another
// project named "Notes from meeting with Andy", among many notes of plain prose in this one ("and", "seeing", "setting"
// one or two letters from "andy" and "meeting"): `@andy meeting`, the words in another order than the name's, shows it
// first and nothing that holds neither word; so do `@meeting andy` and `@andy meetng`.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-search-words-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
for (const dir of ['here', 'elsewhere']) fs.mkdirSync(path.join(root, dir));
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const ED = 'main [data-doc-pane="0"] [data-editor]';
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(40);
};
// At about a person's pace (120 ms a key). Typed faster, the menu closes at the space before the search has answered:
// DocEditor.namesHold keeps it open past a space only for a name that holds the words as one phrase, or for the search's
// answer (model/rail.js contentHolds); see the report of 2026-11-22.
const typeKeys = async (wc, text) => { for (const ch of text) { await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(80); } await pause(150); };
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(250);
};
const spot = (wc, selector, dx = 40) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+Math.max(4,Math.min(r.width-2,${dx}))),y:Math.round(r.y+r.height/2)}})()`);
const menu = (wc) => js(wc, `[...document.querySelectorAll('[data-mention-row]')].map((r)=>r.textContent)`);
const pass = (what) => console.log(`PASS ${what}`);
const PROSE = 'I was seeing and setting things down, feeling that any of it and the rest would hold. ';

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    win.setSize(1400, 900);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const there = await api(`createProjectWithWelcome({name:'Elsewhere', directory:${JSON.stringify(path.join(root, 'elsewhere'))}})`);
    const target = await api(`createNote(${JSON.stringify(there.project.id)}, {name:'Notes from meeting with Andy'})`);
    await api(`writeDoc(${JSON.stringify(there.project.id)}, {kind:'note', id:${JSON.stringify(target.id)}}, 'We talked about tools.\\n')`);
    const here = await api(`createProjectWithWelcome({name:'Here', directory:${JSON.stringify(path.join(root, 'here'))}})`);
    for (let i = 0; i < 30; i += 1) {
      const note = await api(`createNote(${JSON.stringify(here.project.id)}, {name:'Plain note ${i}', workspaceId:${JSON.stringify(here.workspaceId)}})`);
      await api(`writeDoc(${JSON.stringify(here.project.id)}, {kind:'note', id:${JSON.stringify(note.id)}}, ${JSON.stringify(`${PROSE.repeat(3)}\n`)})`);
    }
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(1500); // the search index's first pass
    const last = async () => (await rows(wc)).length - 1;
    for (const typed of ['andy meeting', 'meeting andy', 'andy meetng']) {
      await click(wc, await spot(wc, `${ED} [data-line="${await last()}"]`));
      await key(wc, 'End');
      await key(wc, 'Enter', { ch: '\r' });
      await typeKeys(wc, `@${typed}`);
      // the main process's answer comes a moment after the keys pause
      const shown = await until(async () => { const list = await menu(wc); return list.length && list[0] === 'Notes from meeting with Andy' ? list : null; }, `@${typed}: the note first`, 100).catch(async () => menu(wc));
      assert.equal(shown[0], 'Notes from meeting with Andy', `@${typed}: ${JSON.stringify(shown)}`);
      await pause(600);
      const settled = await menu(wc);
      assert.equal(settled[0], 'Notes from meeting with Andy', `@${typed}, settled: ${JSON.stringify(settled)}`);
      assert.ok(!settled.some((name) => /^Plain note/.test(name)), `@${typed}: nothing that holds neither word: ${JSON.stringify(settled)}`);
      pass(`@${typed}: ${JSON.stringify(settled)}`);
      await key(wc, 'Escape');
    }
    console.log('ALL PASS');
    app.exit(0);
  } catch (error) {
    console.error('FAIL', error);
    app.exit(1);
  }
});
