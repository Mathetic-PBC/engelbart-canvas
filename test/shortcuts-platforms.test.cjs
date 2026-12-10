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
