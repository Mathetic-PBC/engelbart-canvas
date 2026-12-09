'use strict';

// npm run build && npx electron scripts/smoke-handoff.cjs
// Agents passing a line to one another (2026-12-05, src/main/bart/handoff.cjs), in the real app, hidden, on disposable
// data, with the fake agents (ask.cjs fakePass): an @discover line that is Create's is passed to Create, sure, and the
// person gets Create's answer (its files made, saved and the first opened in the Stage) under the same line, its foot
// saying Discover handed it over; both runs are in the Agent map's log. A pass not sure enough is refused: Chat answers.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-handoff-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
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
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(30);
};
const typeKeys = async (wc, text) => { for (const ch of text) { if (ch === '\n') await key(wc, 'Enter', { ch: '\r' }); else await key(wc, ch === ' ' ? 'Space' : ch, { ch }); } await pause(150); };
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+Math.min(r.width/2,40)),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const made = (wc) => js(wc, `[...document.querySelectorAll('${ED} [data-made-row]')].map((r)=>r.dataset.madeRow)`);
const runsLogged = () => {
  const file = path.join(root, 'electron', 'agent-runs.jsonl');
  if (!fs.existsSync(file)) return [];
  const byId = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) { try { const one = JSON.parse(line); if (one && one.run) byId.set(one.run.id, one.run); } catch { /* not a record */ } }
  return [...byId.values()];
};

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    win.setContentSize(1440, 900);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Handoff smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);
    await press(wc, `${ED} [data-line="0"] .t`);
    await key(wc, 'A', { modifiers: ['meta'] });
    await key(wc, 'Backspace');
    await until(async () => (await rows(wc)).join('\n').trim() === '', 'an empty document');

    /* ------------------------------------------------ Discover passes a line that is Create's */
    await typeKeys(wc, '@discover pass to create a one-page summary of the agents\n');
    const files = await until(async () => { const list = await made(wc); return list.length ? list : null; }, 'Create\'s files under the line', 1200);
    const lines = await until(async () => { const now = await rows(wc); return now.some((line) => /^bart> \*Create · .* · handed over by Discover\*$/.test(line)) ? now : null; }, 'the foot: Create, handed over by Discover', 400);
    console.log('     lines:', JSON.stringify(lines.filter((line) => /^bart> \*|^@|^bart#/.test(line))));
    assert.ok(lines.some((line) => /^@discover pass to create|bart# .*discover/.test(line)), 'the line stays as typed');
    assert.ok(!lines.some((line) => /HANDOFF/.test(line)), 'no HANDOFF line reaches the document');
    console.log(`PASS Discover passed the line to Create: ${files.length} file(s) made under it, its foot naming Discover`);
    await until(() => js(wc, '!!document.querySelector(\'[data-page-save="made-saved"]\')'), 'the first file open in the Stage, saved (madeLanded, by the handed run\'s id)', 400);
    console.log('PASS the handed run\'s first file opened in the Stage, saved');
    const runs = await until(() => { const all = runsLogged(); const from = all.find((run) => run.agent === 'discover'); const to = all.find((run) => run.agent === 'create'); return from && to && to.status === 'done' ? { from, to } : null; }, 'both runs logged', 200);
    assert.equal(runs.from.handedTo, 'create');
    assert.equal(runs.to.handedFrom, 'discover');
    assert.equal(runs.to.id, `${runs.from.id}-create`);
    console.log('PASS both runs are in the Agent map\'s log, each naming the other');

    /* ------------------------------------------------ a pass not sure enough: refused, Chat answers itself */
    await press(wc, `${ED} [data-line="${(await rows(wc)).length - 1}"] .t`);
    await key(wc, 'End');
    await typeKeys(wc, '\n\n@chat unsure pass to create what are the agents\n');
    const chat = await until(async () => { const now = await rows(wc); return now.some((line) => /^bart> FAKE ANSWER to "unsure pass to create what are the agents"/.test(line)) ? now : null; }, 'Chat\'s own answer', 600);
    const foot = chat.filter((line) => /^bart> \*Chat · /.test(line)).at(-1);
    assert.ok(foot && !/handed over/.test(foot), `Chat's foot, no pass (${foot})`);
    assert.equal((await made(wc)).length, files.length, 'nothing more made');
    console.log('PASS a pass under 0.9 sure is refused, and Chat answers it itself');

    console.log('handoff smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
