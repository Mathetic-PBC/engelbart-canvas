'use strict';

// npm run build && node scripts/smoke-terminal-restore.cjs
// Terminals come back after a restart (2026-11-11), in the real app, hidden, against disposable data and a disposable
// HOME (no startup files of yours run; nothing of yours is read or written). Launch 1: a project; a terminal in it
// that `cd`s into a folder and runs a stand-in `claude` (a shell script that keeps a pid file and a transcript as
// Claude Code does, under CLAUDE_CONFIG_DIR, and logs how it was started); a second terminal in another folder; Quit
// (its question answered "Quit and End Sessions"). The record is checked on disk. Launch 2: both terminals are listed
// again, in their folders and their project; the stand-in is started again in the first with --resume and the same
// conversation, by the restored shell; ended, it leaves that shell running. While launch 2 runs, its terminals are read
// from outside by scripts/snapshot-terminals.cjs (as dev-real.sh reads the installed app's). Launch 3, with the app's own
// record removed (the installed app keeps none) and ENGELBART_RESTORE_TERMINALS naming that snapshot: the terminals come
// back from it, the one in the project's code folder in that project, its conversation resumed; the file is deleted.
// Run by node: it starts Electron three times on this same file (SMOKE_PHASE 1, 2, 3).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');

const FAKE_CLAUDE = `#!/bin/sh
# Stand-in for Claude Code (scripts/smoke-terminal-restore.cjs): a pid file and a transcript where Claude Code keeps them,
# and a line in $SMOKE_LOG saying how it was started; then it waits, as a conversation does.
dir="\${CLAUDE_CONFIG_DIR:?}"
id=""; prev=""
for word in "$@"; do [ "$prev" = "--resume" ] && id="$word"; prev="$word"; done
[ -n "$id" ] || id="$(uuidgen | tr 'A-Z' 'a-z')"
slug="$(printf %s "$PWD" | sed 's/[^A-Za-z0-9]/-/g')"
mkdir -p "$dir/sessions" "$dir/projects/$slug"
printf '{"pid":%d,"sessionId":"%s","cwd":"%s"}\\n' $$ "$id" "$PWD" > "$dir/sessions/$$.json"
printf '{}\\n' >> "$dir/projects/$slug/$id.jsonl"
printf '%s %s %s %s\\n' "$$" "$id" "$PWD" "$*" >> "\${SMOKE_LOG:?}"
while :; do sleep 1; done
`;

const layout = (root) => ({
  root,
  home: path.join(root, 'home'),
  data: path.join(root, 'data'),
  code: path.join(root, 'code'),
  sub: path.join(root, 'code', 'sub folder'),
  other: path.join(root, 'other'),
  bin: path.join(root, 'bin'),
  claude: path.join(root, 'home', '.claude'),
  log: path.join(root, 'agent.log'),
});

const logLines = (file) => { try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => { const [pid, id, ...rest] = line.split(' '); return { pid: Number(pid), id, rest: rest.join(' ') }; }); } catch { return []; } };

/* ================================================================== the driver */

