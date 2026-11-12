'use strict';

// npx electron scripts/probe-web-notes.cjs <fixtures-dir> <out-dir>
// Web annotations like a pdf's (2026-11-11), driven as a person would: the Stage's own browser views (views.cjs, its page
// preload and its card view) on local fixture pages in <fixtures-dir> (light.html, dark.html, csp.html with csp.css,
// narrow.html), every view an offscreen window (nothing shows, nothing takes focus), with real input events. Marks live
// in memory here, the card's page is bundled from src/renderer/box-card into a temporary folder and served as
// engelbart://app/box-card.html; nothing of the person's Engelbart is read or written. A screenshot after each step goes to
// <out-dir>, and what each step found to <out-dir>/steps.json.
const { app, BrowserWindow, protocol, net, session } = require('electron');
const { buildSync } = require('esbuild');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

if (app.dock) app.dock.hide();
protocol.registerSchemesAsPrivileged([{ scheme: 'engelbart', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } }]);

const [fixArg, outArg] = process.argv.slice(2).filter((a) => !a.endsWith('.cjs') && !a.startsWith('--'));
if (!fixArg || !outArg) { console.error('usage: npx electron scripts/probe-web-notes.cjs <fixtures-dir> <out-dir>'); process.exit(2); }
const fixtures = fs.realpathSync(path.resolve(fixArg));
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'web-notes-'));
app.setPath('userData', path.join(scratch, 'electron'));

