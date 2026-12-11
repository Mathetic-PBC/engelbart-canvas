'use strict';

// npm run build && npx electron scripts/smoke-curius-save.cjs
// A page saved here goes to Curius, and from then on to the person's website when that is switched on (2026-12-11; Hudson:
// "when I do Command+S and save a website, that should also save it to my Curius ... I should be able to toggle that off
// as well in the Curius settings", and of the website: "This should be default off, but basically I should be able to
// toggle it on in the stage toggle ... it shouldn't be retroactive"). The real app, hidden, against disposable data, a
// stand-in for curius.app inside the Stage's session and a website that is two git repositories made here (a bare one
// standing in for GitHub, and the person's working copy, with an edit of theirs in it). Nothing leaves the machine.
//  - the Stage's Save sends the page to Curius; the website, off, is not touched
//  - "Save to my website" in the Stage's sliders menu asks for the website's folder (the picker answered here) and is on
//  - the next page saved is on Curius and committed to the website's remote: _data/readings.yml and the readings page;
//    the first page is not (not retroactive); the person's working copy is as it was
//  - Curius's ⌘S switch off: a page saved goes to neither

const { app, BrowserWindow, webContents, session, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-curius-save-smoke-')));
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
const { stagePartition } = require('../src/main/browser/views.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const click = async (wc, { x, y }) => {
  wc.focus(); await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(250);
};
const key = async (wc, keyCode, { ch = null } = {}) => {
  wc.sendInputEvent({ type: 'rawKeyDown', keyCode });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch });
  wc.sendInputEvent({ type: 'keyUp', keyCode });
  await pause(50);
};
const typeKeys = async (wc, text) => { for (const ch of text) await key(wc, ch === ' ' ? 'Space' : ch, { ch }); await pause(150); };
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };

