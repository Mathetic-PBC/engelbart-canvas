'use strict';

// npm run build && npx electron scripts/smoke-cite-web.cjs
// Chat citing a web page the library does not hold (2026-12-11; Hudson, Nov 30 and today: "Bart should be able to cite
// sources outside the library, to be clear"). Runs the real app, hidden, against disposable data: an answer in the
// document cites two pages served here (one by a passage, one whole), as main writes such an answer once it has checked
// it (src/main/bart/cite.cjs). Each is a numbered circle; the answer's Sources names each page by its label and site;
// a click on a circle, and on a Sources name, opens that page on the Stage at its address.
// ENGELBART_SHOTS=<dir> saves pictures.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-cite-web-smoke-'));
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
const { replyLines } = require('../src/main/bart/reply.cjs');
const { citeHref } = require('../src/shared/passage-link.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const PANE = 'main [data-doc-pane="0"]';
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(150);
};
const spot = (wc, selector, nth = 0) => js(wc, `(()=>{const el=document.querySelectorAll(${JSON.stringify(selector)})[${nth}];if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const shot = async (wc, name) => {
  if (!process.env.ENGELBART_SHOTS) return;
  fs.mkdirSync(process.env.ENGELBART_SHOTS, { recursive: true });
  fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, `${name}.png`), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
};

const QUOTE = 'organized to evolve, contribute, and accumulate over time';
const PAGES = {
  '/evergreen': `<!doctype html><title>Evergreen notes</title><h1>Evergreen notes</h1><p>Evergreen notes are written and ${QUOTE}, across projects.</p>`,
  '/yourself': '<!doctype html><title>Write for yourself</title><h1>Write for yourself</h1><p>Notes are written for yourself, not for an audience.</p>',
};
const answer = (paras) => replyLines(paras.join('\n\n'), { level: { name: 'Sonnet', effort: 'high' }, trail: [], ms: 3000 }, { model: false });

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    const page = PAGES[req.url.split('?')[0]];
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page || 'not here');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Cite web smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const quoted = `[Evergreen notes](${citeHref({ address: `${base}/evergreen`, find: QUOTE, cite: 'source' })})`;
    const whole = `[Write for yourself](${citeHref({ address: `${base}/yourself`, find: '', cite: 'source' })})`;
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify([
      '@chat what makes a note last?',
      ...answer([`Notes last when they keep changing as your thinking does ${quoted}.`, `Write them for yourself, not for readers ${whole}.`]),
      '',
    ].join('\n'))})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await until(() => js(wc, `document.querySelectorAll(${JSON.stringify(`${PANE} [data-editor] a[data-cite]`)}).length===2`).catch(() => false), 'the two citations, drawn as circles');
    await pause(400);

    const circles = await js(wc, `[...document.querySelectorAll(${JSON.stringify(`${PANE} [data-editor] a[data-cite]`)})].map((a)=>({n:a.dataset.n,href:a.getAttribute('href'),source:a.dataset.source}))`);
    assert.deepEqual(circles.map((c) => c.n), ['1', '2']);
    assert.ok(circles[0].href.startsWith(`${base}/evergreen#find=`) && circles[1].href === `${base}/yourself#cite=source`, `each carries its page's address (${JSON.stringify(circles)})`);
    const names = await js(wc, `[...document.querySelectorAll(${JSON.stringify(`${PANE} [data-cite-name]`)})].map((a)=>({text:a.textContent.trim(),href:a.getAttribute('href')}))`);
    assert.deepEqual(names.map((n) => n.text), ['Evergreen notes · 127.0.0.1', 'Write for yourself · 127.0.0.1'], 'Sources names each page by its label and site');
    assert.equal(names[1].href, `${base}/yourself#cite=source`);
    console.log('PASS a web page outside the library is a numbered citation, and a row of Sources with its address');
    await shot(wc, 'cite-web-answer');

    const pageOpen = (address) => until(() => webContents.getAllWebContents().find((w) => w !== wc && w.getURL().split('#')[0] === address && !w.isLoading()), `${address} on the Stage`);
    const tabs = () => js(wc, '[...document.querySelectorAll("[data-stage-tab]")].map((t)=>t.textContent.trim())');
    await click(wc, await until(() => spot(wc, `${PANE} [data-editor] a[data-cite]`, 0), 'the first circle'));
    const first = await pageOpen(`${base}/evergreen`);
    await until(async () => (await tabs()).some((t) => /Evergreen notes/.test(t)), 'its tab, named for the page');
    console.log(`PASS its circle opens the page on the Stage at its address (${first.getURL()}; tabs: ${(await tabs()).join(' | ')})`);
    await shot(wc, 'cite-web-stage');

    await click(wc, await until(() => spot(wc, `${PANE} [data-cite-name]`, 1), 'the second Sources name'));
    await pageOpen(`${base}/yourself`);
    await until(async () => (await tabs()).some((t) => /Write for yourself/.test(t)), 'its tab');
    console.log(`PASS its Sources name opens the other page there too (tabs: ${(await tabs()).join(' | ')})`);
    const count = (await tabs()).length;
    await click(wc, await until(() => spot(wc, `${PANE} [data-editor] a[data-cite]`, 0), 'the first circle again'));
    await pause(600);
    assert.equal((await tabs()).length, count, 'the same page again comes forward in its tab, no new one');
    console.log('PASS the same page cited again comes forward in its own tab');
    console.log('cite web smoke: ok');
    server.close();
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error('cite web smoke: FAILED');
    server.close();
    app.exit(1);
  }
});
