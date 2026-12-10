// Compiles engelbart-keys (src/native/keys.swift), quick capture's helper: the ⌘⌘ double tap and what is in front.
//   node scripts/build-keys.mjs            this Mac's architecture (what `npm run build` does)
//   node scripts/build-keys.mjs arm64 x64  the ones named (what a package needs; electron-builder.config.cjs ships
//                                          vendor/keys/darwin-<arch> as Resources/keys)
// Not on a Mac, or with no Swift compiler, nothing is built and quick capture has no double tap: a chord still works.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const SOURCE = 'src/native/keys.swift';
const TRIPLE = { arm64: 'arm64-apple-macos12.0', x64: 'x86_64-apple-macos12.0' };

// Windows (2026-12-09): src/native/keys-windows.cs, what is in front (no double tap there), compiled with the C# compiler
// of the .NET Framework every Windows has → vendor/keys/win32-x64/engelbart-keys.exe (electron-builder.config.cjs ships
// it as resources/keys). `out` for a test's own copy.
// csc reads a '/' in an argument as an option's start (src/native/… came out as …\\keys-windows.cs at the root, CI run
// 48446898497): the source goes to it as a full Windows path, from this script's own folder.
const WINDOWS_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'native', 'keys-windows.cs');
export function buildWindowsKeys({ quiet = false, out = path.join(path.dirname(WINDOWS_SOURCE), '..', '..', 'vendor', 'keys', 'win32-x64', 'engelbart-keys.exe'), env = process.env } = {}) {
  if (process.platform !== 'win32') return null;
  const framework = path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const csc = path.join(framework, 'csc.exe'), wpf = path.join(framework, 'WPF');
  if (!existsSync(csc)) { if (!quiet) console.warn('engelbart-keys was not built: no C# compiler (.NET Framework 4): quick capture will not know what is in front.'); return null; }
  if (existsSync(out) && statSync(out).mtimeMs > statSync(WINDOWS_SOURCE).mtimeMs) return out;
  mkdirSync(path.dirname(out), { recursive: true });
  const refs = ['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map((dll) => `/reference:${path.join(wpf, dll)}`);
  try {
    execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', '/platform:x64', `/out:${out}`, ...refs, WINDOWS_SOURCE], { stdio: ['ignore', quiet ? 'ignore' : 'inherit', quiet ? 'ignore' : 'inherit'] });
    return out;
  } catch (error) {
    if (!quiet) console.warn(`engelbart-keys was not built for Windows (${error.message.split('\n')[0]}): quick capture will not know what is in front.`);
    return null;
  }
}

export function buildKeys(archs = [process.arch], { quiet = false } = {}) {
  if (process.platform === 'win32') { const out = buildWindowsKeys({ quiet }); return out ? [out] : []; }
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const archs = process.argv.slice(2);
  const built = buildKeys(archs.length ? archs : undefined);
  for (const file of built) console.log(file);
}
