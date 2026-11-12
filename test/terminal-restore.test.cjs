'use strict';

// Terminals that come back after a restart (2026-11-11): src/main/terminal/restore-plan.cjs (pure), agent-probe.cjs
// (against fixture folders, never the real ~/.claude or ~/.codex) and restore.cjs (a stand-in manager and probe).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const plan = require('../src/main/terminal/restore-plan.cjs');
const { resolveClaude, resolveCodex } = require('../src/main/terminal/agent-probe.cjs');
const { createTerminalRestore } = require('../src/main/terminal/restore.cjs');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function tmp(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-terminal-restore-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/* --------------------------------------------------------------- ps and lsof */

test('parsePs reads pid, parent, state, tty, start and the whole command', () => {
  const text = [
    '27161 27056 Ss   ttys007  Wed Nov 11 22:25:49 2026     /bin/zsh -il',
    '27654 27161 S+   ttys007  Wed Nov 11 22:27:04 2026     /Users/x/.local/bin/claude -r --model opus',
    'garbage line',
  ].join('\n');
  const procs = plan.parsePs(text);
  assert.equal(procs.length, 2);
  assert.deepEqual({ ...procs[1], started: typeof procs[1].started }, { pid: 27654, ppid: 27161, stat: 'S+', tty: 'ttys007', started: 'number', command: '/Users/x/.local/bin/claude -r --model opus' });
  assert.equal(procs[1].started - procs[0].started, 75000);
});

test('parseLsof groups names under their pid', () => {
  const found = plan.parseLsof('p10\nfcwd\nn/a b\np11\nfcwd\nn/c\nn/d\n');
  assert.deepEqual([...found], [[10, ['/a b']], [11, ['/c', '/d']]]);
});

/* ------------------------------------------------------------------ agents */

test('agentOfCommand knows Claude Code and Codex however they are started, and not their one-shot commands', () => {
  assert.equal(plan.agentOfCommand('/Users/x/.local/bin/claude -r').name, 'claude');
  assert.equal(plan.agentOfCommand('claude').name, 'claude');
  assert.equal(plan.agentOfCommand('node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js --continue').name, 'claude');
  assert.equal(plan.agentOfCommand('node /opt/homebrew/bin/codex').name, 'codex');
  assert.equal(plan.agentOfCommand('/bin/sh /tmp/fake/bin/claude').name, 'claude');
  assert.equal(plan.agentOfCommand('codex resume --last').name, 'codex');
  assert.equal(plan.agentOfCommand('claude -p "summarize"'), null);
  assert.equal(plan.agentOfCommand('claude mcp list'), null);
  assert.equal(plan.agentOfCommand('codex exec do it'), null);
  assert.equal(plan.agentOfCommand('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex -c x=1 app-server'), null);
  assert.equal(plan.agentOfCommand('/bin/zsh -il'), null);
  assert.equal(plan.agentOfCommand('vim claude.md'), null);
});

test('keptFlags carries how the agent is run, never a prompt or a session', () => {
  assert.deepEqual(plan.keptFlags('claude', ['--dangerously-skip-permissions', '--model', 'opus', '-r', 'abc', 'fix the bug', '--permission-mode=plan']), ['--dangerously-skip-permissions', '--model', 'opus', '--permission-mode', 'plan']);
  assert.deepEqual(plan.keptFlags('codex', ['--yolo', '-m', 'gpt-5', 'write tests', '-s', 'workspace-write']), ['--dangerously-bypass-approvals-and-sandbox', '-m', 'gpt-5', '-s', 'workspace-write']);
  assert.deepEqual(plan.keptFlags('claude', ['--model', 'a b; rm -rf ~']), [], 'a value that is not a plain word is dropped');
});

test('agentUnder finds the nearest agent below a shell, with all its processes', () => {
  const procs = [
    { pid: 10, ppid: 1, command: '/bin/zsh -il', started: 0 },
    { pid: 11, ppid: 10, command: 'node /opt/homebrew/bin/codex -m gpt-5', started: 5 },
    { pid: 12, ppid: 11, command: '/opt/homebrew/lib/node_modules/@openai/codex/vendor/codex/codex -m gpt-5', started: 6 },
    { pid: 20, ppid: 1, command: '/bin/zsh -il', started: 0 },
    { pid: 21, ppid: 20, command: 'vim notes.md', started: 1 },
  ];
  const agent = plan.agentUnder(procs, 10);
  assert.deepEqual({ name: agent.name, pid: agent.pid, pids: agent.pids, flags: agent.flags }, { name: 'codex', pid: 11, pids: [11, 12], flags: ['-m', 'gpt-5'] });
  assert.equal(plan.agentUnder(procs, 20), null);
});

test('terminalProvider tells the terminals\' shells from the app\'s other children', () => {
  const at = (command, stat = 'Ss', tty = 'ttys002') => plan.terminalProvider({ command, stat, tty });
  assert.equal(at('/bin/zsh -il'), 'shell');
  assert.equal(at('/bin/bash --init-file /Users/x/Library/Application Support/Engelbart/bash/init.bash -i'), null, 'ps loses the quoting of a path with a space');
  assert.equal(at('/bin/bash --init-file /tmp/init.bash -i'), 'shell');
  assert.equal(at('/opt/homebrew/bin/fish --login --interactive'), 'shell');
  assert.equal(at('/bin/zsh -ilc unset CLAUDECODE; if [ -n "${ENGELBART_CLAUDE_BIN:-}" ]; then "$ENGELBART_CLAUDE_BIN"; else claude; fi'), 'claude');
  assert.equal(at('/bin/zsh -ilc unset X; codex; exec "$ENGELBART_CODEX_BIN"'), 'codex');
  assert.equal(at('/bin/zsh -ilc claude auth login'), null, 'a sign-in (agent-terminal.cjs) is no terminal');
  assert.equal(at('/bin/zsh -il', 'S', 'ttys002'), null, 'not a session leader');
  assert.equal(at('/bin/zsh -il', 'Ss', '??'), null, 'no terminal');
  assert.equal(at('/Applications/Engelbart.app/Contents/Frameworks/Engelbart Helper.app/Contents/MacOS/Engelbart Helper --type=gpu'), null);
});

/* --------------------------------------------------------- what is typed */

test('resumeLine: the command typed for each way of resuming', () => {
  assert.equal(plan.resumeLine({ name: 'claude', mode: 'id', sessionId: A, flags: ['--model', 'opus'] }), `claude --resume ${A} --model opus`);
  assert.equal(plan.resumeLine({ name: 'claude', mode: 'continue', flags: [] }), 'claude --continue');
  assert.equal(plan.resumeLine({ name: 'claude', mode: 'picker', flags: [] }), 'claude --resume');
  assert.equal(plan.resumeLine({ name: 'claude', mode: 'new', flags: ['--dangerously-skip-permissions'] }), 'claude --dangerously-skip-permissions');
  assert.equal(plan.resumeLine({ name: 'codex', mode: 'id', sessionId: B, flags: ['-m', 'gpt-5'] }), `codex resume -m gpt-5 ${B}`);
  assert.equal(plan.resumeLine({ name: 'codex', mode: 'continue', flags: [] }), 'codex resume --last');
  assert.equal(plan.resumeLine({ name: 'codex', mode: 'picker', flags: [] }), 'codex resume');
  assert.equal(plan.resumeLine({ name: 'codex', mode: 'new', flags: [] }), 'codex');
  assert.equal(plan.resumeLine({ name: 'claude', mode: 'id', sessionId: 'not-a-uuid', flags: [] }), 'claude', 'a bad id resumes nothing');
  assert.equal(plan.resumeLine(null), null);
});

test('claimResumes: no two terminals resume one conversation', () => {
  const out = plan.claimResumes([
    { name: 'claude', sessionId: A, latest: A, flags: [], how: 'pid-file' },
    { name: 'claude', sessionId: A, latest: A, flags: [], how: 'newest-transcript' }, // the same one, found by mtime
    { name: 'claude', sessionId: null, latest: B, flags: [] }, // unknown: --continue takes B
    { name: 'claude', sessionId: null, latest: B, flags: [] }, // unknown again, B is taken: the picker
    { name: 'codex', sessionId: A, latest: null, flags: [] }, // another agent's ids are its own
    { name: 'claude', sessionId: null, fresh: true, latest: C, flags: [] }, // began no conversation
    null,
  ]);
  assert.deepEqual(out.map((agent) => agent && `${agent.name}:${agent.mode}:${agent.sessionId || ''}`), [
    `claude:id:${A}`, 'claude:picker:', 'claude:continue:', 'claude:picker:', `codex:id:${A}`, 'claude:new:', null,
  ]);
});

/* ---------------------------------------------------------------- records */

test('cleanRecord keeps what is as described and drops the rest', () => {
  const record = plan.cleanRecord({
    version: 1,
    savedAt: '2026-11-11T10:00:00.000Z',
    source: 'whatever',
    terminals: [
      { projectId: P1, provider: 'shell', cwd: '/x', cols: 80, rows: 24, agent: { name: 'claude', mode: 'id', sessionId: A, flags: ['--model', 'opus', 'a;b'], how: 'pid-file' } },
      { projectId: 'nope', provider: 'claude', cwd: '/y', cols: 9999, agent: { name: 'claude', mode: 'id', sessionId: 'bad' } },
      { provider: 'sandbox', cwd: '/z' },
      { provider: 'shell', cwd: 'relative' },
    ],
  });
  assert.equal(record.source, 'app');
  assert.deepEqual(record.terminals, [
    { projectId: P1, provider: 'shell', cwd: '/x', cols: 80, rows: 24, agent: { name: 'claude', mode: 'id', sessionId: A, flags: ['--model', 'opus'], how: 'pid-file' } },
    { projectId: null, provider: 'claude', cwd: '/y', cols: 100, rows: 30, agent: null },
  ]);
  assert.equal(plan.cleanRecord({ version: 2, savedAt: '2026-11-11T10:00:00Z', terminals: [] }), null);
  assert.equal(plan.cleanRecord({ version: 1, savedAt: 'never', terminals: [] }), null);
});

test('pickRecord: the newer of the snapshot and the app\'s own, and never the app\'s own once an older build has run since', () => {
  const at = (iso, cwd) => ({ version: 1, savedAt: iso, terminals: [{ provider: 'shell', cwd }] });
  const own = at('2026-11-11T10:00:00Z', '/own');
  const snapshot = at('2026-11-11T11:00:00Z', '/snap');
  assert.equal(plan.pickRecord({ own, snapshot }).from, 'snapshot');
  assert.equal(plan.pickRecord({ own: at('2026-11-11T12:00:00Z', '/own'), snapshot }).from, 'app', 'the app recorded itself at its quit, after the snapshot');
  assert.equal(plan.pickRecord({ own }).from, 'app');
  assert.equal(plan.pickRecord({ own, stateMtime: Date.parse('2026-11-11T10:01:00Z') }).from, 'app', 'windows saved a minute later: the same quit');
  assert.equal(plan.pickRecord({ own, stateMtime: Date.parse('2026-11-11T13:00:00Z') }), null, 'windows saved hours later: another build ran');
  assert.equal(plan.pickRecord({}), null);
});

test('projectForCwd: the deepest project directory holding the cwd, on whole path parts', () => {
  const projects = [{ id: P1, directory: '/Users/x/personal' }, { id: P2, directory: '/Users/x/engelbart' }, { id: A, directory: '/Users/x/engelbart/sub' }];
  assert.equal(plan.projectForCwd('/Users/x/personal', projects), P1);
  assert.equal(plan.projectForCwd('/Users/x/personal-2', projects), null);
  assert.equal(plan.projectForCwd('/Users/x/engelbart/sub/deeper', projects), A);
  assert.equal(plan.projectForCwd('/Users/x/engelbart/other', projects), P2);
});

test('restorePlan: each terminal to its project, else the one holding its cwd, else the window focused last', () => {
  const projects = [{ id: P1, directory: '/code/one' }, { id: P2, directory: '/code/two' }];
  const record = {
    version: 1,
    savedAt: '2026-11-11T10:00:00Z',
    terminals: [
      { projectId: P2, provider: 'shell', cwd: '/code/one/x', cols: 90, rows: 20, agent: { name: 'claude', mode: 'id', sessionId: A, flags: [] } },
      { projectId: null, provider: 'shell', cwd: '/code/one', agent: null },
      { projectId: null, provider: 'shell', cwd: '/elsewhere', agent: { name: 'codex', mode: 'continue', flags: [] } },
      { projectId: B, provider: 'shell', cwd: '/gone', agent: null }, // a project that was deleted, a directory that was
    ],
  };
  const exists = (dir) => dir !== '/gone';
  const out = plan.restorePlan(record, { projects, windows: [{ projectId: P1 }, { projectId: P2 }, { projectId: null }], home: '/home', exists });
  assert.deepEqual(out, [
    { projectId: P2, cwd: '/code/one/x', cols: 90, rows: 20, command: `claude --resume ${A}` },
    { projectId: P1, cwd: '/code/one', cols: 100, rows: 30, command: null },
    { projectId: P2, cwd: '/elsewhere', cols: 100, rows: 30, command: 'codex resume --last' },
    { projectId: P2, cwd: '/code/two', cols: 100, rows: 30, command: null },
  ]);
  assert.deepEqual(plan.restorePlan(null, {}), []);
});

test('claudeProjectSlug and codexRolloutId read the agents\' own names', () => {
  assert.equal(plan.claudeProjectSlug('/Users/hudson-m/engelbart-canvas/.superpowers'), '-Users-hudson-m-engelbart-canvas--superpowers');
  assert.equal(plan.codexRolloutId(`/h/.codex/sessions/2026/11/11/rollout-2026-11-11T11-10-23-${A}.jsonl`), A);
  assert.equal(plan.codexRolloutId('/h/.codex/history.jsonl'), null);
});

/* ------------------------------------------------- which conversation (files) */

function claudeFixture(t) {
  const dir = path.join(tmp(t), 'claude');
  const cwd = '/Users/x/project';
  const slugDir = path.join(dir, 'projects', plan.claudeProjectSlug(cwd));
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
  fs.mkdirSync(slugDir, { recursive: true });
  const transcript = (id, mtime) => { const file = path.join(slugDir, `${id}.jsonl`); fs.writeFileSync(file, '{}\n'); fs.utimesSync(file, mtime / 1000, mtime / 1000); };
  return { dir, cwd, transcript };
}

test('resolveClaude: the pid file names the conversation; a pid file with no transcript is a fresh start', (t) => {
  const { dir, cwd, transcript } = claudeFixture(t);
  const started = Date.parse('2026-11-11T10:00:00Z');
  transcript(A, started + 60000);
  transcript(B, started + 120000);
  fs.writeFileSync(path.join(dir, 'sessions', '500.json'), JSON.stringify({ pid: 500, sessionId: A, cwd, startedAt: started + 300 }));
  assert.deepEqual(resolveClaude({ pid: 500, started }, cwd, { claudeDir: dir }), { sessionId: A, fresh: false, latest: B, how: 'pid-file' });
  fs.writeFileSync(path.join(dir, 'sessions', '501.json'), JSON.stringify({ pid: 501, sessionId: C, cwd, startedAt: started }));
  assert.deepEqual(resolveClaude({ pid: 501, started }, cwd, { claudeDir: dir }), { sessionId: null, fresh: true, latest: B, how: 'pid-file' });
});

test('resolveClaude: without a pid file (or with an earlier process\'s), the transcript written since it started, else nothing', (t) => {
  const { dir, cwd, transcript } = claudeFixture(t);
  const started = Date.parse('2026-11-11T10:00:00Z');
  transcript(A, started - 3600000);
  assert.deepEqual(resolveClaude({ pid: 600, started }, cwd, { claudeDir: dir }), { sessionId: null, fresh: false, latest: A, how: null });
  transcript(B, started + 5000);
  fs.writeFileSync(path.join(dir, 'sessions', '600.json'), JSON.stringify({ pid: 600, sessionId: C, cwd, startedAt: started - 86400000 }));
  assert.deepEqual(resolveClaude({ pid: 600, started }, cwd, { claudeDir: dir }), { sessionId: B, fresh: false, latest: B, how: 'newest-transcript' });
});

test('resolveCodex: the rollout it holds open, else its cwd\'s newest since it started', (t) => {
  const home = path.join(tmp(t), 'codex');
  const day = path.join(home, 'sessions', '2026', '11', '11');
  fs.mkdirSync(day, { recursive: true });
  const started = Date.parse('2026-11-11T10:00:00Z');
  const rollout = (id, cwd, mtime) => {
    const file = path.join(day, `rollout-2026-11-11T10-00-00-${id}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: 'session_meta', payload: { id, instructions: 'x'.repeat(5000), cwd } })}\n{}\n`);
    fs.utimesSync(file, mtime / 1000, mtime / 1000);
    return file;
  };
  const held = rollout(A, '/work', started + 1000);
  rollout(B, '/work', started + 9000);
  rollout(C, '/other', started + 20000);
  assert.deepEqual(resolveCodex({ pid: 1, started }, '/work', { codexHome: home, openFiles: ['/dev/ttys001', held] }), { sessionId: A, fresh: false, latest: B, how: 'open-file' });
  assert.deepEqual(resolveCodex({ pid: 1, started }, '/work', { codexHome: home }), { sessionId: B, fresh: false, latest: B, how: 'newest-rollout' });
  assert.deepEqual(resolveCodex({ pid: 1, started: started + 60000 }, '/work', { codexHome: home }), { sessionId: null, fresh: false, latest: B, how: null });
});

/* ------------------------------------------------------- recording, restoring */

function fakeManager() {
  const manager = new EventEmitter();
  const sessions = new Map();
  let next = 0;
  manager.writes = [];
  manager.create = (request) => {
    if (request.cwd === '/fail') throw new Error('Working directory does not exist');
    next += 1;
    const session = { id: `s${next}`, pid: 1000 + next, provider: request.provider, cwd: request.cwd, cols: request.cols, rows: request.rows, status: 'running', shell: '/x/shell/zsh', ...(request.projectId ? { projectId: request.projectId } : {}) };
    sessions.set(session.id, session);
    return session;
  };
  manager.list = () => [...sessions.values()];
  manager.get = (id) => sessions.get(id) || null;
  manager.write = (id, data) => manager.writes.push([id, data]);
  manager.end = (id) => { sessions.get(id).status = 'exited'; manager.emit('exit', { id }); };
  return manager;
}

test('record: the windows\' terminals with their projects and agents; the last at quit, and nothing after', async (t) => {
  const root = tmp(t);
  const manager = fakeManager();
  const probe = {
    probeShells: async (pids) => pids.map((pid) => ({ pid, cwd: pid === 1001 ? '/now/here' : '/b', agent: pid === 1001 ? { name: 'claude', sessionId: A, latest: A, flags: [], how: 'pid-file' } : null })),
  };
  const restore = createTerminalRestore({ manager, dataRoot: root, probe, home: '/h', refreshMs: 0 });
  const one = manager.create({ provider: 'shell', cwd: '/a', cols: 80, rows: 24 });
  const two = manager.create({ provider: 'shell', cwd: '/b', cols: 80, rows: 24 });
  manager.create({ provider: 'shell', cwd: '/c', cols: 80, rows: 24 }); // a Build's run step: main's own, never recorded
  restore.register(one.id, P1);
  restore.register(two.id, null);
  const first = await restore.record();
  assert.deepEqual(first.terminals, [
    { projectId: P1, provider: 'shell', cwd: '/now/here', cols: 80, rows: 24, agent: { name: 'claude', mode: 'id', sessionId: A, flags: [], how: 'pid-file' } },
    { projectId: null, provider: 'shell', cwd: '/b', cols: 80, rows: 24, agent: null },
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'terminals.json'), 'utf8')).terminals, first.terminals);
  manager.end(two.id);
  const last = await restore.record({ final: true });
  assert.equal(last.terminals.length, 1, 'an ended terminal is not kept');
  restore.stop();
  manager.end(one.id);
  assert.equal(await restore.record(), null, 'after the last record nothing is written');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'terminals.json'), 'utf8')).terminals.length, 1);
});

