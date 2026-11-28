'use strict';

// npm run build && npx electron scripts/smoke-duplicate-rows.cjs
// Duplicate rows at launch (2026-11-22, Hudson: "fix these duplicates", a list reading "Linear tasks" a dozen times and
// "08-21-2026" twice). The real app, hidden, against a disposable home seeded as his library was: a row its table holds
// twice, and one Obsidian note imported twice (the same bytes, each copy in a project of its own, one mentioned in a
// document). After launch (main/index.cjs afterOpen → store/duplicate-rows.cjs): the library the window is sent holds
// each id once, the two imports are one row held by both projects, the document's mention is that row, the other copy's
// folder is in .backups/duplicate-rows, and .migrations/duplicate-rows.json says so by ids.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-duplicate-rows-smoke-')));
const seeded = path.join(root, 'seeded.json');

// Seeded in a process of its own (Electron as Node), so the app opens a database nobody holds.
const SEED = `
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const db = require(${JSON.stringify(path.join(__dirname, '../src/main/store/db.cjs'))});
const projects = require(${JSON.stringify(path.join(__dirname, '../src/main/store/projects.cjs'))});
const library = require(${JSON.stringify(path.join(__dirname, '../src/main/store/library.cjs'))});
const { ensureHome } = require(${JSON.stringify(path.join(__dirname, '../src/main/store/home.cjs'))});
(async () => {
  const layout = ensureHome(${JSON.stringify(root)});
  const ctx = { homeDir: ${JSON.stringify(root)}, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  const a = await projects.createProject(ctx, { name: 'Engelbart' }), b = await projects.createProject(ctx, { name: 'Personal' });
  const ws = await projects.createWorkspace(ctx, a.id, { name: 'Tom' });
  const twice = await library.addMarkdownCopy(ctx, { name: 'Linear tasks', text: '- one\\n' });
  await ctx.libraryDb.query("update pg_index set indisready = false, indisvalid = false where indexrelid = 'library_pkey'::regclass");
  await ctx.libraryDb.query('insert into library select * from library where id = $1', [twice.id]);
  await ctx.libraryDb.query("update pg_index set indisready = true, indisvalid = true where indexrelid = 'library_pkey'::regclass");
  const first = await library.addMarkdownCopy(ctx, { name: '08-21-2026', text: '# A day\\n', about: { source: 'Obsidian' } });
  const second = await library.addMarkdownCopy(ctx, { name: '08-21-2026', text: '# A day\\n', about: { source: 'Obsidian' } });
  await ctx.libraryDb.query("update library set created = created + interval '6 days' where id = $1", [second.id]);
  await projects.addToProject(ctx, a.id, [first.id, twice.id], { workspaceId: ws.id });
  await projects.addToProject(ctx, b.id, [second.id]);
  fs.writeFileSync(path.join(layout.root, 'engelbart', 'Tom', 'workspace.md'), '@[08-21-2026](lib:' + first.id + ')\\n');
  fs.writeFileSync(${JSON.stringify(seeded)}, JSON.stringify({ twice: twice.id, first: first.id, second: second.id, secondDir: path.dirname(second.path), a: a.id, b: b.id }));
  await db.closeAll();
})().catch((error) => { console.error(error); process.exit(1); });
`;
const seed = spawnSync(process.execPath, ['-e', SEED], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
if (seed.status !== 0) { console.error(seed.stdout, seed.stderr); process.exit(1); }
const ids = JSON.parse(fs.readFileSync(seeded, 'utf8'));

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
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}

app.whenReady().then(async () => {
  let failed = false;
  try {
    const dataRoot = path.join(root, '.engelbart');
    const recordFile = path.join(dataRoot, '.migrations', 'duplicate-rows.json');
    const win = await until(() => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed() && /index\.html|localhost|app:/.test(one.webContents.getURL())), 'the window');
    await until(() => fs.existsSync(recordFile), 'the record');
    await until(() => win.webContents.executeJavaScript('!!(window.engelbartAPI && window.engelbartAPI.library)', true), 'the window\'s api');
    const rows = await win.webContents.executeJavaScript('window.engelbartAPI.library()', true);
    const count = (id) => rows.filter((row) => row.id === id).length;
    assert.equal(count(ids.twice), 1, 'the row held twice is sent once');
    assert.equal(count(ids.first), 1, 'the first import is kept');
    assert.equal(count(ids.second), 0, 'the second import is merged into it');
    assert.equal(rows.length, new Set(rows.map((row) => row.id)).size, 'every id once');
    const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    assert.equal(record.tuples.length, 1);
    assert.deepEqual(record.merged.map((one) => [one.kept, one.removed.map((gone) => gone.id)]), [[ids.first, [ids.second]]]);
    const personal = JSON.parse(fs.readFileSync(path.join(dataRoot, 'personal', 'project.json'), 'utf8'));
    assert.deepEqual(personal.library, [ids.first], 'the other project holds the kept row');
    assert.ok(!fs.existsSync(ids.secondDir), 'the copy left assets');
    assert.ok(fs.existsSync(path.join(dataRoot, '.backups', 'duplicate-rows', ids.second, '08-21-2026.md')), 'and is in .backups');
    assert.match(fs.readFileSync(path.join(dataRoot, 'engelbart', 'Tom', 'workspace.md'), 'utf8'), new RegExp(`lib:${ids.first}`));
    console.log(`smoke-duplicate-rows: ok (${rows.length} rows sent, each once; 1 spare tuple out; 1 import merged)`);
  } catch (error) {
    failed = true;
    console.error('smoke-duplicate-rows: FAILED', error);
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
