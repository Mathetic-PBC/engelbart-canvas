'use strict';

// npm run build && npx electron scripts/smoke-next-workspace.cjs
// Runs the real app, hidden, against disposable data, and presses ⌘J (2026-11-13). It checks that the workspaces used
// last take turns, every one of them and round, with nothing typed in any; that one gone to by a click is then the
// front, and the next press where you came from; and, from the state.json ⌘J had stopped on (three workspaces used in
// another project since, this project's own all older than the hour), that this project's last three still take turns.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-next-smoke-'));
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
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(200);
};
/** ⌘J, then the workspace it went to (null when it stayed). */
async function next(wc) {
  const from = await here(wc);
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'j', modifiers: ['meta'] });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'j', modifiers: ['meta'] });
  for (let i = 0; i < 40; i++) { await pause(); const now = await here(wc); if (now && now !== from) { await pause(250); return now; } }
  return null;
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

    const made = await api(wc, `createProjectWithWelcome({name:'Turns', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'];
    const ids = [];
    for (const name of names) ids.push((await api(wc, `createWorkspace(${JSON.stringify(pid)}, ${JSON.stringify({ name, parentId: null })})`)).id);
    const [a] = ids;
    const nameOf = (id) => names[ids.indexOf(id)] || 'another';
    const elsewhere = await api(wc, `createProjectWithWelcome({name:'Elsewhere', directory:${JSON.stringify(root)}})`);
    const theirs = [];
    for (const name of ['One', 'Two', 'Three']) theirs.push((await api(wc, `createWorkspace(${JSON.stringify(elsewhere.project.id)}, ${JSON.stringify({ name, parentId: null })})`)).id);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    const iso = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
    // The app reopens where it was; being there is recorded as using it, which puts it at the front. → where it is
    const open = async (recent, at = null) => {
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, projectId: pid, ...(at ? { workspaceId: at } : {}), agents: [], recent }, null, 2));
      wc.reload();
      const opened = await until(async () => { const id = await here(wc).catch(() => null); return ids.includes(id) && (!at || id === at) ? id : null; }, 'the project open on a workspace');
      await until(async () => { const nav = await api(wc, 'nav()'); return nav.recent[0] && nav.recent[0].workspaceId === opened; }, 'being in it recorded as using it');
      await pause(300);
      return opened;
    };

    /* ------------------------------------------------ five used in the last hour, none typed in here */
    await open(ids.map((id, i) => ({ projectId: pid, workspaceId: id, at: iso(10 + i), wrote: null })), a);
    const round = [];
    for (let press = 0; press < 5; press += 1) round.push(await next(wc));
    assert.deepEqual(round.map(nameOf), ['Beta', 'Gamma', 'Delta', 'Epsilon', 'Alpha'], '⌘J goes through every workspace used in the last hour, and round');
    let nav = await api(wc, 'nav()');
    assert.deepEqual(nav.recent.filter((entry) => entry.projectId === pid).map((entry) => nameOf(entry.workspaceId)), names, 'turns keep the order');

    // Gone to by a click (a row of the sidebar that is not where you are): the front, and the next press is where you
    // came from, then on round.
    const rows = await js(wc, '[...document.querySelectorAll("[data-sb-project-row]")].filter((el)=>el.getBoundingClientRect().width).map((el)=>el.dataset.sbProjectRow)');
    const to = rows.find((id) => ids.includes(id) && id !== a && id !== ids[1]);
    assert.ok(to, `a row to click among ${JSON.stringify(rows.map(nameOf))}`);
    await click(wc, await spot(wc, `[data-sb-project-row="${to}"]`));
    await until(async () => (await here(wc)) === to, 'the clicked workspace open');
    await until(async () => (await api(wc, 'nav()')).recent[0].workspaceId === to, 'and at the front');
    await pause(300);
    const after = [];
    for (let press = 0; press < 5; press += 1) after.push(await next(wc));
    assert.deepEqual(after.map(nameOf), [...names.filter((name) => name !== nameOf(to)), nameOf(to)], 'clicked to it from Alpha: back to Alpha, then the others, and round');

    /* ------------------------------------------------ the state ⌘J had stopped on */
    const opened = await open([
      ...theirs.map((id, i) => ({ projectId: elsewhere.project.id, workspaceId: id, at: iso(1 + i) })),
      ...ids.map((id, i) => ({ projectId: pid, workspaceId: id, at: iso(200 + 100 * i) })),
    ]);
    const three = [opened, ...ids.filter((id) => id !== opened).slice(0, 2)]; // where it is, and the two used last before
    const stale = [];
    for (let press = 0; press < 4; press += 1) stale.push(await next(wc));
    assert.deepEqual(stale.map(nameOf), [three[1], three[2], three[0], three[1]].map(nameOf), 'none used in the last hour: this project\'s last three take turns, whatever was used elsewhere since');
    nav = await api(wc, 'nav()');
    assert.deepEqual(nav.recent.filter((entry) => entry.projectId === pid).map((entry) => nameOf(entry.workspaceId)), three.map(nameOf));
    assert.equal(nav.recent.filter((entry) => entry.projectId === elsewhere.project.id).length, 3, 'and the other project keeps its own three');
    console.log('next workspace smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
