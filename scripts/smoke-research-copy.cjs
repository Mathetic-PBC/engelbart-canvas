'use strict';

// npm run build && npx electron scripts/smoke-research-copy.cjs
// Copy on a research box (2026-11-30; Hudson, 2026-11-29: "I should also be able to copy the results of our research, not
// just a BART"). Runs the real app, hidden, against disposable data and the fake agents, asks a clear @discover request
// (its research box searches at once), and once the box has finished presses the Copy on its status row: the clipboard gets
// the direction and the guide as Markdown, its links where they are, and the Copy over the box (Discover's reply) still
// copies the reply alone. The person's clipboard is not touched: main's clipboard.writeText is caught here.
// ENGELBART_RESEARCH_SHOTS=<dir> saves pictures of the window.
const electron = require('electron');
const { app, BrowserWindow } = electron;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-research-copy-smoke-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
const written = [];
electron.clipboard.writeText = (text) => { written.push(String(text)); };
require('../src/main/index.cjs');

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
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(30);
};
const typeKeys = async (wc, text) => { for (const ch of text) { if (ch === '\n') await key(wc, 'Enter', { ch: '\r' }); else await key(wc, ch === ' ' ? 'Space' : ch, { ch }); } await pause(150); };
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const SHOTS = process.env.ENGELBART_RESEARCH_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Research copy smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);

    await press(wc, `${ED} [data-line="0"] .t`);
    await key(wc, 'A', { modifiers: ['meta'] });
    await key(wc, 'Backspace');
    await until(async () => (await rows(wc)).join('\n').trim() === '', 'an empty document');
    await typeKeys(wc, 'Notes\n@discover find papers on why coding agents retry\n');
    const BOX_LINE = '@discover --research find papers on why coding agents retry';
    await until(async () => (await rows(wc)).includes(BOX_LINE), 'its box', 600);
    await until(() => js(wc, `!!document.querySelector('${ED} [data-box-state="finished"]')`), 'the box finished', 600);
    const ls = await rows(wc), box = ls.indexOf(BOX_LINE), reply = ls.indexOf('@discover find papers on why coding agents retry');
    assert.ok(box > reply && reply > 0, JSON.stringify(ls));

    // Copy on the box's status row, left of Run again, for the box's own turn.
    const status = await js(wc, `(()=>{const s=document.querySelector('${ED} [data-box-status="finished"]');return s&&[...s.querySelectorAll('button')].map((b)=>b.dataset.act+':'+(b.dataset.turn||b.dataset.row))})()`);
    assert.deepEqual(status, [`copybart:${box}`, `restartresearch:${box}`], JSON.stringify(status));
    await shot(wc, '1-box-finished');
    await press(wc, `${ED} [data-box-status="finished"] [data-act="copybart"]`);
    await until(() => written.length === 1, 'the clipboard written');
    const text = written[0];
    assert.ok(text.startsWith('find papers on why coding agents retry\n\n## Start here\n'), text.slice(0, 120));
    assert.ok(!/--research|bart>|\*Discover · /.test(text), 'no flag, no prefixes, no closing line');
    assert.match(text, /\*\*\[A fake classic \(standard mode\)\]\(https:\/\/example\.org\/fake-classic\)\*\*/, 'a source keeps its link');
    assert.match(text, /\*\*Read:\*\* \[Implementation\]\(https:\/\/example\.org\/fake-classic#find=/, 'its passage keeps its link');
    assert.match(text, /## Essays/, 'the whole guide');
    const said = await until(() => js(wc, `(()=>{const t=document.querySelector('${ED} [data-box-status="finished"] .bart-tip');return t&&t.textContent==='Copied'&&t.textContent})()`), 'Copied');
    assert.equal(said, 'Copied');
    await shot(wc, '2-copied');
    console.log('PASS a finished research box copies its direction and guide, as Markdown with its links, from its status row');

    // The Copy over the box is the reply's, and copies the reply alone.
    await press(wc, `${ED} [data-foot="${reply}"] [data-act="copybart"]`);
    await until(() => written.length === 2, 'the clipboard written again');
    assert.match(written[1], /^find papers on why coding agents retry\n\nFAKE DISCOVER will look for work on/);
    assert.ok(!written[1].includes('## Start here'), 'not the guide');
    // and the box's foot, under its guide, copies what its status row does
    await press(wc, `${ED} [data-foot="${box}"] [data-act="copybart"]`);
    await until(() => written.length === 3, 'the clipboard written a third time');
    assert.equal(written[2], text);
    console.log('PASS the reply over the box copies the reply; the box\'s foot copies the guide as its status row does');
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { const wc = BrowserWindow.getAllWindows()[0].webContents; console.error('The document then:', JSON.stringify(await rows(wc))); } catch { /* none */ }
    app.exit(1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
