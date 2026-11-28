import { build, context } from 'esbuild';
import { mkdir, copyFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Dark mode: every colour literal under src/renderer leaves with its dark twin (scripts/theme-colors.cjs).
const { themePlugin } = createRequire(import.meta.url)('./theme-colors.cjs');

const mode = process.env.NODE_ENV === 'production' ? 'production' : 'development';
// A release (npm run dist:mac) ships the renderer minified and without source maps, which would carry the source.
const release = mode === 'production';

await mkdir('dist', { recursive: true });
for (const map of ['index.js.map', 'index.css.map', 'post-it.js.map', 'post-it.css.map', 'box-card.js.map', 'box-card.css.map', 'capture.js.map', 'capture.css.map']) await rm(`dist/${map}`, { force: true }); // a development build's
const options = {
  // the card beside a selected box on a web page (MATH-70 build 2): its own view, engelbart://app/box-card.html
  // capture: quick capture's bar (2026-11-17), a window of its own over whatever is in front, engelbart://app/capture.html
  entryPoints: { index: 'src/renderer/index.jsx', 'post-it': 'src/renderer/post-its/Card.jsx', 'box-card': 'src/renderer/box-card/BoxCard.jsx', capture: 'src/renderer/capture/capture.js' },
  bundle: true,
  outdir: 'dist',
  entryNames: '[name]',
  assetNames: 'assets/[name]-[hash]',
  format: 'iife',
  jsx: 'automatic',
  target: 'chrome148',
  sourcemap: !release,
  minify: release,
  loader: { '.css': 'css', '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' },
  define: { 'process.env.NODE_ENV': JSON.stringify(mode) },
  logLevel: 'warning',
  plugins: [themePlugin()],
};
// `npm run dev`: rebuild dist/ on every save, so a window shows a change after ⌘R (main-process files need a restart).
if (process.argv.includes('--watch')) { const watching = await context(options); await watching.watch(); } else await build(options);
await copyFile('src/renderer/index.html', 'dist/index.html');
await copyFile('src/renderer/post-its/post-it.html', 'dist/post-it.html');
await copyFile('src/renderer/box-card/box-card.html', 'dist/box-card.html');
await copyFile('src/renderer/capture/capture.html', 'dist/capture.html');
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdf.worker.min.mjs');
// The MIT notice of Phosphor's icons, bundled into index.js (DocEditor's made-file icon), ships with the app.
await mkdir('dist/licenses', { recursive: true });
await copyFile('node_modules/@phosphor-icons/core/LICENSE', 'dist/licenses/phosphor-icons.txt');
// pdf.js optional assets (fonts for PDFs without embedded fonts, CJK cmaps, JBIG2/JPX decoders).
import { cp } from 'node:fs/promises';
for (const folder of ['standard_fonts', 'cmaps', 'wasm']) {
  await cp(`node_modules/pdfjs-dist/${folder}`, `dist/${folder}`, { recursive: true, force: true });
}
// A developer build (ENGELBART_DEVELOPER=1; `npm run relaunch` makes one) keeps test mode once packaged; any other
// package, which is what ships, has none (src/main/developer.cjs). Written on every build, so none lingers from before.
import { writeFile } from 'node:fs/promises';
await writeFile('dist/build.json', `${JSON.stringify({ developer: process.env.ENGELBART_DEVELOPER === '1' })}\n`);
// Quick capture's helper (src/native/keys.swift → vendor/keys/darwin-<arch>): the ⌘⌘ double tap and what is in front.
// Compiled for this Mac when its source is newer than what was built; a package compiles both (scripts/package-mac.mjs).
const { buildKeys } = await import('./build-keys.mjs');
buildKeys();
