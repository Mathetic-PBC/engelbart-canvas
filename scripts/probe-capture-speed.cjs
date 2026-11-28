'use strict';

// npm run build && npx electron scripts/probe-capture-speed.cjs
// How long quick capture's bar takes (2026-11-22, Hudson: "find a way to make it faster … do research, figure it out"),
// split into its stages, from the stamps main and the bar's page keep (src/main/capture/index.cjs trigger, window.cjs
// show, src/renderer/capture/capture.js window.__captureTiming). The real app, hidden, on disposable data.
//
//   open    at → front known → own (Engelbart's own window asked) → warm (the reader's run started) → payload → made
//           (the windows exist and the page is loaded) → sent → got (the page has it) → drawn (rendered, caret in the
//           field) → frame (the next animation frame; a hidden window may give none)
//   send    sent (Enter) → got (main) → read (kept or asked, decided) → done (written) → back (the page has the answer)
//           → finished (a question's answer, done)
//
// What a hidden run cannot exercise: the ⌘⌘ helper (no key reaches it; its time from the second release to its line is
// the helper's front(), timed apart with scripts/probe-capture-helper.cjs), the glass being put on the desktop and its
// first paint there, Engelbart's own window as the front (a hidden run has no app in front), and the real reader
// (ENGELBART_BART_FAKE's answers in a fixed 60 ms; the real one is timed apart, see the report).
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-speed-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const RUNS = Number(process.env.RUNS || 12);
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400, every = 5) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(every); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const now = () => performance.timeOrigin + performance.now();
const median = (list) => { const s = [...list].filter(Number.isFinite).sort((a, b) => a - b); return s.length ? Math.round(s[Math.floor(s.length / 2)] * 10) / 10 : null; };
const p90 = (list) => { const s = [...list].filter(Number.isFinite).sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] * 10) / 10 : null; };
const gaps = (entries, order) => {
  const out = {};
  for (let i = 1; i < order.length; i++) {
    const values = entries.map((e) => (Number.isFinite(e[order[i]]) && Number.isFinite(e[order[i - 1]]) ? e[order[i]] - e[order[i - 1]] : NaN));
    out[`${order[i - 1]}→${order[i]}`] = { median: median(values), p90: p90(values) };
  }
  const total = entries.map((e) => e[order[order.length - 1]] - e[order[0]]);
  out[`total ${order[0]}→${order[order.length - 1]}`] = { median: median(total), p90: p90(total) };
  return out;
};

