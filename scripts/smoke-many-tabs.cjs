'use strict';

// npm run build && npx electron scripts/smoke-many-tabs.cjs
// The Stage has no most tabs (2026-11-20, Hudson: "Get rid of the tab limit"; it was 15). Runs the real app, hidden,
// against disposable data: + pressed until forty tabs are open, each press one more tab, the new one in front and in
// sight in the strip; then twenty-four pages kept for the project come back after a reload, all of them, and + still
// makes another.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-many-tabs-smoke-')));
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
const PLUS = '[data-stage-strip] button[aria-label="New tab"]';

app.whenReady().then(async () => {
  let failed = false;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Many tabs smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(PLUS)})`).catch(() => false), 'the Stage\'s strip');
    await pause(600);

    const count = () => js(wc, 'document.querySelectorAll("[data-stage-tab]").length');
    const plus = () => js(wc, `(()=>{const b=document.querySelector(${JSON.stringify(PLUS)});return b?{disabled:b.disabled,title:b.title,opacity:getComputedStyle(b).opacity}:null})()`);
    // the last tab's box against the scrolling strip's: in sight when it is inside it
    const lastInSight = () => js(wc, `(()=>{const box=document.querySelector("[data-stage-tabs]"),all=box.querySelectorAll("[data-stage-tab]"),el=all[all.length-1];const b=box.getBoundingClientRect(),r=el.getBoundingClientRect();return{in:r.left>=b.left-1&&r.right<=b.right+1,scrolls:box.scrollWidth>box.clientWidth,width:Math.round(r.width)}})()`);
    const pressPlus = async () => { await js(wc, `document.querySelector(${JSON.stringify(PLUS)}).click()`); await pause(60); };

    /* ------------------------------------------------ + until forty */
    const start = await count();
    for (let n = start + 1; n <= 40; n += 1) {
      await pressPlus();
      assert.equal(await count(), n, `+ makes tab ${n}`);
    }
    assert.deepEqual(await plus(), { disabled: false, title: '⌘T', opacity: '1' }, 'at forty tabs + is as it is at one');
    await pause(300);
    const sight = await lastInSight();
    console.log('     forty tabs:', sight);
    assert.equal(sight.scrolls, true, 'forty tabs are wider than the strip, which scrolls');
    assert.equal(sight.in, true, 'the tab made last is in front and in sight');
    console.log('PASS + makes a tab every time: forty open, the last one in sight');

    /* ------------------------------------------------ twenty-four kept, all back */
    const site = path.join(root, 'site');
    fs.mkdirSync(site);
    const kept = Array.from({ length: 24 }, (_, i) => {
      const file = path.join(site, `p${i}.html`);
      fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Page ${i}</title><h1>Page ${i}</h1>`);
      return { address: file, title: `Page ${i}` };
    });
    await js(wc, `window.engelbartAPI.setStage(${JSON.stringify(pid)}, ${JSON.stringify({ active: 20, tabs: kept })})`);
    const held = await js(wc, `window.engelbartAPI.stage(${JSON.stringify(pid)})`);
    assert.equal(held.tabs.length, 24, 'all twenty-four are kept');
    assert.equal(held.active, 20, 'and the one in front, past the fifteenth');
    wc.reload();
    await until(async () => (await count().catch(() => 0)) >= 24, 'the kept tabs back');
    await pause(800);
    assert.equal(await count(), 24, 'twenty-four tabs after the reload');
    const address = await js(wc, '(document.querySelector("[data-stage] input[aria-label=\\"Open on stage\\"]")||{}).value||""');
    assert.match(address, /p20\.html$/, 'the twenty-first is in front, as it was kept');
    await pressPlus();
    assert.equal(await count(), 25, '+ still makes another');
    console.log('PASS twenty-four kept tabs come back, the one in front among them, and + makes a twenty-fifth');
    console.log('many tabs smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('many tabs smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
