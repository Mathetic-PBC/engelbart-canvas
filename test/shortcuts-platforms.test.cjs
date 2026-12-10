'use strict';

// Windows and Linux brought up to the Mac's 0.1.29 (2026-12-09): the changeable shortcuts read and work with Ctrl where a
// Mac has ⌘ and ⌃, quick capture opens there by a chord (Ctrl+Shift+Space) since a double tap needs the Mac's helper,
// and its window is made without what only macOS has (a panel, vibrancy, the glass under the bar; on Linux, a window the
// mouse goes through). A Mac's bindings, labels and windows are as they were.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const s = require('../src/shared/shortcuts.cjs');
const { createCaptureWindow } = require('../src/main/capture/window.cjs');

test('off the Mac the defaults read Ctrl, quick capture is a chord, and a Mac binding means the same keys', () => {
  const off = s.defaultsFor(false), mac = s.defaultsFor(true);
  assert.deepEqual(mac.capture, { double: 'cmd' }, 'a Mac keeps ⌘⌘');
  assert.deepEqual(off.capture, { mods: ['cmd', 'shift'], key: 'Space' });
  assert.deepEqual([off.capture, off.next, off.projects].map((b) => s.comboText(b, false)), ['Ctrl+Shift+Space', 'Ctrl+J', 'Ctrl+1–9']);
  assert.deepEqual([mac.capture, mac.next, mac.projects].map((b) => s.comboText(b, true)), ['⌘⌘', '⌘J', '⌃1–9']);
  assert.deepEqual(s.caps(off.capture, false), ['Ctrl', 'Shift', 'Space']);
  assert.deepEqual(s.caps({ mods: ['cmd', 'ctrl'], key: 'K' }, false), ['Ctrl', 'K'], '⌘ and ⌃ are one key off the Mac, written once');
  assert.equal(s.comboLabel({ double: 'cmd' }, true), '⌘ twice');
  // a stored double tap (a shortcuts.json carried over from a Mac) is not one off the Mac: the chord stands in
  assert.deepEqual(s.withDefaults({ capture: { double: 'cmd' } }, false).capture, off.capture);
  assert.deepEqual(s.withDefaults({ capture: { double: 'cmd' } }, true).capture, { double: 'cmd' });
});

test('off the Mac a press with Ctrl matches a ⌘ or ⌃ binding; the Windows key matches none; a Mac is unchanged', () => {
  const off = s.defaultsFor(false), mac = s.defaultsFor(true);
  const press = (extra) => ({ code: 'KeyJ', key: 'j', ...extra });
  assert.equal(s.matches(press({ ctrlKey: true }), off.next, false), true, 'Ctrl+J is ⌘J');
  assert.equal(s.matches(press({ metaKey: true }), off.next, false), false, 'the Windows key is not Ctrl');
  assert.equal(s.matches(press({ ctrlKey: true, metaKey: true }), off.next, false), false);
  assert.equal(s.matches(press({ ctrlKey: true, altKey: true }), off.next, false), false);
  assert.equal(s.matches({ code: 'Digit4', key: '4', ctrlKey: true }, off.projects, false), 4, 'Ctrl+4 is ⌃4');
  assert.equal(s.matches({ code: 'Digit4', key: '4', ctrlKey: true, shiftKey: true }, off.projects, false), 0);
  // Electron's before-input-event shape
  assert.equal(s.matches({ code: 'KeyJ', control: true }, off.next, false), true);
  assert.equal(s.matches(press({ metaKey: true }), mac.next, true), true, '⌘J on a Mac');
  assert.equal(s.matches(press({ ctrlKey: true }), mac.next, true), false, '⌃J is not ⌘J on a Mac');
  // recorded off the Mac, Ctrl is kept as ⌘'s, so the file reads the same on either
  assert.deepEqual(s.modsOf({ ctrlKey: true, shiftKey: true }, false), ['cmd', 'shift']);
  assert.deepEqual(s.modsOf({ metaKey: true }, false), ['meta']);
});

test('off the Mac a chord taken by Windows or Linux, or by Engelbart, is refused there; a double tap is refused', () => {
  const off = s.defaultsFor(false);
  assert.match(s.conflictFor('capture', { mods: ['opt'], key: 'Space' }, off, false), /window menu/);
  assert.match(s.conflictFor('capture', { mods: ['cmd'], key: 'W' }, off, false), /close a window/);
  assert.match(s.conflictFor('capture', { mods: ['cmd'], key: 'T' }, off, false), /New tab/);
  assert.match(s.conflictFor('capture', { double: 'cmd' }, off, false), /only on a Mac/);
  assert.match(s.conflictFor('capture', { mods: ['ctrl'], key: 'J' }, off, false), /Next agent/, '⌃J is Ctrl+J, already Next agent');
  assert.equal(s.conflictFor('capture', off.capture, off, false), '');
  assert.equal(s.conflictFor('projects', { mods: ['cmd'], digits: true }, off, false), '', 'no Stage tab digits on Ctrl off the Mac');
  assert.match(s.conflictFor('projects', { mods: ['cmd'], digits: true }, s.defaultsFor(true), true), /Stage and Terminal tabs/);
});