async function drive() {
  const dirs = layout(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-terminal-restore-smoke-'))));
  for (const dir of [dirs.home, dirs.data, dirs.sub, dirs.other, dirs.bin]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dirs.bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  const electron = require('electron'); // the binary's path, from node
  const env = {
    PATH: `${dirs.bin}:/usr/bin:/bin:/usr/sbin:/sbin`, // not yours: no real claude can be reached by name
    HOME: dirs.home,
    TMPDIR: os.tmpdir(),
    USER: os.userInfo().username,
    LOGNAME: os.userInfo().username,
    SHELL: '/bin/zsh',
    LANG: 'en_US.UTF-8',
    CLAUDE_CONFIG_DIR: dirs.claude,
    SMOKE_LOG: dirs.log,
    SMOKE_ROOT: dirs.root,
  };
  const snapshotFile = path.join(dirs.root, 'snapshot.json');
  // `during(child)`: run while the launch is up (launch 2: the snapshot taken from outside, as dev-real.sh takes it)
  const phase = (n, extra = {}, during = null) => new Promise((resolve, reject) => {
    const child = spawn(electron, [__filename], { env: { ...env, ...extra, SMOKE_PHASE: String(n) }, stdio: ['ignore', 'inherit', 'inherit'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`launch ${n} timed out`)); }, 120000);
    child.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`launch ${n} exited ${code}`)); });
    if (during) void during(child).catch((error) => { child.kill('SIGKILL'); reject(error); });
  });
  const snapshotDuring = async (child) => {
    for (let i = 0; i < 1200 && !fs.existsSync(path.join(dirs.root, 'ready')); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const report = execFileSync(process.execPath, [path.join(__dirname, 'snapshot-terminals.cjs'), '--pid', String(child.pid), '--out', snapshotFile, '--report'], { env, encoding: 'utf8' });
    process.stdout.write(report.split('\n').map((line) => (line ? `  snapshot| ${line}` : line)).join('\n'));
    fs.writeFileSync(path.join(dirs.root, 'snapped'), '');
  };
  try {
    await phase(1);
    const record = JSON.parse(fs.readFileSync(path.join(dirs.data, '.engelbart', 'terminals.json'), 'utf8')); // ENGELBART_HOME_DIR's data root
    const first = logLines(dirs.log)[0];
    const meta = JSON.parse(fs.readFileSync(path.join(dirs.root, 'phase1.json'), 'utf8'));
    const agentEntry = record.terminals.find((entry) => entry.cwd === dirs.sub);
    const plainEntry = record.terminals.find((entry) => entry.cwd === dirs.other);
    assert.ok(agentEntry && plainEntry, `both terminals recorded: ${JSON.stringify(record.terminals.map((entry) => entry.cwd))}`);
    assert.equal(agentEntry.projectId, meta.projectId);
    assert.deepEqual(agentEntry.agent, { name: 'claude', mode: 'id', sessionId: first.id, flags: [], how: 'pid-file' });
    assert.equal(plainEntry.agent, null);
    console.log(`PASS quit recorded ${record.terminals.length} terminals: the cd'd one in its new folder with its claude conversation (${first.id}), the plain one with none`);
    await phase(2, {}, snapshotDuring);
    const second = logLines(dirs.log).slice(1);
    assert.equal(second.length, 1, 'the stand-in started once more');
    assert.equal(second[0].id, first.id, 'the same conversation');
    assert.equal(second[0].rest, `${dirs.sub} --resume ${first.id}`, 'in the cd\'d folder, with --resume');
    console.log('PASS the next launch resumed it: `claude --resume <the same id>` in the same folder');
    // The installed app records nothing of its own: launch 3 has only the snapshot read from outside during launch 2.
    const snap = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    const snapAgent = snap.terminals.find((entry) => entry.cwd === dirs.sub);
    assert.ok(snapAgent && snap.terminals.some((entry) => entry.cwd === dirs.other), `the snapshot has both: ${JSON.stringify(snap.terminals.map((entry) => entry.cwd))}`);
    assert.deepEqual(snapAgent.agent, { name: 'claude', mode: 'id', sessionId: first.id, flags: [], how: 'pid-file' });
    assert.equal(snapAgent.projectId, null, 'from outside, no project is known');
    fs.rmSync(path.join(dirs.data, '.engelbart', 'terminals.json'));
    await phase(3, { ENGELBART_RESTORE_TERMINALS: snapshotFile });
    const third = logLines(dirs.log).slice(2);
    assert.equal(third.length, 1, 'the stand-in started a third time');
    assert.equal(third[0].rest, `${dirs.sub} --resume ${first.id}`, 'from the snapshot: the same conversation, the same folder');
    assert.equal(fs.existsSync(snapshotFile), false, 'the snapshot is used once and deleted');
    console.log('PASS from a snapshot taken outside the app (dev-real.sh\'s way): restored in the project holding its folder, resumed, the file gone');
    // `npm run dev:real` restarting a window (2026-11-11): it leaves `engelbart-quit-<pid>` and sends SIGTERM. The window
    // quits without asking (here its dialog would answer Cancel) and still records its terminals on the way out.
    const before = JSON.parse(fs.readFileSync(path.join(dirs.data, '.engelbart', 'terminals.json'), 'utf8')).savedAt;
    await phase(4, { SMOKE_REFUSE_QUIT: '1' }, async (child) => {
      for (let i = 0; i < 1200 && !fs.existsSync(path.join(dirs.root, 'ready4')); i++) await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(os.tmpdir(), `engelbart-quit-${child.pid}`), '');
      child.kill('SIGTERM');
    });
    const last = JSON.parse(fs.readFileSync(path.join(dirs.data, '.engelbart', 'terminals.json'), 'utf8'));
    assert.ok(Date.parse(last.savedAt) > Date.parse(before), 'recorded again at that quit');
    assert.equal(last.terminals.length, 2, 'both terminals in the record');
    assert.equal((last.terminals.find((entry) => entry.cwd === dirs.sub).agent || {}).sessionId, logLines(dirs.log)[3].id, 'with the conversation running in one');
    console.log('PASS asked to quit by dev-real.sh (its file, then SIGTERM): no question, the terminals recorded');
    fs.rmSync(dirs.root, { recursive: true, force: true });
    console.log('PASS terminal restore smoke');
  } catch (error) {
    console.error(`FAIL ${error.message}\n(kept for a look: ${dirs.root})`);
    process.exitCode = 1;
  }
}

