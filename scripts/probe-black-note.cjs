'use strict';

// npx electron scripts/probe-black-note.cjs            (uses the watch build's dist/; else `npm run build` first)
// 2026-12-06, Hudson: "when i click on the bottom paragraphs in this specific note it like goes black ... scrolling goes
// black too", then "it was literally the cs197 pdf that was open". Parts of the window (the note, the sidebar) were left
// undrawn: the window had run out of the 512 MB of tiles Chromium gives it (a display under 3,500 px wide), because every
// page of the pdf on the Stage was a GPU layer of its own (its highlights blend, multiply, over its canvas) and each got a
// mask the size of the page card (its rounded corner). Fixed by `isolation: isolate` on the pdf's scroller (PaperView).
//
// The real app, hidden, on disposable data, dark, at his window's size (1728×1117 at 2×): a long note, a 53-page deck on
// the Stage with a highlight on every page, a click on a paragraph at the note's foot, then a few scrolls while Chromium's
// trace is recorded. Fails when any tile assignment was short of memory or any layer was drawn with tiles missing
// (`TileBasedLayerImpl::AppendQuads checkerboard`), the black.
//   ENGELBART_NOTE=<file.md>   a note of your own in place of the generated one (read only; copied into the scratch root)
//   ENGELBART_W / _H           window size (css px); ENGELBART_PDF_PAGES (53); ENGELBART_PDF_SLIDES=0 portrait pages
//   ENGELBART_NO_INK=1         no highlights; ENGELBART_CSS='<rules>' extra CSS (e.g. `[data-pdf]{isolation:auto}`: the bug)
//   ENGELBART_TILE_MB=<n>      the tile budget (Chromium's --force-gpu-mem-available-mb)
//   ENGELBART_LAYERS=1         lists the composited layers; ENGELBART_SHOTS=<dir> saves pictures
const { app, BrowserWindow, contentTracing } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-black-probe-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
fs.mkdirSync(path.join(root, '.engelbart'), { recursive: true });
fs.writeFileSync(path.join(root, '.engelbart', 'appearance.json'), JSON.stringify({ dark: process.env.ENGELBART_LIGHT !== '1' }));
if (process.env.ENGELBART_TILE_MB) app.commandLine.appendSwitch('force-gpu-mem-available-mb', process.env.ENGELBART_TILE_MB);
require('../src/main/index.cjs');

const W = Number(process.env.ENGELBART_W || 1728), H = Number(process.env.ENGELBART_H || 1117);
const PAGES = Number(process.env.ENGELBART_PDF_PAGES || 53), SLIDES = process.env.ENGELBART_PDF_SLIDES !== '0';
const ED = 'main [data-editor]';
const SHOTS = process.env.ENGELBART_SHOTS;
const SENTENCE = 'A sentence of an essay, long enough to wrap, about tools that leave the choosing to the person who uses them.';
// A long note as his are: headings, indented paragraphs of a thousand characters, an answer's lines between them.
const NOTE = process.env.ENGELBART_NOTE ? fs.readFileSync(process.env.ENGELBART_NOTE, 'utf8')
  : Array.from({ length: 120 }, (_, k) => [k % 10 === 0 ? `## Section ${k / 10 + 1}` : null, `  ${Array.from({ length: 9 }, () => SENTENCE).join(' ')}`, k % 7 === 3 ? `@bart a question about paragraph ${k}\nbart> An answer about it, a line long.\nbart>\nbart> *Chat · Opus · high · 12 s*` : null].filter(Boolean).join('\n')).join('\n');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
async function picture(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
}

