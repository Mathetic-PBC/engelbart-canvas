'use strict';

// npm run build && npx electron scripts/smoke-capture-mentions.cjs
// Quick capture's @ menu and text keys (2026-11-30, Hudson: "i should be able to @mention and use the same keybindings
// within the cmd cmd thing"), in the real app, hidden, on disposable data (as scripts/smoke-capture-bar.cjs):
//
//   @                                   → the document's menu under the field: the agents' words first, then the projects
//                                         and the library; a press on a row keeps the caret in the field (the bar closes
//                                         when the keyboard leaves it)
//   @andy, Enter                        → `@Notes from meeting with Andy` in the field, in blue
//   @trai, a press on Trails            → `@Trails`
//   Enter                               → today's note holds `@[Notes …](lib:id) for @[Trails](ws:id)`
//   @disc, Enter                        → `@Discover `: the bar asks Discover; nothing sent
//   @chat and a question                → the menu closes; the bar asks
//   Escape with the menu open           → the menu closes, the bar stays; Escape again closes the bar
//   Backspace after a mention           → the mention goes whole
//   Shift+Enter in a list, Tab, ⌘B      → the next item, a step in, bold
//   a mention pasted from a document    → shown `@Name`, sent as it was
//   dark                                → the menu is drawn on the bar's dark card
//
// Not here: a real press (a hidden window gets no pointer; the rows are handed mousedown), a real loss of the keyboard
// (a hidden page is sent no focus events: what is checked is that the press is the page's and the caret stays).
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-mentions-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_CAPTURE_SMOKE = '1'; // the bar's window on Linux too (the VM)
require('../src/main/index.cjs');
const { dailyName } = require('../src/main/store/daily.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 240) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const SHOTS = process.env.ENGELBART_CAPTURE_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}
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
    const made = await api(`createProjectWithWelcome({name:'Mention smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const trails = await api(`createWorkspace(${JSON.stringify(pid)}, {name:'Trails'})`);
    const note = await api(`createNote(${JSON.stringify(pid)}, {name:'Notes from meeting with Andy', workspaceId:${JSON.stringify(trails.id)}})`);
    const noteId = (note && (note.id || (note.row && note.row.id))) || null;
    assert.ok(noteId, `a note made: ${JSON.stringify(note)}`);
    const { dataRoot } = await api('config()');
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');

    await api('openCapture()');
    const barWin = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    const bc = barWin.webContents;
    assert.equal(barWin.isVisible(), false, 'a hidden run does not show the bar');
    await until(() => js(bc, '!!window.captureAPI && document.activeElement && document.activeElement.id === "q"').catch(() => false), 'the bar opened on its field');
    await js(bc, `window.__closed = 0; window.captureAPI.onClosed(() => { window.__closed += 1; }); true`);
    // typing as a keyboard does: through the field's own editing, where the caret is (the field hears it as input)
    const insert = (text) => js(bc, `(()=>{const q=document.querySelector('#q');q.focus();document.execCommand('insertText',false,${JSON.stringify(text)});return q.value})()`);
    const press = (key, mods = {}) => js(bc, `(()=>{const e=new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true,...${JSON.stringify(mods)}});document.querySelector('#q').dispatchEvent(e);return e.defaultPrevented})()`);
    const value = () => js(bc, `document.querySelector('#q').value`);
    const clear = () => js(bc, `(()=>{const q=document.querySelector('#q');q.focus();q.select();document.execCommand('delete');return q.value})()`);
    const rows = () => js(bc, `(()=>{const m=document.querySelector('#amenu');return m.hidden?null:[...m.querySelectorAll('.am-row')].map((r)=>r.querySelector('.am-nm').textContent + (r.getAttribute('aria-selected')==='true'?' *':''))})()`);
    const menuOpen = () => js(bc, `!document.querySelector('#amenu').hidden`);
    const openAgain = async () => { await api('openCapture()'); await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === ''`), 'the bar opened again'); };
    const today = () => fs.readFileSync(path.join(dataRoot, 'assets', 'daily', `${dailyName(new Date())}.md`), 'utf8');

    // @: the menu, the agents' words first, the projects and the library after
    await insert('@');
    facts.firstRows = await until(async () => { const r = await rows(); return r && r.some((n) => n.startsWith('Notes from meeting')) ? r : null; }, 'the menu with the library');
    assert.deepEqual(facts.firstRows.slice(0, 5), ['Bart *', 'Chat', 'Brainstorm', 'Discover', 'Create']);
    assert.ok(facts.firstRows.includes('Trails'), 'the project today\'s note opens in: its projects');
    assert.equal(facts.firstRows.includes('Note'), false);
    facts.menuSolid = await js(bc, `document.querySelector('#amenu').hasAttribute('data-solid')`);
    assert.equal(facts.menuSolid, true, 'a press on it is the page\'s, not the desktop\'s');
    // over what is under the bar (Today's note): the menu is what a press there lands on
    facts.overPills = await js(bc, `(()=>{const p=document.querySelector('#open-today');if(!p)return 'no pill';const r=p.getBoundingClientRect();const el=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return el && el.closest('#amenu') ? 'menu' : (el && (el.id || el.className))})()`);
    assert.equal(facts.overPills, 'menu');
    await pause(300);
    await shot(bc, 'mention-menu');

    // @andy, Enter: the note, shown by its name, in blue
    await insert('andy');
    facts.andyRows = await until(async () => { const r = await rows(); return r && r[0] === 'Notes from meeting with Andy *' ? r : null; }, 'the note first');
    assert.equal(await press('Enter'), true, 'Enter is the menu\'s');
    facts.afterPick = await value();
    assert.equal(facts.afterPick, '@Notes from meeting with Andy');
    assert.equal(await menuOpen(), false);
    facts.marked = await js(bc, `(()=>{const b=document.querySelector('#qbox');const mn=b.querySelector('.mn');return {marked:b.classList.contains('marked'),text:mn&&mn.textContent,color:mn&&getComputedStyle(mn).color,field:getComputedStyle(document.querySelector('#q')).color}})()`);
    assert.equal(facts.marked.marked, true);
    assert.equal(facts.marked.text, '@Notes from meeting with Andy');
    assert.equal(facts.marked.field, 'rgba(0, 0, 0, 0)', 'the field\'s own text gives way to the copy drawn under it');
    assert.equal(await js(bc, 'window.__closed'), 0, 'the bar stayed');

    // @trai, a press on Trails: the press stays the page's, the caret in the field
    await insert(' for @trai');
    await until(async () => { const r = await rows(); return r && r.some((n) => n.startsWith('Trails')); }, 'Trails listed');
    facts.pressKept = await js(bc, `(()=>{const row=[...document.querySelectorAll('#amenu .am-row')].find((r)=>r.querySelector('.am-nm').textContent==='Trails');const e=new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0});row.dispatchEvent(e);return {prevented:e.defaultPrevented,focus:document.activeElement.id}})()`);
    assert.deepEqual(facts.pressKept, { prevented: true, focus: 'q' });
    assert.equal(await value(), '@Notes from meeting with Andy for @Trails');

    // Enter: today's note holds the mentions as a document writes them
    await pause(300);
    assert.equal(await press('Enter'), true);
    await until(() => js(bc, `document.querySelector('#bar').classList.contains('is-saved')`), 'kept');
    facts.entry = await until(() => { const text = today(); return text.includes('for @[Trails]') ? text.split('\n').find((line) => line.includes('for @[Trails]')) : null; }, 'the entry in today\'s note');
    assert.equal(facts.entry, `@[Notes from meeting with Andy](lib:${noteId}) for @[Trails](ws:${trails.id})`);
    await until(async () => (await js(bc, 'window.__closed')) > 0, 'the saved bar closed', 400);

    // @disc, Enter: `@Discover `, and the bar asks Discover; nothing sent
    await openAgain();
    await insert('@disc');
    await until(async () => { const r = await rows(); return r && r[0] === 'Discover *'; }, 'Discover first');
    await press('Enter');
    facts.discover = { value: await value(), send: await js(bc, `document.querySelector('#send').getAttribute('aria-label')`), menu: await menuOpen(), saved: await js(bc, `document.querySelector('#bar').classList.contains('is-saved')`) };
    assert.deepEqual(facts.discover, { value: '@Discover ', send: 'Ask Bart', menu: false, saved: false });
    // @chat and a question: the menu closes, the bar asks
    await clear();
    await insert('@chat');
    await until(async () => { const r = await rows(); return r && r[0] === 'Chat *'; }, 'Chat first');
    await insert(' why trails');
    facts.chat = { menu: await menuOpen(), send: await js(bc, `document.querySelector('#send').getAttribute('aria-label')`) };
    assert.deepEqual(facts.chat, { menu: false, send: 'Ask Bart' });

    // Escape with the menu open: the menu only
    await clear();
    await insert('see @');
    await until(menuOpen, 'the menu');
    await js(bc, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    facts.escape = { menu: await menuOpen(), closedBefore: await js(bc, 'window.__closed') };
    assert.equal(facts.escape.menu, false);
    const closedNow = facts.escape.closedBefore;
    await pause(100);
    assert.equal(await js(bc, 'window.__closed'), closedNow, 'the bar stayed');

    // Backspace right after a mention: the mention goes whole
    await clear();
    await insert('on @trai');
    await until(async () => { const r = await rows(); return r && r[0] === 'Trails *'; }, 'Trails first');
    await press('Tab');
    assert.equal(await value(), 'on @Trails', 'Tab picks, as in a document');
    assert.equal(await press('Backspace'), true);
    facts.backspace = await value();
    assert.equal(facts.backspace, 'on ');
    assert.equal(await js(bc, `document.querySelector('#qbox').classList.contains('marked')`), false);

    // a document's text keys
    await clear();
    await insert('- milk');
    assert.equal(await press('Enter', { shiftKey: true }), true);
    await insert('eggs');
    facts.list = await value();
    assert.equal(facts.list, '- milk\n- eggs');
    await press('Tab');
    facts.tab = await value();
    assert.equal(facts.tab, '- milk\n  - eggs');
    await press('Tab', { shiftKey: true });
    assert.equal(await value(), '- milk\n- eggs');
    await js(bc, `document.querySelector('#q').setSelectionRange(2, 6)`);
    await press('b', { metaKey: true });
    facts.bold = { value: await value(), sel: await js(bc, `[document.querySelector('#q').selectionStart, document.querySelector('#q').selectionEnd]`) };
    assert.deepEqual(facts.bold, { value: '- **milk**\n- eggs', sel: [4, 8] });
    await js(bc, `document.querySelector('#q').setSelectionRange(2, 2)`);
    // (the field's own ⌘Z takes a key's edit back: the edits go through its editing)
    facts.undo = await js(bc, `(()=>{document.execCommand('undo');return document.querySelector('#q').value})()`);
    assert.equal(facts.undo, '- milk\n- eggs');

    // a mention pasted from a document: shown by its name, sent as it was
    await clear();
    facts.paste = await js(bc, `(()=>{const dt=new DataTransfer();dt.setData('text/plain','about @[Trails](ws:${trails.id}) today');const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});document.querySelector('#q').dispatchEvent(e);return {prevented:e.defaultPrevented,value:document.querySelector('#q').value,marked:document.querySelector('#qbox').classList.contains('marked')}})()`);
    assert.deepEqual(facts.paste, { prevented: true, value: 'about @Trails today', marked: true });

    // dark: the menu on the bar's dark card, rows with no lines between them
    await clear();
    await insert('@');
    await until(menuOpen, 'the menu');
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      await until(() => js(bc, `matchMedia('(prefers-color-scheme: dark)').matches === ${theme === 'dark'}`), `the bar in ${theme}`);
      facts[`look_${theme}`] = await js(bc, `(()=>{const m=document.querySelector('#amenu');const s=getComputedStyle(m);const row=m.querySelector('.am-row');const r=getComputedStyle(row);return {bg:s.backgroundColor,ink:getComputedStyle(row.querySelector('.am-nm')).color,lines:[r.borderTopWidth,r.borderBottomWidth].join('/')}})()`);
      assert.equal(facts[`look_${theme}`].lines, '0px/0px');
      await pause(400);
      await shot(bc, `mention-menu-${theme}`);
    }
    assert.notEqual(facts.look_light.bg, facts.look_dark.bg, 'the dark card differs');
    nativeTheme.themeSource = 'system';

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
