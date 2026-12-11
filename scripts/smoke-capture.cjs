'use strict';

// npm run build && npx electron scripts/smoke-capture.cjs
// Runs the real app, hidden, against disposable project/user data, and drives quick capture's bar (2026-11-17,
// src/main/capture, src/renderer/capture) as its page is driven: typed into, Enter, ⌘↵, the picker.
//
//   a thought, Enter          → today's daily note (mm-dd-yyyy by the UTC date; a library row tagged note and daily, of
//                               no project) holds it under a "## HH:MM UTC" heading
//   a second thought          → the same note, not a second one
//   /remember with a "?"      → kept, not asked
//   a "?" with no asking word → typed, a thing to keep; read by the (scripted) reader, kept (2026-11-30)
//   a project picked          → the entry is in that project's document, dated
//   a question, Enter         → hits from the library; the question written into today's note as an @chat line and
//                               answered by Chat with no window (ENGELBART_BART_FAKE answers): the answer comes under
//                               the bar and is put under the question in the note; no tab is opened
//   a reply under the answer  → the next turn of the same conversation, under the first in the note, Chat resuming its
//                               session; a third the same way; one still coming when the bar closes goes on into the
//                               note (2026-11-30)
//   a request with no "?"     → read by the small model (scripted here) as a question, and answered the same way
//   Open in Engelbart         → the note as a tab, the bar closed
//   an entry while the note is open in a window → the window takes it (no stale text saved over it)
//   Settings' shortcuts       → read, changed, refused when taken, put back; kept in shortcuts.json
//
// The bar is opened by the app's own channel (the global shortcut is not registered in a hidden run, and a synthetic
// key would not reach it). ENGELBART_CAPTURE_SHOTS=<dir> saves pictures of the bar's page (the glass under it is the
// system's and is not in them).
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-smoke-'));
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
    const made = await api(`createProjectWithWelcome({name:'Capture smoke', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })}, ${JSON.stringify('Provenance is where a thing came from.\nTrails are kept with the record.\n')})`);
    const config = await api('config()');
    const dataRoot = config.dataRoot;
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');

    /* -------------------------------------------------- the bar */
    const bar = async () => {
      await api('openCapture()');
      const held = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
      return held;
    };
    const barWin = await bar();
    const bc = barWin.webContents;
    assert.equal(barWin.isVisible(), false, 'a hidden run does not show the bar');
    await until(() => js(bc, '!!window.captureAPI && document.activeElement && document.activeElement.id === "q"').catch(() => false), 'the bar opened on its field');
    const type = (text) => js(bc, `(()=>{const q=document.querySelector('#q');q.value=${JSON.stringify(text)};q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const press = (key, more = {}) => js(bc, `document.querySelector('#q').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true,...${JSON.stringify(more)}}))`);
    const saved = () => js(bc, `document.querySelector('#bar').classList.contains('is-saved') ? document.querySelector('#saved-text').textContent + ' | ' + document.querySelector('#saved-sub').textContent : ''`);
    const reopen = async () => { await js(bc, 'window.captureAPI.close()'); await pause(150); await api('openCapture()'); await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === ''`), 'the bar opened again'); };
    await shot(bc, '01-open');
    facts.barWidth = await js(bc, `document.querySelector('#bar').offsetWidth`);

    // a thought → today's note
    const name = dailyName(new Date());
    await type('Provenance: captures should keep the app they came from');
    await press('Enter');
    facts.saved1 = await until(saved, 'saved');
    assert.equal(facts.saved1.startsWith(`Saved to ${name} | daily note`), true, facts.saved1);
    await shot(bc, '02-saved');
    const file = path.join(dataRoot, 'assets', 'daily', `${name}.md`);
    const first = fs.readFileSync(file, 'utf8');
    assert.match(first, /^## \d\d:\d\d UTC\nProvenance: captures should keep the app they came from\n/, first);
    const rows = await api('library()');
    const daily = rows.filter((row) => row.name === name);
    assert.equal(daily.length, 1, 'one row for today');
    assert.deepEqual([daily[0].type, [...daily[0].tags].sort(), daily[0].project_id, daily[0].path], ['md', ['daily', 'note'], null, file]);

    // a second → the same note; /remember keeps a line that ends in "?"
    await reopen();
    await type('/remember does a capture need a home before it is sorted?');
    facts.rememberIsCapture = await js(bc, `document.querySelector('#send').getAttribute('aria-label') + ' ' + document.querySelector('#more').children.length`);
    assert.equal(facts.rememberIsCapture, 'Capture 0');
    await press('Enter');
    await until(saved, 'saved again');
    const second = fs.readFileSync(file, 'utf8');
    assert.equal((second.match(/^## \d\d:\d\d UTC$/gm) || []).length, 2, second);
    assert.match(second, /\n\n## \d\d:\d\d UTC\ndoes a capture need a home before it is sorted\?\n$/, second);
    assert.equal((await api('library()')).filter((row) => row.name === name).length, 1, 'still one row');

    // a "?" with no word that asks (2026-11-30): typed, it reads as a thing to keep; sent, the reader (scripted) keeps it
    await reopen();
    await type('idea: sync captures over the network?');
    facts.questionMarkAlone = await js(bc, `document.querySelector('#send').getAttribute('aria-label') + ' ' + document.querySelector('#more').children.length`);
    assert.equal(facts.questionMarkAlone, 'Capture 0');
    await press('Enter');
    await until(saved, 'kept by the reader');
    assert.match(fs.readFileSync(file, 'utf8'), /\nidea: sync captures over the network\?\n$/);

    // the picker: the app's projects, one picked, the entry in its document
    await reopen();
    await until(() => js(bc, `(async()=>{const t=await window.captureAPI.tree();return t.length>0})()`), 'the project tree');
    await js(bc, `document.querySelector('#dest').click()`);
    await until(() => js(bc, `!document.querySelector('#menu').hidden && document.querySelectorAll('#menu-tree .prow').length > 0`), 'the picker');
    facts.pickerRows = await js(bc, `[...document.querySelectorAll('#menu-tree .prow .nm')].map((el)=>el.textContent)`);
    facts.pickerCount = await js(bc, `document.querySelector('#menu-count').textContent`);
    assert.equal(facts.pickerRows[0], 'Capture smoke');
    await shot(bc, '03-picker');
    await js(bc, `document.querySelector('#menu-tree .chev').click()`);
    await until(() => js(bc, `document.querySelectorAll('#menu-tree .kids .prow').length > 0`), 'the project opened');
    await shot(bc, '04-picker-open');
    await js(bc, `document.querySelector('#menu-tree .kids .pick').click()`);
    facts.destLabel = await js(bc, `document.querySelector('#dest-label').textContent`);
    await type('Trails are the unit, not documents');
    await press('Enter');
    facts.saved3 = await until(saved, 'saved to the project');
    const inProject = await api(`readDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'workspace', workspaceId: wid })})`);
    assert.match(inProject, /\n\n## \d{4}-\d\d-\d\d \d\d:\d\d UTC\nTrails are the unit, not documents\n$/, inProject);
    assert.equal(facts.saved3.startsWith(`Saved to ${facts.destLabel} | `), true, facts.saved3);
    // …and the window that has that document open took it (no stale text to save over it)
    await until(() => js(wc, `document.body.innerText.includes('Trails are the unit, not documents')`), 'the open window took the entry');

    // a link typed: its card
    await reopen();
    await type('https://example.com/');
    await until(() => js(bc, `!!document.querySelector('#more .link .pill')`), 'the link card', 120).catch(() => null);
    facts.linkCard = await js(bc, `(document.querySelector('#more .link .ti')||{}).textContent || ''`);
    await shot(bc, '05-link');

    // a question: what the library has, then asked in Engelbart
    await type('What did I write about provenance?');
    await until(() => js(bc, `document.querySelectorAll('#more .hit').length > 0`), 'hits for the question', 200).catch(() => null);
    facts.hits = await js(bc, `[...document.querySelectorAll('#more .hit .ti')].map((el)=>el.textContent)`);
    facts.selected = await js(bc, `(document.querySelector('#more [aria-selected=true]')||{}).className || ''`);
    assert.equal(facts.selected, 'askbart', 'Enter on a question asks Bart');
    assert.equal(facts.hits.some((title) => title.startsWith(name)), true, `today's note is found by what it says: ${facts.hits}`);
    await shot(bc, '06-ask');
    // a note's row rested on: its preview, with the words marked
    await js(bc, `document.querySelector('#more .hit').dispatchEvent(new MouseEvent('mousemove', { movementX: 2, movementY: 1, bubbles: true }))`);
    assert.equal(await js(bc, `document.querySelector('#more [aria-selected=true]').className`), 'hit', 'a row the pointer moves onto is the one Enter opens');
    await until(() => js(bc, `!document.querySelector('#peek').hidden`), 'the preview');
    facts.peek = await js(bc, `document.querySelector('#peek').innerText.slice(0, 120)`);
    facts.peekMarked = await js(bc, `[...document.querySelectorAll('#peek em')].map((el)=>el.textContent)`);
    await shot(bc, '06b-peek');
    await js(bc, `document.querySelector('#more .hit').dispatchEvent(new MouseEvent('mouseleave'))`);
    // typing again puts Enter back on Ask Bart
    await type('What did I write about provenance?');
    assert.equal(await js(bc, `document.querySelector('#more [aria-selected=true]').className`), 'askbart');
    await press('Enter');
    // answered under the bar, with no window brought forward
    const answerDone = () => js(bc, `(()=>{const m=document.querySelector('#ans-meta');return m && /^Chat · /.test(m.textContent) && document.querySelector('#ans-open') ? m.textContent + ' | ' + document.querySelector('#ans-body').innerText.slice(0,160) : ''})()`);
    await until(() => js(bc, `!!document.querySelector('#more .ans')`), 'the answer under the bar');
    facts.answering = await js(bc, `document.querySelector('#q').readOnly + ' ' + (document.querySelector('#ans-stop') ? 'stop' : '') + ' ' + document.querySelector('#bar').classList.contains('is-saved')`);
    await shot(bc, '06c-answering');
    facts.answer = await until(answerDone, 'the answer finished', 400);
    await shot(bc, '06d-answered');
    const asked = fs.readFileSync(file, 'utf8');
    assert.match(asked, /\nbart#\+ \[chat [^\]]+\] .+\n@chat What did I write about provenance\?\nbart\+?> /, asked);
    facts.answered = asked.split('\n').filter((line) => /^(bart#|@chat|bart\+?>)/.test(line)).slice(0, 4);
    assert.equal(barWin.isDestroyed(), false);
    facts.tabsAfterAsk = await js(wc, `[...document.querySelectorAll('[data-doc-tab]')].map((t)=>t.textContent.trim())`);
    assert.equal(facts.tabsAfterAsk.some((title) => title.includes(name)), false, `a question asked from the bar opens nothing: ${facts.tabsAfterAsk}`);
    // The question moved to the top of its conversation; the field is empty, for a reply (2026-11-30)
    facts.replyField = await js(bc, `document.querySelector('#q').value + '|' + document.querySelector('#q').readOnly + '|' + document.querySelector('#q').placeholder + '|' + [...document.querySelectorAll('#ans-body .ans-q')].map((el)=>el.textContent).join(' / ')`);
    assert.equal(facts.replyField, '|false|Reply…|What did I write about provenance?');
    // Enter on the empty field asks nothing twice
    await press('Enter');
    await pause(200);
    assert.equal((fs.readFileSync(file, 'utf8').match(/^@chat What did I write about provenance\?$/gm) || []).length, 1);

    // A reply (2026-11-30, Hudson: "i should be able to respond to cmd cmd questions"): typed under the answer, it is the
    // next turn of the same conversation: drawn under the first, written right under the first answer in the note (no new
    // entry), and Chat goes on in the session it kept (the scripted Chat says which it was given). The scripted Chat cites
    // when asked to: a numbered circle and its source under the answer, no path shown.
    const entries = () => (fs.readFileSync(file, 'utf8').match(/^## \d\d:\d\d UTC$/gm) || []).length;
    const entriesBefore = entries();
    await type('cite what I wrote about provenance');
    assert.equal(await js(bc, `document.querySelector('#send').getAttribute('aria-label') + ' ' + document.querySelector('#send').disabled`), 'Reply false', 'a reply, though no "?" and no reader');
    await press('Enter');
    await until(() => js(bc, `document.querySelectorAll('#ans-body .turn').length === 2`), 'the reply drawn as the second turn');
    await shot(bc, '06e0-replying');
    await until(async () => (await answerDone()) && (await js(bc, `document.querySelectorAll('#ans-body a[data-cite]').length`)) > 0, 'the cited answer', 400);
    const replied = fs.readFileSync(file, 'utf8');
    assert.match(replied, /\n@chat What did I write about provenance\?\n(?:bart\+?>.*\n)+@chat cite what I wrote about provenance\nbart\+?> /, replied);
    assert.equal(entries(), entriesBefore, 'a reply is no entry of its own');
    facts.replySession = await js(bc, `document.querySelectorAll('#ans-body .turn')[1].innerText.match(/(a new session[^\\n]*|the same session[^\\n]*)/)?.[0] || ''`);
    assert.equal(facts.replySession, 'the same session, given the question alone', 'Chat resumed the conversation it kept');
    // and a third turn, the same way
    await type('and the trails?');
    await press('Enter');
    await until(async () => (await js(bc, `document.querySelectorAll('#ans-body .turn').length`)) === 3 && (await answerDone()), 'the third turn answered', 400);
    facts.turns = await js(bc, `[...document.querySelectorAll('#ans-body .ans-q')].map((el)=>el.textContent)`);
    assert.deepEqual(facts.turns, ['What did I write about provenance?', 'cite what I wrote about provenance', 'and the trails?']);
    assert.match(fs.readFileSync(file, 'utf8'), /\n@chat cite what I wrote about provenance\n(?:bart\+?>.*\n)+@chat and the trails\?\nbart\+?> /);
    await shot(bc, '06e1-three-turns');
    // the circle clicked opens its source in Engelbart and the bar gives way
    facts.cited = await js(bc, `(()=>{const b=document.querySelectorAll('#ans-body .turn')[1];return {circles:[...b.querySelectorAll('a[data-cite]')].map((a)=>a.dataset.n+':'+a.dataset.cite),sources:[...b.querySelectorAll('.ans-src a[data-cite-name]')].map((a)=>a.textContent),text:b.innerText.slice(0,200),size:(()=>{const r=b.querySelector('a[data-cite]').getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height)})()}})()`);
    assert.deepEqual(facts.cited.circles, ['1:you'], 'the citation the check kept, as a circle');
    assert.equal(facts.cited.sources.length, 1);
    assert.equal(/\/|#find=/.test(facts.cited.text), false, `no path in the answer: ${facts.cited.text}`);
    await shot(bc, '06e-cited');
    await js(bc, `document.querySelector('#ans-body a[data-cite]').click()`);
    await until(async () => !(await js(bc, `!!document.querySelector('#more .ans')`)) || !barWin.isVisible(), 'the bar gave way to the source');
    // a note's citation opens the note beside the document in front, as the same citation in a document does (a paper's or a page's opens on the Stage)
    await pause(2500); await shot(wc, '06f-cited-wait');
    // (today's note: the reply is a turn of the conversation it shows folded under its title)
    facts.citedOpened = await until(() => js(wc, `/What did I write about provenance/i.test(document.body.innerText)`), 'the cited note open in the window', 300);
    await shot(wc, '06f-cited-open');
    await api('openCapture()');
    await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === ''`), 'the bar opened again');

    // no "?" and no command: the reader says it is a question (scripted: a line that starts by asking), and it is answered
    await type('explain what provenance means for a capture');
    assert.equal(await js(bc, `document.querySelector('#send').getAttribute('aria-label') + ' ' + document.querySelector('#more').children.length`), 'Capture 0', 'typed, it reads as a thing to keep');
    await press('Enter');
    facts.reading = await js(bc, `document.querySelector('#bar').classList.contains('is-reading') + ' ' + !!document.querySelector('#send .spin') + ' ' + document.querySelector('#q').readOnly`);
    assert.equal(facts.reading, 'true true true', 'while it is read the bar waits');
    facts.answer2 = await until(answerDone, 'the reader\'s question answered', 400);
    assert.match(fs.readFileSync(file, 'utf8'), /\n@chat explain what provenance means for a capture\nbart\+?> /);

    // Open in Engelbart: the note as a tab, the bar closed
    await js(bc, `document.querySelector('#ans-open').click()`);
    facts.noteTabOpen = await until(async () => { const tabs = await js(wc, `[...document.querySelectorAll('[data-doc-tab]')].map((t)=>t.textContent.trim())`); return tabs.some((title) => title.includes(name)) ? tabs : null; }, 'today\'s note open as a tab', 200);
    // the exchange is there as the editor shows a conversation the window did not ask: its title, to open
    await until(() => js(wc, `document.body.innerText.includes('Explain what provenance means for a capture')`), 'the note shown in the window', 200);
    // …and opening it changed nothing in it (a conversation the bar asked is written folded, as the editor would leave it)
    const opened = fs.readFileSync(file, 'utf8'); await pause(900); assert.equal(fs.readFileSync(file, 'utf8'), opened, 'opening the note writes nothing');
    facts.barAfterOpen = await js(bc, `document.querySelector('#q').value + '|' + !!document.querySelector('#more .ans')`);

    // an entry while today's note is open in the window: the window takes it
    await api('openCapture()');
    await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === ''`), 'the bar opened again');
    await type('Written while the note is open');
    await press('Enter');
    await until(saved, 'saved with the note open');
    await until(() => js(wc, `document.body.innerText.includes('Written while the note is open')`), 'the open note took the entry');
    await pause(900); // past the window's own save delay: a stale save would have taken the entry out again
    assert.match(fs.readFileSync(file, 'utf8'), /Written while the note is open/);

    // what the window says of itself for a capture made inside Engelbart: its project, the document in front, a selection
    await js(wc, `(()=>{const el=[...document.querySelectorAll('[contenteditable]')].find((e)=>/Provenance is where/.test(e.textContent));if(!el)return false;const r=document.createRange();r.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(r);return true})()`);
    facts.ownState = await js(wc, `(()=>{const s=window.__engelbartCaptureState&&window.__engelbartCaptureState();return s?{project:s.project,doc:s.doc&&s.doc.kind+':'+s.doc.name,stage:s.stage,selection:(s.selection||'').slice(0,40),selectionIn:s.selectionIn}:null})()`);
    assert.ok(facts.ownState && facts.ownState.project && facts.ownState.doc, `the window says where it is: ${JSON.stringify(facts.ownState)}`);

    // a reply still being answered when the bar is closed goes on into the note (as a first question does)
    await reopen();
    await type('What is a trail?');
    await press('Enter');
    await until(answerDone, 'answered before the reply', 400);
    await type('and a margin note');
    await press('Enter');
    await until(() => js(bc, `document.querySelectorAll('#ans-body .turn').length === 2`), 'the reply started');
    await js(bc, 'window.captureAPI.close()');
    facts.replyInBackground = await until(() => /\n@chat and a margin note\nbart\+?> FAKE ANSWER/.test(fs.readFileSync(file, 'utf8')), 'the reply answered in the note with the bar closed', 400);

    /* -------------------------------------------------- Settings' shortcuts */
    const start = await api('shortcuts()');
    assert.deepEqual([start.binds.capture, start.binds.next, start.binds.projects], [{ double: 'cmd' }, { mods: ['cmd'], key: 'J' }, { mods: ['ctrl'], digits: true }]);
    const changed = await api(`saveShortcut('capture', { mods: ['opt', 'ctrl'], key: 'Space' })`);
    assert.deepEqual([changed.ok, changed.binds.capture], [true, { mods: ['ctrl', 'opt'], key: 'Space' }]);
    const stored = JSON.parse(fs.readFileSync(path.join(root, '.engelbart', 'shortcuts.json'), 'utf8'));
    assert.deepEqual(stored.capture, { mods: ['ctrl', 'opt'], key: 'Space' });
    const taken = await api(`saveShortcut('next', { mods: ['cmd'], key: 'W' })`);
    assert.equal(taken.ok, false);
    facts.taken = taken.error;
    const clash = await api(`saveShortcut('next', { mods: ['ctrl', 'opt'], key: 'Space' })`);
    facts.clash = clash.error;
    assert.equal(clash.ok, false);
    const moved = await api(`saveShortcut('next', { mods: ['cmd', 'shift'], key: 'J' })`);
    assert.equal(moved.ok, true);
    const back = await api(`resetShortcut('capture')`);
    assert.deepEqual(back.binds.capture, { double: 'cmd' });
    await api(`resetShortcut('next')`);
    // the page itself
    await js(wc, `window.dispatchEvent(new CustomEvent('engelbart:open-settings', { detail: { page: 'shortcuts' } }))`);
    await until(() => js(wc, `!!document.querySelector('[data-shortcuts-page]')`), 'the Keyboard shortcuts page');
    facts.rows = await js(wc, `[...document.querySelectorAll('[data-shortcut-row]')].map((el)=>el.dataset.shortcutRow)`);
    facts.chips = await js(wc, `[...document.querySelectorAll('[data-shortcut-chip]')].map((el)=>el.textContent)`);
    await shot(wc, '07-settings');
    await js(wc, `document.querySelector('[data-shortcut-chip="next"]').click()`);
    await until(() => js(wc, `!!document.querySelector('[data-shortcut-recording="1"]')`), 'recording');
    wc.sendInputEvent({ type: 'rawKeyDown', keyCode: 'K', modifiers: ['meta', 'shift'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: ['meta', 'shift'] });
    await until(async () => (await api('shortcuts()')).binds.next.key === 'K', 'the recorded shortcut kept');
    facts.recorded = (await api('shortcuts()')).binds.next;
    await until(() => js(wc, `!!document.querySelector('[data-shortcut-reset="next"]')`), 'Reset shown');
    await shot(wc, '08-settings-changed');
    await js(wc, `document.querySelector('[data-shortcut-reset="next"]').click()`);
    await until(async () => (await api('shortcuts()')).binds.next.key === 'J', 'reset');

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
