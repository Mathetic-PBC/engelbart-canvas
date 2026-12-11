'use strict';

// npm run build && npx electron scripts/smoke-stacked-notes.cjs
// A stacked-notes site on the Stage (card page-broken, Hudson 2026-12-01: "it isnt working in engelbart", with Andy
// Matuschak's notes, https://notes.andymatuschak.org, named on the Stage). Such a site is one page: a click on a note's
// link is taken by the page's own script, which fetches the note, adds it as a pane to the right, scrolls the row of
// panes sideways and says where it is with history.pushState (?stackedNotes=…); Back takes the last pane away.
// The real app, hidden, against disposable data and a copy of that behaviour served from this machine (notes.example):
// each step is done on the Stage's tab and on a bare BrowserWindow in the same run, and both must end the same way:
//   · a click on a link in the first pane: a second pane, the address ?stackedNotes=b, by pushState (no new document),
//     the row scrolled to show it;
//   · a click in the second pane: a third, the address with both;
//   · a sideways wheel over the row scrolls it;
//   · Back: two panes again, the address with one, still the same document.
// Checked against the live site on 2026-12-11 by scripts/probe-andy.cjs in the VM: the Stage and a bare window did
// the same there too (the live site changes, so the smoke does not depend on it).
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-stacked-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.example 127.0.0.1');
process.env.ENGELBART_HOME_DIR = root;
for (const name of ['SUMMARIES', 'CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');

const NOTES = {
  a: 'About these notes. See [Note B](/b) and [Note D](/d).',
  b: 'Note B. It leads to [Note C](/c).',
  c: 'Note C. Back to [Note A](/a).',
  d: 'Note D.',
};
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Stacked notes</title><style>
body{margin:0;font:16px/1.5 sans-serif;height:100vh;display:flex;flex-direction:column}
#header{height:44px;border-bottom:1px solid #ddd;flex:none}
#row{flex:1;display:flex;overflow-x:auto;overflow-y:hidden}
.pane{flex:none;width:420px;padding:24px;box-sizing:border-box;border-left:1px solid #eee;overflow-y:auto}
a{color:#06c}
</style></head><body><div id="header">Stacked notes</div><div id="row"></div><script>
const row = document.getElementById('row');
const linkify = (text) => text.replace(/\\[([^\\]]+)\\]\\((\\/[a-z]+)\\)/g, '<a class="noteLink" href="$2">$1</a>');
async function note(slug) { const r = await fetch('/notes/' + slug + '.md'); if (!r.ok) throw new Error('no note ' + slug); return r.text(); }
const stackOf = () => [location.pathname.slice(1) || 'a', ...new URLSearchParams(location.search).getAll('stackedNotes')];
async function draw() {
  const stack = stackOf();
  const texts = await Promise.all(stack.map(note));
  row.innerHTML = texts.map((t, i) => '<div class="pane" data-pane="' + i + '" data-slug="' + stack[i] + '"><h1>' + stack[i].toUpperCase() + '</h1><p>' + linkify(t) + '</p></div>').join('');
  row.scrollTo({ left: row.scrollWidth });
}
document.addEventListener('click', (event) => {
  const a = event.target.closest && event.target.closest('a.noteLink');
  if (!a || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  const pane = Number(a.closest('.pane').dataset.pane);
  const stack = stackOf().slice(0, pane + 1).concat(a.getAttribute('href').slice(1));
  const params = new URLSearchParams(); for (const s of stack.slice(1)) params.append('stackedNotes', s);
  history.pushState({}, '', '/' + stack[0] + '?' + params.toString());
  window.pushes = (window.pushes || 0) + 1;
  void draw();
});
window.addEventListener('popstate', () => { void draw(); });
window.documentMark = Math.random();
void draw();
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const md = /^\/notes\/([a-z]+)\.md$/.exec(url.pathname);
  if (md) {
    if (!NOTES[md[1]]) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' }); res.end(NOTES[md[1]]); return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(PAGE);
});

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const state = (wc) => js(wc, `({ url: location.pathname + location.search, panes: [...document.querySelectorAll('.pane')].map((p) => p.dataset.slug).join(''), left: document.getElementById('row').scrollLeft, mark: window.documentMark, pushes: window.pushes || 0 })`);
async function clickLink(wc, pane, href) {
  const at = await until(() => js(wc, `(()=>{const a=document.querySelector('.pane[data-pane="${pane}"] a[href="${href}"]');if(!a)return null;const r=a.getClientRects()[0];if(!r||r.right<0||r.left>innerWidth)return null;return{x:Math.round(r.left+Math.min(r.width/2,10)),y:Math.round(r.top+r.height/2)}})()`), `the link ${href} in pane ${pane}`);
  wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
  await pause(60);
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: at.x, y: at.y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: at.x, y: at.y });
}

