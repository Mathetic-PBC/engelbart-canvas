'use strict';

// The app's terminals across a quit (2026-11-11). Every terminal a window opened (terminal:create) is recorded in
// <dataRoot>/terminals.json: its project, its shell's directory, and the Claude Code or Codex running in it with the
// conversation to resume (./agent-probe.cjs). The record is rewritten a moment after a terminal opens or ends, once a
// minute while the app runs (an agent typed into a shell starts without telling the app), and a last time when quitting,
// before the shells are ended. At the next launch each comes back as a shell in that directory, in the window showing
// its project, and the resume command is typed into it once the shell is ready, so the person is back in their shell
// when the agent exits, as before. `snapshotFile` (ENGELBART_RESTORE_TERMINALS, from scripts/dev-real.sh): the
// terminals of an app read from outside before it was quit; restored when newer than the app's own record, then deleted.
// The shapes and choices are ./restore-plan.cjs's.

const fs = require('node:fs');
const path = require('node:path');
const { cleanRecord, claimResumes, pickRecord, restorePlan, MAX_TERMINALS } = require('./restore-plan.cjs');
const probeModule = require('./agent-probe.cjs');

const FILE = 'terminals.json';
const RESTORABLE = new Set(['shell', 'claude', 'codex']);
const READY_MARK = '\x1b]633;A'; // the zsh wrappers' "ready for a command" (../shell-rc.cjs)
const READY_TIMEOUT_MS = 10000; // a shell whose startup files are slow, or that sends no marks (bash, fish): typed anyway
const DEBOUNCE_MS = 1500;
const REFRESH_MS = 60 * 1000;

function writeAtomic(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, text, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

const isDirectory = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };

/**
 * `manager`: the SessionManager. `dataRoot`: where terminals.json goes. `projects()` → the projects ({ id, directory });
 * `savedWindows()` → state.json's windows; `stateFile`: state.json (its age tells a stale record, restore-plan pickRecord);
 * `place(projectId, sessionId)`: the session's output goes to the window showing that project (index.cjs: windows.own).
 */
