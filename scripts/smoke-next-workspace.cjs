'use strict';

// npm run build && npx electron scripts/smoke-next-workspace.cjs
// Runs the real app, hidden, against disposable data, and presses ⌘J (2026-11-13; 2026-11-22, Hudson: "I don't like how
// Command+J includes ones that I just click on ... There should always be at least three ... They should persist even
// for weeks"; 2026-11-30: "i had more than one project today and like even subprojects more than three and more than an
// hour and cmd j didnt save it"). It checks that ⌘J goes round every place worked in during the last 24 hours, in two
// top-level projects and their sub-projects, six of them hours apart, opening the other project where it goes there; that
// on a quiet day it goes round the three worked in last though that was weeks ago; that one only gone to (by a click, or
// kept as gone to before) is not among them; that renaming one makes it one; and that with one worked in ever ⌘J still
// has three places.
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
  for (let i = 0; i < 160; i++) { await pause(); const now = await here(wc).catch(() => null); if (now && now !== from) { await pause(400); return now; } }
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
    const sub = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, ${JSON.stringify({ name: 'Sub one', parentId: a })})`)).id;
    const deeper = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, ${JSON.stringify({ name: 'Deeper', parentId: sub })})`)).id;
    const named = new Map([[sub, 'Sub one'], [deeper, 'Deeper']]);
    const nameOf = (id) => names[ids.indexOf(id)] || named.get(id) || 'another';
    const elsewhere = await api(wc, `createProjectWithWelcome({name:'Elsewhere', directory:${JSON.stringify(root)}})`);
    const theirs = [];
    for (const name of ['One', 'Two', 'Three']) theirs.push((await api(wc, `createWorkspace(${JSON.stringify(elsewhere.project.id)}, ${JSON.stringify({ name, parentId: null })})`)).id);
    theirs.forEach((id, i) => named.set(id, ['One', 'Two', 'Three'][i]));
    const stateFile = path.join(root, '.engelbart', 'state.json');
    const iso = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
    // The app reopens where it was. Being there is not using it (2026-11-22): state.json's `recent` stays as written. → where it is
    const open = async (recent, at = null) => {
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, projectId: pid, ...(at ? { workspaceId: at } : {}), agents: [], recent }, null, 2));
      wc.reload();
      const opened = await until(async () => { const id = await here(wc).catch(() => null); return [...ids, sub, deeper].includes(id) && (!at || id === at) ? id : null; }, 'the project open on a workspace');
      await pause(500);
      return opened;
    };
    const mine = async () => (await api(wc, 'nav()')).recent.filter((entry) => entry.projectId === pid).map((entry) => nameOf(entry.workspaceId));
    const weeks = (n) => iso(n * 7 * 24 * 60);
    const [, b, c, d, e] = ids;

    /* ------------------------------------------------ a quiet day: the three worked in last, weeks ago; one only gone to a minute ago */
    await open([
      { projectId: pid, workspaceId: d, at: iso(1), wrote: null }, // gone to (as kept from 2026-11-13 to 22): not one of ⌘J's
      { projectId: pid, workspaceId: a, at: weeks(3), wrote: weeks(3) },
      { projectId: pid, workspaceId: b, at: weeks(4), wrote: weeks(4) },
      { projectId: pid, workspaceId: c, at: weeks(5), wrote: weeks(5) },
      { projectId: pid, workspaceId: sub, at: weeks(6), wrote: weeks(6) },
    ], d);
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma', 'Sub one'], 'all worked in, weeks ago; the one only gone to is not among them');
    const round = [];
    for (let press = 0; press < 4; press += 1) round.push(await next(wc));
    assert.deepEqual(round.map(nameOf), ['Alpha', 'Beta', 'Gamma', 'Alpha'], '⌘J goes through the three worked in last, and round; never to the one only gone to');
    console.log('PASS on a quiet day the last three worked in, weeks ago, take turns');

    // Gone to by a click (a row of the sidebar): still not one of them, and ⌘J goes to the first of the three.
    const rows = await js(wc, '[...document.querySelectorAll("[data-sb-project-row]")].filter((el)=>el.getBoundingClientRect().width).map((el)=>el.dataset.sbProjectRow)');
    assert.ok(rows.includes(e), `Epsilon's row among ${JSON.stringify(rows.map(nameOf))}`);
    await click(wc, await spot(wc, `[data-sb-project-row="${e}"]`));
    await until(async () => (await here(wc)) === e, 'the clicked workspace open');
    await pause(600);
    assert.deepEqual(await mine(), ['Alpha', 'Beta', 'Gamma', 'Sub one'], 'clicked on: not among ⌘J\'s');
    assert.equal(nameOf(await next(wc)), 'Alpha', 'from one only clicked on, ⌘J goes to the one worked in last');
    console.log('PASS a workspace only clicked on is not one of ⌘J\'s');

    // Renamed: something was done with it. It is the first of them, and today's one: ⌘J goes to it and the two worked in last.
    await api(wc, `renameWorkspace(${JSON.stringify(pid)}, ${JSON.stringify(e)}, 'Epsilon renamed')`);
    await until(async () => (await mine())[0] === 'Epsilon', 'the renamed workspace is the first of ⌘J\'s');
    assert.deepEqual(await mine(), ['Epsilon', 'Alpha', 'Beta', 'Gamma', 'Sub one']);
    const renamed = [];
    for (let press = 0; press < 3; press += 1) renamed.push(await next(wc));
    assert.deepEqual(renamed.map(nameOf), ['Beta', 'Epsilon', 'Alpha'], `from Alpha: today's one and the two worked in last before it, round (${renamed.map(nameOf)})`);
    console.log('PASS renaming one makes it one of ⌘J\'s');

    /* ------------------------------------------------ fewer than three worked in: filled to three */
    await open([{ projectId: pid, workspaceId: a, at: weeks(6), wrote: weeks(6) }], a);
    assert.deepEqual(await mine(), ['Alpha'], 'one worked in');
    const filled = [];
    for (let press = 0; press < 3; press += 1) filled.push(await next(wc));
    assert.ok(filled[0] && filled[1] && filled[0] !== filled[1] && ![filled[0], filled[1]].includes(a), `⌘J has two more places to go to (${filled.map(nameOf)})`);
    assert.equal(filled[2], a, 'and round to the one worked in');
    assert.deepEqual(filled.slice(0, 2).map(nameOf).sort(), ['Deeper', 'Sub one'], `the two changed last on disk, made after the others (${filled.map(nameOf)})`);
    assert.deepEqual(await mine(), ['Alpha'], 'going round wrote nothing');
    console.log('PASS with one worked in, ⌘J still has three places: the others by when they last changed');

    /* ------------------------------------------------ a day's work: two projects, sub-projects, six places, hours apart
       (last: a window ⌘J took to another project reopens there, so open() would not land where it is told) */
    const hours = (n) => iso(n * 60);
    const worked = (projectId, workspaceId, h) => ({ projectId, workspaceId, at: hours(h), wrote: hours(h) });
    const E = elsewhere.project.id;
    const dayList = [
      worked(pid, a, 0.05), worked(E, theirs[0], 0.7), worked(pid, sub, 1.5), worked(pid, deeper, 3), worked(E, theirs[1], 7), worked(pid, b, 23),
      worked(pid, c, 26), worked(pid, d, 24 * 21), // past the day: not among today's
    ];
    await open(dayList, a);
    const all = async () => (await api(wc, 'nav()')).recent.map((entry) => nameOf(entry.workspaceId));
    assert.deepEqual(await all(), ['Alpha', 'One', 'Sub one', 'Deeper', 'Two', 'Beta', 'Gamma', 'Delta'], 'every place worked in is kept, of both projects, weeks old too');
    const day = [];
    for (let press = 0; press < 7; press += 1) day.push(await next(wc));
    assert.deepEqual(day.map(nameOf), ['One', 'Sub one', 'Deeper', 'Two', 'Beta', 'Alpha', 'One'], `⌘J goes round all six of the last 24 hours, into the other project and back (${day.map(nameOf)})`);
    assert.ok(await js(wc, '(document.querySelector(\'[data-sb-trigger="project"]\')||{textContent:""}).textContent.includes("Elsewhere")'), 'the other project is open where ⌘J went');
    assert.deepEqual(await all(), ['Alpha', 'One', 'Sub one', 'Deeper', 'Two', 'Beta', 'Gamma', 'Delta'], 'turns change nothing');
    assert.equal(nameOf(await next(wc)), 'Sub one', 'and back into this project');
    console.log('PASS a day across two projects and their sub-projects: ⌘J goes round all six, hours apart');

    console.log('next workspace smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
