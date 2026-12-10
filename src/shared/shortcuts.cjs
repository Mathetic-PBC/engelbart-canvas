'use strict';

// The keyboard shortcuts a person can change (Settings › Keyboard shortcuts, 2026-11-17): what each is, its default, and
// how a binding is written, compared, matched against a key press and handed to macOS. Read by the main process
// (src/main/capture/shortcuts.cjs keeps them in ~/.engelbart/shortcuts.json and registers the global one) and by the
// renderer (the Settings page, and the listeners in screens/Workspace.jsx).
//
// A binding is one of
//   { double: 'cmd' }                  a bare modifier tapped twice (quick capture only; the helper watches for it)
//   { mods: ['cmd','shift'], key: 'Space' }
//   { mods: ['ctrl'], digits: true }   a modifier with any of 1–9 (Go to a project)
// Modifiers are named cmd, ctrl, opt, shift; a key is named as it is shown ('J', 'Space', '↵', 'F5', '`').

const MODS = ['cmd', 'ctrl', 'opt', 'shift']; // the order they are written in: ⌘⌃⌥⇧, as the workspace writes them
const SYMBOL = { cmd: '⌘', ctrl: '⌃', opt: '⌥', shift: '⇧' };
const DIGITS = '1–9';

// Off the Mac (2026-12-09, Windows and Linux brought up to the Mac's 0.1.29): a binding is kept in the same words, and
// what ⌘ does on a Mac the Ctrl key does there, as the workspace's other shortcuts already do (renderer/ui/keys.js). ⌃ is
// the Ctrl key too, so ⌘J reads and works as Ctrl+J and ⌃1–9 as Ctrl+1–9; ⌥ is Alt. A binding is written in words joined
// by + ("Ctrl+Shift+Space"). Quick capture's default is a chord there, Ctrl+Shift+Space: a double tap needs a helper
// (src/main/capture/keys.cjs), which Windows has since 2026-12-09 (src/native/keys-windows.cs) and Linux does not.
const OFF_MAC = { cmd: 'Ctrl', ctrl: 'Ctrl', opt: 'Alt', shift: 'Shift' };
/** Whether the shortcuts are a Mac's: the page's platform (preload marks it on <html>), else this process's. */
function hostIsMac() {
  try { const marked = typeof document !== 'undefined' && document.documentElement && document.documentElement.dataset.platform; if (marked) return marked === 'darwin'; } catch { /* not a page */ }
  try { if (typeof process !== 'undefined' && process.platform) return process.platform === 'darwin'; } catch { /* no process */ }
  try { return /Mac/i.test(navigator.platform || ''); } catch { return true; }
}
const MAC = hostIsMac();

const ROWS = [
  { id: 'capture', group: 'Everywhere', label: 'Quick capture', hint: 'Global, works in any app. Opens the capture bar over whatever is in front.', global: true },
  { id: 'next', group: 'In Engelbart', label: 'Next agent needing attention', hint: 'What failed, then what needs you, then what finished, oldest first' },
  { id: 'projects', group: 'In Engelbart', label: 'Go to a project', hint: 'This top-level project’s level-2 projects, in the sidebar’s order', digits: true },
];
/** The defaults on a Mac or elsewhere (`mac`): only quick capture's differs. */
const defaultsFor = (mac = MAC) => ({
  capture: mac ? { double: 'cmd' } : { mods: ['cmd', 'shift'], key: 'Space' },
  next: { mods: ['cmd'], key: 'J' },
  projects: { mods: ['ctrl'], digits: true },
});
const DEFAULTS = defaultsFor();

const sortMods = (mods) => MODS.filter((m) => (mods || []).includes(m));
const isDouble = (b) => !!(b && b.double);

