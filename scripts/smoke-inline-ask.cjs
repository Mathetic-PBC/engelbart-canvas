'use strict';

// npm run build && npx electron scripts/smoke-inline-ask.cjs
// A note on a web page asks from anywhere in it (2026-11-15), in the real app, hidden, against disposable data, with
// the stand-in Bart: a passage is selected and typed on, the person's own words first, then a line that starts with
// @bart; Enter asks what follows the name, the note is kept whole, and the answer is kept with the mark. Then a second
// question on the same mark, sent as the note's exchange sends it: it goes on in the same session, and what it is sent
// names the passage its exchange is on (the <highlight> again, without the page's text).
// ENGELBART_ANNOTATIONS_SHOTS=<dir> saves pictures of the window.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-inline-ask-smoke-')));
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
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const SHOTS = process.env.ENGELBART_ANNOTATIONS_SHOTS;
async function shot(win, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}

const ESSAY = `<!doctype html><html><head><meta charset="utf-8"><title>Augmenting Human Intellect</title><style>body{margin:0;background:#fff;color:#111;font:17px/1.6 Georgia,serif}main{max-width:560px;margin:40px 60px}</style></head><body><main>
<h1>Augmenting Human Intellect</h1>
<p>By augmenting human intellect we mean increasing the capability of a man to approach a complex problem situation, to gain comprehension to suit his particular needs, and to derive solutions to problems.</p>
<h2>Objective of the study</h2>
<p>The objective of this study is to develop a conceptual framework within which could grow a coordinated research and development program whose goals would be the following.</p>
<h2>Background</h2>
<p>Zygomorphic trellises are not a thing this essay is about, but the word is here so that a search can find it.</p>
</main></body></html>`;

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Inline ask smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const file = path.join(root, 'essay.html'), fileUrl = pathToFileURL(file).href;
    fs.writeFileSync(file, ESSAY);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await js(wc, `(()=>{const row=[...document.querySelectorAll('aside[aria-label="Sidebar"] *')].find((el)=>el.children.length===0&&el.textContent.trim()==='Getting started');if(row)row.click()})()`);
    await pause(600);

    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await typeKeys(wc, file);
    await key(wc, 'Enter', { ch: '\r' });
    const page = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === fileUrl && !w.isLoading()), 'the page loaded');
    await pause(900);

    /* ------------------------------------------------ the person's own words, then @bart on a line under them */
    const at = await js(page, `(()=>{const p=document.querySelector('main p');const r=document.createRange();const t=p.firstChild;r.setStart(t,3);r.setEnd(t,34);const b=r.getBoundingClientRect();return{x0:Math.round(b.left+2),x1:Math.round(b.right-2),y:Math.round(b.top+b.height/2)}})()`);
    page.focus();
    page.sendInputEvent({ type: 'mouseMove', x: at.x0, y: at.y });
    page.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: at.x0, y: at.y });
    for (let i = 1; i <= 8; i += 1) { page.sendInputEvent({ type: 'mouseMove', button: 'left', x: Math.round(at.x0 + ((at.x1 - at.x0) * i) / 8), y: at.y }); await pause(20); }
    page.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: at.x1, y: at.y });
    await pause(400);
    assert.ok((await js(page, 'String(getSelection())')).length > 10, 'a passage is selected');
    const inkNow = async () => { const ink = await api(`readPageAnnotations(${JSON.stringify(fileUrl)})`); return ink && Array.isArray(ink.web) ? ink.web : []; };
    await typeKeys(page, 'my own thought');
    await key(page, 'Enter', { ch: '\r' }); // in a note that asks nothing yet: a new line
    await pause(300);
    assert.equal((await until(async () => { const web = await inkNow(); return web.length && /thought\n$/.test(String(web[0].note || '')) ? web : null; }, 'Enter in the person\'s own words is a new line', 200))[0].asks || undefined, undefined, 'nothing asked by it');
    await typeKeys(page, '@bart what is this about');
    await pause(300);
    // the note as the page draws it: its layer is in a closed shadow root, read through the debugger (a hidden page's
    // picture cannot be taken)
    const drawn = async () => {
      if (!page.debugger.isAttached()) page.debugger.attach('1.3');
      const { root: doc } = await page.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
      const roots = []; const walk = (n) => { for (const r of n.shadowRoots || []) roots.push(r); for (const c of n.children || []) walk(c); for (const r of n.shadowRoots || []) walk(r); };
      walk(doc);
      const parts = [];
      for (const r of roots) for (const c of r.children || []) if (c.nodeName !== 'STYLE') parts.push((await page.debugger.sendCommand('DOM.getOuterHTML', { nodeId: c.nodeId })).outerHTML);
      return parts.join('\n');
    };
    const typing = await drawn();
    assert.match(typing, /my own thought\n<span class="bart">@bart<\/span> what is this about/, 'while typed: the person\'s words, then the name in blue, then the question');
    await key(page, 'Enter', { ch: '\r' }); // after the name: asks
    const NOTE = 'my own thought\n@bart what is this about';
    const asked = await until(async () => { const web = await inkNow(); return web.length && Array.isArray(web[0].asks) && web[0].asks.length ? web : null; }, 'the answer kept with the mark', 600);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].note, NOTE, 'the note is kept whole, the person\'s words and the question');
    assert.equal(asked[0].asks.length, 1);
    assert.equal(asked[0].asks[0].question, 'what is this about', 'what follows the name is the question');
    assert.ok(String(asked[0].asks[0].answer || '').trim(), 'and it was answered');
    await pause(500);
    await shot(page, '02-asked');
    console.log('PASS @bart on a line under the person\'s own words asks; Enter above it was a new line');

    /* ------------------------------------------------ a second question on the mark: the same session, told its passage */
    const runsFile = path.join(root, 'electron', 'agent-runs.jsonl');
    const runs = () => { const held = new Map(); for (const line of fs.existsSync(runsFile) ? fs.readFileSync(runsFile, 'utf8').split('\n').filter(Boolean) : []) { try { const r = JSON.parse(line).run; if (r && r.id) held.set(r.id, r); } catch { /* a line being written */ } } return [...held.values()].filter((r) => r.agent === 'bart'); };
    const first = await until(() => { const all = runs(); return all.length === 1 && all[0].status === 'done' ? all[0] : null; }, 'the first question in the run log', 200);
    assert.match(String(first.steps[0].input), /<highlight source="web"[^>]*>\n<quote>\n[^]*<\/quote>\n<note>\nmy own thought\n@bart what is this about\n<\/note>\n<page_text>/, 'the first question carries the passage, the note whole and the page around it');
    const turns = asked[0].asks.map((a) => ({ question: a.question, answer: a.answer }));
    const second = await api(`askBart(${JSON.stringify(pid)}, ${JSON.stringify({ askId: 'hsecond1', ref: { kind: 'mark', id: asked[0].id, url: fileUrl, source: 'web' }, workspaceId: wid, agent: 'bart', text: 'what is a counterexample?', turns, highlight: { quote: asked[0].quote.exact, note: NOTE, paper: null, pageText: '' }, stage: { rowId: null, url: fileUrl, page: null, kind: 'web', title: 'Augmenting Human Intellect' } })})`);
    assert.ok(second && Array.isArray(second.lines) && !second.failed, 'the second question was answered');
    const again = await until(() => { const all = runs(); return all.length === 2 && all[1].status === 'done' ? all[1] : null; }, 'the second question in the run log', 200);
    const sent = String(again.steps[0].input);
    assert.equal(again.reply, 1, 'a reply in the exchange');
    assert.ok(!sent.includes('<engelbart>') && !sent.includes('<conversation>'), 'in the same session: the documents and the earlier turns are not sent again');
    assert.match(sent, /<\/stage>\n\n<highlights>none<\/highlights>\n\n<highlight source="web"[^>]*>\n<quote>\n[^\n]*augmenting human intellect[^\n]*\n<\/quote>\n<note>\nmy own thought\n@bart what is this about\n<\/note>\n<\/highlight>\n\n<level>[^\n]*<\/level>\n\n<question>\nwhat is a counterexample\?\n<\/question>$/i, 'and it says which passage its exchange is on, without the page\'s text');
    console.log('PASS a second question on the mark goes on in the same session and names its passage');

    console.log('inline ask smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
