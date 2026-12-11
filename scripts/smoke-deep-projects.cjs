'use strict';

// npm run build && npx electron scripts/smoke-deep-projects.cjs
// Runs the real app, hidden, against disposable data (2026-11-30): projects nest past the old fourth level (Hudson: "Get
// rid of the limit of the number of child projects. It's silly."). A tree ten levels deep under the top-level project,
// with notes at several levels, in a narrow sidebar (220px, the least it takes). Levels 2 to 5 step in as they always did;
// past the fifth a level takes no step and its rows carry their number (the prototype's B, chosen 2026-12-11: every
// tree that existed before looks as it did, and a deep one keeps its names readable; A's steps lost the names from
// level 6 down at this width, C folded the way away). Then the + on the deepest row, the hover card of a deep project,
// Projects' More panel, the clock's crumbs and Switch project, and one more level made and a project dragged into the
// deepest one.
// ENGELBART_DEPTH_SHOTS=<dir> saves pictures (the sidebar alone, and each panel).
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-deep-projects-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS_FAKE = JSON.stringify({ claude: '2.1.300', codex: '0.155.1' });
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
// ENGELBART_DEPTH_DARK=1: the app dark, as Hudson's is (appearance.json in the disposable data root, read at launch)
if (process.env.ENGELBART_DEPTH_DARK === '1') { fs.mkdirSync(path.join(root, '.engelbart'), { recursive: true }); fs.writeFileSync(path.join(root, '.engelbart', 'appearance.json'), '{ "dark": true }\n'); }
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const here = (wc) => js(wc, '(document.querySelector("[data-workspace-here]")||{dataset:{}}).dataset.workspaceHere||null');
const rect = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width)return null;return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};})()`);
const press = async (wc, selector) => {
  const r = await until(() => rect(wc, selector), selector);
  const x = Math.round(r.x + Math.min(r.width / 2, 60)), y = Math.round(r.y + r.height / 2);
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(250);
};
// The Projects section as drawn: each row's id, its name, its label's left edge and width, and its level number.
const section = (wc) => js(wc, `(()=>{const list=document.querySelector('[data-sb-projects]');if(!list)return null;
  return [...list.querySelectorAll('.sb-row')].map((el)=>{const label=[...el.children].find((c)=>c.tagName==='SPAN'&&!c.dataset.sbLevel&&c.textContent.trim());const r=(label||el).getBoundingClientRect();
    return { kind: el.dataset.sbProjectRow ? 'project' : el.dataset.sbTreeNote ? 'note' : 'more', id: el.dataset.sbProjectRow || el.dataset.sbTreeNote || el.dataset.sbMore || null,
      name: ((label||el).textContent||'').trim(), left: Math.round(r.left), width: Math.round(r.width), level: (el.querySelector('[data-sb-level]')||{dataset:{}}).dataset.sbLevel || null, title: el.title || '' };});})()`);
const SHOTS = process.env.ENGELBART_DEPTH_SHOTS;
async function shot(wc, name, area = null) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await wc.insertCSS('*,*::before{animation:none!important}'); // a hidden window draws no frames, so a panel's rise-in stays half done
  await pause(300);
  const image = await wc.capturePage(area || undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), image.toPNG());
}
const sidebarArea = async (wc) => { const r = await rect(wc, '[data-sidebar]'); const h = await js(wc, 'window.innerHeight'); return { x: 0, y: 0, width: r.x + r.width + 1, height: h }; };
const around = (r, pad = 8) => ({ x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 });

// A research tree ten levels under the top-level project (levels 2 to 11), a sibling here and there, notes at three levels.
const WAY = ['Context engineering', 'Neuroadaptive systems', 'Brain–computer interfaces', 'EEG', 'Datasets', 'OpenNeuro', 'Preprocessing', 'Artifact removal', 'Eye blinks', 'ICA against regression'];
const BESIDE = { 3: 'Retrieval for tutors', 6: 'fNIRS', 8: 'Own recordings', 10: 'Muscle noise', 11: 'Template matching' };
const NOTES = { 4: 'Open questions', 8: 'Which datasets are licensed', 11: 'Blink template sketch' };

app.whenReady().then(async () => {
  const facts = {};
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    win.setSize(1280, 900);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);

    const made = await api(`createProjectWithWelcome({name:'Research', directory:${JSON.stringify(root)}})`);
    const pid = (made.project || made).id;
    const make = async (name, parentId = null) => (await api(`createWorkspace(${JSON.stringify(pid)}, ${JSON.stringify({ name, ...(parentId ? { parentId } : {}) })})`)).id;
    const note = async (name, workspaceId) => (await api(`createNote(${JSON.stringify(pid)}, {name:${JSON.stringify(name)}, workspaceId:${JSON.stringify(workspaceId)}})`)).id;
    for (const name of ['Reading group', 'CS education']) await make(name);
    const way = [];
    for (let i = 0; i < WAY.length; i += 1) {
      const level = i + 2, parent = way[i - 1] || null;
      if (BESIDE[level]) await make(BESIDE[level], parent);
      way.push(await make(WAY[i], parent));
      if (NOTES[level]) await note(NOTES[level], way[i]);
    }
    const deepest = way[way.length - 1];
    const tree = await api(`loadProject(${JSON.stringify(pid)})`);
    let depth = 0;
    for (let list = tree.workspaces.filter((n) => n.name === WAY[0]); list.length; list = list[0].children.filter((n) => WAY.includes(n.name))) depth += 1;
    assert.equal(depth, 10, 'ten levels under the top-level project, on disk');

    // in the deepest project, with the clock's list holding a few deep places
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: deepest }));
    const visits = [9, 7, 4, 2].map((i, n) => ({ kind: 'project', id: way[i], at: Date.now() - n * 60000 }));
    await js(wc, `localStorage.setItem('engelbart.recentPages', ${JSON.stringify(JSON.stringify({ [pid]: visits }))}); true`);
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === deepest, 'the deepest project open');
    const wide = await until(async () => { const rows = await section(wc); return rows && rows.some((row) => row.id === deepest) ? rows : null; }, 'the deepest project in the tree');
    // at the sidebar's usual width (300) the deepest name has room: steps stop at level 5 (every level a step in left it none)
    facts.wide = Math.round((await rect(wc, '[data-sidebar]')).width);
    facts.deepestWide = wide.find((r) => r.id === deepest).width;
    assert.ok(facts.deepestWide >= 80, `the deepest's name has room at ${facts.wide}px: ${facts.deepestWide}px`);

    // a narrow sidebar: its edge dragged to the least it takes (220)
    const edge = await until(() => js(wc, `(()=>{const aside=document.querySelector('[data-sidebar]');const sep=aside&&aside.nextElementSibling;if(!sep||sep.getAttribute('role')!=='separator')return null;const r=sep.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y+r.height/2)};})()`), 'the sidebar\'s edge');
    wc.sendInputEvent({ type: 'mouseMove', x: edge.x, y: edge.y });
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: edge.x, y: edge.y });
    for (let x = edge.x; x >= 150; x -= 20) { wc.sendInputEvent({ type: 'mouseMove', x, y: edge.y, button: 'left', modifiers: ['leftButtonDown'] }); await pause(16); }
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: 150, y: edge.y });
    facts.sidebar = await until(async () => { const r = await rect(wc, '[data-sidebar]'); return r && r.width <= 222 ? r.width : null; }, 'a narrow sidebar');

    const row = (rows, id) => rows.find((r) => r.id === id);

    // the whole way drawn; levels 3 to 5 a step in each, then no more steps and a number on each row past the fifth;
    // the projects above where you are draw only the next step down (scope)
    let rows = await section(wc);
    assert.ok(way.every((id) => row(rows, id)), `the whole way is drawn: ${JSON.stringify(rows.map((r) => r.name))}`);
    facts.steps = way.map((id) => row(rows, id).left - row(rows, way[0]).left);
    assert.ok(facts.steps[3] > facts.steps[2] && facts.steps[2] > facts.steps[1], `levels 3 to 5 step in as before: ${facts.steps}`);
    assert.deepEqual([row(rows, way[3]).level, row(rows, way[4]).level, row(rows, deepest).level], [null, '6', '11'], 'level 5 shows no number, level 6 shows 6, the deepest 11');
    const nums = await js(wc, `[...document.querySelectorAll('[data-sb-projects] [data-sb-level]')].map((el)=>Math.round(el.getBoundingClientRect().left))`);
    assert.equal(new Set(nums).size, 1, `the numbers stand in one column: ${nums}`);
    facts.deepestWidth = row(rows, deepest).width;
    assert.ok(facts.deepestWidth >= 12, `the deepest's name keeps a little room even at 220px: ${facts.deepestWidth}px`);
    assert.ok(await js(wc, `!!document.querySelector('[data-sb-new-child="${deepest}"]')`), 'the deepest project still offers + (Create project within)');
    assert.ok(!rows.some((r) => r.name === BESIDE[6] || r.name === NOTES[4]), `a project above where you are draws neither its other projects nor its notes: ${JSON.stringify(rows.map((r) => r.name))}`);
    assert.ok(rows.some((r) => r.name === NOTES[11]), 'where you are draws its notes');
    await shot(wc, 'tree', await sidebarArea(wc));

    // Projects' More: the tree with the way to where you are open
    const more = await rect(wc, '[data-sb-more="projects"]');
    if (more) {
      await press(wc, '[data-sb-more="projects"]');
      const panel = await until(() => rect(wc, '[data-sb-panel="projects"]'), 'Projects\' More');
      facts.morePanel = await js(wc, `document.querySelectorAll('[data-sb-panel="projects"] [data-tree-project]').length`);
      await shot(wc, 'panel-more', around(panel));
      await js(wc, 'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); true');
      await pause(200);
    } else facts.morePanel = 'no More: every level-2 project had a line';

    // the hover card of a deep project: go to another level-2 project, rest on Context engineering
    const cs = (await api(`loadProject(${JSON.stringify(pid)})`)).workspaces.find((n) => n.name === 'CS education').id;
    await press(wc, `[data-sb-project-row="${cs}"]`);
    await until(async () => (await here(wc)) === cs, 'in CS education');
    await pause(300);
    await js(wc, `document.querySelector('[data-sb-project-row="${way[0]}"]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); true`);
    const card = await until(() => rect(wc, `[data-sb-flyout="${way[0]}"]`), 'the hover card');
    const cardRows = await js(wc, `[...document.querySelectorAll('[data-sb-flyout] [data-tree-project]')].map((el)=>({ name: el.textContent.trim(), left: Math.round([...el.children].find((c)=>c.tagName==='SPAN'&&c.textContent.trim()).getBoundingClientRect().left) }))`);
    facts.card = cardRows.length;
    const lefts = WAY.slice(1).map((name) => (cardRows.find((r) => r.name.replace(/^\d+/, '').startsWith(name)) || {}).left);
    assert.ok(lefts.every((x) => x != null), `the card lists the whole way: ${JSON.stringify(cardRows.map((r) => r.name))}`);
    facts.cardLevels = await js(wc, `[...document.querySelectorAll('[data-sb-flyout] [data-tree-level]')].map((el)=>el.textContent).join(',')`);
    assert.equal(facts.cardLevels.split(',').map(Number).sort((a, b) => a - b).join(), '6,6,7,8,8,9,10,10,11,11', 'the card numbers every project past the fifth level, siblings too');
    assert.ok(lefts[2] > lefts[1] && lefts[1] > lefts[0], `the card steps in levels 4 and 5: ${lefts}`);
    await shot(wc, 'card', around(card));
    await js(wc, `document.querySelector('[data-sb-project-row="${way[0]}"]').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false })); true`);
    await pause(500);

    // the clock: each deep page with its way, cut from the front to "./"
    await press(wc, '[data-recent-pages]');
    const clock = await until(() => rect(wc, '[data-sb-panel="recent"], [data-recent-panel], [data-sb-panel]'), 'the clock\'s list');
    facts.crumbs = await js(wc, '[...document.querySelectorAll("[data-crumb]")].map((el)=>el.textContent)');
    assert.ok(facts.crumbs.some((crumb) => crumb.startsWith('./')), `a deep page's crumb is cut from the front: ${JSON.stringify(facts.crumbs)}`);
    await shot(wc, 'clock-crumbs', around(clock));
    await js(wc, 'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); true');
    await pause(300);

    // Switch project: top-level projects only, so depth does not reach it
    await press(wc, '[data-sb-trigger="project"]');
    await press(wc, '[data-sb-switch-project]');
    const sw = await until(() => rect(wc, '[data-sb-panel="switch"]'), 'Switch project');
    const menu = await rect(wc, '[data-sb-panel="project"]');
    await shot(wc, 'switch-project', around({ x: menu.x, y: menu.y, width: sw.x + sw.width - menu.x, height: Math.max(menu.height, sw.y + sw.height - menu.y) }));
    await js(wc, 'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); true');

    // one more level, under the deepest, and a project dragged into the deepest (both past the old fourth level)
    const twelve = await make('Level twelve', deepest);
    assert.ok(twelve, 'a twelfth level is made');
    const loose = await make('Loose project');
    await api(`moveWorkspace(${JSON.stringify(pid)}, ${JSON.stringify(loose)}, ${JSON.stringify(deepest)})`);
    const after = await api(`loadProject(${JSON.stringify(pid)})`);
    let node = after.workspaces.find((n) => n.name === WAY[0]);
    for (const name of WAY.slice(1)) node = node.children.find((n) => n.name === name);
    assert.deepEqual(node.children.map((n) => n.name).sort(), ['Level twelve', 'Loose project'], 'both under the deepest, on disk');
    // and moving a project into its own descendant is still refused
    await assert.rejects(api(`moveWorkspace(${JSON.stringify(pid)}, ${JSON.stringify(way[2])}, ${JSON.stringify(way[6])})`), /inside one of its own/);

    console.log(`deep projects smoke: ok ${JSON.stringify(facts)}`);
    app.exit(0);
  } catch (error) {
    console.error(error, JSON.stringify(facts));
    app.exit(1);
  }
});
