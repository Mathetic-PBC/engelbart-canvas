'use strict';

// npm run build && npx electron scripts/smoke-recordings.cjs   (in the Linux VM: vm.sh … 'electron scripts/smoke-recordings.cjs')
// The Recordings panel (2026-12-11, the board's "omi" card), in the real app, hidden, against disposable data and a
// fixture recordings folder laid out as Engelbart Recorder lays out Hudson's: no Recordings row until the folder is in
// the library; then the row, its panel with the days (the newest with transcripts open, a day of audio alone said so),
// a session of three pieces from Omi's cloud opened on the Stage as one readable page, a single conversation as its own;
// and Open Engelbart Recorder answered with why it cannot here (a Mac app; nothing is launched). Pictures go to $OUT.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-recordings-smoke-')));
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
async function until(fn, label, tries = 240) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(200);
};
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const textOf = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});return el?el.textContent:null})()`);
const SHOTS = process.env.OUT;
async function shot(win, name) {
  if (!SHOTS) return;
  await pause(500); // a picture taken at once shows the frame before
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** The fixture: Omi's cloud's three overlapping pieces of one talk and a later one (Nov 21), a pendant day (Dec 9), a day of audio alone (Dec 3). */
function recordingsFolder() {
  const dir = path.join(root, 'personal', 'Omi');
  const cloud = (title, started, length, lines) => [`# 💬 ${title}`, '', `- Started: ${started} -08:00`, `- Length: ${length}`, "- From: Omi's cloud, recorded on omi", '', '## Transcript', '', ...lines.flatMap(([who, at, words]) => [`**${who}** · ${at}`, words, ''])].join('\n');
  const pendant = (started, length, audio, lines) => [`# ${started}`, '', `- Started: ${started} -08:00`, `- Length: ${length}`, '- Speakers: Hudson, Voice 39', `- Audio: ${audio.map((a) => `[${a}](${encodeURI(a)})`).join(', ')}`, '', '## Transcript', '', ...lines.flatMap(([who, at, words]) => [`**${who}** (${at}) ${words}`, ''])].join('\n');
  write(path.join(dir, '2026-11-21', '2026-11-21 10-16-31 A Coffee Shop Visit.md'), cloud('A Coffee Shop Visit', '2026-11-21 10:16:31', '5 min 5 s', [['Speaker A', '0:14', 'Hey,'], ['Speaker B', '0:20', "I'm about to go to the coffee shop."], ['Speaker B', '1:02', 'Want anything?']]));
  write(path.join(dir, '2026-11-21', '2026-11-21 10-19-00 Ordering.md'), cloud('Ordering', '2026-11-21 10:19:00', '4 min', [['Hudson', '0:05', 'A flat white, please.']]));
  write(path.join(dir, '2026-11-21', '2026-11-21 10-31-00 Walking Back.md'), cloud('Walking Back', '2026-11-21 10:31:00', '3 min', [['Hudson', '0:10', 'That was quick.']]));
  write(path.join(dir, '2026-11-21', '2026-11-21 14-00-00 Later.md'), cloud('Later', '2026-11-21 14:00:00', '1 min', [['Speaker A', '0:01', 'Hello again.']]));
  write(path.join(dir, '2026-12-09', '2026-12-09 09-39-34.md'), pendant('2026-12-09 09:39:34', '25 min 53 s in 2 parts', ['2026-12-09 09-39-34.opus', '2026-12-09 09-40-34.opus'], [
    ['Voice 39', '09:39:34', 'If we hope'], ['Voice 39', '09:39:40', 'to engage'], ['Voice 39', '09:39:44', 'deeply with the speakers at the conference.'], ['Hudson', '09:40:02', 'Translation is the extraneous load.'],
  ]));
  for (const name of ['2026-12-09 09-39-34.opus', '2026-12-09 09-40-34.opus', '2026-12-09 11-00-00.opus']) write(path.join(dir, '2026-12-09', name), 'OggS');
  write(path.join(dir, '2026-12-03', '2026-12-03 08-00-00.opus'), 'OggS');
  write(path.join(dir, '.omi-import', 'held', '2026-12-09', '2026-12-09 11-00-00.md'), pendant('2026-12-09 11:00:00', '2 min', ['2026-12-09 11-00-00.opus'], [['Unknown', '11:00:02', 'A television about fishing boats.']]));
  write(path.join(dir, '.omi-import', 'ledger.json'), '{}');
  return dir;
}

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Recordings smoke', directory:${JSON.stringify(root)}})`);
    const dir = recordingsFolder();
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');
    await until(() => spot(wc, '[data-sb-fixed-row="search"]'), 'the sidebar\'s fixed rows');
    await pause(800);
    assert.equal(await js(wc, '!!document.querySelector(\'[data-sb-fixed-row="recordings"]\')'), false, 'no Recordings row while the library has no recordings folder');
    console.log('PASS no Recordings row before the folder is in the library');

    /* ------------------------------------------------ the folder in the library: the row, the panel, the days */
    const row = await js(wc, `window.engelbartAPI.addLibraryItem(${JSON.stringify(dir)})`);
    assert.equal(row.type, 'folder');
    // The window that adds is not told its own change (ipc.cjs saving's `except: win`); Engelbart Recorder adds its folder
    // from outside, which the app reads when it starts. Read again, as then.
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen again');
    await until(() => spot(wc, '[data-sb-fixed-row="recordings"]'), 'the Recordings row, once the folder is in the library', 400);
    await press(wc, '[data-sb-fixed-row="recordings"]');
    await until(() => spot(wc, '[data-sb-panel="recordings"]'), 'the Recordings panel');
    await until(() => spot(wc, '[data-recordings-session]'), 'the newest day with transcripts, open, with its session');
    const days = await js(wc, `[...document.querySelectorAll('[data-recordings-day-row]')].map((el)=>[el.dataset.recordingsDayRow, el.getAttribute('aria-expanded'), el.textContent])`);
    console.log('     days:', JSON.stringify(days));
    assert.deepEqual(days.map((d) => d[0]), ['2026-12-09', '2026-12-03', '2026-11-21'], 'newest first');
    assert.equal(days[0][1], 'true', 'the newest day with transcripts is open');
    assert.match(days[0][2], /1 conversation · 1 recording without a transcript/);
    assert.match(days[1][2], /No transcripts yet · 1 recording/, 'a day of audio alone says so');
    assert.equal(await js(wc, 'document.querySelector("[data-sb-panel=recordings]").textContent.includes("fishing")'), false, 'nothing from .omi-import');
    await shot(win, '01-panel');
    console.log('PASS the Recordings row opens the panel: days newest first, the newest with transcripts open, a day of audio alone said so');

    /* ------------------------------------------------ a session of three cloud pieces, one page on the Stage */
    await press(wc, '[data-recordings-day-row="2026-11-21"]');
    await until(() => spot(wc, '[data-recordings-session="2026-11-21 10-16-31 A Coffee Shop Visit.md"]'), 'Nov 21\'s sessions');
    const nov = await js(wc, `[...document.querySelectorAll('[data-recordings-day="2026-11-21"] [data-recordings-session]')].map((el)=>el.textContent)`);
    console.log('     Nov 21 sessions:', JSON.stringify(nov));
    assert.equal(nov.length, 2, 'three pieces minutes apart are one session; the one at 14:00 its own');
    assert.match(nov[1], /10:16–10:34\s+A Coffee Shop Visit.*3 conversations/);
    assert.equal(await js(wc, 'document.querySelectorAll(\'[data-recordings-day="2026-11-21"] [data-recordings-conversation]\').length'), 3, 'the session\'s conversations under it');
    await shot(win, '02-sessions');
    await press(wc, '[data-recordings-session="2026-11-21 10-16-31 A Coffee Shop Visit.md"]');
    await until(() => js(wc, '!!document.querySelector(\'[data-stage-view="md"]\')'), 'a page on the Stage', 400);
    const page = await until(async () => { const t = await textOf(wc, '[data-stage-view="md"]'); return t && t.includes('Walking Back') ? t : null; }, 'the session\'s page');
    assert.match(page, /Saturday 21 November 2026, 10:16–10:34/);
    assert.match(page, /Speaker B \(10:16:51\) I'm about to go to the coffee shop\. Want anything\?/, 'a speaker\'s lines joined into one turn');
    assert.ok(page.indexOf('A Coffee Shop Visit') < page.indexOf('Ordering') && page.indexOf('Ordering') < page.indexOf('Walking Back'), 'its conversations in time order');
    assert.equal(await js(wc, '!!document.querySelector(\'[data-sb-panel="recordings"]\')'), false, 'the panel closes');
    await shot(win, '03-session-page');
    console.log('PASS a session opens on the Stage as one readable page');

    /* ------------------------------------------------ one conversation */
    await press(wc, '[data-sb-fixed-row="recordings"]');
    await until(() => spot(wc, '[data-recordings-session="2026-12-09 09-39-34.md"]'), 'Dec 9\'s session');
    await press(wc, '[data-recordings-session="2026-12-09 09-39-34.md"]');
    const one = await until(async () => { const t = await textOf(wc, '[data-stage-view="md"]'); return t && t.includes('extraneous load') ? t : null; }, 'the conversation\'s page', 400);
    assert.match(one, /Voice 39 \(09:39:34\) If we hope to engage deeply with the speakers at the conference\./);
    assert.match(one, /2026-12-09 09-39-34\.md/, 'its note linked');
    await shot(win, '04-conversation-page');
    console.log('PASS a conversation opens on the Stage as its own page, its note linked');

    /* ------------------------------------------------ Open Engelbart Recorder: said plainly, nothing run off a Mac */
    if (process.platform === 'darwin') {
      console.log('SKIP Open Engelbart Recorder: on a Mac it would open the app, which a smoke never does');
    } else {
      await press(wc, '[data-sb-fixed-row="recordings"]');
      await press(wc, '[data-recordings-recorder]');
      await until(async () => { const t = await textOf(wc, '[data-sb-panel="recordings"]'); return t && t.includes('Engelbart Recorder is a Mac app'); }, 'what Open Engelbart Recorder answers off a Mac');
      await shot(win, '05-recorder');
      console.log('PASS Open Engelbart Recorder says why it cannot open here');
    }

    console.log('recordings smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
