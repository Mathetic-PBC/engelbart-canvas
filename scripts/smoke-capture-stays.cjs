'use strict';

// npm run build && npx electron scripts/smoke-capture-stays.cjs
// The ⌘⌘ bar stays up while Bart answers, and Resume (board card bar-stays; Hudson, 2026-12-01: "if bart is stilln
// responding in a cmd cmd window cvlicking elsewhere on screenshouldnt cloise this … if ive hovered oncen its done
// generatign then clicking elsewhere dismisses it"; 2026-12-11: "add an always there pill that says resume … only if the
// last thing was a Bart chat"). In the real app, hidden, on disposable data, with the scripted Chat:
//
//   a press elsewhere (the bar's window told 'blur') while the answer comes  → the bar stays
//   the answer done, not yet looked at, a press elsewhere                     → the bar stays
//   the pointer over the finished answer, then a press elsewhere              → the bar closes
//   opened again after a conversation with Chat                               → a Resume pill, first under the bar
//   Resume                                                                    → the conversation drawn again, the field
//                                                                               for a reply, and a reply goes on with it
//   Escape while an answer comes                                              → closes, as ever
//   a line kept (/remember) after it                                          → no Resume
//
// The scripted Chat answers at once, so "while it comes" is made by holding the bar's done event back for a moment (main
// has the answer; the page is still waiting for it). Not here: a real press on another app, a real pointer, a Resume of
// an answer still running in main (test/capture-bar-stays.test.cjs holds that snapshot).
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-stays-smoke-'));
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
    await api(`createProjectWithWelcome({name:'Stays smoke', directory:${JSON.stringify(root)}})`);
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
    const openAgain = async () => { await api('openCapture()'); await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === '' && !document.querySelector('#more .ans')`), 'the bar opened again'); };
    const file = path.join(dataRoot, 'assets', 'daily', `${dailyName(new Date())}.md`);
    // the page's done events held back while `holding` (the answer still coming, as the page sees it)
    const realSend = bc.send.bind(bc), heldBack = [];
    let holding = false;
    bc.send = (channel, payload, ...rest) => { if (holding && channel === 'capture:answer' && payload && payload.done) { heldBack.push([channel, payload]); return undefined; } return realSend(channel, payload, ...rest); };
    const letThrough = () => { holding = false; for (const [channel, payload] of heldBack.splice(0)) realSend(channel, payload); };
    const done = () => js(bc, `(()=>{const m=document.querySelector('#ans-meta');return !!(m && /^Chat · /.test(m.textContent) && document.querySelector('#ans-open'))})()`);
    const closedCount = () => js(bc, 'window.__closed');

    assert.deepEqual(await pills(), ['open-today:Today’s note'], 'no Resume before anything was asked');

    // asked; while the answer comes a press elsewhere leaves the bar up
    holding = true;
    await type('What is a trail?');
    await press('Enter');
    await until(() => js(bc, `!!document.querySelector('#more .ans')`), 'the answer under the bar');
    await until(() => heldBack.length > 0, 'the answer done in main, held back from the page', 400);
    assert.equal(await done(), false, 'the page still waits for it');
    barWin.emit('blur');
    await pause(150);
    facts.whileAnswering = await closedCount();
    assert.equal(facts.whileAnswering, 0, 'a press elsewhere while Bart answers leaves the bar up');
    // done, not looked at: still up
    letThrough();
    await until(done, 'the answer finished', 400);
    barWin.emit('blur');
    await pause(150);
    facts.doneNotSeen = await closedCount();
    assert.equal(facts.doneNotSeen, 0, 'done but not looked at: a press elsewhere leaves it up');
    // the pointer over the answer, then a press elsewhere: closed
    await js(bc, `document.querySelector('#more .ans .ans-body').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))`);
    barWin.emit('blur');
    await until(async () => (await closedCount()) === 1, 'looked at, a press elsewhere closed it');

    // opened again: Resume, first under the bar
    await openAgain();
    facts.pillsAfterChat = await pills();
    assert.deepEqual(facts.pillsAfterChat, ['resume:Resume', 'open-today:Today’s note']);
    await js(bc, `document.querySelector('#resume').click()`);
    await until(() => js(bc, `document.querySelectorAll('#ans-body .turn').length === 1`), 'the conversation drawn again');
    facts.resumed = await js(bc, `[...document.querySelectorAll('#ans-body .ans-q')].map((el)=>el.textContent).join(' / ') + '|' + document.querySelector('#q').placeholder + '|' + document.querySelector('#q').readOnly + '|' + /FAKE ANSWER/.test(document.querySelector('#ans-body').innerText) + '|' + !!document.querySelector('#ans-open')`);
    assert.equal(facts.resumed, 'What is a trail?|Reply…|false|true|true');
    assert.deepEqual(await pills(), [], 'the pills give way to the conversation');
    // a resumed conversation is held as an answer is until looked at, then a reply goes on with it
    barWin.emit('blur');
    await pause(150);
    assert.equal(await closedCount(), 1, 'resumed, not yet looked at: stays');
    await type('and a margin note');
    await press('Enter');
    await until(async () => (await js(bc, `document.querySelectorAll('#ans-body .turn').length`)) === 2 && (await done()), 'the reply answered', 400);
    assert.match(fs.readFileSync(file, 'utf8'), /\n@chat What is a trail\?\n(?:bart\+?>.*\n)+@chat and a margin note\nbart\+?> /, 'the reply is a turn of the same conversation in the note');
    // Escape closes, even while an answer comes
    holding = true;
    await type('and a third');
    await press('Enter');
    await until(() => heldBack.length > 0, 'the third turn done in main, held back', 400);
    await js(bc, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    await until(async () => (await closedCount()) === 2, 'Escape closed it while held');
    letThrough();
    // opened again: Resume shows the three turns
    await openAgain();
    await js(bc, `document.querySelector('#resume').click()`);
    await until(() => js(bc, `document.querySelectorAll('#ans-body .turn').length === 3`), 'three turns drawn again');
    facts.threeTurns = await js(bc, `[...document.querySelectorAll('#ans-body .ans-q')].map((el)=>el.textContent)`);
    assert.deepEqual(facts.threeTurns, ['What is a trail?', 'and a margin note', 'and a third']);
    await shot(bc, 'resumed');
    await js(bc, 'window.captureAPI.close()');
    await until(async () => (await closedCount()) === 3, 'closed');

    // a line kept: the last thing done in the bar was not a chat, so no Resume
    await openAgain();
    await type('/remember buy oat milk');
    await press('Enter');
    await until(() => js(bc, `document.querySelector('#bar').classList.contains('is-saved')`), 'kept');
    await until(async () => (await closedCount()) === 4, 'the saved line closed the bar', 200);
    await openAgain();
    facts.pillsAfterKeep = await pills();
    assert.deepEqual(facts.pillsAfterKeep, ['open-today:Today’s note']);

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
