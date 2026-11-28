'use strict';

// npx electron scripts/probe-curius-look.cjs <folder>
// How Curius's highlights look on a page (2026-11-22): the Stage's own browser view and page preload on an article made
// here, offscreen (nothing shows, nothing takes focus), with a stand-in list for what Curius holds. Writes <folder>/
// curius-look.png (and -dark.png) to look at. Nothing of the person's is read or written; nothing is asked of Curius.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

if (app.dock) app.dock.hide();
const out = process.argv.slice(2).find((arg) => !arg.startsWith('-')) || os.tmpdir();
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'curius-look-')));
app.setPath('userData', path.join(scratch, 'electron'));
const VIEWS = require('../src/main/browser/views.cjs');
const P = [
  'Tools for thought are the things we think with: notation, diagrams, and the software that holds them. The claim of this essay is that their design has been neglected, and that the neglect is not an accident but a consequence of how such tools are funded and judged.',
  'Consider how a mathematician works. Most of the work is not calculation but arrangement: putting the pieces where they can be seen together. A tool that helps with arrangement is worth more than one that helps with calculation, and yet nearly every tool we have built helps with calculation.',
  'There is a second problem. A tool for thought takes years to learn to use well, and its value shows only after those years. Markets do not wait that long, and neither do most research programmes. So the tools that get built are the ones whose value shows in a week.',
  'What would it take to do better? Three things, at least. Patient money. People who are both serious users and serious builders. And a culture that treats the design of such tools as a subject with a literature, not a string of products.',
  'None of this is new. Engelbart said most of it in 1962, and built a system to show what he meant. What is new is that the machines are now good enough that the design is the bottleneck.',
];
const page = (dark) => `<!doctype html><meta charset="utf-8"><title>Tools for thought</title>
<style>${dark ? ':root{color-scheme:dark}' : ''}body{margin:0;font:19px/1.6 Georgia,serif;color:${dark ? '#e8e8e8' : '#1a1a1a'};background:${dark ? '#121212' : '#fff'}}article{width:640px;margin:48px auto 200px}h1{font:700 36px/1.2 Georgia,serif;margin:0 0 24px}p{margin:0 0 20px}</style>
<article><h1>Tools for thought</h1>${P.map((p) => `<p>${p}</p>`).join('')}</article>`;
const THEIRS = [
  { id: 'c1', quote: { exact: 'their design has been neglected', prefix: 'is that ', suffix: ', and that' }, who: 'Annapurna Vadaparty', first: 'Annapurna', picture: '', comment: '', me: false },
  { id: 'c2', quote: { exact: 'A tool that helps with arrangement is worth more than one that helps with calculation', prefix: '', suffix: '' }, who: 'Henrik Karlsson', first: 'Henrik', picture: '', comment: 'This is the whole essay in one sentence.', me: false },
  { id: 'c3', quote: { exact: 'its value shows only after those years', prefix: '', suffix: '' }, who: 'Bo K', first: 'Bo', picture: '', comment: '', me: false },
  { id: 'c4', quote: { exact: 'Markets do not wait that long', prefix: '', suffix: '' }, who: 'Christina Ma', first: 'Christina', picture: '', userLink: 'christina', twitter: 'christina', comment: 'Neither do PhD timelines, which is why so few theses are tools.', me: false },
  { id: 'c6', quote: { exact: 'Markets do not wait that long, and neither do most research programmes', prefix: '', suffix: '' }, who: 'Henrik Karlsson', first: 'Henrik', picture: '', userLink: 'henrik', twitter: '', comment: '', me: false },
  { id: 'c5', quote: { exact: 'Patient money. People who are both serious users and serious builders.', prefix: '', suffix: '' }, who: 'Ada L', first: 'Ada', picture: '', comment: '', me: true },
];
const MARKS = [{ id: 'm1', quote: { exact: 'the design is the bottleneck', prefix: '', suffix: '' }, note: 'my own note, beside my own highlight', style: null, at: '2026-11-01T00:00:00.000Z' }];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 200) { for (let i = 0; i < tries; i += 1) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(50); } throw new Error(`Timed out: ${label}`); }
const windows = [];
class OffscreenView {
  constructor(options) {
    const prefs = { ...(options.webPreferences || {}), offscreen: true, backgroundThrottling: false };
    this.win = new BrowserWindow({ show: false, width: 1200, height: 900, paintWhenInitiallyHidden: true, transparent: !!prefs.preload, frame: false, webPreferences: prefs });
    windows.push(this.win);
    this.webContents = this.win.webContents;
    this.webContents.setFrameRate(60);
    this.visible = true;
    this.bounds = { x: 0, y: 0, width: 1200, height: 900 };
  }
  setBackgroundColor(color) { this.win.setBackgroundColor(color); }
  setVisible(value) { this.visible = value; }
  getVisible() { return this.visible; }
  setBounds(bounds) { this.bounds = bounds; this.win.setContentSize(Math.max(1, bounds.width), Math.max(1, bounds.height)); }
  getBounds() { return this.bounds; }
}

