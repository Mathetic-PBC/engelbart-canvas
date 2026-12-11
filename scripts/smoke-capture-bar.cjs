'use strict';

// npm run build && npx electron scripts/smoke-capture-bar.cjs
// Quick capture's bar, 2026-11-22 round, in the real app, hidden, on disposable data (as scripts/smoke-capture.cjs):
//
//   a press elsewhere (the bar's window told 'blur')  → the bar closes (2026-11-28; 2026-11-22 to then it stayed up)
//   ⌘⌘ while it has the keyboard                      → it closes
//   its ×                                             → it closes; hovered, it keeps a card under it, light and dark
//   a press on the bar's surface, moved (2026-11-28)  → both windows move by the pointer's travel, the caret stays in
//                                                       the field; a press on the field or a button moves nothing; the
//                                                       next opening is placed as always
//   ⌘K applies (what is in front has a window)        → a "⌘ K Add screenshot" pill after ⌘S's, Today's note after both
//   ⌘K with no picture back (2026-11-23)              → the bar says so and stays, what is typed kept
//   a picture pasted while a message is being typed   → shown small in the bar, the words kept; its × takes it out;
//                                                       Enter keeps the words and the pictures in today's note
//   Today's note                                      → today's daily note open in the app's window, the bar closed
//   a thought, Enter after the typing rested          → the reader's word was already back (read ahead)
//
// Not here: a real press on another app, the bar put on the desktop, the ⌘⌘ helper (a hidden run registers none), a
// real window number for ⌘K (the pill is shown by telling the page what is in front, as main does), a real drag with
// the mouse (a hidden window gets no pointer: the page is handed the presses and moves, and the windows' bounds read),
// a real hover (the ×'s :hover rule is read and drawn on a stand-in).
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-bar-smoke-'));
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
    await api(`createProjectWithWelcome({name:'Bar smoke', directory:${JSON.stringify(root)}})`);
    const { dataRoot } = await api('config()');
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');

    await api('openCapture()');
    const barWin = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    const bc = barWin.webContents;
    assert.equal(barWin.isVisible(), false, 'a hidden run does not show the bar');
    await until(() => js(bc, '!!window.captureAPI && document.activeElement && document.activeElement.id === "q"').catch(() => false), 'the bar opened on its field');
    // the page counts its closings, and what main says is in front
    await js(bc, `window.__closed = 0; window.captureAPI.onClosed(() => { window.__closed += 1; }); window.__fronts = 0; window.captureAPI.onFront(() => { window.__fronts += 1; }); true`);
    const type = (text) => js(bc, `(()=>{const q=document.querySelector('#q');q.value=${JSON.stringify(text)};q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const press = (key) => js(bc, `document.querySelector('#q').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true}))`);
    const pills = () => js(bc, `[...document.querySelectorAll('#under .act')].map((el)=>el.id + ':' + el.textContent.replace(/\\s+/g,' ').trim())`);
    const openAgain = async () => { await api('openCapture()'); await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === ''`), 'the bar opened again'); };

    // the × and Today's note are there from the start; nothing in front here, so no ⌘S or ⌘K
    facts.shut = await js(bc, `(()=>{const b=document.querySelector('#shut');const r=b.getBoundingClientRect();return {label:b.getAttribute('aria-label'),solid:b.hasAttribute('data-solid'),size:Math.round(r.width)+'x'+Math.round(r.height)}})()`);
    assert.deepEqual([facts.shut.label, facts.shut.solid], ['Close', true]);
    facts.pillsAlone = await pills();
    assert.deepEqual(facts.pillsAlone, ['open-today:Today’s note']);
    assert.equal(await js(bc, `!!document.querySelector('#open-today svg use[href="#i-note"]')`), true, 'with a note icon');

    // 2026-11-24: the keyboard's first stop in the page is the field, not the × (the window, given the keyboard, puts the
    // caret on the first stop there is); and the × gives the caret back should anything put it there.
    facts.firstStop = await js(bc, `(()=>{const stops=[...document.querySelectorAll('button,textarea,input,[tabindex]')].filter((el)=>!el.disabled && el.tabIndex >= 0 && el.offsetParent !== null);return stops[0] && stops[0].id})()`);
    assert.equal(facts.firstStop, 'q', 'the field is the first stop');
    // (a hidden window's page is sent no focus events, so the ×'s own listener is not what is tried here: the window's is)
    facts.shutFocus = await js(bc, `(()=>{document.querySelector('#shut').focus();const was=document.activeElement.id;window.dispatchEvent(new Event('focus'));return was + '>' + document.activeElement.id})()`);
    assert.equal(facts.shutFocus, 'shut>q', 'the keyboard on the window with the caret on the ×: back to the field');

    // a press elsewhere: the bar closes (2026-11-28, as it did before 2026-11-22)
    await type('Half a thought');
    barWin.emit('blur');
    await until(() => js(bc, 'window.__closed === 1'), 'a press elsewhere closed it');
    facts.afterBlur = await js(bc, `window.__closed + '|' + document.querySelector('#bar').classList.contains('is-saved')`);
    // ⌘⌘ while it has the keyboard: it closes
    await openAgain();
    await api('openCapture()');
    await until(() => js(bc, 'window.__closed === 2'), '⌘⌘ closed it');

    // its ×
    await openAgain();
    await js(bc, `document.querySelector('#shut').click()`);
    await until(() => js(bc, 'window.__closed === 3'), 'the × closed it');
    // hovered, the × keeps a card under it (2026-11-28): its :hover rule drawn on a stand-in, in light and in dark. Until
    // then dark's hover colour (a 6% white wash) replaced the card, over a transparent window.
    const hoverAlpha = () => js(bc, `(()=>{const rule=[...document.styleSheets].flatMap((sh)=>[...sh.cssRules]).find((r)=>r.selectorText==='.shut:hover');
      const el=document.createElement('button');el.className='shut';el.style.cssText=rule.style.cssText;document.querySelector('#stack').appendChild(el);
      const bg=getComputedStyle(el).backgroundColor;el.remove();const m=bg.match(/rgba?\(([^)]+)\)/);const parts=m?m[1].split(',').map(Number):[];return {bg,alpha:parts.length===4?parts[3]:1,dark:matchMedia('(prefers-color-scheme: dark)').matches}})()`);
    facts.shutHover = {};
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      await until(() => js(bc, `matchMedia('(prefers-color-scheme: dark)').matches === ${theme === 'dark'}`), `the bar in ${theme}`);
      facts.shutHover[theme] = await hoverAlpha();
      assert.ok(facts.shutHover[theme].alpha >= 0.9, `the hovered × has a background in ${theme}: ${JSON.stringify(facts.shutHover[theme])}`);
    }
    nativeTheme.themeSource = 'system';

    // dragged by its surface (2026-11-28): a press on the logo, moved; the page is handed the events (a hidden window gets
    // no pointer) and main moves both windows by the pointer's travel on the screen since the press
    await openAgain();
    await type('Moving thought');
    const glassWin = barWin.getParentWindow();
    const placed = barWin.getBounds(), glassPlaced = glassWin.getBounds();
    const mouse = (sel, type, x, y, buttons = 1) => js(bc, `(()=>{const el=${sel === 'document' ? 'document' : `document.querySelector(${JSON.stringify(sel)})`};const e=new MouseEvent(${JSON.stringify(type)},{bubbles:true,cancelable:true,button:0,buttons:${buttons},screenX:${x},screenY:${y}});el.dispatchEvent(e);return e.defaultPrevented})()`);
    const moved = () => { const b = barWin.getBounds(), g = glassWin.getBounds(); return { dx: b.x - placed.x, dy: b.y - placed.y, glass: [g.x - b.x, g.y - b.y], glassMoved: [g.x - glassPlaced.x, g.y - glassPlaced.y] }; };
    facts.dragPressKept = await mouse('#bar .mark', 'mousedown', 500, 300);
    await mouse('document', 'mousemove', 560, 330);
    await mouse('document', 'mousemove', 620, 380);
    await until(() => { const m = moved(); return m.dx === 120 && m.dy === 80; }, 'the bar followed the drag');
    await mouse('document', 'mouseup', 620, 380, 0);
    await mouse('document', 'mousemove', 900, 600, 0);
    await pause(150);
    facts.drag = { ...moved(), caret: await js(bc, `document.activeElement.id + '|' + document.querySelector('#q').value`) };
    assert.deepEqual([facts.drag.dx, facts.drag.dy, facts.drag.glassMoved], [120, 80, [120, 80]], 'moved by the travel, and not after it was let go');
    assert.deepEqual(facts.drag.glass, [glassPlaced.x - placed.x, glassPlaced.y - placed.y], 'the glass still under the bar');
    assert.equal(facts.dragPressKept, true, 'the press is the drag\'s');
    assert.equal(facts.drag.caret, 'q|Moving thought', 'the caret stays in the field, the words with it');
    // a press on the field, on a button: no drag
    const unmoved = barWin.getBounds();
    for (const sel of ['#q', '#dest', '#shut']) {
      await mouse(sel, 'mousedown', 100, 100);
      await mouse('document', 'mousemove', 260, 240);
      await mouse('document', 'mouseup', 260, 240, 0);
    }
    await pause(150);
    facts.noDrag = [barWin.getBounds().x - unmoved.x, barWin.getBounds().y - unmoved.y];
    assert.deepEqual(facts.noDrag, [0, 0], 'the field and the buttons keep their presses');
    // the next opening is placed as always
    await js(bc, `document.querySelector('#shut').click()`);
    await until(() => js(bc, 'window.__closed === 4'), 'closed after the drag');
    await openAgain();
    facts.placedAgain = [barWin.getBounds().x - placed.x, barWin.getBounds().y - placed.y];
    assert.deepEqual(facts.placedAgain, [0, 0], 'opened where it always opens');
    await js(bc, `document.querySelector('#shut').click()`);
    await until(() => js(bc, 'window.__closed === 5'), 'closed');

    // ⌘K applies when what is in front has a window: its pill after ⌘S's, Today's note after both
    await openAgain();
    bc.send('capture:front', { kind: 'pdf', app: 'Preview', title: 'paper.pdf', where: 'Preview', noun: 'PDF', marks: 0, shot: true, allow: false });
    await until(async () => (await pills()).length === 3, 'the three pills');
    facts.pills = await pills();
    assert.deepEqual(facts.pills, ['save-page:⌘SSave PDF', 'add-shot:⌘KAdd screenshot', 'open-today:Today’s note']);
    await shot(bc, 'bar-pills');
    bc.send('capture:front', { kind: 'app', app: 'Terminal', title: 'zsh', where: 'Terminal', noun: '', marks: 0, shot: true, allow: false });
    await until(async () => (await pills()).length === 2, 'no page to save: ⌘K and Today\'s note');
    facts.pillsNoPage = await pills();
    assert.deepEqual(facts.pillsNoPage, ['add-shot:⌘KAdd screenshot', 'open-today:Today’s note']);

    // Today's note: today's daily note open in the window, the bar closed
    const name = dailyName(new Date());
    await js(bc, `document.querySelector('#open-today').click()`);
    await until(() => js(bc, 'window.__closed === 6'), 'the bar gave way');
    facts.todayTab = await until(async () => { const tabs = await js(wc, `[...document.querySelectorAll('[data-doc-tab]')].map((t)=>t.textContent.trim())`); return tabs.some((title) => title.includes(name)) ? tabs : null; }, 'today\'s note open as a tab', 200);
    assert.ok(fs.existsSync(path.join(dataRoot, 'assets', 'daily', `${name}.md`)));

    // a thought, Enter after the typing rested: the reader's word already back
    await openAgain();
    await type('Margin notes as retrieval cues');
    await pause(800);
    await press('Enter');
    await until(() => js(bc, `document.querySelector('#bar').classList.contains('is-saved')`), 'kept');
    facts.readAhead = await js(bc, `(()=>{const t=window.__captureTiming.send.at(-1);return {kind:t.kind,readMs:Math.round((t.read-t.got)*10)/10,sentToBack:Math.round((t.back-t.sent)*10)/10}})()`);
    assert.equal(facts.readAhead.kind, 'remember');
    assert.ok(facts.readAhead.readMs < 30, `read ahead, not read again (the scripted reader takes 60 ms): ${JSON.stringify(facts.readAhead)}`);
    assert.match(fs.readFileSync(path.join(dataRoot, 'assets', 'daily', `${name}.md`), 'utf8'), /\nMargin notes as retrieval cues\n/);

    // 2026-11-23: pictures go with what is being typed. ⌘K with no picture back (a hidden run has no window in front):
    // the bar says so and stays, the words kept.
    // (a saved line closes the bar a moment later: it is opened again once it has)
    const closedAfter = async (n) => { await until(async () => (await js(bc, 'window.__closed')) > n, 'the saved bar closed', 400); };
    await closedAfter(6);
    await openAgain();
    await type('The figure in section two');
    await js(bc, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',code:'KeyK',metaKey:true,bubbles:true,cancelable:true}))`);
    facts.shotNote = await until(() => js(bc, `(document.querySelector('#atts .att-note')||{}).textContent || ''`), '⌘K said why no picture came');
    facts.afterShot = await js(bc, `[document.querySelector('#bar').classList.contains('is-saved'), document.querySelector('#q').value, document.activeElement.id, window.__closed].join('|')`);
    assert.match(facts.shotNote, /no window in front/);
    assert.equal(facts.afterShot.replace(/\|\d+$/, ''), 'false|The figure in section two|q', 'the bar stays, the words and the caret with it');
    // A picture pasted (a paste that carries an image file, as a screenshot on the clipboard does), then a second.
    const closedBefore = await js(bc, 'window.__closed');
    const paste = (name, r, g, b) => js(bc, `(async()=>{const c=document.createElement('canvas');c.width=64;c.height=40;const x=c.getContext('2d');x.fillStyle='rgb(${r},${g},${b})';x.fillRect(0,0,64,40);
      const blob=await new Promise((done)=>c.toBlob(done,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],${JSON.stringify(name)},{type:'image/png'}));
      const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});document.querySelector('#q').dispatchEvent(e);return e.defaultPrevented;})()`);
    assert.equal(await paste('image.png', 200, 40, 40), true, 'the paste is the bar\'s');
    await until(() => js(bc, `document.querySelectorAll('#atts .att').length === 1`), 'the pasted picture is in the bar');
    assert.equal(await paste('Figure 2.png', 40, 40, 200), true);
    await until(() => js(bc, `document.querySelectorAll('#atts .att').length === 2`), 'and the second');
    await until(() => js(bc, `[...document.querySelectorAll('#atts .att img')].every((img)=>img.complete && img.naturalWidth === 64)`), 'both drawn');
    facts.held = await js(bc, `({names:[...document.querySelectorAll('#atts .att')].map((el)=>el.title), q:document.querySelector('#q').value, saved:document.querySelector('#bar').classList.contains('is-saved'), focus:document.activeElement.id, send:document.querySelector('#send').disabled, barH:Math.round(document.querySelector('#bar').getBoundingClientRect().height), closed: window.__closed})`);
    assert.deepEqual([facts.held.names, facts.held.q, facts.held.saved, facts.held.focus, facts.held.send, facts.held.closed], [['Pasted image', 'Figure 2'], 'The figure in section two', false, 'q', false, closedBefore], 'held with the words; the bar still open on its field');
    await shot(bc, 'bar-pictures');
    // text pasted goes in where the caret is, as a document takes it (2026-11-30: a PDF's line breaks out, links kept,
    // scripts/smoke-capture-mentions.cjs), the pictures kept
    facts.textPaste = await js(bc, `(()=>{const q=document.querySelector('#q');q.setSelectionRange(q.value.length,q.value.length);const dt=new DataTransfer();dt.setData('text/plain',' words');const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});q.dispatchEvent(e);return {prevented:e.defaultPrevented,q:q.value,pictures:document.querySelectorAll('#atts .att').length};})()`);
    assert.deepEqual(facts.textPaste, { prevented: true, q: 'The figure in section two words', pictures: 2 }, 'text goes into the field');
    // a picture's × takes it out
    await paste('extra.png', 10, 200, 10);
    await until(() => js(bc, `document.querySelectorAll('#atts .att').length === 3`), 'a third');
    await js(bc, `document.querySelectorAll('#atts .att-x')[2].click()`);
    assert.equal(await js(bc, `document.querySelectorAll('#atts .att').length`), 2, 'its × took it out');
    // more typed, then Enter: the words and both pictures in today's note, the pictures in the library
    await type('The figure in section two, and its caption');
    assert.equal(await js(bc, `document.querySelectorAll('#atts .att').length`), 2, 'typing keeps them');
    await pause(700);
    await press('Enter');
    await until(() => js(bc, `document.querySelector('#bar').classList.contains('is-saved')`), 'kept with its pictures');
    const daily = fs.readFileSync(path.join(dataRoot, 'assets', 'daily', `${name}.md`), 'utf8');
    facts.pictureEntry = (daily.match(/\nThe figure in section two, and its caption\n(!\[Pasted image\]\(img:[\w-]+\))\n(!\[Figure 2\]\(img:[\w-]+\))\n/) || []).slice(1);
    assert.equal(facts.pictureEntry.length, 2, `the entry shows both under the words:\n${daily}`);
    const kept = fs.readdirSync(path.join(dataRoot, 'assets', 'images'));
    assert.equal(kept.filter((file) => file.endsWith('.png')).length, 2, 'two images kept');
    facts.library = await until(async () => { const got = await api(`readImage(${JSON.stringify(facts.pictureEntry[0].match(/img:([\w-]+)/)[1])})`).catch(() => null); return got ? { name: got.name, mime: got.mime, bytes: got.bytes.length } : null; }, 'the picture read back as a note\'s image is');
    assert.deepEqual([facts.library.name, facts.library.mime], ['Pasted image', 'image/png']);
    // a picture alone is sent too
    await closedAfter(closedBefore);
    await openAgain();
    assert.equal(await js(bc, `document.querySelectorAll('#atts .att').length + '|' + document.querySelector('#atts').hidden`), '0|true', 'a new bar holds none');
    await paste('image.png', 90, 90, 90);
    await until(() => js(bc, `document.querySelectorAll('#atts .att').length === 1 && !document.querySelector('#send').disabled`), 'a picture alone can be sent');
    const beforeAlone = await js(bc, 'window.__closed');
    await press('Enter');
    await until(() => js(bc, `document.querySelector('#bar').classList.contains('is-saved')`), 'a picture alone kept');
    assert.equal(fs.readdirSync(path.join(dataRoot, 'assets', 'images')).length, 3);

    // 2026-11-24: an agent named at the start is asked as a document's line asks it; the Ask row says which.
    await closedAfter(beforeAlone);
    await openAgain();
    await type('@discover tutors that fade --quick');
    facts.askRow = await until(() => js(bc, `(document.querySelector('#more .askbart .what')||{}).textContent || ''`), 'the Ask row for an agent named');
    assert.match(facts.askRow.replace(/\s+/g, ' '), /^Ask Discover\s*“tutors that fade --quick”$/);
    await type('@create a one-page summary');
    assert.match(await js(bc, `document.querySelector('#more .askbart .what').textContent`), /^Ask Create/);
    // Answer in background: while a question is answered, the button closes the bar; the answer goes on into today's
    // note and the question is a row of Agents, running, then waiting to be looked at.
    await type('What is a trail? --opus');
    const before = await js(bc, 'window.__closed');
    await press('Enter');
    await until(() => js(bc, `!!document.querySelector('#ans-background')`), 'Answer in background, beside Stop');
    facts.answerActs = await js(bc, `[...document.querySelectorAll('#ans-acts button')].map((b)=>b.textContent)`);
    assert.deepEqual(facts.answerActs, ['Answer in background', 'Stop']);
    await shot(bc, 'bar-answering');
    await js(bc, `document.querySelector('#ans-background').click()`);
    await until(async () => (await js(bc, 'window.__closed')) === before + 1, 'the bar closed');
    const agentOfBar = async () => (await api('nav()')).agents.find((agent) => /^capture-/.test(agent.id)) || null;
    facts.running = await until(agentOfBar, 'the question is one of Agents');
    assert.deepEqual([facts.running.kind, facts.running.projectId, facts.running.workspaceId, facts.running.doc && facts.running.doc.kind], ['bart', null, null, 'note']);
    // its row in the window's Agents, said to be the bar's
    await js(wc, `document.querySelector('[data-sb-trigger="agents"]').click()`);
    facts.agentRow = await until(() => js(wc, `(()=>{const row=document.querySelector('[data-sb-panel="agents"] [data-agent-entry^="agent:capture-"]');return row ? row.dataset.agentState + '|' + row.textContent.replace(/\\s+/g,' ') : ''})()`), 'its row in Agents');
    assert.match(facts.agentRow, /^(running|unseen)\|Bart.*Quick capture/);
    await shot(wc, 'agents-row');
    // answered into the note with the bar closed; then it waits to be looked at
    facts.waiting = await until(async () => { const agent = await agentOfBar(); return agent && agent.status === 'waiting' ? agent.status : null; }, 'answered in the background', 400);
    const answeredNote = fs.readFileSync(path.join(dataRoot, 'assets', 'daily', `${name}.md`), 'utf8');
    assert.match(answeredNote, /\n@chat What is a trail\? --opus\nbart\+?> /, answeredNote);
    await until(() => js(wc, `(document.querySelector('[data-sb-panel="agents"] [data-agent-entry^="agent:capture-"]')||{dataset:{}}).dataset.agentState === 'unseen'`), 'its row waits to be looked at');
    // the row pressed: today's note in front
    await js(wc, `document.querySelector('[data-sb-panel="agents"] [data-agent-entry^="agent:capture-"]').click()`);
    facts.wentTo = await until(async () => { const front = await js(wc, `(document.querySelector('[data-doc-tab][data-on="1"]')||{}).textContent || ''`); return front.includes(name) ? front.trim() : null; }, 'the row opens today\'s note', 200);
    // An agent named, asked: Discover works in the project the window shows, its line and title in today's note as a
    // document's are (the scripted run answers; a real one searches).
    await openAgain();
    await type('@discover tutors that fade --quick');
    await press('Enter');
    await until(() => js(bc, `!!document.querySelector('#more .ans')`), 'Discover answering under the bar');
    facts.discoverDone = await until(() => js(bc, `(()=>{const m=document.querySelector('#ans-meta');return document.querySelector('#ans-open') ? (m.textContent || 'done') + ' | ' + document.querySelector('#ans-body').innerText.slice(0,200) : ''})()`), 'Discover finished', 600);
    const discoverNote = fs.readFileSync(path.join(dataRoot, 'assets', 'daily', `${name}.md`), 'utf8');
    facts.discoverLines = discoverNote.split('\n').filter((line) => /\[discover |^@discover /.test(line));
    assert.equal(facts.discoverLines.length, 2, discoverNote);
    assert.match(facts.discoverLines[0], /^bart#\+? \[discover [^\]]+\] /);
    assert.equal(facts.discoverLines[1], '@discover tutors that fade --quick');
    assert.equal((await api('nav()')).agents.filter((agent) => /^capture-/.test(agent.id)).length, 1, 'answered with the bar open: no row of Agents for it');

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
