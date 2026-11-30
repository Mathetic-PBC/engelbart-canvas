'use strict';

// npm run build && npx electron scripts/smoke-project-drag.cjs
// A project dragged in the sidebar (2026-11-24), in the real app, hidden, on disposable data:
//
//   held over a project it can go into      → that row is outlined; let go, it is inside it, on disk too
//   held over itself, or something in it    → nothing is outlined and nothing moves
//   held over the Projects heading          → the heading is outlined; let go, it is at the top
//
// The drag is the page's own events (dragstart, dragover, drop) with a DataTransfer made here: a hidden window takes no
// real mouse. Not here: the drag's picture under the pointer, the row opening while something is held over it.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-project-drag-smoke-'));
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

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 240) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const facts = {};

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const made = await api(`createProjectWithWelcome({name:'Drag smoke', directory:${JSON.stringify(root)}})`);
    const pid = (made.project || made).id;
    const make = (name, parentId = null) => api(`createWorkspace(${JSON.stringify(pid)}, ${JSON.stringify({ name, ...(parentId ? { parentId } : {}) })})`);
    // In a project the sidebar draws only the way down to it and what it holds (2026-11-30): the three are in Shelf,
    // and the app is open on Shelf, so Reading and Writing are both rows.
    const shelf = await make('Shelf');
    const reading = await make('Reading', shelf.id), writing = await make('Writing', shelf.id), papers = await make('Papers', reading.id);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: shelf.id }));
    wc.reload();
    const row = (id) => `[data-sb-project-row="${id}"]`;
    await until(() => js(wc, `!!document.querySelector('${row(reading.id)}') && !!document.querySelector('${row(writing.id)}')`).catch(() => false), 'the projects in the sidebar');
    // Reading open, so Papers is a row
    if (!(await js(wc, `!!document.querySelector('${row(papers.id)}')`))) await js(wc, `document.querySelector('[data-sb-chevron="${reading.id}"]').click()`);
    await until(() => js(wc, `!!document.querySelector('${row(papers.id)}')`), 'Papers under Reading');
    const tree = async () => { const walk = (list) => list.map((node) => [node.name, walk(node.children)]).sort((x, y) => (x[0] < y[0] ? -1 : 1)); const all = (await api(`loadProject(${JSON.stringify(pid)})`)).workspaces; return walk([...all, ...((all.find((node) => node.id === shelf.id) || {}).children || [])]).filter(([name]) => ['Reading', 'Writing', 'Papers'].includes(name)); };
    assert.deepEqual(await tree(), [['Reading', [['Papers', []]]], ['Writing', []]]);

    // the page's own drag events, one DataTransfer for the whole drag
    await js(wc, `window.__drag = (from) => { const dt = new DataTransfer(); window.__dt = dt; document.querySelector(from).dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true, cancelable: true })); return [...dt.types]; };
      window.__over = (onto) => { const e = new DragEvent('dragover', { dataTransfer: window.__dt, bubbles: true, cancelable: true }); document.querySelector(onto).dispatchEvent(e); return e.defaultPrevented; };
      window.__drop = (onto) => { const el = document.querySelector(onto); el.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__dt, bubbles: true, cancelable: true })); document.dispatchEvent(new DragEvent('dragend', { dataTransfer: window.__dt, bubbles: true })); return true; }; true`);
    const outlined = () => js(wc, `[...document.querySelectorAll('[data-sb-drop="1"]')].map((el) => el.dataset.sbProjectRow || el.dataset.sbHead)`);

    // Papers held over Writing: outlined; let go: inside it
    facts.types = await js(wc, `window.__drag('${row(papers.id)}')`);
    assert.deepEqual(facts.types, ['application/x-engelbart-project']);
    assert.equal(await js(wc, `window.__over('${row(writing.id)}')`), true, 'Writing takes it');
    await until(async () => (await outlined()).join() === writing.id, 'Writing outlined');
    facts.outline = await js(wc, `getComputedStyle(document.querySelector('${row(writing.id)}')).boxShadow`);
    // held over where it already is, and over itself: nothing
    assert.equal(await js(wc, `window.__over('${row(reading.id)}')`), false, 'where it already is takes nothing');
    await until(async () => (await outlined()).length === 0, 'no outline over where it is');
    assert.equal(await js(wc, `window.__over('${row(papers.id)}')`), false, 'itself takes nothing');
    await js(wc, `window.__over('${row(writing.id)}')`);
    await js(wc, `window.__drop('${row(writing.id)}')`);
    await until(async () => JSON.stringify(await tree()) === JSON.stringify([['Reading', []], ['Writing', [['Papers', []]]]]), 'Papers is in Writing, on disk');
    await until(() => js(wc, `!!document.querySelector('[data-sb-children="${writing.id}"] ${row(papers.id)}')`), 'and shown under Writing, opened on it');
    assert.equal((await outlined()).length, 0, 'the outline is gone');

    // Writing cannot go into Papers, which is inside it
    await js(wc, `window.__drag('${row(writing.id)}')`);
    assert.equal(await js(wc, `window.__over('${row(papers.id)}')`), false, 'not into one of its own');
    await js(wc, `window.__drop('${row(papers.id)}')`);
    await pause(300);
    assert.deepEqual(await tree(), [['Reading', []], ['Writing', [['Papers', []]]]], 'nothing moved');

    // Papers to the top: the Projects heading
    await js(wc, `window.__drag('${row(papers.id)}')`);
    assert.equal(await js(wc, `window.__over('[data-sb-head="projects"]')`), true, 'the heading takes it');
    await until(async () => (await outlined()).join() === 'projects', 'the heading outlined');
    await js(wc, `window.__drop('[data-sb-head="projects"]')`);
    await until(async () => JSON.stringify(await tree()) === JSON.stringify([['Papers', []], ['Reading', []], ['Writing', []]]), 'Papers is at the top');

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
