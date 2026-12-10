'use strict';

// Terminals that come back after a restart (2026-11-11, Hudson: "edit the eng-dev script so that when it reopens things
// it … resumes any terminal sessions"). The pure half: reading `ps` and `lsof`, telling Claude Code and Codex apart from
// everything else a shell runs, what is typed to resume each, which record a launch restores from, and where each
// terminal goes. The half that runs processes and reads files is ./agent-probe.cjs; the app's own recording and
// restoring is ./restore.cjs; the installed app's terminals, read from outside before `npm run dev:real` quits it, come
// from scripts/snapshot-terminals.cjs.
//
// What is kept (<dataRoot>/terminals.json, or the snapshot file dev-real.sh hands over):
//   { version: 1, savedAt, source: 'app' | 'snapshot', terminals: [{ projectId, provider, cwd, cols, rows, agent }] }
// `agent` is null for a plain shell, else { name: 'claude' | 'codex', mode, sessionId, flags, how }: `mode` 'id'
// resumes `sessionId`; 'continue' the cwd's latest conversation; 'picker' opens the agent's own list (two terminals
// would otherwise resume one conversation); 'new' starts a conversation (the agent had not begun one).

const path = require('node:path');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGENTS = new Set(['claude', 'codex']);
const PROVIDERS = new Set(['shell', 'claude', 'codex']);
const MODES = new Set(['id', 'continue', 'picker', 'new']);
const MAX_TERMINALS = 12; // the session manager's own limit (session-manager.cjs DEFAULT_MAX_SESSIONS)
// A record older than the windows by this much was left by an earlier run: another build (the installed app, which
// records nothing) has used the data root since, and its terminals are not these.
const STALE_MS = 120 * 1000;

const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);
const plainObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
const base = (value) => path.basename(String(value || ''));

/* ------------------------------------------------------------------ ps and lsof */

/** `LC_ALL=C ps -Aww -o pid=,ppid=,stat=,tty=,lstart=,command=` → [{ pid, ppid, stat, tty, started (ms) | null, command }] */
function parsePs(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    // lstart is always five words in the C locale: "Wed Nov 11 22:25:49 2026"
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/.exec(line);
    if (!match) continue;
    const started = Date.parse(match[5].replace(/\s+/g, ' '));
    out.push({ pid: Number(match[1]), ppid: Number(match[2]), stat: match[3], tty: match[4], started: Number.isFinite(started) ? started : null, command: match[6].trim() });
  }
  return out;
}

/** `lsof -Fpn` output (cwd or open files) → Map pid → [names] */
function parseLsof(text) {
  const out = new Map();
  let pid = null;
  for (const line of String(text || '').split('\n')) {
    if (line.startsWith('p')) { pid = Number(line.slice(1)); if (!out.has(pid)) out.set(pid, []); }
    else if (line.startsWith('n') && pid !== null) out.get(pid).push(line.slice(1));
  }
  return out;
}

/** ps loses the quoting: the words as ps shows them. */
const words = (command) => String(command || '').trim().split(/\s+/).filter(Boolean);

/* ----------------------------------------------------------------- the agents */

const INTERPRETERS = new Set(['node', 'bun', 'deno', 'sh', 'bash', 'zsh', 'dash']);
// What runs once and exits, or is no conversation: resuming it would start something the person never had running.
const CLAUDE_NOT_INTERACTIVE = new Set(['mcp', 'config', 'doctor', 'update', 'upgrade', 'install', 'setup-token', 'plugin', 'migrate-installer', 'api-key']);
const CODEX_VALUED = new Set(['-c', '--config', '-m', '--model', '-p', '--profile', '-s', '--sandbox', '-a', '--ask-for-approval', '-C', '--cd', '-i', '--image', '--enable', '--disable', '--add-dir', '--local-provider', '--remote', '--remote-auth-token-env']);
const CODEX_NOT_INTERACTIVE = new Set(['exec', 'e', 'login', 'logout', 'mcp', 'mcp-server', 'app-server', 'exec-server', 'apply', 'a', 'completion', 'sandbox', 'debug', 'cloud', 'features', 'proto', 'help']);

/**
 * Whether a process is Claude Code or Codex in a conversation: → { name, argv } (argv: the words after the program), or
 * null. By the program's name (`claude`, `codex`, however reached), or a script of that name run by node and the like;
 * not `claude -p …`, `codex exec …` or the other one-shot commands.
 */
