'use strict';

// npm run build && npx electron scripts/smoke-adult-block.cjs
// Adult content kept off the Stage (2026-12-11, main/browser/adult.cjs; Hudson, Dec 1: "it isnt working in engelbart",
// with a picture of the Stage showing a search for porn and its results). The real app, hidden, against disposable data
// and stand-ins for the sites inside the Stage's session (nothing leaves the machine):
//  - a Google search typed on the Stage reaches Google with safe=active (the stand-in sees it), and so does one that
//    asked for safe=off
//  - an adult site is never asked for: the Stage says why, in place of the page
//  - an ordinary page loads as before
//  - the same with the ad blocker switched off (the block is not the ad blocker's)

const { app, BrowserWindow, webContents, session, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-adult-block-smoke-')));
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
const { stagePartition } = require('../src/main/browser/views.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const click = async (wc, { x, y }) => {
  wc.focus(); await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(250);
};
const key = async (wc, keyCode, { ch = null } = {}) => {
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch });
  wc.sendInputEvent({ type: 'keyUp', keyCode });
  await pause(50);
};
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };

const seen = [];
const page = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1><p>Words of ${title}.</p></main></body></html>`;

app.whenReady().then(async () => {
  let failed = false;
  try {
    const stage = session.fromPartition(stagePartition(false));
    stage.protocol.handle('https', async (request) => {
      seen.push(request.url);
      const at = new URL(request.url);
      if (at.hostname === 'www.google.com') return new Response(page(`Results for ${at.searchParams.get('q')} safe=${at.searchParams.get('safe')}`), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      return new Response(page(at.hostname), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });

    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Adult block smoke', directory:${JSON.stringify(root)}})`);
    const FIELD = '[data-stage] input[aria-label="Open on stage"]';
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
    await pause(500);
    const type = async (text) => {
      await press(wc, FIELD);
      await js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(FIELD)});el.select()})()`);
      await typeKeys(wc, text);
      await key(wc, 'Enter', { ch: '\r' });
    };
    const stageText = () => js(wc, `(document.querySelector('[data-stage]')||{innerText:''}).innerText`);
    const loaded = (test) => until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && test(w.getURL()) && !w.isLoading()), 'the page on the Stage');

    for (const adblockOn of [true, false]) {
      assert.equal((await js(wc, `window.engelbartAPI.setAdblock(${adblockOn})`)).on, adblockOn);
      const label = adblockOn ? 'ad blocker on' : 'ad blocker off';
      seen.length = 0;
      await type('https://www.google.com/search?q=porn');
      const view = await loaded((url) => url.startsWith('https://www.google.com/search'));
      assert.match(view.getURL(), /[?&]safe=active/, `${label}: the page is the strict search`);
      assert.ok(seen.some((u) => /\/search\?q=porn&safe=active$/.test(u)), `${label}: Google was asked with safe=active (${seen.join(' ')})`);
      assert.ok(!seen.some((u) => /search\?q=porn$/.test(u)), `${label}: never without it`);
      seen.length = 0;
      await type('https://www.google.com/search?q=x&safe=off');
      await until(() => seen.some((u) => /q=x&safe=active/.test(u)), `${label}: safe=off asked for as safe=active`);
      console.log(`PASS (${label}) a search on the Stage reaches Google with its strict filter, even one that asked for safe=off`);

      seen.length = 0;
      await type('https://www.xvideos.com/');
      await until(async () => (await stageText()).includes('adult sites'), `${label}: the Stage says the page was kept off`);
      assert.ok(!seen.some((u) => u.includes('xvideos')), `${label}: the site was never asked for`);
      seen.length = 0;
      await type('https://tik.porn/');
      await until(async () => (await stageText()).includes('adult sites'), `${label}: a .porn site kept off too`);
      assert.ok(!seen.some((u) => u.includes('tik.porn')));
      console.log(`PASS (${label}) an adult site is never asked for, and the Stage says why`);

      seen.length = 0;
      await type('https://plain.example/essay');
      await loaded((url) => url === 'https://plain.example/essay');
      assert.ok(seen.includes('https://plain.example/essay'));
      assert.ok(!(await stageText()).includes('adult sites'));
      console.log(`PASS (${label}) an ordinary page loads as before`);
    }
    console.log('adult block smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('seen:', seen.join(' '));
    console.log('adult block smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
