// node scripts/vendor-adblock.mjs [version]
//
// Refreshes what the Stage's ad blocker ships (2026-11-30, main/browser/adblock.cjs): the filter engine and the lists
// it starts with, both kept in the repo under src/main/browser/adblock/ so the app needs no npm dependency and no
// network at startup (a checkout's node_modules is shared with a running copy; package.json stays as it is).
//
//   ghostery-adblocker.cjs   @ghostery/adblocker (MPL-2.0) and its dependencies (MPL-2.0; tldts MIT), bundled by esbuild
//                            into one CommonJS file, its licence comments kept
//   lists.txt.gz             EasyList and EasyPrivacy from easylist.to, unchanged, joined, gzipped (CC BY-SA 3.0, the
//                            attribution in LICENSE-EasyList.txt, written here)
//   lists.json               when and from where they were taken, the engine's version
// Nothing GPL (2026-12-11): not uBlock Origin's lists or its resources.json; the stand-ins are adblock/stand-ins.cjs.
//
// It needs the network and npm; the app never runs it. A temporary folder is made and removed.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src', 'main', 'browser', 'adblock');
const version = process.argv[2] || '2.20.3';
const { LIST_URLS } = (await import(path.join(root, 'src', 'main', 'browser', 'adblock.cjs'))).default;

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-adblock-'));
try {
  execFileSync('npm', ['init', '-y'], { cwd: temp, stdio: 'ignore' });
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', `@ghostery/adblocker@${version}`], { cwd: temp, stdio: 'inherit' });
  const esbuild = path.join(root, 'node_modules', '.bin', 'esbuild');
  const bundle = path.join(out, 'ghostery-adblocker.cjs');
  execFileSync(esbuild, [path.join(temp, 'node_modules', '@ghostery', 'adblocker', 'dist', 'commonjs', 'index.js'), '--bundle', '--platform=node', '--format=cjs', '--target=node22', '--minify-syntax', '--minify-whitespace', '--legal-comments=inline', `--outfile=${bundle}`], { stdio: 'inherit' });
  const versions = fs.readdirSync(path.join(temp, 'node_modules'), { withFileTypes: true }).flatMap((entry) => (entry.name.startsWith('@') ? fs.readdirSync(path.join(temp, 'node_modules', entry.name)).map((n) => `${entry.name}/${n}`) : [entry.name]))
    .filter((name) => !name.startsWith('.')).map((name) => { const pkg = JSON.parse(fs.readFileSync(path.join(temp, 'node_modules', name, 'package.json'), 'utf8')); return `${name}@${pkg.version} (${pkg.license})`; });
  const head = `// Vendored by scripts/vendor-adblock.mjs on ${new Date().toISOString().slice(0, 10)}: ${versions.join(', ')}.\n// MPL-2.0: see LICENSE-MPL-2.0.txt beside this file (source: https://github.com/ghostery/adblocker); tldts is MIT (LICENSE-tldts.txt).\n`;
  fs.writeFileSync(bundle, head + fs.readFileSync(bundle, 'utf8'));
  fs.copyFileSync(path.join(temp, 'node_modules', '@ghostery', 'adblocker', 'LICENSE'), path.join(out, 'LICENSE-MPL-2.0.txt'));
  fs.copyFileSync(path.join(temp, 'node_modules', 'tldts-experimental', 'LICENSE'), path.join(out, 'LICENSE-tldts.txt'));

  const texts = [];
  for (const url of LIST_URLS) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    texts.push(await response.text());
  }
  fs.writeFileSync(path.join(out, 'lists.txt.gz'), zlib.gzipSync(texts.join('\n'), { level: 9 }));
  const titled = texts.map((text) => (/^! (Title|Version|Last modified): .*$/gm[Symbol.match](text) || []).map((line) => line.slice(2)).join('; '));
  fs.writeFileSync(path.join(out, 'LICENSE-EasyList.txt'), easyListNotice(titled));
  const { ENGINE_VERSION } = (await import(bundle)).default;
  fs.writeFileSync(path.join(out, 'lists.json'), `${JSON.stringify({ taken: new Date().toISOString(), engine: ENGINE_VERSION, adblocker: version, lists: LIST_URLS }, null, 2)}\n`);
  console.log(`vendored @ghostery/adblocker ${version} (engine ${ENGINE_VERSION}) and ${LIST_URLS.length} lists into ${path.relative(root, out)}`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

function easyListNotice(titled) {
  return `lists.txt.gz holds EasyList and EasyPrivacy, unchanged, as published at https://easylist.to/:
${titled.map((line) => `  ${line}`).join('\n')}

The EasyList authors (https://easylist.to/) are the source of this material.

EasyList's repository is dual licensed under the GNU General Public License version 3 (or later) and Creative Commons
Attribution-ShareAlike 3.0 Unported (or later), at the user's option (https://easylist.to/pages/licence.html).
Engelbart uses these two lists under Creative Commons Attribution-ShareAlike 3.0 Unported:
https://creativecommons.org/licenses/by-sa/3.0/legalcode
`;
}
