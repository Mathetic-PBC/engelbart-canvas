'use strict';

// The main process outlives what its output went to (2026-12-10). Warp quit while the dev window ran: its terminal was
// gone, and the next console line (Electron's own, from WebFrameMain.send to a window whose renderer had gone with
// it) failed with EIO a tick after Node's console stopped listening, an uncaught exception, which Electron shows as a
// modal box holding the main thread until it is pressed, one box per message. A pipe with no reader fails the same way
// (EPIPE), so a child here writes to pipes whose reading ends are closed: without the guard it dies of it, with it it
// goes on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const guard = path.join(__dirname, '..', 'src', 'main', 'stdio-guard.cjs');

function runChild(guarded) {
  const script = `
    ${guarded ? `require(${JSON.stringify(guard)}).guardStdio();` : ''}
    let n = 0;
    const tick = () => {
      console.log('line ' + n); console.error('line ' + n);
      if (++n < 40) setTimeout(tick, 5); else process.send('survived');
    };
    process.once('message', tick); // the parent closes its reading ends first
  `;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let said = '';
    child.on('message', (m) => { said = m; });
    child.on('exit', (code, signal) => resolve({ code, signal, said }));
    child.stdout.destroy(); child.stderr.destroy();
    child.send('go');
  });
}

test('without the guard, console writes to a gone reader kill the process (what the guard is for)', async () => {
  const { code, said } = await runChild(false);
  assert.notEqual(said, 'survived');
  assert.notEqual(code, 0);
});

test('with the guard, console writes to a gone reader are let go and the process goes on', async () => {
  const { code, said } = await runChild(true);
  assert.equal(said, 'survived');
  assert.equal(code, 0);
});
