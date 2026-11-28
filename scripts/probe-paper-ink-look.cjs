'use strict';

// npx electron scripts/probe-paper-ink-look.cjs <paper.pdf> <ink.json> <out folder> [page]
// How a paper's kept ink looks when it is opened (2026-11-22: notes drawn white until clicked, highlights not seen). The
// real app, hidden, on disposable data: a copy of the pdf is added, a copy of the ink is written for it, it is opened on
// the Stage and scrolled to a page that has marks; the window is written to <out>/paper-ink.png to look at, and what the
// page's notes and highlights are drawn with is printed. Nothing of the person's is written: both files are only read.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const [pdfPath, inkPath, out, wantPage] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-ink-look-')));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
for (const name of ['SUMMARIES', 'CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_BART_FAKE = '1'; process.env.ENGELBART_BUILD_FAKE = '1'; process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 600) { for (let i = 0; i < tries; i++) { let r = null; try { r = await fn(); } catch { /* not yet */ } if (r) return r; await pause(); } throw new Error(`Timed out: ${label}`); }
const js = (wc, expression) => wc.executeJavaScript(expression, true);

app.whenReady().then(async () => {
  let failed = false;
  try {
    const ink = JSON.parse(fs.readFileSync(inkPath, 'utf8'));
    const pages = Object.keys(ink).filter((k) => /^\d+$/.test(k) && Array.isArray(ink[k]) && ink[k].length).map(Number).sort((a, b) => a - b);
    const page = Number(wantPage) || pages[0];
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    if (win.isVisible()) throw new Error('probe runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")'), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Ink look', directory:${JSON.stringify(root)}})`);
    if (process.argv.includes('--dark')) await js(wc, 'window.engelbartAPI.setAppearance(true)');
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")'), 'the project screen');
    const b64 = fs.readFileSync(pdfPath).toString('base64');
    const row = await js(wc, `(() => { const s = atob(${JSON.stringify(b64)}); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) a[i] = s.charCodeAt(i); return window.engelbartAPI.addLibraryFile(a, { mime: 'application/pdf', name: 'Paper.pdf' }); })()`);
    await js(wc, `window.engelbartAPI.writeAnnotations(${JSON.stringify(row.id)}, ${JSON.stringify(ink)})`);
    wc.send('engelbart:library-changed', {});
    await js(wc, 'window.engelbartAPI.openCapture()');
    const bar = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/capture.html')), 'the capture window');
    await until(() => js(bar.webContents, '!!window.captureAPI'), 'the bar');
    await js(bar.webContents, `window.captureAPI.open(${JSON.stringify(row.id)})`);
    await js(bar.webContents, 'window.captureAPI.close()');
    await until(() => js(wc, '!!document.querySelector("[data-pdf] canvas")'), 'the first page drawn', 1200);
    await pause(1500);
    // to the page with marks
    const found = await js(wc, `(() => { const el = document.querySelector('[data-pdf] [data-page="${page}"], [data-pdf] [data-page-number="${page}"]'); if (!el) return [...new Set([...document.querySelectorAll('[data-pdf] *')].flatMap((e) => Object.keys(e.dataset)))].slice(0, 40); el.scrollIntoView({ block: 'start' }); return true; })()`);
    console.log('page', page, 'of marked pages', pages.join(','), 'scrolled:', found === true ? 'yes' : `no; data keys seen: ${JSON.stringify(found)}`);
    await pause(3500);
    console.log('look', JSON.stringify(await js(wc, `(() => {
      const pdf = document.querySelector('[data-pdf]');
      const seen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; };
      const notes = [...pdf.querySelectorAll('[data-card-note]')].filter(seen).slice(0, 6).map((el) => { const t = el.firstElementChild || el, c = getComputedStyle(t); let op = 1; for (let at = t; at && at !== pdf; at = at.parentElement) op *= Number(getComputedStyle(at).opacity); return { text: t.textContent.slice(0, 24) || (t.value || '').slice(0, 24), tag: t.tagName, color: c.color, opacity: Math.round(op * 100) / 100, scheme: c.colorScheme, ground: (t.closest('[data-box]') || {}).dataset ? t.closest('[data-box]').dataset.ground || 'none' : '?', style: (t.getAttribute('style') || '').slice(0, 160) }; });
      const hl = [...pdf.querySelectorAll('[data-hl]')].filter(seen).slice(0, 2).map((el) => ({ kids: el.children.length, first: el.firstElementChild ? (el.firstElementChild.getAttribute('style') || '').slice(0, 200) : '', mix: getComputedStyle(el).mixBlendMode, tag: el.tagName }));
      return { pdfGround: pdf.dataset.ground || 'none', notes, hl };
    })()`)));
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, process.argv.includes('--dark') ? 'paper-ink-dark.png' : 'paper-ink.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    console.log('wrote', path.join(out, 'paper-ink.png'));
  } catch (err) { failed = true; console.error(err && err.stack ? err.stack : err); }
  app.exit(failed ? 1 : 0);
});
