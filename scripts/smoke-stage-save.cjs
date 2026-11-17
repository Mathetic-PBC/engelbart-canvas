'use strict';

// npm run build && npx electron scripts/smoke-stage-save.cjs
// The Stage's + Save (2026-11-17, Hudson: "make the save button auto save to project i shouldnt have to like press
// something twice"), in the real app, hidden, against disposable data: one press on + Save puts the page in front in
// the library under its title and in the project, with no card; ⌥ and a press opens the card as before (a name of
// one's own, or the library alone) and saves nothing by itself.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-stage-save-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_PAGE_TEXTS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 240) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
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
  await pause(120);
};
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const SHOTS = process.env.ENGELBART_ANNOTATIONS_SHOTS;
async function shot(win, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}

const ESSAY = `<!doctype html><html><head><meta charset="utf-8"><title>Augmenting Human Intellect</title><style>body{margin:0;background:#fff;color:#111;font:17px/1.6 Georgia,serif}main{max-width:560px;margin:40px 60px}</style></head><body><main>
<h1>Augmenting Human Intellect</h1>
<p>By augmenting human intellect we mean increasing the capability of a man to approach a complex problem situation, to gain comprehension to suit his particular needs, and to derive solutions to problems.</p>
<h2>Objective of the study</h2>
<p>The objective of this study is to develop a conceptual framework within which could grow a coordinated research and development program whose goals would be the following.</p>
<h2>Background</h2>
<p>Zygomorphic trellises are not a thing this essay is about, but the word is here so that a search can find it.</p>
</main></body></html>`;

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Stage save smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const file = path.join(root, 'essay.html'), fileUrl = pathToFileURL(file).href;
    fs.writeFileSync(file, ESSAY);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await js(wc, `(()=>{const row=[...document.querySelectorAll('aside[aria-label="Sidebar"] *')].find((el)=>el.children.length===0&&el.textContent.trim()==='Getting started');if(row)row.click()})()`);
    await pause(500);
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await typeKeys(wc, file);
    await key(wc, 'Enter', { ch: '\r' });
    await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === fileUrl && !w.isLoading()), 'the page loaded');
    const SAVE = '[data-page-save]';
    const state = () => js(wc, `(document.querySelector(${JSON.stringify(SAVE)}) || { dataset: {} }).dataset.pageSave || null`);
    await until(async () => (await state()) === 'none', 'the page is not in the library: + Save');
    const libraryNow = async () => { const got = await api('library()'); return Array.isArray(got) ? got : (got && got.items) || (got && got.rows) || []; };
    const before = await libraryNow();
    const context = async () => { const tree = await api(`loadProject(${JSON.stringify(pid)})`); const walk = (list) => list.flatMap((node) => [node, ...walk(node.children || [])]); return walk(tree.workspaces).flatMap((node) => node.context || []); };

    /* ------------------------------------------------ one press: in the library, in the project, no card */
    await press(wc, SAVE);
    await until(async () => (await state()) === 'here', 'the page is in this project after one press', 400);
    assert.equal(await js(wc, '!!document.querySelector("[data-save-card]")'), false, 'no card was opened');
    const added = (await libraryNow()).filter((row) => !before.some((held) => held.id === row.id));
    assert.deepEqual(added.map((row) => row.name), ['Augmenting Human Intellect'], 'one row, under the page\'s title');
    assert.ok((await context()).includes(added[0].id), 'and it is in the project\'s sources');
    await shot(win, '01-saved');
    console.log('PASS one press on + Save puts the page in the library under its title and in the project; no card opens');

    /* ------------------------------------------------ ⌥ and a press: the card, for a name or the library alone */
    const second = path.join(root, 'second.html'), secondUrl = pathToFileURL(second).href;
    fs.writeFileSync(second, ESSAY.replace(/Augmenting Human Intellect/g, 'A Second Essay'));
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await key(wc, 'A', { modifiers: ['meta'] });
    await typeKeys(wc, second);
    await key(wc, 'Enter', { ch: '\r' });
    await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === secondUrl && !w.isLoading()), 'the second page loaded');
    await until(async () => (await state()) === 'none', 'the second page: + Save');
    const at = await spot(wc, SAVE);
    wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: at.x, y: at.y, modifiers: ['alt'] });
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: at.x, y: at.y, modifiers: ['alt'] });
    await until(() => js(wc, '!!document.querySelector("[data-save-card] input")'), 'the card, with the name to change');
    assert.equal(await state(), 'none', 'nothing saved by that press');
    assert.equal((await libraryNow()).length, before.length + 1, 'the library as it was');
    await shot(win, '02-card');
    console.log('PASS ⌥ and a press opens the card as before, and saves nothing');

    console.log('stage save smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
