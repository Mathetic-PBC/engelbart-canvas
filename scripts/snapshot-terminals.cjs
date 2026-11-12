#!/usr/bin/env node
'use strict';

// The terminals of a running Engelbart, read from outside before `npm run dev:real` quits it (2026-11-11): the installed
// app is an older build that records none of its own. Its terminals are the ptys' shells it started (its direct
// children, src/main/terminal/restore-plan.cjs terminalProvider); for each, the directory it is in and the Claude Code or
// Codex running in it, with the conversation to resume (src/main/terminal/agent-probe.cjs). Which project each belonged
// to cannot be read from outside: the app that restores the snapshot puts each with the project whose code directory
// holds its cwd. Quits nothing and writes only `--out`. Reads no process environment.
//
//   node scripts/snapshot-terminals.cjs --out <file> [--app installed|dev|any] [--pid <pid>] [--report] [--data-root <dir>]
//
// `--app`: which Engelbart to read (default any: the installed app, else a dev run of this checkout). `--report` prints
// what was found; with `--data-root`, also the project each cwd would go to (project.json files read, nothing written).
// Exits 0 having written the file (an empty list when nothing runs), 2 on bad arguments.

const fs = require('node:fs');
const path = require('node:path');
const { listProcesses, probeShells } = require('../src/main/terminal/agent-probe.cjs');
const { terminalProvider, claimResumes, cleanRecord, resumeLine, projectForCwd, MAX_TERMINALS } = require('../src/main/terminal/restore-plan.cjs');

const INSTALLED = '/Applications/Engelbart.app/Contents/MacOS/Engelbart';
const DEV = path.join(path.resolve(__dirname, '..'), 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');

function args(argv) {
  const out = { app: 'any', report: false };
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i];
    if (word === '--out') out.out = argv[++i];
    else if (word === '--app') out.app = argv[++i];
    else if (word === '--pid') out.pid = Number(argv[++i]);
    else if (word === '--report') out.report = true;
    else if (word === '--data-root') out.dataRoot = argv[++i];
    else throw new Error(`unknown argument ${word}`);
  }
  if (!out.out || !path.isAbsolute(out.out)) throw new Error('--out <absolute file> is required');
  if (!['installed', 'dev', 'any'].includes(out.app)) throw new Error('--app is installed, dev or any');
  return out;
}

/** The app's main process: the installed app's, else this checkout's `electron .` (its helpers are its children). */
function findApp(processes, { app, pid }) {
  if (Number.isInteger(pid)) return processes.find((proc) => proc.pid === pid) || null;
  const program = (proc) => proc.command.split(/\s+/)[0];
  const installed = processes.find((proc) => program(proc) === INSTALLED);
  const dev = processes.find((proc) => program(proc) === DEV && /\s\.(\s|$)/.test(proc.command));
  if (app === 'installed') return installed || null;
  if (app === 'dev') return dev || null;
  return installed || dev || null;
}

function projectsIn(dataRoot) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dataRoot); } catch { return out; }
  for (const name of names) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dataRoot, name, 'project.json'), 'utf8'));
      if (meta && typeof meta.id === 'string') out.push({ id: meta.id, name: meta.name || name, directory: typeof meta.directory === 'string' ? meta.directory : null });
    } catch { /* not a project */ }
  }
  return out;
}

async function main() {
  const options = args(process.argv.slice(2));
  const processes = await listProcesses();
  const app = findApp(processes, options);
  const shells = app ? processes.filter((proc) => proc.ppid === app.pid && terminalProvider(proc)).sort((a, b) => (a.started || 0) - (b.started || 0) || a.pid - b.pid) : [];
  const probed = shells.length ? await probeShells(shells.map((proc) => proc.pid), { processes }) : [];
  // a shell whose directory could not be read (gone between ps and lsof) is left out, before the agents are claimed
  const kept = shells.map((proc, index) => ({ proc, probe: probed[index] })).filter((entry) => entry.probe && entry.probe.cwd && path.isAbsolute(entry.probe.cwd)).slice(0, MAX_TERMINALS);
  const agents = claimResumes(kept.map((entry) => entry.probe.agent));
  const terminals = kept.map((entry, index) => ({ projectId: null, provider: terminalProvider(entry.proc), cwd: entry.probe.cwd, cols: 100, rows: 30, agent: agents[index] }));
  const record = cleanRecord({ version: 1, savedAt: new Date().toISOString(), source: 'snapshot', terminals });
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  if (!options.report) return;
  const projects = options.dataRoot ? projectsIn(options.dataRoot) : [];
  console.log(app ? `app: pid ${app.pid} (${app.command.split(/\s+/)[0] === INSTALLED ? 'installed' : 'dev checkout'})` : 'app: none running');
  console.log(`terminals: ${record.terminals.length} (shells found: ${shells.length})`);
  record.terminals.forEach((entry, index) => {
    const found = kept[index].probe.agent;
    const project = options.dataRoot ? projects.find((candidate) => candidate.id === projectForCwd(entry.cwd, projects)) : null;
    console.log(`  ${index + 1}. pid ${kept[index].proc.pid} ${entry.provider} in ${entry.cwd}${options.dataRoot ? ` → project ${project ? `"${project.name}" ${project.id}` : 'none (the window focused last)'}` : ''}`);
    if (entry.agent) console.log(`     ${entry.agent.name} pid ${found.pid}: ${entry.agent.mode}${entry.agent.sessionId ? ` ${entry.agent.sessionId}` : ''} (found by ${entry.agent.how || 'nothing: falls back'}) → types: ${resumeLine(entry.agent)}`);
    else console.log('     no agent running');
  });
  console.log(`written: ${options.out}`);
}

main().catch((error) => {
  console.error(`snapshot-terminals: ${error.message}`);
  process.exit(/argument|required|--app/.test(error.message) ? 2 : 1);
});
