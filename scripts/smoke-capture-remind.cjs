'use strict';

// npm run build && npx electron scripts/smoke-capture-remind.cjs
// Reminders in the ⌘⌘ bar (board card `reminders`, 2026-12-11). In the real app, hidden, on disposable data, with the
// scripted reader and Chat:
//
//   reminders.json written before launch    → one already due shown at launch, marked late; one a few seconds ahead
//                                             shown when due
//   "remind me to call Sam at 4pm"          → set at once (said, no reader): the bar says what and when; in the file
//   "remind me to buy oat milk"             → no time: the time pill (quick choices, a picker); nothing set; Escape
//                                             closes the bar and still nothing is set
//   "can you ping me about the rent"        → the reader says remind; a quick choice picked sets it
//   "remind me tomorrow to send the deck"   → the pill's choices on tomorrow; a time picked in the picker, Set
//   "@chat remind me to stretch in 2 minutes" → Chat's REMIND line set and taken out of its answer
//
// Not here: the notification itself on screen and its click (the VM's Electron may not show one; the file says it was
// shown), a real pointer, the real reader and models.
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-remind-smoke-'));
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
// Before launch: one reminder an hour overdue, one a few seconds ahead.
const LAUNCHED = Date.now();
fs.mkdirSync(path.join(root, '.engelbart'), { recursive: true });
fs.writeFileSync(path.join(root, '.engelbart', 'reminders.json'), JSON.stringify({ version: 1, reminders: [
  { id: 'missed', text: 'missed while closed', at: new Date(LAUNCHED - 3_600_000).toISOString(), made: new Date(LAUNCHED - 7_200_000).toISOString(), from: 'bar', fired: null, late: false },
  { id: 'soon', text: 'due soon', at: new Date(LAUNCHED + 8000).toISOString(), made: new Date(LAUNCHED).toISOString(), from: 'bar', fired: null, late: false },
] }));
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
  wc.invalidate(); await pause(500); // a hidden window paints late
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
    await api(`createProjectWithWelcome({name:'Remind smoke', directory:${JSON.stringify(root)}})`);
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
    const remFile = path.join(dataRoot, 'reminders.json');
    assert.equal(dataRoot, path.join(root, '.engelbart'), 'the data root the file was written into');
    const saved = () => JSON.parse(fs.readFileSync(remFile, 'utf8')).reminders;
    const daily = path.join(dataRoot, 'assets', 'daily', `${dailyName(new Date())}.md`);
    const savedLine = () => js(bc, `document.querySelector('#bar').classList.contains('is-saved') ? document.querySelector('#saved-text').textContent + ' | ' + document.querySelector('#saved-sub').textContent : ''`);
    const openAgain = async () => { await api('openCapture()'); await until(() => js(bc, `!document.querySelector('#bar').classList.contains('is-saved') && document.querySelector('#q').value === '' && !document.querySelector('#more .remind')`), 'the bar opened again'); };
    const pill = () => js(bc, `(()=>{const r=document.querySelector('#more .remind');return r ? { what: r.querySelector('.rm-t').textContent, choices: [...r.querySelectorAll('.rm-at')].map((b)=>b.textContent), picker: !!r.querySelector('input[type=datetime-local]') } : null})()`);

    // at launch: the missed one shown late; the one ahead shown when due
    const missed = await until(() => { const r = saved().find((x) => x.id === 'missed'); return r && r.fired ? r : null; }, 'the missed reminder shown at launch');
    assert.equal(missed.late, true, 'marked late');
    facts.launch = { missedLate: missed.late };

    // a time given: set at once
    await type('remind me to call Sam at 4pm');
    await press('Enter');
    facts.setAtOnce = await until(savedLine, 'the reminder said');
    assert.match(facts.setAtOnce, /^Reminder set for (Today|Tomorrow), 4:00 PM \| call Sam$/);
    const sam = saved().find((r) => r.text === 'call Sam');
    assert.ok(sam && sam.from === 'bar' && !sam.fired);
    assert.equal(new Date(sam.at).getHours(), 16);
    assert.equal(fs.existsSync(daily) && fs.readFileSync(daily, 'utf8').includes('call Sam'), false, 'a reminder is not a note');

    // no time: the pill, nothing set; Escape sets nothing
    await until(() => js(bc, 'window.__closed').then((n) => n >= 1), 'closed after saying it');
    await openAgain();
    const count = saved().length;
    await type('remind me to buy oat milk');
    await press('Enter');
    facts.noTime = await until(pill, 'the time pill');
    assert.equal(facts.noTime.what, 'buy oat milk');
    assert.ok(facts.noTime.picker && facts.noTime.choices.includes('In 1 hour') && facts.noTime.choices.some((c) => /^Tomorrow, 9 AM$/.test(c)));
    await shot(bc, 'remind-pill');
    await pause(300);
    assert.equal(saved().length, count, 'nothing set before a time is picked');
    await js(bc, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    await until(() => js(bc, 'window.__closed').then((n) => n >= 2), 'Escape closed the bar');
    assert.equal(saved().length, count, 'closing sets nothing');

    // the reader says remind; a quick choice
    await openAgain();
    await type('can you ping me about the rent');
    await press('Enter');
    facts.reader = await until(pill, 'the time pill from the reader');
    const before = Date.now();
    await js(bc, `[...document.querySelectorAll('#more .rm-at')].find((b)=>b.textContent==='In 1 hour').click()`);
    facts.quick = await until(savedLine, 'set from a quick choice');
    assert.equal(facts.reader.what, 'the rent', 'the words without asking to be reminded');
    const rent = saved().find((r) => r.text === facts.reader.what);
    assert.ok(rent, 'in the file');
    assert.ok(Math.abs(new Date(rent.at).getTime() - (before + 3_600_000)) < 6 * 60_000, 'about an hour from now');

    // a day without a clock time: the choices on that day; the picker
    await until(() => js(bc, 'window.__closed').then((n) => n >= 3), 'closed after saying it');
    await openAgain();
    await type('remind me tomorrow to send the deck');
    await press('Enter');
    facts.day = await until(pill, 'the time pill on tomorrow');
    assert.deepEqual(facts.day.choices, ['Morning, 9 AM', 'Afternoon, 2 PM', 'Evening, 6 PM']);
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(10, 30, 0, 0);
    const p = (n) => String(n).padStart(2, '0');
    const value = `${tomorrow.getFullYear()}-${p(tomorrow.getMonth() + 1)}-${p(tomorrow.getDate())}T10:30`;
    await js(bc, `(()=>{const i=document.querySelector('#rm-when');i.value=${JSON.stringify(value)};i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#rm-set').click()})()`);
    facts.picked = await until(savedLine, 'set from the picker');
    assert.match(facts.picked, /^Reminder set for Tomorrow, 10:30 AM \| send the deck$/);
    assert.equal(new Date(saved().find((r) => r.text === 'send the deck').at).getTime(), tomorrow.getTime());

    // Chat sets one with its REMIND line
    await until(() => js(bc, 'window.__closed').then((n) => n >= 4), 'closed after saying it');
    await openAgain();
    await type('@chat remind me to stretch in 2 minutes');
    await press('Enter');
    const answered = await until(() => js(bc, `(()=>{const m=document.querySelector('#ans-meta');return m && /^Chat · /.test(m.textContent) && document.querySelector('#ans-open') ? document.querySelector('#ans-body').innerText : ''})()`), 'Chat answered', 400);
    facts.chat = answered.split('\n').filter((line) => /Reminder|REMIND/.test(line));
    assert.ok(facts.chat.some((line) => /^Reminder set for .+: stretch$/.test(line)), `said in the answer: ${facts.chat}`);
    assert.equal(/REMIND:/.test(answered), false, 'the line itself is taken out');
    const stretch = saved().find((r) => r.text === 'stretch');
    assert.ok(stretch && stretch.from === 'bart');
    assert.ok(Math.abs(new Date(stretch.at).getTime() - (Date.now() + 120_000)) < 90_000);
    assert.equal(fs.readFileSync(daily, 'utf8').includes('REMIND:'), false, 'nor kept in the note');
    await shot(bc, 'remind-chat');

    // the one a few seconds ahead at launch has been shown, on time
    const soon = await until(() => { const r = saved().find((x) => x.id === 'soon'); return r && r.fired ? r : null; }, 'the reminder due soon shown', 400);
    facts.soon = { late: soon.late, firedAfterMs: new Date(soon.fired).getTime() - new Date(soon.at).getTime() };
    assert.equal(soon.late, false);

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
