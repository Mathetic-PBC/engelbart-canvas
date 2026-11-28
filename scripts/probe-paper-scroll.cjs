'use strict';

// npx electron scripts/probe-paper-scroll.cjs <pdf> [--no-marks] [--profile out.cpuprofile] [--wait-texts]
// Hudson, 2026-11-22: "find a way to get rid of scrolling lag on PDFs, for example large PDFs like Augmenting the Human
// Intellect, but keep everything else the same." What probe-paper-lag does for a pinch, for a long steady scroll: PaperView
// alone (bundled with esbuild), drawn offscreen at 60 frames a second in a window never shown, a few highlights and notes on
// every page (unless --no-marks), then trackpad-like wheel events down many pages, at a reading pace and as a fast flick.
// For each it reports the frames (the gaps between animation frames: p50/p95/max, how many took over 33 ms and 50 ms),
// the main thread's long tasks, the frames on which a page in view had no drawing yet, and what the viewer did meanwhile
// (calls and their own time, by wrapping its methods on the instance). --profile writes a CPU profile of the scrolls and
// prints the 25 functions with the most self time. --wait-texts scrolls only once every page's text is read. Nothing of the
// person's Engelbart is read or written.
const { app, BrowserWindow, contentTracing } = require('electron');
const { buildSync } = require('esbuild');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const argv = process.argv.slice(2);
const pdfArg = argv.find((a) => a.endsWith('.pdf'));
const profileAt = argv.indexOf('--profile');
const profileOut = profileAt >= 0 ? argv[profileAt + 1] : null;
const withMarks = !argv.includes('--no-marks');
const waitTexts = argv.includes('--wait-texts');
const opt = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
const dpr = Number(opt('--dpr', 1)); // the output's device scale factor (a Retina screen is 2)
const gpu = argv.includes('--gpu'); // composited on the GPU (a shared texture), as a shown window is, not in software
const size = String(opt('--size', '900x820')).split('x').map(Number);
const waitMs = Number(opt('--wait', 2000)); // how long after the first page is drawn the scrolls start
const injectCss = opt('--css', null); // an experiment: a rule added to the page before the scrolls
const traceOut = opt('--trace', null); // a Chromium trace of the scrolls: dropped frames, and the busiest work per thread
const pdfPath = path.resolve(pdfArg || path.join(__dirname, '..', 'fixtures', 'hypocompass.pdf'));
const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-scroll-'));
app.setPath('userData', path.join(scratch, 'electron'));

