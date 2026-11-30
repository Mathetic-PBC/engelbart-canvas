'use strict';

// npm run build && npx electron scripts/smoke-next-workspace.cjs
// Runs the real app, hidden, against disposable data, and presses ⌘J (2026-11-13; 2026-11-22, Hudson: "I don't like how
// Command+J includes ones that I just click on ... There should always be at least three ... They should persist even
// for weeks"). It checks that the three workspaces worked in last take turns though that was weeks ago; that one only
// gone to (by a click, or kept as gone to before) is not among them; that renaming one makes it one; that with one
// worked in ⌘J still has three places; and that another project's take none of this project's three.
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
    // The app reopens where it was. Being there is not using it (2026-11-22): state.json's `recent` stays as written. → where it is
    const open = async (recent, at = null) => {
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, projectId: pid, ...(at ? { workspaceId: at } : {}), agents: [], recent }, null, 2));
      wc.reload();
      const opened = await until(async () => { const id = await here(wc).catch(() => null); return ids.includes(id) && (!at || id === at) ? id : null; }, 'the project open on a workspace');
      await pause(500);
      return opened;
    };
    const mine = async () => (await api(wc, 'nav()')).recent.filter((entry) => entry.projectId === pid).map((entry) => nameOf(entry.workspaceId));
    const weeks = (n) => iso(n * 7 * 24 * 60);
    const [, b, c, d, e] = ids;

    /* ------------------------------------------------ three worked in weeks ago; one only gone to a minute ago */
    await open([
      { projectId: pid, workspaceId: d, at: iso(1), wrote: null }, // gone to (as kept from 2026-11-13 to 22): not one of ⌘J's
      { projectId: pid, workspaceId: a, at: weeks(3), wrote: weeks(3) },
      { projectId: pid, workspaceId: b, at: weeks(4), wrote: weeks(4) },
      { projectId: pid, workspaceId: c, at: weeks(5), wrote: weeks(5) },
    ], d);
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma'], 'the three worked in last, weeks ago; the one only gone to is not among them');
    const round = [];
    for (let press = 0; press < 4; press += 1) round.push(await next(wc));
    assert.deepEqual(round.map(nameOf), ['Alpha', 'Beta', 'Gamma', 'Alpha'], '⌘J goes through the three worked in, and round; never to the one only gone to');
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma'], 'turns change nothing');
    console.log('PASS the last three worked in stay for weeks; ⌘J goes round them');

    // Gone to by a click (a row of the sidebar's Projects More: in a project, the sidebar's tree draws only the way down
    // to it, 2026-11-30): still not one of them, and ⌘J goes to the first of the three.
    await click(wc, await until(() => spot(wc, '[data-sb-more="projects"]'), 'the Projects More'));
    await click(wc, await until(() => spot(wc, `[data-sb-panel="projects"] [data-tree-project="${e}"]`), 'Epsilon in the Projects panel'));
    await until(async () => (await here(wc)) === e, 'the clicked workspace open');
    await pause(600);
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma'], 'clicked on: not among ⌘J\'s');
    assert.equal(nameOf(await next(wc)), 'Alpha', 'from one only clicked on, ⌘J goes to the one worked in last');
    console.log('PASS a workspace only clicked on is not one of ⌘J\'s');

    // Renamed: something was done with it. It is the first of them; the oldest of the three leaves.
    await api(wc, `renameWorkspace(${JSON.stringify(pid)}, ${JSON.stringify(e)}, 'Epsilon renamed')`);
    await until(async () => (await mine())[0] === 'Epsilon', 'the renamed workspace is the first of ⌘J\'s');
    assert.deepEqual(await mine(), ['Epsilon', 'Alpha', 'Beta']);
    console.log('PASS renaming one makes it one of ⌘J\'s');

    /* ------------------------------------------------ fewer than three worked in: filled to three */
    await open([{ projectId: pid, workspaceId: a, at: weeks(6), wrote: weeks(6) }], a);
    assert.deepEqual(await mine(), ['Alpha'], 'one worked in');
    const filled = [];
    for (let press = 0; press < 3; press += 1) filled.push(await next(wc));
    assert.ok(filled[0] && filled[1] && filled[0] !== filled[1] && ![filled[0], filled[1]].includes(a), `⌘J has two more places to go to (${filled.map(nameOf)})`);
    assert.equal(filled[2], a, 'and round to the one worked in');
    assert.ok(filled.slice(0, 2).includes(e), `the one changed last on disk (renamed) is one of the two (${filled.map(nameOf)})`);
    assert.deepEqual(await mine(), ['Alpha'], 'going round wrote nothing');
    console.log('PASS with one worked in, ⌘J still has three places: the others by when they last changed');

    /* ------------------------------------------------ another project's take none of this one's three */
    await open([
      ...theirs.map((id, i) => ({ projectId: elsewhere.project.id, workspaceId: id, at: iso(1 + i) })),
      ...ids.map((id, i) => ({ projectId: pid, workspaceId: id, at: iso(200 + 100 * i) })),
    ]);
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma'], 'none used in the last hour: this project\'s last three, whatever was used elsewhere since');
    assert.equal((await api(wc, 'nav()')).recent.filter((entry) => entry.projectId === elsewhere.project.id).length, 3, 'and the other project keeps its own three');
    console.log('next workspace smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
