'use strict';

// npm run build && npx electron scripts/smoke-curius-read.cjs
// Curius read on the Stage (2026-11-22, Hudson: "pull from Curius and overlay how it is in Chrome ... write should be one
// setting to turn on and off, and then read should be one setting to turn on and off"). The real app, hidden, against
// disposable data and a stand-in for curius.app answered inside the Stage's own session (nothing leaves the machine):
// connected, a page opened on the Stage has the highlights Curius holds for it drawn on it (one in a sentence, one over
// two paragraphs, the person's own made elsewhere), the Stage says who saved it, and a card by the pointer says whose a
// highlight is; Read switched off (the Stage's menu) takes them away and asks Curius nothing more; on again they are back.
const { app, BrowserWindow, webContents, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-curius-read-smoke-')));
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

const PAGE = 'https://saved.example/post';
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>An essay</title><style>body{margin:40px 60px;max-width:560px;font:17px/1.6 Georgia,serif;color:#111;background:#fff}</style></head><body>
<h1>An essay</h1>
<p>The opening paragraph says little. Tools for thought are a passage Bo liked and it goes on from there.</p>
<p>The second paragraph ends on a thought.</p><p>The third begins with another and carries it further than the second did.</p>
<p>Somewhere near the end there is a line made in Chrome by the reader.</p>
</body></html>`;
// highlight.networkByUrl's answer (2026-12-08, Curius's tRPC): the people, and every highlight in one list with its userId
const NETWORK = {
  users: [{ id: 7, name: 'Ada L', handle: 'ada' }, { id: 8, name: 'Bo K', handle: 'bo' }, { id: 9, name: 'Cy M', handle: 'cy' }],
  highlights: [
    { id: 101, linkId: 41, userId: 7, text: 'a line made in Chrome', rawText: 'a line made in Chrome', contextBefore: 'there is ', contextAfter: ' by the reader', comment: null },
    { id: 102, linkId: 41, userId: 8, text: 'a passage Bo liked', rawText: 'a passage Bo liked', contextBefore: 'thought are ', contextAfter: ' and it goes', comment: { text: 'This is the crux.' } },
    { id: 103, linkId: 41, userId: 9, text: 'ends on a thought. The third begins', rawText: 'ends on a thought.\nThe third begins with another', contextBefore: 'paragraph ', contextAfter: ' and carries', comment: null },
    { id: 104, linkId: 41, userId: 9, text: 'words that are not on this page', rawText: 'words that are not on this page', contextBefore: '', contextAfter: '' },
  ],
  notes: [], pageMentions: [], requestedUserIds: [],
};
const calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

app.whenReady().then(async () => {
  let failed = false;
  try {
    // The Stage's session answers for curius.app and for the page itself; nothing else is asked for.
    const stage = session.fromPartition(stagePartition(false));
    stage.protocol.handle('https', async (request) => {
      const at = new URL(request.url);
      if (at.hostname === 'saved.example') return new Response(HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      if (at.hostname !== 'curius.app') return new Response('', { status: 404 });
      // tRPC, batched, as the extension (0.3.16) calls it: a query's input in the address, a mutation's as the body
      const name = at.pathname.replace(/^\/trpc\//, '');
      let input = null;
      try { input = JSON.parse(request.method === 'GET' ? at.searchParams.get('input') : await request.text())['0']; } catch { input = null; }
      calls.push({ path: name, url: input && input.url });
      if (!at.pathname.startsWith('/trpc/') || at.searchParams.get('batch') !== '1') return json({ error: `Not found: ${at.pathname}` }, 404);
      const data = (value) => json([{ result: { data: value } }]);
      if (request.headers.get('authorization') !== 'Bearer smoke-token') return json([{ error: { message: 'UNAUTHORIZED', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }], 401);
      if (name === 'user.me') return data({ id: 7, name: 'Ada L', handle: 'ada' });
      if (name === 'bookmark.getByUrl') return data(null);
      if (name === 'user.following') return data([{ id: 8, name: 'Bo K', handle: 'bo' }]); // Bo is followed; Cy is not
      if (name === 'highlight.networkByUrl') return data(input && input.url === PAGE ? NETWORK : { users: [], highlights: [], notes: [], pageMentions: [], requestedUserIds: [] });
      return json([{ error: { message: `No procedure found on path "${name}"`, data: { code: 'NOT_FOUND', httpStatus: 404 } } }], 404);
    });
    await stage.cookies.set({ url: 'https://curius.app', name: 'jwt', value: 'smoke-token' });

    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Curius read smoke', directory:${JSON.stringify(root)}})`);
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const connected = await api('curiusConnect()');
    assert.deepEqual([connected.connected, connected.name, connected.write, connected.read], [true, 'Ada L', true, true], 'connected with the Stage\'s sign-in; both switches on');
    await api('curiusPast("none")');

    const FIELD = '[data-stage] input[aria-label="Open on stage"]';
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
    await pause(500);
    await press(wc, FIELD);
    await typeKeys(wc, PAGE);
    await key(wc, 'Enter', { ch: '\r' });
    const view = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && w.getURL() === PAGE && !w.isLoading()), 'the page on the Stage');
    // what the page has tinted under Curius's name: each passage's words
    const theirs = () => view.executeJavaScript('(()=>{const h=CSS.highlights.get("engelbart-curius");return h?[...h].map((r)=>r.toString().replace(/\\s+/g," ")):[]})()', true);
    const asked = () => calls.filter((c) => c.path === 'highlight.networkByUrl').length;

    /* ------------------------------------------------ what Curius has is drawn on the page: the people followed */
    await until(async () => (await theirs()).length === 2, 'Curius\'s highlights on the page');
    assert.deepEqual((await theirs()).sort(), ['a line made in Chrome', 'a passage Bo liked'].sort(), 'Bo\'s (followed) and the reader\'s own made elsewhere; Cy is not followed');
    assert.equal(asked(), 1, 'Curius was asked once for the page');
    assert.equal(calls.find((c) => c.path === 'highlight.networkByUrl').url, PAGE);
    // another person's in a look of its own (2026-12-11, Hudson Dec 1: "curius highlights from others should look
    // different"); the reader's own made in Chrome as the page's own marks are, the style its new marks get
    const paintsOf = (words) => view.executeJavaScript(`[...CSS.highlights.entries()].filter(([name, h]) => name !== "engelbart-curius" && [...h].some((r) => r.toString().includes(${JSON.stringify(words)}))).map(([name]) => name)`, true);
    assert.deepEqual(await paintsOf('Bo liked'), ['engelbart-curius-light'], 'Bo\'s: its own look');
    const paints = await paintsOf('made in Chrome');
    assert.equal(paints.length, 1, `the reader's own painted under one of the page's own styles (${paints})`);
    assert.match(paints[0], /^engelbart-web/);
    // nothing but the highlights is on the page until the pointer is on one; then the faces of who made it (in a layer
    // closed to the page's scripts, so what it holds is not read here)
    assert.equal(await view.executeJavaScript('!!document.querySelector("engelbart-ink")', true), false, 'no names beside the page');
    const at = await view.executeJavaScript('(()=>{const h=[...CSS.highlights.get("engelbart-curius")].find((r)=>r.toString().includes("Bo liked"));const b=h.getClientRects()[0];return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()', true);
    await view.executeJavaScript(`window.dispatchEvent(new MouseEvent('mousemove', { clientX: ${at.x}, clientY: ${at.y}, bubbles: true }))`, true);
    await until(() => view.executeJavaScript('!!document.querySelector("engelbart-ink")', true), 'the faces under the highlight the pointer is on');
    console.log('PASS the highlights of the people followed are drawn on the page, theirs in a look of its own and the reader\'s own in the page\'s style; who made one shows with the pointer on it');

    // the Stage says who saved it (not the reader): a face and a first name
    const people = () => js(wc, '(()=>{const el=document.querySelector("[data-curius-people]");return el?{n:el.dataset.curiusPeople,text:el.textContent.replace(/\\s+/g," ").trim(),title:el.title,faces:el.querySelectorAll("[data-curius-face]").length}:null})()');
    assert.deepEqual(await until(people, 'who saved it, on the Stage'), { n: '1', text: 'BBo', title: 'On Curius: Bo K', faces: 1 }, 'Bo\'s initial in a round face, and Bo');
    assert.equal(asked(), 1, 'and that asked Curius nothing more');
    console.log('PASS the Stage says who saved the page on Curius, by face and name');

    // everyone's (the switch Settings has): Cy too, over two paragraphs
    assert.equal((await api('curiusOptions({ everyone: true })')).everyone, true);
    await until(async () => (await theirs()).length === 3, 'everyone\'s highlights');
    assert.deepEqual((await theirs()).sort(), ['a line made in Chrome', 'a passage Bo liked', 'ends on a thought.The third begins with another'].sort(), 'Cy\'s too, over two paragraphs; the one not on the page is not drawn');
    await until(async () => { const got = await people(); return got && got.n === '2' ? got : null; }, 'both on the Stage');
    assert.deepEqual(await people(), { n: '2', text: 'BCBo, Cy', title: 'On Curius: Bo K, Cy M', faces: 2 });
    console.log('PASS with everyone switched on, the people not followed are shown too');
    // ENGELBART_SHOTS=<folder>: the page and the window as drawn, to look at
    if (process.env.ENGELBART_SHOTS) {
      fs.mkdirSync(process.env.ENGELBART_SHOTS, { recursive: true });
      await pause(400);
      try { fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, 'curius-page.png'), (await view.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); } catch { /* a hidden window's page has no surface to capture */ }
      fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, 'curius-window.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    }

    /* ------------------------------------------------ Read switched off in the Stage's menu, and on again */
    const askedBefore = asked();
    await press(wc, '[data-annotation-button]');
    await until(() => js(wc, '!!document.querySelector("[data-annotation-curius-read]")'), 'the menu\'s Curius switches');
    assert.deepEqual(await js(wc, '[document.querySelector("[data-annotation-curius-write]").dataset.annotationCuriusWrite, document.querySelector("[data-annotation-curius-read]").dataset.annotationCuriusRead]'), ['on', 'on']);
    await press(wc, '[data-annotation-curius-read]');
    await until(async () => (await api('curiusStatus()')).read === false, 'Read off');
    await until(async () => (await theirs()).length === 0, 'the highlights gone from the page');
    await until(() => js(wc, '!document.querySelector("[data-curius-people]")'), 'and who saved it gone from the Stage');
    assert.equal((await api('curiusStatus()')).write, true, 'Write is its own switch');
    view.reload();
    await until(() => !view.isLoading() && view.getURL() === PAGE, 'the page again');
    await pause(700);
    assert.equal((await theirs()).length, 0, 'the page opened again with Read off: nothing drawn');
    assert.equal(asked(), askedBefore, 'and Curius was asked nothing: the page\'s address did not go there');
    console.log('PASS Read switched off: nothing drawn, nothing asked');

    await press(wc, '[data-annotation-curius-read]');
    await until(async () => (await api('curiusStatus()')).read === true, 'Read on');
    await until(async () => (await theirs()).length === 3, 'the highlights back');
    await until(() => js(wc, '!!document.querySelector("[data-curius-people]")'), 'and who saved it');
    // Write is the other switch, and is kept
    await press(wc, '[data-annotation-curius-write]');
    await until(async () => (await api('curiusStatus()')).write === false, 'Write off');
    assert.equal((await api('curiusStatus()')).read, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.engelbart', 'annotations', 'curius.json'), 'utf8')).write, false, 'kept in curius.json');
    assert.equal((await theirs()).length, 3, 'reading goes on with writing off');
    console.log('PASS Read on again: they are back; Write is a switch of its own');
    console.log('curius read smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('curius read smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
