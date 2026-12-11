'use strict';

// npx electron scripts/smoke-stdio-gone.cjs [--unguarded]
//
// 2026-12-10: Warp quit while the dev window ran (npm run dev:real in one of its tabs). The terminal went; its hangup
// took the window's renderer (SIGHUP, the default end for a helper) while the main process lived on (Electron makes
// SIGHUP a quit, which the app may refuse); the next message to the window failed inside Electron's WebFrameMain.send
// ("Render frame was disposed"), which says so with console.error, to the terminal that was gone: write EIO, a tick
// later, uncaught, a modal box per message, the main thread held, a window that could not quit.
//
// The same here, end to end: a child Electron started in a terminal of its own (/usr/bin/script), a hidden window; the
// terminal is then taken away (script killed, as Warp was), the renderer goes with it (or, if it does not, is crashed),
// and the child sends to the window and prints. The child listens for uncaught exceptions itself, so a failure is
// reported here instead of as Electron's box on the screen. Passes when the guarded child sees none; --unguarded shows
// what the guard is for (write EIO is seen).
const { app, BrowserWindow } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CHILD = process.env.ENGELBART_SMOKE_STDIO_CHILD;
const unguarded = process.argv.includes('--unguarded');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function until(check, ms) {
  const stop = Date.now() + ms;
  while (Date.now() < stop) { if (check()) return true; await sleep(100); }
  return check();
}

if (!CHILD) {
  if (app.dock) app.dock.hide();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-stdio-gone-'));
  const ready = path.join(dir, 'ready'), result = path.join(dir, 'result.json');
  const said = path.join(dir, 'terminal.txt'); // what the child printed to its terminal, read back on a failure
  const finish = (ok, line) => {
    let tail = '';
    if (!ok) try { tail = `\n  its terminal said: ${fs.readFileSync(said, 'utf8').replace(/\r/g, '').slice(-800)}`; } catch { /* nothing */ }
    process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${unguarded ? '(unguarded) ' : ''}${line}${tail}\n`);
    fs.rmSync(dir, { recursive: true, force: true });
    app.exit(ok ? 0 : 1);
  };
  // a terminal of its own, as the tab was: script makes a pseudo-terminal and a session whose leader is a shell, and the
  // child runs under that shell (`; :` keeps sh from exec'ing it), as Electron ran under the tab's zsh, npm and sh
  const terminal = spawn('/usr/bin/script', ['-q', said, '/bin/sh', '-c', '"$0" "$@"; :', process.execPath, __filename, ...(unguarded ? ['--unguarded'] : [])], {
    env: { ...process.env, ENGELBART_SMOKE_STDIO_CHILD: result, ENGELBART_SMOKE_STDIO_READY: ready, ENGELBART_SMOKE_STDIO_DATA: dir },
    // stdin /dev/null, not 'pipe': Node's pipe is a socket pair, and script's tcgetattr on a socket ends it at once
    // ("tcgetattr/ioctl: Operation not supported on socket")
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  void (async () => {
    if (!await until(() => fs.existsSync(ready), 30_000)) { terminal.kill('SIGKILL'); return finish(false, 'the child never got its window up'); }
    const childPid = Number(fs.readFileSync(ready, 'utf8'));
    // the session's leader goes, as the tab's shell did when Warp quit: the kernel hangs the terminal up (SIGHUP to the
    // child's process group, helpers included) and revokes it, so every write to it after fails with EIO
    let leader = 0; try { leader = Number(execFileSync('pgrep', ['-P', String(terminal.pid)]).toString().trim().split('\n')[0]); } catch { /* none */ }
    if (!leader) { terminal.kill('SIGKILL'); return finish(false, 'no shell leads the terminal\'s session'); }
    process.kill(leader, 'SIGKILL');
    const read = () => { try { return JSON.parse(fs.readFileSync(result, 'utf8')); } catch { return null; } };
    const got = await until(() => (read() || {}).finished, 30_000);
    if (alive(childPid)) await until(() => !alive(childPid), 3000);
    if (alive(childPid)) try { process.kill(childPid, 'SIGKILL'); } catch { /* gone */ }
    const seen = read();
    if (!got) return finish(false, `the child stopped short: ${JSON.stringify(seen)}`);
    const ok = unguarded ? /EIO|EPIPE/.test(seen.uncaught || '') : !seen.uncaught;
    finish(ok, JSON.stringify(seen));
  })();
} else {
  if (!unguarded) require('../src/main/stdio-guard.cjs').guardStdio();
  // printed before the terminal goes, as the app does all day: the streams exist, and a write after fails (EIO). A stream
  // first made after it is gone is another failure: Node opens the terminal again by its name, and that open waits forever.
  console.log('child up'); console.error('child up');
  const seen = { uncaught: null, stderrIsTTY: !!process.stderr.isTTY, quitAsked: false, rendererGone: null, crashedByHand: false, sends: 0, sendErrors: 0 };
  process.on('uncaughtException', (error) => { seen.uncaught = seen.uncaught || `${(error && error.code) || ''} ${(error && error.message) || error}`.trim(); });
  let done = false;
  const note = (step) => { seen.step = step; try { fs.writeFileSync(CHILD, JSON.stringify(seen)); } catch { /* next time */ } }; // how far it got, if it is held
  app.on('before-quit', (event) => { seen.quitAsked = true; if (!done) event.preventDefault(); }); // the app refused it too: terminals ran
  app.setPath('userData', path.join(process.env.ENGELBART_SMOKE_STDIO_DATA, 'user-data'));
  if (app.dock) app.dock.hide();
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false });
    await win.loadURL('data:text/html,<iframe srcdoc="<p>smoke</p>"></iframe>');
    await sleep(300);
    const gone = new Promise((resolve) => win.webContents.once('render-process-gone', (_event, details) => { seen.rendererGone = details.reason; resolve(); }));
    note('window up');
    fs.writeFileSync(process.env.ENGELBART_SMOKE_STDIO_READY, String(process.pid));
    if (await Promise.race([gone.then(() => false), sleep(5000).then(() => true)])) {
      seen.crashedByHand = true; win.webContents.forcefullyCrashRenderer(); await gone;
    }
    note('renderer gone');
    const realError = console.error;
    console.error = (...args) => { seen.sendErrors += 1; return realError.apply(console, args); };
    for (let i = 0; i < 5; i += 1) {
      try { win.webContents.send('smoke:ping', i); seen.sends += 1; } catch { /* a throw here is not the failure looked for */ }
      await sleep(80);
    }
    console.error = realError;
    note('sent');
    // lines after the terminal is gone, more than one to a stream as a streamed reply's failed sends were: Node's console
    // lets go of the first failed write to a stream, and the next comes back as an uncaught 'write EIO'
    console.error('after the sends'); console.log('after the sends');
    process.nextTick(() => { console.error('and again'); console.log('and again'); });
    await sleep(100);
    console.error('once more'); console.log('once more');
    await sleep(500);
    done = true;
    seen.finished = true; note('finished');
    app.exit(0);
  });
}
