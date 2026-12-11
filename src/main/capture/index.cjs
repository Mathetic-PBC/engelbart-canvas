'use strict';

// Quick capture (2026-11-17): a bar over whatever is in front, opened from any app, that keeps a thought, asks a
// question, finds things in the library and saves the page in front. The design is design/quick-capture-mockup; the
// spec is the workspaces "Quick capture of thoughts" and "Quick Capture".
//
// This file is what the app holds of it: the helper (./keys.cjs), the shortcuts (./shortcuts.cjs), the windows
// (./window.cjs) and what the bar does (./actions.cjs), and the channels its page (src/renderer/capture, with
// ./preload.cjs) and Settings' Keyboard shortcuts page call them by. Mac only: elsewhere `createQuickCapture` answers
// an object that does nothing, and the shortcuts page still changes the in-app ones.

const path = require('node:path');
const { assertTrustedRenderer } = require('../ipc-validation.cjs');
const { createKeys, helperPath } = require('./keys.cjs');
const { createShortcuts, SHORTCUTS_FILE } = require('./shortcuts.cjs');
const { createCaptureWindow, CAPTURE_URL, stamp } = require('./window.cjs');
const { createResume } = require('./resume.cjs');
// ⌘K's picture: of the window in front on the display the bar is on (./shot.cjs).
const { shootWindow, shotTarget } = require('./shot.cjs');
const { createCapture, describeFront, MAX_PICTURES, PICTURE_TYPES } = require('./actions.cjs');
const { dailyName } = require('../store/daily.cjs');
const { comboLabel, caps, isDouble } = require('../../shared/shortcuts.cjs');
const { commandOf, bodyOf, agentOf, firstLink, asksOutright } = require('../../shared/capture-text.cjs');
const { EFFORT_LABELS, readQuestion, withChoice } = require('../bart/question.cjs');
const { remindsOutright, readWhen } = require('../../shared/capture-when.cjs');

