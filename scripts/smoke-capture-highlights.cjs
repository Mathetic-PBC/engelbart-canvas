'use strict';

// npm run build && npx electron scripts/smoke-capture-highlights.cjs
// Runs the real app, hidden, against disposable data, and checks that the highlights quick capture's ⌘S brings along
// with a pdf (src/main/capture/highlights.cjs) are ones the Stage draws: a pdf written here with two /Highlight
// annotations is read by the importer, its marks are kept as the pdf's ink the way ⌘S keeps them, the pdf is opened
// from the capture bar, and its page shows the bands. ENGELBART_CAPTURE_SHOTS=<dir> saves a picture of the window.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-capture-highlights-'));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_CAPTURE_SMOKE = '1'; // the bar's window on Linux too (the VM)
require('../src/main/index.cjs');
const { importHighlights } = require('../src/main/capture/highlights.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 240) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const SHOTS = process.env.ENGELBART_CAPTURE_SHOTS;
const facts = {};

// One letter page with three lines of Helvetica and the highlights given (quads: TL TR BL BR, in points from the
// bottom-left), as test/capture-highlights.test.cjs writes one.
function makePdf({ lines, annots }) {
  const stream = ['BT', '/F1 12 Tf', ...lines.map(({ x, y, text }) => `1 0 0 1 ${x} ${y} Tm (${text}) Tj`), 'ET'].join('\n');
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [${annots.map((_, i) => `${6 + i} 0 R`).join(' ')}] >>`;
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objs[5] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  annots.forEach((a, i) => {
    const xs = a.quads.filter((_, j) => j % 2 === 0), ys = a.quads.filter((_, j) => j % 2 === 1);
    objs[6 + i] = `<< /Type /Annot /Subtype /Highlight /Rect [${Math.min(...xs)} ${Math.min(...ys)} ${Math.max(...xs)} ${Math.max(...ys)}] /QuadPoints [${a.quads.join(' ')}] /C [${a.color.join(' ')}]${a.note ? ` /Contents (${a.note})` : ''} >>`;
  });
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i += 1) { offsets[i] = Buffer.byteLength(out); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);
    await api(`createProjectWithWelcome({name:'Highlights smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")').catch(() => false), 'the workspace screen');

    // the pdf, and what the importer reads from it
    const bytes = makePdf({
      lines: [{ x: 100, y: 700, text: 'Plants turn sunlight into sugar' }, { x: 100, y: 680, text: 'while roots drink the rain' }, { x: 100, y: 660, text: 'and leaves breathe out the air we need' }],
      annots: [{ quads: [100, 712, 190, 712, 100, 697, 190, 697], color: [1, 1, 0], note: 'A note' }, { quads: [100, 672, 300, 672, 100, 657, 300, 657], color: [0, 0.6, 1] }],
    });
    const found = await importHighlights({ bytes, chromeRoot: path.join(root, 'no-chrome') });
    facts.counts = found.counts;
    assert.deepEqual([found.counts.embedded, Object.keys(found.marks)], [2, ['1']]);
    facts.styles = found.marks['1'].map((mark) => mark.style && mark.style.highlight);

    // kept as the row's ink, as ⌘S keeps them (capture/actions.cjs takeHighlights)
    const row = await js(wc, `window.engelbartAPI.addLibraryFile(new Uint8Array(${JSON.stringify([...bytes])}), { mime: 'application/pdf', name: 'Highlighted.pdf' })`);
    assert.equal(row.type, 'pdf');
    await api(`writeAnnotations(${JSON.stringify(row.id)}, ${JSON.stringify(found.marks)})`);

    // (⌘S tells every window the library changed; a row this script added through one window's own call is told here)
    wc.send('engelbart:library-changed', {});
    // opened from the capture bar, on the Stage
    await api('openCapture()');
    const bar = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    await until(() => js(bar.webContents, '!!window.captureAPI').catch(() => false), 'the bar');
    const opened = await js(bar.webContents, `window.captureAPI.open(${JSON.stringify(row.id)})`);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    await js(bar.webContents, 'window.captureAPI.close()');

    // the page shows the bands, and the note beside the first
    const drawn = await until(() => js(wc, `(()=>{const hl=document.querySelector('[data-hl="1"]');return hl && hl.childElementCount ? { bands: hl.childElementCount, box: hl.getBoundingClientRect().width > 0, notes: [...document.querySelectorAll('[data-notes="1"] textarea')].map((t)=>t.value) } : null})()`), 'the highlights drawn on the page', 400);
    facts.drawn = drawn;
    assert.ok(drawn.bands >= 2, `two highlights, at least two bands: ${drawn.bands}`);
    // the first highlight's note is beside it (the notes are placed a moment after the bands)
    facts.note = await until(() => js(wc, `(()=>{const n=document.querySelector('[data-notes="1"]');const t=n?[...n.querySelectorAll('textarea')].map((x)=>x.value).filter(Boolean):[];return t.length?t:(n&&n.innerText.includes('A note')?['A note']:null)})()`), 'the note beside its highlight', 200);
    assert.deepEqual(facts.note, ['A note']);
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await pause(600); fs.writeFileSync(path.join(SHOTS, 'highlights.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()); }

    console.log(JSON.stringify({ ok: true, facts }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), facts }, null, 2));
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});
