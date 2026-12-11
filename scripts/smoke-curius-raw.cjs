'use strict';

// npm run build && npx electron scripts/smoke-curius-raw.cjs
// Curius and a page's own words (2026-12-11; Hudson, Dec 1: "curius highlights from others should look different", and
// on Dec 11: "Some also move or don't go to curious"). The real app, hidden, against disposable data and a stand-in for
// curius.app inside the Stage's session (nothing leaves the machine):
//  - a highlight made over a line break in the page's source goes to Curius with the page's own text (rawText) and enough
//    context to be one of a kind, and the anchor search Curius's extension runs (copied from its content script, 0.3.18)
//    finds it there; the spaced words Engelbart sent before are not found on this page at all;
//  - a mark kept before this (no `curius` on it) has its form worked out when its page is opened, and kept;
//  - another person's Curius highlight is drawn in its own look (a dotted line, `engelbart-curius-light`), the reader's
//    own made in Chrome in the page's style, as before.
const { app, BrowserWindow, webContents, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-curius-raw-smoke-')));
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

// Curius's extension's anchor search (content-scripts/content.js 0.3.18: T, w, he), as test/curius-form.test.cjs has it
function occurrences(needle, hay) { const n = needle.length; if (n === 0) return []; const out = []; for (let r = 0, i; (i = hay.indexOf(needle, r)) > -1;) { out.push(i); r = i + n; } return out; }
function editDistance(e, t) {
  if (e.length === 0) return t.length; if (t.length === 0) return e.length;
  const n = []; for (let r = 0; r <= t.length; r++) n[r] = [r]; for (let i = 0; i <= e.length; i++) n[0][i] = i;
  for (let r = 1; r <= t.length; r++) for (let i = 1; i <= e.length; i++) n[r][i] = t.charAt(r - 1) === e.charAt(i - 1) ? n[r - 1][i - 1] : Math.min(n[r - 1][i - 1] + 1, Math.min(n[r][i - 1] + 1, n[r - 1][i] + 1));
  return n[t.length][e.length];
}
function extensionFinds(page, rawText, before, after) {
  const i = page.indexOf(before + rawText + after);
  if (i !== -1) return i + before.length;
  const all = occurrences(rawText, page);
  if (!all.length) return -1;
  let best = -1, at = -1;
  for (const a of all) {
    const c = a + rawText.length, l = page.slice(Math.max(0, a - before.length), a), u = page.slice(c, Math.min(page.length, c + after.length));
    const f = before.length + after.length - (editDistance(l, before) + editDistance(u, after));
    if (f > best) { best = f; at = a; }
  }
  return at;
}

const PAGE = 'https://wrapped.example/taste';
// a hand-written page: its source wrapped, so its paragraphs have line breaks and indentation the reader never sees
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Notes on taste</title><style>body{margin:40px 60px;max-width:560px;font:17px/1.6 Georgia,serif;color:#111;background:#fff}</style></head><body>
<h1>Notes on taste</h1>
<p id="one">The first thing to say about taste is that it can be learned.
    It is not fixed at birth, and the people who have it
    worked for it.</p>
<p id="two">Somewhere near the end there is a line made in Chrome by the reader,
    and a passage Bo liked about the work itself.</p>
</body></html>`;
const NETWORK = {
  users: [{ id: 7, name: 'Ada L', handle: 'ada' }, { id: 8, name: 'Bo K', handle: 'bo' }],
  highlights: [
    { id: 201, linkId: 51, userId: 7, text: 'a line made in Chrome', rawText: 'a line made in Chrome', contextBefore: 'there is ', contextAfter: ' by the reader', comment: null },
    { id: 202, linkId: 51, userId: 8, text: 'a passage Bo liked', rawText: 'a passage Bo liked', contextBefore: 'and ', contextAfter: ' about the work', comment: null },
  ],
  notes: [], pageMentions: [], requestedUserIds: [],
};
const calls = [];
let link = null, nextId = 300;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

app.whenReady().then(async () => {
  let failed = false;
  try {
    const stage = session.fromPartition(stagePartition(false));
    stage.protocol.handle('https', async (request) => {
      const at = new URL(request.url);
      if (at.hostname === 'wrapped.example') return new Response(HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      if (at.hostname !== 'curius.app') return new Response('', { status: 404 });
      const name = at.pathname.replace(/^\/trpc\//, '');
      let input = null;
      try { input = JSON.parse(request.method === 'GET' ? at.searchParams.get('input') : await request.text())['0']; } catch { input = null; }
      calls.push({ name, input });
      const data = (value) => json([{ result: { data: value } }]);
      if (request.headers.get('authorization') !== 'Bearer smoke-token') return json([{ error: { message: 'UNAUTHORIZED', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }], 401);
      if (name === 'user.me') return data({ id: 7, name: 'Ada L', handle: 'ada' });
      if (name === 'user.following') return data([{ id: 8, name: 'Bo K', handle: 'bo' }]);
      if (name === 'bookmark.getByUrl') return data(link);
      if (name === 'bookmark.create') { link = link || { id: 51, link: input.url, title: input.title, highlights: [], notes: [] }; return data(null); }
      if (name === 'highlight.saveSnippet') { link.highlights.push({ id: nextId++, linkId: 51, userId: 7, text: input.text, rawText: input.rawText, contextBefore: input.contextBefore, contextAfter: input.contextAfter, comments: [] }); return data(null); }
      if (name === 'highlight.delete') { link.highlights = link.highlights.filter((h) => h.id !== input.id); return data(null); }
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
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Curius raw smoke', directory:${JSON.stringify(root)}})`);
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    assert.equal((await api('curiusConnect()')).connected, true);
    await api('curiusPast("all")');

    const FIELD = '[data-stage] input[aria-label="Open on stage"]';
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
    await pause(500);
    await press(wc, FIELD);
    await typeKeys(wc, PAGE);
    await key(wc, 'Enter', { ch: '\r' });
    const view = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && w.getURL() === PAGE && !w.isLoading()), 'the page on the Stage');
    await pause(600);

    /* ------------------------------------------------ other people's highlights in their own look */
    const paintsOf = (words) => view.executeJavaScript(`[...CSS.highlights.entries()].filter(([name, h]) => name !== "engelbart-curius" && [...h].some((r) => r.toString().includes(${JSON.stringify(words)}))).map(([name]) => name)`, true);
    await until(async () => (await paintsOf('Bo liked')).length > 0, 'Bo\'s highlight drawn');
    assert.deepEqual(await paintsOf('Bo liked'), ['engelbart-curius-light'], 'another person\'s: its own look');
    const own = await until(async () => { const got = await paintsOf('made in Chrome'); return got.length ? got : null; }, 'the reader\'s own from Chrome');
    assert.equal(own.length, 1);
    assert.match(own[0], /^engelbart-web/, 'the reader\'s own made in Chrome: the page\'s style, as before');
    const look = await view.executeJavaScript('(()=>{for(const s of document.styleSheets){try{for(const r of s.cssRules)if(r.cssText.includes("engelbart-curius-light"))return r.cssText}catch{}}return ""})()', true);
    console.log(`PASS another person's Curius highlight has its own look (${look ? 'rule found in the page' : 'rule given by insertCSS'}), the reader's own keeps the page's style`);

    /* ------------------------------------------------ a highlight over a line break goes with the page's own words */
    // the reader selects "it can be learned. It is not fixed" (over the source's line break) and presses Enter
    // the passage selected (as a drag leaves it) and Enter pressed, as the page's own key handler takes them (it listens on
    // the window; a hidden window's page takes no mouse drag here)
    const chosen = await view.executeJavaScript(`(()=>{const p=document.getElementById('one').firstChild;const t=p.nodeValue;const r=document.createRange();r.setStart(p,t.indexOf('it can be learned'));r.setEnd(p,t.indexOf('not fixed')+'not fixed'.length);const s=getSelection();s.removeAllRanges();s.addRange(r);return s.toString()})()`, true);
    assert.match(chosen.replace(/\s+/g, ' '), /^it can be learned\. It is not fixed$/, `the passage selected (${JSON.stringify(chosen)})`);
    await pause(300);
    await view.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))`, true);
    const sent = await until(() => calls.find((c) => c.name === 'highlight.saveSnippet'), 'the highlight sent to Curius').catch((error) => { console.log('calls:', calls.map((c) => c.name).join(', ')); throw error; });
    assert.equal(sent.input.text.replace(/\s+/g, ' '), 'it can be learned. It is not fixed', 'its words');
    assert.equal(sent.input.rawText, 'it can be learned.\n    It is not fixed', 'the page\'s own text, line break and indentation kept');
    assert.ok(sent.input.contextBefore.length > 15 && sent.input.contextAfter.length > 15);
    // the page's text as Curius's extension reads it: every text node under the body, joined as it is
    const pageText = await view.executeJavaScript('(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let t="",n;while((n=w.nextNode()))t+=n.nodeValue;return t.replace(/\\r/g,"\\n")})()', true);
    const meant = pageText.indexOf('it can be learned.\n');
    assert.ok(meant > 0);
    assert.equal(extensionFinds(pageText, sent.input.rawText, sent.input.contextBefore, sent.input.contextAfter), meant, 'Curius\'s extension finds it where it was made');
    assert.equal(extensionFinds(pageText, 'it can be learned. It is not fixed', 'say about taste is that ', ' at birth, and the people'), -1, 'the spaced words sent before: not found on this page');
    console.log('PASS a highlight over a line break goes to Curius with the page\'s own text, and the extension\'s anchor search finds it where it was made');

    /* ------------------------------------------------ a mark from before: its form worked out when its page is opened */
    const files = [];
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.json')) files.push(p); } };
    walk(path.join(root, '.engelbart', 'annotations'));
    const file = files.find((f) => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(v.web) && v.web.some((m) => m.quote && /can be learned/.test(m.quote.exact)); } catch { return false; } });
    assert.ok(file, 'the mark is kept');
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    const markId = kept.web.find((m) => /can be learned/.test(m.quote.exact)).id;
    assert.equal(kept.web.find((m) => m.id === markId).curius.rawText, 'it can be learned.\n    It is not fixed', 'kept on the mark');
    // as a mark kept before this had it: no `curius`
    kept.web = kept.web.map((m) => (m.id === markId ? Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'curius')) : m));
    fs.writeFileSync(file, JSON.stringify(kept, null, 2));
    const snippetsBefore = calls.filter((c) => c.name === 'highlight.saveSnippet').length;
    view.reload();
    await until(() => !view.isLoading() && view.getURL() === PAGE, 'the page again');
    const again = await until(() => { const v = JSON.parse(fs.readFileSync(file, 'utf8')); const m = v.web.find((x) => x.id === markId); return m && m.curius ? m.curius : null; }, 'its form worked out and kept');
    assert.equal(again.rawText, 'it can be learned.\n    It is not fixed');
    assert.equal(extensionFinds(pageText, again.rawText, again.contextBefore, again.contextAfter), meant);
    await pause(800);
    assert.equal(calls.filter((c) => c.name === 'highlight.saveSnippet').length, snippetsBefore, 'sent with its page\'s words already: not sent again');
    console.log('PASS a mark from before has its Curius form worked out when its page is opened, and kept; one sent with it is not sent again');
    console.log('curius raw smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('curius raw smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