function agentOfCommand(command) {
  const argv = words(command);
  if (!argv.length) return null;
  let name = base(argv[0]);
  let rest = argv.slice(1);
  if (!AGENTS.has(name) && INTERPRETERS.has(name)) {
    const script = rest.find((word) => !word.startsWith('-'));
    if (!script) return null;
    if (/@anthropic-ai\/claude-code\/cli\.m?js$/.test(script)) name = 'claude';
    else if (/@openai\/codex\/bin\/codex(\.m?js)?$/.test(script)) name = 'codex';
    else name = base(script);
    rest = rest.slice(rest.indexOf(script) + 1);
  }
  if (!AGENTS.has(name)) return null;
  let first = null; // the first word that is no option nor an option's value: a subcommand, or a prompt
  for (let i = 0; i < rest.length; i += 1) {
    if (!rest[i].startsWith('-')) { first = rest[i]; break; }
    if (name === 'codex' && CODEX_VALUED.has(rest[i])) i += 1;
  }
  if (name === 'claude') {
    if (rest.includes('-p') || rest.includes('--print')) return null;
    // `claude -r`'s id, a flag's value, is no subcommand; anything after a bare word is a prompt, not a subcommand
    if (first && CLAUDE_NOT_INTERACTIVE.has(first) && rest.indexOf(first) === 0) return null;
  } else if (first && CODEX_NOT_INTERACTIVE.has(first)) return null;
  return { name, argv: rest };
}

// Flags that say how the person runs the agent, carried to the resumed one; never a prompt, a session or a subcommand.
const KEPT = {
  claude: { bare: new Set(['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--verbose']), valued: new Set(['--permission-mode', '--model', '--effort']) },
  codex: { bare: new Set(['--dangerously-bypass-approvals-and-sandbox', '--search', '--no-alt-screen']), valued: new Set(['-m', '--model', '-s', '--sandbox', '-a', '--ask-for-approval', '-p', '--profile']) },
};
const SAFE_VALUE = /^[\w.:/@+,=-]{1,200}$/;

function keptFlags(name, argv) {
  const kept = KEPT[name];
  if (!kept) return [];
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i];
    const eq = word.indexOf('=');
    const flag = eq > 0 ? word.slice(0, eq) : word;
    if (kept.bare.has(word)) out.push(word);
    else if (kept.valued.has(flag)) {
      const value = eq > 0 ? word.slice(eq + 1) : argv[i + 1];
      if (eq < 0) i += 1;
      if (typeof value === 'string' && SAFE_VALUE.test(value)) out.push(flag, value);
    } else if (name === 'codex' && word === '--yolo') out.push('--dangerously-bypass-approvals-and-sandbox');
  }
  return out.slice(0, 16);
}

/** Every process below `pid` (not itself), nearest first. */
function descendants(processes, pid) {
  const children = new Map();
  for (const proc of processes) {
    if (!children.has(proc.ppid)) children.set(proc.ppid, []);
    children.get(proc.ppid).push(proc);
  }
  const out = [];
  const queue = [...(children.get(pid) || [])];
  const seen = new Set([pid]);
  while (queue.length) {
    const proc = queue.shift();
    if (seen.has(proc.pid)) continue;
    seen.add(proc.pid);
    out.push(proc);
    queue.push(...(children.get(proc.pid) || []));
  }
  return out;
}

/** The Claude Code or Codex a shell runs (the nearest, when one runs another): { name, pid, started, argv, flags, pids } or null. */
function agentUnder(processes, shellPid) {
  for (const proc of descendants(processes, shellPid)) {
    const agent = agentOfCommand(proc.command);
    if (!agent) continue;
    return { name: agent.name, pid: proc.pid, started: proc.started, argv: agent.argv, flags: keptFlags(agent.name, agent.argv), pids: [proc.pid, ...descendants(processes, proc.pid).map((child) => child.pid)] };
  }
  return null;
}

/**
 * What a direct child of the app is, read from outside (scripts/snapshot-terminals.cjs): a terminal's shell → its
 * provider ('shell', or 'claude' / 'codex' while the agent menu's script still runs it); anything else → null. The
 * shells are ptys' session leaders; the Engelbart scripts are told by the variables they read
 * (launch.cjs ZSH_PROVIDER_SCRIPTS). A run step's shell (a Build's terminal program) is a plain `-il` shell too.
 */
