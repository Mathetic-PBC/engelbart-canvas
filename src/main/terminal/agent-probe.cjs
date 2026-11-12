'use strict';

// What runs in a terminal right now (2026-11-11), read from the processes themselves: the shell's directory, and the
// Claude Code or Codex running in it with the conversation it is in. Used by the app as it records its terminals
// (./restore.cjs) and by scripts/snapshot-terminals.cjs, which reads another app's from outside. Reads only: `ps`,
// `lsof`, and the agents' own files (never a process environment, which holds tokens).
//
// Which conversation a Claude Code is in: Claude Code keeps <claude dir>/sessions/<pid>.json ({ pid, sessionId, cwd,
// startedAt, … }) while it runs, and its transcripts at <claude dir>/projects/<cwd slug>/<sessionId>.jsonl. Failing the
// pid file, the cwd's transcript written since the process started. Failing that, nothing (it resumes with --continue).
// Which a Codex is in: the rollout file it holds open (<codex home>/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl), else the
// newest rollout for its cwd written since it started (each starts with a session_meta line naming its cwd).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { parsePs, parseLsof, agentUnder, claudeProjectSlug, codexRolloutId, UUID_RE } = require('./restore-plan.cjs');

const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);
// ps gives the start to the second; a file written in the same second the process started counts as since
const SLACK_MS = 2000;
const CODEX_DAYS = 14; // date folders of rollouts looked through for a cwd's newest

function run(file, args, { timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout) => {
      // lsof exits 1 when one of the pids has gone; what it printed for the others still counts
      resolve(typeof stdout === 'string' ? stdout : '');
      void error;
    });
  });
}

const claudeDirDefault = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const codexHomeDefault = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

async function listProcesses() {
  return parsePs(await run('/bin/ps', ['-Aww', '-o', 'pid=,ppid=,stat=,tty=,lstart=,command=']));
}

/** pid → its working directory, for the pids given. */
async function cwdsOf(pids) {
  const list = [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))];
  if (!list.length) return new Map();
  const found = parseLsof(await run('/usr/sbin/lsof', ['-a', '-p', list.join(','), '-d', 'cwd', '-Fpn']));
  return new Map([...found].map(([pid, names]) => [pid, names[0] || null]));
}

async function openFilesOf(pids) {
  const list = [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))];
  if (!list.length) return [];
  const found = parseLsof(await run('/usr/sbin/lsof', ['-p', list.join(','), '-Fpn']));
  return [...found.values()].flat();
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** The .jsonl conversations in a folder, newest first: [{ id, mtime }] */
function conversations(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    const id = name.endsWith('.jsonl') ? name.slice(0, -6) : null;
    if (!isUuid(id)) continue;
    try { out.push({ id: id.toLowerCase(), mtime: fs.statSync(path.join(dir, name)).mtimeMs }); } catch { /* gone */ }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

function transcriptExists(claudeDir, slugDir, id) {
  if (fs.existsSync(path.join(slugDir, `${id}.jsonl`))) return true;
  // a conversation resumed from another directory stays in the folder it began in
  let dirs = [];
  try { dirs = fs.readdirSync(path.join(claudeDir, 'projects')); } catch { return false; }
  return dirs.some((dir) => fs.existsSync(path.join(claudeDir, 'projects', dir, `${id}.jsonl`)));
}

/** → { sessionId | null, fresh, latest, how } for a running Claude Code. */
function resolveClaude(agent, cwd, { claudeDir = claudeDirDefault() } = {}) {
  const meta = readJson(path.join(claudeDir, 'sessions', `${agent.pid}.json`));
  // the pid file is this process's, not one an earlier process with the same pid left behind
  const ours = meta && meta.pid === agent.pid && isUuid(meta.sessionId)
    && (!Number.isFinite(meta.startedAt) || !Number.isFinite(agent.started) || Math.abs(meta.startedAt - agent.started) < 10000);
  const agentCwd = ours && typeof meta.cwd === 'string' && path.isAbsolute(meta.cwd) ? meta.cwd : cwd;
  const slugDir = path.join(claudeDir, 'projects', claudeProjectSlug(agentCwd));
  const list = agentCwd ? conversations(slugDir) : [];
  const latest = list.length ? list[0].id : null;
  if (ours) {
    const id = meta.sessionId.toLowerCase();
    return transcriptExists(claudeDir, slugDir, id) ? { sessionId: id, fresh: false, latest, how: 'pid-file' } : { sessionId: null, fresh: true, latest, how: 'pid-file' };
  }
  const since = Number.isFinite(agent.started) ? agent.started - SLACK_MS : Infinity;
  const recent = list.find((entry) => entry.mtime >= since);
  return recent ? { sessionId: recent.id, fresh: false, latest, how: 'newest-transcript' } : { sessionId: null, fresh: false, latest, how: null };
}

/** The newest date folders of Codex's rollouts, newest first. */
function codexDayDirs(codexHome) {
  const root = path.join(codexHome, 'sessions');
  const out = [];
  const sorted = (dir) => { try { return fs.readdirSync(dir).filter((name) => /^\d+$/.test(name)).sort().reverse(); } catch { return []; } };
  for (const year of sorted(root)) {
    for (const month of sorted(path.join(root, year))) {
      for (const day of sorted(path.join(root, year, month))) {
        out.push(path.join(root, year, month, day));
        if (out.length >= CODEX_DAYS) return out;
      }
    }
  }
  return out;
}

/** The cwd a rollout's first line (session_meta) names, read from its first 64 KB. */
function rolloutCwd(file) {
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try { const buffer = Buffer.alloc(64 * 1024); text = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString('utf8'); } finally { fs.closeSync(fd); }
  } catch { return null; }
  const first = text.split('\n')[0];
  const match = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(first);
  if (!match) return null;
  try { return JSON.parse(`"${match[1]}"`); } catch { return null; }
}