// the card's page, as the app's build makes it (scripts/build.mjs), into the scratch folder
const cardDir = path.join(scratch, 'card');
buildSync({ entryPoints: { 'box-card': path.join(root, 'src/renderer/box-card/BoxCard.jsx') }, bundle: true, outdir: cardDir, entryNames: '[name]', assetNames: 'assets/[name]-[hash]', format: 'iife', jsx: 'automatic', target: 'chrome148', loader: { '.css': 'css', '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
fs.copyFileSync(path.join(root, 'src/renderer/box-card/box-card.html'), path.join(cardDir, 'box-card.html'));

const VIEWS = require('../src/main/browser/views.cjs');
const STYLE = require('../src/shared/annotation-style.cjs');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 200) {
  for (let i = 0; i < tries; i += 1) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(50); }
  throw new Error(`Timed out: ${label}`);
}

// Every view an offscreen window of its own (an offscreen WebContentsView cannot be made; these behave as one for views.cjs)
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
  const steps = [];
  const told = [];
  let style = STYLE.PRESETS[0].style; // Paper: Caveat, blue marker
  const ink = new Map(); // url → marks
  const listOf = (url) => { if (!ink.has(url)) ink.set(url, []); return ink.get(url); };
  const pageMarks = {
    list: async (url) => listOf(url).map((m) => JSON.parse(JSON.stringify(m))),
    add: async (url, mark) => { listOf(url).push(JSON.parse(JSON.stringify(mark))); return true; },
    update: async (url, id, patch) => {
      const m = listOf(url).find((x) => x.id === id);
      if (!m) return null;
      const { deleteAsk, ...rest } = patch;
      Object.assign(m, rest);
      if (deleteAsk && m.asks) m.asks = m.asks.map((a) => (a.id === deleteAsk ? { ...a, deleted: true } : a));
      return JSON.parse(JSON.stringify(m));
    },
    remove: async (url, id) => { const list = listOf(url), i = list.findIndex((x) => x.id === id); return i < 0 ? null : { mark: list.splice(i, 1)[0], index: i, crops: [] }; },
    restore: async (url, removed) => { listOf(url).splice(removed.index, 0, removed.mark); return true; },
    style: async () => style,
  };
  try {
    protocol.handle('engelbart', (request) => {
      const name = new URL(request.url).pathname.replace(/^\/+/, '');
      return net.fetch(pathToFileURL(path.join(cardDir, name)).href);
    });
    const fakeWin = { isDestroyed: () => false, webContents: { getZoomFactor: () => 1, focus() {} }, contentView: { addChildView() {}, removeChildView() {} } };
    let n = 0;
    const views = VIEWS.createBrowserViews({
      electron: { WebContentsView: OffscreenView, session, Menu: { buildFromTemplate: () => ({ popup() {} }) }, clipboard: { writeText: (t) => told.push(['clipboard', t]) }, dialog: {}, shell: { openExternal: async () => {} } },
      getWindow: () => fakeWin, send: (channel, payload) => told.push([channel, payload]), appName: 'Engelbart', fileRoot: () => fixtures,
      partition: `probe-web-notes-${process.pid}`, pageMarks, newId: () => `m-${(n += 1)}`,
      // the @ menu's rows (2026-11-11): a stand-in library
      mention: async (query) => [{ id: 'row-evergreen', name: 'Evergreen notes', type: 'page' }, { id: 'row-memex', name: 'As We May Think', type: 'pdf' }].filter((row) => row.name.toLowerCase().includes(String(query).toLowerCase())),
    });

    let shotN = 0;
    const shot = async (wc, name, found = {}) => {
      await pause(350);
      const img = await wc.capturePage();
      const file = path.join(out, `${String((shotN += 1)).padStart(2, '0')}-${name}.png`);
      fs.writeFileSync(file, img.toPNG());
      steps.push({ step: name, shot: path.basename(file), ...found });
      return file;
    };

    /** Tab `id` on fixture `file`, shown at 1200 × 800, loaded, with focus emulated (an offscreen window has none). */
    const openPage = async (id, file, width = 1200) => {
      const url = pathToFileURL(path.join(fixtures, file)).href;
      views.open(id, url);
      views.show(id, { x: 0, y: 0, width, height: 800 });
      const view = windows.find((w) => w.webContents.getURL() === url) || windows.at(-1);
      const wc = view.webContents;
      await until(() => !wc.isLoading() && wc.getURL() === url, `${file} loaded`);
      wc.on('console-message', (e) => { if (/error|warn/i.test(String(e.level))) console.log('[page]', e.message); });
      try { wc.debugger.attach('1.3'); await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* attached */ }
      await pause(700);
      return { url, wc };
    };
    const js = (wc, code) => wc.executeJavaScript(code, true);
    // where words are in the viewport: the box of their first and last character
    const wordsAt = (wc, words) => js(wc, `(() => {
      const want = ${JSON.stringify(words)};
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(want);
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(node, at); r.setEnd(node, at + 1); const a = r.getClientRects()[0];
        r.setStart(node, at + want.length - 1); r.setEnd(node, at + want.length); const rects = r.getClientRects(); const b = rects[rects.length - 1];
        return { x0: Math.round(a.left + 1), y0: Math.round(a.top + a.height / 2), x1: Math.round(b.right - 1), y1: Math.round(b.top + b.height / 2) };
      }
      return null;
    })()`);
    const select = async (wc, words) => {
      // in the middle of the view first: a drag near its edge scrolls the page and takes more than was meant
      await js(wc, `(() => { const want = ${JSON.stringify(words)}; const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(want)) { node.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' }); return true; } return false; })()`);
      await pause(250);
      const at = await wordsAt(wc, words);
      if (!at) throw new Error(`not on the page: ${words}`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x0, y: at.y0, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 10; i += 1) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x0 + ((at.x1 - at.x0) * i) / 10), y: Math.round(at.y0 + ((at.y1 - at.y0) * i) / 10), button: 'left' }); await pause(16); }
      wc.sendInputEvent({ type: 'mouseUp', x: at.x1, y: at.y1, button: 'left', clickCount: 1 });
      await pause(200);
      return at;
    };
    const keyName = (ch) => (ch === ' ' ? 'Space' : ch === '\n' ? 'Enter' : ch);
    const type = async (wc, text) => { for (const ch of text) { wc.sendInputEvent({ type: 'keyDown', keyCode: keyName(ch) }); if (ch !== '\n') wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: keyName(ch) }); await pause(15); } await pause(150); };
    const press = async (wc, keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode === 'Enter' && !modifiers.length) wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await pause(250); };
    const click = async (wc, x, y) => { wc.sendInputEvent({ type: 'mouseMove', x, y }); wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await pause(30); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await pause(200); };
    const drag = async (wc, from, to) => {
      wc.sendInputEvent({ type: 'mouseMove', x: from.x, y: from.y });
      wc.sendInputEvent({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 12; i += 1) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / 12), y: Math.round(from.y + ((to.y - from.y) * i) / 12), button: 'left' }); await pause(16); }
      wc.sendInputEvent({ type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 });
      await pause(300);
    };
    const hostThere = (wc) => js(wc, '!!document.querySelector("html > engelbart-ink")');

    /* ------------------------------------------------------------------------------------------ the light page */
    const lightUrl = pathToFileURL(path.join(fixtures, 'light.html')).href;
    // marks kept before: one from before styles with a note, one in Paper with a note and an answer, one in Academic
    // moved by hand and widened
    ink.set(lightUrl, [
      { id: 'old-1', quote: { exact: 'a pioneer in the field of human–computer interaction', prefix: 'inventor, and ', suffix: ', best known' }, note: 'an old note, **from before** `styles`', at: '2026-10-01T00:00:00.000Z' },
      { id: 'paper-1', quote: { exact: 'He graduated from Portland\'s Franklin High School in 1942', prefix: '', suffix: '' }, note: '@bart why Oregon State?', asks: [{ id: 'k0', question: 'why Oregon State?', answer: 'It was **close to home** and strong in electrical engineering, which he went on to study.' }], style: STYLE.PRESETS[0].style, at: '2026-11-01T00:00:00.000Z' },
      { id: 'acad-1', quote: { exact: 'augmenting human intellect', prefix: '', suffix: '' }, note: 'the 1962 report: read it', style: STYLE.PRESETS[1].style, pos: { x: 640, y: -20 }, w: 300, at: '2026-11-02T00:00:00.000Z' },
    ]);
    const light = await openPage('a', 'light.html');
    await until(() => hostThere(light.wc), 'the notes drawn');
    await shot(light.wc, 'light-existing-marks', { host: await hostThere(light.wc) });

    // a selection is just a selection: no card
    await select(light.wc, 'he demonstrated the oNLine System');
    await shot(light.wc, 'light-selection-no-card', { selection: await js(light.wc, 'String(document.getSelection())'), viewsShown: windows.filter((w) => w.isVisible()).length });
    // typing keeps it and starts its note where it will live
    await type(light.wc, 'the demo that started it all');
    await shot(light.wc, 'light-typing-new-note', { kept: listOf(lightUrl).map((m) => [m.id, m.note, m.style && m.style.font]) });
    // a click elsewhere leaves the note, kept
    await click(light.wc, 60, 760);
    await pause(400);
    const typed = listOf(lightUrl).find((m) => m.quote.exact.includes('oNLine'));
    await shot(light.wc, 'light-note-left', { kept: typed && { id: typed.id, note: typed.note, style: typed.style } });

    // Enter keeps a selection as a highlight, no note
    await select(light.wc, 'the National Medal of Technology');
    await press(light.wc, 'Enter');
    await pause(300);
    const plain = listOf(lightUrl).find((m) => m.quote.exact.includes('National Medal'));
    await shot(light.wc, 'light-enter-keeps-highlight', { kept: plain && { id: plain.id, note: plain.note, style: plain.style } });

    // hover a note: its container and handles; then move it by its handle and widen it by the other
    const noteBox = async (id) => {
      // the page's own view of where the note is: the host is at the document's origin, so ask the page for the highlight's
      // passage and look a little right of its column; find the note by hit-testing for the host
      return js(light.wc, `(() => {
        const host = document.querySelector('html > engelbart-ink');
        if (!host) return null;
        for (let y = 0; y < innerHeight; y += 6) for (let x = innerWidth - 20; x > 0; x -= 10) { if (document.elementFromPoint(x, y) === host) return { x, y }; }
        return null;
      })()`);
    };
    const anyNote = await noteBox();
    steps.push({ step: 'a note found by hit test', at: anyNote });
    const typedRange = await wordsAt(light.wc, 'he demonstrated the oNLine System');
    // the new note sits right of the column, level with its passage's first line
    const right = { x: 960, y: typedRange.y0 };
    light.wc.sendInputEvent({ type: 'mouseMove', x: right.x, y: right.y + 4 });
    await pause(200);
    await shot(light.wc, 'light-hover-handles', { hit: await js(light.wc, `document.elementFromPoint(${right.x}, ${right.y + 4}) && document.elementFromPoint(${right.x}, ${right.y + 4}).tagName`) });
    // the handles: the note's lower corners. Found by scanning for where the host is, below the passage's line
    const corners = await js(light.wc, `(() => {
      const host = document.querySelector('html > engelbart-ink'); let minX = 1e9, maxX = -1, maxY = -1;
      for (let y = ${typedRange.y0 - 20}; y < ${typedRange.y0 + 200}; y += 2) for (let x = 860; x < innerWidth; x += 2) if (document.elementFromPoint(x, y) === host) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
      return maxY < 0 ? null : { minX, maxX, maxY };
    })()`);
    steps.push({ step: 'the hovered note\'s extent (host under the pointer)', corners });
    if (corners) {
      // the move handle's centre is at the note's lower left corner, 11px out: drag it 60 left and 80 down
      const move = { x: corners.minX + 11, y: corners.maxY - 11 };
      await drag(light.wc, move, { x: move.x - 60, y: move.y + 80 });
      await pause(300);
      const moved = listOf(lightUrl).find((m) => m.id === typed.id);
      await shot(light.wc, 'light-moved-by-handle', { pos: moved && moved.pos });
      // and widen it by its lower right handle: pointed at first (the handles show only then), found where the host is at
      // the right end of the row its handles are on
      const left = corners.minX - 60, bottom = corners.maxY + 80;
      light.wc.sendInputEvent({ type: 'mouseMove', x: left + 40, y: bottom - 30 });
      await pause(200);
      const gripRight = await js(light.wc, `(() => { const host = document.querySelector('html > engelbart-ink'); for (let x = innerWidth - 1; x > ${left}; x -= 1) if (document.elementFromPoint(x, ${bottom - 11}) === host) return x; return null; })()`);
      const corners2 = { left, bottom, gripRight };
      if (gripRight) await drag(light.wc, { x: gripRight - 10, y: bottom - 11 }, { x: gripRight - 10 - 90, y: bottom - 11 });
      const widened = listOf(lightUrl).find((m) => m.id === typed.id);
      await shot(light.wc, 'light-widened-by-handle', { w: widened && widened.w, pos: widened && widened.pos, before: corners2 });
    }

    // @bart: a new note that asks on Enter; Bart at work (the wave), then the answer folded to one line
    await select(light.wc, 'the Bootstrap Institute');
    await type(light.wc, '@bart what was it for?');
    await pause(150);
    await shot(light.wc, 'light-typing-bart-blue'); // @bart blue while it is typed, before Enter
    await press(light.wc, 'Enter');
    await until(() => told.some(([c]) => c === 'browser:box-ask'), 'the ask sent');
    const asked = told.find(([c]) => c === 'browser:box-ask')[1];
    steps.push({ step: 'asked', asked: { markId: asked.markId, question: asked.question, note: asked.note, quote: asked.quote, pageText: asked.pageText.length } });
    views.setBoxAsks([{ askId: 'run-1', markId: asked.markId, question: asked.question, activity: 'Reading the page' }]);
    await pause(400);
    await shot(light.wc, 'light-bart-working-wave');
    const boot = listOf(lightUrl).find((m) => m.id === asked.markId);
    boot.asks = [{ id: 'run-1', question: asked.question, answer: 'To promote **collective intelligence**: the improvement of improvement, as Engelbart put it [Bootstrap](https://example.com/bootstrap).\nIt ran workshops with companies and universities.' }];
    views.setBoxAsks([]);
    await pause(600);
    await shot(light.wc, 'light-answer-folded');

    // a click on the folded line opens the popup with the whole exchange
    const fold = await js(light.wc, `(() => {
      const host = document.querySelector('html > engelbart-ink');
      const p = ${JSON.stringify(await wordsAt(light.wc, 'the Bootstrap Institute'))};
      for (let y = p.y0 + 20; y < p.y0 + 140; y += 2) for (let x = 860; x < 1180; x += 4) if (document.elementFromPoint(x, y) === host) return { x: x + 30, y };
      return null;
    })()`);
    steps.push({ step: 'the folded line, about', at: fold });
    if (fold) {
      // the fold is the note's last line: click a few px above its bottom
      const card = await (async () => {
        for (const dy of [44, 38, 32, 26, 50]) {
          await click(light.wc, fold.x, fold.y + dy);
          await pause(400);
          const view = windows.find((w) => w.webContents.getURL().startsWith('engelbart://'));
          if (view && told.length && view.webContents.getURL()) { const box = told.length; if (box) return view; }
        }
        return null;
      })();
      const cardWin = windows.find((w) => w.webContents.getURL().startsWith('engelbart://'));
      if (cardWin) {
        await until(() => cardWin.webContents.executeJavaScript('!!document.querySelector("[data-thread]")'), 'the popup drawn', 80).catch(() => null);
        await pause(500);
        const popup = await cardWin.webContents.executeJavaScript(`(() => { const t = document.querySelector('[data-thread]'); if (!t) return null; const a = t.querySelector('[data-ask-body]'); const acts = t.querySelector('[data-acts]'); return { font: a && getComputedStyle(a.parentElement).fontFamily, acts: acts && getComputedStyle(acts).opacity, w: t.offsetWidth, h: t.offsetHeight }; })()`);
        await shot(cardWin.webContents, 'popup-thread', { popup, bounds: cardWin.getContentBounds() });
        // pointed at: its actions show
        const askAt = await cardWin.webContents.executeJavaScript(`(() => { const a = document.querySelector('[data-thread-ask]'); if (!a) return null; const r = a.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 10) }; })()`);
        if (askAt) { cardWin.webContents.sendInputEvent({ type: 'mouseMove', x: askAt.x, y: askAt.y }); await pause(300); }
        await shot(cardWin.webContents, 'popup-thread-hover', { acts: await cardWin.webContents.executeJavaScript('getComputedStyle(document.querySelector("[data-acts]")).opacity').catch(() => null) });
        cardWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        cardWin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        await pause(200);
      } else steps.push({ step: 'popup', skipped: 'no card view was made', card: !!card });
    }

    // a click on a highlight's text puts it in focus; Backspace removes it
    const medal = await wordsAt(light.wc, 'the National Medal of Technology');
    await click(light.wc, Math.round((medal.x0 + medal.x1) / 2), medal.y0);
    await shot(light.wc, 'light-highlight-in-focus');
    await press(light.wc, 'Backspace');
    await pause(300);
    await shot(light.wc, 'light-highlight-removed', { left: listOf(lightUrl).some((m) => m.quote.exact.includes('National Medal')) });

    // a guide's sections, lighter
    views.sections('a', [{ label: 'Early life', find: 'Engelbart was born in Portland', to: 'Career' }, { label: 'Later', find: 'After SRI, Engelbart founded' }]);
    await pause(300);
    await js(light.wc, 'window.scrollTo(0, 0)');
    await shot(light.wc, 'light-sections');
    // a style changed for the source: the next mark is drawn in it, the ones before keep theirs
    style = STYLE.PRESETS[2].style; // Light: sans, grey, yellow underline
    await views.styleChanged();
    await pause(200);
    await select(light.wc, 'promote his ideas about collective intelligence');
    await type(light.wc, 'in the Light style');
    await click(light.wc, 60, 760);
    await shot(light.wc, 'light-new-style-next-mark', { kept: listOf(lightUrl).filter((m) => m.style).map((m) => [m.id, m.style.font, m.style.highlightStyle]) });
    style = STYLE.PRESETS[0].style;
    await views.styleChanged();

    /* ------------------------------------------------------------------------------------------- the dark page */
    const darkUrl = pathToFileURL(path.join(fixtures, 'dark.html')).href;
    ink.set(darkUrl, [
      { id: 'd-1', quote: { exact: 'He graduated from Portland\'s Franklin High School in 1942', prefix: '', suffix: '' }, note: 'white ink on a dark page', style: STYLE.PRESETS[0].style, at: '2026-11-01T00:00:00.000Z' },
      { id: 'd-2', quote: { exact: 'augmenting human intellect', prefix: '', suffix: '' }, note: 'academic, yellow band', style: STYLE.PRESETS[1].style, at: '2026-11-01T00:00:00.000Z' },
      { id: 'd-3', quote: { exact: 'the Turing Award in 1997', prefix: '', suffix: '' }, note: 'from before styles', at: '2026-10-01T00:00:00.000Z' },
    ]);
    const dark = await openPage('b', 'dark.html');
    await until(() => hostThere(dark.wc), 'dark notes');
    await shot(dark.wc, 'dark-existing-marks');
    await select(dark.wc, 'the computer mouse, word processing');
    await type(dark.wc, 'typed on the dark page');
    await click(dark.wc, 60, 760);
    await shot(dark.wc, 'dark-new-note');
    // the page turns light (a class on html): the ink follows
    await js(dark.wc, 'document.documentElement.className = "light"');
    await pause(600);
    await shot(dark.wc, 'dark-page-turned-light');

    /* ------------------------------------------------------------------------------------- a strict CSP page */
    const cspUrl = pathToFileURL(path.join(fixtures, 'csp.html')).href;
    const csp = await openPage('c', 'csp.html');
    await js(csp.wc, 'window.__violations = []; document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective + " " + e.blockedURI)); true').catch(() => null);
    await select(csp.wc, 'the computer mouse, word processing');
    await type(csp.wc, 'Caveat under a strict CSP');
    await click(csp.wc, 60, 760);
    await pause(800);
    const fonts = await js(csp.wc, '[...document.fonts].map((f) => f.family + " " + f.status)');
    const violations = await js(csp.wc, 'window.__violations').catch(() => 'unreadable (script-src none)');
    await shot(csp.wc, 'csp-note-in-caveat', { fonts, violations, check: await js(csp.wc, 'document.fonts.check("500 24px \\"Engelbart Caveat\\"")'), kept: listOf(cspUrl).map((m) => m.note) });

    /* ------------------------------------------------------------------------------- a page with no margins */
    const narrowUrl = pathToFileURL(path.join(fixtures, 'narrow.html')).href;
    ink.set(narrowUrl, [
      { id: 'n-1', quote: { exact: 'He graduated from Portland\'s Franklin High School in 1942', prefix: '', suffix: '' }, note: 'no margin here: under the passage, on the page\'s own white', style: STYLE.PRESETS[0].style, at: '2026-11-01T00:00:00.000Z' },
      { id: 'n-2', quote: { exact: 'a member of Sigma Phi Epsilon', prefix: '', suffix: '' }, note: 'a second one close by: spaced below the first', style: STYLE.PRESETS[1].style, at: '2026-11-01T00:00:00.000Z' },
    ]);
    const narrow = await openPage('d', 'narrow.html', 760);
    await until(() => hostThere(narrow.wc), 'narrow notes');
    await shot(narrow.wc, 'narrow-notes-under-passage');

    // the @ menu in a note (2026-11-11): typed after a selection, the library's rows under the note; Enter picks and never asks
    await js(light.wc, 'window.scrollTo(0, 0)');
    await pause(200);
    await select(light.wc, 'Carl Louis Engelbart');
    await type(light.wc, 'see @ever');
    await pause(400);
    await shot(light.wc, 'light-mention-menu');
    const asksBefore = told.filter(([c]) => c === 'browser:box-ask').length;
    await press(light.wc, 'Enter');
    await pause(300);
    await press(light.wc, 'Escape');
    await pause(400);
    const mentioned = listOf(lightUrl).find((m) => /lib:row-evergreen/.test(String(m.note || '')));
    await shot(light.wc, 'light-mention-picked', { note: mentioned && mentioned.note, asked: told.filter(([c]) => c === 'browser:box-ask').length - asksBefore });
    // at a note's start the menu offers the agents a note may ask: Bart and Create (not Brainstorm or Discover)
    await select(light.wc, 'three children');
    await type(light.wc, '@');
    await pause(400);
    await shot(light.wc, 'light-mention-presets');
    await press(light.wc, 'Escape');
    await press(light.wc, 'Backspace');
    await press(light.wc, 'Escape');
    await pause(300);
    // a note with no passage (2026-11-11): a click on an empty place, then typing
    await click(light.wc, 120, 420);
    await pause(250);
    await shot(light.wc, 'light-spot-caret');
    await type(light.wc, 'a thought with no passage');
    await pause(400);
    await press(light.wc, 'Escape');
    await pause(500);
    const free = listOf(lightUrl).find((m) => m.spot);
    await shot(light.wc, 'light-free-note', { kept: free && { spot: free.spot, note: free.note, quote: free.quote || null } });
    // a note with no passage asks too (2026-11-12): `@` there offers Bart and Create, and Enter after @bart asks about the page
    const spotAsks = told.filter(([c]) => c === 'browser:box-ask').length;
    await click(light.wc, 950, 150); // the empty margin right of the text
    await pause(250);
    await type(light.wc, '@');
    await pause(500);
    await shot(light.wc, 'light-spot-mention');
    await type(light.wc, 'bart what is this page about');
    await pause(300);
    await press(light.wc, 'Enter');
    await until(() => told.filter(([c]) => c === 'browser:box-ask').length > spotAsks, 'the note with no passage asked').catch(() => null);
    const spotAsk = told.filter(([c]) => c === 'browser:box-ask').slice(spotAsks).pop();
    await shot(light.wc, 'light-spot-asked', { asked: spotAsk ? { question: spotAsk[1].question, note: spotAsk[1].note, agent: spotAsk[1].agent, quote: spotAsk[1].quote, pageText: spotAsk[1].pageText.length, pageTextStart: spotAsk[1].pageText.slice(0, 80) } : null });
    // a checkbox in a note
    ink.set(lightUrl, listOf(lightUrl).map((m) => (m.id === 'old-1' ? { ...m, note: 'todo\n- [] Ask Ada\n- [x] done' } : m)));
    // zoom (2026-11-11): the menu's command, the page's own keys, and a pinch (Ctrl + the wheel); the notes follow
    const zoomOf = () => Math.round(light.wc.getZoomFactor() * 1000) / 1000;
    views.command('a', 'zoom-in'); views.command('a', 'zoom-in');
    await pause(500);
    const byCommand = zoomOf();
    await js(light.wc, 'window.scrollTo(0, 0)');
    await pause(300);
    await shot(light.wc, 'light-zoomed-in', { zoom: byCommand });
    light.wc.sendInputEvent({ type: 'keyDown', keyCode: '-', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    light.wc.sendInputEvent({ type: 'keyUp', keyCode: '-', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    await pause(400);
    const byKey = zoomOf();
    light.wc.sendInputEvent({ type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: 30, modifiers: ['control'] });
    await pause(500);
    const byPinch = zoomOf();
    views.command('a', 'zoom-reset');
    await pause(300);
    steps.push({ step: 'zoom', byCommand, byKey, byPinch, reset: zoomOf() });
    console.log(JSON.stringify(steps, null, 1));
    fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify({ steps, told: told.map(([c, p]) => [c, c === 'clipboard' ? p : p && { ...p, pageText: p.pageText ? `${String(p.pageText).length} chars` : undefined }]), ink: Object.fromEntries(ink) }, null, 1));
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    console.log(JSON.stringify(steps, null, 1));
    process.exitCode = 1;
  } finally {
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    app.quit();
  }
});