function terminalProvider(proc) {
  if (!proc || !/s/.test(proc.stat) || !proc.tty || proc.tty === '??' || proc.tty === '-') return null;
  const argv = words(proc.command);
  const shell = base(argv[0]).replace(/^-/, '');
  if (!['zsh', 'bash', 'fish'].includes(shell)) return null;
  const args = argv.slice(1).join(' ');
  if (/ENGELBART_CLAUDE_BIN/.test(args)) return 'claude';
  if (/ENGELBART_CODEX_BIN/.test(args)) return 'codex';
  if (args === '-il' || args === '--login --interactive' || /^--init-file \S+ -i$/.test(args) || (argv[0].startsWith('-') && argv.length === 1)) return 'shell';
  return null;
}

/* ------------------------------------------------------------- what is typed */

const shellWord = (value) => (/^[\w.:/@+,=-]+$/.test(value) ? value : `'${String(value).replace(/'/g, `'\\''`)}'`);

/** The command line typed into a restored terminal's shell to resume its agent. */
function resumeLine(agent) {
  if (!agent || !AGENTS.has(agent.name)) return null;
  const flags = (Array.isArray(agent.flags) ? agent.flags : []).map(shellWord);
  if (agent.name === 'claude') {
    const how = agent.mode === 'id' && isUuid(agent.sessionId) ? ['--resume', agent.sessionId]
      : agent.mode === 'continue' ? ['--continue']
        : agent.mode === 'picker' ? ['--resume']
          : [];
    return ['claude', ...how, ...flags].join(' ');
  }
  const how = agent.mode === 'id' && isUuid(agent.sessionId) ? ['resume', ...flags, agent.sessionId]
    : agent.mode === 'continue' ? ['resume', ...flags, '--last']
      : agent.mode === 'picker' ? ['resume', ...flags]
        : flags;
  return ['codex', ...how].join(' ');
}

/**
 * How each agent resumes, in order, so that no two terminals resume one conversation. `found` per terminal (or null):
 * { name, sessionId | null, fresh (the agent began no conversation), latest (the cwd's newest conversation, or null),
 * flags, how }. → the `agent` fields kept for each.
 */
function claimResumes(found) {
  const claimed = new Set();
  return found.map((agent) => {
    if (!agent || !AGENTS.has(agent.name)) return null;
    const keep = { name: agent.name, flags: Array.isArray(agent.flags) ? agent.flags : [], how: agent.how || null };
    const key = (id) => `${agent.name}:${id}`;
    if (isUuid(agent.sessionId)) {
      if (claimed.has(key(agent.sessionId))) return { ...keep, mode: 'picker', sessionId: null };
      claimed.add(key(agent.sessionId));
      return { ...keep, mode: 'id', sessionId: agent.sessionId };
    }
    if (agent.fresh) return { ...keep, mode: 'new', sessionId: null };
    // --continue / --last takes the cwd's newest conversation: unless another terminal has it already
    if (isUuid(agent.latest)) {
      if (claimed.has(key(agent.latest))) return { ...keep, mode: 'picker', sessionId: null };
      claimed.add(key(agent.latest));
    }
    return { ...keep, mode: 'continue', sessionId: null };
  });
}

/* ---------------------------------------------------------------- the record */

function cleanAgent(value) {
  const input = plainObject(value);
  if (!input || !AGENTS.has(input.name) || !MODES.has(input.mode)) return null;
  const sessionId = input.mode === 'id' && isUuid(input.sessionId) ? input.sessionId.toLowerCase() : null;
  if (input.mode === 'id' && !sessionId) return null;
  const flags = Array.isArray(input.flags) ? input.flags.filter((flag) => typeof flag === 'string' && SAFE_VALUE.test(flag)).slice(0, 16) : [];
  return { name: input.name, mode: input.mode, sessionId, flags, how: typeof input.how === 'string' ? input.how.slice(0, 40) : null };
}

const dimension = (value, fallback, max) => (Number.isInteger(value) && value >= 2 && value <= max ? value : fallback);

/** A record as it is kept: what is not as described is left out. */
function cleanRecord(value) {
  const input = plainObject(value);
  if (!input || input.version !== 1) return null;
  const savedAt = Date.parse(input.savedAt);
  if (!Number.isFinite(savedAt)) return null;
  const terminals = [];
  for (const entry of Array.isArray(input.terminals) ? input.terminals : []) {
    const item = plainObject(entry);
    if (!item || !PROVIDERS.has(item.provider)) continue;
    if (typeof item.cwd !== 'string' || !path.isAbsolute(item.cwd) || item.cwd.length > 4096 || item.cwd.includes('\0')) continue;
    terminals.push({
      projectId: isUuid(item.projectId) ? item.projectId : null,
      provider: item.provider,
      cwd: item.cwd,
      cols: dimension(item.cols, 100, 500),
      rows: dimension(item.rows, 30, 500),
      agent: cleanAgent(item.agent),
    });
  }
  return { version: 1, savedAt: new Date(savedAt).toISOString(), source: input.source === 'snapshot' ? 'snapshot' : 'app', terminals: terminals.slice(0, MAX_TERMINALS) };
}

/**
 * Which record a launch restores from: the snapshot dev-real.sh took of the app it quit, or the app's own; the newer of
 * the two. The app's own is passed over when the windows were saved well after it (`stateMtime`, state.json's): an
 * older build ran on the data root since and its terminals were not recorded. → { record, from: 'snapshot' | 'app' } or null
 */
function pickRecord({ own = null, snapshot = null, stateMtime = null } = {}) {
  const mine = cleanRecord(own);
  const theirs = cleanRecord(snapshot);
  const ownFresh = mine && !(Number.isFinite(stateMtime) && stateMtime > Date.parse(mine.savedAt) + STALE_MS);
  const candidates = [ownFresh ? { record: mine, from: 'app' } : null, theirs ? { record: theirs, from: 'snapshot' } : null].filter(Boolean);
  if (!candidates.length) return null;
  candidates.sort((a, b) => Date.parse(b.record.savedAt) - Date.parse(a.record.savedAt));
  return candidates[0];
}

/* ------------------------------------------------------------ where each goes */

const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** The project whose code directory holds `cwd` (the deepest, when one is inside another), or null. */
function projectForCwd(cwd, projects) {
  let best = null;
  for (const project of projects || []) {
    if (!project || !isUuid(project.id) || typeof project.directory !== 'string' || !project.directory) continue;
    const root = path.resolve(project.directory);
    if (inside(path.resolve(cwd), root) && (!best || root.length > best.root.length)) best = { id: project.id, root };
  }
  return best ? best.id : null;
}

/**
 * The terminals to start, in order: [{ projectId, cwd, cols, rows, command }]. A terminal goes to its own project when
 * that still exists; else (a snapshot from outside the app knows none) to the project whose code directory holds its
 * cwd; else to the project of the window focused last (`windows`, state.json's, focused last at the end); else to none.
 * A cwd that is gone falls back to its project's code directory, then to `home`. `exists(dir)` → whether it is a directory.
 */
function restorePlan(record, { projects = [], windows = [], home, exists = () => true } = {}) {
  const clean = cleanRecord(record);
  if (!clean) return [];
  const known = new Map((projects || []).filter((project) => project && isUuid(project.id)).map((project) => [project.id, project]));
  const lastWindow = [...(windows || [])].reverse().find((entry) => entry && known.has(entry.projectId));
  const fallback = lastWindow ? lastWindow.projectId : null;
  return clean.terminals.map((entry) => {
    const projectId = (entry.projectId && known.has(entry.projectId) ? entry.projectId : null) || projectForCwd(entry.cwd, projects) || fallback;
    const project = projectId ? known.get(projectId) : null;
    const cwd = exists(entry.cwd) ? entry.cwd : (project && project.directory && exists(project.directory) ? project.directory : home);
    return { projectId, cwd, cols: entry.cols, rows: entry.rows, command: entry.agent ? resumeLine(entry.agent) : null };
  });
}

/** Claude Code's folder for a cwd's conversations: ~/.claude/projects/<the cwd, every other character a '-'>. */
const claudeProjectSlug = (cwd) => String(cwd || '').replace(/[^A-Za-z0-9]/g, '-');

/** A Codex rollout file's session id: …/sessions/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl */
function codexRolloutId(file) {
  // either separator (Windows, 2026-12-09: with / alone no rollout was ever found there)
  const match = /[\\/]sessions[\\/]\d{4}[\\/]\d{2}[\\/]\d{2}[\\/]rollout-[^\\/]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(String(file || ''));
  return match ? match[1].toLowerCase() : null;
}

module.exports = {
  UUID_RE,
  MAX_TERMINALS,
  STALE_MS,
  parsePs,
  parseLsof,
  agentOfCommand,
  keptFlags,
  descendants,
  agentUnder,
  terminalProvider,
  resumeLine,
  claimResumes,
  cleanRecord,
  pickRecord,
  projectForCwd,
  restorePlan,
  claudeProjectSlug,
  codexRolloutId,
};