/** A binding as stored, or null when it is not one. */
function normalize(b) {
  if (!b || typeof b !== 'object') return null;
  if (b.double) return MODS.includes(b.double) ? { double: b.double } : null;
  const mods = sortMods(Array.isArray(b.mods) ? b.mods : []);
  if (b.digits) return mods.length ? { mods, digits: true } : null;
  const key = typeof b.key === 'string' ? b.key : '';
  if (!key || key.length > 12) return null;
  // A key alone would be taken from typing; F-keys are the exception.
  if (!mods.length && !/^F\d{1,2}$/.test(key)) return null;
  if (mods.length === 1 && mods[0] === 'shift' && !/^F\d{1,2}$/.test(key)) return null;
  return { mods, key };
}

/**
 * Every changeable shortcut: what is stored where it is a binding of the right kind, the default elsewhere. `taps`:
 * a double tap can be watched for here (the Mac's helper; Windows' since 2026-12-09, when it is there).
 */
function withDefaults(stored, mac = MAC, taps = mac) {
  const out = {}, defaults = mac === MAC ? DEFAULTS : defaultsFor(mac);
  for (const row of ROWS) {
    const b = normalize(stored && stored[row.id]);
    const fits = b && (row.digits ? !!b.digits : !b.digits) && (row.global || !b.double) && (taps || !b.double);
    out[row.id] = fits ? b : { ...defaults[row.id] };
  }
  return out;
}

/** A binding's modifiers as they are written: ['⌘', '⇧'] on a Mac, ['Ctrl', 'Shift'] elsewhere (⌘ and ⌃ both Ctrl, once). */
const modNames = (mods, mac = MAC) => (mac ? sortMods(mods).map((m) => SYMBOL[m]) : [...new Set(sortMods(mods).map((m) => OFF_MAC[m]))]);
const symbolOf = (mod, mac = MAC) => (mac ? SYMBOL[mod] : OFF_MAC[mod]);
const comboText = (b, mac = MAC) => {
  if (isDouble(b)) return mac ? SYMBOL[b.double] + SYMBOL[b.double] : `${OFF_MAC[b.double]} ${OFF_MAC[b.double]}`;
  const key = b.digits ? DIGITS : b.key;
  return mac ? modNames(b.mods, true).join('') + key : [...modNames(b.mods, false), key].join('+');
};
const comboLabel = (b, mac = MAC) => (isDouble(b) ? `${symbolOf(b.double, mac)} twice` : comboText(b, mac));
/** The keycaps of a binding, in order: ['⌘', 'J'], ['⌃', '1–9'], or ['⌘'] for a double tap (drawn with "twice" after it). */
const caps = (b, mac = MAC) => (isDouble(b) ? [symbolOf(b.double, mac)] : [...modNames(b.mods, mac), b.digits ? DIGITS : b.key]);
const same = (a, b, mac = MAC) => !!a && !!b && comboText(a, mac) === comboText(b, mac);

// What macOS and common apps already hold (the workspace's Oct 24 note), and Engelbart's own fixed keys.
const TAKEN = {
  '⌘Space': 'Spotlight', '⌥Space': 'ChatGPT', '⌃Space': 'macOS input sources', '⌘⌥Space': 'Finder search',
  '⌘Tab': 'the app switcher', '⌘Q': 'every app, to quit', '⌘W': 'every app, to close a window', '⌘⇧3': 'macOS screenshots', '⌘⇧4': 'macOS screenshots', '⌘⇧5': 'macOS screenshots',
};
const OWN = { '⌘\\': 'Show or hide the sidebar', '⌘T': 'New tab', '⌘F': 'Find' };
// The same off the Mac: what Windows and Linux desktops hold, and Engelbart's own fixed keys there.
const TAKEN_OFF_MAC = {
  'Alt+Space': 'the window menu', 'Alt+Tab': 'the app switcher', 'Alt+F4': 'every app, to close a window', 'Ctrl+Shift+Esc': 'Task Manager',
  'Ctrl+Space': 'the input method switcher', 'Ctrl+Q': 'every app, to quit', 'Ctrl+W': 'every app, to close a window',
};
const OWN_OFF_MAC = { 'Ctrl+\\': 'Show or hide the sidebar', 'Ctrl+T': 'New tab', 'Ctrl+F': 'Find' };