// A pdf of `n` pages written by hand (no fixture): slides (16:9, a coloured ground, large type) or portrait text pages.
function makePdf(n, slides) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (let k = 0; k < n; k++) {
    const body = slides
      ? `0.36 0.25 0.33 rg 0 0 960 540 re f\n` + Array.from({ length: 6 }, (_, i) => `BT /F1 ${i ? 24 : 44} Tf 1 1 1 rg 60 ${440 - i * 60} Td (Slide ${k + 1}: ${i ? 'a point on the slide, in large type' : 'What is research?'}) Tj ET`).join('\n')
      : Array.from({ length: 40 }, (_, i) => `BT /F1 11 Tf 72 ${740 - i * 16} Td (Page ${k + 1}, line ${i + 1}: words on a page of a paper, enough to fill a line across.) Tj ET`).join('\n');
    objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    const contents = objs.length;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${slides ? '960 540' : '612 792'}] /Contents ${contents} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    kids.push(`${objs.length} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`;
  let out = '%PDF-1.4\n'; const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// The composited layers that draw something, largest first, with Chromium's reasons and the element (CDP LayerTree).
async function listLayers(wc) {
  const dbg = wc.debugger; dbg.attach('1.3');
  let layers = null; dbg.on('message', (e, method, params) => { if (method === 'LayerTree.layerTreeDidChange' && params.layers) layers = params.layers; });
  await dbg.sendCommand('LayerTree.enable');
  await js(wc, `document.querySelector(${JSON.stringify(ED)}).parentElement.scrollTop+=1`);
  await until(() => layers, 'the layer tree', 100);
  const rows = [];
  for (const l of layers.filter((x) => x.drawsContent)) {
    let why = [], el = '(no element: a mask Chromium made)';
    try { why = (await dbg.sendCommand('LayerTree.compositingReasons', { layerId: l.layerId })).compositingReasons || []; } catch { /* gone */ }
    try { if (l.backendNodeId) { const { node } = await dbg.sendCommand('DOM.describeNode', { backendNodeId: l.backendNodeId }); el = `${node.nodeName} ${(node.attributes || []).filter((a, k) => k % 2 === 0 && a !== 'style').join(' ')}`; } } catch { /* none */ }
    rows.push({ size: `${Math.round(l.width)}x${Math.round(l.height)}`, mb: (l.width * l.height * 4) / 1048576, why: why.join('; '), el });
  }
  dbg.detach();
  rows.sort((a, b) => b.mb - a.mb);
  console.log(`layers drawing: ${rows.length}`);
  for (const r of rows.slice(0, 30)) console.log(`  ${r.size} (${r.mb.toFixed(1)} MB if drawn whole)  ${r.el}  [${r.why}]`);
}

app.whenReady().then(async () => {
  let failed = false, code = 1;
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    win.setContentSize(W, H);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Black probe', directory:${JSON.stringify(root)}})`);
    await js(wc, `window.engelbartAPI.writeDoc(${JSON.stringify(made.project.id)}, {kind:'workspace', workspaceId:${JSON.stringify(made.workspaceId)}}, ${JSON.stringify(NOTE)})`);
    wc.reload();
    const lines = NOTE.split('\n').length;
    await until(() => js(wc, `document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)}).length >= ${lines - 5}`).catch(() => false), 'the note in the editor');
    await pause(800);

    // the deck on the Stage, as a file
    const file = path.join(root, 'deck.pdf'); fs.writeFileSync(file, makePdf(PAGES, SLIDES));
    await js(wc, `(()=>{const i=document.querySelector('[data-stage] input[aria-label="Open on stage"]');i.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(file)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    wc.focus(); await pause(100);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await until(() => js(wc, 'document.querySelectorAll("[data-pdf] canvas").length').catch(() => 0), 'the deck drawn on the Stage', 400);
    await pause(2500);
    if (process.env.ENGELBART_NO_INK !== '1') await js(wc, `(()=>{for(const s of document.querySelectorAll("svg[data-hl]")){const r=document.createElementNS("http://www.w3.org/2000/svg","rect");r.setAttribute("x",30);r.setAttribute("y",30);r.setAttribute("width",420);r.setAttribute("height",60);r.setAttribute("fill","#ffe58f");s.appendChild(r)}})()`);
    if (process.env.ENGELBART_CSS) await js(wc, `(()=>{const st=document.createElement('style');st.textContent=${JSON.stringify(process.env.ENGELBART_CSS)};document.head.appendChild(st)})()`);
    await pause(800);
    console.log(`window ${W}x${H}, ${PAGES} ${SLIDES ? 'slides' : 'pages'} (${await js(wc, 'document.querySelectorAll("[data-pdf] canvas").length')} drawn), a note of ${lines} lines${process.env.ENGELBART_CSS ? `, css ${process.env.ENGELBART_CSS}` : ''}`);
    await picture(wc, '1-open');

    // a click on a paragraph at the note's foot, then scrolls while the trace records
    const at = await js(wc, `(()=>{const rows=[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].filter((d)=>(d.dataset.raw||'').startsWith('  '));const d=rows.at(-2);d.scrollIntoView({block:'center'});const t=d.querySelector('.t')||d;const r=t.getBoundingClientRect();return{x:Math.round(r.left+60),y:Math.round(r.top+10)}})()`);
    await pause(300);
    const traceFile = path.join(root, 'trace.json');
    await contentTracing.startRecording({ included_categories: ['cc', 'disabled-by-default-cc.debug'] });
    wc.focus();
    wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: at.x, y: at.y });
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: at.x, y: at.y });
    await pause(400);
    for (let k = 0; k < 8; k++) {
      await js(wc, `document.querySelector(${JSON.stringify(ED)}).parentElement.scrollTop+=${k % 2 ? -600 : 700}`);
      await pause(250);
      await wc.capturePage(undefined, { stayHidden: true, stayAwake: true }); // a frame drawn, its tiles assigned
    }
    await contentTracing.stopRecording(traceFile);
    await picture(wc, '2-after-click');
    const raw = JSON.parse(fs.readFileSync(traceFile, 'utf8')), events = raw.traceEvents || raw;
    const assigns = events.filter((e) => e.name === 'TileManager::AssignGpuMemoryToTiles' && e.args && 'had_enough_memory_to_schedule_tiles_needed_now' in e.args);
    const short = assigns.filter((e) => !e.args.had_enough_memory_to_schedule_tiles_needed_now).length;
    const missing = events.filter((e) => e.name === 'TileBasedLayerImpl::AppendQuads checkerboard').length;
    if (!assigns.length) throw new Error('the trace has no tile assignments: nothing was measured');
    failed = short > 0 || missing > 0;
    console.log(`${failed ? 'FAIL' : 'PASS'} tile assignments short of memory: ${short} of ${assigns.length}; layers drawn with tiles missing (black): ${missing}`);
    if (process.env.ENGELBART_LAYERS) await listLayers(wc);
    code = failed ? 1 : 0;
  } catch (error) {
    console.error(error);
  }
  fs.rmSync(root, { recursive: true, force: true });
  app.exit(code);
});
