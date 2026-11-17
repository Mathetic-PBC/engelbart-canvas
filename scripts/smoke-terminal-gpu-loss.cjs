'use strict';

// npm run build && npx electron scripts/smoke-terminal-gpu-loss.cjs
// A terminal keeps its letters when Chromium's GPU process is restarted (2026-11-17: Hudson's terminal lost most of its
// letters, "allow rule" read " ll w   l "; the app had been started at 10:30, its GPU process at 15:37, the minute of
// the picture). xterm's GPU renderer draws each letter once onto canvases the terminals share and copies it from there;
// a restarted GPU process hands those canvases back empty (terminal/sessions.js, watchAtlasCanvas).
// Runs the real app, hidden, on disposable data: two terminals, a line printed in each, one of them behind the other;
// the GPU process is killed and Chromium starts another. It checks, from pictures of the pane, that the words drawn
// before are still drawn, and that the same words printed again are drawn: in the terminal that was in front, and in
// the one that was behind once its tab is pressed.
// ENGELBART_GPU_SHOTS=<dir> saves the pictures.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-gpu-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_TERMINAL_RESTORE = 'off';
require('../src/main/index.cjs');

const LINE = 'the quick brown fox jumps over the lazy dog 0123456789';
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const ED = 'main [data-editor]';
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(150);
};
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const pressButton = async (wc, words) => click(wc, await until(() => js(wc, `(()=>{const el=[...document.querySelectorAll('button')].find((b)=>b.textContent.trim()===${JSON.stringify(words)}&&b.getBoundingClientRect().width>4);if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`), `the ${words} button`));

const SHOTS = process.env.ENGELBART_GPU_SHOTS;
const VIEW = '.terminal-view:not([hidden])';
// What is drawn in the terminal in sight: the count of pixels that are not its ground (white), from a picture of the pane.
async function ink(wc, name) {
  const box = await js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(VIEW)});if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};})()`);
  assert.ok(box && box.width > 50 && box.height > 50, 'a terminal in sight');
  const picture = await wc.capturePage(box, { stayHidden: true, stayAwake: true });
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG()); }
  const pixels = picture.toBitmap();
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 200 || pixels[i + 1] < 200 || pixels[i + 2] < 200) count += 1;
  return count;
}
const gpuPid = () => { const found = app.getAppMetrics().find((each) => each.type === 'GPU'); return found ? found.pid : 0; };

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'GPU smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);

    await pressButton(wc, 'Terminal');
    const tabs = () => js(wc, `[...document.querySelectorAll('[data-term-tab]')].map((el) => el.dataset.termTab)`);
    for (let i = 0; i < 4 && (await tabs()).length < 2; i++) { await press(wc, 'button[aria-label="New terminal"]'); await pause(600); }
    const ids = await tabs();
    assert.ok(ids.length >= 2, 'two terminals, which share what the GPU renderer has drawn');
    const [back, front] = [ids[0], ids[ids.length - 1]];
    const show = async (id) => {
      await press(wc, `[data-term-tab="${id}"]`);
      await until(() => js(wc, `(document.querySelector(${JSON.stringify(VIEW)}) || {}).id === ${JSON.stringify(`terminal-${id}`)} && !!document.querySelector(${JSON.stringify(`${VIEW} .xterm canvas`)})`), 'the terminal pressed is in front, drawn by the GPU renderer', 400);
      await pause(500);
    };
    const say = async (id) => { await js(wc, `window.terminalAPI.writeSession(${JSON.stringify(id)}, ${JSON.stringify(`echo ${LINE}\r`)})`); await pause(1200); };
    const WORDS = 3000; // a printed line and its echo are about 10,000 pixels of ink

    await pause(1500); // the shells' prompts
    await show(back);
    const backEmpty = await ink(wc, '1-behind-prompt');
    await say(back);
    const backBefore = await ink(wc, '2-behind-before');
    assert.ok(backBefore > backEmpty + WORDS, `the line is drawn in the first terminal (${backEmpty} → ${backBefore} pixels of ink)`);
    await show(front);
    const empty = await ink(wc, '3-front-prompt');
    await say(front);
    const before = await ink(wc, '4-front-before');
    assert.ok(before > empty + WORDS, `the line is drawn in the terminal in front (${empty} → ${before} pixels of ink)`);

    const first = gpuPid();
    assert.ok(first, 'a GPU process to lose');
    process.kill(first, 'SIGKILL');
    await until(() => { const now = gpuPid(); return now && now !== first; }, 'Chromium starts another GPU process', 400);
    await pause(4500); // xterm waits 3 s for its context to come back before it gives the GPU renderer up

    const kept = await ink(wc, '5-front-after-loss');
    await say(front);
    const after = await ink(wc, '6-front-printed-after-loss');
    await show(back);
    const backKept = await ink(wc, '7-behind-after-loss');
    await say(back);
    const backAfter = await ink(wc, '8-behind-printed-after-loss');
    console.log(`ink in front: ${empty} empty, ${before} with the line, ${kept} after the GPU process was lost, ${after} with the line again`);
    console.log(`ink behind: ${backEmpty} empty, ${backBefore} with the line, ${backKept} after the GPU process was lost, ${backAfter} with the line again`);
    assert.ok(kept > before - WORDS, `in front, what was drawn is still drawn after the GPU process is lost (${before} → ${kept} pixels of ink)`);
    assert.ok(after > before + WORDS, `in front, the same words printed after the loss are drawn (${before} → ${after} pixels of ink)`);
    assert.ok(backKept > backBefore - WORDS, `behind, what was drawn is still drawn once its tab is pressed (${backBefore} → ${backKept} pixels of ink)`);
    assert.ok(backAfter > backBefore + WORDS, `behind, the same words printed after the loss are drawn (${backBefore} → ${backAfter} pixels of ink)`);
    console.log('PASS terminals keep their letters when the GPU process is restarted: what was drawn and the same words printed after, in the terminal in front and in the one behind');
    console.log('terminal gpu loss smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