/** Why `b` cannot be shortcut `id` given the others (`binds`), as a sentence; '' when it can. */
function conflictFor(id, b, binds, mac = MAC, taps = mac) {
  const row = ROWS.find((r) => r.id === id), t = comboText(b, mac);
  const taken = mac ? TAKEN : TAKEN_OFF_MAC, own = mac ? OWN : OWN_OFF_MAC;
  if (!row) return 'No such shortcut.';
  if (isDouble(b) && !row.global) return 'A double tap works only for Quick capture.';
  if (isDouble(b) && !taps) return 'A double tap works only on a Mac or Windows. Choose a key with Ctrl, Alt or Shift.';
  if (mac && b.digits && sortMods(b.mods).join() === 'cmd') return '⌘1–9 already switches Stage and Terminal tabs. Choose another.';
  if (taken[t]) return `${t} is used by ${taken[t]}. Choose another.`;
  if (own[t]) return `${t} already does “${own[t]}”. Choose another.`;
  for (const other of ROWS) if (other.id !== id && binds && same(binds[other.id], b, mac)) return `${t} is already “${other.label}”. Choose another.`;
  return '';
}

const NAMED = { Enter: '↵', Tab: 'Tab', Backspace: '⌫', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backslash: '\\', Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`' };
/** The name of the key a press is of, from its `code` (and `key`, for F-keys); null for a modifier or a key with no name here. */
function keyName(press) {
  const code = String((press && press.code) || '');
  if (code === 'Space') return 'Space';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (NAMED[code]) return NAMED[code];
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^F\d{1,2}$/.test(String((press && press.key) || ''))) return press.key;
  return null;
}
/** The modifiers held in a press: a DOM KeyboardEvent (metaKey…) or Electron's before-input-event input (meta, control…). */
function modsOf(press, mac = MAC) {
  const control = press.ctrlKey || press.control;
  // Off the Mac the Ctrl key is ⌘'s (what a binding recorded there is kept as); the Windows or Super key is no modifier here.
  const held = mac
    ? { cmd: press.metaKey || press.meta, ctrl: control, opt: press.altKey || press.alt, shift: press.shiftKey || press.shift }
    : { cmd: control, ctrl: false, opt: press.altKey || press.alt, shift: press.shiftKey || press.shift, meta: press.metaKey || press.meta };
  return held.meta ? ['meta'] : MODS.filter((m) => held[m]); // a press with the Windows key held is no binding's
}
/** Whether a key press is binding `b`. For a digits binding, the digit pressed (1–9) or 0. */
function matches(press, b, mac = MAC) {
  const written = (mods) => (mac ? sortMods(mods).join() : modNames(mods, false).join());
  const pressed = modsOf(press, mac);
  if (!b || isDouble(b) || pressed[0] === 'meta' || written(b.mods) !== written(pressed)) return b && b.digits ? 0 : false;
  const name = keyName(press);
  if (b.digits) return /^[1-9]$/.test(name || '') ? Number(name) : 0;
  return name === b.key;
}

const ACCEL_MAC = { cmd: 'Command', ctrl: 'Control', opt: 'Alt', shift: 'Shift' }, ACCEL_OFF_MAC = { cmd: 'Control', ctrl: 'Control', opt: 'Alt', shift: 'Shift' };
const ACCEL_KEY = { '↵': 'Return', '⌫': 'Backspace', '↑': 'Up', '↓': 'Down', '←': 'Left', '→': 'Right' };
/** A chord as Electron's globalShortcut takes it ('Command+Shift+Space'); null for a double tap or a digits binding. */
function accelerator(b, mac = MAC) {
  if (!b || isDouble(b) || b.digits || !b.key) return null;
  const names = mac ? ACCEL_MAC : ACCEL_OFF_MAC;
  return [...new Set(sortMods(b.mods).map((m) => names[m])), ACCEL_KEY[b.key] || b.key].join('+');
}

module.exports = { MODS, SYMBOL, OFF_MAC, DIGITS, ROWS, DEFAULTS, defaultsFor, MAC, symbolOf, normalize, withDefaults, comboText, comboLabel, caps, same, conflictFor, keyName, modsOf, matches, accelerator, isDouble };
