'use strict';

const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('Listener must be a function');
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// The window has no title bar on macOS: styles.css moves the header off the traffic lights by these two marks.
function markWindow() {
  const root = document.documentElement;
  if (!root) return;
  root.dataset.platform = process.platform;
  markTheme();
}
// Dark mode (2026-11-17): main pins the app's theme to its Appearance setting, and a window it made that way says so
// with --engelbart-appearance; the page's preferred colour scheme is then the setting, at load and whenever it is
// switched. <html data-theme="dark"> is what styles.css turns the colours by. Without the argument (a window of a copy
// from before, the Agent Viewer) the scheme is the system's, and the page stays light.
const themePinned = process.argv.includes('--engelbart-appearance');
const darkScheme = themePinned && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function markTheme() {
  const root = document.documentElement;
  if (!root) return;
  if (darkScheme && darkScheme.matches) root.dataset.theme = 'dark'; else delete root.dataset.theme;
}
if (darkScheme) darkScheme.addEventListener('change', markTheme);
if (document.documentElement) markWindow(); else document.addEventListener('DOMContentLoaded', markWindow, { once: true });
ipcRenderer.on('window:fullscreen', (_event, on) => { if (document.documentElement) document.documentElement.toggleAttribute('data-fullscreen', !!on); });
// Whether Engelbart's window has the keyboard, as main says (window:focus). Not the document's own focus: a page on the
// Stage taking the keyboard blurs this document, not the window.
let windowFocused = false;
ipcRenderer.on('window:focus', (_event, on) => { windowFocused = !!on; });

// Wider resize edges: App.jsx's strips report press / move / release; main reads the cursor itself.
contextBridge.exposeInMainWorld('engelbartWindow', Object.freeze({
  edgeResize: (phase, edge) => ipcRenderer.send('window:edge-resize', String(phase), edge == null ? null : String(edge)),
  // a Bart conversation's window dragged out of this one, following the pointer (main/bart-window-out.cjs)
  moveBartWindow: (id, x, y, h = null) => ipcRenderer.send('bart-window:move', String(id), Number(x), Number(y), h == null ? null : Number(h)),
  // one of them closed by the person (⌘⇧W), not by the app going: its id (main/bart-window-out.cjs)
  onBartWindowClosed: (callback) => {
    const listener = (_event, id) => callback(String(id));
    ipcRenderer.on('bart-window:closed', listener);
    return () => ipcRenderer.removeListener('bart-window:closed', listener);
  },
}));

// Experimental Terminal bridge, v1 — unchanged contract (see docs in that repo).
const terminalAPI = Object.freeze({
  bootstrap: () => ipcRenderer.invoke('terminal:bootstrap'),
  providers: () => ipcRenderer.invoke('terminal:providers'),
  createSession: (request) => ipcRenderer.invoke('terminal:create', request),
  writeSession: (id, data) => ipcRenderer.invoke('terminal:write', id, data),
  resizeSession: (id, cols, rows) => ipcRenderer.invoke('terminal:resize', id, cols, rows),
  closeSession: (id) => ipcRenderer.invoke('terminal:close', id),
  acknowledge: (id, sequence) => ipcRenderer.send('terminal:acknowledge', id, sequence),
  pickDirectory: (current) => ipcRenderer.invoke('terminal:pick-directory', current),
  saveSettings: (settings) => ipcRenderer.invoke('terminal:save-settings', settings),
  openExternal: (url) => ipcRenderer.invoke('terminal:open-external', url),
  onData: (callback) => subscribe('terminal:data', callback),
  onExit: (callback) => subscribe('terminal:exit', callback),
  onMenu: (callback) => subscribe('terminal:menu', callback),
});

const invoke = (channel) => (...args) => ipcRenderer.invoke(`engelbart:${channel}`, ...args);

