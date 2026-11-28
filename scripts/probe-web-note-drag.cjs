'use strict';

// npx electron scripts/probe-web-note-drag.cjs
// A web note dragged by its handles (2026-11-20, Hudson: "when I'm dragging the annotation, on a website or something,
// where my cursor is should be where the corner is"): the Stage's own browser view and page preload on a page made here,
// offscreen (nothing shows, nothing takes focus), with real mouse events. A note thinned to its margin is moved by its
// lower-left handle and another is sized by its lower-right one; after every step of the drag the handle's centre is
// measured against the pointer. Prints, per drag, how far the handle strayed from where it was held (px) and the note's
// widths; exits 1 when a handle strays more than STRAY px. Marks live in memory; nothing of the person's is read or written.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

if (app.dock) app.dock.hide();
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'web-note-drag-')));
app.setPath('userData', path.join(scratch, 'electron'));
const VIEWS = require('../src/main/browser/views.cjs');
const STRAY = 2;

const para = (n) => `<p>${'The quick brown fox jumps over the lazy dog and keeps going for a good while longer than that. '.repeat(n)}</p>`;
fs.writeFileSync(path.join(scratch, 'page.html'), `<!doctype html><meta charset="utf-8"><title>Drag</title>
<style>body{margin:0;font:16px/1.5 Georgia,serif;color:#111;background:#fff}article{width:1060px;margin-left:20px;padding-top:40px}p{margin:0 0 16px}</style>
<article>${para(3)}<p>In 1968 he demonstrated the oNLine System to a thousand people in San Francisco. ${'More words follow here. '.repeat(30)}</p>
${para(4)}<p>The report was about augmenting human intellect and what a person could do with a machine. ${'More words follow here. '.repeat(30)}</p>${para(3)}
<p>Later came the Bootstrap Institute, which he ran with his daughter. ${'More words follow here. '.repeat(30)}</p>${para(40)}</article>`);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 200) {
  for (let i = 0; i < tries; i += 1) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(50); }
  throw new Error(`Timed out: ${label}`);
}
const windows = [];
class OffscreenView {
  constructor(options) {
    const prefs = { ...(options.webPreferences || {}), offscreen: true, backgroundThrottling: false };
    this.win = new BrowserWindow({ show: false, width: 1200, height: 800, paintWhenInitiallyHidden: true, transparent: !!prefs.preload, frame: false, webPreferences: prefs });
    windows.push(this.win);
    this.webContents = this.win.webContents;
    this.webContents.setFrameRate(60);
    this.visible = true;
    this.bounds = { x: 0, y: 0, width: 1200, height: 800 };
  }
  setBackgroundColor(color) { this.win.setBackgroundColor(color); }
  setVisible(value) { this.visible = value; }
  getVisible() { return this.visible; }
  setBounds(bounds) { this.bounds = bounds; this.win.setContentSize(Math.max(1, bounds.width), Math.max(1, bounds.height)); }
  getBounds() { return this.bounds; }
}

