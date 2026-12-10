'use strict';

// engelbart-keys, as the main process holds it (2026-11-17): the helper that watches for a bare modifier tapped twice
// and says what is in front (src/native/keys.swift has the protocol). One process for as long as Engelbart runs,
// started the first time it is needed and again if it dies.
//
// In a checkout the helper is vendor/keys/darwin-<arch>/engelbart-keys (npm run build compiles it); in the packaged
// app it is Resources/keys/engelbart-keys (electron-builder.config.cjs). Where there is none (not a Mac, or no Swift
// compiler when it was built) `available` is false: a chord still opens the bar, and nothing is known about the front.

const fs = require('node:fs');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');

const FRONT_WAIT = 450; // ms: the bar opens with what is known by then (the helper gives each app 250 ms to answer)
const RESTARTS = 5;

function helperPath({ resourcesPath, packaged, root, arch = process.arch, platform = process.platform, exists = fs.existsSync } = {}) {
  // Windows (2026-12-09): src/native/keys-windows.cs, what is in front and no double tap; resources/keys when packaged.
  if (platform === 'win32') {
    const file = packaged ? path.join(resourcesPath, 'keys', 'engelbart-keys.exe') : path.join(root, 'vendor', 'keys', 'win32-x64', 'engelbart-keys.exe');
    return exists(file) ? file : null;
  }
  if (platform !== 'darwin') return null;
  const file = packaged ? path.join(resourcesPath, 'keys', 'engelbart-keys') : path.join(root, 'vendor', 'keys', `darwin-${arch}`, 'engelbart-keys');
  return exists(file) ? file : null;
}

/**
 * `file`: the helper (helperPath), or null. `onTap(front)`: the watched modifier was tapped twice.
 * `watch(mod)` says which modifier ('' for none); `front()` resolves to what is in front ({} when unknown).
 */
function createKeys({ file, onTap, spawn = nodeSpawn, log = () => {} }) {
  let child = null, buffer = '', watched = '', seq = 0, restarts = 0, stopped = false, trusted = false;
  const waiting = new Map(); // id → resolve

  function send(object) {
    if (!child || !child.stdin.writable) return false;
    try { child.stdin.write(`${JSON.stringify(object)}\n`); return true; } catch { return false; }
  }
  function onLine(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.ready) { trusted = !!message.ax; restarts = 0; if (watched) send({ watch: watched }); return; }
    if (message.front && typeof message.front.ax === 'boolean') trusted = message.front.ax;
    // `at`: when the tap's line arrived here, the start of the bar's timing (index.cjs trigger)
    if (message.tap) { if (onTap) onTap(message.front || {}, performance.timeOrigin + performance.now()); return; }
    if (message.id != null && waiting.has(message.id)) { waiting.get(message.id)(message.front || {}); waiting.delete(message.id); }
  }
  function start() {
    if (child || stopped || !file) return !!child;
    try { child = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch (error) { log(`engelbart-keys did not start: ${error.message}`); child = null; return false; }
    buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line.trim()) onLine(line); }
    });
    child.stdin.on('error', () => {});
    const mine = child;
    const gone = () => {
      if (child !== mine) return;
      child = null;
      for (const resolve of waiting.values()) resolve({});
      waiting.clear();
      if (!stopped && watched && restarts < RESTARTS) { restarts += 1; setTimeout(start, 400 * restarts).unref?.(); }
    };
    child.on('exit', gone);
    child.on('error', gone);
    return true;
  }

  return {
    available: !!file,
    get trusted() { return trusted; },
    get running() { return !!child; },
    /** Watches `mod` ('cmd', 'ctrl', 'opt', 'shift') for a double tap; '' stops watching. False when there is no helper. */
    watch(mod) {
      watched = mod || '';
      if (!file) return false;
      if (!child) { if (!watched) return true; return start(); } // start() sends the watch once the helper is ready
      return send({ watch: watched });
    },
    /** What is in front: { app, bundle, pid, title?, url?, document?, selection?, ax }. {} when it cannot be asked in time. */
    front() {
      if (!file || (!child && !start())) return Promise.resolve({});
      return new Promise((resolve) => {
        const id = ++seq;
        const timer = setTimeout(() => { waiting.delete(id); resolve({}); }, FRONT_WAIT);
        waiting.set(id, (front) => { clearTimeout(timer); resolve(front); });
        if (!send({ front: id })) { clearTimeout(timer); waiting.delete(id); resolve({}); }
      });
    },
    /** macOS's own dialog asking for Accessibility, which the title, page and selection in front need. */
    promptAccessibility() { return (child || start()) ? send({ prompt: 'ax' }) : false; },
    stop() {
      stopped = true;
      if (child) { try { child.stdin.end(); child.kill(); } catch {} }
      child = null;
    },
  };
}

module.exports = { createKeys, helperPath, FRONT_WAIT };
