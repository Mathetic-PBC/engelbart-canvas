'use strict';

// npx electron scripts/smoke-spelling.cjs            (uses the watch build's dist/; else `npm run build` first)
// Spellcheck per note (2026-12-07, Hudson: "add a setting for spellcheck in settings to toggle on and off and spell check
// should also have an accept all feature or wtv. but it shoud only apply to whatevr note i currently have open when i
// toggle it on/off"): the real app, hidden, on disposable data. Settings › Spelling switches it for the note in front only;
// links, code, mentions and an agent's answer are not checked; Chromium flags a misspelled word (a right-click on it gets
// its guesses); Accept all fixes the prose in one edit that ⌘Z takes back; a guess picked from the right-click goes in
// where the caret is; another note stays off, and the first stays on after it. ENGELBART_SHOTS=<dir> saves pictures.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-spelling-smoke-'));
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
const ED = '[data-doc-column] [data-doc-pane="0"] [data-editor]';
const spot = (wc, selector, dx = null) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+${dx == null ? 'Math.min(r.width/2,40)' : dx}),y:Math.round(r.y+r.height/2)};})()`);
const press = async (wc, selector, { button = 'left', dx = null } = {}) => {
  const { x, y } = await until(() => spot(wc, selector, dx), selector);
  wc.focus(); await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button, clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button, clickCount: 1, x, y });
  await pause(300);
};
const lines = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d)=>d.dataset.raw)`);
const spellAttr = (wc) => js(wc, `(document.querySelector(${JSON.stringify(ED)})||{getAttribute:()=>null}).getAttribute('spellcheck')`);
const openSpelling = async (wc) => {
  await js(wc, `window.dispatchEvent(new CustomEvent('engelbart:open-settings',{detail:{page:'spelling'}}))`);
  await until(() => js(wc, '!!document.querySelector("[data-spelling]")'), 'Settings › Spelling');
};
const closeSettings = async (wc) => {
  await js(wc, `document.querySelector('[role="dialog"][aria-label="Settings"] button[aria-label="Close"]').click()`);
  await until(async () => !(await js(wc, '!!document.querySelector("[data-spelling]")')), 'Settings closed');
};
const heading = (wc) => js(wc, `document.querySelector('[data-spelling] section').getAttribute('aria-label')`);
async function picture(wc, name) {
  if (!process.env.ENGELBART_SHOTS) return;
  fs.mkdirSync(process.env.ENGELBART_SHOTS, { recursive: true });
  fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, `${name}.png`), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
}
const switchOn = (wc) => js(wc, `document.querySelector('[data-spelling-on]').dataset.spellingOn`);

