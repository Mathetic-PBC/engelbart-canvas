'use strict';

// npm run build && npx electron scripts/smoke-beside-stays.cjs
// The pane beside stays with the document it was opened beside (2026-11-22, Hudson: "If I have 2 notes side by side,
// allow them to just stay side by side ... If I go to a new tab and then go back, it gets rid of the side by side").
// The real app, hidden, against disposable data: a mention clicked opens a document beside the one in front; a note's
// tab is gone to (it has nothing beside it) and the first tab come back to, and the two are side by side again; the
// same after the window is loaded again; closed with its ×, the pane stays closed.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-beside-smoke-'));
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
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const api = (wc, call) => js(wc, `window.engelbartAPI.${call}`);
const here = (wc) => js(wc, '(document.querySelector("[data-workspace-here]")||{dataset:{}}).dataset.workspaceHere||null');
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+Math.min(r.width/2,40)),y:Math.round(r.y+r.height/2)};})()`);
const click = async (wc, selector) => {
  const { x, y } = await until(() => spot(wc, selector), selector);
  wc.focus(); await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(300);
};
// the panes drawn in the middle: each one's label ("Document", "Workspace: Other")
const panes = (wc) => js(wc, '[...document.querySelectorAll("[data-doc-column] [data-doc-pane]")].map((el)=>el.getAttribute("aria-label"))');
const front = (wc) => js(wc, '(document.querySelector("[data-doc-column] [data-doc-pane=\\"0\\"] [data-doc-title]")||{}).textContent||(document.querySelector("[data-doc-column] [data-doc-pane=\\"0\\"] [data-doc-title]")||{}).value||""');

app.whenReady().then(async () => {
  let failed = false;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    win.setSize(1440, 900);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');

    const made = await api(wc, `createProjectWithWelcome({name:'Side by side', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const first = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'First', parentId:null})`)).id;
    const other = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'Other', parentId:null})`)).id;
    const note = (await api(wc, `createNote(${JSON.stringify(pid)}, {name:'A note of its own', workspaceId:${JSON.stringify(first)}})`)).id;
    await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'workspace', workspaceId:${JSON.stringify(first)}}, ${JSON.stringify(`Opening line.\n\nSee @[Other](ws:${other}) for the rest.\n\nLast line.\n`)})`);
    await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'workspace', workspaceId:${JSON.stringify(other)}}, 'The other document.\\n')`);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: first }));
    const load = async () => {
      wc.reload();
      await until(async () => (await here(wc).catch(() => null)) === first, 'the project open on First');
      await until(async () => (await panes(wc).catch(() => [])).length >= 1, 'the document');
      await pause(600);
    };
    await load();
    assert.deepEqual(await panes(wc), ['Document'], 'one document to begin with');

    /* ------------------------------------------------ a mention clicked: two side by side */
    await click(wc, `[data-doc-pane="0"] [data-ws="${other}"]`);
    await until(async () => (await panes(wc)).length === 2, 'the mentioned document beside');
    assert.deepEqual(await panes(wc), ['Document', 'Workspace: Other']);
    console.log('PASS a mention clicked opens its document beside the one in front');

    /* ------------------------------------------------ another tab, and back */
    await click(wc, `[data-sb-tree-note="${note}"]`);
    await until(() => js(wc, `!!document.querySelector('[data-doc-tab="${note}"]')`), 'the note\'s tab');
    await until(async () => (await panes(wc)).length === 1, 'the note alone: nothing was opened beside it');
    await click(wc, '[data-doc-tab="ws"]');
    await until(async () => (await panes(wc)).length === 2, 'back on the first tab, the two are side by side again');
    assert.deepEqual(await panes(wc), ['Document', 'Workspace: Other']);
    assert.match(await js(wc, 'document.querySelector("[data-doc-pane=\\"1\\"]").textContent'), /The other document/, 'and it shows its document');
    console.log('PASS gone to another tab and come back, the two are still side by side');

    /* ------------------------------------------------ another project place, and back; the window loaded again */
    // In a project the sidebar's tree draws only the way down to it (2026-11-30): the other one is behind Projects' More.
    const goVia = async (id) => { await click(wc, '[data-sb-more="projects"]'); await click(wc, `[data-sb-panel="projects"] [data-tree-project="${id}"]`); };
    await goVia(other);
    await until(async () => (await here(wc)) === other, 'Other, gone to');
    assert.equal((await panes(wc)).length, 1, 'Other has nothing beside it');
    await goVia(first);
    await until(async () => (await here(wc)) === first, 'First again');
    await until(async () => (await panes(wc)).length === 2, 'side by side after going to another project and back');
    await load();
    await until(async () => (await panes(wc)).length === 2, 'side by side after the window is loaded again');
    assert.deepEqual(await panes(wc), ['Document', 'Workspace: Other']);
    console.log('PASS and after going to another project and back, and after the window is loaded again');

    /* ------------------------------------------------ closed: it stays closed */
    await click(wc, '[data-pane-close="1"]');
    await until(async () => (await panes(wc)).length === 1, 'the pane closed');
    await click(wc, `[data-doc-tab="${note}"]`);
    await pause(300);
    await click(wc, '[data-doc-tab="ws"]');
    await pause(500);
    assert.deepEqual(await panes(wc), ['Document'], 'closed with its ×, it is not back');
    await load();
    assert.deepEqual(await panes(wc), ['Document'], 'nor after the window is loaded again');
    console.log('PASS closed with its ×, the pane stays closed');
    console.log('beside stays smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('beside stays smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
