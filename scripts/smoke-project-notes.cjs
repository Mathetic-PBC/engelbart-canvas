'use strict';

// npm run build && npx electron scripts/smoke-project-notes.cjs
// Runs the real app, hidden, against disposable data (2026-11-17): a note is in the sidebar's Projects under the project
// it was made in, beside that project's own projects; a level that holds both shows each row's icon and a level of one
// kind shows none; the notes drawn there have left Sources; New note makes one in the project you are in and its row
// comes into sight; + on a project still makes a project; and the section is as long as the sidebar has room for (more
// than ten rows in a tall window, ten in a short one). Since 2026-11-30, in a project the tree is only the way down to it
// and what it holds: the projects above draw neither their notes nor their other projects, and nothing is drawn in
// their place; the level-2 shortlist stays, the others folded.
// ENGELBART_NOTES_SHOTS=<dir> saves pictures.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-project-notes-smoke-'));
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
  await pause(250);
};
// The Projects section as drawn: each row's kind, id, whether it has an icon, and the More rows.
const section = (wc) => js(wc, `(()=>{const list=document.querySelector('[data-sb-projects]');if(!list)return null;
  return [...list.querySelectorAll('.sb-row')].map((el)=>({
    kind: el.dataset.sbProjectRow ? 'project' : el.dataset.sbTreeNote ? 'note' : 'more',
    id: el.dataset.sbProjectRow || el.dataset.sbTreeNote || el.dataset.sbMore || null,
    level: el.dataset.level || null,
    under: el.dataset.sbNoteIn || null,
    icon: !!el.querySelector('[data-sb-row-icon], :scope > span > svg'),
    name: (el.textContent||'').trim(),
  }));})()`);
