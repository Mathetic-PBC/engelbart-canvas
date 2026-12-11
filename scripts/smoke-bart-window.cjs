'use strict';

// npm run build && npx electron scripts/smoke-bart-window.cjs
// A Bart conversation in a window of its own (2026-11-22, Hudson: "the new window icon ... to the left of the trash can on
// Bart responses ... open up ... that whole Bart chat in like a window ... drag it anywhere ... resize"). The real app,
// hidden, against disposable data: an answer's foot has the button left of Delete; pressed, the conversation (that one
// alone) is in a window over the app; its bar drags it, over the sidebar too; its corner sizes it; the document is still
// written in with it open; a second conversation opens a second window; the × closes one.
// Dragged out (2026-11-30, Hudson: "allow me t drag these prompt windows outside engelbart, just like cmd cmd works on any
// screen"): its bar taken past the app window's edge makes it a window of its own (hidden here, as the app's is), under the
// pointer where the bar was held, following it until let go; it shows the conversation with the app's styles, takes dark
// mode as the app does, opens a link on the app's Stage, and closes with its ×, or with the app's page.
// Kept in the sidebar (2026-11-30, Hudson: "allow me to drag these windows into the sidebar ... a new section should
// appear that says Windows, and then I can drag each one there or drag it back out"): held over the sidebar, a window is
// its bar alone and the Windows section shows with a place for it; let go there, it is a row; the row pressed puts it back
// where it was, dragged off the sidebar it is a window under the pointer that goes on following it; a window of its own
// dragged onto the app's sidebar is kept too, and comes back out where it was; kept rows outlast a reload; a row's ×
// closes it.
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
const DOC = ['Notes above the first chat.', '@chat why is the sky blue?', 'bart> Because of Rayleigh scattering.', 'bart> Shorter wavelengths scatter more than longer ones.', 'bart> *3 s*', '', 'Notes between the two.', '@chat and at sunset?', 'bart> The light crosses more air, and the blue is scattered away ([more](http://127.0.0.1:9/sunset)).', 'bart> *2 s*', '', 'Notes below.', ''].join('\n');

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
    // (held by its bar's right end, so the pointer is let go right of the sidebar: let go over it, it would be kept there)
    const before = await rect(wc, '[data-bart-window]');
    const bar = await rect(wc, '[data-bart-window-bar]');
    await drag(wc, { x: bar.x + bar.w - 50, y: bar.y + 18 }, { x: -(before.x - 40), y: 120 });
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

    /* ------------------------------------------------ zoom (2026-12-11): ⌘+, ⌘− and ⌘0 in a window, its own alone */
    const MOD = process.platform === 'darwin' ? 'meta' : 'control';
    const zoomKeys = async (c, keys) => { for (const k of keys) { c.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: [MOD] }); c.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: [MOD] }); await pause(60); } await pause(150); };
    const zoomIn = (c) => js(c, '(()=>{const b=document.querySelector("[data-bart-window-body]");return b?{data:b.dataset.zoom,css:getComputedStyle(b).zoom,line:Math.round(([...b.querySelectorAll("[data-line]")].map((el)=>el.getBoundingClientRect().height).find((h)=>h>0)||0)*100)/100}:null})()');
    const docZoom = () => js(wc, '(()=>{const p=document.querySelector("[data-doc-pane=\\"0\\"]");return{pane:getComputedStyle(p).zoom,html:getComputedStyle(document.documentElement).zoom,font:getComputedStyle(p.querySelector("[data-line]")).fontSize}})()');
    const docBefore = await docZoom();
    const z1 = await zoomIn(wc);
    assert.equal(z1.data, '1');
    // the keyboard in the document, the document last pressed: the keys are not the window's
    const bare = await js(wc, '(()=>{for(const row of document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-line] .t")){const r=row.getBoundingClientRect();const x=Math.round(r.left+Math.min(20,r.width/2)),y=Math.round(r.y+r.height/2);const at=document.elementFromPoint(x,y);if(r.width&&at&&!at.closest("[data-bart-window]")&&at.closest("[data-doc-pane]"))return{x,y}}return null})()');
    assert.ok(bare, 'a line of the document the window does not cover');
    await click(wc, bare.x, bare.y);
    assert.equal(await js(wc, '!!document.activeElement.closest("[data-doc-pane]")'), true, 'the keyboard in the document');
    await zoomKeys(wc, ['=', '=']);
    assert.equal((await zoomIn(wc)).data, '1', 'typing in the document, ⌘+ leaves the window as it is');
    // pressed in the window: its words grow, by a browser's steps, and go back
    const bodyAt = await rect(wc, '[data-bart-window-body]');
    await click(wc, bodyAt.x + 12, bodyAt.y + bodyAt.h - 12);
    await zoomKeys(wc, ['=', '=']);
    const z2 = await zoomIn(wc);
    assert.deepEqual([z2.data, z2.css], ['1.25', '1.25'], `two steps up (${JSON.stringify(z2)})`);
    assert.ok(Math.abs(z2.line / z1.line - 1.25) < 0.05, `its lines drawn larger (${z1.line} → ${z2.line})`);
    await zoomKeys(wc, ['-']);
    assert.equal((await zoomIn(wc)).data, '1.1', 'one step down');
    await zoomKeys(wc, ['0']);
    assert.equal((await zoomIn(wc)).data, '1', '⌘0: as it was');
    await zoomKeys(wc, ['=', '=', '=']);
    assert.equal((await zoomIn(wc)).data, '1.5');
    assert.deepEqual(await docZoom(), docBefore, 'the document and the app keep their size');
    assert.equal(wc.getZoomFactor(), 1, 'the app window is not zoomed');
    console.log('PASS ⌘+ / ⌘− / ⌘0 zoom the window in the app, by steps, and nothing else');

    /* ------------------------------------------------ dragged past the app window's edge: a window of its own */
    let outWin = null;
    wc.on('did-create-window', (child) => { outWin = child; });
    const at0 = win.getContentBounds();
    const outBar = await rect(wc, '[data-bart-window-bar]'), inBox = await rect(wc, '[data-bart-window]');
    const grab = { x: 60 + (outBar.x - inBox.x), y: 18 + (outBar.y - inBox.y) };
    const point = (type, x, y) => mouse(wc, type, x, y, { globalX: at0.x + x, globalY: at0.y + y });
    const from = { x: outBar.x + 60, y: outBar.y + 18 };
    point('mouseMove', from.x, from.y); point('mouseDown', from.x, from.y);
    const path1 = []; for (let i = 1; i <= 10; i += 1) path1.push({ x: Math.round(from.x + ((-40 - from.x) * i) / 10), y: from.y + 4 * i });
    for (const p of path1) { point('mouseMove', p.x, p.y); await pause(30); }
    await until(() => outWin && js(outWin.webContents, '!!document.querySelector("[data-bart-window-out]")').catch(() => false), 'its window of its own, drawn');
    assert.equal(outWin.isVisible(), false, 'smoke runs must not show its window either');
    assert.equal(await js(wc, 'document.querySelectorAll("[data-bart-window]").length'), 0, 'gone from the app\'s window');
    // still held: it follows the pointer on the screen, out of the app's window, to wherever it is let go
    const last = { x: -260, y: from.y + 140 };
    for (let i = 1; i <= 6; i += 1) { point('mouseMove', Math.round(-40 + ((last.x + 40) * i) / 6), Math.round(path1[9].y + ((last.y - path1[9].y) * i) / 6)); await pause(30); }
    point('mouseUp', last.x, last.y);
    await pause(300);
    const placed = outWin.getBounds();
    assert.deepEqual([placed.x, placed.y, placed.width, placed.height], [at0.x + last.x - grab.x, at0.y + last.y - grab.y, inBox.w, inBox.h], `under the pointer where its bar was held, its size kept (${JSON.stringify(placed)})`);
    // an ordinary window of the app's (2026-12-11): the normal level, one desktop, no parent window
    assert.equal(outWin.isAlwaysOnTop(), false, 'not kept over other apps');
    assert.equal(outWin.isVisibleOnAllWorkspaces(), false, 'on one desktop, not on every one');
    assert.equal(outWin.getParentWindow(), null, 'a window of its own, not one held to the app window');
    console.log('PASS out of the app it is an ordinary window: not over other apps, on one desktop, no parent');
    const outView = () => js(outWin.webContents, '(()=>{const w=document.querySelector("[data-bart-window-out]");return w?{title:w.getAttribute("aria-label"),doc:document.title,text:w.querySelector("[data-bart-window-body]").innerText.replace(/\\s+/g," ").trim()}:null})()');
    const shown = await outView();
    assert.equal(shown.title, 'and at sunset?');
    assert.equal(shown.doc, 'and at sunset?', 'the window is named for the conversation');
    assert.ok(shown.text.includes('crosses more air') && !shown.text.includes('Rayleigh'), `that conversation (${shown.text})`);
    const font = (c) => js(c, 'getComputedStyle(document.getElementById("root")).fontFamily');
    assert.equal(await font(outWin.webContents), await font(wc), 'the app\'s type');
    console.log('PASS dragged past the app window\'s edge, it is a window of its own under the pointer, showing the conversation in the app\'s styles');
    // its zoom went out with it, and its own keys change it there
    assert.equal((await zoomIn(outWin.webContents)).data, '1.5', 'out of the app, the zoom it had');
    await zoomKeys(outWin.webContents, ['-']);
    assert.equal((await zoomIn(outWin.webContents)).data, '1.25', 'its own ⌘− in its own window');
    await zoomKeys(outWin.webContents, ['0']);
    assert.equal((await zoomIn(outWin.webContents)).data, '1', '⌘0');
    await zoomKeys(outWin.webContents, ['=']);
    assert.equal((await zoomIn(outWin.webContents)).data, '1.1');
    assert.equal(outWin.webContents.getZoomFactor(), 1, 'its words, not its page');
    assert.equal(wc.getZoomFactor(), 1, 'the app window is not zoomed');
    console.log('PASS out of the app the window keeps its zoom, and ⌘+ / ⌘− / ⌘0 in it change it');
    const shot = async (name) => { if (!process.env.ENGELBART_SHOTS) return; await pause(300); fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, name), (await outWin.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); };
    await shot('bart-window-out.png');

    /* ------------------------------------------------ dark mode, as the app's window has it */
    const ground = (c) => js(c, 'getComputedStyle(document.querySelector("[data-bart-window]")||document.getElementById("root")).backgroundColor');
    const light = await ground(outWin.webContents);
    const theme0 = await js(wc, 'document.documentElement.getAttribute("data-theme")');
    await js(wc, 'document.documentElement.setAttribute("data-theme","dark")');
    await until(async () => (await js(outWin.webContents, 'document.documentElement.getAttribute("data-theme")')) === 'dark', 'dark in its window too');
    const dark = await ground(outWin.webContents);
    await shot('bart-window-out-dark.png');
    assert.notEqual(dark, light, `its ground turns (${light} → ${dark})`);
    await js(wc, theme0 == null ? 'document.documentElement.removeAttribute("data-theme")' : `document.documentElement.setAttribute("data-theme",${JSON.stringify(theme0)})`);
    console.log('PASS it turns dark and back with the app');

    /* ------------------------------------------------ a link in it opens on the app's Stage */
    const tabs0 = await js(wc, 'document.querySelectorAll("[data-stage-tab]").length');
    const link = await js(outWin.webContents, '(()=>{const a=document.querySelector("[data-bart-window-out] a[data-link]");if(!a)return null;const r=a.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),href:a.getAttribute("href")}})()');
    assert.ok(link && /127\.0\.0\.1:9/.test(link.href), 'its answer\'s link');
    await click(outWin.webContents, link.x, link.y);
    await until(async () => (await js(wc, 'document.querySelectorAll("[data-stage-tab]").length')) > tabs0 || js(wc, '[...document.querySelectorAll("[data-stage-tab]")].some((t)=>/127\\.0\\.0\\.1|sunset/.test(t.textContent+(t.title||"")))'), 'the link on the Stage');
    console.log(`PASS a link in it opens on the app's Stage (tabs ${tabs0} → ${await js(wc, '[...document.querySelectorAll("[data-stage-tab]")].map((t)=>t.textContent.trim()).join(" | ")')})`);

    /* ------------------------------------------------ its × closes it; the conversation stays in the document */
    const x = await js(outWin.webContents, '(()=>{const r=document.querySelector("[data-bart-window-close]").getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
    const closing = outWin;
    await click(outWin.webContents, x.x, x.y);
    await until(() => closing.isDestroyed(), 'its window closed by its ×');
    await pause(300);
    assert.equal(await js(wc, 'document.querySelectorAll("[data-bart-window]").length'), 0, 'and not back in the app\'s window');
    assert.ok(await js(wc, '[...document.querySelectorAll("[data-doc-pane=\\"0\\"] [data-line]")].some((el)=>/at sunset/.test(el.dataset.raw||el.textContent))'), 'the conversation is still in the document');
    console.log('PASS its × closes it');

    /* ------------------------------------------------ closed as a window (⌘⇧W): gone from the app too; the app's page reloaded: it goes */
    const popOut = async () => {
      outWin = null;
      await press(1);
      await until(async () => (await windows()).length === 1, 'in the app again');
      const b = await rect(wc, '[data-bart-window-bar]');
      const f = { x: b.x + 60, y: b.y + 18 };
      point('mouseMove', f.x, f.y); point('mouseDown', f.x, f.y);
      for (let i = 1; i <= 8; i += 1) { point('mouseMove', f.x, Math.round(f.y + ((-30 - f.y) * i) / 8)); await pause(30); }
      point('mouseUp', f.x, -30);
      await until(() => outWin && js(outWin.webContents, '!!document.querySelector("[data-bart-window-out]")').catch(() => false), 'out again, past the top');
      return outWin;
    };
    const second = await popOut();
    second.close();
    await until(() => second.isDestroyed(), 'closed as a window');
    await pause(1200);
    assert.equal(await js(wc, 'document.querySelectorAll("[data-bart-window]").length'), 0, 'closed as a window: not back in the app');
    await press(1);
    await until(async () => (await windows()).length === 1, 'opened again after, in the app as before');
    console.log('PASS closed as a window, it is gone from the app too, and opens again as before');
    /* ------------------------------------------------ kept in the sidebar */
    const kept = () => js(wc, '[...document.querySelectorAll("[data-sb-window]")].map((el)=>el.textContent.trim())');
    const section = () => js(wc, '!!document.querySelector("[data-sb-section=windows]")');
    const stored = () => js(wc, `(JSON.parse(localStorage.getItem("engelbart.keptWindows")||"{}")[${JSON.stringify(pid)}]||[]).filter((w)=>w.kept).map((w)=>w.title)`);
    const side = await rect(wc, 'aside[aria-label="Sidebar"]');
    const hold = async (c, from, to, steps = 8, global = null) => {
      const ev = (type, x, y) => mouse(c, type, x, y, global ? { globalX: global.x + x, globalY: global.y + y } : {});
      ev('mouseMove', from.x, from.y); ev('mouseDown', from.x, from.y);
      for (let i = 1; i <= steps; i += 1) { ev('mouseMove', Math.round(from.x + ((to.x - from.x) * i) / steps), Math.round(from.y + ((to.y - from.y) * i) / steps)); await pause(30); }
      await pause(150);
      return () => { ev('mouseUp', to.x, to.y); return pause(300); };
    };
    assert.equal(await section(), false, 'no Windows section while nothing is kept');
    await press(1);
    await until(async () => (await windows()).length === 1, 'the conversation in the app');
    const home = await rect(wc, '[data-bart-window]');
    let b0 = await rect(wc, '[data-bart-window-bar]');
    let release = await hold(wc, { x: b0.x + 60, y: b0.y + 18 }, { x: side.x + 120, y: side.y + Math.round(side.h / 2) });
    assert.equal(await section(), true, 'held over the sidebar, the Windows section shows');
    assert.equal(await js(wc, '!!document.querySelector("[data-sb-window-slot]")'), true, 'with a place for it');
    assert.equal(await js(wc, '!!document.querySelector("[data-bart-window-keeping]")'), true, 'and the window is its bar alone');
    assert.ok((await rect(wc, '[data-bart-window]')).h <= 40, 'its bar\'s height');
    if (process.env.ENGELBART_SHOTS) { await pause(200); fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, 'windows-held.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); }
    await release();
    assert.equal((await windows()).length, 0, 'let go there: gone from over the app');
    assert.deepEqual(await kept(), ['and at sunset?'], 'a row of the Windows section, named for its conversation');
    assert.equal(await js(wc, '!!document.querySelector("[data-sb-window-slot]")'), false, 'the place for one goes when nothing is held');
    await until(async () => JSON.stringify(await stored()) === '["and at sunset?"]', 'remembered as kept');
    console.log('PASS held over the sidebar it is its bar and the Windows section shows; let go there, it is a row');
    if (process.env.ENGELBART_SHOTS) { await pause(200); fs.writeFileSync(path.join(process.env.ENGELBART_SHOTS, 'windows-section.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); }

    // pressed: back where it was before it was dragged in
    let row = await rect(wc, '[data-sb-window]');
    await click(wc, row.x + 40, row.y + row.h / 2);
    await until(async () => (await windows()).length === 1, 'back over the app');
    const back = await rect(wc, '[data-bart-window]');
    assert.deepEqual([back.x, back.y, back.w, back.h], [home.x, home.y, home.w, home.h], 'where it was before the drag');
    assert.equal(await section(), false, 'nothing kept: no section');
    await until(async () => (await stored()).length === 0, 'nor remembered as kept');
    console.log('PASS its row pressed, it is back where it was');

    // dragged off the sidebar: a window under the pointer, following it until let go
    b0 = await rect(wc, '[data-bart-window-bar]');
    release = await hold(wc, { x: b0.x + 60, y: b0.y + 18 }, { x: side.x + 100, y: side.y + 300 });
    await release();
    assert.deepEqual(await kept(), ['and at sunset?'], 'kept again');
    row = await rect(wc, '[data-sb-window]');
    const end = { x: 760, y: 420 };
    release = await hold(wc, { x: row.x + 40, y: row.y + row.h / 2 }, end, 12);
    assert.equal((await windows()).length, 1, 'off the sidebar it is a window again, still held');
    assert.equal(await section(), false);
    await release();
    const pulled = await rect(wc, '[data-bart-window]');
    assert.deepEqual([pulled.x, pulled.y, pulled.w, pulled.h], [end.x - 60, end.y - 19, home.w, home.h], `under the pointer by its bar, where it was let go, its size kept (${JSON.stringify(pulled)})`);
    console.log('PASS its row dragged off the sidebar is a window under the pointer, following it until let go');

    // a window of its own, dragged onto the app's sidebar: kept; pressed after a reload, it is back out where it was
    outWin = null;
    b0 = await rect(wc, '[data-bart-window-bar]');
    release = await hold(wc, { x: b0.x + 60, y: b0.y + 18 }, { x: b0.x + 60, y: -30 }, 8, at0);
    await release();
    await until(() => outWin && js(outWin.webContents, '!!document.querySelector("[data-bart-window-out]")').catch(() => false), 'out past the top');
    const own = outWin, ownAt = own.getBounds();
    const sideOnScreen = { x: at0.x + side.x + 140, y: at0.y + side.y + 260 };
    release = await hold(own.webContents, { x: 60, y: 18 }, { x: sideOnScreen.x - ownAt.x, y: sideOnScreen.y - ownAt.y }, 10, ownAt);
    assert.equal(own.getBounds().height, 38, 'over the app\'s sidebar, its own window is its bar alone');
    assert.equal(await js(wc, '!!document.querySelector("[data-sb-window-slot]")'), true, 'and the app\'s sidebar shows the place for it');
    await release();
    await until(() => own.isDestroyed(), 'its own window gone, kept');
    assert.deepEqual(await kept(), ['and at sunset?']);
    console.log('PASS a window of its own dragged onto the app\'s sidebar is kept there');
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === first, 'the page back');
    await until(async () => JSON.stringify(await kept().catch(() => [])) === '["and at sunset?"]', 'still kept after a reload');
    await until(() => js(wc, '!!document.querySelector("[data-sb-window][data-ready=\'1\']")'), 'its row ready (its conversation read)');
    await pause(600);
    outWin = null;
    row = await rect(wc, '[data-sb-window]');
    await click(wc, row.x + 40, row.y + row.h / 2);
    await until(() => outWin && js(outWin.webContents, '!!document.querySelector("[data-bart-window-out]")').catch(() => false), 'pressed: out again');
    const again = outWin.getBounds();
    assert.deepEqual([again.x, again.y, again.width, again.height], [ownAt.x, ownAt.y, ownAt.width, ownAt.height], `back out where it was (${JSON.stringify(again)} vs ${JSON.stringify(ownAt)})`);
    console.log('PASS kept rows outlast a reload; pressed, one that came from the desktop is back out where it was');

    // a row's ×: gone for good
    const back2 = outWin;
    const ownNow = back2.getBounds();
    release = await hold(back2.webContents, { x: 60, y: 18 }, { x: sideOnScreen.x - ownNow.x, y: sideOnScreen.y - ownNow.y }, 10, ownNow);
    await release();
    await until(() => back2.isDestroyed(), 'kept again');
    await js(wc, 'document.querySelector("[data-sb-window-close]").click()');
    await until(async () => !(await section()), 'its × closes it: no row, no section');
    await until(async () => (await stored()).length === 0, 'nor remembered as kept (written a moment after)');
    assert.equal((await windows()).length, 0, 'and it is not back over the app');
    console.log('PASS a row\'s × closes its window for good');

    /* ------------------------------------------------ the next start: every window opens again where it was */
    // (Hudson, 2026-11-30: "ensures windows reopen when i run eng-dev"; a reload of the page is the same start, quicker)
    const third = await popOut();
    const thirdAt = third.getBounds();
    await press(0);
    await until(async () => (await windows()).length === 1, 'the other conversation in the app');
    b0 = await rect(wc, '[data-bart-window-bar]');
    await drag(wc, { x: b0.x + 60, y: b0.y + 18 }, { x: 900 - b0.x, y: 260 - b0.y });
    const inAt = await rect(wc, '[data-bart-window]');
    await pause(400); // (written a moment after it rests)
    outWin = null;
    wc.reload();
    await until(() => third.isDestroyed(), 'its own window goes with the app\'s page');
    await until(() => outWin && !outWin.isDestroyed() && js(outWin.webContents, '!!document.querySelector("[data-bart-window-out]")').catch(() => false), 'and opens again once the page is back');
    const reopened = outWin.getBounds();
    assert.deepEqual([reopened.x, reopened.y, reopened.width, reopened.height], [thirdAt.x, thirdAt.y, thirdAt.width, thirdAt.height], `on the desktop where it was (${JSON.stringify(reopened)} vs ${JSON.stringify(thirdAt)})`);
    assert.equal((await outView()).title, 'and at sunset?', 'the same conversation');
    await until(async () => (await windows()).length === 1, 'the one in the app, back');
    const inBack = await rect(wc, '[data-bart-window]');
    assert.deepEqual([inBack.x, inBack.y, inBack.w, inBack.h], [inAt.x, inAt.y, inAt.w, inAt.h], 'in the app where it was');
    assert.equal((await windows())[0].title, 'why is the sky blue?');
    console.log('PASS at the next start every window opens again where it was, on the desktop and in the app');
    // closed by the person (as ⌘⇧W does), it is forgotten: the next start does not bring it back
    const closedOne = outWin;
    closedOne.close();
    await until(() => closedOne.isDestroyed(), "closed as a window");
    await pause(600);
    outWin = null;
    wc.reload();
    await until(async () => (await here(wc).catch(() => null)) === first, 'the page back');
    await until(async () => (await windows()).length === 1, 'the one in the app, back again');
    await pause(1500);
    assert.equal(outWin, null, 'the one closed as a window does not come back');
    console.log('PASS a window closed by the person is forgotten');
    console.log('bart window smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('bart window smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
