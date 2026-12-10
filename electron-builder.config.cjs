'use strict';

// How Engelbart is packaged for the Mac (2026-09-28; electron-builder). `npm run package` makes the app for this Mac
// only (release/mac-<arch>/Engelbart.app, what `npm run relaunch` opens); `npm run dist:mac` makes a release for
// both kinds of Mac (scripts/package-mac.mjs; how to ship it: docs/releasing-mac.md).
//
// Signing. With a Developer ID Application certificate (named by CSC_LINK / CSC_NAME, or found in the login
// keychain) the app is signed with the hardened runtime and, when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and
// APPLE_TEAM_ID are set, notarized: macOS then opens it like any app from the web. Without one it is signed ad hoc,
// which an Apple Silicon Mac needs to run it at all, and a copy downloaded with a browser is stopped by Gatekeeper
// once (the install command, which downloads with curl, is not). ENGELBART_SIGN=adhoc forces the second (the
// everyday `npm run package` sets it, so a rebuild is never sent to Apple).
//
// ENGELBART_DOWNLOAD_URL: the folder on the web a release is uploaded to. The app checks there for new versions
// (src/main/updates.cjs) and the install command downloads from there; without it neither is set up.
// ENGELBART_APP_SOURCE: a folder laid out like src/ holding the main process minified (a release sets it).

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Arch } = require('electron-builder');
const { assertAppModules } = require('./scripts/check-app-modules.cjs');

function developerId() {
  if (process.env.ENGELBART_SIGN === 'adhoc') return false;
  if (process.env.CSC_LINK || process.env.CSC_NAME) return true;
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') return false;
  try {
    return /"Developer ID Application: /.test(execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }));
  } catch {
    return false;
  }
}

const signed = developerId();
const source = process.env.ENGELBART_APP_SOURCE || null;
const downloads = process.env.ENGELBART_DOWNLOAD_URL ? `${process.env.ENGELBART_DOWNLOAD_URL.replace(/\/+$/, '')}/` : null;

