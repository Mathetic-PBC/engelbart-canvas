'use strict';

// npm run build && npx electron scripts/smoke-annotations.cjs
// The round of 2026-11-11 in the real app, hidden, against disposable data (as smoke-keys.cjs runs it): an html page on
// disk is opened on the Stage; the address field's sliders button opens the annotation menu; the page's suggested
// sections come from an @discover guide written in the workspace before the page was ever opened (retroactive); picking
// Academic is kept for the page and becomes the default; a passage selected in the page and typed on becomes a
// highlight with that note, in that style, with no card opened; the page, added to the library, is found by words of
// its text and by words of the note on it, typo and all.
// ENGELBART_ANNOTATIONS_SHOTS=<dir> saves pictures of the window.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-annotations-smoke-')));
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
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Annotations smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const file = path.join(root, 'essay.html'), fileUrl = pathToFileURL(file).href;
    fs.writeFileSync(file, ESSAY);
    // An @discover guide written before the page is ever opened: its passage links are the page's suggested sections.
    const enc = encodeURIComponent;
    const guide = ['The plan', 'bart# [discover 2026-10-12T21:41:00Z] Reading the essay', '@discover what should I read here?', `bart> **Read:** [Objective](${file}#find=${enc('The objective of this study')}&to=${enc('Background')})`, 'bart> *Discover · Claude Opus*', ''].join('\n');
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify(guide)})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await js(wc, `(()=>{const row=[...document.querySelectorAll('aside[aria-label="Sidebar"] *')].find((el)=>el.children.length===0&&el.textContent.trim()==='Getting started');if(row)row.click()})()`);
    await pause(600);

    /* ------------------------------------------------ the page on the Stage, its sliders button and its menu */
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await typeKeys(wc, file);
    await key(wc, 'Enter', { ch: '\r' });
    const page = await until(() => webContents.getAllWebContents().find((w) => w.getURL().startsWith(fileUrl) && !w.isLoading()), 'the page loaded');
    await until(() => spot(wc, '[data-annotation-button]'), 'the sliders button in the address field');
    const sections = await until(async () => { const list = await api(`guideSections(${JSON.stringify(pid)}, ${JSON.stringify({ url: fileUrl })})`); return list.length ? list : null; }, 'the page\'s sections from the guide');
    assert.deepEqual(sections, [{ label: 'Objective', find: 'The objective of this study', to: 'Background' }]);
    console.log('PASS a guide written before the page was opened gives it its suggested sections');
    await press(wc, '[data-annotation-button]');
    await until(() => spot(wc, '[data-annotation-menu]'), 'the annotation menu');
    await until(() => spot(wc, '[data-annotation-sections]'), 'the Suggested sections switch');
    assert.equal(await js(wc, 'document.querySelector("[data-annotation-sections]").dataset.annotationSections'), 'on');
    assert.deepEqual(await js(wc, '[...document.querySelectorAll("[data-annotation-preset]")].map((b)=>b.dataset.annotationPreset)'), ['paper', 'academic', 'light']);
    await shot(win, '01-menu');
    await press(wc, '[data-annotation-preset="academic"]');
    const ACADEMIC = { font: 'serif', ink: 'auto', highlight: 'yellow', highlightStyle: 'flat' };
    await until(async () => (await api(`annotationSettings(${JSON.stringify({ url: fileUrl })})`)).own, 'the page\'s style kept');
    assert.deepEqual((await api(`annotationSettings(${JSON.stringify({ url: fileUrl })})`)).style, ACADEMIC);
    assert.deepEqual(await api(`annotationSettings(${JSON.stringify({ url: 'https://example.com/another' })})`), { style: ACADEMIC, own: false, sectionsHidden: false, curiusOff: false }, 'the style picked last is the default elsewhere');
    console.log('PASS the sliders button opens the menu; Academic is kept for the page and is the default from then on');
    await press(wc, '[data-annotation-sections]');
    await until(async () => (await api(`annotationSettings(${JSON.stringify({ url: fileUrl })})`)).sectionsHidden === true, 'the sections hidden');
    await press(wc, '[data-annotation-sections]');
    await until(async () => (await api(`annotationSettings(${JSON.stringify({ url: fileUrl })})`)).sectionsHidden === false, 'the sections shown again');
    // Curius (2026-11-11): wired, not connected in a fresh home (nothing is sent anywhere); a page's switch is kept
    assert.deepEqual(await api('curiusStatus()'), { connected: false, name: '', userLink: '', choose: false, pending: false, syncing: false, error: '', sent: 0, write: true, read: true, everyone: false }, 'Curius answers, not connected');
    assert.equal((await api(`setCuriusOff(${JSON.stringify({ url: 'https://example.com/another' })}, true)`)).curiusOff, true, 'Curius off for a page');
    assert.equal((await api(`annotationSettings(${JSON.stringify({ url: 'https://example.com/another' })})`)).curiusOff, true, 'kept');
    console.log('PASS the switch hides the page\'s suggested sections and shows them again');
    await key(wc, 'Escape');
    await until(async () => !(await spot(wc, '[data-annotation-menu]')), 'the menu closed');

    /* ------------------------------------------------ a passage selected and typed on: a highlight with a note, no card */
    await pause(600);
    const at = await js(page, `(()=>{const p=document.querySelector('main p');const r=document.createRange();const t=p.firstChild;r.setStart(t,3);r.setEnd(t,34);const b=r.getBoundingClientRect();return{x0:Math.round(b.left+2),x1:Math.round(b.right-2),y:Math.round(b.top+b.height/2)}})()`);
    page.focus();
    page.sendInputEvent({ type: 'mouseMove', x: at.x0, y: at.y });
    page.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: at.x0, y: at.y });
    for (let i = 1; i <= 8; i += 1) { page.sendInputEvent({ type: 'mouseMove', button: 'left', x: Math.round(at.x0 + ((at.x1 - at.x0) * i) / 8), y: at.y }); await pause(20); }
    page.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: at.x1, y: at.y });
    await pause(400);
    assert.ok((await js(page, 'String(getSelection())')).length > 10, 'a passage is selected');
    await typeKeys(page, 'bootstrapping');
    const marks = await until(async () => { const ink = await api(`readPageAnnotations(${JSON.stringify(fileUrl)})`); const web = ink && Array.isArray(ink.web) ? ink.web : []; return web.length && String(web[0].note || '').length >= 13 ? web : null; }, 'the highlight and its note saved');
    assert.equal(marks.length, 1);
    assert.equal(marks[0].note, 'bootstrapping');
    assert.deepEqual(marks[0].style, ACADEMIC, 'made in the page\'s style, and it keeps it');
    assert.match(marks[0].quote.exact, /augmenting human intellect/i);
    await shot(win, '02-note-on-page');
    console.log('PASS a passage selected and typed on is a highlight with that note, in the page\'s style');

    /* ------------------------------------------------ found by what it says and by the note on it */
    const row = await api(`addLibraryItem(${JSON.stringify(file)})`);
    assert.ok(row && row.id, 'the page is in the library');
    const found = async (query) => { const reply = await api(`searchLibrary(null, ${JSON.stringify(query)})`); return reply.items.find((hit) => hit.id === row.id) || null; };
    const body = await until(() => found('zygomorphic trellises'), 'found by words of its text', 400);
    assert.ok(['about', 'body'].includes(body.field), 'by its text (the first of a page\'s text counts as what is known about it)');
    const note = await until(() => found('bootstrapping'), 'found by the note on it', 400);
    assert.equal(note.field, 'notes');
    const typo = await until(() => found('zygomorfic'), 'found with a typo', 400);
    assert.equal(typo.fuzzy, true);
    console.log('PASS the page is found by words of its text, by the note written on it, and with a typo');
    console.log('ALL PASS');
    app.exit(0);
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