/* ================================================================ in Electron */

function inElectron() {
  const { app, BrowserWindow, dialog } = require('electron');
  const dirs = layout(process.env.SMOKE_ROOT);
  const phase = Number(process.env.SMOKE_PHASE);
  app.setPath('userData', path.join(dirs.root, 'electron'));
  process.env.ENGELBART_HOME_DIR = dirs.data;
  process.env.ENGELBART_SUMMARIES = 'off';
  process.env.ENGELBART_CONNECT_OFFER = 'off';
  process.env.ENGELBART_TOOLS = 'off';
  process.env.ENGELBART_WEB_PDFS = 'off';
  process.env.ENGELBART_PAGE_TEXTS = 'off';
  process.env.ENGELBART_BART_FAKE = '1';
  process.env.ENGELBART_BUILD_FAKE = '1';
  process.env.ENGELBART_HEADLESS = '1';
  // Quit's question ("Quit and end 2 running terminal sessions?") answered as a person would to quit
  // (launch 4 answers Cancel: only dev-real.sh's file gets it to quit)
  dialog.showMessageBox = async () => ({ response: process.env.SMOKE_REFUSE_QUIT === '1' ? 1 : 0, checkboxChecked: false });
  require('../src/main/index.cjs');

  const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(fn, label, tries = 400) {
    for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
    throw new Error(`Timed out: ${label}`);
  }
  const js = (wc, expression) => wc.executeJavaScript(expression, true);
  const ppid = (pid) => Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim());

  app.whenReady().then(async () => {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    await until(() => js(wc, '!!window.engelbartAPI && !!window.terminalAPI').catch(() => false), 'app bootstrap');
    const terminal = (call) => js(wc, `window.terminalAPI.${call}`);
    if (phase === 1) {
      const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Terminal restore smoke', directory:${JSON.stringify(dirs.code)}})`);
      const projectId = made.project.id;
      fs.writeFileSync(path.join(dirs.root, 'phase1.json'), JSON.stringify({ projectId }));
      const one = await terminal(`createSession(${JSON.stringify({ provider: 'shell', cwd: dirs.code, projectId, cols: 100, rows: 30 })})`);
      await terminal(`createSession(${JSON.stringify({ provider: 'shell', cwd: dirs.other, projectId, cols: 100, rows: 30 })})`);
      assert.equal(one.projectId, projectId, 'a session carries the project it was opened for');
      await pause(1500); // the shell's startup
      await terminal(`writeSession(${JSON.stringify(one.id)}, ${JSON.stringify("cd 'sub folder' && claude\r")})`);
      const started = await until(() => logLines(dirs.log)[0], 'the stand-in claude started');
      assert.equal(started.rest.trim(), dirs.sub, 'started bare, in the folder cd\'d into');
      assert.equal(ppid(started.pid), one.pid, 'by the terminal\'s shell');
      console.log('PASS launch 1: two terminals, a stand-in claude running in the first after a cd');
    } else if (phase === 4) {
      const listed = (await terminal('bootstrap()')).sessions;
      assert.equal(listed.length, 2, 'both terminals back');
      // launch 3 ended its agent before quitting, so none is resumed here: one is started by hand, as a person would
      await pause(1500);
      await terminal(`writeSession(${JSON.stringify(listed.find((session) => session.cwd === dirs.sub).id)}, ${JSON.stringify('claude\r')})`);
      await until(() => logLines(dirs.log)[3], 'the stand-in claude started by hand');
      await pause(800); // its pid file written
      fs.writeFileSync(path.join(dirs.root, 'ready4'), '');
      return; // the driver asks it to quit, as dev-real.sh does
    } else if (phase === 3) {
      // only the snapshot: no project known for either terminal; the one in the project's code folder goes to it
      const meta = JSON.parse(fs.readFileSync(path.join(dirs.root, 'phase1.json'), 'utf8'));
      const listed = (await terminal('bootstrap()')).sessions;
      const restored = listed.find((session) => session.cwd === dirs.sub);
      assert.ok(restored && listed.some((session) => session.cwd === dirs.other), `both terminals back from the snapshot: ${JSON.stringify(listed.map((session) => session.cwd))}`);
      assert.equal(restored.projectId, meta.projectId, 'in the project whose code folder holds it');
      const resumed = await until(() => logLines(dirs.log)[2], 'the stand-in claude resumed from the snapshot');
      assert.equal(ppid(resumed.pid), restored.pid, 'by the restored shell');
      process.kill(resumed.pid, 'SIGTERM');
      console.log(`PASS launch 3: both terminals back from the snapshot; the plain one (no project holds its folder) went to ${listed.find((session) => session.cwd === dirs.other).projectId || 'no project'}`);
    } else {
      const meta = JSON.parse(fs.readFileSync(path.join(dirs.root, 'phase1.json'), 'utf8'));
      const listed = (await terminal('bootstrap()')).sessions;
      const restored = listed.find((session) => session.cwd === dirs.sub);
      const plain = listed.find((session) => session.cwd === dirs.other);
      assert.ok(restored && plain, `both terminals back: ${JSON.stringify(listed.map((session) => session.cwd))}`);
      assert.equal(restored.projectId, meta.projectId, 'in its project');
      assert.equal(plain.projectId, meta.projectId);
      assert.equal(restored.provider, 'shell');
      console.log('PASS launch 2: both terminals listed again, each in its folder and its project');
      const resumed = await until(() => logLines(dirs.log)[1], 'the stand-in claude resumed');
      assert.equal(ppid(resumed.pid), restored.pid, 'resumed by the restored shell (typed into it)');
      // the driver reads this app's terminals from outside now, as dev-real.sh does before quitting the installed app
      fs.writeFileSync(path.join(dirs.root, 'ready'), '');
      await until(() => fs.existsSync(path.join(dirs.root, 'snapped')), 'the snapshot taken from outside', 1200);
      process.kill(resumed.pid, 'SIGTERM');
      await pause(1500);
      const after = (await terminal('bootstrap()')).sessions.find((session) => session.id === restored.id);
      assert.equal(after && after.status, 'running', 'its shell is still there once the agent ends');
      console.log('PASS launch 2: the agent typed into the restored shell; ended, it leaves the shell running');
    }
    app.quit(); // through Quit (requestQuit): the record is written, the shells end
  }).catch((error) => {
    console.error(`FAIL launch ${phase}: ${error.stack || error.message}`);
    app.exit(1);
  });
}

if (process.versions.electron) inElectron();
else void drive();
