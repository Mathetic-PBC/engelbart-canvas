'use strict';

// npm run build && npx electron scripts/smoke-link-new-tab.cjs
// Runs the real app, hidden, against disposable data, and ⌘-clicks links (2026-11-14): in a page on the Stage (pages on
// disk: a hidden window's page from a server takes no synthetic input) and in the workspace's document (to a web
// server of its own on this machine). Each opens in a tab of its own, and the page it was clicked in stays where it was.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-link-tab-smoke-')));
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
const click = async (wc, { x, y }, modifiers = []) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y, modifiers });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y, modifiers });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y, modifiers });
  await pause(400);
};
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(60);
};
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+Math.min(r.width/2,30)),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector, modifiers) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at, modifiers); };

const PAGE = (name, body = '') => `<!doctype html><html><head><meta charset="utf-8"><title>Page ${name}</title><style>body{margin:40px;font:18px/1.6 Georgia,serif}a{display:block;margin:12px 0}</style></head><body><h1>Page ${name}</h1>${body}</body></html>`;
const PAGES = {
  '/a': PAGE('A', '<a id="plain" href="/b">A plain link to B</a><a id="blank" href="/c" target="_blank">A link to C that asks for a new tab</a><a id="routed" href="/d">A link to D the page handles itself</a><script>document.getElementById("routed").addEventListener("click",(e)=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();history.pushState({},"","/d");});</script>'),
  '/b': PAGE('B'), '/c': PAGE('C'), '/d': PAGE('D'), '/e': PAGE('E'),
};
const server = http.createServer((request, response) => {
  const page = PAGES[String(request.url || '').split(/[?#]/)[0]];
  response.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  response.end(page || 'no such page');
});

app.whenReady().then(async () => {
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const site = path.join(root, 'site');
    fs.mkdirSync(site);
    for (const [name, page] of Object.entries(PAGES)) fs.writeFileSync(path.join(site, `${name.slice(1)}.html`), page.replace(/href="\/(\w)"/g, 'href="$1.html"').replace('"/d"', '"d.html"'));
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Link tabs smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify(['Links', `Read [page B](${base}/b) and [page A](${base}/a).`, ''].join('\n'))})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await pause(600);

    // The Stage's pages: every view that is not the app's own page, by the name of what it shows.
    const shown = (w) => { const url = w.getURL(); return url.startsWith(base) ? `web:${new URL(url).pathname.slice(1)}` : url.startsWith('file:') ? path.basename(new URL(url).pathname, '.html') : null; };
    const pages = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map(shown).filter(Boolean).sort();
    const tabs = () => js(wc, '[...document.querySelectorAll("[data-stage-tab]")].length');
    const front = () => js(wc, '(document.querySelector("[data-stage] input[aria-label=\\"Open on stage\\"]")||{}).value||""');

    /* ------------------------------------------------ a page on the Stage */
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await typeKeys(wc, path.join(site, 'a.html'));
    await key(wc, 'Enter', { ch: '\r' });
    const a = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && shown(w) === 'a' && !w.isLoading()), 'page A loaded');
    await pause(500);
    const before = await tabs();
    assert.deepEqual(pages(), ['a']);

    await press(a, '#plain', ['meta']);
    await pause(900);
    console.log('     after ⌘-click on a plain link:', await tabs(), pages());
    assert.deepEqual(pages(), ['a', 'b'], '⌘-click on a link in a page: the link in a tab of its own, the page still where it was');
    assert.equal(await tabs(), before + 1, 'one more tab');
    assert.match(await front(), /a\.html$/, 'behind the page being read, which stays in front');
    console.log('PASS ⌘-click on a link in a page opens it in a new tab, behind the page');

    // ⌘W in the tab a link opened closes that tab alone: the page it was opened from stays (Hudson, 2026-11-15).
    {
      const b = webContents.getAllWebContents().find((w) => !w.isDestroyed() && shown(w) === 'b');
      await click(wc, await js(wc, '(()=>{const r=[...document.querySelectorAll("[data-stage-tab]")].at(-1).getBoundingClientRect();return{x:Math.round(r.x+Math.min(r.width/2,30)),y:Math.round(r.y+r.height/2)}})()'));
      await pause(500);
      assert.match(await front(), /b\.html$/, 'the tab the link opened is in front');
      b.focus();
      await key(b, 'w', { modifiers: ['meta'] });
      await pause(900);
      console.log('     after ⌘W in the tab a ⌘-click opened:', await tabs(), pages());
      assert.deepEqual(pages(), ['a'], '⌘W closes the tab the link opened, and not the page it was opened from');
      assert.equal(await tabs(), before, 'one tab fewer');
      assert.match(await front(), /a\.html$/);
      console.log('PASS ⌘W in a tab a link opened closes that tab alone');
      await press(a, '#plain', ['meta']); // opened again, for what follows
      await pause(900);
      assert.deepEqual(pages(), ['a', 'b']);
    }

    await press(a, '#plain', ['meta', 'shift']);
    await pause(900);
    assert.deepEqual(pages(), ['a', 'b', 'b'], '⌘⇧-click: a tab of its own too');
    assert.match(await front(), /b\.html$/, 'and that one comes to the front');
    console.log('PASS ⌘⇧-click on a link in a page opens it in a new tab, in front');

    // The click was in page A, so A's page still has the keyboard while the new tab is in front: ⌘W pressed now closes
    // the tab in front, not the page it was opened from (Hudson, 2026-11-15). ⌘⇧T brings the closed tab back, in front.
    await key(a, 'w', { modifiers: ['meta'] });
    await pause(900);
    console.log('     after ⌘W with the keyboard still in the page the link was clicked in:', await tabs(), pages(), (await front()).slice(-6));
    assert.deepEqual(pages(), ['a', 'b'], 'the tab in front closed; the page it was opened from is still there');
    console.log('PASS ⌘W closes the tab a link opened in front, and leaves the page it was opened from');
    const afterClose = await tabs();
    await key(a, 'T', { modifiers: ['meta', 'shift'] });
    await until(() => pages().length === 3, 'the closed tab back');
    await pause(700);
    assert.deepEqual(pages(), ['a', 'b', 'b'], '⌘⇧T: the tab closed last is back');
    assert.equal(await tabs(), afterClose + 1);
    assert.match(await front(), /b\.html$/, 'in front');
    await key(a, 'T', { modifiers: ['meta', 'shift'] });
    await pause(700);
    assert.equal(await tabs(), afterClose + 2, 'and the one closed before it, the next time');
    await key(webContents.getAllWebContents().find((w) => !w.isDestroyed() && shown(w) === 'b'), 'w', { modifiers: ['meta'] });
    await pause(700);
    assert.deepEqual(pages(), ['a', 'b', 'b']);
    await key(a, 'T', { modifiers: ['meta', 'shift'] });
    await pause(700);
    assert.deepEqual(pages(), ['a', 'b', 'b', 'b'].slice(0, 4));
    await key(webContents.getAllWebContents().find((w) => !w.isDestroyed() && shown(w) === 'b'), 'w', { modifiers: ['meta'] });
    await pause(700);
    assert.deepEqual(pages(), ['a', 'b', 'b']);
    console.log('PASS ⌘⇧T brings back the tab closed last, in front, then the one before it');

    await press(wc, '[data-stage-tab]'); // back to page A's tab
    await pause(400);
    await press(a, '#routed', ['meta']);
    await pause(900);
    console.log('     after ⌘-click on a link the page handles itself:', await tabs(), pages());
    assert.deepEqual(pages(), ['a', 'b', 'b', 'd'], '⌘-click on a link the page handles on a plain click: a tab of its own too');
    console.log('PASS ⌘-click on a link the page routes itself opens it in a new tab');

    /* ------------------------------------------------ a link in the document */
    const count = await tabs();
    await press(wc, 'main [data-editor] a[data-link][href$="/b"]', ['meta']);
    await pause(900);
    console.log('     after ⌘-click on the document\'s link to B:', await tabs(), pages());
    assert.equal(await tabs(), count + 1, '⌘-click on a link in the document: a tab of its own');
    await press(wc, 'main [data-editor] a[data-link][href$="/b"]', ['meta']);
    await pause(900);
    console.log('     after ⌘-click on it again (open already):', await tabs(), pages());
    assert.equal(await tabs(), count + 2, 'and another, even when one shows it already');
    assert.deepEqual(pages(), ['a', 'b', 'b', 'd', 'web:b', 'web:b']);
    assert.match(await front(), /127\.0\.0\.1:\d+\/b$/, 'a link opened from the document comes to the front');
    console.log('PASS ⌘-click on a link in the document opens it in a new tab, in front');

    /* ------------------------------------------------ a link that asks for a new tab (the page the Stage is handed) */
    await press(wc, 'main [data-editor] a[data-link][href$="/a"]');
    const web = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && shown(w) === 'web:a' && !w.isLoading()), 'page A from the server loaded');
    const held = await tabs();
    await js(web, 'document.getElementById("blank").click();true'); // with a user gesture, as a click has
    await until(() => pages().includes('web:c'), 'the page a target=_blank link opens');
    await pause(500);
    assert.equal(await tabs(), held + 1, 'a link that asks for a new tab gets one');
    assert.match(await front(), /127\.0\.0\.1:\d+\/c$/, 'and it comes to the front');
    console.log('PASS a target=_blank link opens in a new tab, in front');

    console.log('link new tab smoke: ok');
    server.close();
    app.exit(0);
  } catch (error) {
    console.error(error);
    server.close();
    app.exit(1);
  }
});
