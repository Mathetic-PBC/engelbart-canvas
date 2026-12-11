'use strict';

// npm run build && npx electron scripts/smoke-md-zoom.cjs
// Runs the real app, hidden, against disposable data, and zooms a Markdown file on the Stage (2026-11-30, Hudson, his daily
// note open on the Stage: "allow me to zoom in on md files as well"; model/file-zoom.js, shared/page-zoom.cjs). The file
// clicked: ⌘= ⌘− ⌘0 step its zoom as a web page's (1.1, 1, 1.25, 1) and its text is drawn larger; the middle canvas
// clicked last: ⌘= leaves the file as it is; a pinch (a ⌃ wheel) over the file zooms it, a plain wheel scrolls it; the
// file closed and brought back (⌘⇧T) comes back at its zoom; a web page on the Stage still zooms by ⌘= in it (main's
// before-input-event, now through the shared steps). Keys and wheels are sent with sendInputEvent, as real ones arrive in
// the page's listeners and main's before-input-event (no menu item has ⌘+ ⌘− ⌘0, so no accelerator is skipped).
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-md-zoom-smoke-'));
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
const middle = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const count = (wc, selector) => js(wc, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
const stageTabs = (wc) => count(wc, '[data-stage-tab]');
const VIEW = '[data-stage] [data-stage-view="md"]';
const zoomNow = (wc) => js(wc, `(()=>{const z=document.querySelector('${VIEW} [data-stage-zoom]');return z?Number(z.dataset.stageZoom):null})()`);
// The heading's drawn height: the text larger at a larger zoom.
const headingH = (wc) => js(wc, `(()=>{const h=document.querySelector('${VIEW} [data-stage-zoom] > div > div > :first-child');return h&&/August/.test(h.textContent)?Math.round(h.getBoundingClientRect().height*10)/10:null})()`);
const scrollTop = (wc) => js(wc, `document.querySelector('${VIEW}').scrollTop`);

app.whenReady().then(async () => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Local page</title><p>A page on the Stage.</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const pageUrl = `http://127.0.0.1:${server.address().port}/`;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Zoom smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    await js(wc, `window.engelbartAPI.writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify('The plan\nA line in the middle canvas.\n')})`);
    const mdFile = path.join(root, '08-21-2026.md');
    const filler = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1} of the daily note, long enough that the file scrolls on the Stage.`).join('\n\n');
    fs.writeFileSync(mdFile, `# Friday, August 21\n\n${filler}\n`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await js(wc, `(()=>{const row=[...document.querySelectorAll('aside[aria-label="Sidebar"] *')].find((el)=>el.children.length===0&&el.textContent.trim()==='Getting started');if(row)row.click()})()`);
    await until(() => js(wc, `!!document.querySelector('${PANE(0)} [data-editor] [data-line="0"]')`).catch(() => false), 'the workspace document');
    await pause(400);

    /* ------------------------------------------------ the file opened on the Stage, then clicked: ⌘= ⌘− ⌘0 */
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await typeKeys(wc, mdFile);
    await key(wc, 'Enter', { ch: '\r' });
    await until(() => js(wc, `!!document.querySelector('${VIEW} [data-stage-zoom]')`), 'the Markdown file drawn on the Stage');
    assert.equal(await zoomNow(wc), 1);
    const h1 = await headingH(wc);
    await press(wc, VIEW);
    await cmd(wc, '=');
    assert.equal(await zoomNow(wc), 1.1, '⌘= zooms in a step');
    const h2 = await headingH(wc);
    assert.ok(h1 > 0 && h2 > h1 * 1.05 && h2 < h1 * 1.3, `its heading is drawn larger (${h1} → ${h2})`);
    await cmd(wc, '-');
    assert.equal(await zoomNow(wc), 1, '⌘− a step back');
    await cmd(wc, '=');
    await cmd(wc, '=');
    assert.equal(await zoomNow(wc), 1.25, 'two steps in');
    await cmd(wc, '0');
    assert.equal(await zoomNow(wc), 1, '⌘0 back to 100%');
    assert.equal(await headingH(wc), h1, 'drawn as it was');
    console.log(`PASS ⌘= ⌘− ⌘0 on a Markdown file clicked on the Stage step 1.1 → 1 → 1.25 → 1 (heading ${h1}px → ${h2}px at 110%)`);

    /* ------------------------------------------------ the middle canvas clicked last: ⌘= is not the Stage's */
    await press(wc, `${PANE(0)} [data-editor] [data-line="0"]`);
    await cmd(wc, '=');
    assert.equal(await zoomNow(wc), 1, 'the caret in the middle canvas: the file is left as it is');
    await press(wc, VIEW);
    await cmd(wc, '=');
    assert.equal(await zoomNow(wc), 1.1, 'the file clicked again: its zoom');
    console.log('PASS with the middle canvas clicked last, ⌘= leaves the file on the Stage alone; clicked again, it zooms');

    /* ------------------------------------------------ a pinch zooms, a plain wheel scrolls */
    await cmd(wc, '0');
    const at = await middle(wc, VIEW);
    const before = await scrollTop(wc);
    wc.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -40, modifiers: [] });
    await until(async () => (await scrollTop(wc)) !== before, 'a plain wheel scrolls the file');
    assert.equal(await zoomNow(wc), 1, 'and does not zoom it');
    wc.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 30, modifiers: ['control'] });
    const pinched = await until(async () => { const z = await zoomNow(wc); return z !== 1 ? z : null; }, 'a pinch zooms the file');
    wc.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -30, modifiers: ['control'] });
    const back = await until(async () => { const z = await zoomNow(wc); return z !== pinched ? z : null; }, 'the other way');
    assert.ok((pinched - 1) * (back - pinched) < 0, `the other way zooms back (${pinched} → ${back})`);
    console.log(`PASS a pinch (⌃ wheel) over the file zooms it (1 → ${pinched} → ${back}); a plain wheel scrolls it`);

    /* ------------------------------------------------ kept by the file: closed and brought back at its zoom */
    await cmd(wc, '0');
    await cmd(wc, '=');
    await cmd(wc, '=');
    await cmd(wc, '=');
    assert.equal(await zoomNow(wc), 1.5);
    const withFile = await stageTabs(wc);
    await cmd(wc, 'W');
    await until(() => js(wc, `!document.querySelector('${VIEW}')`), 'the file\'s tab closed');
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await cmd(wc, 'T', ['shift']);
    await until(() => js(wc, `!!document.querySelector('${VIEW} [data-stage-zoom]')`), 'the file back');
    assert.equal(await zoomNow(wc), 1.5, 'brought back at 150%');
    assert.ok((await stageTabs(wc)) >= withFile - 1);
    await press(wc, VIEW);
    await cmd(wc, '0');
    console.log('PASS the file closed and brought back (⌘⇧T) comes back at the zoom it was left at (150%)');

    /* ------------------------------------------------ a web page on the Stage: ⌘= in it zooms it, as before */
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await cmd(wc, 'T');
    // The new tab's address field takes the keys once it is drawn and has the caret (typing straight after ⌘T loses
    // the first letters to the tab before; seen in the VM 2026-12-11).
    await until(() => js(wc, `(()=>{const a=document.activeElement;return !!a&&a.matches('[data-stage] input[aria-label="Open on stage"]')&&a.value===''})()`), 'the new tab\'s address field has the caret');
    await pause(300);
    await typeKeys(wc, pageUrl);
    await key(wc, 'Enter', { ch: '\r' });
    const page = await until(() => webContents.getAllWebContents().find((w) => w.getURL().startsWith(pageUrl) && !w.isLoading()), 'the page loaded');
    page.focus();
    await pause(200);
    // main's before-input-event reads ⌘ on a Mac and Ctrl elsewhere (the VM is Linux)
    const pageKey = (letter) => key(page, letter, { modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    await pageKey('=');
    await until(() => Math.abs(page.getZoomFactor() - 1.1) < 0.001, 'the page at 110%');
    await pageKey('0');
    await until(() => Math.abs(page.getZoomFactor() - 1) < 0.001, 'the page at 100%');
    console.log('PASS a web page on the Stage still zooms by ⌘= and ⌘0 pressed in it (main, the shared steps)');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
    app.exit(process.exitCode || 0);
  }
});
