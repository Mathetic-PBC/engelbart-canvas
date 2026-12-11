'use strict';

// npm run build && bash -c 'R=$(mktemp -d); npx electron scripts/smoke-bart-window-restart.cjs "$R" first && npx electron scripts/smoke-bart-window-restart.cjs "$R" second'
// Bart conversations' windows open again at the next start (2026-11-30, Hudson: "ensures windows reopen when i run
// eng-dev"). The real app, hidden, on disposable data, quit the way the app quits (requestQuit: every window closed, then
// the process ends) and started again on the same data: the window in the app, the one on the desktop and the one kept in
// the sidebar are each back where they were. `first` sets them up and quits; `second` starts and checks.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// (the last two: a Chromium switch given to electron, as the Linux VM's --no-sandbox, comes before the script in argv)
const [root, phase] = process.argv.slice(-2);
if (!root || !fs.existsSync(root) || !['first', 'second'].includes(phase)) { console.error('usage: smoke-bart-window-restart.cjs <empty folder> first|second'); process.exit(2); }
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
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const api = (wc, call) => js(wc, `window.engelbartAPI.${call}`);
const here = (wc) => js(wc, '(document.querySelector("[data-workspace-here]")||{dataset:{}}).dataset.workspaceHere||null');
const rect = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return r.width&&r.height?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null})()`);
const mouse = (wc, type, x, y, more = {}) => wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, ...more });
const click = async (wc, x, y) => { wc.focus(); mouse(wc, 'mouseMove', x, y); mouse(wc, 'mouseDown', x, y); mouse(wc, 'mouseUp', x, y); await pause(300); };
const DOC = ['Notes above.', '@chat why is the sky blue?', 'bart> Because of Rayleigh scattering.', 'bart> *3 s*', '', 'Between.', '@chat and at sunset?', 'bart> The light crosses more air.', 'bart> *2 s*', '', 'Between again.', '@chat and the moon?', 'bart> It reflects the sun.', 'bart> *1 s*', '', 'Notes below.', ''].join('\n');
const EXPECT = path.join(root, 'expect.json');

app.whenReady().then(async () => {
  let failed = false;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    let outWin = null;
    wc.on('did-create-window', (child) => { outWin = child; });
    const windows = () => js(wc, '[...document.querySelectorAll("[data-bart-window]")].map((el)=>el.getAttribute("aria-label"))');
    const outTitle = (c) => js(c.webContents, '(document.querySelector("[data-bart-window-out]")||{getAttribute:()=>null}).getAttribute("aria-label")');
    const kept = () => js(wc, '[...document.querySelectorAll("[data-sb-window]")].map((el)=>el.textContent.trim())');

    if (phase === 'first') {
      win.setSize(1440, 900);
      const made = await api(wc, `createProjectWithWelcome({name:'Restart', directory:${JSON.stringify(root)}})`);
      const pid = made.project.id;
      const first = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'First', parentId:null})`)).id;
      await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'workspace', workspaceId:${JSON.stringify(first)}}, ${JSON.stringify(DOC)})`);
      const stateFile = path.join(root, '.engelbart', 'state.json');
      fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: first }));
      wc.reload();
      await until(async () => (await here(wc).catch(() => null)) === first, 'the project open on First');
      await until(() => js(wc, 'document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-act=\\"floatbart\\"]").length === 3').catch(() => false), 'three answers');
      await pause(400);
      const press = async (n) => { const at = await js(wc, `(()=>{const b=document.querySelectorAll('[data-doc-pane="0"] [data-act="floatbart"]')[${n}];b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`); await pause(200); await click(wc, at.x, at.y); };
      const at0 = win.getContentBounds();
      const point = (type, x, y) => mouse(wc, type, x, y, { globalX: at0.x + x, globalY: at0.y + y });
      const drag = async (from, to) => { point('mouseMove', from.x, from.y); point('mouseDown', from.x, from.y); for (let i = 1; i <= 8; i += 1) { point('mouseMove', Math.round(from.x + ((to.x - from.x) * i) / 8), Math.round(from.y + ((to.y - from.y) * i) / 8)); await pause(30); } point('mouseUp', to.x, to.y); await pause(300); };
      // one kept in the sidebar
      await press(2);
      await until(async () => (await windows()).length === 1, 'the moon in the app');
      const side = await rect(wc, 'aside[aria-label="Sidebar"]');
      let bar = await rect(wc, '[data-bart-window-bar]');
      await drag({ x: bar.x + 60, y: bar.y + 18 }, { x: side.x + 120, y: side.y + 300 });
      await until(async () => (await kept()).length === 1, 'kept in the sidebar');
      // one out on the desktop
      await press(1);
      await until(async () => (await windows()).length === 1, 'the sunset in the app');
      bar = await rect(wc, '[data-bart-window-bar]');
      await drag({ x: bar.x + 60, y: bar.y + 18 }, { x: bar.x + 60, y: -40 });
      await until(() => outWin && outTitle(outWin).catch(() => null), 'out on the desktop');
      const outAt = outWin.getBounds();
      // one in the app, moved
      await press(0);
      await until(async () => (await windows()).length === 1, 'the sky in the app');
      bar = await rect(wc, '[data-bart-window-bar]');
      await drag({ x: bar.x + 60, y: bar.y + 18 }, { x: 820, y: 240 });
      const inAt = await rect(wc, '[data-bart-window]');
      await pause(500);
      fs.writeFileSync(EXPECT, JSON.stringify({ first, inAt, outAt: { x: outAt.x, y: outAt.y, w: outAt.width, h: outAt.height } }));
      console.log(`first start: one in the app at ${JSON.stringify(inAt)}, one on the desktop at ${JSON.stringify(outAt)}, one kept; quitting as the app quits`);
      app.quit(); // before-quit → requestQuit: every window closed, then the process ends
      return;
    }

    const expect = JSON.parse(fs.readFileSync(EXPECT, 'utf8'));
    win.setSize(1440, 900);
    await until(async () => (await here(wc).catch(() => null)) === expect.first, 'the project open again');
    await until(async () => (await windows()).length === 1, 'the window in the app, back');
    assert.deepEqual(await windows(), ['why is the sky blue?']);
    const inBack = await rect(wc, '[data-bart-window]');
    assert.deepEqual([inBack.x, inBack.y, inBack.w, inBack.h], [expect.inAt.x, expect.inAt.y, expect.inAt.w, expect.inAt.h], `in the app where it was (${JSON.stringify(inBack)})`);
    console.log('PASS the window in the app is back where it was');
    await until(() => outWin && !outWin.isDestroyed() && outTitle(outWin).catch(() => null), 'the window on the desktop, back');
    assert.equal(await outTitle(outWin), 'and at sunset?');
    const outBack = outWin.getBounds();
    assert.deepEqual([outBack.x, outBack.y, outBack.width, outBack.height], [expect.outAt.x, expect.outAt.y, expect.outAt.w, expect.outAt.h], `on the desktop where it was (${JSON.stringify(outBack)})`);
    console.log('PASS the window on the desktop is back where it was');
    await until(async () => JSON.stringify(await kept()) === '["and the moon?"]', 'the kept one, a row again');
    console.log('PASS the one kept in the sidebar is a row again');
    console.log('bart window restart smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('bart window restart smoke: FAILED');
  }
  if (failed || phase === 'second') app.exit(failed ? 1 : 0);
});
