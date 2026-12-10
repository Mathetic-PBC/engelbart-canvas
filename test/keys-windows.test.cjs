'use strict';

// Quick capture's helper on Windows (2026-12-09, src/native/keys-windows.cs): what is in front, in the Mac helper's
// protocol, so Ctrl+K pictures the window in front (desktopCapturer's "window:<handle>:0") and Save page knows a
// browser's address. The parts that hold anywhere, then the helper itself, compiled and asked, on Windows (CI's runner).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { helperPath } = require('../src/main/capture/keys.cjs');
const { shootWindowOffMac } = require('../src/main/capture/index.cjs');
const { createCapture, describeFront } = require('../src/main/capture/actions.cjs');

test('the Windows helper\'s place: resources\\keys when packaged, vendor\\keys\\win32-x64 in a checkout; none when not built', () => {
  assert.equal(helperPath({ platform: 'win32', packaged: true, resourcesPath: 'C:\\App\\resources', exists: () => true }), path.join('C:\\App\\resources', 'keys', 'engelbart-keys.exe'));
  assert.equal(helperPath({ platform: 'win32', packaged: false, root: 'C:\\repo', exists: () => true }), path.join('C:\\repo', 'vendor', 'keys', 'win32-x64', 'engelbart-keys.exe'));
  assert.equal(helperPath({ platform: 'win32', packaged: true, resourcesPath: 'C:\\App\\resources', exists: () => false }), null);
  assert.equal(helperPath({ platform: 'linux', packaged: true, resourcesPath: '/app', exists: () => true }), null, 'Linux has none');
});

test('Ctrl+K with the helper: the window in front by its handle; one that gives no picture falls back to the screen', async () => {
  const image = (tag) => ({ isEmpty: () => false, toPNG: () => Buffer.from(tag) });
  const asked = [];
  const desktopCapturer = { getSources: async (options) => { asked.push(options); return [{ id: 'window:9:0', thumbnail: image('nine') }, { id: 'window:4242:0', thumbnail: image('front') }]; } };
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ id: 1, scaleFactor: 1, size: { width: 1600, height: 900 } }) };
  assert.equal(String(await shootWindowOffMac({ desktopCapturer, screen, number: 4242 })), 'front');
  assert.deepEqual(asked[0], { types: ['window'], thumbnailSize: { width: 1600, height: 900 } });
  assert.equal(await shootWindowOffMac({ desktopCapturer, screen, number: 77 }), null, 'a window not offered');

  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const base = { context: async () => null, projects: {}, library: {}, search: {}, changeDoc: async () => {}, addLink: async () => {}, reveal: () => {} };
  const front = describeFront({ app: 'Google Chrome', bundle: 'chrome', title: 'Scim - Google Chrome', url: 'https://arxiv.org/abs/2312.10893', window: 4242, ax: true });
  assert.deepEqual([front.kind, front.title, front.noun, front.window], ['page', 'Scim', 'page', 4242], 'a browser in front: a page to save, its window to picture');
  const both = createCapture({ ...base, shoot: async (number) => (number === 4242 ? png : null), shootScreen: async () => Buffer.from('screen') });
  assert.equal((await both.shot({ front })).name, 'Screenshot of Scim');
  const gone = createCapture({ ...base, shoot: async () => null, shootScreen: async () => png });
  assert.equal((await gone.shot({ front })).name, 'Screenshot of the screen');
});

const ON_WINDOWS = { skip: process.platform !== 'win32' && 'the helper runs on Windows' };

test('the helper, compiled and asked: ready, then what is in front for each question by its number; a watch is taken quietly', ON_WINDOWS, async (t) => {
  const { buildWindowsKeys } = await import(pathToFileURL(path.join(__dirname, '..', 'scripts', 'build-keys.mjs')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-keys-win-'));
  const file = buildWindowsKeys({ out: path.join(dir, 'engelbart-keys.exe') });
  assert.ok(file && fs.existsSync(file), 'compiled with the .NET Framework\'s C# compiler');

  const child = spawn(file, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((resolve) => { child.once('exit', resolve); });
  // Windows will not delete a running program: the helper is stopped and gone before its folder is removed
  t.after(async () => {
    if (child.exitCode == null) { try { child.kill(); } catch { /* gone */ } }
    await Promise.race([exited, new Promise((resolve) => { setTimeout(resolve, 5000); })]);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const lines = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { buffer += chunk; let at; while ((at = buffer.indexOf('\n')) >= 0) { lines.push(JSON.parse(buffer.slice(0, at))); buffer = buffer.slice(at + 1); } });
  const until = async (check, what) => { const end = Date.now() + 15000; while (Date.now() < end) { const found = check(); if (found) return found; await new Promise((resolve) => { setTimeout(resolve, 25); }); } throw new Error(`no ${what}: ${JSON.stringify(lines)}`); };

  assert.deepEqual(await until(() => lines.find((line) => line.ready), 'ready line'), { ready: true, ax: true });
  child.stdin.write('{"watch":"cmd"}\n');
  child.stdin.write('{"front":1}\n');
  const first = await until(() => lines.find((line) => line.id === 1), 'answer to 1');
  assert.equal(typeof first.front, 'object');
  if (first.front.pid != null) {
    assert.equal(typeof first.front.pid, 'number');
    assert.ok(Number.isInteger(first.front.window) && first.front.window > 0, JSON.stringify(first.front));
    assert.equal(first.front.ax, true);
  }
  child.stdin.write('{"front":2}\n');
  const second = await until(() => lines.find((line) => line.id === 2), 'answer to 2');
  assert.equal(typeof second.front, 'object');
  assert.equal(lines.filter((line) => !line.ready && line.id == null).length, 0, 'nothing said for a watch');
  console.log(`# the runner's front window: ${JSON.stringify(first.front)}`);

  // A window brought forward, asked about (a diagnostic: a runner may not let a background process change the front)
  const shell = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Process notepad.exe; Start-Sleep -Milliseconds 1500'], { timeout: 20000 });
  if (shell.status === 0) {
    child.stdin.write('{"front":3}\n');
    const third = await until(() => lines.find((line) => line.id === 3), 'answer to 3');
    console.log(`# after notepad: ${JSON.stringify(third.front)}`);
    spawnSync('taskkill.exe', ['/IM', 'notepad.exe', '/F'], { timeout: 10000 });
  }
  child.stdin.end(); // the helper ends when its input does
  assert.equal(await Promise.race([exited, new Promise((resolve) => { setTimeout(() => resolve('still running'), 5000); })]), 0, 'it exits with 0 once its input closes');
});
