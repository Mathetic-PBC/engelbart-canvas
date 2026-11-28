'use strict';

// npm run build && npx electron scripts/smoke-saved-page-live.cjs
// A saved page opens where it came from (2026-11-21, Hudson: "a lot of these pages are saved as HTML, which is kind of
// weird, and they don't load"). The real app, hidden, against disposable data and a site of its own on this machine:
// a page is saved with + Save (a copy is kept, as before); opened again from the library it is at its address, showing
// what the site answers now, and the Stage still knows it as saved; with the site gone, the same row shows the copy.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-saved-live-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP saved.example 127.0.0.1'); // a site's name, not a local preview's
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
  await pause(200);
};
const key = async (wc, keyCode, { ch = null } = {}) => {
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch });
  wc.sendInputEvent({ type: 'keyUp', keyCode });
  await pause(60);
};
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };

// The site: the page says which answer it is, and its script does what a page made by scripts does from a file: it
// finds itself somewhere it does not know and says so (as Substack's copy says "Page not found").
let version = 'one';
const page = () => `<!doctype html><html><head><meta charset="utf-8"><title>The post</title></head><body><main><h1>The post</h1><p id="v">version ${version}</p><p id="where"></p></main><script>document.getElementById('where').textContent = location.protocol === 'file:' ? 'Page not found' : 'at home';</script></body></html>`;
const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(page()); });

app.whenReady().then(async () => {
  let failed = false;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = `http://saved.example:${server.address().port}/post`;
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Saved page smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const FIELD = '[data-stage] input[aria-label="Open on stage"]', SAVE = '[data-page-save]';
    const field = () => js(wc, `(document.querySelector(${JSON.stringify(FIELD)}) || {}).value || ''`);
    const state = () => js(wc, `(document.querySelector(${JSON.stringify(SAVE)}) || { dataset: {} }).dataset.pageSave || null`);
    const views = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w !== wc);
    const viewAt = (url) => views().find((w) => w.getURL() === url && !w.isLoading());
    const text = (view, id) => view.executeJavaScript(`(document.getElementById(${JSON.stringify(id)}) || {}).textContent || ''`, true);
    const reopen = async (entry) => {
      await api(`setStage(${JSON.stringify(pid)}, ${JSON.stringify({ active: 0, tabs: [{ ...entry, title: 'The post' }] })})`);
      wc.reload();
      await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
      await pause(400);
    };

    /* ------------------------------------------------ saved: a copy is kept */
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
    await pause(500);
    await press(wc, FIELD);
    await typeKeys(wc, address);
    await key(wc, 'Enter', { ch: '\r' });
    await until(() => viewAt(address), 'the page from the site');
    await until(async () => (await state()) === 'none', 'the page is not in the library: + Save');
    await press(wc, SAVE);
    await until(async () => (await state()) === 'here', 'saved to the project', 600);
    const got = await api('library()'), rows = Array.isArray(got) ? got : (got && got.items) || (got && got.rows) || [];
    const row = rows.find((r) => r.url === address);
    assert.ok(row, 'the library holds the page by its address');
    assert.equal(row.type, 'html', 'kept as a copy, as before');
    assert.ok(row.path && fs.existsSync(row.path), 'the copy is on disk');
    assert.match(fs.readFileSync(row.path, 'utf8'), /version one/);
    const copyUrl = pathToFileURL(row.path).href;
    console.log('PASS + Save keeps a copy of the page with its address');

    /* ------------------------------------------------ opened again: at its address, what the site says now */
    version = 'two';
    await reopen({ item: row.id });
    const live = await until(() => viewAt(address), 'the row opens at its address');
    assert.equal(await text(live, 'v'), 'version two', 'the page the site answers now, not the copy');
    assert.equal(await text(live, 'where'), 'at home', 'its scripts run where they were written to run');
    assert.equal(views().some((w) => w.getURL().startsWith('file:')), false, 'no tab shows the copy\'s file');
    assert.ok((await field()).includes('saved.example'), `the address field shows the address (${await field()})`);
    await until(async () => (await state()) === 'here', 'the Stage knows the page as saved here');
    console.log('PASS opened from the library, a saved page is at its address and still known as saved');

    /* ------------------------------------------------ a tab kept on the copy's file, from before */
    await reopen({ address: row.path });
    const again = await until(() => viewAt(address), 'a tab kept on the copy\'s file comes back at the address');
    assert.equal(await text(again, 'v'), 'version two');
    assert.equal(views().some((w) => w.getURL().startsWith('file:')), false, 'not the copy\'s file');
    console.log('PASS a tab kept while it showed the copy comes back as the page at its address');

    /* ------------------------------------------------ the site gone: the copy */
    await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
    await reopen({ item: row.id });
    const copy = await until(() => viewAt(copyUrl), 'the copy, the address unreachable', 600);
    assert.equal(await text(copy, 'v'), 'version one', 'the page as it was saved');
    assert.ok((await field()).includes('index.html'), `the address field shows the copy's file (${await field()})`);
    assert.equal(await js(wc, '/did not load|Couldn.t load|ERR_/.test(document.querySelector("[data-stage]").textContent)'), false, 'no error stands in the tab');
    console.log('PASS with the site unreachable, the row shows the copy kept of it');
    console.log('saved page smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('saved page smoke: FAILED');
  } finally {
    try { server.close(); } catch { /* closed */ }
    app.exit(failed ? 1 : 0);
  }
});