// Browsers whose window says which page it shows once Engelbart may ask (Accessibility).
const BROWSERS = /^(com\.google\.Chrome|com\.apple\.Safari|company\.thebrowser\.Browser|com\.brave\.Browser|com\.microsoft\.edgemac|org\.mozilla\.firefox|company\.thebrowser\.dia|org\.chromium\.Chromium)/i;
const WARM_MS = 2500;
function createQuickCapture({ app, BrowserWindow, screen, globalShortcut, ipcMain, shell, homeRoot, appRoot, context, projects, library, search, folders = null, zotero = null, docs, reveal, focusedPlace = () => null, ownState = async () => null, chatStep = () => '', chatModels = () => null, reminders = null, bart = () => null, nameChat = () => null, classify = null, importHighlights = null, shoot = shootWindow, savedPage = () => {}, markOwn = async () => false, clipboard = null, broadcast = () => {}, trustedHandler, platform = process.platform, headless = false, register = !headless, captureDefault = null, log = () => {} }) {
  const mac = platform === 'darwin';
  // The bar itself is the Mac's (the helper that hears ⌘⌘ and the screenshot are Mac-only). A hidden smoke run on Linux
  // (the VM the smokes run in, ENGELBART_CAPTURE_SMOKE=1) makes the bar's window and its handlers too, never the helper.
  const windowed = mac || (headless && process.env.ENGELBART_CAPTURE_SMOKE === '1');
  let frontNow = describeFront(null);
  let suspended = false;

  const keys = mac ? createKeys({
    file: helperPath({ resourcesPath: process.resourcesPath, packaged: app.isPackaged, root: appRoot }),
    onTap: (front, at) => { if (!suspended) void trigger(front, at); }, // eslint-disable-line no-use-before-define
    log,
  }) : null;
  // The reader's run is started as the bar opens and dropped when it closes with nothing sent (./classify.cjs).
  const win = windowed ? createCaptureWindow({
    BrowserWindow, screen, preload: path.join(__dirname, 'preload.cjs'), headless,
    onClosed: () => { if (classify && classify.cool) classify.cool(); background(); }, // eslint-disable-line no-use-before-define
  }) : null;
  const shortcuts = createShortcuts({
    file: path.join(homeRoot, SHORTCUTS_FILE),
    globalShortcut,
    keys,
    enabled: mac && register,
    onCapture: () => { if (!suspended) void trigger(null); }, // eslint-disable-line no-use-before-define
    captureDefault,
    changed: (state) => broadcast('engelbart:shortcuts-changed', state),
  });
  const actions = createCapture({
    context, projects, library, search, folders, zotero,
    changeDoc: docs.changeDoc, addLink: docs.addLink, describeLink: docs.describeLink,
    reveal, placeNow: focusedPlace, announce: (channel, payload) => broadcast(channel, payload), bart, nameChat, importHighlights, savedPage, log, markOwn,
    shoot: mac ? (target) => shoot(target) : null,
  });

  /**
   * Whether what was typed is asked or kept. The person's own word first: `/remember` and `/ask`, then what the bar
   * was told with (`intent`: ⌘↵ and the Ask Bart row ask) and a line that asks outright (a word that asks, then "?": no
   * model), then a project picked to save into and a link alone, which are kept. Anything else, a "?" at its end or not,
   * is the reader's to say (./classify.cjs): Haiku or Luna, at medium unless Settings says otherwise. → { kind: 'ask' | 'remember', by: 'said' | 'model' | 'fallback' }
   */
  function saidKind(typed, intent, dest) {
    const said = commandOf(typed), body = bodyOf(typed);
    if (said === 'remember') return { kind: 'remember', by: 'said' };
    if (!said && !intent && !dest && reminders && remindsOutright(body)) return { kind: 'remind', by: 'said' }; // "remind me…" (2026-12-11)
    if (said === 'ask' || intent === 'ask' || agentOf(typed).agent || asksOutright(typed)) return { kind: 'ask', by: 'said' }; // an agent named is asked, and a line that asks outright
    if (intent === 'remember' || dest) return { kind: 'remember', by: 'said' };
    const link = firstLink(body);
    if (link && body.replace(/^https?:\/\//i, '').replace(/\/$/, '') === link.replace(/^https?:\/\//i, '').replace(/\/$/, '')) return { kind: 'remember', by: 'said' };
    return null;
  }
  async function kindOf(typed, intent, dest) {
    const said = saidKind(typed, intent, dest);
    if (said) return said;
    if (!classify) return { kind: 'remember', by: 'fallback' };
    const read = await classify(bodyOf(typed));
    return { kind: read.kind === 'question' ? 'ask' : read.kind === 'remind' && reminders ? 'remind' : 'remember', by: read.by, model: read.model || null };
  }
  // What a run says of itself, as the bar's answer shows it: the step it is on, what it is doing, the answer so far.
  const shownProgress = (progress) => ({
    ...(progress && progress.name ? { step: `${progress.name} · ${String(EFFORT_LABELS[progress.effort] || progress.effort || '').toLowerCase()}` } : {}),
    ...(progress && typeof progress.activity === 'string' ? { activity: progress.activity.slice(0, 200) } : {}),
    ...(progress && Array.isArray(progress.lines) ? { lines: progress.lines.slice(0, 600).map((line) => String(line).slice(0, 4000)) } : {}),
  });
  // The bar's id for what it sent → its run: { askId, agent, projectId, workspaceId, ref, tracked }.
  // A question still running when the bar is closed goes on (2026-11-24, Hudson: "there should be a 'Answer in background
  // button' where it just continues but in the note ... and it shows up in agents"): from then it is one of Agents' rows
  // (state.json `agents`, as a question asked in a document is), running, then waiting to be looked at once its answer is
  // in the note. One answered while the bar showed it was seen there, and is no row.
  const asks = new Map();
  // The conversations the bar's questions to Chat started, by the bar's id for the first: { at, ref, noteId, name, title,
  // turns: what was asked and answered as the bar showed it, running }. A reply goes on with one while the bar shows it;
  // the last few are held (a new opening of the bar starts afresh, so older ones are never asked for).
  const threads = new Map();
  const THREADS_HELD = 12;
  // The bar's last Chat conversation, for its Resume pill (./resume.cjs).
  const lastChat = createResume();
  function keepThread(key, record) {
    const held = { ...record, turns: [], running: false };
    threads.set(key, held);
    while (threads.size > THREADS_HELD) threads.delete(threads.keys().next().value);
    return held;
  }
  const tellNav = () => broadcast('engelbart:nav', {});
  const tracking = async (work) => { try { work(await context()); tellNav(); } catch (error) { log(`capture agent: ${error && error.message}`); } };
  function background() {
    for (const run of asks.values()) {
      if (run.tracked) continue;
      run.tracked = true;
      void tracking((ctx) => projects.agentStarted(ctx, { id: run.askId, kind: run.agent, projectId: run.projectId, workspaceId: run.workspaceId, doc: run.ref }));
    }
  }

  // Engelbart's own window, when it is the app in front: the document it shows is where the thought was had, and with it
  // what the Stage shows and the text selected (`ownState`, the window's own word; 2026-11-22, Hudson: "we wanna presrve
  // combinations of context"). What the window says is checked against the store: only its ids are taken on trust.
  const short = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  async function ownFront(raw) {
    if (!raw || raw.pid !== process.pid) return null;
    const place = focusedPlace();
    if (!place || !place.projectId) return { title: '', where: 'Engelbart' };
    const state = await ownState().catch(() => null);
    const mine = state && state.projectId === place.projectId ? state : null;
    const seen = {};
    if (mine && mine.stage && typeof mine.stage === 'object' && short(mine.stage.input, 8192)) {
      seen.stage = { kind: ['pdf', 'web', 'file'].includes(mine.stage.kind) ? mine.stage.kind : 'file', title: short(mine.stage.title, 300), input: short(mine.stage.input, 8192), rowId: /^[\w-]{1,64}$/.test(String(mine.stage.rowId || '')) ? String(mine.stage.rowId) : null };
    }
    if (mine && short(mine.selection, 5000).trim()) { seen.selection = short(mine.selection, 5000); seen.selectionIn = mine.selectionIn === 'stage' ? 'stage' : 'doc'; }
    try {
      const ctx = await context(), project = projects.findProject(ctx, place.projectId);
      const doc = mine && mine.doc && typeof mine.doc === 'object' ? mine.doc : null;
      if (doc && doc.kind === 'note' && /^[\w-]{1,64}$/.test(String(doc.id || ''))) {
        const row = await ctx.libraryDb.get(String(doc.id));
        if (row) return { title: row.name, where: `Engelbart › ${project.name}`, noteId: row.id, projectId: project.id, ...seen };
      }
      const workspaceId = doc && doc.kind === 'workspace' && /^[\w-]{1,64}$/.test(String(doc.id || '')) ? String(doc.id) : place.workspaceId;
      if (workspaceId) {
        try { const { workspace } = projects.findWorkspace(ctx, place.projectId, workspaceId); return { title: workspace.name, where: `Engelbart › ${project.name}`, workspaceId: workspace.id, projectId: project.id, ...seen }; } catch { /* gone: the project alone */ }
      }
      return { title: project.name, where: 'Engelbart', projectId: project.id, ...seen };
    } catch { return { title: '', where: 'Engelbart', ...seen }; }
  }
  // What the bar's page is told of the front: never the selection's text or the address, only that there is one.
  const shownFront = (at, raw) => ({
    kind: at.kind, app: at.app, title: at.title, where: at.where, noun: at.noun, marks: at.selection ? 1 : 0, shot: !!at.window || !!(at.windows && at.windows.length),
    // a browser in front that Engelbart may not yet ask about: the pill offers to allow it
    allow: !at.noun && !!raw && raw.ax === false && BROWSERS.test(String(raw.bundle || '')),
  });

  // What is in front, asked again while the bar is up: ⌘⌘ gave the keyboard back to a bar shown without it, and an entry
  // or ⌘S then is about what is in front now. The page is told on `capture:front`; what the bar sends waits for it
  // (`frontReady`). (A press elsewhere closes the bar, 2026-11-28; from 2026-11-22 it stayed up and came here.)
  let frontSeq = 0, frontReady = Promise.resolve();
  function learnFront(given) {
    const seq = ++frontSeq;
    frontReady = (async () => {
      // A hidden run (a smoke) says nothing of what is in front: it would be whatever the desktop shows that day.
      const raw = given || (keys && register ? await keys.front() : {});
      const said = describeFront(raw, await ownFront(raw));
      if (seq !== frontSeq) return;
      frontNow = said;
      if (win && win.shown) win.send('capture:front', shownFront(said, raw));
    })().catch((error) => log(`capture front: ${error && error.message}`));
    return frontReady;
  }
  const frontSettled = async () => { await frontReady; return frontNow; };

  async function trigger(front, at = stamp()) {
    if (!win) return false;
    if (win.shown) {
      // ⌘⌘ while the bar is up: it closes when it has the keyboard; up without it (should it ever be: a press elsewhere
      // closes it), it takes the keyboard back as it was, with what is in front now.
      if (win.focused()) { win.hide('toggle'); return false; }
      win.refocus();
      void learnFront(front);
      if (classify && classify.warm) classify.warm();
      return true;
    }
    const timing = { at };
    // What is in front is asked before the bar takes the keyboard: Engelbart's own window, in front, would lose the
    // selection it is asked for. The helper answers in ~3 ms (scripts/probe-capture-speed.cjs, 2026-11-22).
    frontSeq += 1; frontReady = Promise.resolve();
    const raw = front || (keys && register ? await keys.front() : {});
    timing.front = stamp();
    frontNow = describeFront(raw, await ownFront(raw));
    timing.own = stamp();
    const bind = shortcuts.read().capture;
    let pick = null;
    try { pick = chatModels(); } catch { pick = null; }
    const payload = { front: shownFront(frontNow, raw), today: dailyName(new Date()), chat: chatStep(), pick, resume: lastChat.available(), shortcut: { caps: caps(bind), double: isDouble(bind), label: comboLabel(bind) }, timing };
    timing.payload = stamp();
    const shown = await win.show(payload);
    // The reader's run is started once the bar is up, not before: starting it (a login shell, ~2 ms of this process)
    // is nothing the bar needs to be seen.
    if (shown && classify && classify.warm) setImmediate(() => { if (win.shown) classify.warm(); });
    return shown;
  }

  /* ------------------------------------------------------------ the bar's own channels */
  const fromBar = (handler) => async (event, ...args) => {
    assertTrustedRenderer(event, CAPTURE_URL);
    const contents = win && win.contents();
    if (!contents || event.sender !== contents) throw new Error('IPC rejected: not the capture bar');
    return handler(...args);
  };
  const text = (value, max = 20000) => { if (typeof value !== 'string' || value.length > max) throw new TypeError('text is missing or too long'); return value; };
  const destOf = (value) => (value && typeof value === 'object' && typeof value.projectId === 'string' && value.projectId.length <= 64
    ? { projectId: value.projectId, workspaceId: typeof value.workspaceId === 'string' && value.workspaceId.length <= 64 ? value.workspaceId : null } : null);
  // The pictures the bar holds when it sends: [{ name, mime, bytes }], as its page read or was given them.
  const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
  const picturesOf = (value) => {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > MAX_PICTURES) throw new TypeError(`at most ${MAX_PICTURES} pictures can be attached`);
    return value.map((one) => {
      const mime = one && typeof one.mime === 'string' ? one.mime : '';
      if (!PICTURE_TYPES[mime]) throw new TypeError('Only png, jpeg, gif and webp images can be attached.');
      const raw = one.bytes, bytes = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength) : raw instanceof ArrayBuffer ? Buffer.from(raw) : null;
      if (!bytes || !bytes.length || bytes.length > MAX_PICTURE_BYTES) throw new TypeError('The picture is empty or larger than 20 MB.');
      return { name: typeof one.name === 'string' ? one.name.slice(0, 200) : '', mime, bytes };
    });
  };
  const answer = async (work) => { try { return { ok: true, ...(await work()) }; } catch (error) { log(`capture: ${error && error.message}`); return { ok: false, error: String((error && error.message) || error).slice(0, 300) }; } };

  // The step a Chat question starts on, as the bar shows it ("Sonnet · high"): the one picked in its selector, else Chat's own.
  const stepLabel = (choice) => {
    if (!choice) return chatStep();
    try {
      const { models } = chatModels() || {};
      const step = models ? readQuestion(withChoice('a question', models, choice), models).steps[0] : null;
      return step ? `${step.name} · ${String(EFFORT_LABELS[step.effort] || step.effort).toLowerCase()}` : chatStep();
    } catch { return chatStep(); }
  };
  // The model and effort picked in the bar's selector (the document's, src/renderer/workspace/BartPicker.jsx), as sent.
  const choiceOf = (value) => (value && typeof value === 'object' && /^[\w.-]{1,24}$/.test(String(value.model || '')) && /^[\w.-]{1,24}$/.test(String(value.effort || '')) ? { model: String(value.model), effort: String(value.effort) } : null);
  // What the bar is told of a run under the id it sent (`capture:answer`), and the turn being answered as it was last told
  // (`live`, which a Resume while it runs draws from).
  function answerFor(id) {
    const out = { live: null };
    out.tell = (payload) => {
      const live = out.live;
      if (live && !payload.done) { if (payload.step) live.step = payload.step; if (Array.isArray(payload.lines)) live.lines = payload.lines; if (typeof payload.activity === 'string') live.activity = payload.activity; }
      if (id && win) win.send('capture:answer', { id, ...payload });
    };
    out.onProgress = (progress) => { const shown = shownProgress(progress); if (Object.keys(shown).length) out.tell(shown); };
    return out;
  }
  // A run the bar started, followed to its end: a row of Agents once the bar is closed, its conversation's turns kept.
  function follow({ key, started, held, told, step = '' }) {
    const run = { askId: started.askId, agent: started.agent, projectId: started.projectId, workspaceId: started.workspaceId, ref: started.ref, tracked: false };
    asks.set(key, run);
    if (held) { held.running = true; told.live = { id: key, asked: started.question, step, lines: [], activity: '' }; held.live = told.live; }
    // sent with the bar already closed: in the background from the start
    if (!win.shown) background();
    void started.done.then((out) => {
      asks.delete(key);
      if (held) {
        const live = told.live;
        held.running = false;
        if (held.live === live) held.live = null;
        // what the bar showed of it too (its lines, sources and foot), for a Resume to draw it again
        if (!out.failed && !out.stopped) held.turns.push({ question: started.question, answer: (out.body || []).join('\n').trim(), id: key, body: out.body || [], names: out.names || {}, foot: out.foot || '', step: (live && live.step) || step });
      }
      if (run.tracked) void tracking((ctx) => (out.stopped ? projects.agentStopped(ctx, run.askId) : projects.agentFinished(ctx, run.askId)));
      told.tell({ done: true, ...out, t: { answered: stamp() } });
    });
  }

  if (windowed) {
    ipcMain.handle('capture:tree', fromBar(() => actions.tree()));
    ipcMain.handle('capture:find', fromBar((query) => actions.find(text(query, 2000))));
    ipcMain.handle('capture:preview', fromBar((id) => actions.preview(text(id, 64))));
    // The @ menu (2026-11-30): what it offers, as the document's in today's note does; the search its rows are ranked
    // by; a library folder's (or Zotero's) level opened in it.
    ipcMain.handle('capture:mentions', fromBar(async () => actions.mentionData({ front: await frontSettled() })));
    ipcMain.handle('capture:mention-search', fromBar((query) => actions.mentionSearch(text(query, 2000))));
    ipcMain.handle('capture:list-folder', fromBar((id, rel) => actions.listFolder(text(id, 64), rel == null ? '' : text(rel, 4096))));
    ipcMain.handle('capture:link', fromBar((url) => actions.link(text(url, 4096))));
    ipcMain.handle('capture:remember', fromBar((input) => answer(async () => { const kept = await actions.remember({ text: text(input && input.text), dest: destOf(input && input.dest), front: await frontSettled() }); lastChat.other(); return kept; })));
    // What was typed, sent: kept, or asked (kindOf). A question's answer follows on `capture:answer`, each with the id
    // the bar sent it under: { step } , { activity }, { lines } as it comes, then { done, body, foot, failed, stopped }.
    ipcMain.handle('capture:send', fromBar((input) => answer(async () => {
      const t = { got: stamp() }; // the timing of what was sent: received, read, written (the bar keeps it with its own)
      const value = input && typeof input === 'object' ? input : {};
      const typed = text(value.text), dest = destOf(value.dest), pictures = picturesOf(value.pictures), front = await frontSettled();
      const id = typeof value.id === 'string' && /^[\w-]{6,64}$/.test(value.id) ? value.id : '';
      // A reply typed under an answer (`thread`: the conversation the bar's first question started) is its next turn, with
      // no reader: in a conversation, what is typed is answered. `/remember` still keeps it, and another agent named
      // (@discover, @create, @brainstorm) is asked anew, as such a line typed under a conversation in a document is.
      const thread = typeof value.thread === 'string' ? threads.get(value.thread) || null : null;
      const named = agentOf(typed).agent;
      const reply = !!thread && commandOf(typed) !== 'remember' && (!named || named === 'bart') && !!bodyOf(agentOf(typed).rest);
      // Pictures with nothing typed are kept: there is nothing for the reader to read.
      const read = reply ? { kind: 'ask', by: 'thread' } : !bodyOf(typed) && pictures.length ? { kind: 'remember', by: 'said' } : await kindOf(typed, value.intent === 'ask' || value.intent === 'remember' ? value.intent : '', dest);
      t.read = stamp();
      // A reminder (2026-12-11): with a time the line gives, set now; without one, the bar shows its time pill and nothing
      // is set until a time is picked there (capture:remind).
      if (read.kind === 'remind') {
        const said = readWhen(bodyOf(typed)), text = said.text || bodyOf(typed);
        lastChat.other();
        if (!said.at) { t.done = stamp(); return { kind: 'remind', by: read.by, text, at: null, day: said.day ? said.day.toISOString() : null, t }; }
        const kept = reminders.add({ text, at: said.at, from: 'bar' });
        t.done = stamp();
        return { kind: 'remind', by: read.by, text: kept.text, at: kept.at, id: kept.id, t };
      }
      if (read.kind === 'remember') { const kept = await actions.remember({ text: typed, dest, front, pictures }); t.done = stamp(); lastChat.other(); return { kind: 'remember', by: read.by, ...kept, t }; }
      const choice = choiceOf(value.choice);
      const told = answerFor(id);
      if (reply && thread.running) throw new Error('Bart is still answering. Wait for the answer, then reply.');
      const started = reply ? await actions.followUp({ thread, text: typed, pictures, choice, onProgress: told.onProgress }) : await actions.ask({ text: typed, front, pictures, choice, onProgress: told.onProgress });
      t.done = stamp();
      const key = id || started.askId;
      // Chat's conversation, which a reply typed under its answer goes on with: kept under the bar's id for its first question.
      const held = reply ? thread : started.agent === 'bart' && started.at ? keepThread(key, { at: started.at, ref: started.ref, noteId: started.noteId, name: started.name, title: started.title }) : null;
      if (held) lastChat.chat(reply ? value.thread : key, held); else lastChat.other();
      follow({ key, started, held, told, step: started.agent === 'bart' ? stepLabel(choice) : '' });
      // A named agent starts on its own levels, as in a document; the bar is told the step once the run says it.
      return { kind: 'ask', by: read.by, name: started.name, noteId: started.noteId, agent: started.agent, chat: started.agent === 'bart' ? stepLabel(choice) : '', thread: held ? (reply ? value.thread : key) : null, t };
    })));
    // A reminder's time picked in the bar's time pill (2026-12-11): { text, at } → { id, text, at }. Taken back with
    // capture:unremind (its Undo).
    ipcMain.handle('capture:remind', fromBar((input) => answer(async () => {
      if (!reminders) throw new Error('Reminders are not on.');
      const value = input && typeof input === 'object' ? input : {};
      const kept = reminders.add({ text: text(value.text), at: typeof value.at === 'string' ? value.at : '', from: 'bar' });
      return { id: kept.id, text: kept.text, at: kept.at };
    })));
    ipcMain.handle('capture:unremind', fromBar((id) => answer(async () => ({ removed: !!reminders && typeof id === 'string' && reminders.remove(id) }))));
    // The last answer of the bar's conversation with Chat asked again on the model and effort picked (2026-12-11, Hudson:
    // "It should also be able to escalate to a harder model, just like a Bart chat"): { id, thread, choice }. Its answer
    // follows on `capture:answer` under `id`, as a question's does.
    ipcMain.handle('capture:regenerate', fromBar((input) => answer(async () => {
      const value = input && typeof input === 'object' ? input : {};
      const id = typeof value.id === 'string' && /^[\w-]{6,64}$/.test(value.id) ? value.id : '';
      const key = typeof value.thread === 'string' ? value.thread : '', held = threads.get(key) || null;
      if (!id || !held) throw new Error('That conversation is gone. Ask again.');
      if (held.running) throw new Error('Bart is still answering. Wait for the answer, then try another model.');
      const choice = choiceOf(value.choice), told = answerFor(id);
      const started = await actions.regenerate({ thread: held, choice, onProgress: told.onProgress });
      held.turns.pop(); // the answer that gave way
      lastChat.chat(key, held);
      follow({ key: id, started, held, told, step: stepLabel(choice) });
      return { kind: 'ask', noteId: started.noteId, agent: 'bart', chat: stepLabel(choice), thread: key };
    })));
    // What is typed, read ahead while the typing rests (2026-11-22, Hudson: "find a way to make it faster"): the reader
    // is the slowest part of sending, 1.3–2.7 s on Haiku from a run held ready (scripts/probe-capture-reader.cjs), so
    // Enter on the same words finds it said. Only what the reader would be asked; the page sends nothing for a project
    // picked, a line that asks outright (Ask Bart) or a command.
    ipcMain.on('capture:prefetch', (event, typed) => {
      if (!win || win.contents() !== event.sender || !classify || !classify.prefetch) return;
      if (typeof typed !== 'string' || typed.length > 20000 || !bodyOf(typed) || saidKind(typed, '', null)) return;
      classify.prefetch(bodyOf(typed));
    });
    ipcMain.handle('capture:stop-ask', fromBar((id) => { const run = asks.get(String(id)); return run ? actions.stopAsk(run.askId) : false; }));
    // "Today's note" under the bar: Engelbart brought forward on today's daily note, made if it is not there yet.
    ipcMain.handle('capture:open-today', fromBar(() => answer(() => actions.openToday())));
    ipcMain.handle('capture:open', fromBar((id) => answer(() => actions.open(text(id, 64)))));
    ipcMain.handle('capture:open-place', fromBar((place) => answer(async () => (await actions.openPlace(place && typeof place === 'object' ? { rowId: typeof place.rowId === 'string' && place.rowId.length <= 64 ? place.rowId : null, noteId: typeof place.noteId === 'string' ? place.noteId : null, ...(destOf(place) || {}) } : {})) || {})));
    // A citation or a link in an answer, clicked: opened in Engelbart, on the Stage or beside the document.
    ipcMain.handle('capture:open-link', fromBar((href) => answer(() => actions.openLink(text(href, 8192)))));
    ipcMain.handle('capture:save-page', fromBar((input) => answer(async () => { const saved = await actions.savePage({ front: await frontSettled(), dest: destOf(input && input.dest), note: text((input && input.note) || ''), pictures: picturesOf(input && input.pictures) }); lastChat.other(); return saved; })));
    // Resume: the bar's last Chat conversation, drawn again under the bar as it was (its turns, the one still being
    // answered, if any, which the bar then follows by its id), the field for a reply. → { thread, noteId, name, turns, live }
    ipcMain.handle('capture:resume', fromBar(() => answer(async () => {
      const shown = lastChat.snapshot();
      if (!shown) throw new Error('There is no conversation to resume.');
      return shown;
    })));
    // The bar held up while Bart answers, and until the finished answer has been looked at (./window.cjs hold).
    ipcMain.on('capture:hold', (event, on) => { if (win.contents() === event.sender) win.hold(on === true); });
    // ⌘K: a picture of the window in front, for the bar to hold with what is typed ({ name, mime, bytes }). With none
    // back, the pane where recording the screen is allowed is opened.
    ipcMain.handle('capture:shot', fromBar(async () => {
      const out = await answer(async () => {
        const front = await frontSettled(), target = shotTarget(front, win.display());
        // the display itself (nothing open on it): the bar is put out of the picture while it is taken
        return target && target.rect ? win.hiddenFor(() => actions.shot({ front, target })) : actions.shot({ front, target });
      });
      if (!out.ok && /Screen & System Audio Recording/.test(out.error)) void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture').catch(() => {});
      return out;
    }));
    // ⌘V with a picture the page was not handed as a file (the paste carried neither a file nor text): the clipboard's
    // image, as a png. → { ok, name, mime, bytes } | { ok: false }
    ipcMain.handle('capture:clip-image', fromBar(() => answer(async () => {
      const image = clipboard && clipboard.readImage ? clipboard.readImage() : null;
      if (!image || image.isEmpty()) throw new Error('There is no picture on the clipboard.');
      const bytes = image.toPNG();
      if (!bytes.length || bytes.length > MAX_PICTURE_BYTES) throw new Error('The picture is empty or larger than 20 MB.');
      return { name: 'Pasted image', mime: 'image/png', bytes };
    })));
    // macOS's own dialog for Accessibility, and the pane where it is turned on (the dialog shows once).
    ipcMain.handle('capture:allow-front', fromBar(() => { win.hide('allow'); return allowFront(); })); // eslint-disable-line no-use-before-define
    ipcMain.on('capture:close', (event) => { try { assertTrustedRenderer(event, CAPTURE_URL); } catch { return; } if (win.contents() === event.sender) win.hide('asked'); });
    ipcMain.on('capture:bar', (event, rect) => { if (win.contents() === event.sender) win.setBar(rect); });
    ipcMain.on('capture:solid', (event, on) => { if (win.contents() === event.sender) win.setSolid(on === true); });
    // The bar dragged by its own surface (2026-11-28): { start } as the press begins, { dx, dy } from there as it moves,
    // { end } as it is let go.
    ipcMain.on('capture:drag', (event, at) => {
      if (win.contents() !== event.sender || !at || typeof at !== 'object') return;
      if (at.start === true) win.dragStart();
      else if (at.end === true) win.dragEnd();
      else if (Number.isFinite(at.dx) && Number.isFinite(at.dy) && Math.abs(at.dx) < 100000 && Math.abs(at.dy) < 100000) win.dragTo(at.dx, at.dy);
    });
  }

  function allowFront() {
    if (!keys) return false;
    keys.promptAccessibility();
    void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility').catch(() => {});
    return true;
  }

  /* ------------------------------------------------------------ Settings › Keyboard shortcuts (the app's windows) */
  ipcMain.handle('engelbart:shortcuts', trustedHandler(() => shortcuts.state()));
  ipcMain.handle('engelbart:save-shortcut', trustedHandler((id, binding) => shortcuts.save(String(id), binding)));
  ipcMain.handle('engelbart:reset-shortcut', trustedHandler((id) => shortcuts.reset(String(id))));
  // While Settings records a new shortcut the old one must not fire: its keys are what is being pressed.
  ipcMain.handle('engelbart:shortcuts-recording', trustedHandler((on) => {
    suspended = on === true;
    if (suspended) shortcuts.stop(); else shortcuts.apply();
    return true;
  }));
  ipcMain.handle('engelbart:allow-front', trustedHandler(() => allowFront()));
  ipcMain.handle('engelbart:open-capture', trustedHandler(() => trigger(null)));

  let warm = null;
  return {
    /** Registers the shortcut and, a little later, makes the bar's windows so its first opening is quick. */
    start() {
      const state = shortcuts.apply();
      if (win && !headless) { warm = setTimeout(() => { void win.make(); }, WARM_MS); if (warm.unref) warm.unref(); }
      return state;
    },
    open: () => trigger(null),
    state: () => shortcuts.state(),
    binds: () => shortcuts.read(),
    window: win,
    actions,
    stop() {
      if (warm) clearTimeout(warm);
      shortcuts.stop();
      if (classify && classify.cool) classify.cool();
      if (keys) keys.stop();
      if (win) win.destroy();
    },
  };
}

module.exports = { createQuickCapture, shootWindow };