// the website: a bare repository (GitHub) and the person's working copy of it
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv });
const remote = path.join(root, 'site.git'), site = path.join(root, 'mysite.github.io');
git(root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
git(root, 'clone', '--quiet', remote, site);
git(site, 'config', 'user.name', 'Site Owner'); git(site, 'config', 'user.email', 'owner@example.invalid'); git(site, 'config', 'commit.gpgsign', 'false');
fs.mkdirSync(path.join(site, '_data'));
fs.writeFileSync(path.join(site, '_config.yml'), 'title: blank\n');
fs.writeFileSync(path.join(site, '_data', 'podcasts.yml'), '- title: "A show"\n');
git(site, 'add', '-A'); git(site, 'commit', '--quiet', '-m', 'start'); git(site, 'push', '--quiet', 'origin', 'main');
git(site, 'remote', 'set-head', 'origin', 'main');
fs.writeFileSync(path.join(site, 'draft.md'), 'a draft of mine\n');
const siteStatus = git(site, 'status', '--porcelain');
const commits = () => Number(git(remote, 'rev-list', '--count', 'main').trim());
const remoteFile = (file) => { try { return git(remote, 'show', `main:${file}`); } catch { return null; } };
// the folder picker, answered with the website's folder
const picked = [];
dialog.showOpenDialog = async (...args) => { picked.push(args); return { canceled: false, filePaths: [site] }; };

const page = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1><p>Words of ${title}, enough of them to be a page.</p></main></body></html>`;
const PAGES = { '/one': 'Page one', '/two': 'Page two', '/three': 'Page three' };
const URL_OF = (p) => `https://saved.example${p}`;
const calls = [];
const links = new Map();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

app.whenReady().then(async () => {
  let failed = false;
  try {
    const stage = session.fromPartition(stagePartition(false));
    stage.protocol.handle('https', async (request) => {
      const at = new URL(request.url);
      if (at.hostname === 'saved.example' && PAGES[at.pathname]) return new Response(page(PAGES[at.pathname]), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      if (at.hostname !== 'curius.app') return new Response('', { status: 404 });
      const name = at.pathname.replace(/^\/trpc\//, '');
      let input = null;
      try { input = JSON.parse(request.method === 'GET' ? at.searchParams.get('input') : await request.text())['0']; } catch { input = null; }
      calls.push({ name, input });
      const data = (value) => json([{ result: { data: value } }]);
      if (request.headers.get('authorization') !== 'Bearer smoke-token') return json([{ error: { message: 'UNAUTHORIZED', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }], 401);
      if (name === 'user.me') return data({ id: 7, name: 'Ada L', handle: 'ada' });
      if (name === 'user.following') return data([]);
      if (name === 'bookmark.getByUrl') return data(links.get(input && input.url) || null);
      if (name === 'bookmark.create') { if (!links.has(input.url)) links.set(input.url, { id: 50 + links.size, link: input.url, title: input.title, highlights: [], notes: [] }); return data(null); }
      if (name === 'highlight.networkByUrl') return data({ users: [], highlights: [], notes: [], pageMentions: [], requestedUserIds: [] });
      return json([{ error: { message: `No procedure found on path "${name}"`, data: { code: 'NOT_FOUND', httpStatus: 404 } } }], 404);
    });
    await stage.cookies.set({ url: 'https://curius.app', name: 'jwt', value: 'smoke-token' });

    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Curius save smoke', directory:${JSON.stringify(root)}})`);
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    assert.equal((await api('curiusConnect()')).connected, true);
    await api('curiusPast("none")');
    let status = await api('curiusStatus()');
    assert.deepEqual([status.saves, status.site, status.siteable], [true, false, true], '⌘S on, the website off, at first');

    const FIELD = '[data-stage] input[aria-label="Open on stage"]';
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(FIELD)})`).catch(() => false), 'the Stage');
    await pause(500);
    const SAVE = '[data-page-save]';
    const saveState = () => js(wc, `(document.querySelector(${JSON.stringify(SAVE)}) || { dataset: {} }).dataset.pageSave || null`);
    const open = async (p) => {
      await press(wc, FIELD);
      await js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(FIELD)});el.select()})()`);
      await typeKeys(wc, URL_OF(p));
      await key(wc, 'Enter', { ch: '\r' });
      await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && w.getURL() === URL_OF(p) && !w.isLoading()), `${p} on the Stage`);
      await until(async () => (await saveState()) === 'none', `${p}: + Save`);
    };
    const save = async (p) => {
      await press(wc, SAVE);
      await until(async () => (await saveState()) === 'here', `${p} saved`);
    };
    const created = (p) => calls.filter((c) => c.name === 'bookmark.create' && c.input && c.input.url === URL_OF(p));

    /* ------------------------------------------------ Save: on Curius; the website, off, not touched */
    await open('/one');
    await save('/one');
    await until(() => created('/one').length === 1, 'page one sent to Curius');
    assert.equal(created('/one')[0].input.title, 'Page one');
    await pause(600);
    assert.equal(commits(), 1, 'the website, off, has nothing new');
    console.log('PASS a page saved on the Stage goes to Curius; the website, off, is not touched');

    /* ------------------------------------------------ the website switched on in the Stage's sliders menu */
    await press(wc, '[data-annotation-button]');
    await press(wc, '[data-annotation-curius-site]');
    status = await until(async () => { const now = await api('curiusStatus()'); return now.site ? now : null; }, 'the website on');
    assert.equal(status.siteName, 'mysite.github.io');
    assert.equal(picked.length, 1, 'its folder asked for once');
    assert.equal(await js(wc, `(document.querySelector('[data-annotation-curius-site]')||{dataset:{}}).dataset.annotationCuriusSite`), 'on');
    await key(wc, 'Escape');
    await pause(300);
    console.log('PASS "Save to my website" in the Stage\'s sliders menu asks for the website\'s folder once and is on');

    /* ------------------------------------------------ the next page saved: on Curius and on the website */
    await open('/two');
    await save('/two');
    await until(() => created('/two').length === 1, 'page two sent to Curius');
    await until(() => commits() === 2, 'committed to the website', 600);
    const list = remoteFile('_data/readings.yml');
    assert.match(list, /- title: "Page two"\n  link: "https:\/\/saved\.example\/two"\n  date: "\d{4}-\d\d-\d\d"\n/);
    assert.doesNotMatch(list, /saved\.example\/one/, 'page one, saved before the switch: not on it');
    assert.match(remoteFile('_pages/readings.md'), /permalink: \/readings\//);
    assert.equal(remoteFile('_data/podcasts.yml'), '- title: "A show"\n', 'the rest of the site as it was');
    assert.equal(git(site, 'status', '--porcelain'), siteStatus, 'the person\'s working copy as it was');
    console.log('PASS the next page saved is on Curius and committed to the website (its list and its readings page); one from before is not; the working copy untouched');

    /* ------------------------------------------------ Curius's ⌘S switch off: neither */
    status = await api('curiusOptions({ saves: false })');
    assert.equal(status.saves, false);
    await open('/three');
    await save('/three');
    await pause(1200);
    assert.equal(created('/three').length, 0, 'not sent to Curius');
    assert.equal(commits(), 2, 'not on the website');
    console.log('PASS with Curius\'s ⌘S switch off, a page saved goes to neither');
    console.log('curius save smoke: ok');
  } catch (err) {
    failed = true;
    console.error(err && err.stack ? err.stack : err);
    console.log('calls:', calls.map((c) => `${c.name}${c.input && c.input.url ? ` ${c.input.url}` : ''}`).join(', '));
    console.log('curius save smoke: FAILED');
  } finally {
    app.exit(failed ? 1 : 0);
  }
});