test('restore: the newer record\'s terminals come back as shells, placed, with the resume typed once the shell is ready', async (t) => {
  const root = tmp(t);
  const code = path.join(root, 'code');
  fs.mkdirSync(code);
  const snapshotFile = path.join(root, 'snapshot.json');
  fs.writeFileSync(path.join(root, 'terminals.json'), JSON.stringify({ version: 1, savedAt: '2026-11-11T09:00:00Z', terminals: [{ provider: 'shell', cwd: '/old' }] }));
  fs.writeFileSync(snapshotFile, JSON.stringify({ version: 1, savedAt: '2026-11-11T10:00:00Z', source: 'snapshot', terminals: [
    { provider: 'shell', cwd: code, agent: { name: 'claude', mode: 'id', sessionId: A, flags: [] } },
    { provider: 'shell', cwd: root, agent: null },
  ] }));
  const manager = fakeManager();
  const placed = [];
  const restore = createTerminalRestore({
    manager, dataRoot: root, home: root, snapshotFile, refreshMs: 0,
    projects: () => [{ id: P1, directory: code }, { id: P2, directory: path.join(root, 'elsewhere') }],
    savedWindows: () => [{ projectId: P2 }],
    place: (projectId, sessionId) => placed.push([projectId, sessionId]),
    probe: { probeShells: async () => [] },
    log: () => {},
  });
  const started = restore.restore();
  assert.deepEqual(started.map((entry) => [entry.projectId, entry.cwd, entry.command]), [[P1, code, `claude --resume ${A}`], [P2, root, null]]);
  assert.deepEqual(placed, [[P1, 's1'], [P2, 's2']]);
  assert.equal(manager.get('s1').projectId, P1, 'the session carries its project for the renderer');
  assert.equal(fs.existsSync(snapshotFile), false, 'the snapshot is used once');
  assert.deepEqual(manager.writes, [], 'nothing typed before the shell is ready');
  manager.emit('data', { id: 's2', data: '\x1b]633;A\x07' });
  manager.emit('data', { id: 's1', data: 'login banner' });
  assert.deepEqual(manager.writes, []);
  manager.emit('data', { id: 's1', data: '\x1b]633;P;Cwd=/x\x07\x1b]633;A\x07' });
  manager.emit('data', { id: 's1', data: '\x1b]633;A\x07' });
  assert.deepEqual(manager.writes, [['s1', `claude --resume ${A}\r`]], 'typed once, into its own terminal');
  restore.stop();
});

test('restore: nothing to restore, or a directory that cannot be opened, starts nothing and throws nothing', (t) => {
  const root = tmp(t);
  const manager = fakeManager();
  const options = { manager, dataRoot: root, home: '/fail', refreshMs: 0, probe: { probeShells: async () => [] }, log: () => {} };
  assert.deepEqual(createTerminalRestore(options).restore(), []);
  fs.writeFileSync(path.join(root, 'terminals.json'), JSON.stringify({ version: 1, savedAt: new Date().toISOString(), terminals: [{ provider: 'shell', cwd: '/gone/away' }] }));
  const restore = createTerminalRestore(options);
  assert.deepEqual(restore.restore(), [], 'gone, and home cannot be opened either');
  restore.stop();
});