/** What a Windows app (release/win-unpacked) must hold: node-pty's Windows modules, and every package it loads. */
function afterPackWindows(context) {
  const prebuilds = path.join(context.appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds', `win32-${Arch[context.arch]}`);
  for (const file of ['pty.node', 'conpty.node', path.join('conpty', 'conpty.dll'), path.join('conpty', 'OpenConsole.exe')]) {
    if (!fs.existsSync(path.join(prebuilds, file))) throw new Error(`The Windows app has no ${file} for node-pty in ${prebuilds}: no terminal could start.`);
  }
  assertAppModules(context.appOutDir, `The Windows ${Arch[context.arch]} app`);
}

/** What a Linux app (release/linux-unpacked) must hold: node-pty's module (staged by scripts/package-linux.mjs), the
 *  launcher that decides on Chromium's sandbox (build/linux/engelbart-launch), and every package it loads. */
function afterPackLinux(context) {
  const pty = path.join(context.appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds', `linux-${Arch[context.arch]}`, 'pty.node');
  if (!fs.existsSync(pty)) throw new Error(`The Linux app has no node-pty module at ${pty}: no terminal could start (build it with \`npm run dist:linux\`).`);
  const launcher = path.join(context.appOutDir, 'engelbart-launch');
  if (!fs.existsSync(launcher)) throw new Error(`The Linux app has no launcher at ${launcher}.`);
  fs.chmodSync(launcher, 0o755);
  assertAppModules(context.appOutDir, `The Linux ${Arch[context.arch]} app`);
}

module.exports = {
  appId: 'dev.engelbart.desktop', // the id every earlier build had: macOS keeps its permissions and settings under it
  productName: 'Engelbart', // names ~/Library/Application Support/Engelbart, where @bart's threads and settings are
  copyright: 'Copyright © 2026 Engelbart',
  directories: { output: 'release', buildResources: 'build' },
  artifactName: 'Engelbart-${version}-${arch}.${ext}',
  // Read by the app (src/main/updates.cjs): where new versions are, and whether it can install them itself.
  extraMetadata: { engelbart: { downloads, developerId: signed } },
  // Encrypt the Stage's cookies on disk (MATH-18 / CK-11, 2026-10-06). The Stage keeps imported sign-ins in its
  // persist:browser store (Partitions/browser/Cookies); without this fuse Chromium writes those values in the clear.
  // electron-builder 26.15.3 supports `electronFuses` (app-builder-lib flips them with @electron/fuses right before
  // signing, so the ad-hoc/Developer ID signature is re-applied after). WARNING: this is one-way. Once shipped, it must
  // never be turned off — Electron encrypts on write, and disabling the fuse again leaves the existing cookie store
  // unreadable, signing every imported user out.
  electronFuses: { enableCookieEncryption: true, resetAdHocDarwinSignature: !signed },
  files: [
    'package.json',
    ...(source
      ? [{ from: source, to: 'src', filter: ['main/**/*.cjs', 'main/**/*.html', 'shared/**/*.cjs', 'preload.cjs', 'post-it-preload.cjs'] }]
      : ['src/main/**/*.cjs', 'src/main/**/*.html', 'src/shared/**/*.cjs', 'src/preload.cjs', 'src/post-it-preload.cjs']),
    // src/main/**/*.html: pages main opens itself (2026-10-13: the Full Disk Access helper, the Agent trace).
    // The E2B sandbox's helpers (src/main/sandbox): uploaded into each sandbox and run there, never on the Mac.
    'src/main/sandbox/*.py',
    'src/main/store/welcome.png', // the Welcome! page's picture (store/projects.cjs createProjectWithWelcomePage)
    'dist/**/*',
    '!dist/**/*.map',
    'fixtures/**/*', // test mode's seed library
    // electron-builder adds the production dependencies; these are the renderer's, already bundled into dist/.
    '!node_modules/{react,react-dom,scheduler,roughjs,hachure-fill,path-data-parser,points-on-curve,points-on-path}{,/**}',
    '!node_modules/{@xterm,@fontsource,@phosphor-icons}{,/**}', // Phosphor's MIT notice ships in dist/licenses/
    // pdf.js: the main process reads text with the legacy build only (src/main/context/pdf-text.cjs).
    '!node_modules/pdfjs-dist/{build,web,types,image_decoders}{,/**}',
    '!node_modules/pdfjs-dist/legacy/{web,image_decoders}{,/**}',
    // …and never draws, so not @napi-rs/canvas, pdf.js's optional drawing module (npm installs it for one architecture).
    '!node_modules/@napi-rs{,/**}',
    '!node_modules/**/*.map',
    // node-pty: its prebuilt modules (N-API, so Electron loads them as they are); no build folder, so node-pty looks in
    // prebuilds/, and no sources. Which platform's prebuilds stay: mac.files, win.files.
    '!node_modules/node-pty/{build,deps,src,third_party,scripts,node-addon-api,binding.gyp}{,/**}',
  ],
  asarUnpack: ['node_modules/node-pty/**', 'node_modules/@electric-sql/pglite/**'],
  npmRebuild: false, // nothing to compile: node-pty's prebuilt modules are used
  electronLanguages: ['en'], // Chromium's own strings in English only, as Engelbart's are (about 45 MB less)
  afterPack: (context) => {
    if (context.electronPlatformName === 'win32') { afterPackWindows(context); return; }
    if (context.electronPlatformName === 'linux') { afterPackLinux(context); return; }
    // node-pty's prebuilt spawn-helper comes from npm without its execute bit; without it no terminal starts.
    const unpacked = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds');
    for (const dir of fs.existsSync(unpacked) ? fs.readdirSync(unpacked) : []) {
      const helper = path.join(unpacked, dir, 'spawn-helper');
      if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
    }
    const git = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'git', 'engelbart-bin', 'git');
    if (!fs.existsSync(git)) throw new Error(`No Git for ${Arch[context.arch]} in the app: run \`node scripts/fetch-git.mjs ${Arch[context.arch]}\` first.`);
    // Quick capture's helper must be runnable; without it the app still works, with a chord in place of ⌘ twice.
    const keys = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'keys', 'engelbart-keys');
    if (fs.existsSync(keys)) fs.chmodSync(keys, 0o755);
    // Every package the main process loads is inside (0.1.2 shipped without 35 of them: scripts/check-app-modules.cjs).
    assertAppModules(path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`), `The ${Arch[context.arch]} app`);
  },
  mac: {
    files: ['!node_modules/node-pty/prebuilds/win32-*{,/**}'], // both Macs' prebuilds, no Windows binaries
    // Engelbart's own Git for the architecture being built (scripts/fetch-git.mjs; src/main/tools/bundled-git.cjs), and
    // quick capture's helper (scripts/build-keys.mjs; src/main/capture/keys.cjs).
    extraResources: [
      { from: 'vendor/git/darwin-${arch}', to: 'git', filter: ['**/*', '!.engelbart-git.json'] },
      { from: 'vendor/keys/darwin-${arch}', to: 'keys', filter: ['engelbart-keys'] },
    ],
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] }, // what the install command and updates download
    ],
    category: 'public.app-category.productivity',
    icon: 'build/icon.icns',
    identity: signed ? undefined : '-',
    hardenedRuntime: signed,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: signed,
    // What macOS says when a terminal or an agent in Engelbart first opens one of these folders.
    extendInfo: {
      NSDocumentsFolderUsageDescription: 'Engelbart’s terminals and agents work in the folders you choose.',
      NSDesktopFolderUsageDescription: 'Engelbart’s terminals and agents work in the folders you choose.',
      NSDownloadsFolderUsageDescription: 'Engelbart’s terminals and agents work in the folders you choose.',
      NSRemovableVolumesUsageDescription: 'Engelbart’s terminals and agents work in the folders you choose.',
      NSNetworkVolumesUsageDescription: 'Engelbart’s terminals and agents work in the folders you choose.',
    },
  },
  // Windows (2026-10-05, docs/windows-port.md): an installer and a zip for x64, unsigned. No Git inside: Engelbart runs
  // with Git for Windows, whose bash runs its scripts (src/main/terminal/launch.cjs). electron-updater updates it from
  // latest.yml (MATH-164, src/main/updates.cjs).
  win: {
    files: ['!node_modules/node-pty/prebuilds/{darwin-*,win32-arm64}{,/**}', '!node_modules/node-pty/prebuilds/**/*.pdb'],
    // quick capture's helper on Windows (2026-12-09, src/native/keys-windows.cs, scripts/build-keys.mjs): what is in front
    extraResources: [{ from: 'vendor/keys/win32-x64', to: 'keys', filter: ['engelbart-keys.exe'] }],
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'zip', arch: ['x64'] },
    ],
    icon: 'build/icon.ico',
  },
  // Linux (2026-10-07, docs/windows-port-log.md "Linux"): an AppImage for x64, which the install command unpacks (so no
  // FUSE is needed) and starts through engelbart-launch. Updates come through the install command too (MATH-164,
  // src/main/updates.cjs).
  linux: {
    files: ['!node_modules/node-pty/prebuilds/{darwin-*,win32-*}{,/**}'],
    target: [{ target: 'AppImage', arch: ['x64'] }],
    executableName: 'engelbart',
    icon: 'build/icon.png',
    category: 'Development',
    synopsis: 'Tools for steering coding agents',
    extraFiles: [{ from: 'build/linux/engelbart-launch', to: 'engelbart-launch' }],
    // The app's ID on Linux (2026-12-10): Electron takes it from package.json's desktopName (without it, `Engelbart`),
    // and on Wayland quick capture's shortcut is bound through the desktop portal, which looks the ID up as a menu
    // entry: GNOME refuses every binding, silently, for an ID with no dot or with no entry of that name. So the ID is
    // reverse-DNS, and the AppImage's entry (the one the install command copies, keeping its name) is named after it,
    // with StartupWMClass to match.
    syncDesktopName: true,
  },
  nsis: {
    oneClick: false, // asks where to install, for this user or everyone
    allowToChangeInstallationDirectory: true,
  },
  dmg: {
    title: 'Engelbart ${version}',
    writeUpdateInfo: false, // updates come from the zip
  },
  publish: downloads ? [{ provider: 'generic', url: downloads }] : null,
};