app.whenReady().then(async () => {
  const report = {};
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    if (win.isVisible()) throw new Error('a probe must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap', 2000, 20);
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    const made = await api(`createProjectWithWelcome({name:'Speed probe', directory:${JSON.stringify(root)}})`);
    void made;
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen', 2000, 20);

    // the first opening makes the windows and loads the page (the app does that 2.5 s after launch, so a person's first
    // ⌘⌘ seldom pays it); every later one finds them made
    const t0 = now();
    await api('openCapture()');
    const barWin = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    const bc = barWin.webContents;
    await until(() => js(bc, '!!window.__captureTiming && window.__captureTiming.open.length > 0 && document.activeElement && document.activeElement.id === "q"').catch(() => false), 'the bar opened');
    const cold = (await js(bc, 'window.__captureTiming.open[0]'));
    report.coldOpen = { calledToDrawn: Math.round((cold.drawn - t0) * 10) / 10, madeAfterAt: Math.round((cold.made - cold.at) * 10) / 10 };
    const close = async () => { await js(bc, 'window.captureAPI.close()'); await pause(120); };

    // warm openings
    await close();
    const opens = [];
    for (let i = 0; i < RUNS; i++) {
      const before = await js(bc, 'window.__captureTiming.open.at(-1).got');
      const called = now();
      await api('openCapture()');
      await until(() => js(bc, `window.__captureTiming.open.at(-1).got !== ${before} && Number.isFinite(window.__captureTiming.open.at(-1).drawn)`), 'opened');
      await pause(60); // a frame, if one comes
      const entry = await js(bc, 'window.__captureTiming.open.at(-1)');
      opens.push({ called, ...entry });
      await close();
    }
    const order = ['at', 'front', 'own', 'payload', 'made', 'sent', 'got', 'drawn'];
    report.warmOpen = gaps(opens, order);
    report.warmOpen.calledToDrawn = { median: median(opens.map((e) => e.drawn - e.called)), p90: p90(opens.map((e) => e.drawn - e.called)) };
    report.warmOpen.frames = opens.filter((e) => Number.isFinite(e.frame)).length;
    report.warmOpen.drawnToFrame = { median: median(opens.map((e) => e.frame - e.drawn)) };

    // keeping thoughts (the scripted reader decides in 60 ms; a picked project skips it)
    const type = (text) => js(bc, `(()=>{const q=document.querySelector('#q');q.value=${JSON.stringify(text)};q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const press = (key) => js(bc, `document.querySelector('#q').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true}))`);
    // `rest`: ms between the last keystroke and Enter (the bar reads ahead once typing rests 450 ms, when it does)
    const keepThoughts = async (prefix, rest) => {
      const sends = [];
      for (let i = 0; i < RUNS; i++) {
        await api('openCapture()');
        await until(() => js(bc, `document.activeElement && document.activeElement.id === 'q' && !document.querySelector('#bar').classList.contains('is-saved')`), 'open for a thought');
        const before = await js(bc, '(window.__captureTiming.send.at(-1) || {}).id || ""');
        await type(`${prefix} speed probe thought ${i}`);
        if (rest) await pause(rest);
        await press('Enter');
        await until(() => js(bc, `(window.__captureTiming.send.at(-1) || {}).id !== ${JSON.stringify(before)} && Number.isFinite(window.__captureTiming.send.at(-1).back)`), 'kept')
          .catch(async (error) => { report.stuck = await js(bc, `({ sends: window.__captureTiming.send.slice(-2), classes: document.querySelector('#bar').className, q: document.querySelector('#q').value, saved: document.querySelector('#saved-text').textContent + ' ' + document.querySelector('#saved-sub').textContent })`); throw error; });
        sends.push(await js(bc, 'window.__captureTiming.send.at(-1)'));
        await close();
      }
      return gaps(sends, ['sent', 'got', 'read', 'done', 'back']);
    };
    report.rememberSaid = await keepThoughts('/remember', 0);       // no reader: the person said
    report.rememberRead = await keepThoughts('Note:', 0);           // the (scripted, 60 ms) reader, Enter at once
    report.rememberRested = await keepThoughts('Note:', 700);       // the same, Enter after the typing rested

    // a question (ENGELBART_BART_FAKE's Chat)
    const asks = [];
    for (let i = 0; i < Math.min(4, RUNS); i++) {
      await api('openCapture()');
      await until(() => js(bc, `document.activeElement && document.activeElement.id === 'q' && !document.querySelector('#bar').classList.contains('is-saved')`), 'open for a question');
      const before = await js(bc, '(window.__captureTiming.send.at(-1) || {}).id || ""');
      await type(`/ask what is speed ${i}?`);
      await press('Enter');
      await until(() => js(bc, `(window.__captureTiming.send.at(-1) || {}).id !== ${JSON.stringify(before)} && Number.isFinite(window.__captureTiming.send.at(-1).finished)`), 'answered', 2000, 10);
      asks.push(await js(bc, 'window.__captureTiming.send.at(-1)'));
      await close();
    }
    report.ask = gaps(asks, ['sent', 'got', 'read', 'done', 'back']);
    report.ask.backToFirstEvent = { median: median(asks.map((e) => e.first - e.back)) };
    report.ask.sentToAnswered = { median: median(asks.map((e) => e.finished - e.sent)) };

    // what asking Engelbart's own window costs (the bar asks it before showing when Engelbart is in front)
    const own = [];
    for (let i = 0; i < RUNS; i++) { const a = now(); await wc.executeJavaScript('typeof window.__engelbartCaptureState === "function" ? window.__engelbartCaptureState() : null', false); own.push(now() - a); }
    report.ownStateRoundTrip = { median: median(own), p90: p90(own) };

    console.log(JSON.stringify({ ok: true, runs: RUNS, report }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), report }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