const bundle = buildSync({
  stdin: { resolveDir: root, loader: 'jsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import PaperView from './src/renderer/pdf/PaperView.jsx';
    window.mount = (bytes, marks) => {
      const ref = React.createRef();
      window.paper = ref;
      createRoot(document.getElementById('root')).render(
        <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
          <PaperView ref={ref} bytes={bytes} marks={marks} onMarksChange={() => {}} onOpenMention={() => {}} />
        </div>);
    };
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty', '.js': 'jsx' }, define: { 'process.env.NODE_ENV': '"production"' },
});
fs.writeFileSync(path.join(scratch, 'fixture.js'), bundle.outputFiles[0].text);
fs.copyFileSync(path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'), path.join(scratch, 'pdf.worker.min.mjs'));
for (const folder of ['standard_fonts', 'cmaps', 'wasm']) fs.cpSync(path.join(root, 'node_modules/pdfjs-dist', folder), path.join(scratch, folder), { recursive: true });
fs.copyFileSync(pdfPath, path.join(scratch, 'paper.pdf'));
fs.writeFileSync(path.join(scratch, 'fixture.html'), '<html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');

function marksFor(pages) {
  const out = {};
  for (let n = 1; n <= pages; n += 1) {
    const list = [];
    for (let i = 0; i < 4; i += 1) {
      const y = 0.18 + i * 0.28;
      list.push({ id: `m${n}-${i}`, rects: [{ x: 0.1, y, w: 0.36, h: 0.016 }, { x: 0.1, y: y + 0.02, w: 0.36, h: 0.016 }, { x: 0.1, y: y + 0.04, w: 0.2, h: 0.016 }], side: 'left', y, note: i % 2 ? `a note on page ${n}, the ${i}th, long enough to wrap onto a second line` : null, text: 'passage' });
    }
    list.push({ id: `f${n}`, rects: [], side: null, y: 0.6, note: 'a free note typed on the page', text: '', pos: { x: 0.55, y: 0.6 } });
    out[n] = list;
  }
  return out;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 1200) {
  for (let i = 0; i < tries; i += 1) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(50); }
  throw new Error(`Timed out: ${label}`);
}

// The page's side: frames, long tasks, blank pages in view, and the viewer's methods wrapped to count calls and time.
const MONITOR = `(() => {
  const m = window.mon = { frames: [], tasks: [], blank: 0, on: false, last: 0, calls: {} };
  const tick = (now) => {
    if (m.on) {
      if (m.last) m.frames.push(now - m.last);
      const p = window.paper.current, r = p && p.viewRange();
      if (r) for (let n = r.first; n <= r.last; n += 1) { const s = p.sheets[n]; if (s && !s.drawn) { m.blank += 1; break; } }
    }
    m.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => { if (m.on) for (const e of list.getEntries()) m.tasks.push(e.duration); }).observe({ entryTypes: ['longtask'] });
  const p = window.paper.current;
  const names = ['drawPage', 'drawText', 'readText', 'drawThumb', 'keepThumb', 'readGround', 'renderMarks', 'arrangePages', 'arrangeNear', 'syncBar', 'drawSoon', 'nextDraw', 'dropDrawing', 'viewRange', 'render', 'paintGuide', 'textBoxes', 'textsDone', 'onScroll'];
  for (const name of names) {
    const fn = p[name];
    if (typeof fn !== 'function') continue;
    p[name] = function (...args) {
      const t0 = performance.now();
      const out = fn.apply(this, args);
      if (m.on) { const c = m.calls[name] || (m.calls[name] = { n: 0, syncMs: 0 }); c.n += 1; c.syncMs += performance.now() - t0; }
      return out;
    };
  }
  // onScroll is bound in the constructor and already added as a listener: count scroll events separately.
  p.host.current.addEventListener('scroll', () => { if (m.on) { const c = m.calls.scrollEvent || (m.calls.scrollEvent = { n: 0, syncMs: 0 }); c.n += 1; } }, { passive: true });
  window.monStart = () => { m.frames = []; m.tasks = []; m.blank = 0; m.calls = {}; m.last = 0; m.on = true; };
  window.monStop = () => {
    m.on = false;
    const f = m.frames.slice().sort((a, b) => a - b), q = (x) => (f.length ? Math.round(f[Math.min(f.length - 1, Math.floor(x * f.length))] * 10) / 10 : 0);
    const calls = {};
    for (const [k, v] of Object.entries(m.calls)) calls[k] = { n: v.n, syncMs: Math.round(v.syncMs) };
    return { frames: f.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.round(f[f.length - 1] || 0), over20: f.filter((x) => x > 20).length, over33: f.filter((x) => x > 33.4).length, over50: f.filter((x) => x > 50).length,
      longTasks: m.tasks.length, longTaskMs: Math.round(m.tasks.reduce((a, b) => a + b, 0)), biggestTask: Math.round(Math.max(0, ...m.tasks)), blankFrames: m.blank, calls };
  };
})()`;

// The renderer's main thread in a trace: how busy it was, and the parts that grow with a scroll (hit tests for the wheel
// events, animation-frame callbacks, the rendering lifecycle), totals and the longest.
function traceMain(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')), ev = Array.isArray(raw) ? raw : raw.traceEvents;
  const main = new Set();
  for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name' && e.args.name === 'CrRendererMain') main.add(`${e.pid}:${e.tid}`);
  const xs = ev.filter((e) => e.ph === 'X' && e.dur && main.has(`${e.pid}:${e.tid}`)).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const out = { busyMs: 0, tasksOver16: 0, tasksOver33: 0 }, stat = {};
  let end = -1;
  for (const e of xs) {
    if (e.ts >= end) { const d = e.dur / 1000; out.busyMs += d; if (d > 16.7) out.tasksOver16 += 1; if (d > 33.4) out.tasksOver33 += 1; end = e.ts + e.dur; }
    for (const name of ['HitTest', 'FireAnimationFrame', 'WebFrameWidgetImpl::UpdateLifecycle', 'UpdateLayoutTree', 'Layout', 'Paint', 'PrePaint', 'Layerize', 'ProxyMain::BeginMainFrame', 'EventDispatch', 'FunctionCall']) {
      if (e.name !== name) continue;
      const c = stat[name] || (stat[name] = { n: 0, ms: 0, max: 0 });
      c.n += 1; c.ms += e.dur / 1000; c.max = Math.max(c.max, e.dur / 1000);
    }
  }
  out.busyMs = Math.round(out.busyMs);
  for (const [k, c] of Object.entries(stat)) out[k] = `n=${c.n} total=${Math.round(c.ms)}ms mean=${(c.ms / c.n).toFixed(2)} max=${c.max.toFixed(1)}`;
  return out;
}

function summarize(profile) {
  const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas || [];
  for (let i = 0; i < profile.samples.length; i += 1) {
    const node = byId.get(profile.samples[i]);
    const cf = node.callFrame, key = `${cf.functionName || '(anon)'} ${path.basename(cf.url || '')}:${cf.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + (dt[i] || 0) / 1000);
  }
  return [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, ms]) => `${Math.round(ms).toString().padStart(6)} ms  ${k}`);
}

app.whenReady().then(async () => {
  try {
    const offscreen = gpu || dpr !== 1 ? { useSharedTexture: gpu, deviceScaleFactor: dpr } : true;
    const win = new BrowserWindow({ show: false, width: size[0], height: size[1], webPreferences: { backgroundThrottling: false, offscreen } });
    win.webContents.setFrameRate(60); win.webContents.on('paint', (e) => { if (e && e.texture) e.texture.release(); });
    win.setFocusable(false);
    const wc = win.webContents;
    wc.on('console-message', (e) => { if (/error/i.test(String(e.level))) console.log('[page]', e.message); });
    await win.loadFile(path.join(scratch, 'fixture.html'));
    const js = (code) => wc.executeJavaScript(code, true);
    const count = Number(require('node:child_process').execFileSync('pdfinfo', [pdfPath]).toString().match(/Pages:\s+(\d+)/)[1]);
    const t0 = Date.now();
    await js(`fetch('paper.pdf').then((r) => r.arrayBuffer()).then((buf) => window.mount(new Uint8Array(buf), ${withMarks ? JSON.stringify(marksFor(count)) : '{}'}))`);
    await until(() => js('!!document.querySelector("[data-pdf] canvas") && !window.paper.current.state.note'), 'the first page drawn');
    const firstDrawn = Date.now() - t0;
    await js(MONITOR);
    if (waitTexts) await until(() => js('window.paper.current.sheets.every((s) => !s || s.read)'), 'every page read', 6000);
    else await pause(waitMs);
    const results = { pdf: path.basename(pdfPath), pages: count, marks: withMarks, waitTexts, waitMs, dpr, gpu, size: size.join('x'), firstDrawnMs: firstDrawn };
    results.fonts = await js(`(() => {
      const fams = {}; for (const sp of document.querySelectorAll('[data-pdf] .pdf-text span')) { const f = sp.style.fontFamily; fams[f] = (fams[f] || 0) + 1; }
      const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;width:0;height:0;display:none'; document.body.append(c);
      const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
      const t0 = performance.now(); let w = 0;
      for (let i = 0; i < 500; i += 1) { ctx.font = (10 + (i % 37) * 0.37).toFixed(2) + 'px sans-serif'; w += ctx.measureText('augmentation' + i).width; }
      const ms = performance.now() - t0; c.remove();
      return { faces: document.fonts.size, families: fams, measure500Ms: Math.round(ms) };
    })()`);
    if (injectCss) await js(`document.head.appendChild(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(injectCss)} }))`);
    if (traceOut) await contentTracing.startRecording({ included_categories: ['benchmark', 'cc', 'viz', 'gpu', 'blink', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'v8.execute', 'rail', 'renderer.scheduler'] });
    const where = await js('(() => { const r = document.querySelector("[data-pdf]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()');
    if (profileOut) { wc.debugger.attach('1.3'); await wc.debugger.sendCommand('Profiler.enable'); await wc.debugger.sendCommand('Profiler.setSamplingInterval', { interval: 200 }); await wc.debugger.sendCommand('Profiler.start'); }
    const wheel = (dy) => wc.sendInputEvent({ type: 'mouseWheel', x: where.x, y: where.y, deltaX: 0, deltaY: dy, wheelTicksX: 0, wheelTicksY: 0, hasPreciseScrollingDeltas: true, canScroll: true });
    async function phase(label, events, dy, gap) {
      const before = await js('(() => { const h = document.querySelector("[data-pdf]"); return { top: h.scrollTop, page: window.paper.current.currentPage() }; })()');
      await js('window.monStart()');
      const t = Date.now();
      for (let i = 0; i < events; i += 1) { wheel(dy); await pause(gap); }
      const ms = Date.now() - t;
      await pause(300);
      const out = await js('window.monStop()');
      const after = await js('(() => { const h = document.querySelector("[data-pdf]"); return { top: h.scrollTop, page: window.paper.current.currentPage() }; })()');
      results[label] = { ms, px: Math.round(after.top - before.top), pages: `${before.page}→${after.page}`, ...out };
    }
    // Reading pace: 16 ms apart, 30 px each (≈ 1.9 px/ms, a page every ~0.6 s at 100%), 600 events.
    await phase('steady', 600, -30, 16);
    await pause(1500);
    // A fast flick: 120 px each, 200 events.
    await phase('flick', 200, -120, 16);
    await pause(1500);
    // Back up at reading pace.
    await phase('steadyUp', 400, 30, 16);
    if (traceOut) { await contentTracing.stopRecording(traceOut); results.trace = traceOut; results.mainThread = traceMain(traceOut); }
    if (profileOut) {
      const { profile } = await wc.debugger.sendCommand('Profiler.stop');
      fs.writeFileSync(profileOut, JSON.stringify(profile));
      results.profileTop = summarize(profile);
    }
    // After the scrolls: the words of the text layers made, measured again as TextLayer measures them (a font set for
    // each size, then measureText), per span.
    results.remeasure = await js(`(() => {
      const spans = [...document.querySelectorAll('[data-pdf] .pdf-text span')].filter((s) => s.textContent.length > 1);
      const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;display:none'; document.body.append(c);
      const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
      const t0 = performance.now(); let last = '';
      for (const sp of spans) { const f = (parseFloat(sp.style.getPropertyValue('--font-height')) * 1.5).toFixed(3) + 'px ' + sp.style.fontFamily; if (f !== last) { ctx.font = f; last = f; } ctx.measureText(sp.textContent); }
      const ms = performance.now() - t0; c.remove();
      return { layers: document.querySelectorAll('[data-pdf] .pdf-text .endOfContent').length, spans: spans.length, ms: Math.round(ms), usPerSpan: spans.length ? Math.round((ms * 1000) / spans.length) : 0 };
    })()`);
    console.log(JSON.stringify(results, null, 1));
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
