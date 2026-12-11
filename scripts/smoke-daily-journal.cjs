'use strict';

// npm run build && npx electron scripts/smoke-daily-journal.cjs
// Runs the real app, hidden, against disposable data (2026-11-13): a project's menu (a right click on its row in the
// sidebar) offers Create daily journal; chosen, a project named mm-dd-yyyy for today is made in it and gone to, the
// menu then offers Stop daily journal, and choosing Create again on the same day makes no second one.
// ENGELBART_JOURNAL_SHOTS=<dir> saves pictures.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-journal-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS_FAKE = JSON.stringify({ claude: '2.1.300', codex: '0.155.1' });
process.env.ENGELBART_WEB_PDFS = 'off';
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
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width)return null;return{x:Math.round(r.x+Math.min(r.width/2,60)),y:Math.round(r.y+r.height/2)};})()`);
const click = async (wc, { x, y }, button = 'left') => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button, clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button, clickCount: 1, x, y });
  if (button === 'right') wc.sendInputEvent({ type: 'contextMenu', x, y });
  await pause(250);
};
const menu = (wc) => js(wc, '[...document.querySelectorAll("[role=menuitem]")].map((el)=>el.textContent.trim())');
const SHOTS = process.env.ENGELBART_JOURNAL_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await pause(220);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
}
/** A right click on the project's row, then the menu's row that starts with `label`. */
async function choose(wc, id, label) {
  await click(wc, await until(() => spot(wc, `[data-sb-project-row="${id}"]`), 'the project\'s row'), 'right');
  const items = await until(async () => { const list = await menu(wc); return list.length ? list : null; }, 'the project\'s menu');
  const at = await js(wc, `(()=>{const el=[...document.querySelectorAll("[role=menuitem]")].find((el)=>el.textContent.trim().startsWith(${JSON.stringify(label)}));if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  return { items, at };
}

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    win.setSize(1440, 900);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');

    const made = await api(wc, `createProjectWithWelcome({name:'Days', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const journal = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'Journaling', parentId:null})`)).id;
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: journal }));
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === journal, 'the project open on Journaling');
    await pause(400);

    const now = new Date(), two = (n) => String(n).padStart(2, '0');
    const today = `${two(now.getMonth() + 1)}-${two(now.getDate())}-${now.getFullYear()}`;
    const kids = async () => { const tree = await api(wc, `loadProject(${JSON.stringify(pid)})`); return tree.workspaces.find((node) => node.id === journal).children; };

    const first = await choose(wc, journal, 'Create daily journal');
    assert.deepEqual(first.items, ['Open', 'Create project within Journaling', 'Create daily journal', 'Rename', 'Delete']);
    await shot(wc, '1-menu');
    await click(wc, first.at);
    const day = await until(async () => { const list = await kids(); return list.length ? list[0] : null; }, 'today\'s project made');
    assert.equal(day.name, today);
    await until(async () => (await here(wc)) === day.id, 'and gone to');
    await until(() => spot(wc, `[data-sb-project-row="${day.id}"]`), 'and in the sidebar under the journal');
    await shot(wc, '2-today');

    const second = await choose(wc, journal, 'Stop daily journal');
    assert.ok(second.at, `the menu now offers Stop daily journal: ${JSON.stringify(second.items)}`);
    assert.equal(second.items.includes('Create daily journal'), false);
    await shot(wc, '3-menu-on');
    await click(wc, second.at);
    await until(async () => { const tree = await api(wc, `loadProject(${JSON.stringify(pid)})`); return tree.workspaces.find((node) => node.id === journal).journal === false; }, 'stopped');
    const third = await choose(wc, journal, 'Create daily journal');
    await click(wc, third.at);
    await until(async () => { const tree = await api(wc, `loadProject(${JSON.stringify(pid)})`); return tree.workspaces.find((node) => node.id === journal).journal === true; }, 'a journal again');
    await pause(300);
    assert.deepEqual((await kids()).map((node) => node.name), [today], 'the same day: the one there is, no second');

    /* ------------------------------------------------ the newest on top (2026-11-17) */
    // Hudson, of a journal whose latest days were behind More: "the newest should be on top". Seven days of years ago
    // are made now, out of order and one named as his first were (two digits of the year): each stands at its date,
    // under today's, and what is behind More is the oldest.
    for (const name of ['01-03-2020', '01-07-20', '01-01-2020', '01-06-2020', '01-02-2020', '01-05-2020', '01-04-2020']) await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, parentId:${JSON.stringify(journal)}})`);
    const byDay = [today, '01-07-20', '01-06-2020', '01-05-2020', '01-04-2020', '01-03-2020', '01-02-2020', '01-01-2020'];
    assert.deepEqual((await kids()).map((node) => node.name), byDay, 'the tree lists a journal\'s days from the latest back');
    // In today's project the sidebar draws only the way down to it (2026-11-30): the days are drawn in the journal itself.
    await click(wc, await until(() => spot(wc, `[data-sb-project-row="${journal}"]`), 'the journal\'s row'));
    await until(async () => (await here(wc)) === journal, 'in the journal');
    await pause(400);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector('[data-sb-children="${journal}"] [data-sb-project-row]')`).catch(() => false), 'the sidebar again, the journal open');
    await pause(500);
    const ids = new Map((await kids()).map((node) => [node.id, node.name]));
    // The section is as long as the sidebar has room for (2026-11-17, project notes): in this window every day has a
    // line, the latest on top; in the shortest window the app allows, the latest keep theirs and the older are behind More.
    const days = async () => (await js(wc, `[...document.querySelectorAll('[data-sb-children="${journal}"] [data-sb-project-row]')].map((row) => row.dataset.sbProjectRow)`)).map((id) => ids.get(id));
    const roomy = await days();
    assert.deepEqual(roomy, byDay.slice(0, roomy.length), `the sidebar draws the latest days, today on top: ${JSON.stringify(roomy)}`);
    assert.equal(await js(wc, `!!document.querySelector('[data-sb-more="${journal}"]')`), roomy.length < byDay.length, 'a More only when a day has no line');
    // eight days and the two projects above them are the ten lines the section never goes under: four older days more
    const older = ['12-31-2019', '12-30-2019', '12-29-2019', '12-28-2019'];
    for (const name of older) { const one = await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, parentId:${JSON.stringify(journal)}})`); ids.set(one.id, name); }
    byDay.push(...older);
    win.setSize(1440, 560);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector('[data-sb-children="${journal}"] [data-sb-project-row]')`).catch(() => false), 'the sidebar again, in a short window');
    const drawn = await until(async () => { const list = await days(); return list.length < byDay.length && await js(wc, `!!document.querySelector('[data-sb-more="${journal}"]')`) ? list : null; }, 'the older days behind More in a short window');
    assert.ok(drawn.length >= 1, `some of the days are drawn: ${JSON.stringify(drawn)}`);
    assert.deepEqual(drawn, byDay.slice(0, drawn.length), 'the latest days keep their lines, today on top');
    console.log(`PASS a journal's days are listed from the latest back, in the tree and in the sidebar (${drawn.join(', ')}; ${byDay.length - drawn.length} behind More)`);
    console.log('daily journal smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
