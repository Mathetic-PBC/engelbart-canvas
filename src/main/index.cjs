'use strict';

require('./stdio-guard.cjs').guardStdio(); // before anything prints: a gone terminal must not become a modal box (2026-12-10)

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session: electronSession,
  shell: electronShell,
  utilityProcess,
  WebContentsView,
} = require('electron');
const { createScanner, accessSpec } = require('./connect/offthread.cjs');
const { SessionManager } = require('./terminal/session-manager.cjs');
const { environmentForSessions } = require('./shell-rc.cjs');
const { createSweeper } = require('./context/sweeper.cjs');
const { createSearchIndexer, searchLibrary } = require('./store/search.cjs');
const { readPageTexts, keepRenderedText, knowsPage } = require('./context/page-texts.cjs');
const { inspectPdf, pdfTitle } = require('./context/pdf-kind.cjs');
const { createCliSummarizer, createFakeSummarizer } = require('./context/summarizer.cjs');
const { createBart, createFakeBart, createThreads, BRAINSTORM_IDLE_MS, DISCOVER_IDLE_MS } = require('./bart/ask.cjs');
const { createSnapshotter } = require('./bart/created-preview.cjs');
const { createNameChat, createFakeNameChat } = require('./bart/name-chat.cjs');
const { rememberChoice } = require('./bart/choices.cjs');
const { modelsInForce, createModelSettings } = require('./bart/settings.cjs');
const { resolveShell } = require('./terminal/launch.cjs');
const home = require('./store/home.cjs');
const library = require('./store/library.cjs');
const appearanceStore = require('./store/appearance.cjs'); // whether the app is dark (2026-11-17)
const annotationSettings = require('./store/annotation-settings.cjs'); // the style a web page's new marks get (2026-11-11)
const { createCurius, paperMarks, ORIGIN: CURIUS_ORIGIN, COOKIE: CURIUS_COOKIE } = require('./curius/curius.cjs'); // a web page's highlights and notes, on the person's Curius
const { createChromeSignIn, ranked: rankedCuriusSignIns } = require('./curius/chrome-signin.cjs'); // Curius's sign-in, from Chrome
const { createWebsite } = require('./curius/website.cjs'); // what is saved to Curius, listed on the person's own website too
const { createRunner } = require('./tools/run.cjs');
const { detectTools } = require('./tools/detect.cjs');
const { findBundledGit } = require('./tools/bundled-git.cjs');
const { createActions } = require('./tools/install.cjs');
const { createTools } = require('./tools/manager.cjs');
const { createFakeTools } = require('./tools/fake.cjs');
const { createSignInProcess, createSignOutProcess } = require('./tools/sign-in.cjs');
const { SettingsStore } = require('./terminal/settings.cjs');
const { shouldHideWindowOnClose } = require('./terminal/window-lifecycle.cjs');
const { assertTrustedRenderer, parseExternalUrl } = require('./ipc-validation.cjs');
const { createStore, registerEngelbartIpc } = require('./ipc.cjs');
const { stagePartition, createBrowserViews, registerBrowserIpc, cleanUserAgent } = require('./browser/views.cjs');
const { execFile } = require('node:child_process');
const { createCookieImport, keychainRunner, bundleOf } = require('./browser/import-cookies.cjs');
const { createInstalledApps } = require('./browser/installed-apps.cjs');
const { createGithub } = require('./github/connection.cjs');
const { macOrgs } = require('./github/orgs.cjs');
const { localRepos } = require('./connect/scan.cjs');
const folderAccess = require('./connect/folder-access.cjs');
const { createBrowserAuth, CLIENT_ID: GITHUB_CLIENT_ID } = require('./github/browser-auth.cjs');
const { createE2bKey } = require('./github/e2b-key.cjs');
const { createRepoAccess } = require('./github/repo-access.cjs');
const { createZotero } = require('./zotero/connection.cjs');
const { createBrowserAuth: createZoteroBrowserAuth } = require('./zotero/browser-auth.cjs');
const { createZoteroSync, scheduleSyncs: scheduleZoteroSyncs } = require('./zotero/sync.cjs');
const { mirrorDir: zoteroMirrorDir } = require('./zotero/mirror.cjs');
const { createOverleafCopies } = require('./overleaf/copy.cjs');
const { createOverleafStage } = require('./overleaf/stage.cjs');
const { createSandboxManager } = require('./sandbox/manager.cjs');
const { createSandboxPty } = require('./sandbox/pty.cjs');
const { createSandboxTerminals } = require('./sandbox/terminals.cjs');
const { prepareLocalClaude } = require('./sandbox/local-claude.cjs');
const { createRepoIdentifier, createRemoteFileLister, createDescriber } = require('./store/page-meta.cjs');
const { createConnect } = require('./connect/session.cjs');
const { createConnectAgents } = require('./connect/agents.cjs');
const { createFakeConnectAgents, createCliGatedAgents } = require('./connect/fake.cjs');
const { createAgentBrowser } = require('./connect/browser.cjs');
const { createConnectors } = require('./connect/connectors.cjs');
const { createOwnConnectors } = require('./connect/own-connectors.cjs');
const { createWebSignIn, SIGN_IN_COOKIES, profileOpenArgs } = require('./connect/web-signin.cjs');
const { createAppleNotes } = require('./connect/apple-notes.cjs');
const { createSignInWindow } = require('./connect/signin-window.cjs');
const { createSigninProfiles } = require('./connect/signin-profiles.cjs');
const { APPS: CONNECT_APPS } = require('../shared/connect-sources.cjs');
const { openToolBridge } = require('./sandbox/local-tools.cjs');
const { checkWebPdfs, readPdfResponse } = require('./store/web-pdfs.cjs');
const { settleLivePages } = require('./store/live-pages.cjs');
// A page asked for its title and description (store/page-meta.cjs createDescriber) is fetched as the Stage's pages are,
// by Chromium, with the Mac's own certificates and proxies and no cookies (2026-11-21: Node's fetch failed here with
// UNABLE_TO_GET_ISSUER_CERT_LOCALLY where Chromium's answered, and a link was then named by its address).
const pageFetch = (url, options) => require('electron').net.fetch(url, options);
const { createPostItViews, createPostItPeers, registerPostItIpc } = require('./post-its/views.cjs');
const { createGit } = require('./build/git.cjs');
const { createBuilds } = require('./build/manager.cjs');
const { createRunStep, createFakeRunAgent } = require('./build/run-step.cjs');
const { createProcesses: createRunProcesses } = require('./build/run-processes.cjs');
const { createRunner: createBuildRunner, createFakeRunner: createFakeBuildRunner } = require('./build/runner.cjs');
const { EDGES: WINDOW_EDGES, resizedBounds } = require('./window-edges.cjs');
const { windowOpenRoute } = require('./window-open.cjs');
const { isBartWindow, bartWindowOptions, attachBartWindow, moveBartWindow } = require('./bart-window-out.cjs');
const { hasTestMode } = require('./developer.cjs');
const { createRunLog } = require('./bart/runlog.cjs');
const { createAgentMapWindow } = require('./agent-map/window.cjs');
const { registerAgentMapIpc } = require('./agent-map/ipc.cjs');
const { agentDesign } = require('./agent-map/design.cjs');
const { createChatBenchmark, askChat } = require('./agent-map/benchmark.cjs');
const { createUpdates } = require('./updates.cjs');
const projects = require('./store/projects.cjs');
const { createQuickCapture } = require('./capture/index.cjs');
const { createReminders } = require('./reminders.cjs');
const { setReminderSink } = require('./bart/remind.cjs');
const { createClassifier, createFakeClassifier } = require('./capture/classify.cjs');
const { importHighlights } = require('./capture/highlights.cjs');
const { forAnnotation } = require('./bart/in-force.cjs');
const { readQuestion, EFFORT_LABELS } = require('./bart/question.cjs');
const { ensureDaily, msToNextUtcDay } = require('./store/daily.cjs');
const { createJournalClock } = require('./journal-clock.cjs');
const { createWindows, placement } = require('./windows.cjs');
// Import your context (2026-10-13, the "Onboarding" workspace): its provider rule, browsers, discovery agents, whether the
// folders macOS guards may already be read, and the Agent trace.
const onboardingPrefs = require('./onboarding/prefs.cjs');
const { createProviders } = require('./onboarding/providers.cjs');
const { createBrowsers } = require('./onboarding/browsers.cjs');
const { createTrace } = require('./onboarding/trace.cjs');
const { createTraceWindow } = require('./onboarding/trace-window.cjs');
const { createDiscovery } = require('./onboarding/discover.cjs');
const { createDiskAccess } = require('./onboarding/disk-access.cjs');
const { createBrowserAgents } = require('./onboarding/browser-agents.cjs');
const { createAgentTerminal } = require('./terminal/agent-terminal.cjs');
const { createTerminalRestore } = require('./terminal/restore.cjs');
const { browserById: importBrowserById } = require('../shared/import-flow.cjs');

const DIST = path.join(__dirname, '../../dist');
const FIXTURES = path.join(__dirname, '../../fixtures');
const PRELOAD_FILE = path.join(__dirname, '../preload.cjs');
const APP_URL = 'engelbart://app/index.html';
// The Stage's cookie store: a checkout keeps its own, apart from the package's encrypted one (browser/views.cjs).
const BROWSER_PARTITION = stagePartition(app.isPackaged);
// The Stage's ad blocker (2026-11-30, browser/adblock.cjs): one for the Stage's session, made when a window's Stage is,
// on or off as <data root>/adblock.json says. Its lists are fetched again once a day at most, never by a headless run
// (the smokes) or with ENGELBART_ADBLOCK_REFRESH=off; until then, and offline, it uses the lists the app ships.
const adblockModule = require('./browser/adblock.cjs');
let adblock = null;
// Adult content kept off the Stage (2026-12-11, browser/adult.cjs): always on, no switch; its list fetched once a week
// at most, never by a headless run.
const { createAdultBlock } = require('./browser/adult.cjs');
let adultBlock = null;
// The Patreon posts the person pays for (2026-12-18, patreon/): fetched with the Stage's Patreon sign-in (Chrome's when
// the Stage's opens fewer), kept in <userData>/patreon, and given to every agent as MCP tools while any are kept.
// Fetched a minute after launch and every three hours; never by a headless run unless ENGELBART_PATREON=on, nor with
// ENGELBART_PATREON=off.
const { createPatreon } = require('./patreon/patreon.cjs');
const { anyKept: patreonKept } = require('./patreon/posts.cjs');
const PATREON_SERVER = path.join(__dirname, 'patreon', 'mcp.cjs');
const PATREON_EVERY_MS = 3 * 60 * 60 * 1000;
const patreonDir = () => process.env.ENGELBART_PATREON_DIR || path.join(app.getPath('userData'), 'patreon');
/** The Patreon tools' server as Claude Code or Codex starts it, with Engelbart's own executable as Node, or null when no posts are kept. */
const patreonServer = () => (patreonKept(patreonDir()) ? { command: process.execPath, args: [PATREON_SERVER], env: { ELECTRON_RUN_AS_NODE: '1', ENGELBART_PATREON_DIR: patreonDir() } } : null);
let librarySummarize = null; // the library's summarizer (context/summarizer.cjs), once the app is ready
// Every post kept is a row of the library, its words its text, summarized there (patreon/library.cjs), after each fetch.
const { addPosts: addPatreonPosts } = require('./patreon/library.cjs');
const { loadSystemPrompt: summaryInstructions } = require('./context/summarizer.cjs');
const patreonOn = () => process.env.ENGELBART_PATREON !== 'off' && (process.env.ENGELBART_HEADLESS !== '1' || process.env.ENGELBART_PATREON === 'on');
function stageAdultBlock() {
  if (!adultBlock) {
    adultBlock = createAdultBlock({
      dir: path.join(app.getPath('userData'), 'adult-block'),
      fetch: pageFetch,
      refresh: process.env.ENGELBART_HEADLESS !== '1' && process.env.ENGELBART_ADBLOCK_REFRESH !== 'off',
      log: (line) => console.warn(`[engelbart] ${line}`),
    });
  }
  return adultBlock;
}
function stageAdblock() {
  if (!adblock) {
    adblock = adblockModule.createAdblock({
      cacheDir: path.join(app.getPath('userData'), 'adblock'),
      on: adblockModule.readSetting(store.config().dataRoot).on,
      fetch: pageFetch,
      refresh: process.env.ENGELBART_HEADLESS !== '1' && process.env.ENGELBART_ADBLOCK_REFRESH !== 'off',
      log: (line) => console.warn(`[engelbart] ${line}`),
    });
  }
  return adblock;
}
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

let windows = null; // every window's context (./windows.cjs): its Stage tabs, post-its, terminal attachment, place
let manager = null;
let settings = null;
let scanner = null;
// A relaunch asked for while a quit was already under way (macOS's Quit & Reopen racing Engelbart's own): kept, not dropped.
let relaunchWanted = false;
let store = null;
let curius = null; // the person's Curius (./curius/curius.cjs), once the app is ready
let curiusReads = null; // whether Curius was connected with reading on, when its status last changed
let fileFollower = null; // the person's own files followed when they are moved or deleted (./store/file-follow.cjs), once the app is ready
let sweeper = null;
let searchIndexer = null; // what search reads, kept current (./store/search.cjs)
let zoteroLibrary = null; // the Zotero library's mirror (src/main/zotero/sync.cjs), made with the Zotero sign-in
let bart = null;
let nameChat = null;
let agentMap = null; // the Agent Viewer (./agent-map/window.cjs): developers only, one per app
let runLog = null; // what it shows (./bart/runlog.cjs): kept only in a copy with test mode
let builds = null;
let sandbox = null;
let tools = null;
let updates = null;
let traceWindow = null; // View ▸ Agent Trace (./onboarding/trace-window.cjs)
let connect = null; // Connect your library's sessions (./connect/session.cjs): stopped, their agents' windows closed, at quit
let terminalRestore = null; // the windows' terminals, recorded to come back at the next launch (./terminal/restore.cjs)
let quitPending = false;
let quitReady = false;

// Chromium's FedCM (the browser's own "sign in with …" sheet) is off (2026-11-11): Electron draws no sheet for it, so a
// site that asks for it gets "NetworkError: Error retrieving a token" and nothing else. Curius's "Continue with Google"
// (Google's old sign-in library, which uses FedCM where the browser has it) then crashed its page to a blank window.
// With it off, such a library opens its sign-in pop-up as it does in a browser without FedCM (seen in
// scripts/probe-curius-signin.cjs). Before the app is ready, as every such switch must be.
app.commandLine.appendSwitch('disable-features', 'FedCm');