const DOC = (other) => [
  'Opening paragraph with recieve and adressing in it.',
  '',
  '## Esspecially a heading',
  '',
  `  An indented paragraph: Becasuse it is so, with \`recievecode\` in code, [Linkk recieve](https://example.com/recieve) and @[Other](ws:${other}).`,
  '',
  '- a list item with definately',
  '',
  '@bart a question',
  'bart> An answer that says seperately here.',
  'bart>',
  'bart> *Chat · Opus · high · 12 s*',
  '',
  'Last line.',
  '',
].join('\n');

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

    const made = await api(wc, `createProjectWithWelcome({name:'Spelling', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const first = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'First', parentId:null})`)).id;
    const other = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'Other', parentId:null})`)).id;
    const note = (await api(wc, `createNote(${JSON.stringify(pid)}, {name:'Second note', workspaceId:${JSON.stringify(first)}})`)).id;
    const original = DOC(other);
    await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'workspace', workspaceId:${JSON.stringify(first)}}, ${JSON.stringify(original)})`);
    await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'note', id:${JSON.stringify(note)}}, 'Another note with recieve in it.\\n')`);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: first }));
    wc.reload();
    await until(async () => (await lines(wc).catch(() => [])).some((l) => l === 'Last line.'), 'the note in the editor');
    await pause(600);
    const before = await lines(wc);

    /* ------------------------------------------------ off to begin with; on for the note in front */
    assert.equal(await spellAttr(wc), 'false', 'spellcheck starts off');
    await press(wc, `${ED} [data-line="${before.indexOf('Last line.')}"] .t`);
    await openSpelling(wc);
    assert.equal(await heading(wc), 'First', 'the page is the note in front\'s');
    assert.equal(await switchOn(wc), '0');
    await js(wc, `document.querySelector('[data-spelling-on]').click()`);
    await until(async () => (await switchOn(wc)) === '1', 'the switch on');
    await until(async () => (await spellAttr(wc)) === 'true', 'the note checked');
    console.log('PASS Settings › Spelling names the note in front and turns spellcheck on for it');

    /* ------------------------------------------------ what is not checked */
    const marks = await js(wc, `(()=>{const ed=document.querySelector(${JSON.stringify(ED)});const off=(el)=>!!el&&el.closest('[spellcheck]').getAttribute('spellcheck')==='false';
      const answer=[...ed.querySelectorAll('[data-line]')].filter((d)=>(d.dataset.raw||'').startsWith('bart>'));
      return{code:off(ed.querySelector('code')),link:off(ed.querySelector('a[data-link]')),mention:off(ed.querySelector('[data-mention]')),answer:answer.length>0&&answer.every((d)=>d.getAttribute('spellcheck')==='false'),prose:!off(ed.querySelector('[data-line="0"] .t'))}})()`);
    assert.deepEqual(marks, { code: true, link: true, mention: true, answer: true, prose: true });
    console.log('PASS code, links, mentions and the agent\'s answer are not checked; the prose is');
    await until(async () => /^Accept all \d+$/.test(await js(wc, `document.querySelector('[data-spelling-accept]').textContent`)), 'counted');
    await picture(wc, '1-on');

    /* ------------------------------------------------ Accept all */
    const label = await until(async () => { const t = await js(wc, `document.querySelector('[data-spelling-accept]').textContent`); return /^Accept all \d+$/.test(t) && t; }, 'the words counted');
    const count = Number(label.split(' ')[2]);
    assert.ok(count >= 5, `five misspelled words in the prose (${label})`);
    await js(wc, `document.querySelector('[data-spelling-accept]').click()`);
    const done = await until(() => js(wc, `(document.querySelector('[data-spelling-done]')||{}).textContent||''`), 'what Accept all changed');
    const after = await lines(wc);
    const want = before.map((l) => l.replace('recieve and adressing', 'receive and addressing').replace('Esspecially', 'Especially').replace('Becasuse', 'Because').replace('definately', 'definitely'));
    assert.deepEqual(after, want, 'the prose fixed; code, the link, the mention and the answer as they were');
    assert.match(after.join('\n'), /`recievecode`/); assert.match(after.join('\n'), /\[Linkk recieve\]\(https:\/\/example\.com\/recieve\)/); assert.match(after.join('\n'), /seperately/);
    await until(async () => /^(Nothing to fix|Accept all \d+)$/.test(await js(wc, `document.querySelector('[data-spelling-accept]').textContent`)), 'counted again');
    await picture(wc, '2-accepted');
    console.log(`PASS Accept all (${label}): ${done}`);
    await closeSettings(wc);

    /* ------------------------------------------------ ⌘Z takes it all back */
    await press(wc, `${ED} [data-line="${after.indexOf('Last line.')}"] .t`);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'z', modifiers: ['meta'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'z', modifiers: ['meta'] });
    await until(async () => JSON.stringify(await lines(wc)) === JSON.stringify(before), 'one undo back to before');
    console.log('PASS one ⌘Z puts every word back');

    /* ------------------------------------------------ Chromium flags the word; a guess picked goes where the caret is */
    const kept = wc.listeners('context-menu');
    wc.removeAllListeners('context-menu'); // (the app's would open the real menu: a native menu waits for a pick)
    let menu = null;
    wc.on('context-menu', (_e, params) => { menu = { word: params.misspelledWord, guesses: params.dictionarySuggestions }; });
    await pause(1500); // (Chromium checks a focused editor's text when it is idle)
    const at = await js(wc, `(()=>{const t=document.querySelector(${JSON.stringify(`${ED} [data-line="0"] .t`)});const w=document.createTreeWalker(t,4);for(let n=w.nextNode();n;n=w.nextNode()){const k=n.data.indexOf('recieve');if(k<0)continue;const r=document.createRange();r.setStart(n,k+2);r.setEnd(n,k+3);const b=r.getBoundingClientRect();return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}}return null})()`);
    wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
    wc.sendInputEvent({ type: 'mouseDown', button: 'right', clickCount: 1, x: at.x, y: at.y });
    wc.sendInputEvent({ type: 'mouseUp', button: 'right', clickCount: 1, x: at.x, y: at.y });
    await until(() => menu, 'the right-click\'s menu');
    wc.removeAllListeners('context-menu'); for (const fn of kept) wc.on('context-menu', fn);
    console.log(`right-click on the first line: misspelled ${JSON.stringify(menu.word)}, guesses ${JSON.stringify(menu.guesses)}`);
    assert.equal(menu.word, 'recieve', 'Chromium flags the word under the pointer');
    assert.ok(menu.guesses.includes('receive'));
    wc.send('spelling:replace', { word: menu.word, with: 'receive' });
    await until(async () => (await lines(wc))[0] !== before[0], 'the guess put in');
    const one = (await lines(wc))[0];
    assert.equal(one, before[0].replace('recieve', 'receive'));
    console.log(`PASS a guess picked goes in where the caret is: ${one}`);

    /* ------------------------------------------------ another note: off, and its own switch */
    await press(wc, `[data-sb-tree-note="${note}"]`);
    await until(() => js(wc, `!!document.querySelector('[data-doc-tab="${note}"]')`), 'the note\'s tab');
    await until(async () => (await lines(wc)).some((l) => /Another note/.test(l)), 'the second note in front');
    assert.equal(await spellAttr(wc), 'false', 'the other note is not checked');
    await press(wc, `${ED} [data-line="0"] .t`);
    await openSpelling(wc);
    assert.equal(await heading(wc), 'Second note');
    assert.equal(await switchOn(wc), '0');
    await closeSettings(wc);
    await press(wc, '[data-doc-tab="ws"]');
    await until(async () => (await lines(wc)).some((l) => l === 'Last line.'), 'the first note again');
    assert.equal(await spellAttr(wc), 'true', 'the first note is still checked');
    console.log('PASS another note stays off with a switch of its own; the first stays on');
  } catch (error) {
    failed = true;
    console.error(error);
  }
  fs.rmSync(root, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
});
