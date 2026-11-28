// Compiles engelbart-keys (src/native/keys.swift), quick capture's helper: the ⌘⌘ double tap and what is in front.
//   node scripts/build-keys.mjs            this Mac's architecture (what `npm run build` does)
//   node scripts/build-keys.mjs arm64 x64  the ones named (what a package needs; electron-builder.config.cjs ships
//                                          vendor/keys/darwin-<arch> as Resources/keys)
// Not on a Mac, or with no Swift compiler, nothing is built and quick capture has no double tap: a chord still works.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const SOURCE = 'src/native/keys.swift';
const TRIPLE = { arm64: 'arm64-apple-macos12.0', x64: 'x86_64-apple-macos12.0' };

export function buildKeys(archs = [process.arch], { quiet = false } = {}) {
  if (process.platform !== 'darwin') return [];
  const built = [];
  for (const arch of archs) {
    if (!TRIPLE[arch]) throw new Error(`engelbart-keys: no such architecture: ${arch}`);
    const out = path.join('vendor', 'keys', `darwin-${arch}`, 'engelbart-keys');
    // Compiling takes seconds, so not again while the source is older than what was built from it.
    if (existsSync(out) && statSync(out).mtimeMs > statSync(SOURCE).mtimeMs) { built.push(out); continue; }
    mkdirSync(path.dirname(out), { recursive: true });
    try {
      execFileSync('xcrun', ['swiftc', '-O', '-target', TRIPLE[arch], SOURCE, '-o', out], { stdio: ['ignore', 'ignore', quiet ? 'ignore' : 'inherit'] });
      built.push(out);
    } catch (error) {
      if (!quiet) console.warn(`engelbart-keys was not built for ${arch} (${error.message.split('\n')[0]}): quick capture will have no double tap.`);
    }
  }
  return built;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const archs = process.argv.slice(2);
  const built = buildKeys(archs.length ? archs : undefined);
  for (const file of built) console.log(file);
}
