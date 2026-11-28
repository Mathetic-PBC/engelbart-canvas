'use strict';

// npm run build && npx electron scripts/smoke-dev-restart.cjs
// ⌘R in a dev window (2026-11-22, Hudson: "if you could just find a way for me to hit Command R and then I see the new
// changes"). The real app, hidden, against disposable data, started as scripts/dev-real.sh starts it (with
// ENGELBART_RESTART_FILE): with nothing changed in the main process's sources, View › Reload reloads the window and the
// app stays; after one of those sources changes (a folder standing for them here), Reload leaves the restart file and
// the app quits, which is what dev-real.sh's loop starts Electron again on.
const { app, BrowserWindow, Menu } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-dev-restart-smoke-')));
const RESTART = path.join(root, 'restart-mark');
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_RESTART_FILE = RESTART;
const WATCHED = path.join(root, 'sources'); // stands for src/main: other sessions edit the real one while this runs
fs.mkdirSync(WATCHED);
process.env.ENGELBART_RESTART_WATCH = WATCHED;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_PAGE_TEXTS = 'off';
process.env.ENGELBART_TERMINAL_RESTORE = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
let stage = 'starting';
// the app quitting is the last step: what it left is judged as it goes
app.on('quit', () => {
  const ok = stage === 'restarting' && fs.existsSync(RESTART);
  console.log(ok ? 'PASS a source of the main process changed: Reload leaves the restart file and the app quits' : `FAILED: quit while ${stage}, restart file ${fs.existsSync(RESTART) ? 'there' : 'missing'}`);
  console.log(ok ? 'dev restart smoke: ok' : 'dev restart smoke: FAILED');
  process.exitCode = ok ? 0 : 1;
});

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    await until(() => wc.executeJavaScript('!!window.engelbartAPI && !!document.querySelector("button")', true).catch(() => false), 'app bootstrap');
    const reload = () => {
      const view = Menu.getApplicationMenu().items.find((item) => item.label === 'View');
      const item = view.submenu.items.find((each) => each.label === 'Reload');
      assert.ok(item && item.accelerator === 'CmdOrCtrl+R', 'a dev window\'s Reload is ⌘R');
      item.click(undefined, win, wc);
    };
    // nothing changed: the window reloads, the app stays, no file
    stage = 'reloading';
    await wc.executeJavaScript('window.__before = 1', true);
    reload();
    await until(async () => (await wc.executeJavaScript('window.__before', true).catch(() => 1)) === undefined, 'the window reloaded');
    await until(() => wc.executeJavaScript('!!window.engelbartAPI && !!document.querySelector("button")', true).catch(() => false), 'the app again');
    assert.equal(fs.existsSync(RESTART), false, 'nothing changed: no restart');
    console.log('PASS with nothing changed in the main process, Reload reloads the window and the app stays');
    // a source of the main process changes
    fs.writeFileSync(path.join(WATCHED, 'changed.cjs'), '// edited\n');
    await pause(1500); // the watcher hears of it
    stage = 'restarting';
    reload();
    await pause(20000);
    stage = 'still running';
    console.log('dev restart smoke: FAILED (the app did not quit)');
    app.exit(1);
  } catch (err) {
    stage = 'failed';
    console.error(err && err.stack ? err.stack : err);
    console.log('dev restart smoke: FAILED');
    app.exit(1);
  }
});
