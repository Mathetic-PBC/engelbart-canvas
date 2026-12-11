'use strict';

// npm run build && npx electron scripts/smoke-closed-notes.cjs
// ⌘T brings back closed notes (2026-12-11; Hudson, 2026-12-01: "add cmd t support for middle canvas so i can bring up
// closed notes"; model/closed-notes.js). The real app, hidden, disposable data, real (synthetic) keys and clicks: notes
// opened as tabs and closed (⌘W and the tab's ×), then ⌘T with the document clicked last lists them newest first in the
// +'s menu, Enter reopens the last closed, arrows and a click the others, a note open again leaves the list, typing still
// searches the library, and with none left ⌘T is the +'s menu as before. With the Stage clicked last ⌘T is still a new
// Stage tab. ENGELBART_CLOSED_SHOTS=<dir> saves pictures of the window.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-closed-notes-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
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
const SHOTS = process.env.ENGELBART_CLOSED_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}
const rowsShown = (wc) => js(wc, `[...document.querySelectorAll('[data-note-picker] [data-note-pick]')].map((b)=>b.dataset.notePick+':'+b.textContent.trim())`);
const lit = (wc) => js(wc, `(()=>{const b=[...document.querySelectorAll('[data-note-picker] [data-note-pick]')].find((x)=>x.style.background&&!/transparent/.test(x.style.background));return b?b.dataset.notePick:null})()`);

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Closed notes smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const notes = {};
    for (const name of ['Alpha', 'Beta', 'Gamma']) notes[name] = await api(`createNote(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, workspaceId:${JSON.stringify(wid)}})`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify('The plan\nwords\n')})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await pause(500);
    const line0 = `${PANE(0)} [data-editor] [data-line="0"]`;
    const open = async (name) => { await press(wc, line0); await cmd(wc, 'T'); await until(() => count(wc, '[data-note-picker]'), 'the note menu'); await typeKeys(wc, name); await key(wc, 'Enter', { ch: '\r' }); await until(async () => (await docTabs(wc)).includes(notes[name].id), `${name} open`); };
    for (const name of ['Alpha', 'Beta', 'Gamma']) await open(name);
    // Gamma by ⌘W, Alpha by its tab's ×, Beta by ⌘W: closed in that order
    await press(wc, line0); await cmd(wc, 'W');
    await until(async () => !(await docTabs(wc)).includes(notes.Gamma.id), 'Gamma closed');
    await press(wc, `[data-doc-tab="${notes.Alpha.id}"] [aria-label^="Close"]`);
    await until(async () => !(await docTabs(wc)).includes(notes.Alpha.id), 'Alpha closed by its ×');
    await js(wc, `document.querySelector('[data-doc-tab="${notes.Beta.id}"]').click()`); await pause(300);
    await press(wc, line0); await cmd(wc, 'W');
    await until(async () => !(await docTabs(wc)).includes(notes.Beta.id), 'Beta closed');
    console.log('PASS three notes opened and closed (⌘W, the tab\'s ×, ⌘W)');

    await press(wc, line0);
    await cmd(wc, 'T');
    await until(() => count(wc, '[data-note-picker]'), 'the note menu');
    assert.deepEqual(await rowsShown(wc), [`${notes.Beta.id}:Betaclosed`, `${notes.Alpha.id}:Alphaclosed`, `${notes.Gamma.id}:Gammaclosed`, 'new:+New note'], 'the closed notes, newest first, then New note');
    assert.equal(await lit(wc), notes.Beta.id, 'the last closed is the one Enter picks');
    await pause(400); await shot(wc, '1-closed-list');
    await key(wc, 'Enter', { ch: '\r' });
    await until(async () => (await docTabs(wc)).includes(notes.Beta.id), 'Beta back');
    assert.equal(await count(wc, '[data-note-picker]'), 0, 'the menu shut');
    console.log('PASS ⌘T lists the closed notes newest first; Enter reopens the last closed as a tab');

    await press(wc, line0);
    await cmd(wc, 'T');
    await until(() => count(wc, '[data-note-picker]'), 'the note menu');
    assert.deepEqual((await rowsShown(wc)).map((r) => r.split(':')[0]), [notes.Alpha.id, notes.Gamma.id, 'new'], 'one open again is not listed');
    await key(wc, 'Down');
    assert.equal(await lit(wc), notes.Gamma.id);
    await key(wc, 'Enter', { ch: '\r' });
    await until(async () => (await docTabs(wc)).includes(notes.Gamma.id), 'Gamma back by the arrows');
    await press(wc, line0);
    await cmd(wc, 'T');
    await until(() => count(wc, '[data-note-picker]'), 'the note menu');
    await press(wc, `[data-note-picker] [data-note-pick="${notes.Alpha.id}"]`);
    await until(async () => (await docTabs(wc)).includes(notes.Alpha.id), 'Alpha back by a click');
    console.log('PASS arrows and Enter, or a click, reopen the others');

    await press(wc, line0);
    await cmd(wc, 'T');
    await until(() => count(wc, '[data-note-picker]'), 'the note menu');
    assert.equal((await rowsShown(wc))[0], 'new:+New note', 'none closed left: the +\'s menu as before');
    await typeKeys(wc, 'Alp');
    assert.equal((await rowsShown(wc))[0].split(':')[0], notes.Alpha.id, 'typing searches the library');
    await key(wc, 'Escape'); await key(wc, 'Escape');
    await until(async () => !(await count(wc, '[data-note-picker]')), 'the menu shut');
    console.log('PASS with none left ⌘T is the +\'s menu; typing searches');

    const stage0 = await stageTabs(wc), tabs0 = await docTabs(wc);
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await cmd(wc, 'T');
    await until(async () => (await stageTabs(wc)) === stage0 + 1, 'a new Stage tab');
    assert.equal(await count(wc, '[data-note-picker]'), 0, 'no note menu');
    assert.deepEqual(await docTabs(wc), tabs0);
    console.log('PASS with the Stage clicked last ⌘T is a new Stage tab');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
