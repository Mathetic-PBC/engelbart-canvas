'use strict';

// npm run build && npx electron scripts/smoke-capture-effort.cjs
// The model and effort in the ⌘⌘ bar (board card bar-effort; Hudson, 2026-12-11: "It should also like show the selector
// picker like a Bart chat because I don't see that here. It should also be able to escalate to a harder model, just like
// a Bart chat."). In the real app, hidden, on disposable data, with the scripted Chat:
//
//   a question to Chat typed          → a chip with the model and effort it starts on, in the project picker's place
//   the chip                          → the document's selector (BartPicker); a model and an effort picked: the chip says so
//   Enter                             → answered on what was picked (the answer's foot, the note)
//   ↻ under the answer                → the selector with its send; another model picked and sent: the answer asked again
//                                       in place, the note keeping one question and the new answer
//   a thought (no question)           → no chip, the project picker
//
// Not here: a real pointer (presses are handed to the rows), real models (the scripted Chat says what it ran on).
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-effort-smoke-'));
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
    await api(`createProjectWithWelcome({name:'Effort smoke', directory:${JSON.stringify(root)}})`);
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
    const file = path.join(dataRoot, 'assets', 'daily', `${dailyName(new Date())}.md`);
    const done = () => js(bc, `(()=>{const m=document.querySelector('#ans-meta');return m && /^Chat · /.test(m.textContent) && document.querySelector('#ans-open') ? m.textContent : ''})()`);
    const chip = () => js(bc, `(()=>{const m=document.querySelector('#model');return m.hidden ? null : document.querySelector('#model-label').textContent + '|' + getComputedStyle(document.querySelector('#dest')).display})()`);
    const pickRow = (list, label) => js(bc, `(()=>{const row=[...document.querySelectorAll('[data-bart-picker] [aria-label=${JSON.stringify(list)}] [role=option]')].find((el)=>el.textContent.replace('✓','').trim()===${JSON.stringify(label)});if(!row)return false;row.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));return true})()`);
    const pickerOpen = () => js(bc, `!!document.querySelector('[data-bart-picker]')`);

    // a thought: the project picker, no chip
    await type('a thought about trails');
    facts.thoughtChip = await chip();
    assert.equal(facts.thoughtChip, null);
    // a question to Chat: the chip, where the project picker was
    await type('What is a trail?');
    facts.chip = await chip();
    assert.equal(facts.chip, 'Sonnet High|none', 'the step a question from the bar starts on');
    await js(bc, `document.querySelector('#model').click()`);
    await until(pickerOpen, 'the selector open');
    facts.rows = await js(bc, `[...document.querySelectorAll('[data-bart-picker] [role=option]')].map((el)=>el.textContent.replace('✓','').trim() + (el.getAttribute('aria-selected')==='true'?'*':''))`);
    assert.ok(facts.rows.includes('Sonnet*') && facts.rows.includes('High*'), `marked where it starts: ${facts.rows}`);
    assert.equal(await pickRow('Model', 'Opus'), true);
    await until(async () => (await chip()) === 'Opus High|none', 'the chip took the model');
    assert.equal(await pickRow('Effort', 'Max'), true);
    await until(async () => (await chip()) === 'Opus Max|none', 'the chip took the effort');
    await shot(bc, 'effort-chip-picker');
    assert.equal(await js(bc, `document.activeElement.id`), 'q', 'the caret stayed in the field');
    // Escape closes the selector before the bar
    await js(bc, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    await until(async () => !(await pickerOpen()), 'Escape closed the selector');
    assert.equal(await js(bc, 'window.__closed'), 0, 'and not the bar');
    await press('Enter');
    facts.answered = await until(done, 'answered', 400);
    assert.match(facts.answered, /^Chat · Opus · max · /, 'answered on what was picked');
    assert.match(fs.readFileSync(file, 'utf8'), /\n@chat What is a trail\?\nbart\+?> FAKE ANSWER[^\n]*\n(?:bart\+?>.*\n)*bart\+?> \*Chat · Opus · max · /);
    // replying: the chip stays, on the pick
    facts.replyChip = await chip();
    assert.equal(facts.replyChip, 'Opus Max|none');

    // ↻: the selector with its send, marked with what answered; another model sent: asked again in place
    await js(bc, `document.querySelector('#ans-regen').click()`);
    await until(pickerOpen, 'the selector under the answer');
    facts.regenRows = await js(bc, `[...document.querySelectorAll('[data-bart-picker] [role=option][aria-selected=true]')].map((el)=>el.textContent.replace('✓','').trim())`);
    assert.deepEqual(facts.regenRows, ['Opus', 'Max'], 'marked with what answered it');
    assert.equal(await pickRow('Model', 'Fable'), true);
    await until(() => js(bc, `[...document.querySelectorAll('[data-bart-picker] [role=option][aria-selected=true]')].map((el)=>el.textContent.replace('✓','').trim()).join(',') === 'Fable,Max'`), 'Fable marked');
    await shot(bc, 'effort-regen-picker');
    await js(bc, `document.querySelector('[data-bart-picker] .bart-send').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))`);
    await until(async () => !(await pickerOpen()), 'sent, the selector closed');
    facts.again = await until(async () => { const m = await done(); return /Fable/.test(m) ? m : ''; }, 'asked again on Fable', 400);
    assert.match(facts.again, /^Chat · Fable · max · /);
    assert.equal(await js(bc, `document.querySelectorAll('#ans-body .turn').length`), 1, 'the same turn, answered again');
    const note = fs.readFileSync(file, 'utf8');
    facts.noteQuestions = (note.match(/^@chat What is a trail\?$/gm) || []).length;
    assert.equal(facts.noteQuestions, 1, 'the note keeps one question');
    assert.equal(/Chat · Opus · max/.test(note), false, 'the answer that gave way is gone');
    assert.match(note, /\n@chat What is a trail\?\nbart\+?> FAKE ANSWER[^\n]*\n(?:bart\+?>.*\n)*bart\+?> \*Chat · Fable · max · /);
    await shot(bc, 'effort');

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