const engelbartAPI = Object.freeze({
  config: invoke('config'),
  setTestMode: invoke('set-test-mode'),
  resetTestData: invoke('reset-test-data'),
  lastOpen: invoke('last-open'),
  setLastOpen: invoke('set-last-open'),
  views: invoke('views'),
  setView: invoke('set-view'),
  stage: invoke('stage'),
  setStage: invoke('set-stage'),
  nav: invoke('nav'),
  recordEdit: invoke('record-edit'),
  recordUse: invoke('record-use'),
  seenAgents: invoke('seen-agents'),
  onNav: (callback) => subscribe('engelbart:nav', callback),
  // the sidebar's folders: the person's own, the same in every project, and every change of them ({ folders })
  folders: invoke('folders'),
  createFolder: invoke('create-folder'),
  renameFolder: invoke('rename-folder'),
  deleteFolder: invoke('delete-folder'),
  addToFolder: invoke('add-to-folder'),
  removeFromFolder: invoke('remove-from-folder'),
  onFolders: (callback) => subscribe('engelbart:folders', callback),
  // the sidebar's Starred: a project's starred library ids, and every change of them ({ projectId, ids })
  starred: invoke('starred'),
  setStarred: invoke('set-starred'),
  onStarred: (callback) => subscribe('engelbart:starred', callback),
  // the library changed behind the screen's back (a pdf saved as a link became a saved pdf: store/web-pdfs.cjs; another
  // window added, renamed or removed a row)
  onLibraryChanged: (callback) => subscribe('engelbart:library-changed', callback),
  // Several windows (2026-10-03, src/main/windows.cjs). Where this window opens ({ projectId, workspaceId }, { home: true },
  // or null: where the app was last), and where it has gone (projectId null on the projects screen).
  windowTarget: () => ipcRenderer.invoke('window:target'),
  reportPlace: (place) => ipcRenderer.send('window:navigated', place && typeof place === 'object' ? { projectId: place.projectId || null, workspaceId: place.workspaceId || null } : null),
  // What another window saved: a document ({ projectId, key, text, revision }, key `ws:<id>` or `note:<id>`), a project's
  // tree ({ projectId }), or the data root it switched to ({ config, fresh }).
  onDocChanged: (callback) => subscribe('doc:changed', callback),
  onProjectChanged: (callback) => subscribe('engelbart:project-changed', callback),
  onDataRootChanged: (callback) => subscribe('engelbart:data-root-changed', callback),
  // GitHub: the device-flow sign-in (status { configured, connected, login, pending: { userCode, verificationUri }, error, installUrl, installHint }) and the App's
  // repositories ({ repos, accounts, missingOrgs: [{ login, id, repos, installUrl }] }); githubOpen('install', url) opens one organization's install page.
  githubStatus: invoke('github-status'),
  githubConnect: invoke('github-connect'),
  githubCancel: invoke('github-cancel'),
  githubDisconnect: invoke('github-disconnect'),
  githubRepos: invoke('github-repos'),
  githubOpen: invoke('github-open'),
  onGithub: (callback) => subscribe('engelbart:github', callback),
  // Zotero (MATH-65): the browser sign-in through the broker (status { configured, connected, username, userID, persisted,
  // pending: { kind, expiresAt }, error }). The API key stays in main.
  zoteroStatus: invoke('zotero-status'),
  zoteroConnect: invoke('zotero-connect'),
  zoteroCancel: invoke('zotero-cancel'),
  zoteroDisconnect: invoke('zotero-disconnect'),
  // The library (MATH-65 build 2): the status's `sync` { state, items, syncedAt, error } is the mirror's. zoteroSync()
  // starts a sync; zoteroList(rel) a level of it for the @ menu (collections by name, then items); zoteroOpen(key) what a
  // mentioned item opens: { path, source } a pdf for the paper viewer, { url, external } a page for the default browser, or { error }.
  // Build 5: the status's `sync` also has { groups, problems }; zoteroList('') is My Library and each group; an item's key
  // here and on the channels below is its ref, `g<groupID>:<key>` for a group's.
  // The Recordings panel (2026-12-11, main/omi/ipc.cjs): the voice recordings' folders and days, one day's sessions, the
  // readable page of some of a day's conversations (its path, opened on the Stage), and Engelbart Recorder opened.
  recordings: invoke('recordings'),
  recordingsDay: invoke('recordings-day'),
  recordingsPage: invoke('recordings-page'),
  openRecorder: invoke('open-recorder'),
  zoteroSync: invoke('zotero-sync'),
  zoteroList: invoke('zotero-list'),
  zoteroOpen: invoke('zotero-open'),
  onZotero: (callback) => subscribe('engelbart:zotero', callback),
  // Build 3: { key, finding } as a free copy of an item is looked for (the chip says "Finding a free copy…") and after.
  onZoteroFinding: (callback) => subscribe('engelbart:zotero-finding', callback),
  // Build 4: the items whose pdf is waited for in the Downloads folder (a chip opened the paper in the browser): their
  // keys now, then { key, waiting } on each change; { key, path } once the download was the paper, to open; and
  // zoteroAttach(key, path) to make a pdf dropped on a chip the item's ({ path, source } or { error }).
  zoteroWaiting: invoke('zotero-waiting'),
  onZoteroWaiting: (callback) => subscribe('engelbart:zotero-waiting', callback),
  onZoteroDownloaded: (callback) => subscribe('engelbart:zotero-downloaded', callback),
  zoteroAttach: invoke('zotero-attach'),
  // ⌘J pressed while a Browser page has the keyboard (src/main/browser/views.cjs); the app's own pages see the key themselves.
  onNextWorkspace: (callback) => subscribe('engelbart:next-workspace', callback),
  listProjects: invoke('list-projects'),
  createProject: invoke('create-project'),
  createProjectWithWelcome: invoke('create-project-with-welcome'),
  // Onboarding (src/main/store/onboarding.cjs).
  instructions: invoke('instructions'),
  setInstructions: invoke('set-instructions'),
  freeFolder: invoke('free-folder'),
  checkFolder: invoke('check-folder'),
  startProject: invoke('start-project'),
  welcomeWorkspace: invoke('welcome-workspace'), // the guided setup's end inside a project (2026-10-10)
  discardLibraryItem: invoke('discard-library-item'),
  // Connect your library (src/main/connect; onboarding and a one-time popup, in every library): connectStart(choices) → the
  // session's snapshot, then every change of it on onConnect. connectNeed(id, needId, 'open' | 'done' | 'skip'): a step an
  // agent handed the person. connectList(): the sessions the dock shows.
  connectDetect: invoke('connect-detect'),
  connectProviders: invoke('connect-providers'),
  connectStart: invoke('connect-start'),
  connectAnswer: invoke('connect-answer'),
  connectGrant: invoke('connect-grant'), // (id, { apps: [ids] }) → snapshot: "Grant access" on the librarian's first message (2026-10-16)
  connectAuthorize: invoke('connect-authorize'),
  connectChose: invoke('connect-chose'),
  connectCancelSignIn: invoke('connect-cancel-sign-in'),
  connectSignInNote: invoke('connect-signin-note'), // (app, route?) → { browser, note, profiles, opens }
  connectSignInPick: invoke('connect-signin-pick'), // (app, { browser, profile }) → remembered for that sign-in
  connectSignInBrowser: invoke('connect-signin-browser'), // (app) → { status: 'signed-in' | 'refused' | 'no-browser' | 'cancelled', browser, profile? }
  connectSignInUnlock: invoke('connect-signin-unlock'), // (app) → { status: 'allowed' | 'refused', browser }: macOS asked for the browser's sign-ins before its page opens, nothing copied
  connectSignInAnotherAccount: invoke('connect-signin-another-account'), // (app) → { opened, browser }: Google's add-an-account page, in the browser waited on
  connectSignInBrowserCancel: invoke('connect-signin-browser-cancel'), // (app?) ends that wait (every wait without an app)
  connectSignInCheck: invoke('connect-signin-check'), // (app, retry?) → { status, browser }
  connectFoldersNeeded: invoke('connect-folders-needed'), // (choices) → [{ id, name }] protected folders not asked about yet (MATH-110)
  connectFoldersAsk: invoke('connect-folders-ask'), // (ids) → { [id]: 'allowed' | 'denied' }, macOS asking for each in turn
  connectFoldersAsked: invoke('connect-folders-asked'), // → { [id]: 'allowed' | 'denied' }, what was asked before
  connectSignInWindow: invoke('connect-signin-window'), // (app) → { status: 'signed-in' | 'rejected' | 'closed' }: signs in in Engelbart's own browser ('rejected': Google refused it)
  connectSignInWindowClose: invoke('connect-signin-window-close'), // closes that window
  connectNeed: invoke('connect-need'),
  connectImport: invoke('connect-import'),
  connectStop: invoke('connect-stop'),
  connectUnblock: invoke('connect-unblock'), // (id, provider?) → snapshot: a run waiting for its provider goes on
  connectStopJob: invoke('connect-stop-job'),
  connectProvider: invoke('connect-provider'),
  connectRetryMemory: invoke('connect-retry-memory'),
  gettingStarted: invoke('getting-started'),
  setGettingStarted: invoke('set-getting-started'),
  connectMinimize: invoke('connect-minimize'),
  connectDismiss: invoke('connect-dismiss'),
  connectState: invoke('connect-state'),
  connectList: invoke('connect-list'),
  connectNotesPermission: invoke('connect-notes-permission'),
  connectConnectors: invoke('connect-connectors'),
  connectConnectorSignIn: invoke('connect-connector-sign-in'),
  connectConnectorCancel: invoke('connect-connector-cancel'),
  connectOffer: invoke('connect-offer'),
  connectOfferSeen: invoke('connect-offer-seen'),
  guidedOffer: invoke('guided-offer'),
  guidedOfferSeen: invoke('guided-offer-seen'),
  connectMemory: invoke('connect-memory'),
  onConnect: (callback) => subscribe('engelbart:connect', callback),
  // Import your context (2026-10-13, src/main/onboarding): the provider rule, the browsers, the discovery agents, whether
  // the folders macOS guards may already be read, where the flow was, and View ▸ Agent Trace.
  importProviders: invoke('import-providers'), // (fresh?) → { providers, decision: { pick, ask, choices, setup }, remembered }
  importProviderRemember: invoke('import-provider-remember'), // (provider) → the same, that one remembered
  importBrowsers: invoke('import-browsers'), // → { browsers: [{ id, name, keychain, isDefault, profiles: [{ id, name, email }] }], defaultId, chosenId, chosenProfile, keychain, safari: { diskAccess } }
  importBrowserChoose: invoke('import-browser-choose'), // (id) → the same
  importKeychain: invoke('import-keychain'), // ('allowed' | 'declined') → { keychain: 'allowed' | 'refused' | 'declined', browser? } once macOS answered
  importBrowserAgents: invoke('import-browser-agents'), // ({ provider, browserId }) → whether agents can use the person's own browser
  importBrowserAgentsAnswer: invoke('import-browser-agents-answer'), // ('allowed' | 'declined' | null)
  importDiscovery: invoke('import-discovery'), // → { projects, tools }
  importDiscoverProjects: invoke('import-discover-projects'), // ({ provider?, again? }) → the same
  importDiscoverTools: invoke('import-discover-tools'), // ({ provider?, browserId?, keychain?, again? }) → the same
  importDiscoveryStop: invoke('import-discovery-stop'),
  importDiscoveryReset: invoke('import-discovery-reset'),
  importDiskAccess: invoke('import-disk-access'), // → { platform, granted }
  importFlow: invoke('import-flow'), // → where the flow was, or null
  importFlowSave: invoke('import-flow-save'), // (flow | null)
  importTraceOpen: invoke('import-trace-open'),
  importObsidianTree: invoke('import-obsidian-tree'), // → { vaults: [{ name, path, tree }], truncated }
  importBrowserProfile: invoke('import-browser-profile'), // (browserId, profileId) → the same as importBrowsers
  importOpenDiskAccess: invoke('import-open-disk-access'), // System Settings ▸ Full Disk Access, nothing else → { opened }
  onDiscovery: (callback) => subscribe('engelbart:discovery', callback),
  onConnectors: (callback) => subscribe('engelbart:connectors', callback),
  renameProject: invoke('rename-project'),
  // Delete on the all-projects screen: into the trash for a week; Recently deleted lists it (and purges older ones), Restore brings it back.
  trashProject: invoke('trash-project'),
  restoreProject: invoke('restore-project'),
  trashedProjects: invoke('trashed-projects'),
  loadProject: invoke('load-project'),
  setProjectDirectory: invoke('set-project-directory'),
  createWorkspace: invoke('create-workspace'),
  renameWorkspace: invoke('rename-workspace'),
  moveWorkspace: invoke('move-workspace'), // (projectId, workspaceId, parentId | null): into another project of the same top-level one, or to its top
  setJournal: invoke('set-journal'),
  trashWorkspace: invoke('trash-workspace'),
  restoreWorkspace: invoke('restore-workspace'),
  setWorkspaceContext: invoke('set-workspace-context'),
  saveImage: invoke('save-image'),
  readImage: invoke('read-image'),
  createNote: invoke('create-note'),
  renameNote: invoke('rename-note'),
  readDoc: invoke('read-doc'),
  writeDoc: invoke('write-doc'),
  copyDoc: invoke('copy-doc'),
  askBart: invoke('ask-bart'),
  routeLine: invoke('route-line'),
  routeHanded: invoke('route-handed'),
  stopBart: invoke('stop-bart'),
  // A file @create made, kept with the project (2026-10-14): read it ({ name, rel, type, path, saved, text | bytes, … }), or save it to the library.
  createdFile: invoke('created-file'),
  saveCreated: invoke('created-save'),
  bartModels: invoke('bart-models'),
  // A new thread's title ({ text, agent } → { title, provider, model, modelName, effort, ms, named }; bart/name-chat.cjs).
  nameChat: invoke('name-chat'),
  // Settings › Intelligence (src/main/bart/settings.cjs): { models, choices, usable, offered, cli }; a save of the defaults
  // ({ provider, buildProvider, bart, brainstorm, discover, build }) and "Use default" ('bart' | 'build' | 'quick') answer
  // the same, and every window hears onModelsChanged after either.
  settingsModels: invoke('settings-models'),
  saveSettingsModels: invoke('save-settings-models'),
  clearModelChoice: invoke('clear-model-choice'),
  onModelsChanged: (callback) => subscribe('engelbart:models-changed', callback),
  // Settings › Keyboard shortcuts (2026-11-17, src/main/capture): the changeable shortcuts, one set or put back, and
  // quick capture's kept from firing while a new one is being pressed.
  shortcuts: invoke('shortcuts'),
  saveShortcut: invoke('save-shortcut'),
  resetShortcut: invoke('reset-shortcut'),
  shortcutsRecording: invoke('shortcuts-recording'),
  allowFront: invoke('allow-front'),
  openCapture: invoke('open-capture'),
  onShortcutsChanged: (callback) => subscribe('engelbart:shortcuts-changed', callback),
  copyText: invoke('copy-text'),
  copyImage: invoke('copy-image'),
  onBartProgress: (callback) => subscribe('engelbart:bart-progress', callback),
  // The Agent Viewer (2026-10-12, developers only, test mode on or off; src/main/agent-map): open it, its runs, one run
  // whole, the runs grouped one entry per ask and one entry whole, each agent's design, a page of it saved, a row's click
  // (its line shown in the window of its project; that window's Workspace takes it), and each change to a run as it
  // happens (sent to the Viewer alone).
  openAgentMap: invoke('agentMap:open'),
  agentRuns: invoke('agentMap:runs'),
  agentRun: invoke('agentMap:run'),
  agentDesign: invoke('agentMap:design'),
  exportAgentRuns: invoke('agentMap:export'),
  agentAsks: invoke('agentMap:asks'),
  agentAsk: invoke('agentMap:ask'),
  revealAsk: invoke('agentMap:reveal'),
  takeAgentReveal: invoke('agentMap:take-reveal'),
  onAgentReveal: (callback) => subscribe('engelbart:agent-reveal', callback),
  onAgentRun: (callback) => subscribe('engelbart:agent-run', callback),
  // Its Benchmark tab (2026-10-13, src/main/agent-map/benchmark.cjs): every Chat question in the notes with its old and new
  // answers and its note; Run (no key: every one with no new answer; a key: that one again), Stop, a note saved, and each
  // change as a replay starts or ends ({ run, key, new, running }). Since 2026-10-14 the new answers are kept by run, a
  // tab each: each call takes the run's id last (left out, the one shown), and a new run starts empty.
  chatBenchmark: invoke('agentMap:benchmark'),
  runChatBenchmark: invoke('agentMap:benchmark-run'),
  newChatBenchmarkRun: invoke('agentMap:benchmark-new'),
  stopChatBenchmark: invoke('agentMap:benchmark-stop'),
  saveChatBenchmarkNote: invoke('agentMap:benchmark-note'),
  onChatBenchmark: (callback) => subscribe('engelbart:chat-benchmark', callback),
  // @bart from a highlight's note (MATH-27): the ones this window asked that are still running (for after ⌘R), and how each
  // ended, told to every window: { askId, markId, page, rowId | url, and entry (the answer, already on its mark) | stopped | failed and lines }.
  runningPaperAsks: invoke('running-paper-asks'),
  onPaperAskDone: (callback) => subscribe('engelbart:paper-ask-done', callback),
  // Build (src/main/build): a workspace's coding agent in a worktree of its own. Every change of one arrives on onBuild as
  // its record; onBuildProgress carries what a running turn is doing ({ projectId, id, activity, log, lines }).
  buildModels: invoke('build-models'), // ('quick' for a post-it's Build)
  rememberModelChoice: invoke('remember-model-choice'), // ('build' | 'quick', { provider, model, effort })
  // Where a Build works: the default repo (a folder named after the project, in the project folder), the project folder,
  // or a library repository ({ kind, id }); a GitHub one is cloned into repos/<name> first (buildClone).
  buildTargets: invoke('build-targets'),
  buildSetDefault: invoke('build-set-default'),
  buildPreflight: invoke('build-preflight'),
  buildInit: invoke('build-init'),
  buildClone: invoke('build-clone'),
  buildStart: invoke('build-start'),
  buildList: invoke('build-list'),
  buildGet: invoke('build-get'),
  buildReply: invoke('build-reply'),
  buildStop: invoke('build-stop'),
  buildResume: invoke('build-resume'),
  buildReview: invoke('build-review'),
  buildAccept: invoke('build-accept'),
  buildFix: invoke('build-fix'),
  buildDiscard: invoke('build-discard'),
  buildPromote: invoke('build-promote'),
  onBuild: (callback) => subscribe('engelbart:build', callback),
  onBuildProgress: (callback) => subscribe('engelbart:build-progress', callback),
  // What a Build has changed since it started, as its worktree stands: after each thing a turn does, and when it ends
  // ({ projectId, id, files, patch, truncated, running }).
  onBuildDiff: (callback) => subscribe('engelbart:build-diff', callback),
  // A runnable its run step got running ({ projectId, id, kind: 'ui' | 'app' | 'terminal', name, url?, session? }):
  // a UI opens in the Stage, a terminal program's session in the terminal.
  onBuildRun: (callback) => subscribe('engelbart:build-run', callback),
  buildRunShow: invoke('build-run-show'),
  buildRunStop: invoke('build-run-stop'),
  buildRunStopRunnable: invoke('build-run-stop-runnable'), // (projectId, id, name | null): an accepted Build's runnable, or all
  // A post-it's Build button asks the window for its Build popup, with the card's text, and where the card and the
  // button are ({ projectId, postItId, text, card, button }, CSS px of the window).
  onBuildQuick: (callback) => subscribe('engelbart:build-quick', callback),
  // A click on a post-it's quick-task state: that task, beside the card ({ projectId, id, postItId, card, button }).
  onBuildQuickOpen: (callback) => subscribe('engelbart:build-quick-open', callback),
  // Clear and the archived versions of a workspace (src/main/store/archive.cjs).
  clearWorkspace: invoke('clear-workspace'),
  restoreArchive: invoke('restore-archive'),
  readArchive: invoke('read-archive'),
  readTextFile: invoke('read-text-file'),
  resolvePageFile: invoke('resolve-page-file'),
  stageFile: invoke('stage-file'),
  library: invoke('library'),
  projectsForLibraryItem: invoke('projects-for-library-item'),
  libraryForProject: invoke('library-for-project'),
  libraryBodies: invoke('library-bodies'),
  // (projectId | null, query) → { query, items: [{ id, field, fuzzy, snippet }], workspaces: [{ id, snippet }] } (store/search.cjs)
  searchLibrary: invoke('library-search'),
  addLibraryItem: invoke('add-library-item'),
  addLibraryPdf: invoke('add-library-pdf'),
  // The Stage's Save of a web page (MATH-17): the tab's page kept as a copy with its address. (tabId, address, { name })
  addLibraryPage: invoke('add-library-page'),
  // Dragged in (MATH-19): bytes without a path ({ mime, name, url }), and a link, kept as a copy when it is a picture or a pdf.
  addLibraryFile: invoke('add-library-file'),
  addLibraryUrl: invoke('add-library-url'),
  lookupLibraryItem: invoke('lookup-library-item'),
  pickLibraryPaths: invoke('pick-library-paths'),
  linkToWorkspace: invoke('link-to-workspace'),
  unlinkFromWorkspace: invoke('unlink-from-workspace'),
  // The project's own list (2026-10-11): (projectId, ids, { workspaceId? }) → { added, inWorkspace }; (projectId, ids) →
  // { removed }; (projectId, id) → the workspaces whose document mentions it. At most 200 ids a call.
  addToProject: invoke('add-to-project'),
  removeFromProject: invoke('remove-from-project'),
  projectItemMentions: invoke('project-item-mentions'),
  // E2B previews of saved GitHub repositories (src/main/sandbox). Adding or linking one starts it, and the answer carries
  // `sandbox_error` when it could not start. onSandboxProgress: { dataRoot, run, message, notification? } per change.
  sandboxRuns: invoke('sandbox-runs'),
  ensureSandboxes: invoke('sandbox-ensure'),
  startSandbox: invoke('sandbox-start'),
  stopSandbox: invoke('sandbox-stop'),
  sandboxEnvironment: invoke('sandbox-environment'),
  saveSandboxEnvironment: invoke('sandbox-save-environment'),
  restartSandbox: invoke('sandbox-restart'),
  // A preview in front of a focused window is in use: its sandbox sleeps 10 minutes after the last of these (library id).
  touchSandbox: invoke('sandbox-touch'),
  // A shell in a ready repository's sandbox (library id): its session's snapshot, the one already open if there is one.
  // The pane adopts it (terminal/sessions.js adoptSession).
  sandboxTerminal: invoke('sandbox-terminal'),
  windowFocused: () => windowFocused,
  onWindowFocus: (callback) => subscribe('window:focus', callback),
  onSandboxProgress: (callback) => subscribe('engelbart:sandbox-progress', callback),
  previewLibraryItem: invoke('preview-library-item'),
  // A library folder's files (MATH-22): listFolder(id, rel) one level for the @ menu; folderFile(id, rel) a mentioned file,
  // with its absolute path and whether it is there; folderFiles([{ folderId, rel }]) whether each still is.
  listFolder: invoke('list-folder'),
  folderFile: invoke('folder-file'),
  folderFiles: invoke('folder-files'),
  // A file dropped on the window: where it is on disk (the renderer's File no longer says).
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
  renameLibraryItem: invoke('rename-library-item'),
  readLibraryFile: invoke('read-library-file'),
  readAnnotations: invoke('read-annotations'),
  writeAnnotations: invoke('write-annotations'),
  // Git, Claude Code and Codex (src/main/tools): what the last check saw, and the setup dialog's buttons.
  // Every change arrives on onTools as a whole snapshot; onToolsOpen is Engelbart ▸ Set Up Tools….
  tools: invoke('tools'),
  toolsCheck: invoke('tools-check'),
  toolsInstall: invoke('tools-install'),
  toolsUpdate: invoke('tools-update'),
  toolsSignIn: invoke('tools-sign-in'),
  toolsConnect: invoke('tools-connect'), // (name) → snapshot; installs, updates, checks and signs in, whichever it needs
  toolsCancelSignIn: invoke('tools-cancel-sign-in'),
  toolsSignOut: invoke('tools-sign-out'),
  toolsSkip: invoke('tools-skip'),
  toolsAskAgain: invoke('tools-ask-again'),
  toolsSetUpdates: invoke('tools-set-updates'),
  onTools: (callback) => subscribe('engelbart:tools', callback),
  onToolsOpen: (callback) => subscribe('engelbart:tools-open', callback),
  // New versions (src/main/updates.cjs): { enabled, state, available, version, percent, dismissed }, then each change on
  // onUpdate; Restart to Update and Later from the banner (ui/UpdateBanner.jsx).
  updateState: invoke('update-state'),
  updateRestart: invoke('update-restart'),
  updateLater: invoke('update-later'),
  onUpdate: (callback) => subscribe('engelbart:update', callback),
  shellHistory: invoke('shell-history'),
  openExternal: invoke('open-external'),
  reveal: invoke('reveal'),
  // Browser pane: pages are native views in the main process (src/main/browser/views.cjs).
  browserOpen: (id, url) => ipcRenderer.invoke('browser:open', id, url),
  browserShow: (id, rect) => ipcRenderer.invoke('browser:show', id, rect),
  browserHide: (options) => ipcRenderer.invoke('browser:hide', options),
  browserCommand: (id, name) => ipcRenderer.invoke('browser:command', id, name),
  browserClose: (id) => ipcRenderer.invoke('browser:close', id),
  browserCloseAll: () => ipcRenderer.invoke('browser:close-all'),
  browserLoginReply: (requestId, credentials) => ipcRenderer.invoke('browser:login-reply', requestId, credentials),
  // Boxes on a page (MATH-70): the drawing layer over tab `id`, and the box it last removed put back. Main says when the
  // layer is up or gone ({ id, on }), when a box was removed ({ id, markId }) and when one came back.
  browserBox: (id) => ipcRenderer.invoke('browser:box', id),
  browserBoxUndo: (id) => ipcRenderer.invoke('browser:box-undo', id),
  onBrowserBoxing: (callback) => subscribe('browser:boxing', callback),
  onBrowserBoxRemoved: (callback) => subscribe('browser:box-removed', callback),
  onBrowserBoxRestored: (callback) => subscribe('browser:box-restored', callback),
  // A selected box's card (MATH-70 build 2): @bart asked from it ({ tab, markId, url, title, question, note, turns }) and
  // Stop pressed on it ({ askId }); what the Stage has running from boxes goes back for the card to show.
  onBrowserBoxAsk: (callback) => subscribe('browser:box-ask', callback),
  onBrowserBoxStop: (callback) => subscribe('browser:box-stop', callback),
  browserBoxAsks: (list) => ipcRenderer.invoke('browser:box-asks', list),
  // Continue in project from an answer in a web note's popup (2026-11-11): { tab, markId, url, title, quote, question, answer, foot }.
  onBrowserBoxContinue: (callback) => subscribe('browser:box-continue', callback),
  onBrowserOpenItem: (callback) => subscribe('browser:open-item', callback), // a mention clicked in a web note: { id }
  // A link or citation clicked in an answer in a web note's popup or a box's card (2026-11-30): { tab, url }, for the Stage to open.
  onBrowserCardLink: (callback) => subscribe('browser:card-link', callback),
  onBrowserState: (callback) => subscribe('browser:state', callback),
  onBrowserClosed: (callback) => subscribe('browser:closed', callback),
  onBrowserLogin: (callback) => subscribe('browser:login', callback),
  onBrowserOpenTab: (callback) => subscribe('browser:open-tab', callback),
  onBrowserFocusAddress: (callback) => subscribe('browser:focus-address', callback),
  browserFind: (id, text, options) => ipcRenderer.invoke('browser:find', id, text, options),
  browserStopFind: (id) => ipcRenderer.invoke('browser:stop-find', id),
  browserSection: (id, text) => ipcRenderer.invoke('browser:section', id, text), // a guide's section tinted on the page (2026-10-15)
  // A guide's suggested sections on tab `id`'s page (2026-11-11): [{ label, find, to }] each tinted, lighter than the one a
  // link asked for; null or [] clears them. Kept with the page's document (again after it navigates within itself or reloads).
  browserSections: (id, sections) => ipcRenderer.invoke('browser:sections', id, sections),
  browserContinueIn: (kind) => ipcRenderer.invoke('browser:continue-in', kind), // 'project' | 'note': what a web note's popup says Continue goes to
  onBrowserFound: (callback) => subscribe('browser:found', callback),
  // ⌘T / ⌘W from a page, and the Edit menu's Find items: { name, tab } (tab: the page that had the keyboard, else null).
  onBrowserShortcut: (callback) => subscribe('browser:shortcut', callback),
  // A page on the Stage (or its box layer or card) took the keyboard: { id } (2026-10-16, model/key-side.js).
  onBrowserFocused: (callback) => subscribe('browser:focused', callback),
  // A tab's pdf: { id, url, name, under, loading | bytes | error } (src/main/browser/views.cjs).
  onBrowserPdf: (callback) => subscribe('browser:pdf', callback),
  // Import sign-ins from the person's browsers into the Stage (MATH-18, src/main/browser/import-cookies.cjs). Domains and
  // counts only cross here; cookie values never do. import-sources -> installed browsers and profiles; import-domains ->
  // [{ domain, count }] for a profile; import -> { imported, skipped, sessionOnly, checks }.
  browserImportSources: () => ipcRenderer.invoke('browser:import-sources'),
  browserImportDomains: (browser, profile) => ipcRenderer.invoke('browser:import-domains', browser, profile),
  browserImport: (request) => ipcRenderer.invoke('browser:import', request),
  readPageAnnotations: invoke('read-page-annotations'),
  writePageAnnotations: invoke('write-page-annotations'),
  // How a source's new annotations look ({ font, ink, highlight, highlightStyle }: shared/annotation-style.cjs) and whether
  // its suggested sections show (2026-11-11). `where` is { rowId } and / or { url }. → { style, own, sectionsHidden }.
  // Settings › Appearance (2026-11-17): { dark }, and a switch of it (true | false) → { dark }.
  appearance: invoke('appearance'),
  setAppearance: invoke('set-appearance'),
  // Spellcheck (2026-12-07, model/spelling.js): the Mac's spellchecker, as this page's squiggles use it. Both answer at
  // once (about a millisecond a word; guesses about five). A right-click on a flagged word picks a guess or learns it
  // (main/index.cjs): { word, with } and { word }.
  spellingMisspelled: (word) => { try { return webFrame.isWordMisspelled(String(word)); } catch { return false; } },
  spellingGuesses: (word) => { try { return webFrame.getWordSuggestions(String(word)); } catch { return []; } },
  onSpellingReplace: (callback) => subscribe('spelling:replace', callback),
  onSpellingLearned: (callback) => subscribe('spelling:learned', callback),
  // The Stage's ad blocker (2026-11-30): { on }, a switch of it (true | false) → { on }, and every switch heard.
  adblock: invoke('adblock'),
  setAdblock: invoke('set-adblock'),
  onAdblock: (callback) => subscribe('engelbart:adblock', callback),
  annotationSettings: invoke('annotation-settings'),
  setAnnotationStyle: invoke('set-annotation-style'),
  setSectionsHidden: invoke('set-sections-hidden'),
  // Curius (2026-11-11, main/curius/curius.cjs): the connection's status { connected, name, pending, syncing, error, sent },
  // and whether a page's highlights stay off it.
  setCuriusOff: invoke('set-curius-off'),
  curiusStatus: invoke('curius-status'),
  curiusConnect: invoke('curius-connect'),
  curiusDisconnect: invoke('curius-disconnect'),
  curiusOptions: invoke('curius-options'), // { write?, read? } → the status (2026-11-22: the two switches)
  curiusPage: invoke('curius-page'), // (address) → { linkId, people, highlights } | null: what Curius has on a page
  curiusSaved: invoke('curius-saved'), // (address, title): a web page saved here, to Curius too when that is on (2026-12-11)
  curiusPast: invoke('curius-past'), // 'all' | 'none': the highlights made before connecting
  onCurius: (callback) => subscribe('engelbart:curius', callback),
  onAnnotationSettings: (callback) => subscribe('engelbart:annotation-settings', callback),
  // A source's suggested sections from every @discover guide (2026-11-11): (projectId, where) → [{ label, find, to }].
  guideSections: invoke('guide-sections'),
  postItsActivate: (projectId) => ipcRenderer.invoke('post-its:activate', projectId),
  postItsCreate: (projectId) => ipcRenderer.invoke('post-its:create', projectId),
  // The app's own open menus and dialogs (window CSS px): a card under one of them steps aside until it closes.
  postItsBlock: (rects) => ipcRenderer.invoke('post-its:block', rects),
  postItsLayout: () => ipcRenderer.invoke('post-its:layout'),
  // The sidebar's show/hide toggle: every card out of sight (true) or back (false); nothing is created or deleted.
  postItsHide: (hidden) => ipcRenderer.invoke('post-its:hide', !!hidden),
  onPostItsHidden: (callback) => subscribe('post-its:hidden', callback),
  // The trash (2026-09-22): the cards in it, newest first, each { id, text, deleted, expires }; and taking one back out.
  postItsTrashed: (projectId) => ipcRenderer.invoke('post-its:trashed', projectId),
  postItsRestore: (projectId, id) => ipcRenderer.invoke('post-its:restore', projectId, id),
  onPostItsTrash: (callback) => subscribe('post-its:trash', callback),
  onPostItsOpenNote: (callback) => subscribe('post-its:open-note', callback),
  onPostItsOpenLink: (callback) => subscribe('post-its:open-link', callback),
  // What the window would open in a new window or tab (a ⌘-click on a link): { url, newTab }, for the Stage. Listening
  // tells main a Stage is there to take it; until then, and after, main sends it to the default browser (src/main/index.cjs).
  onStageOpenLink: (callback) => {
    const off = subscribe('stage:open-link', callback);
    ipcRenderer.send('stage:links', true);
    return () => { off(); ipcRenderer.send('stage:links', false); };
  },
  // Where the sidebar's trash can is (window pixels), so a post-it dropped on it is thrown away; null when there is none.
  postItsTrashRect: (rect) => ipcRenderer.invoke('post-its:trash-rect', rect),
  onPostItsDrag: (callback) => subscribe('post-its:drag', callback),
  onPostItsError: (callback) => subscribe('post-its:error', callback),
  // Pictures of the cards a covering panel is over, to draw under it ({ projectId, cards: [{ id, x, y, width, height, url }] }).
  onPostItsStandIns: (callback) => subscribe('post-its:stand-ins', callback),
  // "Delete task": the post-it into the trash, once its task went to a workspace.
  postItsThrowOut: (projectId, id) => ipcRenderer.invoke('post-its:throw-out', projectId, id),
});

contextBridge.exposeInMainWorld('terminalAPI', terminalAPI);
contextBridge.exposeInMainWorld('engelbartAPI', engelbartAPI);
