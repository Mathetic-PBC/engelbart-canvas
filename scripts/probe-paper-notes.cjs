'use strict';

// npx electron scripts/probe-paper-notes.cjs <pdf> <out-dir>
// The annotations round of 2026-11-11, driven as a person would (as probe-paper-look.cjs does: PaperView alone, offscreen,
// real input events, nothing of the person's Engelbart read or written). It selects a passage (no card may open over
// it), types a note on it (it must open in the margin), points at the note (container, move and resize handles), drags
// the resize handle, asks Bart from a second note (the wave, then the folded line), opens the thread's popup, makes marks
// in the Academic and the Light styles beside the first (which must not change), shows two suggested sections, and
// opens a dark page (light ink). A screenshot a step in <out-dir>, and steps.json with what each step found.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

if (app.dock) app.dock.hide(); // nothing of this takes the Dock or the focus
const [pdfArg, outArg] = process.argv.slice(2).filter((a) => !a.endsWith('.cjs') && !a.startsWith('--'));
if (!pdfArg || !outArg) { console.error('usage: npx electron scripts/probe-paper-notes.cjs <pdf> <out-dir>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-notes-'));
app.setPath('userData', path.join(scratch, 'electron'));
process.on('uncaughtException', (error) => { console.error(error); app.exit(1); });

