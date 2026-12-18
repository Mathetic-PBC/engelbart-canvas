'use strict';

// npm run build && npx electron scripts/smoke-patreon.cjs   (the Linux VM: vm.sh <worktree> patreon 'electron scripts/smoke-patreon.cjs')
// The Patreon posts the person pays for (2026-12-18, main/patreon/). The real app, hidden, against disposable data, with
// the network: patreon.com is asked for Andy Matuschak's posts through the Stage's session, which here has no Patreon
// sign-in but a stale cookie (Patreon answers it as no sign-in), so the public posts are readable and the rest are kept
// by their titles. Then the Patreon tools' server is started as the agents start it, Engelbart's own executable as
// Node (ELECTRON_RUN_AS_NODE), and asked over stdio. Off a Mac there is no Chrome to fall back to.
//  - the posts are fetched a moment after launch, every page, into ENGELBART_PATREON_DIR
//  - the public ones have their text, the rest none
//  - the server lists its three tools naming Andy and answers a search and a read
//  - every post is a row of the library (a page by its address, Andy on Patreon as its place), the readable ones with
//    their words kept as the row's text and a summary (the stand-in summarizer, ENGELBART_SUMMARY_FAKE), the rest by title

const { app, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-patreon-smoke-')));
const dir = path.join(root, 'patreon');
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
for (const name of ['CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_SUMMARY_FAKE = '1';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_PATREON = 'on';
process.env.ENGELBART_PATREON_FIRST_MS = '3000';
process.env.ENGELBART_PATREON_DIR = dir;
setTimeout(() => { console.log('SMOKE TIMED OUT'); app.exit(2); }, 150000).unref();
require('../src/main/index.cjs');
const { stagePartition } = require('../src/main/browser/views.cjs');
const P = require('../src/main/patreon/posts.cjs');
const db = require('../src/main/store/db.cjs');

const pause = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 1200) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const pass = (what) => console.log(`PASS ${what}`);

app.whenReady().then(async () => {
  try {
    // a sign-in Patreon no longer takes, on the Stage, before the first fetch
    await session.fromPartition(stagePartition(app.isPackaged)).cookies.set({ url: 'https://www.patreon.com', name: 'session_id', value: 'stale-sign-in', secure: true, httpOnly: true });
    const file = path.join(dir, '2538749.json');
    await until(() => fs.existsSync(file), 'the posts kept');
    const [kept] = P.readCache(dir);
    const open = kept.posts.filter((post) => post.canView), locked = kept.posts.filter((post) => !post.canView);
    console.log(`  ${kept.campaign.name}: ${kept.posts.length} posts, ${open.length} readable, ${locked.length} by title alone`);
    assert.equal(kept.campaign.name, 'Andy Matuschak');
    assert.ok(kept.posts.length >= 141, 'every page');
    assert.ok(open.length >= 10 && open.every((post) => post.text.length > 100), 'the public posts with their text');
    assert.ok(locked.length > 0 && locked.every((post) => post.text === '' && post.title), 'the others by their titles');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    pass('fetched through the Stage\'s session a moment after launch; public posts readable, the rest by title');

    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '../src/main/patreon/mcp.cjs')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ENGELBART_PATREON_DIR: dir }, stderr: 'pipe' });
    const client = new Client({ name: 'smoke', version: '1.0.0' });
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ['search', 'read', 'list']);
    assert.match(tools[0].description, /Andy Matuschak \(patreon\.com\/quantumcountry, \d+ posts\)/);
    const found = await client.callTool({ name: 'search', arguments: { query: 'Back to the lab' } });
    assert.match(found.content[0].text, /1\. Back to the lab · Andy Matuschak · 2026-11-06 · text/);
    const read = await client.callTool({ name: 'read', arguments: { post: 'https://www.patreon.com/quantumcountry/posts/back-to-lab-174603218' } });
    assert.match(read.content[0].text, /^# Back to the lab\n\nAndy Matuschak on Patreon · 2026-11-06 · text\nAddress: https:\/\/www\.patreon\.com\/quantumcountry\/posts\/back-to-lab-174603218\n\n\S/);
    await client.close();
    pass('the server, started as the agents start it, names Andy and answers search and read');

    // the same library the app has open (db.cjs keeps one handle a folder)
    const library = await db.openLibraryDb(path.join(root, '.engelbart'));
    const urls = new Set(kept.posts.map((post) => post.url));
    const rows = await until(async () => { const all = (await library.list()).filter((row) => urls.has(row.url)); return all.length === kept.posts.length && all; }, 'every post in the library');
    assert.ok(rows.every((row) => row.type === 'website' && row.place === 'Andy Matuschak on Patreon' && /^\d{4}-\d{2}-\d{2}$/.test(row.item_date)));
    const texts = await library.textsFor(rows.map((row) => row.id), 200);
    const readable = rows.filter((row) => open.some((post) => post.url === row.url));
    assert.ok(readable.every((row) => texts.get(row.id) && texts.get(row.id).startsWith(row.name)), 'the readable ones with their words');
    assert.ok(rows.filter((row) => !readable.includes(row)).every((row) => !texts.has(row.id)), 'the rest by title');
    const summarized = await until(async () => { const now = (await library.list()).filter((row) => urls.has(row.url) && row.summary); return now.length === readable.length && now; }, 'a summary for each readable post');
    assert.ok(summarized.every((row) => row.summary.startsWith(`FAKE SUMMARY of ${row.name}`)));
    console.log(`  library: ${rows.length} rows, ${readable.length} with words and a summary`);
    pass('every post a row of the library: words and a summary for the readable ones, the rest by title');
    console.log('ok');
    app.exit(0);
  } catch (error) {
    console.log(`FAIL ${error.stack || error.message}`);
    app.exit(1);
  }
});
