'use strict';

// npm run build && npx electron scripts/smoke-research-collapse.cjs
// A research box collapses while it searches (2026-12-11; Hudson, 2026-12-01, a picture of a box "Reading
// paulgraham.com · Opus xhigh" filling his conversation: "i should be able to collapse research"). Runs the real app,
// hidden, against disposable data and the fake agents slowed down (ENGELBART_BART_FAKE_MS), asks a clear @discover
// request, and while its box searches presses the chevron at the box's top right: the answer so far goes, what it is doing
// and Stop stay, Expand brings it back; collapsed again, the guide lands folded, the box its one row, and its Expand opens
// the guide. ENGELBART_COLLAPSE_SHOTS=<dir> saves pictures of the window.
const electron = require('electron');
const { app, BrowserWindow } = electron;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-research-collapse-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BART_FAKE_MS = '6000'; // a search long enough to be collapsed while it runs
process.env.ENGELBART_BUILD_FAKE = '1';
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
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const SHOTS = process.env.ENGELBART_COLLAPSE_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}


const visible = (wc, sel) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(sel)});return !!el&&el.getClientRects().length>0})()`);
app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Research collapse smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);
    await press(wc, `${ED} [data-line="0"] .t`);
    await key(wc, 'A', { modifiers: ['meta'] });
    await key(wc, 'Backspace');
    await until(async () => (await rows(wc)).join('\n').trim() === '', 'an empty document');
    await typeKeys(wc, 'Notes\n@discover find papers on why coding agents retry\n');
    const BOX_LINE = '@discover --research find papers on why coding agents retry';
    await until(async () => (await rows(wc)).includes(BOX_LINE), 'its box', 1200);
    const RUN = `${ED} [data-box-state="running"] [data-act="foldrun"]`;
    await until(() => js(wc, `!!document.querySelector('${RUN}')`), 'the running box\'s Collapse', 600);
    await until(() => visible(wc, `${ED} [data-box-card-end] [data-stream]`), 'its answer so far', 600);
    await shot(wc, '1-running-open');
    await press(wc, RUN);
    await until(() => js(wc, `document.querySelector('${RUN}')?.getAttribute('aria-label')==='Expand'`), 'Expand in its place');
    assert.equal(await visible(wc, `${ED} [data-box-card-end] [data-stream]`), false, 'collapsed: no answer so far');
    assert.ok(await visible(wc, `${ED} [data-box-card-end] [data-act="stopask"]`), 'collapsed: Stop stays');
    assert.ok(!(await rows(wc)).some((l) => l.startsWith('bart+>')), 'nothing written while it runs');
    await shot(wc, '2-running-collapsed');
    console.log('PASS a searching box collapses to its head and its status row, Stop kept');
    await press(wc, RUN);
    await until(() => visible(wc, `${ED} [data-box-card-end] [data-stream]`), 'its answer so far again');
    console.log('PASS Expand brings the answer so far back');
    await press(wc, RUN);
    await until(() => js(wc, `document.querySelector('${RUN}')?.getAttribute('aria-label')==='Expand'`), 'collapsed again');
    await until(() => js(wc, `!!document.querySelector('${ED} [data-box-state="finished"]')`), 'the box finished', 1200);
    await until(async () => { const ls = await rows(wc), at = ls.indexOf(BOX_LINE); return at >= 0 && ls[at + 1] && ls[at + 1].startsWith('bart+>'); }, 'the guide folded in the file');
    const ls = await rows(wc), at = ls.indexOf(BOX_LINE);
    assert.ok(ls.slice(at + 1).filter((l) => l.startsWith('bart')).every((l) => l.startsWith('bart+>')), JSON.stringify(ls.slice(at)));
    assert.equal(await js(wc, `!!document.querySelector('${ED} [data-box-status]')`), false, 'folded: no status row');
    assert.equal(await js(wc, `[...document.querySelectorAll('${ED} [data-line]')].some((d)=>d.offsetHeight>0&&d.textContent.includes('Start here'))`), false, 'the guide not shown');
    await shot(wc, '3-landed-folded');
    console.log('PASS the guide of a box collapsed while it searched lands folded');
    await press(wc, `${ED} [data-research] [data-act="fold"]`);
    await until(() => js(wc, `[...document.querySelectorAll('${ED} [data-line]')].some((d)=>d.offsetHeight>0&&d.textContent.includes('Start here'))`), 'the guide shown');
    await shot(wc, '4-expanded');
    console.log('PASS its Expand opens the guide');
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { const wc = BrowserWindow.getAllWindows()[0].webContents; console.error('The document then:', JSON.stringify(await rows(wc))); } catch { /* none */ }
    app.exit(1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
