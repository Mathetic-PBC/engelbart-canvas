'use strict';

// npm run build && npx electron scripts/smoke-stage-note.cjs
// The Stage's note button (2026-11-15), in the real app, hidden, against disposable data: where the ⋮ menu was there is
// a button that makes a note on what is in front. A page the library does not hold is added to it and to the workspace
// first; the note is named after the page, its first line the page's mention, and it opens as the document's tab. A
// second press opens that note again and makes no other. Import sign-ins is a page of Settings (a Mac's).
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-stage-note-smoke-')));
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
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Stage note smoke', directory:${JSON.stringify(root)}})`);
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
    await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === fileUrl && !w.isLoading()), 'the page loaded');
    await until(() => spot(wc, '[data-stage-note]'), 'the note button, once the page is known to the library or not');
    assert.equal(await js(wc, '!!document.querySelector("[data-stage] [aria-label=\\"More\\"]")'), false, 'the ⋮ menu is gone');
    assert.equal(await js(wc, 'document.querySelector("[data-page-save]").dataset.pageSave'), 'none', 'the page is not in the library yet');
    const libraryNow = async () => { const got = await api('library()'); return Array.isArray(got) ? got : (got && got.items) || (got && got.rows) || []; };
    const before = await libraryNow();

    /* ------------------------------------------------ a note on the page: the page saved, the note made and opened */
    await press(wc, '[data-stage-note]');
    const kept = await until(async () => { const rows = await libraryNow(); const page = rows.find((r) => !before.some((b) => b.id === r.id) && !(r.tags || []).includes('note')); const note = rows.find((r) => !before.some((b) => b.id === r.id) && (r.tags || []).includes('note')); return page && note ? { page, note, rows } : null; }, 'the page and its note in the library', 400);
    assert.equal(kept.page.name, 'Augmenting Human Intellect', 'the page is in the library under its title');
    assert.equal(kept.note.name, 'Augmenting Human Intellect', 'the note is named after what is read');
    const text = await until(async () => { const got = await api(`readDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'note', id: kept.note.id })})`); return got || null; }, 'the note\'s text');
    assert.equal(text, `@[Augmenting Human Intellect](lib:${kept.page.id})\n`, 'its first line is the page\'s mention');
    await until(() => js(wc, `!!document.querySelector('[data-doc-tab=${JSON.stringify(kept.note.id)}][aria-selected="true"], [data-doc-tab=${JSON.stringify(kept.note.id)}]')`), 'the note\'s tab');
    await until(async () => (await js(wc, 'document.querySelector("[data-page-save]") && document.querySelector("[data-page-save]").dataset.pageSave')) === 'here', 'the page is in this workspace');
    await until(() => js(wc, `(()=>{const chip=document.querySelector('main [data-lib=${JSON.stringify(kept.page.id)}]');return !!chip&&/Augmenting Human Intellect/.test(chip.textContent)})()`), 'the mention drawn in the note in front');
    await shot(win, '01-note');
    console.log('PASS the note button saves the page, makes a note named after it that starts with its mention, and opens it');

    /* ------------------------------------------------ pressed again: the same note, no other */
    await press(wc, '[data-doc-tab="ws"]').catch(() => {});
    await pause(300);
    await press(wc, '[data-stage-note]');
    await pause(1500);
    const after = await libraryNow();
    assert.equal(after.filter((r) => (r.tags || []).includes('note') && !before.some((b) => b.id === r.id)).length, 1, 'no second note for the same page');
    assert.equal(after.filter((r) => !(r.tags || []).includes('note') && !before.some((b) => b.id === r.id)).length, 1, 'and the page is in the library once');
    console.log('PASS pressed again it opens the note it made, and makes no other');

    /* ------------------------------------------------ a page @create made (2026-12-05: "a new note for that HTML") */
    // Kept where a run keeps its files (<project>/.created/<run>/), not in the library yet: the Stage's Save reads Save.
    // The note button saves it (its row named after the file), makes a note named as the Stage names the page (its
    // <title>) that starts with the row's mention, and opens it; pressed again, now that it reads ✓ Saved, the same note.
    const MADE_TITLE = 'If I had 10x the agency: a second pass';
    const madeFile = path.join(made.project.dir, '.created', 'smoke-made-1', 'agency-second-pass.html');
    fs.mkdirSync(path.dirname(madeFile), { recursive: true });
    fs.writeFileSync(madeFile, ESSAY.replace(/Augmenting Human Intellect/g, MADE_TITLE));
    await press(wc, '[data-doc-tab="ws"]').catch(() => {});
    await press(wc, '[data-stage] input[aria-label="Open on stage"]');
    await js(wc, 'document.querySelector(\'[data-stage] input[aria-label="Open on stage"]\').select()');
    await typeKeys(wc, madeFile);
    await key(wc, 'Enter', { ch: '\r' });
    const madeUrl = pathToFileURL(madeFile).href;
    await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === madeUrl && !w.isLoading()), 'the made page loaded');
    await until(async () => (await js(wc, '(document.querySelector("[data-page-save]")||{dataset:{}}).dataset.pageSave||null')) === 'made', 'Save reads Save, as for a file @create made');
    await until(() => spot(wc, '[data-stage-note]'), 'the note button on a made page');
    const beforeMade = await libraryNow();
    await press(wc, '[data-stage-note]');
    const madeKept = await until(async () => { const rows = await libraryNow(); const page = rows.find((r) => !beforeMade.some((b) => b.id === r.id) && !(r.tags || []).includes('note')); const note = rows.find((r) => !beforeMade.some((b) => b.id === r.id) && (r.tags || []).includes('note')); return page && note ? { page, note } : null; }, 'the made page saved and a note made');
    assert.equal(madeKept.page.name, 'agency-second-pass', 'the made page is in the library under its file\'s name, as its Save keeps it');
    assert.equal(madeKept.note.name, MADE_TITLE.replace(':', ''), 'the note is named as the Stage names the page (as a file name: every note\'s name loses a colon, sanitizeName)');
    const madeText = await until(async () => (await api(`readDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'note', id: madeKept.note.id })})`)) || null, 'the made note\'s text');
    assert.equal(madeText, `@[agency-second-pass](lib:${madeKept.page.id})\n`, 'its first line is the saved row\'s mention');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(madeFile), '.engelbart-saved.json'), 'utf8')), { 'agency-second-pass.html': madeKept.page.id }, 'the run\'s saved list holds it');
    await until(() => js(wc, `!!document.querySelector('[data-doc-tab=${JSON.stringify(madeKept.note.id)}]')`), 'the made note\'s tab');
    await until(async () => (await js(wc, '(document.querySelector("[data-page-save]")||{dataset:{}}).dataset.pageSave||null')) === 'made-saved', 'Save reads ✓ Saved');
    await shot(win, '01b-made-note');
    console.log('PASS on a page @create made, the note button saves it, makes a note named after the page that starts with its mention, and opens it');
    await press(wc, '[data-doc-tab="ws"]').catch(() => {});
    await pause(300);
    await until(() => spot(wc, '[data-stage-note]'), 'the note button once the made page is saved');
    await press(wc, '[data-stage-note]');
    await pause(1500);
    const afterMade = await libraryNow();
    assert.equal(afterMade.filter((r) => (r.tags || []).includes('note') && !beforeMade.some((b) => b.id === r.id)).length, 1, 'no second note for the made page');
    assert.equal(afterMade.filter((r) => !(r.tags || []).includes('note') && !beforeMade.some((b) => b.id === r.id)).length, 1, 'and it is in the library once');
    assert.equal(await js(wc, `(document.querySelector('[data-doc-tab][data-on="1"]')||{dataset:{}}).dataset.docTab||null`), madeKept.note.id, 'the note it made is in front again');
    console.log('PASS pressed again on the saved made page it opens that note, and makes no other');

    /* ------------------------------------------------ Import sign-ins is in Settings */
    await js(wc, 'window.dispatchEvent(new CustomEvent("engelbart:open-settings", { detail: { page: null } }))');
    await until(() => spot(wc, '[data-settings-page="import-signins"]'), 'Import sign-ins in the settings window\'s column');
    assert.equal((await js(wc, 'document.querySelector("[data-settings-page=\\"import-signins\\"]").textContent')).trim(), 'Import sign-ins');
    console.log('PASS Import sign-ins is a page of Settings');

    /* ------------------------------------------------ a long mention is cut short where it is drawn */
    await js(wc, '(()=>{const x=document.querySelector("[role=dialog][aria-label=Settings] [aria-label=Close]");if(x)x.click()})()');
    const LONG = '(1410) Stanford Seminar - Generative, Malleable, and Personal User Interfaces - YouTube and then some more words';
    const long = await api(`addLibraryItem(${JSON.stringify('https://example.com/a-long-title')}, ${JSON.stringify({ name: LONG })})`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify(`reading and engaging in information activities\n(\n@[${LONG}](lib:${long.id})\n)\nand a short one @[Augmenting Human Intellect](lib:${kept.page.id}) in a line\n`)})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen again');
    await js(wc, `(()=>{const row=[...document.querySelectorAll('aside[aria-label="Sidebar"] *')].find((el)=>el.children.length===0&&el.textContent.trim()==='Getting started');if(row)row.click()})()`);
    await pause(500);
    await press(wc, '[data-doc-tab="ws"]');
    await until(() => js(wc, `!!document.querySelector('main [data-lib=${JSON.stringify(long.id)}]')`).catch(() => false), 'the long mention drawn', 400);
    await pause(500);
    const chip = await js(wc, `(()=>{const el=document.querySelector('main [data-lib=${JSON.stringify(long.id)}]');const r=el.getBoundingClientRect();const col=el.closest('[data-editor]').getBoundingClientRect();const short=document.querySelector('main [data-lib=${JSON.stringify(kept.page.id)}]');return{w:Math.round(r.width),cut:el.scrollWidth>el.clientWidth+1,inside:r.right<=col.right+1,title:el.title,text:el.textContent,shortCut:short?short.scrollWidth>short.clientWidth+1:null,shortTitle:short?short.title:null}})()`);
    console.log('     the long mention:', JSON.stringify({ ...chip, text: chip.text.length, title: chip.title.length }));
    assert.ok(chip.cut && chip.inside, 'cut short with an ellipsis, inside its column');
    assert.ok(chip.w < 520, 'to about forty characters');
    assert.equal(chip.title, LONG, 'the pointer resting on it says the whole name');
    assert.ok(chip.text.includes(LONG), 'and its text is whole (the caret and a copy go by it)');
    assert.equal(chip.shortCut, false, 'a short one is as it was');
    assert.equal(chip.shortTitle, '');
    await shot(win, '02-long-mention');
    console.log('PASS a long mention is cut short where it is drawn; a short one is not');

    console.log('stage note smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
