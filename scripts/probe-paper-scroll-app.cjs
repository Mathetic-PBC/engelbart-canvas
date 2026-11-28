'use strict';

// node scripts/build.mjs && npx electron scripts/probe-paper-scroll-app.cjs <pdf> [--marks N] [--trace out.json] [--size 1440x900]
// probe-paper-scroll in the whole app (2026-11-22, Hudson: "find a way to get rid of scrolling lag on PDFs, for example large
// PDFs like Augmenting the Human Intellect"): the viewer alone scrolled smoothly, so here it is where he reads, on the
// Stage of a project, everything else of the app around it. Disposable data (as smoke-capture-highlights runs it): the
// pdf is added to a fresh library with N marks (default 28 over 11 pages, as many as his own copy of Engelbart's report
// has), opened from the capture bar onto the Stage, and scrolled with trackpad-like wheel events at a reading pace, as a
// flick and back up. The window is never shown: a capturer keeps its hidden page drawing at 60 frames a second
// (incrementCapturerCount). Reports the frames (gaps between animation frames), long tasks, and with --trace the
// renderer main thread's busy time, hit tests, animation-frame callbacks and lifecycle.
const { app, BrowserWindow, contentTracing } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-scroll-probe-')));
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
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
require('../src/main/index.cjs');

const argv = process.argv.slice(2);
const opt = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
const pdfPath = path.resolve(argv.find((a) => a.endsWith('.pdf')));
const markCount = Number(opt('--marks', 28));
const traceOut = opt('--trace', null);
const profileOut = opt('--profile', null); // a CPU profile of the scrolls; the 30 functions with the most self time are printed
const size = String(opt('--size', '1440x900')).split('x').map(Number);
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 600) {
  for (let i = 0; i < tries; i++) { let r = null; try { r = await fn(); } catch { /* not yet */ } if (r) return r; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);

// `count` marks over pages spread through the paper, 2 or 3 a page, about half with a note, as a reader's would be.
function marksFor(pages, count) {
  const out = {}, onPages = Math.max(1, Math.round(count / 2.5)), step = Math.max(1, Math.floor(pages / onPages));
  let made = 0;
  for (let n = 2; n <= pages && made < count; n += step) {
    const list = [];
    for (let i = 0; i < 3 && made < count; i += 1, made += 1) {
      const y = 0.2 + i * 0.25;
      list.push({ id: `m${n}-${i}`, rects: [{ x: 0.12, y, w: 0.6, h: 0.014 }, { x: 0.12, y: y + 0.018, w: 0.4, h: 0.014 }], side: 'left', y, note: i % 2 ? null : `a note on page ${n}, long enough to wrap onto a second line of the margin`, text: 'passage' });
    }
    out[n] = list;
  }
  return out;
}

function traceMain(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')), ev = Array.isArray(raw) ? raw : raw.traceEvents;
  const main = new Set();
  for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name' && e.args.name === 'CrRendererMain') main.add(`${e.pid}:${e.tid}`);
  // the app window's renderer: the main thread with the most hit tests
  const hits = new Map();
  for (const e of ev) if (e.ph === 'X' && e.name === 'HitTest' && main.has(`${e.pid}:${e.tid}`)) hits.set(`${e.pid}:${e.tid}`, (hits.get(`${e.pid}:${e.tid}`) || 0) + 1);
  const mine = [...hits.entries()].sort((a, b) => b[1] - a[1])[0];
  const key = mine ? mine[0] : [...main][0];
  const xs = ev.filter((e) => e.ph === 'X' && e.dur && `${e.pid}:${e.tid}` === key).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const out = { busyMs: 0, tasksOver16: 0, tasksOver33: 0, longest: [] }, stat = {};
  let end = -1;
  for (const e of xs) {
    if (e.ts >= end) { const d = e.dur / 1000; out.busyMs += d; if (d > 16.7) out.tasksOver16 += 1; if (d > 33.4) out.tasksOver33 += 1; out.longest.push(d); end = e.ts + e.dur; }
    for (const name of ['HitTest', 'FireAnimationFrame', 'WebFrameWidgetImpl::UpdateLifecycle', 'UpdateLayoutTree', 'Layout', 'Paint', 'PrePaint', 'Layerize', 'ProxyMain::BeginMainFrame', 'EventDispatch', 'FunctionCall']) {
      if (e.name !== name) continue;
      const c = stat[name] || (stat[name] = { n: 0, ms: 0, max: 0 });
      c.n += 1; c.ms += e.dur / 1000; c.max = Math.max(c.max, e.dur / 1000);
    }
  }
  out.busyMs = Math.round(out.busyMs);
  out.longest = out.longest.sort((a, b) => b - a).slice(0, 8).map((d) => Math.round(d * 10) / 10);
  for (const [k, c] of Object.entries(stat)) out[k] = `n=${c.n} total=${Math.round(c.ms)}ms mean=${(c.ms / c.n).toFixed(2)} max=${c.max.toFixed(1)}`;
  return out;
}

// The functions with the most self time in a CPU profile, and the app's own functions with the most total time.
function selfTime(profile) {
  const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n])), dt = profile.timeDeltas || [];
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const total = new Map();
  for (let i = 0; i < profile.samples.length; i += 1) {
    const ms = (dt[i] || 0) / 1000;
    const label = (node) => { const cf = node.callFrame; return `${cf.functionName || '(anon)'} ${path.basename(cf.url || '')}:${cf.lineNumber + 1}`; };
    let node = byId.get(profile.samples[i]);
    self.set(label(node), (self.get(label(node)) || 0) + ms);
    const seen = new Set();
    for (; node; node = byId.get(parent.get(node.id))) { const k = label(node); if (seen.has(k)) continue; seen.add(k); total.set(k, (total.get(k) || 0) + ms); }
  }
  const fmt = ([k, ms]) => `${Math.round(ms).toString().padStart(6)} ms  ${k}`;
  return { self: [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(fmt), total: [...total.entries()].filter(([k]) => !/^\(|^\(anon\) :0/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 40).map(fmt) };
}

const MONITOR = `(() => {
  const m = window.mon = { frames: [], tasks: [], on: false, last: 0 };
  const tick = (now) => { if (m.on && m.last) m.frames.push(now - m.last); m.last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => { if (m.on) for (const e of list.getEntries()) m.tasks.push(e.duration); }).observe({ entryTypes: ['longtask'] });
  window.monStart = () => { m.frames = []; m.tasks = []; m.last = 0; m.on = true; };
  window.monStop = () => {
    m.on = false;
    const f = m.frames.slice().sort((a, b) => a - b), q = (x) => (f.length ? Math.round(f[Math.min(f.length - 1, Math.floor(x * f.length))] * 10) / 10 : 0);
    return { frames: f.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.round(f[f.length - 1] || 0), over20: f.filter((x) => x > 20).length, over33: f.filter((x) => x > 33.4).length, over50: f.filter((x) => x > 50).length,
      longTasks: m.tasks.length, longTaskMs: Math.round(m.tasks.reduce((a, b) => a + b, 0)), biggestTask: Math.round(Math.max(0, ...m.tasks)) };
  };
})()`;

app.whenReady().then(async () => {
  const results = { pdf: path.basename(pdfPath), marks: markCount, size: size.join('x') };
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    if (win.isVisible()) throw new Error('probe runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: size[0], height: size[1] });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")'), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Scroll probe', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")'), 'the project screen');
    const pages = Number(require('node:child_process').execFileSync('pdfinfo', [pdfPath]).toString().match(/Pages:\s+(\d+)/)[1]);
    const b64 = fs.readFileSync(pdfPath).toString('base64');
    const row = await js(wc, `(() => { const s = atob(${JSON.stringify(b64)}); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) a[i] = s.charCodeAt(i); return window.engelbartAPI.addLibraryFile(a, { mime: 'application/pdf', name: 'Augmenting Human Intellect.pdf' }); })()`);
    if (markCount) await js(wc, `window.engelbartAPI.writeAnnotations(${JSON.stringify(row.id)}, ${JSON.stringify(marksFor(pages, markCount))})`);
    wc.send('engelbart:library-changed', {});
    await js(wc, 'window.engelbartAPI.openCapture()');
    const bar = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    await until(() => js(bar.webContents, '!!window.captureAPI'), 'the bar');
    const opened = await js(bar.webContents, `window.captureAPI.open(${JSON.stringify(row.id)})`);
    if (!opened || !opened.ok) throw new Error('open: ' + JSON.stringify(opened));
    await js(bar.webContents, 'window.captureAPI.close()');
    const t0 = Date.now();
    await until(() => js(wc, '!!document.querySelector("[data-pdf] canvas")'), 'the first page drawn', 1200);
    results.firstDrawnMs = Date.now() - t0;
    await pause(2000);
    await js(wc, MONITOR);
    const where = await js(wc, '(() => { const r = document.querySelector("[data-pdf]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) }; })()');
    results.pane = `${where.w}x${where.h}`;
    // What measuring a text layer's words costs here: the fonts the document has, the families the layers' words are
    // set in, and 500 font settings + measures on a canvas in the page, as pdf.js's TextLayer makes them.
    results.fonts = await js(wc, `(() => {
      const fams = {}; for (const sp of document.querySelectorAll('[data-pdf] .pdf-text span')) { const f = sp.style.fontFamily; fams[f] = (fams[f] || 0) + 1; }
      const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;width:0;height:0;display:none'; document.body.append(c);
      const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
      const t0 = performance.now(); let w = 0;
      for (let i = 0; i < 500; i += 1) { ctx.font = (10 + (i % 37) * 0.37).toFixed(2) + 'px sans-serif'; w += ctx.measureText('augmentation' + i).width; }
      const ms = performance.now() - t0; c.remove();
      return { faces: document.fonts.size, families: fams, measure500Ms: Math.round(ms) };
    })()`);
    if (traceOut) await contentTracing.startRecording({ included_categories: ['benchmark', 'cc', 'viz', 'gpu', 'blink', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'v8.execute', 'rail', 'renderer.scheduler'] });
    if (profileOut) { wc.debugger.attach('1.3'); await wc.debugger.sendCommand('Profiler.enable'); await wc.debugger.sendCommand('Profiler.setSamplingInterval', { interval: 200 }); await wc.debugger.sendCommand('Profiler.start'); }
    const wheel = (dy) => wc.sendInputEvent({ type: 'mouseWheel', x: where.x, y: where.y, deltaX: 0, deltaY: dy, wheelTicksX: 0, wheelTicksY: 0, hasPreciseScrollingDeltas: true, canScroll: true });
    const top = () => js(wc, 'Math.round(document.querySelector("[data-pdf]").scrollTop)');
    async function phase(label, events, dy, gap) {
      const before = await top();
      await js(wc, 'window.monStart()');
      for (let i = 0; i < events; i += 1) { wheel(dy); await pause(gap); }
      await pause(300);
      results[label] = { px: (await top()) - before, ...(await js(wc, 'window.monStop()')) };
    }
    await phase('steady', 600, -30, 16);
    await pause(1500);
    await phase('flick', 200, -120, 16);
    await pause(1500);
    await phase('steadyUp', 400, 30, 16);
    if (traceOut) { await contentTracing.stopRecording(traceOut); results.mainThread = traceMain(traceOut); }
    if (profileOut) {
      const { profile } = await wc.debugger.sendCommand('Profiler.stop');
      fs.writeFileSync(profileOut, JSON.stringify(profile));
      results.profileTop = selfTime(profile);
    }
    // After the scrolls: the words of the text layers made, measured again as TextLayer measures them (a font set for
    // each size, then measureText), per span.
    results.remeasure = await js(wc, `(() => {
      const spans = [...document.querySelectorAll('[data-pdf] .pdf-text span')].filter((s) => s.textContent.length > 1);
      const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;display:none'; document.body.append(c);
      const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
      const t0 = performance.now(); let last = '';
      for (const sp of spans) { const f = (parseFloat(sp.style.getPropertyValue('--font-height')) * 1.5).toFixed(3) + 'px ' + sp.style.fontFamily; if (f !== last) { ctx.font = f; last = f; } ctx.measureText(sp.textContent); }
      const ms = performance.now() - t0; c.remove();
      return { layers: document.querySelectorAll('[data-pdf] .pdf-text .endOfContent').length, spans: spans.length, ms: Math.round(ms), usPerSpan: spans.length ? Math.round((ms * 1000) / spans.length) : 0 };
    })()`);
    console.log(JSON.stringify(results, null, 1));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), results }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