/** The steps, on one page: what each ended as. */
async function exercise(wc, label) {
  await until(() => !wc.isLoading(), `${label}: loaded`);
  await until(async () => (await state(wc)).panes === 'a', `${label}: the first pane`);
  const first = await state(wc);
  const seen = [];
  wc.focus();
  await clickLink(wc, 0, '/b');
  await until(async () => (await state(wc)).panes === 'ab', `${label}: a second pane after the click`);
  seen.push(await state(wc));
  await clickLink(wc, 1, '/c');
  await until(async () => (await state(wc)).panes === 'abc', `${label}: a third pane`);
  await until(async () => (await state(wc)).left > 0, `${label}: the row scrolled to the new pane`);
  seen.push(await state(wc));
  const before = (await state(wc)).left;
  const row = await js(wc, `(()=>{const r=document.getElementById('row').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
  // the row stands scrolled to its end: a wheel toward its start (Chromium's positive deltaX)
  const wheeled = async () => { wc.sendInputEvent({ type: 'mouseWheel', x: row.x, y: row.y, deltaX: 120, deltaY: 0, wheelTicksX: 1, hasPreciseScrollingDeltas: true }); await pause(150); return (await state(wc)).left !== before; };
  await until(wheeled, `${label}: a sideways wheel scrolls the row`, 20);
  seen.push({ wheeled: (await state(wc)).left !== before });
  wc.navigationHistory.goBack();
  await until(async () => (await state(wc)).panes === 'ab', `${label}: Back takes the last pane away`);
  seen.push(await state(wc));
  const last = await state(wc);
  return { first, seen, sameDocument: last.mark === first.mark };
}

const strip = (run) => ({ ...run, first: { ...run.first, left: undefined, mark: undefined }, seen: run.seen.map((s) => ({ ...s, left: undefined, mark: undefined })) });

app.whenReady().then(async () => {
  let failed = false;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = `http://notes.example:${server.address().port}/a`;

    /* ------------------------------------------------ plain Chromium: what the site does */
    const bare = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { partition: 'stacked-bare' } });
    bare.webContents.setBackgroundThrottling(false);
    await bare.loadURL(address);
    const plain = await exercise(bare.webContents, 'bare');
    bare.destroy();

    /* ------------------------------------------------ the same on the Stage */
    const win = await until(() => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()), 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 2200, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Stacked notes smoke', directory:${JSON.stringify(root)}})`);
    await js(wc, `window.engelbartAPI.setStage(${JSON.stringify(made.project.id)}, ${JSON.stringify({ active: 0, tabs: [{ address, title: 'Stacked notes' }] })})`);
    wc.reload();
    const page = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && w.getURL().startsWith(address)), 'the Stage tab');
    page.setBackgroundThrottling(false);
    const stage = await exercise(page, 'Stage');

    console.log(`bare:  ${JSON.stringify(strip(plain))}`);
    console.log(`Stage: ${JSON.stringify(strip(stage))}`);
    assert.deepEqual(plain.seen.map((s) => [s.url, s.panes, s.pushes]).filter((x) => x[0]), [['/a?stackedNotes=b', 'ab', 1], ['/a?stackedNotes=b&stackedNotes=c', 'abc', 2], ['/a?stackedNotes=b', 'ab', 2]], 'the fixture does what the site does in plain Chromium');
    assert.deepEqual(strip(stage), strip(plain), 'the Stage ends each step as plain Chromium does');
    assert.ok(stage.sameDocument, 'one document throughout: every pane by pushState, Back by popstate');
    console.log('PASS a click on a note link adds its pane to the right, by pushState, on the Stage as in a bare window');
    console.log('PASS a second click stacks a third pane and the row scrolls to it');
    console.log('PASS a sideways wheel scrolls the row; Back takes the last pane away in the same document');
    console.log('stacked notes smoke: ok');
  } catch (error) {
    failed = true;
    console.error(error);
  } finally {
    server.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
    app.exit(failed ? 1 : 0);
  }
});
