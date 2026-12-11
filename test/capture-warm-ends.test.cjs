'use strict';

// A capture's warm run ends when it is dropped (2026-12-10). The dev window had 54 of them alive after a day and a half
// (4.9 GB): end() killed the login shell it had started, but Hudson's ~/.zshrc wraps claude in a function
// (claude() { command claude --model opus --effort xhigh "$@"; }), and an interactive zsh runs a function named after
// `exec` instead of replacing itself, so Claude Code ran under the shell, reading stdin from a pipe main never closed.
// Here the same: a zsh whose rc file wraps `claude` in a function, in front of a `claude` that reads stdin until it ends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWarmRun } = require('../src/main/capture/classify.cjs');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms) => { const stop = Date.now() + ms; while (Date.now() < stop) { if (check()) return true; await new Promise((r) => setTimeout(r, 50)); } return check(); };

test('a dropped warm run ends even when the shell wraps claude in a function', { skip: !fs.existsSync('/bin/zsh') && 'no zsh here' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'warm-ends-'));
  const bin = path.join(root, 'bin'), zdot = path.join(root, 'zdot'), runs = path.join(root, 'runs'), pidFile = path.join(root, 'claude.pid');
  fs.mkdirSync(bin); fs.mkdirSync(zdot);
  // what stands in for Claude Code: says where it is, then reads stdin until it ends, as `-p --input-format stream-json` does
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho $$ > "$WARM_TEST_PIDFILE"\ncat > /dev/null\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(zdot, '.zshrc'), 'claude() { command claude --model opus "$@"; }\n');
  const environment = { HOME: root, ZDOTDIR: zdot, SHELL: '/bin/zsh', PATH: `${bin}:/usr/bin:/bin`, WARM_TEST_PIDFILE: pidFile };
  let pid = 0;
  try {
    const run = createWarmRun({ environment, runDirectory: runs })({ provider: 'anthropic', model: 'test-model', effort: 'medium' });
    assert.ok(run, 'the warm run started');
    assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), 10_000), 'claude started under the shell');
    pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(alive(pid), 'claude is running before the drop');
    run.drop();
    assert.equal(run.alive(), false);
    assert.ok(await until(() => !alive(pid), 3000), `claude (pid ${pid}) still runs 3 s after the drop`);
  } finally {
    if (pid && alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