const sources = (wc) => js(wc, '[...document.querySelectorAll("[data-sb-section=sources] [data-sb-source]")].map((el)=>el.textContent.trim())');
const SHOTS = process.env.ENGELBART_NOTES_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await pause(220);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
}

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    win.setSize(1440, 1100);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');

    const made = await api(wc, `createProjectWithWelcome({name:'Engelbart', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const make = async (name, parentId = null) => (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, parentId:${JSON.stringify(parentId)}})`)).id;
    const note = async (name, workspaceId) => (await api(wc, `createNote(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, workspaceId:${JSON.stringify(workspaceId)}})`)).id;
    const ui = await make('User Interface');
    const sidebar = await make('Sidebar', ui);
    const icons = await make('Iconography', sidebar);
    const popups = await make('Popups', ui);
    for (const name of ['Agents', 'Library', 'User studies', 'Fundraising']) await make(name);
    // Sidebar holds a project and five notes (a mixed level); Popups holds notes alone; User Interface holds a note beside its projects.
    const inSidebar = [];
    for (const name of ['Names for levels of recursion', 'Copy button', 'Central organizer', 'Creating child projects', 'Row budget', 'Hover cards', 'Drag into', 'Chevrons', 'Counts']) { inSidebar.push(await note(name, sidebar)); await pause(15); }
    const inPopups = [await note('Popup placement', popups), await note('Escape closes', popups)];
    const inUi = await note('Ad hoc changes', ui);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: sidebar }));
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === sidebar, 'the project open on Sidebar');
    await until(async () => { const rows = await section(wc); return rows && rows.some((row) => row.kind === 'note') ? rows : null; }, 'notes in the tree');
    await pause(500);
    await shot(wc, '1-sidebar');

    // Where you are: Sidebar's own project, then its notes, the one made last first, each with its icon.
    let rows = await section(wc);
    const under = (id) => rows.filter((row) => row.under === id).map((row) => row.id);
    const drawn = (id) => rows.some((row) => row.id === id);
    assert.deepEqual(under(sidebar), [...inSidebar].reverse(), `Sidebar's notes, newest first: ${JSON.stringify(rows)}`);
    const at = (id) => rows.findIndex((row) => row.id === id);
    assert.ok(at(icons) > at(sidebar) && at(icons) < at(inSidebar[0]), 'its project before its notes');
    assert.equal(rows.find((row) => row.id === icons).icon, true, 'beside notes, the project shows its icon');
    assert.ok(rows.filter((row) => row.under === sidebar).every((row) => row.icon), 'and so does each note');
    // Above where you are (2026-11-30): User Interface draws only Sidebar, not its note or Popups; the one row on User
    // Interface's level draws no icon. The level-2 shortlist stays, the others folded.
    assert.equal(at(sidebar), at(ui) + 1, `Sidebar right under User Interface: ${JSON.stringify(rows)}`);
    assert.deepEqual(under(ui), [], 'User Interface\'s note is not drawn');
    assert.equal(drawn(popups), false, 'nor Popups');
    assert.equal(rows.filter((row) => row.kind === 'project' && row.level !== '2' && row.id !== sidebar && row.id !== icons).length, 0, `below level 2, only the way down and what Sidebar holds: ${JSON.stringify(rows)}`);
    assert.ok(rows.filter((row) => row.kind === 'project' && row.level === '2').length >= 3, 'the level-2 shortlist');
    assert.equal(rows.find((row) => row.id === sidebar).icon, false, 'alone on its level: no icon');
    // Room: the window is tall, so the section is past ten rows and nothing is behind a More.
    assert.ok(rows.length > 10, `more than ten rows in a tall window: ${rows.length}`);
    assert.equal(rows.some((row) => row.kind === 'more'), false, `nothing behind More: ${JSON.stringify(rows.filter((row) => row.kind === 'more'))}`);
    const fits = await js(wc, '(()=>{const s=document.querySelector("[data-sb-scroll]");return s.scrollHeight<=s.clientHeight+1;})()');
    assert.equal(fits, true, 'and the sidebar does not scroll for it');
    // Sources: the project's folder no longer lists the notes made here.
    assert.deepEqual((await sources(wc)).filter((name) => ['Names for levels of recursion', 'Copy button', 'Row budget'].includes(name)), [], 'the notes in the tree have left Sources');

    // New note: made in the project you are in, at the top of its notes, in sight.
    await click(wc, await until(() => spot(wc, '[data-sb-new-note]'), 'New note'));
    rows = await until(async () => { const list = await section(wc); return list.filter((row) => row.under === sidebar).length === inSidebar.length + 1 ? list : null; }, 'the new note under Sidebar');
    const fresh = rows.find((row) => row.under === sidebar);
    assert.match(fresh.name, /^Untitled Note/, 'the one made last is first');
    const tree = await api(wc, `loadProject(${JSON.stringify(pid)})`);
    assert.equal(tree.notes.find((one) => one.id === fresh.id).workspaceId, sidebar, 'made where you are');
    await shot(wc, '2-new-note');

    // Up the way to User Interface: now its projects and its note are drawn, and Sidebar's notes are put away.
    await click(wc, await until(() => spot(wc, `[data-sb-project-row="${ui}"]`), 'User Interface'));
    await until(async () => (await here(wc)) === ui, 'in User Interface');
    rows = await until(async () => { const list = await section(wc); return list.some((row) => row.under === ui) ? list : null; }, 'User Interface\'s note');
    assert.deepEqual(rows.filter((row) => row.under === ui).map((row) => row.id), [inUi]);
    assert.ok([sidebar, popups].every((id) => rows.some((row) => row.id === id)), 'its two projects');
    assert.deepEqual(rows.filter((row) => row.under === sidebar), [], 'Sidebar folded: its notes are put away');
    assert.equal(rows.find((row) => row.id === popups).icon, true, 'its level holds both kinds: icons');
    await shot(wc, '3-user-interface');

    // A level of notes alone: Popups, gone to, opens onto its two notes and draws no icon for them; User Interface's
    // note and Sidebar are no longer drawn.
    await click(wc, await until(() => spot(wc, `[data-sb-project-row="${popups}"]`), 'Popups'));
    await until(async () => (await here(wc)) === popups, 'in Popups');
    rows = await until(async () => { const list = await section(wc); return list.some((row) => row.under === popups) && !list.some((row) => row.under === ui) ? list : null; }, 'Popups\' notes alone');
    assert.deepEqual(rows.filter((row) => row.under === popups).map((row) => row.id), [...inPopups].reverse());
    assert.ok(rows.filter((row) => row.under === popups).every((row) => !row.icon), 'notes alone: no icons');
    assert.equal(rows.some((row) => row.id === sidebar), false, 'Sidebar, beside Popups, is not drawn');
    await shot(wc, '4-popups');

    // + on a project still makes a project: the dialog that names one opens.
    await js(wc, `document.querySelector('[data-sb-new-child="${popups}"]').click()`);
    await until(() => js(wc, '!!document.querySelector("[data-name-create]")'), 'the Create project dialog');
    await js(wc, '[...document.querySelectorAll("button")].find((el)=>el.textContent.trim()==="Cancel").click()');
    await until(() => js(wc, '!document.querySelector("[data-name-create]")'), 'the dialog put away');

    // A short window (the smallest the app allows): the section keeps to ten lines, and what has no line is behind a More.
    win.setSize(1440, 560);
    await pause(300);
    await click(wc, await until(() => spot(wc, `[data-sb-project-row="${ui}"]`), 'User Interface'));
    await until(async () => (await here(wc)) === ui, 'in User Interface');
    await click(wc, await until(() => spot(wc, `[data-sb-project-row="${sidebar}"]`), 'Sidebar'));
    await until(async () => (await here(wc)) === sidebar, 'in Sidebar');
    rows = await until(async () => { const list = await section(wc); return list.length <= 10 && list.some((row) => row.kind === 'more') ? list : null; }, 'ten lines in a short window');
    assert.ok(rows.some((row) => row.id === sidebar), 'where you are is still drawn');
    await shot(wc, '5-short');

    console.log(`project notes smoke: ok (${JSON.stringify({ tall: 'more than ten', short: rows.length })})`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
