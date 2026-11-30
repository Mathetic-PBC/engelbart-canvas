'use strict';

// npm run build && npx electron scripts/smoke-stage-load.cjs
// Stage pages that did not load until the window was reloaded (2026-11-30, Hudson: "Sometimes websites don't load in the
// browser and I have to reload the window, so that needs to be fixed."). The real app, hidden, against disposable data and
// sites of its own on this machine:
//  · a page whose process goes (a crash, the system ending it) loads again: in front at once, behind when its tab comes
//    forward; gone again straight after, it says so with Retry, and Retry brings it back;
//  · with something over the Stage (a chat window left there), a page the tab goes to, or a tab opened, is pictured as
//    itself, not left blank or as the page before; once nothing is over it, the page itself shows.
// A hidden window has no surface to picture a page from, so each tab's capturePage is stood in for here by a picture
// named for the page it is asked of; what is checked is which page the Stage is given and shows.
const { app, BrowserWindow, webContents, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-stage-load-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.example 127.0.0.1'); // sites' names, not a local preview's
process.env.ENGELBART_HOME_DIR = root;
for (const name of ['SUMMARIES', 'CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  if (process.env.SMOKE_TRACE) console.log('  …', label);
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
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Page ${req.headers.host.split('.')[0]}</title></head><body><h1>${req.headers.host}</h1></body></html>`);
});

// A picture for each page, one colour per site: what the Stage shows under something over it.
const COLOURS = { b: [200, 30, 30], c: [30, 160, 60], d: [40, 70, 200] };
const pictureOf = (url) => {
  const site = (/^https?:\/\/([a-z])\./.exec(String(url)) || [])[1];
  const rgb = COLOURS[site] || [128, 128, 128];
  const bytes = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < bytes.length; i += 4) { bytes[i] = rgb[2]; bytes[i + 1] = rgb[1]; bytes[i + 2] = rgb[0]; bytes[i + 3] = 255; } // BGRA
  return nativeImage.createFromBitmap(bytes, { width: 16, height: 16 });
};
const shownAs = (url) => `data:image/jpeg;base64,${pictureOf(url).toJPEG(82).toString('base64')}`;
const standIn = (contents) => {
  if (contents.standIn) return;
  contents.standIn = true;
  contents.capturePage = async () => pictureOf(contents.getURL());
};

app.whenReady().then(async () => {
  let failed = false;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const at = (site) => `http://${site}.example:${port}/`;
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Stage load smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const FIELD = '[data-stage] input[aria-label="Open on stage"]';
    const tabViews = () => win.contentView.children.filter((view) => view.webContents && /^https?:/.test(view.webContents.getURL() || ''));
    const shown = () => tabViews().filter((view) => view.getVisible()).map((view) => view.webContents.getURL());
    const contentsAt = (url) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && w.getURL() === url);
    const loaded = (url) => { const w = contentsAt(url); return w && !w.isLoading() && !w.isCrashed() ? w : null; };
    const stageText = () => js(wc, '(document.querySelector("[data-stage]") || {}).innerText || ""');
    const picture = () => js(wc, '(()=>{const img=document.querySelector("[data-browser-slot] img");return img?img.src:null})()');
    const reopen = async (tabs, active = 0) => {
      await pause(1500); // the Stage's own save of its tabs (a moment after they change) lands first, not over these
      await js(wc, `window.engelbartAPI.setStage(${JSON.stringify(pid)}, ${JSON.stringify({ active, tabs })})`);
      wc.reload();
      await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
      await pause(500);
    };
    const go = async (url) => {
      await js(wc, `(()=>{const f=document.querySelector(${JSON.stringify(FIELD)});f.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,${JSON.stringify(url)});f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);
    };

    /* ------------------------------------------------ a crash in front */
    await reopen([{ address: at('a'), title: 'a' }]);
    let page = await until(() => loaded(at('a')), 'page a');
    await until(async () => (await shown()).includes(at('a')), 'page a shows');
    const crash = async (contents, label) => {
      const gone = new Promise((resolve) => contents.once('render-process-gone', resolve));
      contents.forcefullyCrashRenderer();
      await Promise.race([gone, pause(5000).then(() => { throw new Error(`Timed out: ${label} going`); })]);
    };
    await crash(page, 'page a');
    page = await until(() => loaded(at('a')), 'page a again after its process went');
    assert.equal(await page.executeJavaScript('document.title'), 'Page a', 'the page is there, drawn by a new process');
    assert.deepEqual(shown(), [at('a')]);
    assert.doesNotMatch(await stageText(), /stopped working/);
    console.log('PASS a page whose process goes, in front, loads again at once');

    /* ------------------------------------------------ gone again straight after: said, with Retry */
    await crash(page, 'page a, again');
    await until(async () => /The page stopped working/.test(await stageText()), 'the tab says the page stopped working');
    assert.match(await stageText(), /Retry/);
    await press(wc, '[data-browser-slot] button');
    page = await until(() => loaded(at('a')), 'Retry brings it back');
    await until(async () => !/stopped working/.test(await stageText()) && (await shown()).includes(at('a')), 'the page shows after Retry');
    console.log('PASS gone twice running, the tab says so with Retry, and Retry brings the page back');

    /* ------------------------------------------------ a crash behind */
    await reopen([{ address: at('b'), title: 'b' }, { address: at('a'), title: 'a' }], 1);
    await until(() => loaded(at('a')), 'page a in front');
    // a tab brought forward as a press on it does (the press lands on its face, Stage.jsx pressTab)
    const front = (id) => js(wc, `(()=>{const t=document.querySelector('[data-stage-tab="${id}"]');const face=t&&t.firstElementChild;if(!face)return false;face.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));return true})()`).then(() => pause(200));
    const tabs = await js(wc, '[...document.querySelectorAll("[data-stage-tab]")].map((t)=>t.dataset.stageTab)');
    await front(tabs[0]);
    const b = await until(() => loaded(at('b')), 'page b');
    await until(async () => (await shown()).includes(at('b')), 'page b shows');
    await front(tabs[1]);
    await until(async () => (await shown()).includes(at('a')), 'page a in front again');
    await crash(b, 'page b, behind');
    await pause(300);
    assert.equal(b.isCrashed(), true, 'behind, nothing loads it');
    await front(tabs[0]);
    await until(() => loaded(at('b')), 'page b loads again as its tab comes forward');
    await until(async () => (await shown()).includes(at('b')), 'and shows');
    assert.equal(await b.executeJavaScript('document.title'), 'Page b');
    console.log('PASS a page whose process went behind loads again when its tab comes forward');

    /* ------------------------------------------------ something over the Stage */
    await reopen([{ address: at('b'), title: 'b' }]);
    await until(() => loaded(at('b')), 'page b');
    await until(async () => (await shown()).includes(at('b')), 'page b shows');
    for (const view of tabViews()) standIn(view.webContents);
    app.on('web-contents-created', (_event, contents) => standIn(contents));
    // a chat window's corner over the page (BartWindow is data-overlay, as anything over the Stage must be)
    await js(wc, '(()=>{const s=document.querySelector("[data-browser-slot]").getBoundingClientRect();const d=document.createElement("div");d.dataset.overlay="1";d.id="smoke-over";Object.assign(d.style,{position:"fixed",left:(s.right-220)+"px",top:(s.bottom-220)+"px",width:"200px",height:"200px",background:"#fff",zIndex:99});document.body.appendChild(d);})()');
    await until(async () => (await shown()).length === 0 && (await picture()) === shownAs(at('b')), 'page b gives way to its picture');
    console.log('PASS under something over it, the page shows as its picture (as before)');

    await go(at('c'));
    await until(() => loaded(at('c')), 'page c, gone to under it');
    await until(async () => (await picture()) === shownAs(at('c')), 'the picture is of page c, not page b', 200);
    assert.deepEqual(shown(), [], 'still under it');
    console.log('PASS a page gone to under it is pictured as itself, not as the page before');

    await press(wc, '[data-stage-strip] button[aria-label="New tab"]');
    await pause(300);
    await go(at('d'));
    await until(() => loaded(at('d')), 'page d, in a tab opened under it');
    await until(async () => (await picture()) === shownAs(at('d')), 'the picture is of page d, not blank', 200);
    console.log('PASS a tab opened under it is pictured, not left blank');

    await js(wc, 'document.getElementById("smoke-over").remove()');
    await until(async () => (await shown()).includes(at('d')) && (await picture()) === null, 'with nothing over it, page d itself shows');
    console.log('PASS with nothing over the Stage, the page itself shows again');
    console.log('stage load smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('stage load smoke: FAILED');
  } finally {
    try { server.close(); } catch { /* closed */ }
    app.exit(failed ? 1 : 0);
  }
});