function fakeElectron() {
  const made = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.destroyed = false; this.visible = false; this.focusedNow = false; this.ignore = []; this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
      this.webContents = Object.assign(new EventEmitter(), { sent: [], send: (channel, payload) => this.webContents.sent.push([channel, payload]), setWindowOpenHandler() {}, focus: () => { this.focusedNow = true; } });
      made.push(this);
    }
    setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setHiddenInMissionControl() {}
    setIgnoreMouseEvents(on, options) { this.ignore.push([on, !!(options && options.forward)]); }
    loadURL() { setImmediate(() => this.webContents.emit('did-finish-load')); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    getBounds() { return this.bounds; } setBounds(b) { this.bounds = b; }
    show() { this.visible = true; this.focusedNow = true; } showInactive() { this.visible = true; } hide() { this.visible = false; this.focusedNow = false; }
    isFocused() { return this.focusedNow; }
  }
  const screen = { getCursorScreenPoint: () => ({ x: 5, y: 5 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1800, height: 1100 } }) };
  return { BrowserWindow, screen, made };
}

test('the capture bar\'s windows: a Mac\'s panels and glass; off the Mac plain windows and no glass shown; Linux\'s overlay solid', async () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const { BrowserWindow, screen, made } = fakeElectron();
    const win = createCaptureWindow({ BrowserWindow, screen, preload: 'x', platform });
    assert.equal(await win.show({ front: {}, timing: {} }), true);
    const [glass, overlay] = made;
    const mac = platform === 'darwin';
    assert.equal(glass.options.type, mac ? 'panel' : undefined, `${platform}: a panel only on a Mac`);
    assert.equal(overlay.options.type, mac ? 'panel' : undefined);
    assert.equal(glass.options.vibrancy, mac ? 'popover' : undefined, `${platform}: vibrancy only on a Mac`);
    assert.equal(overlay.options.parent, mac ? glass : undefined, `${platform}: the overlay is the glass's child only on a Mac`);
    assert.equal(glass.visible, mac, `${platform}: the glass is shown only on a Mac`);
    assert.equal(overlay.visible, true, `${platform}: the bar is shown`);
    const first = overlay.ignore[0];
    assert.deepEqual(first, platform === 'linux' ? [false, false] : [true, true], `${platform}: the mouse goes through the overlay except on Linux`);
    win.setSolid(false);
    assert.equal(overlay.ignore.some(([on]) => on), platform !== 'linux', `${platform}: Linux's overlay never lets the mouse through`);
    win.hide('asked');
    assert.equal(overlay.visible, false);
    win.destroy();
  }
});

test('Ctrl+K off the Mac: the bar steps aside for a picture of the screen it is on, and comes back without closing', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const closed = [];
  const win = createCaptureWindow({ BrowserWindow, screen, preload: 'x', platform: 'win32', onClosed: (why) => closed.push(why) });
  await win.show({ front: {}, timing: {} });
  const overlay = made[1];
  let during = null;
  const got = await win.aside(async () => {
    during = overlay.visible;
    overlay.focusedNow = false; overlay.emit('blur'); // hiding it took the keyboard away
    return 'picture';
  }, { settleMs: 1 });
  assert.deepEqual([got, during, overlay.visible, overlay.focusedNow, win.shown, closed], ['picture', false, true, true, true, []]);
  assert.equal(overlay.webContents.sent.some(([channel]) => channel === 'capture:closed'), false, 'the page is not told it closed');
  overlay.emit('blur');
  assert.deepEqual(closed, ['blur'], 'after it, a press elsewhere closes the bar as before');
  win.destroy();
});

test('Ctrl+K off the Mac: the screen under the pointer at full resolution, named "the screen"; the Mac\'s window shot is unchanged', async () => {
  const { shootScreen } = require('../src/main/capture/index.cjs');
  const { createCapture, describeFront } = require('../src/main/capture/actions.cjs');
  const asked = [];
  const image = (tag) => ({ isEmpty: () => false, toPNG: () => Buffer.from(tag) });
  const desktopCapturer = { getSources: async (options) => { asked.push(options); return [{ display_id: '1', thumbnail: image('one') }, { display_id: '2', thumbnail: image('two') }]; } };
  const screen = { getCursorScreenPoint: () => ({ x: 2000, y: 10 }), getDisplayNearestPoint: () => ({ id: 2, scaleFactor: 1.5, size: { width: 1920, height: 1080 } }) };
  assert.equal(String(await shootScreen({ desktopCapturer, screen })), 'two', 'the display the pointer is on');
  assert.deepEqual(asked[0], { types: ['screen'], thumbnailSize: { width: 2880, height: 1620 } });
  const none = { getSources: async () => [{ display_id: '', thumbnail: { isEmpty: () => true } }] };
  assert.equal(await shootScreen({ desktopCapturer: none, screen }), null);

  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const off = createCapture({ context: async () => null, projects: {}, library: {}, search: {}, changeDoc: async () => {}, addLink: async () => {}, reveal: () => {}, shootScreen: async () => png });
  const taken = await off.shot({ front: describeFront(null) });
  assert.deepEqual([taken.name, taken.mime, taken.bytes.equals(png)], ['Screenshot of the screen', 'image/png', true]);
  const blank = createCapture({ context: async () => null, projects: {}, library: {}, search: {}, changeDoc: async () => {}, addLink: async () => {}, reveal: () => {}, shootScreen: async () => null });
  await assert.rejects(() => blank.shot({ front: describeFront(null) }), /No picture of the screen came back/);
  const mac = createCapture({ context: async () => null, projects: {}, library: {}, search: {}, changeDoc: async () => {}, addLink: async () => {}, reveal: () => {}, shoot: async () => png });
  await assert.rejects(() => mac.shot({ front: describeFront({ app: 'Preview' }) }), /no window in front/, 'a Mac without a window number: as before');
  assert.equal((await mac.shot({ front: describeFront({ app: 'Preview', title: 'paper.pdf', window: 7 }) })).name, 'Screenshot of paper.pdf');
});