/** → { sessionId | null, fresh, latest, how } for a running Codex. `openFiles`: what its processes hold open. */
function resolveCodex(agent, cwd, { codexHome = codexHomeDefault(), openFiles = [] } = {}) {
  const held = openFiles.map(codexRolloutId).find(Boolean);
  const rollouts = [];
  for (const dir of codexDayDirs(codexHome)) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const file = path.join(dir, name);
      const id = codexRolloutId(file);
      if (!id) continue;
      try { rollouts.push({ id, file, mtime: fs.statSync(file).mtimeMs }); } catch { /* gone */ }
    }
  }
  rollouts.sort((a, b) => b.mtime - a.mtime);
  const here = rollouts.filter((entry) => cwd && rolloutCwd(entry.file) === cwd);
  const latest = here.length ? here[0].id : null;
  if (held) return { sessionId: held, fresh: false, latest, how: 'open-file' };
  const since = Number.isFinite(agent.started) ? agent.started - SLACK_MS : Infinity;
  const recent = here.find((entry) => entry.mtime >= since);
  return recent ? { sessionId: recent.id, fresh: false, latest, how: 'newest-rollout' } : { sessionId: null, fresh: false, latest, how: null };
}

/**
 * For each shell pid: { pid, cwd, agent } — its directory, and the agent it runs ({ name, pid, flags, sessionId, fresh,
 * latest, how, cwd }) or null. `processes`: a `listProcesses()` already taken, else one is.
 */
async function probeShells(shellPids, { processes = null, claudeDir = claudeDirDefault(), codexHome = codexHomeDefault() } = {}) {
  const procs = processes || await listProcesses();
  const agents = new Map(shellPids.map((pid) => [pid, agentUnder(procs, pid)]));
  const cwds = await cwdsOf([...shellPids, ...[...agents.values()].filter(Boolean).map((agent) => agent.pid)]);
  const out = [];
  for (const pid of shellPids) {
    const cwd = cwds.get(pid) || null;
    const agent = agents.get(pid);
    if (!agent) { out.push({ pid, cwd, agent: null }); continue; }
    const agentCwd = cwds.get(agent.pid) || cwd;
    let resolved = { sessionId: null, fresh: false, latest: null, how: null };
    try {
      resolved = agent.name === 'claude'
        ? resolveClaude(agent, agentCwd, { claudeDir })
        : resolveCodex(agent, agentCwd, { codexHome, openFiles: await openFilesOf(agent.pids) });
    } catch { /* unknown: resumed with --continue / --last */ }
    out.push({ pid, cwd, agent: { name: agent.name, pid: agent.pid, flags: agent.flags, cwd: agentCwd, ...resolved } });
  }
  return out;
}

module.exports = { listProcesses, cwdsOf, openFilesOf, resolveClaude, resolveCodex, probeShells, conversations, rolloutCwd };
