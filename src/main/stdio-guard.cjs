'use strict';

// The main process's stdout and stderr are whatever started it: a terminal tab (npm run dev:real), a pipe, /dev/null.
// When that goes first (2026-12-10: Warp quit while the dev window ran), each later write fails, EIO for a terminal
// that is gone and EPIPE for a pipe nobody reads. Node's console lets go of the first failed write to a stream but not
// of the next: a second line comes back as an uncaught 'write EIO', which Electron shows as a modal "A JavaScript error
// occurred in the main process" box holding the main thread until it is pressed. Electron's own WebFrameMain.send
// writes a line (console.error) whenever a send to a window whose renderer is gone fails, so a gone terminal and a gone
// renderer made a streamed Bart reply's every chunk another box, and the window could not quit.
// A listener for each stream's whole life takes those errors: nothing printed is worth stopping the app for. Called
// first thing, it also makes both streams while the terminal is there: one first made after it is gone opens the terminal
// again by its name (libuv), and that open waits forever on the main thread (seen in scripts/smoke-stdio-gone.cjs).
const guarded = new WeakSet();

function guardStdio(streams = [process.stdout, process.stderr]) {
  for (const stream of streams) {
    if (!stream || typeof stream.on !== 'function' || guarded.has(stream)) continue;
    guarded.add(stream);
    stream.on('error', () => { /* where it wrote is gone; the app goes on without its output */ });
  }
}

module.exports = { guardStdio };