test('off the Mac quick capture\'s chord is registered as Control+Shift+Space, with no helper; a double tap is refused there', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createShortcuts } = require('../src/main/capture/shortcuts.cjs');
  assert.equal(s.accelerator({ mods: ['cmd', 'shift'], key: 'Space' }, false), 'Control+Shift+Space');
  assert.equal(s.accelerator({ mods: ['cmd', 'ctrl'], key: 'K' }, false), 'Control+K', '⌘ and ⌃ are one Ctrl');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-shortcuts-off-mac-')), file = path.join(dir, 'shortcuts.json');
  const held = new Map(), opened = [];
  const globalShortcut = { register: (accel, fn) => { held.set(accel, fn); return true; }, unregister: (accel) => held.delete(accel) };
  const keeper = createShortcuts({ file, globalShortcut, keys: null, onCapture: () => opened.push(1), mac: false });
  assert.deepEqual(keeper.apply(), { ok: true, why: '' });
  assert.deepEqual([...held.keys()], ['Control+Shift+Space']);
  held.get('Control+Shift+Space')();
  assert.equal(opened.length, 1);
  assert.equal(keeper.state().capture.label, 'Ctrl+Shift+Space');
  const tapped = keeper.save('capture', { double: 'cmd' });
  assert.equal(tapped.ok, false);
  assert.match(tapped.error, /only on a Mac/);
  const changed = keeper.save('capture', { mods: ['cmd', 'opt'], key: 'N' });
  assert.deepEqual([changed.ok, [...held.keys()]], [true, ['Control+Alt+N']]);
  const back = keeper.reset('capture');
  assert.deepEqual([back.binds.capture, [...held.keys()]], [{ mods: ['cmd', 'shift'], key: 'Space' }, ['Control+Shift+Space']]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['about'], 'the chord is the default there, so nothing is kept');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Windows with its helper (2026-12-09): a double tap is taken, watched by the helper, and kept; the chord stays the default', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createShortcuts } = require('../src/main/capture/shortcuts.cjs');
  const off = s.defaultsFor(false);
  assert.deepEqual(s.withDefaults({ capture: { double: 'ctrl' } }, false, true).capture, { double: 'ctrl' }, 'kept where a helper watches');
  assert.deepEqual(s.withDefaults({ capture: { double: 'ctrl' } }, false, false).capture, off.capture, 'Linux: the chord stands in');
  assert.equal(s.conflictFor('capture', { double: 'ctrl' }, off, false, true), '');
  assert.equal(s.comboLabel({ double: 'ctrl' }, false), 'Ctrl twice');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-shortcuts-windows-')), file = path.join(dir, 'shortcuts.json');
  const held = new Map(), watched = [];
  const globalShortcut = { register: (accel, fn) => { held.set(accel, fn); return true; }, unregister: (accel) => held.delete(accel) };
  const keys = { available: true, trusted: true, watch: (mod) => { watched.push(mod); return true; } };
  const keeper = createShortcuts({ file, globalShortcut, keys, onCapture: () => {}, mac: false });
  assert.deepEqual(keeper.apply(), { ok: true, why: '' });
  assert.deepEqual([...held.keys()], ['Control+Shift+Space'], 'the chord is still the default');
  assert.equal(keeper.state().taps, true);
  const tapped = keeper.save('capture', { double: 'ctrl' });
  assert.deepEqual([tapped.ok, tapped.capture.label, [...held.keys()], watched[watched.length - 1]], [true, 'Ctrl twice', [], 'ctrl']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).capture, { double: 'ctrl' });
  const again = createShortcuts({ file, globalShortcut, keys, onCapture: () => {}, mac: false });
  assert.deepEqual(again.read().capture, { double: 'ctrl' }, 'read back as a double tap');
  const linux = createShortcuts({ file, globalShortcut, keys: null, onCapture: () => {}, mac: false });
  assert.deepEqual([linux.read().capture, linux.state().taps], [off.capture, false], 'no helper: the chord');
  fs.rmSync(dir, { recursive: true, force: true });
});