protocol.registerSchemesAsPrivileged([
  { scheme: 'engelbart', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
  // the ad blocker's do-nothing stand-ins for a blocked script a page calls (browser/adblock.cjs), on the Stage's session
  { scheme: require('./browser/adblock.cjs').STAND_IN_SCHEME, privileges: require('./browser/adblock.cjs').STAND_IN_PRIVILEGES },
]);

function trustedHandler(handler) {
  return async (event, ...args) => {
    assertTrustedRenderer(event, APP_URL);
    return handler(...args);
  };
}

// The same check, then the context of the window that called: handler(ctx, ...args) (./windows.cjs).
function windowHandler(handler) {
  return windows.handler(handler);
}

// To every window, each once its terminal has attached (RendererLifecycle), as the one window's events always waited.
function sendToRenderer(channel, payload) {
  return windows ? windows.broadcast(channel, payload, { gated: true }) : false;
}

// sendToRenderer waits for the terminal to attach (RendererLifecycle), which never happens on the create and
// all-projects screens; the setup dialog can open on any screen, so its events go to the windows directly.
function sendToWindow(channel, payload) {
  return windows ? windows.broadcast(channel, payload) : false;
}

/** The focused window, else the one focused last: where a dialog, the menu's commands and the updater go. */
// Quick capture (2026-11-17, ./capture/index.cjs): made once the store and the IPC are up.
let quickCapture = null;

function focusedWindow() {
  return windows ? windows.focused() : null;
}

/** A dialog's window: the one whose request opened it, else the focused one. */
function dialogWindow() {
  const ctx = (windows && windows.asking()) || focusedWindow();
  return ctx && !ctx.win.isDestroyed() ? ctx.win : null;
}

function registerProtocol() {
  protocol.handle('engelbart', async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    if (url.host !== 'app') return new Response('Not found', { status: 404 });
    let relative = decodeURIComponent(url.pathname);
    if (relative === '/' || relative === '') relative = '/index.html';
    const file = path.normalize(path.join(DIST, relative));
    if (!file.startsWith(DIST + path.sep)) return new Response('Forbidden', { status: 403 });
    try {
      const body = await fs.promises.readFile(file);
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      return new Response(body, { status: 200, headers: { 'content-type': type, 'cache-control': 'no-cache' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

async function closeSession(id) {
  const current = manager.get(id);
  if (!current) return false;
  const closed = await manager.close(id);
  if (closed) windows.forget(id);
  if (closed && terminalRestore) terminalRestore.changed();
  return closed;
}

/** Terminal sessions still running: quitting ends them. */
function runningSessionCount() {
  return manager ? manager.list().filter((entry) => entry.status === 'running').length : 0;
}

// ⌘R shows what was changed (2026-11-22, Hudson: "running eng dev is really annoying because it gets me out of the flow.
// So if you could just find a way for me to hit Command R and then I see the new changes"). `npm run dev:real` already
// rebuilt the window's own code as it was edited, and ⌘R loaded it; what runs in the main process (src/main, src/shared,
// the preload) is read once, at launch, so a change there took quitting and running the command again. A dev window
// (ENGELBART_RESTART_FILE, set by scripts/dev-real.sh) now watches those sources, and ⌘R, when any of them has changed
// since launch, restarts the app in place: it writes that file and quits as Quit does (windows, tabs and terminals
// recorded), and the script, seeing the file, starts Electron again, which brings them back. With nothing changed there,
// ⌘R reloads as it always did. Nothing restarts by itself: an agent half way through an edit would restart the app onto
// code that does not load. While terminal sessions run it asks first (they end and open again; a Claude Code or Codex
// conversation in one resumes, but a turn it is in the middle of stops). The packaged app has none of this.
const RESTART_FILE = !app.isPackaged && process.env.ENGELBART_RESTART_FILE ? process.env.ENGELBART_RESTART_FILE : '';
let mainChanged = false;
function watchMainSources() {
  if (!RESTART_FILE) return;
  const changed = (_event, name) => { if (!name || /\.(cjs|js|json|html|css)$/i.test(String(name))) mainChanged = true; };
  // (ENGELBART_RESTART_WATCH: a folder watched in their place, for scripts/smoke-dev-restart.cjs, which must not be told
  // of edits other sessions make to the real sources while it runs)
  const targets = process.env.ENGELBART_RESTART_WATCH ? [[process.env.ENGELBART_RESTART_WATCH, { recursive: true }]]
    : [[__dirname, { recursive: true }], [path.join(__dirname, '..', 'shared'), { recursive: true }], [path.join(__dirname, '..', 'preload.cjs'), {}]];
  for (const [target, options] of targets) {
    try { fs.watch(target, options, changed).on('error', () => {}); } catch { /* not there: not watched */ }
  }
}
watchMainSources();
async function reloadOrRestart(win) {
  const { webContents: allContents } = require('electron');
  const reload = () => { const at = allContents.getFocusedWebContents() || (win && !win.isDestroyed() ? win.webContents : null); if (at && !at.isDestroyed()) at.reload(); };
  if (!RESTART_FILE || !mainChanged) { reload(); return; }
  const running = runningSessionCount();
  if (running > 0) {
    const options = {
      type: 'question', buttons: ['Restart', 'Reload Window Only', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      message: 'Restart Engelbart to load what changed?',
      detail: `Code that runs outside the window changed since launch. Restarting ends ${running} running terminal session${running === 1 ? '' : 's'}; they open again, and a Claude Code or Codex conversation in one resumes.`,
    };
    const parent = dialogWindow();
    const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (result.response === 1) { reload(); return; }
    if (result.response !== 0) return;
  }
  try { fs.writeFileSync(RESTART_FILE, String(Date.now())); } catch (error) { console.warn(`[engelbart] not restarted: ${error.message}`); reload(); return; }
  if (!(await requestQuit({ restart: true }))) { try { fs.rmSync(RESTART_FILE, { force: true }); } catch { /* gone */ } }
}

// `update`: Restart to Update from the ready dialog (updates.cjs), which has said already that terminal sessions end; it
// quits without asking again (from the menu or a banner it asks, as any quit does). True once it goes on to quit; false
// when it does not: a quit already under way, Cancel, or a shutdown that failed.
// `relaunch`: Engelbart opens again once it has quit; only when the quit goes on.
// `restart`: ⌘R in a dev window whose main process is out of date (reloadOrRestart, below): asked there, not again here.
async function requestQuit({ update = false, relaunch = false, restart = false } = {}) {
  if (quitPending || quitReady) { if (relaunch) relaunchWanted = true; return false; }
  quitPending = true;
  // `npm run dev:real` restarting this window (scripts/dev-real.sh, 2026-11-11) leaves a file named for this process
  // before it asks it to quit: the terminals come back in the window it starts next, so nothing is asked. (It waited
  // half a minute on this dialog, gave up, and the terminals it had read were never handed on.)
  let askedByRestart = false;
  try { const mark = path.join(require('node:os').tmpdir(), `engelbart-quit-${process.pid}`); if (fs.existsSync(mark)) { askedByRestart = true; fs.rmSync(mark, { force: true }); } } catch { askedByRestart = false; }
  const runningCount = update || askedByRestart || restart ? 0 : runningSessionCount();
  if (runningCount > 0) {
    const options = {
      type: 'warning',
      buttons: ['Quit and End Sessions', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Quit Engelbart?',
      message: `Quit and end ${runningCount} running terminal session${runningCount === 1 ? '' : 's'}?`,
      // They open again at the next launch (2026-11-11, ./terminal/restore.cjs); what ran in them, but for Claude Code and Codex, does not
      detail: 'They open again at the next launch, in the same folders, and a Claude Code or Codex conversation running in one resumes. Anything else running in them ends. Documents are already saved.',
      noLink: true,
    };
    const dialogParent = dialogWindow();
    if (dialogParent && !dialogParent.isVisible()) {
      dialogParent.show();
      dialogParent.focus();
    }
    const result = dialogParent
      ? await dialog.showMessageBox(dialogParent, options)
      : await dialog.showMessageBox(options);
    if (result.response !== 0) {
      quitPending = false;
      return false;
    }
  }
  saveWindows(true); // every window, as it is now, before any closes
  // Every window's terminals, and the conversation each Claude Code or Codex in them is in, while they still run; nothing
  // is recorded after this (the shells ending below would empty the record). A failure never holds the quit.
  if (terminalRestore) {
    await terminalRestore.record({ final: true }).catch((error) => console.warn(`[engelbart] terminals not recorded: ${error.message}`));
    terminalRestore.stop();
  }
  try {
    if (sweeper) await sweeper.stop();
    if (searchIndexer) searchIndexer.stop();
    if (bart) bart.stopAll();
    if (connect) connect.suspendAll(); // saved to go on at the next launch (resume); its agents and their hidden windows go
    if (builds) await builds.stopAll(); // each running turn stops, saves a checkpoint and is marked interrupted
    // No E2B preview is left running (and paid for) after quitting: a ready one goes to sleep, to wake when it is next
    // opened, and one still being set up stops. One that cannot be reached (offline, signed out) does not hold the quit:
    // a ready one sleeps 10 minutes after its last use, one being set up at its one-hour timeout.
    if (sandbox) await sandbox.dispose().catch((error) => console.warn(`[engelbart] sandbox shutdown: ${error.message}`));
    for (const ctx of windows ? windows.all() : []) {
      await ctx.browserViews.flush().catch(() => {});
      await ctx.postItViews.activate(null);
    }
    if (tools) await tools.stopSignIns(); // a Claude Code or Codex sign-in still in the browser (Connect): its own terminal
    if (manager) await manager.shutdown();
    if (store) await store.close();
  } catch (error) {
    quitPending = false;
    dialog.showErrorBox('Unable to shut down cleanly', error.message);
    return false;
  }
  quitReady = true;
  if (relaunch || relaunchWanted) app.relaunch();
  app.quit();
  return true;
}

// What a Build's run step opens (build/manager.cjs showRunnable, asked from a card in a window): a UI's Stage tab in that
// window; a terminal program's session there too, its output following it (a window that showed it before lets it go).
function routeRun(payload) {
  if (!payload || (payload.kind !== 'ui' && payload.kind !== 'terminal')) { sendToRenderer('engelbart:build-run', payload); return; }
  const target = windows.asking() || windows.showing(payload.projectId) || focusedWindow();
  if (!target) return;
  if (payload.kind === 'terminal' && payload.session) {
    const left = windows.own(payload.session.id, target);
    if (left) windows.deliver(left, 'engelbart:build-run', { kind: 'closed', sessionId: payload.session.id });
  }
  windows.deliver(target, 'engelbart:build-run', payload);
}

function registerTerminalIpc() {
  // A window's terminal pane attaches: every session is listed, and those no open window holds (their window closed)
  // come to this one (./windows.cjs). A session's output goes to the window that holds it alone.
  ipcMain.handle('terminal:bootstrap', windowHandler(async (ctx) => {
    const sessions = windows.bootstrap(ctx);
    return {
      home: app.getPath('home'),
      shell: resolveShell(process.env),
      platform: process.platform,
      version: app.getVersion(),
      settings: settings.get(),
      sessions,
    };
  }));
  ipcMain.handle('terminal:providers', trustedHandler(() => tools.providers(resolveShell(process.env))));
  // A session belongs to the window it was opened from.
  ipcMain.handle('terminal:create', windowHandler((ctx, request) => {
    const session = manager.create({
      provider: request && request.provider,
      cwd: request && request.cwd,
      cols: request && request.cols,
      rows: request && request.rows,
      // the project it is for (the window's own, when the pane does not say): kept with it, and recorded to come back
      projectId: (request && request.projectId) || (ctx.place && ctx.place.projectId) || undefined,
    });
    windows.own(session.id, ctx);
    if (terminalRestore) terminalRestore.register(session.id, session.projectId || null);
    return session;
  }));
  ipcMain.handle('terminal:write', trustedHandler((id, data) => {
    manager.write(id, data);
    return true;
  }));
  ipcMain.handle('terminal:resize', trustedHandler((id, cols, rows) => {
    manager.resize(id, cols, rows);
    return true;
  }));
  ipcMain.handle('terminal:close', trustedHandler((id) => closeSession(id)));
  // The renderer's resize strips: a press names the edge, every move after it re-reads the cursor (2026-09-23). Each
  // window moves itself.
  ipcMain.on('window:edge-resize', (event, phase, edge) => {
    try {
      assertTrustedRenderer(event, APP_URL);
      const ctx = windows.of(event.sender);
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!ctx || !win || win.isFullScreen()) return;
      const cursor = require('electron').screen.getCursorScreenPoint();
      if (phase === 'start' && WINDOW_EDGES.has(edge)) ctx.edgeResize = { edge, start: win.getBounds(), from: cursor };
      else if (phase === 'move' && ctx.edgeResize) {
        const [width, height] = win.getMinimumSize();
        win.setBounds(resizedBounds(ctx.edgeResize.start, ctx.edgeResize.edge, cursor.x - ctx.edgeResize.from.x, cursor.y - ctx.edgeResize.from.y, { width, height }));
      } else if (phase === 'end') ctx.edgeResize = null;
    } catch {
      // A send-only gesture is deliberately ignored when malformed.
    }
  });
  // A Bart conversation's window dragged out of this one follows the pointer (./bart-window-out.cjs).
  ipcMain.on('bart-window:move', (event, id, x, y, h) => {
    try {
      assertTrustedRenderer(event, APP_URL);
      moveBartWindow(event.sender, String(id), Number(x), Number(y), h == null ? null : Number(h));
    } catch {
      // A send-only gesture is deliberately ignored when malformed.
    }
  });
  // A Stage starts (true) or stops (false) taking its window's new-window links; the window's open handler asks.
  ipcMain.on('stage:links', (event, on) => {
    try {
      assertTrustedRenderer(event, APP_URL);
      const ctx = windows.of(event.sender);
      if (ctx) ctx.stageListeners = Math.max(0, ctx.stageListeners + (on ? 1 : -1));
    } catch {
      // Only the app's own page says whether it has a Stage.
    }
  });
  // Only the window a session's output goes to acknowledges it (another may list the session, never receive it).
  ipcMain.on('terminal:acknowledge', (event, id, sequence) => {
    try {
      assertTrustedRenderer(event, APP_URL);
      const ctx = windows.of(event.sender);
      if (!ctx || windows.ownerOf(id) !== ctx) return;
      manager.acknowledge(id, sequence);
    } catch {
      // A send-only acknowledgement is deliberately ignored when malformed.
    }
  });
  ipcMain.handle('terminal:pick-directory', windowHandler(async (ctx, current) => {
    // Start in the home directory, never in Engelbart's own data folder (where the last terminal may have been).
    let defaultPath = app.getPath('home');
    if (typeof current === 'string' && current.length <= 4096) {
      try {
        if (fs.statSync(current).isDirectory()) defaultPath = current;
      } catch {
        // Fall back to the persisted valid directory.
      }
    }
    if (process.env.ENGELBART_PICK_DIRECTORY) return process.env.ENGELBART_PICK_DIRECTORY; // driver harness only (scripts/smoke-import-context.cjs)
    const result = await dialog.showOpenDialog(ctx.win, {
      title: 'Choose working directory',
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  }));
  ipcMain.handle('terminal:save-settings', trustedHandler((patch) => settings.save(patch)));
  ipcMain.handle('terminal:open-external', trustedHandler(async (value) => {
    const url = parseExternalUrl(value);
    await electronShell.openExternal(url.href);
    return true;
  }));
}

// What a window shows (2026-10-03): it says where it has gone (`window:navigated`, kept for the next launch), and asks
// where to open (`window:target`: its place, the projects screen, or null for the place the app was last in).
function registerWindowIpc() {
  ipcMain.on('window:navigated', (event, place) => {
    try {
      assertTrustedRenderer(event, APP_URL);
      const ctx = windows.of(event.sender);
      if (ctx) windows.navigated(ctx, place);
    } catch {
      // Only the app's own page says where it is.
    }
  });
  ipcMain.handle('window:target', windowHandler((ctx) => windows.target(ctx)));
}

// The menu's commands act on the focused window (focusedWindow).
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const setUpTools = () => { const ctx = focusedWindow(); if (ctx) windows.send(ctx, 'engelbart:tools-open', {}); };
  const find = (name) => () => { const ctx = focusedWindow(); if (ctx) ctx.browserViews.shortcut(name); };
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        ...(updates && updates.enabled ? [updates.menuItem()] : []),
        { type: 'separator' },
        { label: 'Set Up Tools…', click: setUpTools },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: `Quit ${app.name}`, accelerator: 'Cmd+Q', click: () => requestQuit() },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        // On the workspace the focused window shows, else on the projects screen.
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => newWindow(focusedWindow()) },
        // The bar a global shortcut opens from any app (Settings › Keyboard shortcuts says which; ⌘ twice unless changed).
        ...(isMac ? [{ label: 'Quick Capture', click: () => { if (quickCapture) void quickCapture.open(); } }] : []),
        { type: 'separator' },
        { label: 'Reveal Engelbart Folder', click: () => electronShell.showItemInFolder(store ? store.layout.root : app.getPath('home')) },
        ...(isMac ? [] : [{ label: 'Set Up Tools…', click: setUpTools }]),
        { type: 'separator' },
        ...(isMac ? [{ role: 'close', label: 'Close Window', accelerator: 'Cmd+Shift+W' }] : [{ label: 'Quit', accelerator: 'Ctrl+Q', click: () => requestQuit() }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        // The Browser pane's find (src/main/browser/views.cjs). A menu item, not a key the pane
        // takes first, so a page with its own find (Google Docs) keeps it.
        {
          label: 'Find',
          submenu: [
            { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: find('find') },
            { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: find('find-next') },
            { label: 'Find Previous', accelerator: 'Shift+CmdOrCtrl+G', click: find('find-previous') },
          ],
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        // (a dev window: ⌘R restarts the app when the main process's code changed, else reloads as the role does)
        RESTART_FILE ? { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: (_item, win) => { void reloadOrRestart(win); } } : { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        // Every prompt, input, output and context of onboarding's agents, and the dispatching around them (2026-10-13).
        { label: 'Agent Trace', accelerator: 'CmdOrCtrl+Alt+T', click: () => { if (traceWindow) traceWindow.open(); } },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    ...(isMac ? [{ role: 'windowMenu' }] : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  // The Dock icon's menu: a new window on the projects screen.
  if (isMac && app.dock) app.dock.setMenu(Menu.buildFromTemplate([{ label: 'New Window', click: () => newWindow(null) }]));
}

// The windows' places, sizes and positions go into state.json (store/projects.cjs writeWindows) a moment after any
// changes, and once more when quitting, before any window closes.
let windowsTimer = null;
function saveWindows(now = false) {
  clearTimeout(windowsTimer);
  windowsTimer = null;
  if (!now && (quitPending || quitReady)) return;
  if (!windows || !store || windows.count() === 0) return; // the last window closing (not on macOS) leaves them as they were
  if (now) writeWindows();
  else windowsTimer = setTimeout(writeWindows, 800);
}
function writeWindows() {
  windowsTimer = null;
  try {
    projects.writeWindows({ dataRoot: store.config().dataRoot }, windows.places());
  } catch (error) {
    console.warn(`[engelbart] windows not saved: ${error.message}`);
  }
}

// Windows going full screen at launch, one after another (2026-11-11): macOS runs one such transition at a time, and a
// second window asked while the first is still moving stays as it was (Hudson: "it only opens one of my engelbart's
// fullscreen, the rest are small windows"). Each waits for the one before to arrive (or two seconds, or its closing).
let fullScreenTurn = Promise.resolve();
function fullScreenInTurn(win) {
  fullScreenTurn = fullScreenTurn.then(() => new Promise((resolve) => {
    if (win.isDestroyed() || win.isFullScreen()) { resolve(); return; }
    let timer = null;
    const done = () => { clearTimeout(timer); win.removeListener('enter-full-screen', arrived); win.removeListener('closed', done); resolve(); };
    const arrived = () => setTimeout(done, 150); // the Space settles before the next window leaves for its own
    timer = setTimeout(done, 2500);
    win.once('enter-full-screen', arrived);
    win.once('closed', done);
    try { win.setFullScreen(true); } catch { done(); }
  }));
}

/** A new window on the workspace `from` shows, else on the projects screen. */
function newWindow(from) {
  const place = from && from.place && from.place.projectId ? from.place : { projectId: null };
  return openWindow({ place, from });
}

/** The focused window, shown (the Dock icon, a second launch); a window when there is none. */
function showWindow() {
  if (!windows) return; // before the app is ready, its first windows are still to come
  const ctx = focusedWindow();
  if (!ctx || ctx.win.isDestroyed()) { openWindow(); return; }
  if (ctx.win.isMinimized()) ctx.win.restore();
  ctx.win.show();
  ctx.win.focus();
}

// Dark mode (2026-11-17, Hudson: "add dark mode to engelbart and allow me to toggle it in the settings"). One setting,
// kept in <data root>/appearance.json (store/appearance.cjs) and read before the first window is made. It pins the
// app's theme (nativeTheme: light or dark, never the system's), which every page in the app reads as its preferred
// colour scheme: a window's own page marks <html data-theme> from it (preload.cjs; a window made here says with
// APPEARANCE_ARG that the scheme is the setting's, where one made by an older copy leaves it the system's and stays
// light), and its colours, each written with its dark twin by the build (scripts/theme-colors.cjs), follow. The pages on
// the Stage follow too, where a site has a dark look of its own; menus and scroll bars are the system's dark ones.
const APPEARANCE_ARG = '--engelbart-appearance';
const WINDOW_GROUND = Object.freeze({ light: '#ffffff', dark: '#0a0a0a' });
let appearanceDark = false;
function applyAppearance(dark) {
  appearanceDark = dark === true;
  nativeTheme.themeSource = appearanceDark ? 'dark' : 'light';
  if (windows) for (const ctx of windows.all()) if (!ctx.win.isDestroyed()) ctx.win.setBackgroundColor(WINDOW_GROUND[appearanceDark ? 'dark' : 'light']);
  return { dark: appearanceDark };
}

/**
 * A window (2026-10-03: there may be several). `place` is where it opens ({ projectId, workspaceId }, projectId null for
 * the projects screen; none: where the app was last); `bounds` a saved window's; `from` the window it is opened from.
 */
function openWindow({ place = null, bounds = null, from = null, fullScreen = false } = {}) {
  // The last window closed on macOS is only hidden, for the Dock icon to bring back; once another opens, it goes.
  for (const held of windows.all()) if (held.closedHidden && !held.win.isDestroyed()) held.win.destroy();
  const workAreas = require('electron').screen.getAllDisplays().map((display) => display.workArea);
  const fromBounds = from && !from.win.isDestroyed() ? from.win.getBounds() : null;
  const win = new BrowserWindow({
    show: process.env.ENGELBART_HEADLESS !== '1', // isolated automated checks; never take desktop focus
    ...placement({ bounds, from: fromBounds, workAreas, min: { width: 900, height: 560 }, size: { width: 1440, height: 900 } }),
    minWidth: 900,
    minHeight: 560,
    backgroundColor: WINDOW_GROUND[appearanceDark ? 'dark' : 'light'],
    title: 'Engelbart',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    // Centred on the 54px header; the header leaves them room until the window goes full screen (2026-09-23).
    trafficLightPosition: { x: 18, y: 20 },
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      additionalArguments: [APPEARANCE_ARG],
    },
  });
  const ctx = windows.add(win, place);
  // A window that was full screen when the app last quit comes back full screen, in a Space of its own on a Mac
  // (fullScreenInTurn: macOS takes one window into full screen at a time).
  if (fullScreen && process.env.ENGELBART_HEADLESS !== '1') fullScreenInTurn(win);
  // What the page would open in a new window or tab (a ⌘-click on a link): a new Stage tab while one of this window's
  // Stages listens, else the default browser; GitHub's sign-in pages always the default browser; untrusted schemes remain
  // closed (window-open.cjs).
  const openLink = (url) => {
    const route = windowOpenRoute(url, { stage: ctx.stageListeners > 0 });
    const sent = !!route && route.to === 'stage' && windows.send(ctx, 'stage:open-link', { url: route.url, newTab: true });
    if (route && !sent) void electronShell.openExternal(route.url).catch(() => {});
  };
  // A Bart conversation's window dragged out of this one (2026-11-30, ./bart-window-out.cjs) is the one window it opens.
  win.webContents.setWindowOpenHandler((details) => {
    if (isBartWindow(details)) return { action: 'allow', overrideBrowserWindowOptions: bartWindowOptions({ dark: appearanceDark }) };
    openLink(details.url);
    return { action: 'deny' };
  });
  // A right-click on a word spellcheck underlined (2026-12-07, a note with spellcheck on: renderer/model/spelling.js): its
  // guesses, and Learn Spelling. The page puts a guess in itself (its editor keeps the document), so it is sent there.
  // Anywhere else a right-click shows nothing, as before.
  win.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable || !params.misspelledWord) return;
    const word = params.misspelledWord;
    const items = (params.dictionarySuggestions || []).slice(0, 6).map((guess) => ({ label: guess, click: () => windows.send(ctx, 'spelling:replace', { word, with: guess }) }));
    if (!items.length) items.push({ label: 'No Guesses Found', enabled: false });
    items.push({ label: 'Learn Spelling', click: () => { try { win.webContents.session.addWordToSpellCheckerDictionary(word); } catch { /* not kept */ } windows.send(ctx, 'spelling:learned', { word }); } });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.webContents.on('did-create-window', (child, details) => {
    if (isBartWindow(details)) attachBartWindow(child, win.webContents, { name: details.frameName, openLink, headless: process.env.ENGELBART_HEADLESS === '1', quitting: () => quitReady });
    else child.destroy(); // (none other is allowed)
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  // The renderer's browser tabs live in its memory: when the page goes, their views go with it. Only this window's.
  win.webContents.on('did-start-loading', () => windows.reset(ctx));
  win.webContents.on('render-process-gone', () => windows.crashed(ctx));
  win.on('resize', () => { ctx.postItViews.layout(); saveWindows(); });
  win.on('move', () => saveWindows());
  // The header clears the traffic lights only while they are there (preload marks <html data-fullscreen>).
  const sendFullScreen = () => { windows.send(ctx, 'window:fullscreen', win.isFullScreen()); saveWindows(); };
  win.on('enter-full-screen', sendFullScreen);
  win.on('leave-full-screen', sendFullScreen);
  win.webContents.on('did-finish-load', sendFullScreen);
  win.on('blur', () => ctx.postItViews.cancelGesture());
  // Whether the window has the keyboard, for the Stage's preview ping (preload.cjs's windowFocused).
  const sendFocus = () => windows.send(ctx, 'window:focus', !win.isDestroyed() && win.isFocused());
  win.on('focus', () => { windows.touch(ctx); sendFocus(); });
  win.on('blur', sendFocus);
  win.webContents.on('did-finish-load', sendFocus);
  // On macOS the last window hides rather than closes (its terminal stays attached, its tabs stay open) until Quit; any
  // other window closes.
  win.on('close', (event) => {
    if (shouldHideWindowOnClose(process.platform, quitReady) && windows.count() === 1) {
      event.preventDefault();
      ctx.closedHidden = true;
      win.hide();
    }
  });
  win.on('show', () => { ctx.closedHidden = false; });
  win.on('closed', () => {
    windows.remove(ctx);
    // The Agent map is no workspace window: it goes with the last of them, so the app can quit (window-all-closed).
    if (!windows.count() && agentMap) agentMap.close();
  });
  win.loadURL(APP_URL);
  return ctx;
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', (event) => {
    if (quitReady) return;
    event.preventDefault();
    requestQuit();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') requestQuit();
  });
  app.on('activate', showWindow);
  app.whenReady().then(() => {
    registerProtocol();
    // A checkout run with `electron .` shows Electron's icon in the Dock; it shows Engelbart's (build/icon.png), as a package does.
    if (!app.isPackaged && process.platform === 'darwin' && app.dock) { try { app.dock.setIcon(path.join(__dirname, '..', '..', 'build', 'icon.png')); } catch {} }
    // Flow control follows each session's window: on while that window's terminal is attached (./windows.cjs).
    // Its sandbox sessions are shells in repositories' E2B sandboxes (sandbox/pty.cjs, opened by sandbox/terminals.cjs).
    manager = new SessionManager({ environment: environmentForSessions(process.env, app.getPath('userData')), extraEnvironment: () => (tools ? tools.environment() : {}), attached: (id) => (windows ? windows.attached(id) : false), sandboxPty: createSandboxPty() });
    settings = new SettingsStore(app.getPath('userData'), app.getPath('home'));
    const homeDir = process.env.ENGELBART_HOME_DIR || app.getPath('home');
    // What is read from this Mac before anything is picked (the apps here, the repositories, onboarding's digest) runs in
    // a utility process: on this process it froze every window for seconds (./connect/scan-child.cjs).
    // ENGELBART_SCANNER=inline runs the scans here, as before (scripts/probe-onboarding-lag.cjs compares the two).
    scanner = createScanner({ fork: process.env.ENGELBART_SCANNER === 'inline' ? null : () => utilityProcess.fork(path.join(__dirname, 'connect', 'scan-child.cjs'), [], { serviceName: 'Engelbart Scanner', stdio: 'ignore' }) });
    app.on('will-quit', () => scanner.stop());
    // Pdfs saved as links before the Stage kept copies: every library that opens is checked, and what is left is
    // downloaded in the background with the Stage's cookies (a paper behind a sign-in comes too). A page row added while
    // the app is open is checked straight away (`again`: store.recheck). ENGELBART_WEB_PDFS=off disables it (scripted runs).
    let changedTimer = null;
    const libraryChanged = () => { clearTimeout(changedTimer); changedTimer = setTimeout(() => sendToWindow('engelbart:library-changed', {}), 400); if (searchIndexer) searchIndexer.soon(); if (fileFollower) fileFollower.soon(); };
    // A pdf just came into the library (added from disk, saved from the web, or a page row that became one): its text
    // is read for search within seconds (the sweeper's text pass), not at the next beat.
    const pdfAdded = () => { if (sweeper) sweeper.sweepSoon(); };
    const fetchPdf = async (url) => readPdfResponse(await electronSession.fromPartition(BROWSER_PARTITION).fetch(url, { signal: AbortSignal.timeout(120000) }));
    // YouTube pages kept as copies before 2026-11-21 become their addresses again, first (store/live-pages.cjs): what
    // is on disk only, whatever ENGELBART_WEB_PDFS says; their titles are asked for only where the pdf check runs.
    const scripted = process.env.ENGELBART_WEB_PDFS === 'off';
    const describeLive = scripted ? null : createDescriber({ fetch: pageFetch });
    const afterOpen = async (ctx, { again = false } = {}) => {
      const log = (line) => console.warn(`[engelbart] ${line}`);
      // A row the table holds twice, and rows that are the same thing twice (2026-11-22, Hudson: "fix these duplicates"): store/duplicate-rows.cjs.
      try { await require('./store/duplicate-rows.cjs').settleDuplicateRows(ctx, { onChange: libraryChanged, log }); } catch (error) { log(`duplicate rows: ${error && error.message ? error.message : error}`); }
      try { await settleLivePages(ctx, { describe: describeLive, onChange: libraryChanged, log }); } catch (error) { log(`live pages: ${error && error.message ? error.message : error}`); }
      if (!scripted) await checkWebPdfs(ctx, { fetchPdf, inspectPdf, onChange: () => { libraryChanged(); pdfAdded(); }, log, again });
    };
    // Test mode only in a developer's copy: run from a checkout, or packaged by `npm run relaunch` (./developer.cjs).
    const developer = hasTestMode({ packaged: app.isPackaged, distDir: DIST, env: process.env });
    store = createStore({ homeDir, rootDir: process.env.ENGELBART_ROOT_DIR || null, fixturesDir: FIXTURES, inspectPdf, pdfTitle, afterOpen, testMode: developer, zotero: () => zoteroLibrary });
    // Git, Claude Code and Codex (src/main/tools): checked at every launch in the background and recorded in
    // config.json → tools; installed, updated and signed in to from the setup dialog. The Git that comes with
    // Engelbart stands in when the Mac has none of its own (tools/bundled-git.cjs), and on a Mac with neither agent
    // Claude Code is installed at launch without asking. ENGELBART_TOOLS_FAKE (JSON) pretends a machine,
    // ENGELBART_TOOLS=off skips the launch check and ENGELBART_GIT=bundled uses Engelbart's Git even where there is
    // another, for scripted runs only.
    // A pretend machine keeps its records in memory: config.json keeps what the real machine has (and the choices made
    // on it), so `npm run relaunch -- --new-mac` never leaves a fake path or a "skip" behind.
    const toolsFake = process.env.ENGELBART_TOOLS_FAKE ? createFakeTools(process.env.ENGELBART_TOOLS_FAKE) : null;
    const toolRunner = createRunner({ environment: process.env });
    const bundledGit = findBundledGit({ appRoot: app.getAppPath() });
    let pretendTools = {};
    tools = createTools({
      readTools: () => (toolsFake ? pretendTools : home.readConfig(store.layout.root).tools),
      writeTools: (value) => { if (toolsFake) { pretendTools = value; return null; } return home.writeTools(store.layout.root, value); },
      detect: toolsFake ? toolsFake.detect : (only) => detectTools({ runner: toolRunner, only, bundledGit, preferBundledGit: process.env.ENGELBART_GIT === 'bundled' }),
      actions: toolsFake ? toolsFake.actions : createActions({ runner: toolRunner }),
      signInProcess: toolsFake ? toolsFake.signInProcess : createSignInProcess({ pty: require('node-pty'), shell: toolRunner.shellPath }),
      signOutProcess: toolsFake ? toolsFake.signOutProcess : createSignOutProcess({ runner: toolRunner }),
      installAtLaunch: ['claude'],
      onChange: (snapshot) => sendToWindow('engelbart:tools', snapshot),
    });
    if (process.env.ENGELBART_TOOLS !== 'off') void tools.start().catch((error) => console.warn(`[engelbart] tool check: ${error.message}`));
    // Catalog summaries (src/main/context): swept once a minute while the app is open, at launch,
    // and when the computer wakes. ENGELBART_SUMMARIES=off turns the summaries off; the sweep still runs its text pass
    // (every pdf's text kept for search, library_text). The _FAKE / _QUIET_MS / _INTERVAL_MS variables exist for
    // scripted runs only.
    const millis = (name) => { const value = Number(process.env[name]); return Number.isFinite(value) && value > 0 ? value : undefined; };
    // (one summarizer, the sweep's and the Patreon posts' in the library, patreon/library.cjs)
    librarySummarize = process.env.ENGELBART_SUMMARY_FAKE === '1'
      ? createFakeSummarizer()
      : createCliSummarizer({ readSettings: () => store.config().summarizer, runDirectory: path.join(app.getPath('userData'), 'context-runs'), codexHome: path.join(app.getPath('userData'), 'codex-home'), tools });
    sweeper = createSweeper({
      getContext: () => store.context(),
      summarize: librarySummarize,
      summaries: process.env.ENGELBART_SUMMARIES !== 'off',
      quietMs: millis('ENGELBART_SUMMARY_QUIET_MS'),
      intervalMs: millis('ENGELBART_SUMMARY_INTERVAL_MS'),
    });
    // @bart (src/main/bart): hidden Claude Code or Codex runs on the person's subscription, reading only. It starts on
    // what was last picked by hand for that place (`place`: 'bart', 'build' or 'quick'; bart/choices.cjs), else on the
    // saved default provider, or on the other one while that one's CLI cannot run (preferUsable). Settings › Intelligence
    // (bart/settings.cjs) writes the defaults into the same file and forgets the picks it overrules.
    // ENGELBART_BART_FAKE=1 answers without a model, for scripted runs only.
    const readModels = (place = 'bart') => modelsInForce(store.layout.root, place, { only: store.config().providers, usable: tools.usableAgents() });
    const rememberModelChoice = (place, choice) => rememberChoice(store.layout.root, place, choice);
    const modelSettings = createModelSettings({ homeRoot: () => store.layout.root, only: () => store.config().providers, tools });
    const bartModels = () => readModels('bart');
    const bartPicked = (choice) => rememberModelChoice('bart', choice);
    // @create (2026-10-13) too, keeping no sessions; what it makes goes in the library (bart/create.cjs), so the sidebar hears of it.
    // @brainstorm and @discover (2026-09-30) run through the same object, each with sessions of its own kept for two idle
    // hours and its own Codex home. @orient's (2026-10-04) are left in orient-threads.json, unread: it is @brainstorm now.
    const bartThreads = () => createThreads({ file: path.join(app.getPath('userData'), 'bart-threads.json') });
    const brainstormThreads = () => createThreads({ idleMs: BRAINSTORM_IDLE_MS, file: path.join(app.getPath('userData'), 'brainstorm-threads.json') });
    const discoverThreads = () => createThreads({ idleMs: DISCOVER_IDLE_MS, file: path.join(app.getPath('userData'), 'discover-threads.json') });
    // The Agent Viewer (2026-10-12; it was the Agent map): each ask's prompt, context, steps, tool calls and output, in a
    // developer's copy alone; a copy people download keeps none of it. Runs are recorded whether test mode is on or off,
    // and the window opens either way (it was only while test mode was on). Each change goes to the Viewer only.
    agentMap = createAgentMapWindow({ BrowserWindow, appUrl: APP_URL, preload: PRELOAD_FILE, available: () => developer, headless: process.env.ENGELBART_HEADLESS === '1' });
    runLog = developer ? createRunLog({ file: path.join(app.getPath('userData'), 'agent-runs.jsonl'), onChange: (record) => agentMap.send('engelbart:agent-run', record) }) : null;
    bart = process.env.ENGELBART_BART_FAKE === '1'
      ? createFakeBart({ ...(Number(process.env.ENGELBART_BART_FAKE_MS) ? { delayMs: Number(process.env.ENGELBART_BART_FAKE_MS) } : {}), readModels: bartModels, onPicked: bartPicked, threads: bartThreads(), brainstormThreads: brainstormThreads(), discoverThreads: discoverThreads(), runLog, inspectPdf, onAdded: libraryChanged })
      : createBart({ runLog, readModels: bartModels, onPicked: bartPicked, runDirectory: path.join(app.getPath('userData'), 'bart-runs'), codexHome: path.join(app.getPath('userData'), 'codex-home-bart'), brainstormCodexHome: path.join(app.getPath('userData'), 'codex-home-brainstorm'), discoverCodexHome: path.join(app.getPath('userData'), 'codex-home-discover'), createCodexHome: path.join(app.getPath('userData'), 'codex-home-create'), threads: bartThreads(), brainstormThreads: brainstormThreads(), discoverThreads: discoverThreads(), tools, inspectPdf, onAdded: libraryChanged, patreonDir: patreonDir() });
    // A new thread's title (2026-10-12, bart/name-chat.cjs): the lowest model of the provider its question runs on, low effort.
    nameChat = process.env.ENGELBART_BART_FAKE === '1'
      ? createFakeNameChat({ readModels: bartModels })
      : createNameChat({ readModels: bartModels, runDirectory: path.join(app.getPath('userData'), 'name-runs'), codexHome: path.join(app.getPath('userData'), 'codex-home-name'), tools });
    sweeper.start();
    powerMonitor.on('resume', () => sweeper.sweepSoon());
    // The daily journals (2026-11-13, ./journal-clock.cjs): each one's project for the day, made now, past each midnight
    // and on waking; a project that got one has its windows read their tree again.
    const journalClock = createJournalClock({
      getContext: () => store.context(),
      ensure: (ctx, at) => projects.ensureJournals(ctx, at),
      onMade: (projectId) => { if (windows) windows.broadcast('engelbart:project-changed', { projectId }); },
    });
    journalClock.start();
    powerMonitor.on('resume', () => { journalClock.wake(); });
    // Search (2026-11-11, ./store/search.cjs): every row's document, built once after an upgrade (a few seconds) and kept
    // current after each change to the library and every few minutes. Alongside, the words of pages known by their address
    // alone are read through the Stage's session, as a pdf saved as a link is (./context/page-texts.cjs).
    // ENGELBART_PAGE_TEXTS=off leaves pages unread (scripted runs).
    const stageFetch = (url, init) => electronSession.fromPartition(BROWSER_PARTITION).fetch(url, init);
    searchIndexer = createSearchIndexer({
      getContext: () => store.context(),
      alongside: process.env.ENGELBART_PAGE_TEXTS === 'off' ? null : (ctx, { onChange }) => readPageTexts(ctx, { fetch: stageFetch, onChange, log: (line) => console.warn(`[engelbart] ${line}`) }),
      log: (line) => console.warn(`[engelbart] ${line}`),
    });
    searchIndexer.start();
    // Build (src/main/build): a workspace handed to Claude Code or Codex in a git worktree of its own, writing only there.
    // Git is the one the tool check found; a scripted run with the check off (ENGELBART_TOOLS=off) uses PATH's.
    // ENGELBART_BUILD_FAKE=1 runs the fake agent (git and records stay real), for scripted runs only.
    const gitRecord = () => tools.snapshot().tools.git;
    const gitReady = () => process.env.ENGELBART_TOOLS === 'off' || (gitRecord().installed && gitRecord().status === 'ready');
    builds = createBuilds({
      git: createGit({ gitPath: () => { const record = gitRecord(); return record.status === 'ready' && record.path ? record.path : 'git'; } }),
      runner: process.env.ENGELBART_BUILD_FAKE === '1'
        ? createFakeBuildRunner({ delayMs: Number(process.env.ENGELBART_BUILD_FAKE_MS) || 900 }) // _MS: how long a fake turn takes
        : createBuildRunner({ runDirectory: path.join(app.getPath('userData'), 'build-runs'), tools, patreon: patreonServer }), // Codex in the person's own CODEX_HOME (2026-10-07)
      readModels: () => readModels('build'),
      // Every window hears a Build's changes, and a quick task's reach the post-it it came from in every window showing
      // its project (post-its/views.cjs); what its run step opens goes to the window that asked (routeRun).
      notify: (channel, payload) => {
        if (channel === 'engelbart:build-run') { routeRun(payload); return; }
        sendToRenderer(channel, payload);
        if (channel === 'engelbart:build' && payload && payload.postItId) for (const ctx of windows.all()) ctx.postItViews.buildState(payload);
      },
      tools,
      gitReady,
      // Cloning a private library repository with the GitHub sign-in (github is made further down, long before a clone).
      githubToken: () => github.token(),
      libraryChanged, // the default repo's row made, a clone kept on its row, an agent's save_file: the sidebar reads the library again
      inspectPdf, // a pdf an agent moves into Engelbart is read for whether it is a paper
      keepDir: path.join(app.getPath('userData'), 'build-keep'), // a turn's library files kept aside (build/keep.cjs)
      runLog, // the Agent map's record of each turn (a developer copy's only; none: nothing kept)
      // The run step after a turn that ends in review (build/run-step.cjs): Claude Code on the person's subscription finds
      // what the repository runs; Engelbart starts, checks and shows it (a UI in the Stage, a terminal program in a
      // terminal of its own, an app in its window). ENGELBART_RUN_STEP=off leaves it out; a scripted run
      // (ENGELBART_BUILD_FAKE=1 or ENGELBART_RUN_FAKE=1) uses the fake agent, which needs no model.
      runStep: process.env.ENGELBART_RUN_STEP === 'off' ? null : createRunStep({
        processes: createRunProcesses({ environment: process.env, extraEnvironment: () => tools.environment() }),
        tools,
        runLog, // the Agent map's record of each run step
        ...(process.env.ENGELBART_BUILD_FAKE === '1' || process.env.ENGELBART_RUN_FAKE === '1' ? { runAgent: createFakeRunAgent(), prepareClaude: async () => ({ file: 'fake', env: {} }) } : {}),
        // The command is typed once the shell has drawn its prompt (quiet for a moment, at most 3s): typed sooner, the
        // terminal echoes it and then the shell's line editor draws it again.
        openTerminal: ({ cwd, command }) => {
          const session = manager.create({ provider: 'shell', cwd, cols: 100, rows: 30 });
          windows.own(session.id, windows.asking() || focusedWindow()); // the window whose card opened it (routeRun)
          let quiet = null;
          const type = () => { clearTimeout(quiet); clearTimeout(cap); manager.off('data', drawn); try { manager.write(session.id, `${command}\r`); } catch { /* closed already */ } };
          const drawn = (payload) => { if (payload.id !== session.id) return; clearTimeout(quiet); quiet = setTimeout(type, 150); };
          const cap = setTimeout(type, 3000);
          manager.on('data', drawn);
          return session;
        },
        closeTerminal: async (id) => { await manager.close(id); windows.forget(id); sendToRenderer('engelbart:build-run', { kind: 'closed', sessionId: id }); },
        terminalSnapshot: (id) => manager.get(id),
      }),
    });
    // Records a closed app left working are interrupted (Resume goes on), before anything lists them.
    store.context().then((ctx) => builds.reconcile(ctx)).catch(() => {});
    // A terminal's output goes to the window that holds its session; that it ended, to every window.
    manager.on('data', (payload) => windows.terminalData(payload));
    manager.on('exit', (payload) => sendToRenderer('terminal:exit', payload));
    // Each window's own Stage tabs and post-its (./windows.cjs), sending to that window alone. The post-its of windows on
    // the same project hear each other's saves (createPostItPeers).
    const postItPeers = createPostItPeers();
    windows = createWindows({
      appUrl: APP_URL,
      manager,
      onChange: () => saveWindows(),
      makeViews: (ctx) => {
        const send = (channel, payload) => windows.deliver(ctx, channel, payload);
        const postItViews = createPostItViews({
          electron: { WebContentsView, clipboard, shell: electronShell },
          getWindow: () => ctx.win,
          getContext: () => store.context(),
          send,
          buildFor: async (projectId, postItId) => {
            const list = builds.list(await store.context(), projectId).filter((task) => task.postItId === postItId);
            return list[list.length - 1] || null;
          },
          peers: postItPeers,
        });
        const titleOfPage = (url) => { try { return browserViews.titleOf(url); } catch { return ''; } };
        const browserViews = createBrowserViews({
          electron: { WebContentsView, session: electronSession, Menu, clipboard, dialog, shell: electronShell, screen: require('electron').screen },
          getWindow: () => ctx.win,
          send,
          appName: app.getName(),
          nextShortcut: () => (quickCapture ? quickCapture.binds().next : null),
          fileRoot: () => homeDir,
          onLayerChange: () => postItViews.raise(),
          partition: BROWSER_PARTITION,
          adblock: stageAdblock(),
          adult: stageAdultBlock(),
          // The @ menu in a page's note and in the popup's field (2026-11-11): the library's rows whose name holds every
          // word typed (those that start with it first), then what the search finds by what things say; with nothing
          // typed yet, the rows changed last.
          mention: async (query) => {
            const ctx = await store.context();
            const rows = await ctx.libraryDb.list();
            const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
            const when = (row) => { const v = row.updated_at || row.updatedAt || row.created_at || row.createdAt; const t = v instanceof Date ? v.getTime() : Date.parse(v); return Number.isFinite(t) ? t : 0; };
            const named = rows.filter((row) => row && row.id && words.every((w) => String(row.name || '').toLowerCase().includes(w)));
            const first = words.length ? String(query).toLowerCase() : '';
            named.sort((a, b) => (first ? Number(String(b.name || '').toLowerCase().startsWith(first)) - Number(String(a.name || '').toLowerCase().startsWith(first)) : 0) || when(b) - when(a));
            const out = named.slice(0, 8);
            if (out.length < 8 && String(query || '').trim().length >= 3) {
              try {
                const found = await searchLibrary(ctx, String(query), { limit: 8 });
                const byId = new Map(rows.map((row) => [row.id, row]));
                for (const hit of found.items) { const row = byId.get(hit.id); if (row && !out.includes(row) && out.length < 8) out.push(row); }
              } catch { /* the names found stand */ }
            }
            return out.map((row) => ({ id: row.id, name: row.name, type: row.type }));
          },
          // A loaded page's words as drawn, kept for search when the library holds the page by its address (2026-11-11,
          // context/page-texts.cjs): the page is asked for them only then.
          pageText: async (url, read) => {
            const held = await store.context();
            if (!(await knowsPage(held, url))) return;
            const text = await read();
            if (text) await keepRenderedText(held, url, text);
          },
          // A page's web highlights (MATH-54 build 2) and boxes (MATH-70): its ink as the library keeps it, the "web" list
          // in it; a box's pictures go and come back with it.
          // what Curius has on a page from other people (2026-11-22, curius.cjs network): drawn under the page's own marks
          pageTheirs: async (url) => { const net = curius ? await curius.network(url) : null; return net ? net.highlights : []; },
          // a person's Curius profile kept in the library, from the faces on a highlight (views.cjs theirsAct): a link, named for them
          saveLink: async (url, name) => { const row = await library.addItem(await store.context(), url, { name: name || null }); try { libraryChanged(); } catch { /* told at the next change */ } return row; },
          pageMarks: {
            // Each change also goes to Curius when it is connected and the page is not switched off (curius/curius.cjs):
            // after the mark is kept here, in the background, never holding the page.
            list: async (url) => {
              const ink = await library.readPageAnnotations(await store.context(), url);
              const list = ink && Array.isArray(ink.web) ? ink.web : [];
              if (curius && list.length) void curius.seen(url, list, titleOfPage(url)); // the ones from before it was connected
              return list;
            },
            add: async (url, mark, extra) => { const kept = await library.addWebMark(await store.context(), url, mark, extra); if (curius && kept) void curius.markChanged(url, mark, titleOfPage(url)); return kept; },
            remove: async (url, markId) => { const removed = await library.removeWebMark(await store.context(), url, markId); if (curius && removed) void curius.markRemoved(url, markId); return removed; },
            restore: async (url, removed) => { const kept = await library.restoreWebMark(await store.context(), url, removed); if (curius && kept && removed && removed.mark) void curius.markChanged(url, removed.mark, titleOfPage(url)); return kept; },
            // a box resized, or a note written on its card (MATH-70 build 2): → the mark as written, or null
            update: async (url, markId, patch, extra) => { const mark = await library.updateWebMark(await store.context(), url, markId, patch, extra); if (curius && mark && typeof mark === 'object' && patch && (Object.prototype.hasOwnProperty.call(patch, 'note') || Object.prototype.hasOwnProperty.call(patch, 'curius'))) void curius.markChanged(url, mark, titleOfPage(url)); return mark; },
            // the style a page's new marks get (2026-11-11): its source's (its library row's, else its address's), else
            // the one picked last (store/annotation-settings.cjs)
            style: async (url) => {
              const ctx = await store.context();
              let rowId = null;
              try { const found = await library.lookupItem(ctx, url); rowId = found && found.row ? found.row.id : null; } catch { rowId = null; }
              return annotationSettings.get(ctx, { rowId, url }).style;
            },
          },
        });
        return { browserViews, postItViews };
      },
    });
    registerTerminalIpc();
    registerWindowIpc();
    // Registered once each; every call acts on the calling window's views (a card's, on the window whose card it is).
    registerPostItIpc({
      ipcMain,
      trustedHandler,
      viewsFor: (event) => {
        const ctx = windows.of(event.sender);
        return ctx ? ctx.postItViews : windows.cardsHolding(event.sender);
      },
    });
    // Importing sign-ins from the person's browsers into the Stage (MATH-18): macOS only, and into the one shared
    // Stage session every window's tabs read. Cookie values stay here — the handlers return domains and counts. The sign-in
    // checks go through net.request, which (unlike net.fetch) says where a redirect was going (import-cookies.cjs).
    // A browser counts only while its app is installed (2026-10-12: one dragged to the Trash leaves its profiles behind):
    // looked for in /Applications first, else Spotlight asked in the background and its answer kept, never synchronously
    // (./browser/installed-apps.cjs). ENGELBART_INSTALLED_BROWSERS (bundle ids, comma-separated) stands in for it in
    // scripted runs, so they never depend on this Mac's apps.
    const installedApps = createInstalledApps({
      override: process.env.ENGELBART_INSTALLED_BROWSERS != null ? process.env.ENGELBART_INSTALLED_BROWSERS.split(',').map((id) => id.trim()).filter(Boolean) : null,
    });
    const browserInstalled = (bundle) => installedApps.has(bundle);
    const browserSettled = (bundle) => installedApps.settled(bundle);
    const cookieImport = process.platform === 'darwin' ? createCookieImport({
      supportDir: path.join(app.getPath('home'), 'Library', 'Application Support'),
      userDataDir: app.getPath('userData'),
      getSession: () => electronSession.fromPartition(BROWSER_PARTITION),
      request: (options) => net.request(options),
      keychain: keychainRunner,
      installed: browserInstalled,
      settled: browserSettled,
    }) : null;
    registerBrowserIpc({ ipcMain, trustedHandler, viewsFor: (event) => { const ctx = windows.of(event.sender); return ctx ? ctx.browserViews : null; }, cookieImport });
    // GitHub (src/main/github): default-browser sign-in with an automatic loopback return, and the token
    // that lets the library read private repositories. ENGELBART_GITHUB_* name a fake GitHub, for scripted runs only.
    const githubWeb = process.env.ENGELBART_GITHUB_WEB || null;
    const openGithubPage = (url) => electronShell.openExternal(parseExternalUrl(url).href);
    const githubBrowserAuth = createBrowserAuth({ ...(process.env.ENGELBART_GITHUB_BROKER ? { broker: process.env.ENGELBART_GITHUB_BROKER } : {}) });
    // An unpackaged copy may run sandboxes on the developer's own E2B_API_KEY (the process environment only, never a
    // file); a release never does.
    const devE2bKey = app.isPackaged ? null : process.env.E2B_API_KEY || null;
    // MATH-111: the repositories on this Mac whose GitHub remotes name the organizations the person works in, as Connect
    // finds them before anything is picked (connect/scan.cjs localRepos), read again at most every five minutes. One under
    // ~/Desktop, ~/Documents or ~/Downloads is left out unless macOS already let Engelbart read that folder (MATH-110,
    // asked on Connect's choose screen): signing in never makes macOS ask for those folders (Connect's scan adds the ones
    // the person picked).
    // Read in the scanner process (./connect/scan-child.cjs): 4 s of session files froze the window here. The last answer
    // is used while a new one is read.
    let macRepos = { at: 0, dirs: [], reading: false };
    const macRepoDirs = () => {
      if (Date.now() - macRepos.at > 5 * 60_000 && !macRepos.reading) {
        macRepos.reading = true;
        const dataRoot = store.config().dataRoot;
        scanner.run('localRepos', { homeDir, access: accessSpec(folderAccess.guard({ homeDir, dataRoot }), dataRoot) })
          .then((repos) => { macRepos = { at: Date.now(), dirs: (Array.isArray(repos) ? repos : []).filter((repo) => repo.checked).map((repo) => repo.path), reading: false }; })
          .catch(() => { macRepos = { ...macRepos, at: Date.now(), reading: false }; });
      }
      return macRepos.dirs;
    };
    const github = createGithub({
      settings: () => {
        const chosen = store.config().github || {};
        return { clientId: process.env.ENGELBART_GITHUB_CLIENT_ID || chosen.clientId, appSlug: process.env.ENGELBART_GITHUB_APP_SLUG || chosen.appSlug };
      },
      // Each data root keeps its own sign-in (2026-09-28): test mode starts signed out after "Start as a new user"; the real
      // root's file is where it always was.
      file: () => path.join(store.config().dataRoot, 'github.json'),
      crypt: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
        decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
      },
      openVerification: openGithubPage,
      // Right after a fresh sign-in, the App's install page, for the organizations it cannot see yet.
      openInstall: openGithubPage,
      localOrgs: ({ login, dirs = [] }) => macOrgs([...macRepoDirs(), ...dirs], { login }),
      browserAuth: () => (process.env.ENGELBART_GITHUB_CLIENT_ID || (store.config().github || {}).clientId) === GITHUB_CLIENT_ID ? githubBrowserAuth : null,
      onConnected: () => {
        void e2bKey.get().catch(() => {}); // early, so the first sandbox need not wait; it asks again if this failed
        const ctx = focusedWindow();
        if (ctx && !ctx.win.isDestroyed()) { if (ctx.win.isMinimized()) ctx.win.restore(); ctx.win.show(); ctx.win.focus(); }
      },
      // Signing out (or a sign-in that expired) drops the E2B key, and stops the sandboxes started with it. Signed out
      // there are none, so a repeat is a no-op; a developer's own key (devE2bKey) is not tied to the sign-in at all.
      onChange: (status) => {
        if (!status.connected) { e2bKey.forget(); if (!devE2bKey) sandbox?.signedOut().catch(() => {}); }
        sendToWindow('engelbart:github', status);
      },
      ...(githubWeb ? { web: githubWeb, api: process.env.ENGELBART_GITHUB_API || githubWeb } : {}),
    });
    // Zotero (src/main/zotero, MATH-65): default-browser sign-in through the broker on engelbart.mathetic.com, the API key
    // kept encrypted in <dataRoot>/zotero.json beside github.json. ENGELBART_ZOTERO_BROKER and ENGELBART_ZOTERO_API name a
    // fake broker and a fake api.zotero.org, for scripted runs only.
    const zoteroBrowserAuth = createZoteroBrowserAuth({ ...(process.env.ENGELBART_ZOTERO_BROKER ? { broker: process.env.ENGELBART_ZOTERO_BROKER } : {}) });
    const zotero = createZotero({
      file: () => path.join(store.config().dataRoot, 'zotero.json'),
      crypt: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
        decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
      },
      browserAuth: () => zoteroBrowserAuth,
      openAuthorize: (url) => electronShell.openExternal(parseExternalUrl(url).href),
      onConnected: () => {
        const ctx = focusedWindow();
        if (ctx && !ctx.win.isDestroyed()) { if (ctx.win.isMinimized()) ctx.win.restore(); ctx.win.show(); ctx.win.focus(); }
        void zoteroLibrary.sync().catch(() => {}); // the library, mirrored as soon as it is connected
      },
      onChange: () => sendToWindow('engelbart:zotero', zoteroStatus()),
      ...(process.env.ENGELBART_ZOTERO_API ? { api: process.env.ENGELBART_ZOTERO_API } : {}),
    });
    // The connected library, mirrored in <dataRoot>/.zotero/ (src/main/zotero/sync.cjs, MATH-65 build 2) for Bart and the
    // @ menu: synced after connecting, a little after launch when connected, and from the Zotero row's "Sync now". The key
    // goes to api.zotero.org only. ENGELBART_ZOTERO_STORAGE names Zotero's storage folder when not ~/Zotero/storage.
    // Build 3: synced every 10 minutes while the app is open, and when a window comes to the front if the last sync was
    // over 2 minutes ago (one at a time; an unchanged library is one 304). A free copy of an item with no pdf is looked
    // for through OpenAlex (zotero/oa.cjs) when it is mentioned or its chip clicked; the chip is told while it runs.
    // ENGELBART_OPENALEX_API names a fake OpenAlex, for scripted runs only.
    // Build 4: Semantic Scholar and arXiv after OpenAlex (ENGELBART_SEMANTIC_SCHOLAR_API, ENGELBART_ARXIV_API and
    // ENGELBART_ARXIV name fakes, for scripted runs only). A paper whose chip opened its page in the browser has its pdf
    // waited for in the Downloads folder for 10 minutes (zotero/downloads.cjs); one that is the paper is copied in, opened
    // in the Stage of the window focused last, and the app comes to the front. The waits end when the app quits.
    // Build 5: the groups the person is in are mirrored too, each in .zotero/groups/<groupID>/, on the same clock; the
    // channels below carry an item's ref (`g<groupID>:<key>` for a group's item, its key for My Library's).
    zoteroLibrary = createZoteroSync({
      root: () => zoteroMirrorDir(store.config().dataRoot),
      account: () => { const key = zotero.key(); return key ? { userID: zotero.status().userID, key } : null; },
      onChange: () => sendToWindow('engelbart:zotero', zoteroStatus()),
      onFinding: (key, finding) => sendToWindow('engelbart:zotero-finding', { key, finding }),
      ...(process.env.ENGELBART_ZOTERO_API ? { api: process.env.ENGELBART_ZOTERO_API } : {}),
      ...(process.env.ENGELBART_ZOTERO_STORAGE ? { storageDir: process.env.ENGELBART_ZOTERO_STORAGE } : {}),
      ...(process.env.ENGELBART_OPENALEX_API ? { openAlex: process.env.ENGELBART_OPENALEX_API } : {}),
      ...(process.env.ENGELBART_SEMANTIC_SCHOLAR_API ? { semanticScholar: process.env.ENGELBART_SEMANTIC_SCHOLAR_API } : {}),
      ...(process.env.ENGELBART_ARXIV_API ? { arxivApi: process.env.ENGELBART_ARXIV_API } : {}),
      ...(process.env.ENGELBART_ARXIV ? { arxiv: process.env.ENGELBART_ARXIV } : {}),
      downloadsDir: () => app.getPath('downloads'),
      onWaiting: (key, waiting) => sendToWindow('engelbart:zotero-waiting', { key, waiting }),
      onDownloaded: (key, copy) => {
        const ctx = focusedWindow();
        if (ctx && !ctx.win.isDestroyed()) windows.send(ctx, 'engelbart:zotero-downloaded', { key, path: copy.path });
        showWindow();
        if (process.platform === 'darwin') app.focus({ steal: true });
      },
    });
    app.on('will-quit', () => zoteroLibrary.stopWatching());
    const zoteroStatus = () => { const status = zotero.status(); return { ...status, sync: status.connected ? zoteroLibrary.status() : null }; };
    const zoteroConnected = () => { try { return !!zotero.key(); } catch { return false; } };
    setTimeout(() => { if (zoteroConnected()) void zoteroLibrary.autoSync().catch(() => {}); }, 4000);
    const zoteroSchedule = scheduleZoteroSyncs(zoteroLibrary, { connected: zoteroConnected });
    app.on('browser-window-focus', () => zoteroSchedule.focus());
    // The E2B API key for whoever is signed in (src/main/github/e2b-key.cjs), in memory only, and the only key the sandbox
    // worker gets (sandbox/manager.cjs). ENGELBART_E2B_KEY_HOST is for scripted runs only.
    const e2bKey = createE2bKey({
      github,
      version: app.getVersion(),
      override: devE2bKey,
      ...(process.env.ENGELBART_E2B_KEY_HOST ? { host: process.env.ENGELBART_E2B_KEY_HOST } : {}),
    });
    // E2B previews (src/main/sandbox; docs/sandbox-runs.md): a saved GitHub repository cloned, set up and served in an E2B
    // sandbox. Progress goes to the window on every screen, not only once a terminal is attached. ENGELBART_SANDBOXES=off
    // turns them off, for scripted runs only.
    sandbox = process.env.ENGELBART_SANDBOXES === 'off' ? null : createSandboxManager({
      secure: safeStorage,
      notify: (event) => sendToWindow('engelbart:sandbox-progress', event),
      e2bKey: () => e2bKey.get(),
      githubLogin: () => github.status().login,
      // A new run waits until Claude Code is signed in to a subscription, which does its setup (sandbox/manager.cjs).
      claudeReady: () => prepareLocalClaude(),
      // A repository used from a terminal: its shell, in the terminal pane of the window that opened it. Main ending one
      // (Stop, Retry, release) takes its tab away, as a Build's run step does with its terminal programs.
      terminals: createSandboxTerminals({
        sessions: () => manager,
        own: (id) => {
          const target = windows.asking() || focusedWindow();
          if (!target) return;
          const left = windows.own(id, target);
          if (left) windows.deliver(left, 'engelbart:build-run', { kind: 'closed', sessionId: id });
        },
        closed: (id) => { windows.forget(id); sendToRenderer('engelbart:build-run', { kind: 'closed', sessionId: id }); },
      }),
      // A private repository reaches its sandbox as a one-archive download link, never as the sign-in (github/repo-access.cjs).
      repoAccess: createRepoAccess({
        token: () => github.token(),
        installUrl: () => github.status().installUrl,
        ...(githubWeb ? { api: process.env.ENGELBART_GITHUB_API || githubWeb } : {}),
      }),
    });
    // The Overleaf projects open in the Stage (MATH-65): each one's copy is downloaded with the Stage's own session, the
    // sign-in the person made there, so no cookie leaves it.
    const overleafStage = createOverleafStage({ copies: createOverleafCopies({ fetch: (url, init) => electronSession.fromPartition(BROWSER_PARTITION).fetch(url, init) }) });
    // Connect your library (src/main/connect, 2026-10-07): the chat of onboarding and of a one-time popup, in every library
    // since 2026-10-08. A librarian agent asks what should come in; survey, recall and import agents do the work in the background
    // on the person's subscription, pinned to Sonnet high or Sol high. They read this Mac, use Engelbart's own hidden
    // browser on the Stage's sign-ins (./connect/browser.cjs: never the screen), the connectors Engelbart signs in to
    // (Granola, Notion) and macOS Automation (Apple Notes), and write only through Engelbart's import tools; then MEMORY.md.
    // Its events go to the windows directly: the onboarding screen never attaches a terminal. ENGELBART_CONNECT_FAKE=1 (or
    // ENGELBART_BART_FAKE=1) runs it with no model.
    const connectFake = process.env.ENGELBART_CONNECT_FAKE === '1' || process.env.ENGELBART_BART_FAKE === '1';
    // Scripted runs of onboarding's connect edge cases (2026-10-14): the fake agents run only while the pretend machine's
    // Claude Code or Codex could (ENGELBART_TOOLS_FAKE), and which can is the tool check's answer, not "both".
    const cliFake = connectFake && !!toolsFake && process.env.ENGELBART_CONNECT_FAKE_CLI === '1';
    const crypt = {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
      decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
    };
    // A page Engelbart opens for the person to act on (a connector's consent, round 3): in the browser they chose for their
    // sign-ins, not macOS's default (which need not be it). Set once that choice is known (onboardingBrowsers, below).
    let openChosen = (url) => electronShell.openExternal(parseExternalUrl(url).href);
    const connectors = createConnectors({
      file: () => path.join(store.config().dataRoot, 'connectors.json'),
      crypt,
      openExternal: (url) => openChosen(url),
      onChange: (status) => sendToWindow('engelbart:connectors', status),
      // The connectors the person signed in to in their own Claude Code or Codex (round 3: Granola "headlessly").
      own: createOwnConnectors({
        homeDir,
        codexList: () => new Promise((resolve, reject) => {
          execFile('codex', ['mcp', 'list', '--json'], { env: { ...process.env, ...(tools ? tools.environment() : {}) }, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
        }),
      }),
    });
    const agentBrowser = createAgentBrowser({
      BrowserWindow,
      getSession: () => electronSession.fromPartition(BROWSER_PARTITION),
      userAgent: (ua) => cleanUserAgent(ua),
      log: (jobId, text) => { if (connect) connect.logJob(jobId, text); },
      onClosed: (jobId) => { if (connect) connect.windowClosed(jobId); },
      headless: process.env.ENGELBART_HEADLESS === '1',
    });
    const appleNotes = createAppleNotes();
    // A web app's sign-in in the person's default browser, brought over into the Stage's session the agents use
    // (./connect/web-signin.cjs). Its own importer remembers a browser's Keychain key while Engelbart runs, so macOS asks once
    // however often it looks again. The person was told macOS would ask (the choose screen's panel, 2026-10-10), so its
    // prompt waits ten minutes for them rather than one.
    const keychainKeys = new Map();
    // Import your context's remembered answers (./onboarding/prefs.cjs), in the data root open now.
    const prefs = {
      get: () => { try { return onboardingPrefs.get(store.config().dataRoot); } catch { return {}; } },
      set: (patch) => onboardingPrefs.set(store.config().dataRoot, patch),
    };
    // The browser whose sign-ins Engelbart uses (2026-10-13): the person's pick, else macOS's default; only installed
    // ones are offered. ENGELBART_ONBOARDING_BROWSERS (ids, the default first) stands in for this Mac in scripted runs.
    const macDefaultBrowser = () => { try { return app.getApplicationNameForProtocol('https://'); } catch { return ''; } };
    const onboardingBrowsers = createBrowsers({
      installedApps,
      defaultName: macDefaultBrowser,
      prefs,
      override: process.env.ENGELBART_ONBOARDING_BROWSERS != null ? process.env.ENGELBART_ONBOARDING_BROWSERS.split(',').map((id) => id.trim()).filter(Boolean) : null,
      // Each browser's profiles, Allow's one macOS prompt, and Safari's Full Disk Access (2026-10-16, C4/C5): webSignIn and
      // diskAccess are made below, and only asked once the window calls.
      profilesOf: (id) => webSignIn.profilesOf(id),
      unlock: (id) => webSignIn.unlockBrowser(id),
      diskAccess: () => diskAccess.status(),
    });
    openChosen = (url) => new Promise((resolve, reject) => {
      const remembered = (prefs.get() || {}).browser || null;
      const bundle = remembered ? bundleOf(remembered) : null;
      if (!bundle || process.platform !== 'darwin') { electronShell.openExternal(parseExternalUrl(url).href).then(resolve, reject); return; }
      execFile('open', ['-b', bundle, parseExternalUrl(url).href], (error) => (error ? reject(error) : resolve()));
    });
    const webSignIn = createWebSignIn({
      cookieImport: process.platform === 'darwin' ? createCookieImport({
        // The home Engelbart was given (ENGELBART_HOME_DIR in scripted runs, so they never read this Mac's browsers).
        supportDir: path.join(homeDir, 'Library', 'Application Support'),
        userDataDir: app.getPath('userData'),
        getSession: () => electronSession.fromPartition(BROWSER_PARTITION),
        // A copy is checked before it counts (2026-10-12): Google's check page over the Stage's session.
        request: (options) => net.request(options),
        installed: browserInstalled,
        settled: browserSettled,
        keychain: (name) => {
          if (!keychainKeys.has(name)) keychainKeys.set(name, keychainRunner(name, undefined, { timeoutMs: 10 * 60_000 }).catch((error) => { keychainKeys.delete(name); throw error; }));
          return keychainKeys.get(name);
        },
      }) : null,
      // The browser the person picked for their sign-ins (Import your context), else macOS's default (2026-10-13: "Claude
      // sign-in opened in Chrome, but his keychain credentials were in Arc"): read first, and where sign-in pages open.
      defaultBrowser: () => onboardingBrowsers.preferredName() || macDefaultBrowser(),
      // The "default" above is the browser the person chose: its pages open there, not in macOS's default (round 3).
      openExternal: (url) => openChosen(url),
      // A browser other than the default (Safari's cookies can't be read): `open -b <bundle id> <url>`.
      openIn: (browserId, url) => new Promise((resolve, reject) => {
        const bundle = bundleOf(browserId);
        if (!bundle) { reject(new Error(`No way to open ${browserId}`)); return; }
        execFile('open', ['-b', bundle, parseExternalUrl(url).href], (error) => (error ? reject(error) : resolve()));
      }),
      // A page in one profile of a Chromium browser (C8): `open -n -b <bundle> --args --profile-directory=<id> <url>`.
      openInProfile: (browserId, profileId, url) => new Promise((resolve, reject) => {
        const bundle = bundleOf(browserId);
        if (!bundle) { reject(new Error(`No way to open ${browserId}`)); return; }
        execFile('open', profileOpenArgs(bundle, profileId, parseExternalUrl(url).href), (error) => (error ? reject(error) : resolve()));
      }),
      getSession: () => electronSession.fromPartition(BROWSER_PARTITION),
      // The profile picked when several hold a sign-in, in <dataRoot>/.connect/signin-profiles.json (ids only).
      picks: createSigninProfiles({ dataRoot: () => store.config().dataRoot }),
      // The browser, profile and Keychain answer onboarding remembered (2026-10-16, C4-C6): the only ones a copy uses.
      chosen: () => { const kept = prefs.get() || {}; return { browser: kept.browser || null, profile: kept.profile || null, keychain: kept.keychain || null }; },
      // Every sign-in check's answer in the Agent trace too (C2: its status and where a redirect went).
      log: (text, detail) => {
        console.warn(`[connect] ${text}`);
        if (detail && detail.kind === 'signin-check') { try { trace.event({ kind: 'signin-check', text, detail }); } catch { /* the trace is made below */ } }
      },
    });
    // A sign-in made in Engelbart's own browser (the choose screen's "Sign in", ./connect/signin-window.cjs): on the Mac when
    // no browser of the person's holds one to bring over or they turned its sign-ins down, and every sign-in elsewhere.
    const signInWindow = createSignInWindow({
      BrowserWindow,
      getParent: dialogWindow,
      getSession: () => electronSession.fromPartition(BROWSER_PARTITION),
      userAgent: (ua) => cleanUserAgent(ua),
      signedIn: (name) => webSignIn.signedIn(name),
      headless: process.env.ENGELBART_HEADLESS === '1',
    });
    // The providers whose CLI can run now (the tool check), as Connect names them; before the first check, both.
    const connectReady = () => {
      if (connectFake && !cliFake) return ['anthropic', 'openai'];
      const usable = tools && typeof tools.usableAgents === 'function' ? tools.usableAgents() : null;
      if (usable === null) return ['anthropic', 'openai'];
      // One updating itself in the background (or about to) can run Connect's agents too (2026-10-13: the update never
      // holds onboarding).
      const snap = tools.snapshot();
      const updating = ['claude', 'codex'].filter((name) => { const tool = snap.tools[name]; return tool && tool.installed && (tool.status === 'updating' || (tool.status === 'outdated' && tool.autoUpdate)); });
      return [...new Set([...usable, ...updating])].map((name) => (name === 'claude' ? 'anthropic' : 'openai'));
    };
    // The Agent trace (./onboarding/trace.cjs): every turn of Connect's and Import your context's agents, and the
    // dispatching around them, in <dataRoot>/.connect/trace; View ▸ Agent Trace shows it.
    const trace = createTrace({ dataRoot: () => store.config().dataRoot, notify: (entry) => { if (traceWindow) traceWindow.send(entry); } });
    traceWindow = createTraceWindow({ BrowserWindow, dialog, trace, traceDir: () => path.join(store.config().dataRoot, '.connect', 'trace'), reveal: (dir) => { fs.mkdirSync(dir, { recursive: true }); electronShell.openPath(dir); } });
    // Browser agents (./onboarding/browser-agents.cjs, 2026-10-13): the web apps' imports in the person's own browser, run in
    // the Engelbart terminal (./terminal/agent-terminal.cjs) as a terminal pane's session is. ENGELBART_BROWSER_AGENTS
    // ('allowed' | 'ask' | 'none') stands in for this Mac in scripted runs.
    const browserAgents = createBrowserAgents({ homeDir, prefs, fake: process.env.ENGELBART_BROWSER_AGENTS || (connectFake ? 'none' : '') });
    const agentTerminal = createAgentTerminal({ environment: environmentForSessions(process.env, app.getPath('userData')), extraEnvironment: () => tools.environment() });
    // The person's browser brought forward when they press Open on a browser agent's sign-in card: the agent's tab is there.
    const openBrowserApp = (id) => new Promise((resolve, reject) => {
      const known = importBrowserById(id);
      const args = known ? ['-b', known.bundle] : id === 'vivaldi' ? ['-a', 'Vivaldi'] : null;
      if (!args || process.platform !== 'darwin') { reject(new Error('Unknown browser')); return; }
      execFile('/usr/bin/open', args, { timeout: 10_000 }, (error) => (error ? reject(error) : resolve(true)));
    });
    const connectAgents = trace.wrap(connectFake
      ? (cliFake ? createCliGatedAgents(createFakeConnectAgents({ delayMs: Number(process.env.ENGELBART_CONNECT_FAKE_MS) || 700 }), toolsFake.state, { refuse: String(process.env.ENGELBART_CONNECT_FAKE_REFUSE || '').split(',').filter(Boolean) }) : createFakeConnectAgents({ delayMs: Number(process.env.ENGELBART_CONNECT_FAKE_MS) || 700 }))
      : createConnectAgents({ runDirectory: path.join(app.getPath('userData'), 'connect-runs'), interviewHome: path.join(app.getPath('userData'), 'codex-home-connect'), importHome: path.join(app.getPath('userData'), 'codex-home-connect-import'), tools, terminal: agentTerminal }));
    connect = createConnect({
      agents: connectAgents,
      trace,
      models: () => readModels('build'),
      ready: connectReady,
      // a run waiting for its provider (session.cjs holdForProvider): that CLI is checked again, so its rows say why
      providerCheck: (provider) => tools.check([provider === 'openai' ? 'codex' : 'claude']),
      context: () => store.context(),
      homeDir,
      // connect(): an import step's Sign in starts Engelbart's own sign-in here in main (2026-10-14); ready(): the
      // library's sync, which the Zotero tools wait for before a first read
      zotero: {
        status: () => zotero.status(),
        root: () => (zotero.status().connected ? zoteroLibrary.root() : null),
        download: (key, filename) => zoteroLibrary.download(key, filename),
        connect: () => zotero.connect(),
        ready: () => zoteroLibrary.autoSync(),
      },
      github: { status: () => github.status(), repos: (options) => github.repos(options), connect: () => github.connect() },
      deps: { describe: createDescriber({ fetch: pageFetch }), identifyRepo: createRepoIdentifier({ auth: github.authHeaders }), inspectPdf, onAdded: libraryChanged, onPdf: pdfAdded },
      notify: (snapshot) => sendToWindow('engelbart:connect', snapshot),
      // What came in joined the Welcome workspace (connect/session.cjs placeRows): its sidebar reads it again.
      placed: (projectId) => sendToWindow('engelbart:project-changed', { projectId }),
      openBridge: openToolBridge,
      browser: agentBrowser,
      connectors,
      appleNotes,
      webSignIn,
      signInWindow,
      browserAgents,
      openBrowserApp,
    });
    // The apps Engelbart's browser holds a sign-in for (their sign-in cookie in the Stage's session): ticked on the choose
    // screen, as an app found on this Mac is.
    const connectSignedIn = async () => {
      const cookies = electronSession.fromPartition(BROWSER_PARTITION).cookies;
      const out = [];
      for (const [name, [domain, pattern]] of Object.entries(SIGN_IN_COOKIES)) {
        if (!CONNECT_APPS[name]) continue;
        const held = await cookies.get({ domain }).catch(() => []);
        if (held.some((cookie) => pattern.test(cookie.name))) out.push(name);
      }
      return out;
    };
    // Import your context (2026-10-13): which provider runs its agents (both subscribed: asked once), the project and
    // tool discovery agents (started the moment Import context is pressed). ENGELBART_PROVIDERS_FAKE and
    // ENGELBART_DISK_ACCESS stand in for this Mac in scripted runs.
    const onboardingProviders = createProviders({ tools, prefs, homeDir, fake: process.env.ENGELBART_PROVIDERS_FAKE || (connectFake && !cliFake ? 'both' : ''), ...(toolsFake ? { run: toolsFake.execFile } : {}) });
    // Already allowed to read every folder macOS guards (the person granted it on their own; nothing asks for it, 2026-10-15):
    // the folders count as allowed for Connect's guard, and the import's folder popup is not needed.
    let diskGranted = false;
    const diskAccess = createDiskAccess({ homeDir });
    // Granted (this process can read what it guards): the four folders count as allowed for Connect's guard too (MATH-110),
    // so no agent is kept out of them and no folder prompt comes up.
    void diskAccess.status().then((status) => {
      diskGranted = !!(status && status.granted);
      if (diskGranted) { try { folderAccess.writeAnswers(store.config().dataRoot, Object.fromEntries(folderAccess.protectedFolders({ homeDir }).map((folder) => [folder.id, 'allowed']))); } catch { /* the guard asks as before */ } }
    }).catch(() => {});
    const discovery = createDiscovery({
      agents: connectAgents,
      models: () => readModels('build'),
      context: () => store.context(),
      homeDir,
      providers: onboardingProviders,
      webSignIn,
      cookieImport: process.platform === 'darwin' ? createCookieImport({ supportDir: path.join(homeDir, 'Library', 'Application Support'), userDataDir: app.getPath('userData'), getSession: () => electronSession.fromPartition(BROWSER_PARTITION), request: (options) => net.request(options), installed: browserInstalled, settled: browserSettled, keychain: (name) => { if (!keychainKeys.has(name)) keychainKeys.set(name, keychainRunner(name, undefined, { timeoutMs: 10 * 60_000 }).catch((error) => { keychainKeys.delete(name); throw error; })); return keychainKeys.get(name); } }) : null,
      agentBrowser,
      openBridge: openToolBridge,
      zotero: { status: () => zotero.status() },
      zoteroRoot: () => (zotero.status().connected ? zoteroLibrary.root() : null),
      github: { status: () => github.status(), repos: (options) => github.repos(options) },
      connectors,
      deps: { describe: createDescriber({ fetch: pageFetch }), identifyRepo: createRepoIdentifier({ auth: github.authHeaders }), inspectPdf, onAdded: libraryChanged, onPdf: pdfAdded },
      notify: (state) => sendToWindow('engelbart:discovery', state),
      trace,
      access: (ctx) => folderAccess.guard({ homeDir, dataRoot: ctx.dataRoot, ...(diskGranted ? { answers: Object.fromEntries(folderAccess.protectedFolders({ homeDir }).map((folder) => [folder.id, 'allowed'])) } : {}) }),
      existingProjects: async (ctx) => (await projects.listProjects(ctx)).map((project) => project.name),
      scanner,
    });
    // The trace window's own calls: from that window only.
    const fromTrace = (handler) => async (event, ...args) => {
      if (!traceWindow || !traceWindow.isOpen() || BrowserWindow.fromWebContents(event.sender) == null || !event.sender.getURL().startsWith('file:') || !event.sender.getURL().endsWith('/trace.html')) throw new Error('Not the trace window');
      return handler(...args);
    };
    ipcMain.handle('trace:list', fromTrace(() => traceWindow.list()));
    ipcMain.handle('trace:save', fromTrace((html) => traceWindow.save(html)));
    ipcMain.handle('trace:reveal', fromTrace(() => traceWindow.revealFolder()));
    app.on('will-quit', () => connect.suspendAll());
    // Curius (2026-11-11): the Stage session's sign-in to curius.app is the connection; a sign-in is made in Engelbart's
    // own sign-in window on that session, which closes itself once the site's cookie is there.
    // The Stage's sign-ins, best first as Curius's extension picks (2026-12-11): the one for curius.app itself, then the newest.
    const curiusCookie = async () => {
      try { const found = await electronSession.fromPartition(BROWSER_PARTITION).cookies.get({ url: CURIUS_ORIGIN, name: CURIUS_COOKIE }); return rankedCuriusSignIns(found.map((c) => ({ token: c.value, hostOnly: c.hostOnly === true }))).map((e) => e.token); } catch { return []; }
    };
    // Chrome's sign-in to Curius (2026-12-11, Hudson: "Add the ability for Curious to take Chrome sign-in"), on a Mac: read
    // when the Stage's is refused or missing. Chrome's Keychain key is asked as Connect your library's is, kept while
    // Engelbart runs (keychainKeys), so macOS asks once; the home is ENGELBART_HOME_DIR's in scripted runs.
    const curiusChrome = process.platform === 'darwin' ? createChromeSignIn({
      supportDir: path.join(homeDir, 'Library', 'Application Support'),
      keychain: (name) => {
        if (!keychainKeys.has(name)) keychainKeys.set(name, keychainRunner(name, undefined, { timeoutMs: 10 * 60_000 }).catch((error) => { keychainKeys.delete(name); throw error; }));
        return keychainKeys.get(name);
      },
    }) : null;
    curius = createCurius({
      fetch: (url, init) => electronSession.fromPartition(BROWSER_PARTITION).fetch(url, init),
      cookie: curiusCookie,
      // the page's own words, from whichever window has it open (Curius wants them with a page it saves)
      pageWords: async (url) => {
        for (const ctx of windows.all()) {
          if (!ctx.browserViews || typeof ctx.browserViews.wordsOf !== 'function') continue;
          const words = await ctx.browserViews.wordsOf(url).catch(() => '');
          if (words && words.trim()) return words;
        }
        return '';
      },
      dataRoot: async () => (await store.context()).dataRoot,
      // `signedInNow`, from curius.cjs: a sign-in other than one Curius refused (2026-12-11: the window took a refused
      // cookie for "signed in" and closed at once)
      signIn: ({ signedInNow } = {}) => signInWindow.openUntil({ name: 'Curius', url: `${CURIUS_ORIGIN}/extension-login`, signedInNow: signedInNow || (async () => (await curiusCookie()).length > 0) }),
      // Chrome's sign-in, the first Curius takes kept as the Stage's: written for curius.app itself (host-only), so it is the
      // one sent from then on and curius.app in a Stage tab is signed in with it too
      ...(curiusChrome ? {
        fromBrowser: () => curiusChrome.tokens(),
        browserName: curiusChrome.name,
        keep: async (entry) => {
          const jar = electronSession.fromPartition(BROWSER_PARTITION).cookies;
          await jar.set({ url: CURIUS_ORIGIN, name: CURIUS_COOKIE, value: entry.token, path: '/', secure: true, httpOnly: entry.httpOnly !== false, sameSite: entry.sameSite && entry.sameSite !== 'unspecified' ? entry.sameSite : 'lax', ...(entry.expires > 0 ? { expirationDate: entry.expires } : {}) });
          try { await jar.flushStore(); } catch { /* written; kept on disk at the next flush */ }
        },
      } : {}),
      // the person's website (curius/website.cjs): a git repository of theirs on this Mac; its folder chosen here
      website: createWebsite(),
      pickFolder: async () => {
        const parent = BrowserWindow.getFocusedWindow();
        const options = { title: 'Choose your website’s folder', buttonLabel: 'Choose', properties: ['openDirectory'], defaultPath: app.getPath('home') };
        const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        return result.canceled || !result.filePaths.length ? '' : result.filePaths[0];
      },
      // a sign-in Curius refused, let go when the person presses Connect, so that curius.app asks them to sign in again
      forget: () => electronSession.fromPartition(BROWSER_PARTITION).cookies.remove(CURIUS_ORIGIN, CURIUS_COOKIE),
      off: async (url) => {
        const ctx = await store.context();
        let rowId = null;
        try { const found = await library.lookupItem(ctx, url); rowId = found && found.row ? found.row.id : null; } catch { rowId = null; }
        return annotationSettings.get(ctx, { rowId, url }).curiusOff === true;
      },
      // every saved page with ink, for "connect retrospectively": a web page's highlights, and (2026-11-12) a pdf's when
      // the pdf has an address on the web: all that Hudson had annotated before was pdfs, and none of it went. A pdf's
      // list is all it has (`whole`), so a highlight Curius was sent and that is gone here is removed there.
      past: async () => {
        const ctx = await store.context(), pages = [];
        for (const row of await ctx.libraryDb.list()) {
          if (!row || !row.url) continue;
          let ink = null;
          try { ink = await library.readAnnotations(ctx, row.id); } catch { ink = null; }
          if (!ink || typeof ink !== 'object') continue;
          if (Array.isArray(ink.web) && ink.web.length) pages.push({ url: row.url, title: row.name || '', marks: ink.web });
          if (row.type === 'pdf') { const marks = paperMarks(ink); if (marks.length) pages.push({ url: row.url, title: row.name || '', marks, whole: true }); }
        }
        return pages;
      },
      onChange: (status) => {
        sendToWindow('engelbart:curius', status);
        // reading switched on or off, or connected or not: every open page asks again what Curius has on it
        const reads = status && status.connected && status.read ? (status.everyone ? 'everyone' : 'followed') : '';
        if (reads !== curiusReads) { curiusReads = reads; for (const ctx of windows.all()) if (ctx.browserViews && ctx.browserViews.theirsChanged) ctx.browserViews.theirsChanged(); }
      },
      log: (...args) => console.warn(...args),
    });
    // A checkout started by `npm run dev:real` (ENGELBART_OWN_COOKIES=1) takes the installed app's Stage sign-ins, once
    // (./browser/own-cookies.cjs): its own cookie store is apart from the package's, and every site asked to be signed
    // in to again. macOS asks to allow the app's key the first time. Only counts are logged.
    if (!app.isPackaged && process.platform === 'darwin' && process.env.ENGELBART_OWN_COOKIES === '1') {
      void require('./browser/own-cookies.cjs').bringOwnCookies({ userDataDir: app.getPath('userData'), getSession: () => electronSession.fromPartition(BROWSER_PARTITION) })
        .then((got) => { if (got.status !== 'before') console.log(`[engelbart] the installed app's Stage sign-ins: ${got.status}, ${got.imported} brought, ${got.skipped} left`); })
        .catch((error) => console.warn(`[engelbart] the installed app's Stage sign-ins were not brought: ${error.message}`));
    }
    // what Curius was not sent before (a call that failed, a launch without the network) goes a while after launch
    setTimeout(() => { if (curius) void curius.sweep().catch(() => {}); }, 20000).unref();
    // Patreon (2026-12-18, patreon/patreon.cjs): the Stage's sign-in first; Chrome's, read as Curius's is (the Keychain
    // key asked once while Engelbart runs, keychainKeys), when the Stage's opens fewer posts, and then kept as the Stage's.
    if (patreonOn()) {
      const patreonChrome = process.platform === 'darwin' ? createChromeSignIn({
        supportDir: path.join(homeDir, 'Library', 'Application Support'),
        keychain: (name) => {
          if (!keychainKeys.has(name)) keychainKeys.set(name, keychainRunner(name, undefined, { timeoutMs: 10 * 60_000 }).catch((error) => { keychainKeys.delete(name); throw error; }));
          return keychainKeys.get(name);
        },
        cookie: { hosts: ['www.patreon.com', '.patreon.com'], name: 'session_id' },
      }) : null;
      const patreon = createPatreon({
        dir: patreonDir(),
        fetch: (url, init) => electronSession.fromPartition(BROWSER_PARTITION).fetch(url, init),
        ...(patreonChrome ? {
          fromBrowser: () => patreonChrome.tokens(),
          // written for www.patreon.com itself (host-only), as Chrome keeps it, so a Patreon tab on the Stage is signed in too
          keep: async (entry) => {
            const jar = electronSession.fromPartition(BROWSER_PARTITION).cookies;
            await jar.set({ url: 'https://www.patreon.com', name: 'session_id', value: entry.token, path: '/', secure: true, httpOnly: entry.httpOnly !== false, sameSite: entry.sameSite && entry.sameSite !== 'unspecified' ? entry.sameSite : 'lax', ...(entry.expires > 0 ? { expirationDate: entry.expires } : {}) });
            try { await jar.flushStore(); } catch { /* written; kept on disk at the next flush */ }
          },
        } : {}),
        log: (line) => console.log(`[engelbart] ${line}`),
      });
      // After each fetch, failed or not (the tools' server may have fetched in Claude Code meanwhile), every post kept goes
      // into the library: new ones added, changed ones kept again, summaries written while summaries are on.
      const toLibrary = async () => {
        const report = await addPatreonPosts(await store.context(), patreonDir(), {
          summarize: process.env.ENGELBART_SUMMARIES !== 'off' ? librarySummarize : null,
          systemPrompt: (ctx) => summaryInstructions(ctx.dataRoot),
          onChange: () => libraryChanged(),
          log: (line) => console.warn(`[engelbart] [patreon] ${line}`),
        });
        if (report.added || report.texts || report.summarized || report.failed.length) console.log(`[engelbart] [patreon] library: ${report.added} added, ${report.texts} texts kept, ${report.summarized} summarized${report.waiting ? `, ${report.waiting} waiting` : ''}${report.failed.length ? `, ${report.failed.length} failed` : ''}`);
      };
      const fetchPatreon = () => {
        void patreon.sync().catch((error) => console.warn(`[engelbart] [patreon] ${error.message}`))
          .then(toLibrary).catch((error) => console.warn(`[engelbart] [patreon] library: ${error.message}`));
      };
      setTimeout(fetchPatreon, Number(process.env.ENGELBART_PATREON_FIRST_MS) || 60_000).unref();
      setInterval(fetchPatreon, PATREON_EVERY_MS).unref();
    }
    // A file of the person's own that was moved is followed to where it is now, and one that was deleted leaves the
    // library (2026-11-22, ./store/file-follow.cjs): a pass a little after launch, every two minutes, and soon after the
    // library changes. A row with ink on it is never taken out. ENGELBART_FILE_FOLLOW=off: none.
    if (process.env.ENGELBART_FILE_FOLLOW !== 'off' && process.platform === 'darwin') {
      const inked = async (row) => {
        const file = library.inkFileOf(await store.context(), row);
        if (!file) return false;
        try { return Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).some((list) => Array.isArray(list) && list.length > 0); } catch { return true; }
      };
      fileFollower = require('./store/file-follow.cjs').createFileFollower({
        context: () => store.context(),
        options: { hasInk: inked, onChange: () => libraryChanged(), log: (line) => console.warn(`[engelbart] ${line}`) },
      });
      setTimeout(() => { if (fileFollower) fileFollower.start(); }, 6000).unref();
    }
    const docs = registerEngelbartIpc({
      // Settings › Appearance: what is kept, and a switch of it, which every window takes at once.
      appearance: {
        read: () => ({ dark: appearanceDark }),
        set: (dark) => applyAppearance(appearanceStore.write(store.config().dataRoot, dark === true).dark),
      },
      curius,
      // Settings › Stage and the Stage's sliders menu: whether the ad blocker is on ({ on } both ways), kept in
      // <data root>/adblock.json and taken at once by every page from its next request.
      adblock: {
        read: () => ({ on: stageAdblock().isOn() }),
        set: (on) => stageAdblock().set(adblockModule.writeSetting(store.config().dataRoot, on === true).on),
      },
      // Test mode's reset (2026-10-15): what the app keeps outside the data root forgotten too, so onboarding's popups and
      // sign-ins come back: the sign-in answers in memory, a pretend machine's installs, and (a copy run from a checkout,
      // whose browser is its own) the sign-ins copied into Engelbart's browser. A packaged copy's browser is left alone: it
      // may be the one the person works in.
      // A source's annotation style changed (2026-11-11): every window's open pages give their next marks the new one.
      annotationSettingsChanged: () => { for (const ctx of windows.all()) if (ctx.browserViews) { void ctx.browserViews.styleChanged().catch(() => {}); if (ctx.browserViews.theirsChanged) ctx.browserViews.theirsChanged(); } }, // (a page's Curius switch too)
      afterTestReset: async () => {
        try { if (webSignIn && webSignIn.forget) webSignIn.forget(); } catch { /* nothing kept */ }
        if (toolsFake && toolsFake.reset) { toolsFake.reset(); try { await tools.check(); } catch { /* checked again later */ } }
        if (!app.isPackaged) await electronSession.fromPartition(BROWSER_PARTITION).clearStorageData().catch(() => {});
      },
      agentMap,
      // A page @create made, as a picture for its row (2026-10-14, bart/created-preview.cjs).
      snapshotHtml: createSnapshotter({ BrowserWindow }),
      scanner,
      onboarding: { prefs, providers: onboardingProviders, browsers: onboardingBrowsers, browserAgents, discovery, diskAccess, openTrace: () => traceWindow.open() },
      connect,
      connectors,
      appleNotes,
      connectSignedIn,
      warmBrowsers: () => (process.platform === 'darwin' ? installedApps.ask() : undefined),
      // Made below, after this: the window's update banner asks for it when it is used.
      getUpdates: () => updates,
      github,
      openGithubPage,
      zotero,
      zoteroLibrary,
      identifyRepo: createRepoIdentifier({ auth: github.authHeaders }),
      listRemoteFiles: createRemoteFileLister({ auth: github.authHeaders }),
      ipcMain,
      trustedHandler,
      // Several windows: which one called, an answer to it alone, and what it saved told to every other.
      windowHandler,
      reply: (ctx, channel, payload) => windows.deliver(ctx, channel, payload),
      // (a change to the library made from a window: its files are written down soon, so one added and then moved is followed)
      announce: (channel, payload, options) => { if (channel === 'engelbart:library-changed' && fileFollower) fileFollower.soon(); return windows.broadcast(channel, payload, options); },
      store,
      beforeContextChange: () => Promise.all(windows.all().map((ctx) => ctx.postItViews.activate(null))),
      openExternal: async (value) => {
        await electronShell.openExternal(parseExternalUrl(value).href);
        return true;
      },
      revealItem: (target) => {
        electronShell.showItemInFolder(target);
        return true;
      },
      writeClipboard: (text) => clipboard.writeText(text),
      // Electron 44's clipboard is the W3C one (write([ClipboardItem]), async): writeImage is gone, so the picture goes as a PNG.
      writeImage: async (buf) => { const img = require('electron').nativeImage.createFromBuffer(buf); if (img.isEmpty()) return false; await clipboard.write([new (require('electron').ClipboardItem)({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]); return true; },
      bart,
      builds,
      sandbox,
      readModels,
      nameChat,
      rememberModelChoice,
      modelSettings,
      tools,
      pdfAdded,
      // A link dropped onto the library or a workspace is read with the Stage's cookies, as a saved-as-link pdf is (fetchPdf).
      fetchUrl: (url, init) => electronSession.fromPartition(BROWSER_PARTITION).fetch(url, init),
      // The Stage's Save of a web page (add-library-page): the calling window's tab, as it shows now, into the library's folder.
      savePageFor: (ctx, tabId, dir) => {
        if (!ctx || !ctx.browserViews) throw new Error('No window for the browser');
        return ctx.browserViews.savePage(tabId, dir);
      },
      // An @bart turn with a web page in front (MATH-54 build 3a): the calling window's tab, for its selection and picture.
      stagePageFor: (ctx, tabId) => (ctx && ctx.browserViews && ctx.browserViews.has(tabId)
        ? { selection: () => ctx.browserViews.pageSelection(tabId), screenshot: () => ctx.browserViews.screenshot(tabId) }
        : null),
      // An @bart turn (MATH-65): the calling window's Overleaf tabs, the one in front read live, every project's copy refreshed.
      overleafFor: (ctx, stage) => (ctx && ctx.browserViews
        ? overleafStage.forTurn({ tabs: ctx.browserViews.overleafTabs(), read: (id) => ctx.browserViews.readOverleaf(id) }, stage)
        : null),
      notify: sendToRenderer,
      // "Choose from disk…" in the sidebar's + menu: files and folders together, several at once (macOS allows both in one panel).
      // Onboarding's Papers step asks for pdfs only (`kind` 'pdf').
      pickPaths: async (kind) => {
        if (process.env.ENGELBART_PICK_PATHS) return JSON.parse(process.env.ENGELBART_PICK_PATHS); // driver harness only (scripts/drive.mjs)
        const options = kind === 'pdf'
          ? { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Papers', extensions: ['pdf'] }] }
          : { properties: ['openFile', 'openDirectory', 'multiSelections'] };
        const parent = dialogWindow();
        const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        return result.canceled ? [] : result.filePaths;
      },
      confirmReset: async ({ fresh = false } = {}) => {
        if (process.env.ENGELBART_CONFIRM_ALL === '1') return true; // driver harness only (scripts/drive.mjs)
        const options = {
          type: 'warning',
          buttons: [fresh ? 'Start as a new user' : 'Reset test data', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          title: fresh ? 'Start as a new user?' : 'Reset test data?',
          message: 'Delete everything under ~/.engelbart/test?',
          detail: fresh
            ? 'Projects, notes, the test library, custom instructions and test mode\'s GitHub sign-in are removed, and onboarding starts. Your real ~/.engelbart is not touched.'
            : 'Projects, notes, the test library and paper annotations are removed. The library is seeded again on the next start.',
          noLink: true,
        };
        const parent = dialogWindow();
        const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
        return result.response === 0;
      },
    });
    // The reveal a window was told of, taken once by the Workspace of its project (agentMap:reveal above).
    ipcMain.handle('engelbart:agentMap:take-reveal', windowHandler((ctx, projectId) => {
      const held = ctx.agentReveal;
      if (!held || held.place.projectId !== projectId) return null;
      ctx.agentReveal = null;
      return held;
    }));
    // A place shown (2026-10-12, the Agent Viewer's row; 2026-11-17, quick capture's question, its note and what it
    // found): the window on the place's project comes to the front, else the focused one (which opens the project;
    // App.jsx), and is told where. It is also kept on the window, for a Workspace that mounts after the event went by
    // (agentMap:take-reveal).
    const revealPlace = (target) => {
      const ctx = windows.showing(target.place.projectId) || focusedWindow() || openWindow();
      if (!ctx || ctx.win.isDestroyed()) return false;
      ctx.agentReveal = target;
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      app.focus({ steal: true }); // asked from the capture bar, another app is in front
      ctx.win.focus();
      windows.send(ctx, 'engelbart:agent-reveal', target);
      return true;
    };
    // Reminders (2026-12-11, ./reminders.cjs): set from the bar and by Chat (a REMIND line, ./bart/remind.cjs), kept in
    // <dataRoot>/reminders.json, shown as a notification when due; one due while the app was closed is shown at launch,
    // marked late (as is one the computer slept through). A click on it brings Engelbart forward.
    const shownReminders = new Set(); // held, or a notification's click is lost with it
    const reminders = createReminders({
      file: () => path.join(store.config().dataRoot, 'reminders.json'),
      notify: (r) => {
        if (!Notification.isSupported()) return;
        const when = new Date(r.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
        const note = new Notification({ title: r.late ? 'Reminder (late)' : 'Reminder', body: r.late ? `${r.text}\nDue ${when}` : r.text });
        shownReminders.add(note);
        note.on('click', () => {
          shownReminders.delete(note);
          const ctx = focusedWindow() || openWindow();
          if (!ctx || ctx.win.isDestroyed()) return;
          if (ctx.win.isMinimized()) ctx.win.restore();
          ctx.win.show(); app.focus({ steal: true }); ctx.win.focus();
        });
        note.on('close', () => shownReminders.delete(note));
        note.show();
      },
      log: (line) => console.error(`[engelbart] ${line}`),
    });
    setReminderSink((input) => reminders.add(input));
    reminders.start();
    powerMonitor.on('resume', () => reminders.recheck());
    app.on('will-quit', () => reminders.stop());
    // Quick capture: the bar, its shortcut and the helper that watches for it. Its documents are changed through the
    // IPC's own save queue (docs), so a window that has today's note open sees an entry arrive.
    quickCapture = createQuickCapture({
      app, BrowserWindow, screen, globalShortcut, ipcMain, shell: electronShell, clipboard,
      homeRoot: store.layout.root,
      appRoot: path.join(__dirname, '../..'),
      context: () => store.context(),
      projects, library, search: { searchLibrary },
      // The bar's @ menu opens a library folder, and Zotero, in place as a document's does (ipc.cjs list-folder, zotero-list).
      folders: require('./store/folder-files.cjs'),
      zotero: { on: () => { try { return !!zotero.status().connected; } catch { return false; } }, list: (rel) => { const root = zoteroLibrary && zotero.status().connected ? zoteroLibrary.root() : null; return root ? require('./zotero/mirror.cjs').listLibraries(root, String(rel || '')) : { error: 'Zotero is not connected' }; } },
      docs,
      reveal: revealPlace,
      // ⌘S's web page, to Curius too when that is on (curius.cjs saved)
      savedPage: (url, title) => (curius && typeof curius.saved === 'function' ? curius.saved(url, title) : undefined),
      focusedPlace: () => { const ctx = focusedWindow(); return ctx && ctx.place ? ctx.place : null; },
      // What the window in front is doing, said by its own page (screens/Workspace.jsx captureState): the document in
      // front, what the Stage shows, the text selected. A web page on the Stage is a view of its own, so its selection
      // is asked of that view. Null when the window does not answer in time.
      // Quick capture's ⌘S with text selected in a document: the window highlights it in its note (Workspace.jsx).
      markOwn: async () => {
        const ctx = focusedWindow();
        if (!ctx || !ctx.win || ctx.win.isDestroyed()) return false;
        return !!(await ctx.win.webContents.executeJavaScript('typeof window.__engelbartHighlightSelection === "function" ? window.__engelbartHighlightSelection() : false', false).catch(() => false));
      },
      ownState: async () => {
        const ctx = focusedWindow();
        if (!ctx || !ctx.win || ctx.win.isDestroyed()) return null;
        const within = (work, ms) => Promise.race([Promise.resolve().then(work).catch(() => null), new Promise((resolve) => { const timer = setTimeout(() => resolve(null), ms); if (timer.unref) timer.unref(); })]);
        const state = await within(() => ctx.win.webContents.executeJavaScript('typeof window.__engelbartCaptureState === "function" ? window.__engelbartCaptureState() : null', false), 400);
        if (!state || typeof state !== 'object') return null;
        if (!state.selection && state.stage && state.stage.kind === 'web' && state.stage.tab && ctx.browserViews && ctx.browserViews.has(state.stage.tab)) {
          const picked = await within(() => ctx.browserViews.pageSelection(state.stage.tab), 400);
          const exact = picked && picked.quote && typeof picked.quote.exact === 'string' ? picked.quote.exact.trim() : '';
          if (exact) return { ...state, selection: exact, selectionIn: 'stage' };
        }
        return state;
      },
      // The step a plain question starts on ("Sonnet · high", or Codex's own), for the bar's "Asking Bart" line.
      // The step a question from the bar starts on: Sonnet at high or Codex's counterpart, whatever was picked last in a
      // document (bart/in-force.cjs forAnnotation, as a question from an annotation).
      chatStep: () => { try { const step = readQuestion('a question', forAnnotation(readModels('bart'))).steps[0]; return step ? `${step.name} · ${String(EFFORT_LABELS[step.effort] || step.effort).toLowerCase()}` : ''; } catch { return ''; } },
      // The bar's model and effort selector (2026-12-11): what a document's @bart selector lists, and where a question from
      // the bar starts (as chatStep).
      reminders,
      chatModels: () => { const models = forAnnotation(readModels('bart')), step = readQuestion('a question', models).steps[0]; return { models: { provider: models.provider, providers: models.providers }, current: step ? { provider: step.provider, model: step.key, effort: step.effort } : null }; },
      bart: () => bart,
      nameChat: () => nameChat,
      // ⌘S on a pdf brings the highlights already made on it: the ones in the file, and Google Scholar's reader's
      // (capture/highlights.cjs). Read here, in Electron: its V8 reads what Chrome's wrote, a plain Node's does not.
      importHighlights,
      // Whether what was typed is a question or a thing to keep (capture/classify.cjs): Haiku or Luna at medium.
      classify: process.env.ENGELBART_BART_FAKE === '1'
        ? createFakeClassifier({ readModels: () => readModels('capture') })
        : createClassifier({ readModels: () => readModels('capture'), runDirectory: path.join(app.getPath('userData'), 'capture-runs'), codexHome: path.join(app.getPath('userData'), 'codex-home-capture'), tools, log: (line) => console.error(`[engelbart] ${line}`) }),
      broadcast: (channel, payload) => (windows ? windows.broadcast(channel, payload) : false),
      trustedHandler,
      // A hidden run (the smokes) registers no shortcut and shows no bar; ENGELBART_CAPTURE_SHOW=1 shows the bar alone
      // (scripts/smoke-capture.cjs, for a picture of it over the desktop).
      headless: process.env.ENGELBART_HEADLESS === '1' && process.env.ENGELBART_CAPTURE_SHOW !== '1',
      register: process.env.ENGELBART_HEADLESS !== '1',
      // A window on a copy of the data (scripts/dev-copy.sh) opens its bar on ⌥ twice, so ⌘⌘ stays the real app's alone.
      captureDefault: process.env.ENGELBART_DATA_COPY === '1' ? { double: 'opt' } : null,
      log: (line) => console.error(`[engelbart] ${line}`),
    });
    quickCapture.start();
    app.on('will-quit', () => { globalShortcut.unregisterAll(); quickCapture.stop(); });
    // The daily note (./store/daily.cjs), made as a journal's day is: now, a little past each UTC midnight (its name is
    // the UTC date) and when the computer wakes.
    let dailyTimer = null;
    const dailyNow = async () => {
      try { const { made } = await ensureDaily(await store.context()); if (made && windows) windows.broadcast('engelbart:library-changed', {}); } catch (error) { console.error(`[engelbart] daily note: ${error && error.message ? error.message : error}`); }
      if (dailyTimer) clearTimeout(dailyTimer);
      dailyTimer = setTimeout(dailyNow, msToNextUtcDay());
      if (dailyTimer.unref) dailyTimer.unref();
    };
    void dailyNow();
    powerMonitor.on('resume', () => { void dailyNow(); });
    registerAgentMapIpc({
      ipcMain,
      trustedHandler,
      mapWindow: agentMap,
      runLog,
      context: () => store.context(),
      design: () => agentDesign({ dataRoot: store.config().dataRoot, models: readModels('bart'), buildModels: readModels('build') }),
      // The Benchmark tab (2026-10-13): Chat's questions in the notes asked again under its prompt now, read-only tools.
      benchmark: developer ? createChatBenchmark({
        file: path.join(app.getPath('userData'), 'chat-benchmark.json'),
        context: () => store.context(),
        runLog,
        chat: askChat({ readModels: () => readModels('bart'), runDirectory: path.join(app.getPath('userData'), 'benchmark-runs'), codexHome: path.join(app.getPath('userData'), 'codex-home-benchmark'), tools, ...(process.env.ENGELBART_BART_FAKE === '1' ? { makeBart: createFakeBart } : {}) }),
      }) : null,
      reveal: revealPlace, // a row clicked
      // The map's export: a page of its own, saved where the person picks.
      saveFile: async (text, name) => {
        const parent = agentMap.window();
        const options = { defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'Web page', extensions: ['html'] }] };
        const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) return null;
        await fs.promises.writeFile(result.filePath, text);
        return result.filePath;
      },
    });
    // New versions (updates.cjs): only in a packaged app built with a download folder. ENGELBART_UPDATES=off stops it.
    // The menu's item and every window's banner (ui/UpdateBanner.jsx, on every screen) follow its state.
    updates = createUpdates({
      app,
      dialog,
      getWindow: () => { const ctx = focusedWindow(); return ctx ? ctx.win : null; },
      requestQuit,
      runningSessions: runningSessionCount,
      onChange: (snapshot) => { buildMenu(); sendToWindow('engelbart:update', snapshot); },
    });
    updates.start();
    buildMenu();
    electronSession.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    // Every window open when the app last quit comes back, where it was; without that list (state.json from before),
    // one window where the app was last.
    let saved = [];
    try { applyAppearance(appearanceStore.read(store.config().dataRoot).dark); } catch { applyAppearance(false); }
    try { saved = projects.readWindows({ dataRoot: store.config().dataRoot }); } catch { saved = []; }
    // ENGELBART_FULLSCREEN_WINDOWS=1 (`npm run dev:real`): every window comes back full screen, whatever was kept — the
    // installed app this checkout takes over from keeps no such mark.
    if (saved.length) for (const entry of saved) openWindow({ place: entry, bounds: entry.bounds, fullScreen: entry.fullScreen === true || process.env.ENGELBART_FULLSCREEN_WINDOWS === '1' });
    else openWindow();
    // The terminals open when the app last quit come back (2026-11-11, ./terminal/restore.cjs), each in the window showing
    // its project, before any window's page asks for its terminals; ENGELBART_RESTORE_TERMINALS names the snapshot
    // `npm run dev:real` took of the app it quit (scripts/snapshot-terminals.cjs). ENGELBART_TERMINAL_RESTORE=off: none.
    if (process.env.ENGELBART_TERMINAL_RESTORE !== 'off') {
      try {
        const dataRoot = store.config().dataRoot;
        terminalRestore = createTerminalRestore({
          manager,
          dataRoot,
          home: app.getPath('home'),
          stateFile: path.join(dataRoot, 'state.json'),
          projects: () => projects.projectRecords({ dataRoot }),
          savedWindows: () => saved,
          place: (projectId, sessionId) => { const ctx = projectId ? windows.showing(projectId) : null; if (ctx) windows.own(sessionId, ctx); },
          snapshotFile: process.env.ENGELBART_RESTORE_TERMINALS || null,
        });
        delete process.env.ENGELBART_RESTORE_TERMINALS; // once: not handed on to a relaunch (the file is gone by then too)
        terminalRestore.restore();
        terminalRestore.start();
      } catch (error) {
        console.warn(`[engelbart] terminals not restored: ${error.message}`);
      }
    }
  }).catch((error) => {
    dialog.showErrorBox('Engelbart failed to start', error.message);
    app.exit(1);
  });
}