const bundle = buildSync({
  stdin: { resolveDir: root, loader: 'jsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import '@fontsource/caveat/500.css';
    import './src/renderer/wave.css';
    import PaperView from './src/renderer/pdf/PaperView.jsx';
    import { PRESETS } from './src/shared/annotation-style.cjs';
    window.saved = null; window.asked = []; window.PRESETS = PRESETS;
    function Harness({ bytes }) {
      const [props, setProps] = React.useState({ annotationStyle: PRESETS[0].style, sections: null, pendingAsks: [], bytes });
      window.setProps = (patch) => setProps((p) => ({ ...p, ...patch }));
      return (
        <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', background: '#fff' }}>
          <PaperView ref={window.paper} bytes={props.bytes} marks={window.startMarks || {}} annotationStyle={props.annotationStyle} sections={props.sections} pendingAsks={props.pendingAsks}
            onMarksChange={(m) => { window.saved = m; }} onOpenMention={() => {}} onAsk={(ask) => window.asked.push(ask)} onCopyText={() => {}} onContinueAsk={() => {}} onStopAsk={() => {}} onDismissAsk={() => {}} onOpenLink={() => {}} mentionItems={() => []} />
        </div>);
    }
    window.mount = (bytes) => { window.paper = React.createRef(); createRoot(document.getElementById('root')).render(<Harness bytes={bytes} />); };
  ` }, bundle: true, write: false, outdir: scratch, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.woff2': 'file', '.woff': 'file' }, define: { 'process.env.NODE_ENV': '"production"' },
});
for (const f of bundle.outputFiles) fs.writeFileSync(path.join(scratch, path.basename(f.path) === 'stdin.js' ? 'fixture.js' : path.basename(f.path) === 'stdin.css' ? 'fixture.css' : path.basename(f.path)), f.contents);
fs.copyFileSync(path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'), path.join(scratch, 'pdf.worker.min.mjs'));
for (const folder of ['standard_fonts', 'cmaps', 'wasm']) fs.cpSync(path.join(root, 'node_modules/pdfjs-dist', folder), path.join(scratch, folder), { recursive: true });
fs.copyFileSync(path.resolve(pdfArg), path.join(scratch, 'paper.pdf'));

// A one-page pdf with a near-black ground and light text, written by hand: what a dark paper is to the viewer.
function darkPdf() {
  const lines = ['Annotations on a dark page', 'The ground of this page is nearly black, and its words are light.', 'A note written here must be light ink, and a highlight must lighten the page.', 'Select these words and type to check where the note lands.'];
  const text = lines.map((l, i) => `BT /F1 ${i ? 12 : 18} Tf 0.92 0.92 0.92 rg 150 ${690 - i * 28} Td (${l}) Tj ET`).join('\n');
  const stream = `0.07 0.07 0.09 rg 0 0 612 792 re f\n${text}`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
fs.writeFileSync(path.join(scratch, 'dark.pdf'), darkPdf());
fs.writeFileSync(path.join(scratch, 'fixture.html'), '<html><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>html,body{margin:0;height:100%;font-family:-apple-system,sans-serif}:root{--font-sans:-apple-system,BlinkMacSystemFont,sans-serif}@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i += 1) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(50); }
  throw new Error(`Timed out: ${label}`);
}

app.whenReady().then(async () => {
  const steps = [];
  try {
    const win = new BrowserWindow({ show: false, width: 1000, height: 860, webPreferences: { backgroundThrottling: false, offscreen: true } });
    const wc = win.webContents;
    wc.setFrameRate(60);
    wc.on('console-message', (e) => { if (/error/i.test(String(e.level))) console.log('[page]', e.message); });
    await win.loadFile(path.join(scratch, 'fixture.html'));
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const js = (code) => wc.executeJavaScript(code, true);
    const openPdf = async (name) => {
      await js(`fetch('${name}').then((r) => r.arrayBuffer()).then((buf) => { const bytes = new Uint8Array(buf); if (window.setProps) window.setProps({ bytes, sections: null, pendingAsks: [] }); else window.mount(bytes); })`);
      await pause(400);
      await until(() => js('!!document.querySelector("[data-pdf] canvas") && document.querySelectorAll("[data-text-layer] span").length > 3'), `${name} with its text`);
      await pause(1200);
    };
    await openPdf('paper.pdf');
    const shot = async (name, found = {}) => {
      await pause(350);
      const img = await wc.capturePage();
      fs.writeFileSync(path.join(out, `${String(steps.length + 1).padStart(2, '0')}-${name}.png`), img.toPNG());
      steps.push({ step: name, ...found });
    };
    const move = async (x, y) => { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) }); await pause(60); };
    const click = async (x, y) => { await move(x, y); wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }); await pause(30); wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }); await pause(140); };
    const drag = async (x0, y0, x1, y1) => {
      await move(x0, y0);
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x0), y: Math.round(y0), button: 'left', clickCount: 1 });
      for (let i = 1; i <= 12; i += 1) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x0 + ((x1 - x0) * i) / 12), y: Math.round(y0 + ((y1 - y0) * i) / 12), button: 'left' }); await pause(16); }
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x1), y: Math.round(y1), button: 'left', clickCount: 1 });
      await pause(250);
    };
    const type = async (text) => { for (const ch of text) { wc.sendInputEvent({ type: 'keyDown', keyCode: ch === ' ' ? 'Space' : ch }); wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: ch === ' ' ? 'Space' : ch }); await pause(12); } await pause(150); };
    const press = async (keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode }); await pause(200); };
    // The words of page `n` in a band of the pane (y0..y1 px down it), as lines of spans left to right.
    const linesIn = async (n, y0, y1, xMin = 0, xMax = 1e6) => {
      const spans = await js(`(() => {
        const box = document.querySelector('[data-pdf]').getBoundingClientRect();
        return [...document.querySelectorAll('[data-text-layer="${n}"] span')].map((s) => ({ t: s.textContent, r: s.getBoundingClientRect() })).filter((s) => s.t.trim().length > 1 && s.r.top > box.top + ${y0} && s.r.top < box.top + ${y1} && s.r.left >= ${xMin} && s.r.right <= ${xMax})
          .map((s) => ({ t: s.t, x: Math.round(s.r.left), y: Math.round(s.r.top + s.r.height / 2), r: Math.round(s.r.right) }));
      })()`);
      const lines = [];
      for (const sp of spans) { const line = lines.find((l) => Math.abs(l[0].y - sp.y) < 6); if (line) line.push(sp); else lines.push([sp]); }
      lines.sort((a, b) => a[0].y - b[0].y);
      for (const line of lines) line.sort((a, b) => a.x - b.x);
      return lines;
    };
    const select = async (lines, from = 0, to = 1) => {
      const a = lines[from][0], last = lines[Math.min(to, lines.length - 1)], b = last[last.length - 1];
      await drag(a.x + 2, a.y, b.r - 2, b.y);
      return { from: a.t.slice(0, 24), to: b.t.slice(0, 24) };
    };
    const cards = () => js('JSON.stringify([...document.querySelectorAll("[data-pdf] [data-box]")].map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.boxMark, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text: el.innerText.slice(0, 60), font: getComputedStyle(el.querySelector("[data-note-view],textarea") || el).fontFamily.slice(0, 24), color: getComputedStyle(el.querySelector("[data-note-view],textarea") || el).color }; }))').then(JSON.parse);

    await shot('open');

    // 1. A selection: tinted, and nothing opens over the text.
    let lines = await linesIn(1, 430, 520);
    const picked = await select(lines, 0, 2);
    await shot('selection-no-card', { ...picked, pending: await js('!!window.paper.current.pendingSel'), overlays: await js('document.querySelectorAll("[data-sel-card]").length') });
    // 2. Typing starts the note where it lives: in the margin beside the highlight, the keyboard in it.
    await type('the claim the whole paper rests on');
    await shot('typing-in-margin', { active: await js('document.activeElement && document.activeElement.tagName'), cards: await cards() });
    await click(500, 110);
    await shot('note-shown', { cards: await cards() });
    // 3. Pointing at it: a container, and a handle at each lower corner.
    let c = (await cards())[0];
    await move(c.x + c.w / 2, c.y + c.h / 2);
    await shot('hover-container-handles', { handles: await js('JSON.stringify([...document.querySelectorAll("[data-pdf] [data-box] [data-handle]")].map((el) => { const r = el.getBoundingClientRect(); return { name: el.dataset.handle, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), opacity: getComputedStyle(el).opacity }; }))') });
    // 4. The resize handle dragged left: narrower, taller.
    const size = JSON.parse(await js('(() => { const r = document.querySelector("[data-pdf] [data-box] [data-handle=size]").getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()'));
    await drag(size.x, size.y, size.x - 60, size.y + 30);
    await shot('resized-narrower', { cards: await cards(), mark: await js('JSON.stringify(window.paper.current.marks[1].map((m) => ({ w: m.w, wide: m.wide, pos: m.pos, style: m.style })))') });
    await click(500, 110);

    // 5. Bart from a second note: Enter asks; the wave says what he is doing; the answer folds to one line.
    lines = await linesIn(1, 560, 640);
    await select(lines, 0, 1);
    await type('@bart why does this matter?');
    await pause(150);
    await shot('typing-bart-blue'); // @bart blue while it is typed, before Enter
    await press('Enter');
    await pause(400);
    const ask = JSON.parse(await js('JSON.stringify(window.asked[0] || null)'));
    if (ask) {
      await js(`window.setProps({ pendingAsks: [{ askId: 'h1', markId: ${JSON.stringify(ask.markId)}, page: ${ask.page}, question: ${JSON.stringify(ask.question)}, activity: 'Reading', log: ['Read the paper'] }] })`);
      await shot('bart-working-wave', { asked: { question: ask.question, quote: String(ask.quote).slice(0, 40) }, spinners: await js('[...document.querySelectorAll("[data-pdf] *")].filter((el) => /card-spin/.test(getComputedStyle(el).animationName)).length'), wave: await js('!!document.querySelector("[data-pdf] [data-thread] .eb-wave")') });
      await js(`(() => { window.paper.current.addAsk(${ask.page}, ${JSON.stringify(ask.markId)}, { id: 'a1', question: ${JSON.stringify(ask.question)}, answer: 'It matters because the **whole argument** depends on it: without this step the later sections have nothing to stand on.\\n\\nThe authors return to it in the discussion, where they call it the central assumption.', meta: {}, at: new Date().toISOString() }); window.setProps({ pendingAsks: [] }); })()`);
      await shot('bart-folded-line', { cards: await cards(), inlineAnswers: await js('document.querySelectorAll("[data-pdf] [data-box] [data-ask-body]").length') });
      const line = JSON.parse(await js('(() => { const r = document.querySelector("[data-pdf] [data-thread]").getBoundingClientRect(); return JSON.stringify({ x: r.left + 30, y: r.top + r.height / 2 }); })()'));
      await click(line.x, line.y);
      await shot('thread-popup', { open: await js('!!document.querySelector("[data-thread-card]")'), actsOpacity: await js('getComputedStyle(document.querySelector("[data-thread-card] [data-thread-acts]")).opacity'), answerFont: await js('getComputedStyle(document.querySelector("[data-thread-card] [data-ask-body]")).fontFamily.slice(0, 30)') });
      const body = JSON.parse(await js('(() => { const r = document.querySelector("[data-thread-card] [data-ask-body]").getBoundingClientRect(); return JSON.stringify({ x: r.left + 40, y: r.top + 10 }); })()'));
      await move(body.x, body.y);
      await pause(250);
      await shot('thread-popup-hover', { actsOpacity: await js('getComputedStyle(document.querySelector("[data-thread-card] [data-thread-acts]")).opacity') });
      await press('Escape');
      steps.push({ step: 'thread-closed', open: await js('!!document.querySelector("[data-thread-card]")') });
    } else steps.push({ step: 'bart', skipped: 'nothing was asked' });

    // 6. Styles: Academic then Light, each a highlight with a note; the first notes stay as they were made.
    for (const [i, preset] of [[1, 'academic'], [2, 'light']]) {
      await js(`window.setProps({ annotationStyle: window.PRESETS[${i}].style })`);
      lines = await linesIn(1, 660 + (i - 1) * 70, 715 + (i - 1) * 70);
      if (lines.length) { await select(lines, 0, 1); await type(`${preset} note, same paper`); await click(500, 110); }
      await shot(`style-${preset}`, { cards: await cards(), styles: await js('JSON.stringify(window.paper.current.marks[1].map((m) => m.style ? m.style.font + "/" + m.style.highlightStyle + "/" + m.style.highlight : null))') });
    }

    // 7. Suggested sections: two passages tinted at once.
    const words = await js('(() => { const t = window.paper.current.strs[1] || ""; const w = t.split(/\\s+/).filter(Boolean); return JSON.stringify([w.slice(20, 24).join(" "), w.slice(60, 64).join(" "), w.slice(120, 124).join(" "), w.slice(170, 174).join(" ")]); })()').then(JSON.parse);
    await js(`window.setProps({ sections: [{ label: 'One', find: ${JSON.stringify(words[0])}, to: ${JSON.stringify(words[1])} }, { label: 'Two', find: ${JSON.stringify(words[2])}, to: ${JSON.stringify(words[3])} }] })`);
    await pause(500);
    await shot('sections-shown', { words, ranges: await js('CSS.highlights.has("pdf-guide") ? CSS.highlights.get("pdf-guide").size : 0') });
    await js('window.setProps({ sections: null })');
    await pause(300);
    steps.push({ step: 'sections-hidden', ranges: await js('CSS.highlights.has("pdf-guide") ? CSS.highlights.get("pdf-guide").size : 0') });

    // 8. A dark page: light ink, the pane its colour, a highlight that lightens.
    await js('window.setProps({ annotationStyle: window.PRESETS[0].style })');
    await openPdf('dark.pdf');
    lines = await linesIn(1, 0, 400);
    if (lines.length > 1) { await select([lines[1]], 0, 0); await type('light ink on a dark page'); await click(500, 600); }
    await shot('dark-page', { marks: await js('JSON.stringify(window.paper.current.marks)').then((t) => t.slice(0, 600)), active: await js('document.activeElement && document.activeElement.tagName'), lines: lines.map((l) => l.map((x) => x.t.slice(0, 20))), ground: await js('document.querySelector("[data-pdf]").dataset.ground || "light"'), paneColour: await js('getComputedStyle(document.querySelector("[data-pdf]")).backgroundColor'), cards: await cards() });
    console.log(JSON.stringify(steps, null, 1));
    fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify(steps, null, 1));
  } catch (error) {
    console.error('probe failed:', error && error.stack ? error.stack : error);
    fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify(steps, null, 1));
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* left for macOS */ }
    app.exit(process.exitCode || 0);
  }
});
