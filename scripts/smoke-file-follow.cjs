'use strict';

// npm run build && npx electron scripts/smoke-file-follow.cjs
// A file of the person's own, moved or deleted (2026-11-22, src/main/store/file-follow.cjs), in the real app, hidden,
// against disposable data: two files are added to the library by their paths; one is moved and renamed, and its row has
// the new path and still opens; the other is deleted, and its row is gone from the library. (A pass runs soon after the
// library changes; here another file is added to bring one on.)
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-file-follow-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
for (const name of ['SUMMARIES', 'CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_BART_FAKE = '1'; process.env.ENGELBART_BUILD_FAKE = '1'; process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');
const pause = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) { for (let i = 0; i < tries; i++) { let r = null; try { r = await fn(); } catch { /* not yet */ } if (r) return r; await pause(); } throw new Error(`Timed out: ${label}`); }

app.whenReady().then(async () => {
  let failed = false;
  try {
    if (process.platform !== 'darwin') { console.log('file follow smoke: skipped (macOS only)'); app.exit(0); return; }
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    const js = (expression) => wc.executeJavaScript(expression, true);
    await until(() => js('!!window.engelbartAPI && !!document.querySelector("button")'), 'app bootstrap');
    await js(`window.engelbartAPI.createProjectWithWelcome({name:'File follow', directory:${JSON.stringify(root)}})`);
    const mine = path.join(root, 'mine');
    fs.mkdirSync(path.join(mine, 'elsewhere'), { recursive: true });
    const file = (name, text) => { const f = path.join(mine, name); fs.writeFileSync(f, text); return f; };
    const add = (f) => js(`window.engelbartAPI.addLibraryItem(${JSON.stringify(f)})`);
    const rows = async () => { const got = await js('window.engelbartAPI.library()'); return Array.isArray(got) ? got : (got && got.items) || (got && got.rows) || []; };
    const kept = await add(file('kept.md', '# Kept\n\nA file that will be moved.\n'));
    const lost = await add(file('lost.md', '# Lost\n\nA file that will be deleted.\n'));
    const ids = path.join(root, '.engelbart', '.file-ids.json');
    await until(() => { try { const held = JSON.parse(fs.readFileSync(ids, 'utf8')); return held[kept.id] && held[lost.id]; } catch { return false; } }, 'both files written down by their identity', 400);

    fs.renameSync(path.join(mine, 'kept.md'), path.join(mine, 'elsewhere', 'kept and renamed.md'));
    fs.unlinkSync(path.join(mine, 'lost.md'));
    await add(file('another.md', '# Another\n')); // the library changes: a pass follows
    const moved = await until(async () => { const row = (await rows()).find((r) => r.id === kept.id); return row && row.path === path.join(mine, 'elsewhere', 'kept and renamed.md') ? row : null; }, 'the moved file\'s row has its new path', 400);
    assert.equal(moved.name, kept.name, 'the same row, under the name it had');
    await until(async () => !(await rows()).some((r) => r.id === lost.id), 'the deleted file\'s row is gone from the library', 400);
    const record = JSON.parse(fs.readFileSync(path.join(root, '.engelbart', '.migrations', 'file-follow.json'), 'utf8'));
    assert.deepEqual(record.removed.map((r) => [r.id, r.was]), [[lost.id, 'gone']], 'and what it was is written down');
    const found = await js(`window.engelbartAPI.lookupLibraryItem(${JSON.stringify(moved.path)})`);
    assert.equal(found && found.row && found.row.id, kept.id, 'the file where it is now is known as that row');
    assert.equal(fs.readFileSync(moved.path, 'utf8').startsWith('# Kept'), true);
    console.log('PASS a moved file\'s row follows it; a deleted file\'s row leaves the library');
    console.log('file follow smoke: ok');
  } catch (err) { failed = true; console.error(err && err.stack ? err.stack : err); console.log('file follow smoke: FAILED'); }
  app.exit(failed ? 1 : 0);
});
