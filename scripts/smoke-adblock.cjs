'use strict';

// npm run build && npx electron scripts/smoke-adblock.cjs
// The Stage's ad blocker (2026-11-30, main/browser/adblock.cjs), in the real app, hidden, against disposable data and
// a web server on this machine that answers for a site's name and for two ad networks' (host-resolver-rules): a page
// opened on the Stage loads with its own script and picture while the ad script and the ad picture never reach the
// server, a blocked analytics script is answered by a stand-in so the page's call to it does not throw, and an ad's
// slot is hidden. The sliders menu's Block ads switch turns it off (the ads come, on a reload) and Settings › Stage
// shows the same switch, off, and turns it on again. Nothing is fetched from the network: the lists are the app's own.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-adblock-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
const seen = [];
const PAGE = () => `<!doctype html><html><head><meta charset="utf-8"><title>A news story</title>
<script src="http://www.google-analytics.com/analytics.js"></script>
<script src="/app.js"></script>
<script src="http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>
</head><body style="margin:40px;font:17px/1.6 Georgia,serif">
<h1>A news story</h1><p>The story itself, which is what the person came for.</p>
<img id="own" src="/photo.png" width="40" height="40">
<img id="ad" src="http://ad.doubleclick.net/ddm/trackimp/N1234.gif" width="40" height="40">
<div id="div-gpt-ad-1234-0" style="width:300px;height:250px">AN AD SLOT</div>
<script>window.gaCalled = (function(){ try { ga('create', 'UA-1', 'auto'); return 'ok'; } catch (e) { return 'threw'; } })();</script>
</body></html>`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const server = http.createServer((request, response) => {
  const host = String(request.headers.host || '').replace(/:\d+$/, '');
  const where = `${host}${String(request.url || '').split('?')[0]}`;
  seen.push(where);
  if (where === 'news.adblock.example/page') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(PAGE()); return; }
  if (where === 'news.adblock.example/app.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end('window.ownRan = 1;'); return; }
  if (/\.(png|gif)$/.test(where)) { response.writeHead(200, { 'content-type': 'image/png' }); response.end(PNG); return; }
  if (where.endsWith('adsbygoogle.js')) { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end('window.adRan = 1;'); return; }
  if (where.endsWith('analytics.js')) { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end('window.ga = function () { window.realGa = 1; };'); return; }
  response.writeHead(404); response.end();
});
// The switches must be set before the app is ready, so a free port is asked of a short child first (the server listens
// on it once the app is up): each name is sent to this server on its own port, and the pages' addresses carry none (a
// list's `^/` reads a port as part of the address, as it would on the web).
const port = Number(require('node:child_process').execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close();})"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString().trim());
const HOSTS = ['news.adblock.example', 'pagead2.googlesyndication.com', 'ad.doubleclick.net', 'www.google-analytics.com'];
app.commandLine.appendSwitch('host-resolver-rules', HOSTS.map((host) => `MAP ${host} 127.0.0.1:${port}`).join(', '));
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
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };

const ads = () => seen.filter((where) => /googlesyndication|doubleclick|google-analytics/.test(where));

setTimeout(() => { console.error(`adblock smoke: timed out; the server saw ${JSON.stringify(seen)}`); app.exit(1); }, 150000).unref();

app.whenReady().then(async () => {
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    const address = 'http://news.adblock.example/page';
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Ad block smoke', directory:${JSON.stringify(root)}})`);
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    assert.deepEqual(await api('adblock()'), { on: true }, 'on before anyone switches it');
    await api(`setStage(${JSON.stringify(made.project.id)}, ${JSON.stringify({ active: 0, tabs: [{ address, title: 'A news story' }] })})`);
    wc.reload();
    const page = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === address && !w.isLoading()), 'the page loaded');
    await until(() => js(page, 'document.readyState === "complete"'), 'the page finished');
    await pause(400);

    /* ------------------------------------------------ on: the page and its own files load, the ads do not */
    assert.ok(seen.includes('news.adblock.example/page') && seen.includes('news.adblock.example/app.js') && seen.includes('news.adblock.example/photo.png'), `the page and its own files: ${JSON.stringify(seen)}`);
    assert.deepEqual(ads(), [], 'no ad request reached the server');
    const inPage = await js(page, '({ own: window.ownRan || 0, ad: window.adRan || 0, realGa: window.realGa || 0, gaCalled: window.gaCalled, ownImg: document.getElementById("own").naturalWidth, slot: getComputedStyle(document.getElementById("div-gpt-ad-1234-0")).display })');
    assert.equal(inPage.own, 1, "the page's own script ran");
    assert.equal(inPage.ad, 0, 'the ad script did not');
    assert.equal(inPage.ownImg, 1, "the page's own picture drew");
    assert.equal(inPage.gaCalled, "ok", 'the stand-in for the analytics script answers the page');
    assert.equal(inPage.realGa, 0, 'and it is not the real one');
    assert.equal(inPage.slot, 'none', "the ad's slot is hidden");
    console.log('PASS on by default: the page, its script and picture load; the ad script, ad picture and analytics never reach the server; the slot is hidden');

    /* ------------------------------------------------ the sliders menu's switch: off, and the ads come */
    await press(wc, '[data-annotation-button]');
    await until(() => js(wc, '!!document.querySelector("[data-annotation-adblock=on]")'), 'the menu has Block ads, on');
    await press(wc, '[data-annotation-adblock]');
    await until(() => js(wc, '!!document.querySelector("[data-annotation-adblock=off]")'), 'switched off');
    assert.deepEqual(await api('adblock()'), { on: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.engelbart', 'adblock.json'), 'utf8')), { on: false }, 'kept in the data root');
    await until(() => js(page, 'getComputedStyle(document.getElementById("div-gpt-ad-1234-0")).display !== "none"'), 'the slot shows again without a reload');
    seen.length = 0;
    page.reload();
    await until(() => !page.isLoading() && seen.includes('news.adblock.example/page'), 'reloaded');
    await until(() => js(page, 'document.readyState === "complete" && window.adRan === 1'), 'the ad script ran');
    assert.ok(ads().some((where) => where.endsWith('adsbygoogle.js')) && ads().some((where) => where.includes('doubleclick')), `the ads reached the server: ${JSON.stringify(ads())}`);
    console.log('PASS the Stage menu\'s Block ads switch turns it off at once: on a reload the ads load');

    /* ------------------------------------------------ Settings › Stage: the same switch */
    await press(wc, '[data-annotation-button]'); // the menu closes
    await js(wc, `window.dispatchEvent(new CustomEvent('engelbart:open-settings', { detail: { page: 'stage' } }))`);
    await until(() => js(wc, '!!document.querySelector("[data-adblock=\\"0\\"]")'), 'Settings › Stage shows it off');
    await press(wc, '[data-adblock]');
    await until(() => js(wc, '!!document.querySelector("[data-adblock=\\"1\\"]")'), 'switched on in Settings');
    assert.deepEqual(await api('adblock()'), { on: true });
    seen.length = 0;
    page.reload();
    await until(() => !page.isLoading() && seen.includes('news.adblock.example/app.js'), 'reloaded again');
    await until(() => js(page, 'document.readyState === "complete"'), 'the page finished again');
    await pause(300);
    assert.deepEqual(ads(), [], 'blocked again');
    console.log('PASS Settings › Stage has the same switch, and turns it on again');

    console.log('adblock smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
