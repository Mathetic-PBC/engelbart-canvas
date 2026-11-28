'use strict';

// npm run build && npx electron scripts/smoke-bart-window.cjs
// A Bart conversation in a window of its own (2026-11-22, Hudson: "the new window icon ... to the left of the trash can on
// Bart responses ... open up ... that whole Bart chat in like a window ... drag it anywhere ... resize"). The real app,
// hidden, against disposable data: an answer's foot has the button left of Delete; pressed, the conversation (that one
// alone) is in a window over the app; its bar drags it, over the sidebar too; its corner sizes it; the document is still
// written in with it open; a second conversation opens a second window; the × closes one.
// ENGELBART_SHOTS=<folder>: the window as drawn, to look at.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-bart-window-smoke-'));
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
const rect = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return r.width&&r.height?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null})()`);
const mouse = (wc, type, x, y, more = {}) => wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, ...more });
const click = async (wc, x, y) => { wc.focus(); mouse(wc, 'mouseMove', x, y); mouse(wc, 'mouseDown', x, y); mouse(wc, 'mouseUp', x, y); await pause(300); };
const drag = async (wc, from, by) => {
  mouse(wc, 'mouseMove', from.x, from.y); mouse(wc, 'mouseDown', from.x, from.y);
  for (let i = 1; i <= 8; i += 1) { mouse(wc, 'mouseMove', Math.round(from.x + (by.x * i) / 8), Math.round(from.y + (by.y * i) / 8)); await pause(30); }
  mouse(wc, 'mouseUp', from.x + by.x, from.y + by.y);
  await pause(250);
};
const DOC = ['Notes above the first chat.', '@chat why is the sky blue?', 'bart> Because of Rayleigh scattering.', 'bart> Shorter wavelengths scatter more than longer ones.', 'bart> *3 s*', '', 'Notes between the two.', '@chat and at sunset?', 'bart> The light crosses more air, and the blue is scattered away.', 'bart> *2 s*', '', 'Notes below.', ''].join('\n');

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
    const made = await api(wc, `createProjectWithWelcome({name:'Bart window', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id;
    const first = (await api(wc, `createWorkspace(${JSON.stringify(pid)}, {name:'First', parentId:null})`)).id;
    await api(wc, `writeDoc(${JSON.stringify(pid)}, {kind:'workspace', workspaceId:${JSON.stringify(first)}}, ${JSON.stringify(DOC)})`);
    const stateFile = path.join(root, '.engelbart', 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), projectId: pid, workspaceId: first }));
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === first, 'the project open on First');
    await until(() => js(wc, 'document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-act=\\"floatbart\\"]").length === 2').catch(() => false), 'each answer\'s foot has the button');
    await pause(400);

    // the button stands left of Delete on the foot
    const order = await js(wc, '[...document.querySelector("[data-doc-pane=\\"0\\"] [data-foot]").querySelectorAll("[data-act]")].map((b)=>b.dataset.act)');
    assert.deepEqual(order.slice(-2), ['floatbart', 'dropturn'], `left of Delete (${order})`);
    const windows = () => js(wc, '[...document.querySelectorAll("[data-bart-window]")].map((el)=>({title:el.getAttribute("aria-label"),text:el.querySelector("[data-bart-window-body]").innerText.replace(/\\s+/g," ").trim()}))');
    const press = async (n) => { const at = await js(wc, `(()=>{const b=document.querySelectorAll('[data-doc-pane="0"] [data-act="floatbart"]')[${n}];b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`); await pause(200); await click(wc, at.x, at.y); };

    /* ------------------------------------------------ opened: that conversation, whole, and no other */
    await press(0);
    await until(async () => (await windows()).length === 1, 'the conversation\'s window');
    let open = await windows();
    if (process.env.SMOKE_DEBUG) console.log('DEBUG', await js(wc, '(()=>{const b=document.querySelector("[data-bart-window-body]");const ed=b.querySelector("[data-editor]");return{html:b.innerHTML.length,ed:!!ed,edText:ed?ed.textContent.slice(0,120):null,edRect:ed?JSON.stringify(ed.getBoundingClientRect()):null,first:b.firstElementChild?b.firstElementChild.outerHTML.slice(0,300):null}})()'));
    assert.equal(open[0].title, 'why is the sky blue?');
    assert.ok(open[0].text.includes('Rayleigh scattering') && open[0].text.includes('Shorter wavelengths'), `its answer (${open[0].text})`);
    assert.ok(!open[0].text.includes('sunset') && !open[0].text.includes('Notes'), 'and nothing else of the document');
    assert.equal(await js(wc, 'document.querySelectorAll("[data-bart-window] [data-act=\\"floatbart\\"]").length'), 0, 'no such button in the window itself');
    console.log('PASS the button left of Delete opens that conversation, and it alone, in a window');
    if (process.env.ENGELBART_SHOTS) { fs.mkdirSync(process.env.ENGELBART_SHOTS, { recursive: true }); await pause(300); fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, 'bart-window.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); }

    /* ------------------------------------------------ dragged by its bar, over the sidebar; sized by its corner */
    const before = await rect(wc, '[data-bart-window]');
    const bar = await rect(wc, '[data-bart-window-bar]');
    await drag(wc, { x: bar.x + 60, y: bar.y + 18 }, { x: -(before.x - 40), y: 120 });
    const moved = await rect(wc, '[data-bart-window]');
    assert.deepEqual([moved.x, moved.y, moved.w, moved.h], [40, before.y + 120, before.w, before.h], 'moved by exactly what the pointer moved, the same size');
    const sidebar = await rect(wc, 'aside[aria-label="Sidebar"]');
    assert.ok(sidebar && moved.x < sidebar.x + sidebar.w, 'it lies over the sidebar');
    await drag(wc, { x: moved.x + moved.w - 2, y: moved.y + moved.h - 2 }, { x: 70, y: 50 });
    const sized = await rect(wc, '[data-bart-window]');
    assert.deepEqual([sized.x, sized.y, sized.w, sized.h], [moved.x, moved.y, moved.w + 70, moved.h + 50], 'its corner sizes it both ways, its other corner where it was');
    console.log('PASS its bar drags it anywhere, the sidebar too, and its corner sizes it');

    // (back off the document, so the line typed in below is not under it)
    const barNow = await rect(wc, '[data-bart-window-bar]');
    await drag(wc, { x: barNow.x + 60, y: barNow.y + 18 }, { x: 880, y: -100 });

    /* ------------------------------------------------ the document is still written in, and the window follows it */
    await js(wc, '(()=>{const ed=document.querySelector("[data-doc-pane=\\"0\\"] [data-editor]");ed.focus();})()');
    const line = await js(wc, '(()=>{const row=[...document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-line]")].find((el)=>el.dataset.raw==="Notes below.");const r=row.querySelector(".t").getBoundingClientRect();return{x:Math.round(r.right-2),y:Math.round(r.y+r.height/2)}})()');
    await click(wc, line.x, line.y);
    for (const ch of ' Typed with the window open') { wc.sendInputEvent({ type: 'keyDown', keyCode: ch === ' ' ? 'Space' : ch }); wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: ch === ' ' ? 'Space' : ch }); await pause(15); }
    await until(() => js(wc, '[...document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-line]")].some((el)=>/Typed with the window open/.test(el.dataset.raw))'), 'typed into the document');
    assert.equal((await windows()).length, 1, 'the window is still open while the document is written in');
    console.log('PASS the document is written in with the window open');

    /* ------------------------------------------------ a second conversation: a second window; the first again: still two */
    await press(1);
    await until(async () => (await windows()).length === 2, 'a second window');
    open = await windows();
    assert.ok(open.some((w) => w.title === 'and at sunset?' && w.text.includes('crosses more air')), 'the second conversation');
    await press(0);
    await pause(300);
    assert.equal((await windows()).length, 2, 'opened again, the first comes forward: no third window');
    // the × closes one: the one in front (the first, just pressed again), and the other stays
    const frontTitle = await js(wc, '[...document.querySelectorAll("[data-bart-window]")].find((el)=>el.style.zIndex==="72").getAttribute("aria-label")');
    assert.equal(frontTitle, 'why is the sky blue?', 'opened again, the first is in front');
    const shut = await js(wc, '(()=>{const w=[...document.querySelectorAll("[data-bart-window]")].find((el)=>el.style.zIndex==="72");const r=w.querySelector("[data-bart-window-close]").getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
    await click(wc, shut.x, shut.y);
    await until(async () => (await windows()).length === 1, 'closed with its ×');
    assert.equal((await windows())[0].title, 'and at sunset?');
    console.log('PASS each conversation has its own window, and the × closes one');
    console.log('bart window smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('bart window smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