app.whenReady().then(async () => {
  let failed = false;
  try {
    const fakeWin = { isDestroyed: () => false, webContents: { getZoomFactor: () => 1, focus() {} }, contentView: { addChildView() {}, removeChildView() {} } };
    let n = 0;
    const views = VIEWS.createBrowserViews({
      electron: { WebContentsView: OffscreenView, session, Menu: { buildFromTemplate: () => ({ popup() {} }) }, clipboard: { writeText() {} }, dialog: {}, shell: { openExternal: async () => {} } },
      getWindow: () => fakeWin, send: () => {}, appName: 'Engelbart', fileRoot: () => scratch, partition: `probe-curius-look-${process.pid}`,
      pageMarks: { list: async () => MARKS.map((m) => ({ ...m })), add: async () => true, update: async () => null, remove: async () => null, restore: async () => true, style: async () => null },
      pageTheirs: async () => THEIRS, newId: () => `m-${(n += 1)}`, mention: async () => [],
    });
    fs.mkdirSync(out, { recursive: true });
    // a page from a server here: only an http(s) page is asked what Curius holds for it
    const server = require('node:http').createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page(req.url.includes('dark'))); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    for (const dark of [false, true]) {
      const url = `http://127.0.0.1:${server.address().port}/${dark ? 'dark' : 'light'}`, id = dark ? 'b' : 'a';
      views.open(id, url);
      views.show(id, { x: 0, y: 0, width: 1200, height: 900 });
      const wc = (await until(() => windows.find((w) => w.webContents.getURL() === url), 'the page\'s view')).webContents;
      await until(() => !wc.isLoading(), 'the page loaded');
      await pause(1200);
      const shot = await wc.capturePage();
      fs.writeFileSync(path.join(out, dark ? 'curius-look-dark.png' : 'curius-look.png'), shot.toPNG());
      if (!dark) {
        // the pointer on a highlight two people made: their faces under the line; then on a face: who it is
        const at = await wc.executeJavaScript('(()=>{const h=[...CSS.highlights.get("engelbart-curius")].find((r)=>r.toString().includes("Markets"));const b=h.getClientRects()[0];return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),bottom:Math.round(b.bottom)}})()', true);
        await wc.executeJavaScript(`window.dispatchEvent(new MouseEvent('mousemove', { clientX: ${at.x}, clientY: ${at.y}, bubbles: true }))`, true);
        await pause(500);
        fs.writeFileSync(path.join(out, 'curius-look-hover.png'), (await wc.capturePage()).toPNG());
        wc.sendInputEvent({ type: 'mouseMove', x: at.x - 16 + 6 + 11, y: at.bottom + 4 + 5 + 11 });
        await pause(500);
        fs.writeFileSync(path.join(out, 'curius-look-face.png'), (await wc.capturePage()).toPNG());
      }
    }
  } catch (err) { failed = true; console.error(err && err.stack ? err.stack : err); }
  for (const win of windows) { try { win.destroy(); } catch { /* gone */ } }
  // (the server goes with the process)
  fs.rmSync(scratch, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
});