app.whenReady().then(async () => {
  const url = pathToFileURL(path.join(scratch, 'page.html')).href;
  const LONG = 'a note long enough to take a good many lines while it is thin, and far fewer once it has the room to be wide';
  const marks = [
    { id: 'thin-move', quote: { exact: 'demonstrated the oNLine System', prefix: '', suffix: '' }, note: LONG, at: '2026-11-01T00:00:00.000Z' },
    { id: 'thin-size', quote: { exact: 'augmenting human intellect', prefix: '', suffix: '' }, note: LONG, at: '2026-11-02T00:00:00.000Z' },
    { id: 'own-width', quote: { exact: 'the Bootstrap Institute', prefix: '', suffix: '' }, note: LONG, pos: { x: 200, y: 40 }, w: 300, at: '2026-11-03T00:00:00.000Z' },
  ];
  const patches = [];
  const pageMarks = {
    list: async () => marks.map((m) => JSON.parse(JSON.stringify(m))),
    add: async () => true,
    update: async (_url, id, patch) => { const m = marks.find((x) => x.id === id); if (!m) return null; patches.push([id, patch]); Object.assign(m, patch); return JSON.parse(JSON.stringify(m)); },
    remove: async () => null, restore: async () => true, style: async () => null,
  };
  const found = {};
  let failed = false;
  try {
    const fakeWin = { isDestroyed: () => false, webContents: { getZoomFactor: () => 1, focus() {} }, contentView: { addChildView() {}, removeChildView() {} } };
    let n = 0;
    const views = VIEWS.createBrowserViews({
      electron: { WebContentsView: OffscreenView, session, Menu: { buildFromTemplate: () => ({ popup() {} }) }, clipboard: { writeText() {} }, dialog: {}, shell: { openExternal: async () => {} } },
      getWindow: () => fakeWin, send: () => {}, appName: 'Engelbart', fileRoot: () => scratch,
      partition: `probe-web-note-drag-${process.pid}`, pageMarks, newId: () => `m-${(n += 1)}`, mention: async () => [],
    });
    views.open('a', url);
    views.show('a', { x: 0, y: 0, width: 1200, height: 800 });
    const wc = (await until(() => windows.find((w) => w.webContents.getURL() === url), 'the page\'s view')).webContents;
    await until(() => !wc.isLoading(), 'the page loaded');
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const cdp = (method, params = {}) => wc.debugger.sendCommand(method, params);
    await until(() => wc.executeJavaScript('!!document.querySelector("html > engelbart-ink")', true), 'the notes drawn');
    await pause(600);

    // Every note's box and its handles' boxes, in the viewport: the notes are in a closed shadow root, read through the debugger.
    const attrs = (node) => { const out = {}; const list = node.attributes || []; for (let i = 0; i < list.length; i += 2) out[list[i]] = list[i + 1]; return out; };
    const box = async (nodeId) => { try { const q = (await cdp('DOM.getBoxModel', { nodeId })).model.border; return { l: q[0], t: q[1], r: q[2], b: q[5] }; } catch { return null; } };
    async function notes() {
      const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true });
      const out = {};
      const walk = async (node, note) => {
        const a = attrs(node), cls = ` ${a.class || ''} `;
        let inside = note;
        if (cls.includes(' note ') && a['data-id']) { inside = a['data-id']; out[inside] = { note: await box(node.nodeId) }; }
        else if (note && cls.includes(' grip ')) out[note][cls.includes(' move ') ? 'move' : 'size'] = await box(node.nodeId);
        for (const child of [...(node.shadowRoots || []), ...(node.children || [])]) await walk(child, inside);
      };
      await walk(root, null);
      return out;
    }
    const centre = (b) => ({ x: Math.round((b.l + b.r) / 2), y: Math.round((b.t + b.b) / 2) });
    const scrollTo = async (id) => { const b = (await notes())[id].note; await wc.executeJavaScript(`window.scrollBy(0, ${Math.round(b.t - 250)})`, true); await pause(250); };
    const hover = async (id) => { const b = (await notes())[id].note; wc.sendInputEvent({ type: 'mouseMove', x: Math.round((b.l + b.r) / 2), y: Math.round(b.t + 8) }); await pause(200); };

    /** Handle `grip` of note `id` pressed at its centre and dragged by (dx, dy) in twelve steps → what was measured. */
    async function drag(id, grip, dx, dy) {
      await scrollTo(id);
      await hover(id);
      const before = (await notes())[id];
      if (!before[grip]) throw new Error(`no ${grip} handle on ${id}`);
      const from = centre(before[grip]);
      wc.sendInputEvent({ type: 'mouseMove', x: from.x, y: from.y });
      wc.sendInputEvent({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 });
      let stray = { x: 0, y: 0 }, last = null;
      const steps = [];
      for (let i = 1; i <= 12; i += 1) {
        const at = { x: Math.round(from.x + (dx * i) / 12), y: Math.round(from.y + (dy * i) / 12) };
        wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y, button: 'left' });
        await pause(70);
        last = (await notes())[id];
        const c = centre(last[grip]);
        const off = { x: c.x - at.x, y: c.y - at.y };
        steps.push(off);
        if (process.env.PROBE_TRACE) console.log('TRACE', id, grip, i, 'pointer', at, 'note', JSON.stringify(last.note), 'grip', JSON.stringify(last[grip]));
        if (Math.abs(off.x) > Math.abs(stray.x)) stray.x = off.x;
        if (Math.abs(off.y) > Math.abs(stray.y)) stray.y = off.y;
      }
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(from.x + dx), y: Math.round(from.y + dy), button: 'left', clickCount: 1 });
      await pause(300);
      const after = (await notes())[id];
      const w = (b) => Math.round(b.note.r - b.note.l), h = (b) => Math.round(b.note.b - b.note.t);
      return { stray, width: { before: w(before), during: w(last), after: w(after) }, height: { before: h(before), during: h(last), after: h(after) }, firstStep: steps[0], lastStep: steps[11] };
    }

    // moved by its lower-left handle: the handle stays under the pointer, both ways
    found['a thin note moved'] = await drag('thin-move', 'move', -320, 90);
    found['a note of its own width moved'] = await drag('own-width', 'move', -150, 60);
    // sized by its lower-right handle: the handle follows the pointer across (its height is its words')
    // a thin one in its margin has the page's side at its right and is at its least already: held there, it stays as it is
    found['a thin note sized where it has no room'] = await drag('thin-size', 'size', -60, 0);
    found['that thin note moved in over the page'] = await drag('thin-size', 'move', -420, 40);
    found['and then widened'] = await drag('thin-size', 'size', 180, 0);
    found['a note of its own width widened'] = await drag('own-width', 'size', 140, 0);
    found['a note of its own width narrowed'] = await drag('own-width', 'size', -120, 0);
    // 2026-11-22 ("the 2-directional arrow ... goes off of the corner ... It should just stay attached to the corner"):
    // the corner sizes both ways, so it stays under the pointer down and across, straight down, and back up again
    found['a note sized down and across, both ways'] = await drag('own-width', 'size', 130, 90);
    found['a note sized straight down, both ways'] = await drag('own-width', 'size', 0, 70);
    found['a note sized back up, both ways'] = await drag('own-width', 'size', 20, -50);
    found.kept = patches;

    for (const [name, one] of Object.entries(found)) {
      if (!one.stray) continue;
      const moved = / moved( |$)/.test(name), still = / no room$/.test(name);
      // a move holds the handle both ways and keeps the note's width; a sizing holds it across (a note's height is its
      // words'); one with no room neither jumps nor moves
      const both = / both ways$/.test(name) || / widened$/.test(name); // (widened: its words take fewer lines, and its lower edge stays where it is held)
      const bad = moved ? Math.abs(one.stray.x) > STRAY || Math.abs(one.stray.y) > STRAY || one.width.during !== one.width.before
        : still ? one.width.during !== one.width.before || one.height.during !== one.height.before
          : both ? Math.abs(one.stray.x) > STRAY || Math.abs(one.stray.y) > STRAY
            : Math.abs(one.stray.x) > STRAY; // narrowed: its words need more room than the pointer gives, and it grows past it
      one.ok = !bad;
      if (bad) failed = true;
    }
    console.log(JSON.stringify(found, null, 1));
    console.log(failed ? 'web note drag probe: FAILED (a handle left the pointer)' : 'web note drag probe: ok');
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    console.log(JSON.stringify(found, null, 1));
    failed = true;
  } finally {
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    app.exit(failed ? 1 : 0);
  }
});
