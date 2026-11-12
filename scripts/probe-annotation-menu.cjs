'use strict';
// npx electron scripts/probe-annotation-menu.cjs <out-dir>
// The Stage's annotation menu alone, offscreen (no app, no data): a picture with the Paper preset picked, one with Light.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const path = require('node:path'), os = require('node:os'), fs = require('node:fs');
if (app.dock) app.dock.hide();
const root = path.join(__dirname, '..'), out = path.resolve(process.argv.slice(2).filter((a) => !a.endsWith('.cjs') && !a.startsWith('--'))[0] || '.');
fs.mkdirSync(out, { recursive: true });
process.on('uncaughtException', (error) => { console.error(error); app.exit(1); });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-'));
app.setPath('userData', path.join(scratch, 'electron'));
const bundle = buildSync({ stdin: { resolveDir: root, loader: 'jsx', contents: `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import '@fontsource/caveat/500.css';
  import AnnotationMenu, { SlidersGlyph } from './src/renderer/workspace/AnnotationMenu.jsx';
  import { PRESETS } from './src/shared/annotation-style.cjs';
  function App() {
    const [settings, set] = React.useState({ style: PRESETS[0].style, own: false, sectionsHidden: false });
    window.setStyle = (i) => set((s) => ({ ...s, style: PRESETS[i].style }));
    return <div style={{ padding: 20 }}><span style={{ color: '#4d4d4d' }}><SlidersGlyph /></span>
      <AnnotationMenu at={{ x: 330, y: 40 }} settings={settings} sections={4} onStyle={(style) => set((s) => ({ ...s, style, own: true }))} onSections={(on) => set((s) => ({ ...s, sectionsHidden: !on }))} onClose={() => {}} anchor={{ current: null }} /></div>;
  }
  createRoot(document.getElementById('root')).render(<App />);
` }, bundle: true, write: false, outdir: scratch, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.woff2': 'file', '.woff': 'file' }, define: { 'process.env.NODE_ENV': '"production"' } });
for (const f of bundle.outputFiles) fs.writeFileSync(path.join(scratch, path.basename(f.path) === 'stdin.js' ? 'fixture.js' : path.basename(f.path) === 'stdin.css' ? 'fixture.css' : path.basename(f.path)), f.contents);
fs.writeFileSync(path.join(scratch, 'fixture.html'), '<html><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>html,body{margin:0;height:100%;background:#fff;font-family:-apple-system,sans-serif}:root{--font-sans:-apple-system,BlinkMacSystemFont,sans-serif;--font-mono:Menlo,monospace}@keyframes rise{from{opacity:0}to{opacity:1}}.hov-wash:hover{background:#f2f2f2}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 380, height: 640, webPreferences: { offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', (e) => console.log('[page]', e.message));
    await win.loadFile(path.join(scratch, 'fixture.html'));
    await new Promise((r) => setTimeout(r, 900));
    fs.writeFileSync(path.join(out, 'menu-paper.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('window.setStyle(2)');
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(out, 'menu-light.png'), (await win.webContents.capturePage()).toPNG());
  } catch (e) { console.error(e); } finally { app.exit(0); }
});