function createTerminalRestore({ manager, dataRoot, projects = () => [], savedWindows = () => [], stateFile = null, place = () => {}, home, snapshotFile = null, probe = probeModule, refreshMs = REFRESH_MS, now = () => Date.now(), log = (message) => console.warn(`[engelbart] ${message}`) }) {
  const file = path.join(dataRoot, FILE);
  const owned = new Map(); // session id → its project id (null: none known), for the sessions a window opened
  let frozen = false;
  let timer = null;
  let interval = null;
  let chain = Promise.resolve();
  let lastWritten = null;
  let lastWrittenAt = 0;

  /** A terminal a window opened: recorded from now on. */
  function register(sessionId, projectId) {
    if (frozen || typeof sessionId !== 'string') return;
    owned.set(sessionId, typeof projectId === 'string' ? projectId : null);
    changed();
  }

  /** A terminal opened, ended or closed: the record follows a moment later. */
  function changed() {
    if (frozen) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void record().catch((error) => log(`terminals not recorded: ${error.message}`)); }, DEBOUNCE_MS);
    if (timer.unref) timer.unref();
  }

  async function build() {
    const sessions = manager.list().filter((session) => owned.has(session.id) && session.status === 'running' && RESTORABLE.has(session.provider) && Number.isInteger(session.pid));
    for (const id of owned.keys()) if (!manager.get(id)) owned.delete(id);
    const probed = sessions.length ? await probe.probeShells(sessions.map((session) => session.pid)) : [];
    const byPid = new Map(probed.map((entry) => [entry.pid, entry]));
    const found = sessions.map((session) => (byPid.get(session.pid) || {}).agent || null);
    const agents = claimResumes(found);
    const terminals = sessions.map((session, index) => {
      const seen = byPid.get(session.pid) || {};
      return {
        projectId: owned.get(session.id) || null,
        // after the agent menu's Claude Code or Codex exits, its tab is a shell; while it runs, the agent is what resumes
        provider: session.provider,
        cwd: seen.cwd || session.cwd,
        cols: session.cols,
        rows: session.rows,
        agent: agents[index],
      };
    });
    return cleanRecord({ version: 1, savedAt: new Date(now()).toISOString(), source: 'app', terminals: terminals.slice(0, MAX_TERMINALS) });
  }

  /**
   * Writes the record. Unchanged terminals are written again once a refresh interval has passed, so its date stays
   * close to the windows' (a stale record is told by that). `final`: the last, at quit; nothing is written after it.
   */
  function record({ final = false } = {}) {
    const step = chain.then(async () => {
      if (frozen) return null;
      const next = await build();
      if (final) frozen = true;
      const body = JSON.stringify(next.terminals);
      const due = final || body !== lastWritten || now() - lastWrittenAt >= refreshMs - 1000;
      if (!due) return next;
      writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
      lastWritten = body;
      lastWrittenAt = now();
      return next;
    });
    chain = step.catch(() => {});
    return step;
  }

  function start() {
    if (interval || !refreshMs) return;
    interval = setInterval(() => { void record().catch((error) => log(`terminals not recorded: ${error.message}`)); }, refreshMs);
    if (interval.unref) interval.unref();
    manager.on('exit', ({ id }) => { if (owned.has(id)) changed(); });
  }

  /** At quit, after the last record: the shells being ended change nothing kept. */
  function stop() {
    frozen = true;
    clearTimeout(timer);
    clearInterval(interval);
    timer = null;
    interval = null;
  }

  /** Types `command` once the session's shell says it is ready (or after a while, for one that never says). */
  function typeWhenReady(sessionId, command) {
    const session = manager.get(sessionId);
    const marks = session && /(^|\/)zsh$/.test(session.shell || '');
    let done = false;
    let wait = null;
    const send = () => {
      if (done) return;
      done = true;
      clearTimeout(wait);
      manager.off('data', onData);
      try { manager.write(sessionId, `${command}\r`); } catch (error) { log(`a terminal's agent was not resumed: ${error.message}`); }
    };
    const onData = (payload) => { if (payload && payload.id === sessionId && typeof payload.data === 'string' && payload.data.includes(READY_MARK)) send(); };
    manager.on('data', onData);
    wait = setTimeout(send, marks ? READY_TIMEOUT_MS : 0);
  }

  /**
   * At launch, before any window's terminal pane attaches (synchronous, so a pane never finds its project empty and
   * starts a shell of its own): the terminals of the newer record come back. → [{ id, projectId, cwd, command }]
   */
  function restore() {
    let snapshot = null;
    if (snapshotFile) {
      snapshot = readJson(snapshotFile);
      try { fs.rmSync(snapshotFile, { force: true }); } catch { /* restored once either way */ }
    }
    let stateMtime = null;
    try { stateMtime = stateFile ? fs.statSync(stateFile).mtimeMs : null; } catch { stateMtime = null; }
    const chosen = pickRecord({ own: readJson(file), snapshot, stateMtime });
    if (!chosen) return [];
    let plan = [];
    try { plan = restorePlan(chosen.record, { projects: projects(), windows: savedWindows(), home, exists: isDirectory }); } catch (error) { log(`terminals not restored: ${error.message}`); return []; }
    const started = [];
    for (const entry of plan) {
      let session;
      try {
        session = manager.create({ provider: 'shell', cwd: entry.cwd, cols: entry.cols, rows: entry.rows, projectId: entry.projectId || undefined });
      } catch (error) {
        log(`a terminal was not restored (${entry.cwd}): ${error.message}`);
        continue;
      }
      owned.set(session.id, entry.projectId);
      try { place(entry.projectId, session.id); } catch { /* it goes to the first window whose terminal attaches */ }
      if (entry.command) typeWhenReady(session.id, entry.command);
      started.push({ id: session.id, projectId: entry.projectId, cwd: entry.cwd, command: entry.command });
    }
    if (started.length) log(`${started.length} terminal${started.length === 1 ? '' : 's'} restored from the ${chosen.from === 'snapshot' ? 'snapshot of the app quit by dev-real.sh' : 'last run'}`);
    changed();
    return started;
  }

  return { register, changed, record, start, stop, restore, file };
}

module.exports = { createTerminalRestore, TERMINALS_FILE: FILE };
