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

const ROWS = [
  { id: 'capture', group: 'Everywhere', label: 'Quick capture', hint: 'Global, works in any app. Opens the capture bar over whatever is in front.', global: true },
  { id: 'next', group: 'In Engelbart', label: 'Next agent needing attention', hint: 'What failed, then what needs you, then what finished, oldest first' },
  { id: 'projects', group: 'In Engelbart', label: 'Go to a project', hint: 'This top-level project’s level-2 projects, in the sidebar’s order', digits: true },
];
const DEFAULTS = {
  capture: { double: 'cmd' },
  next: { mods: ['cmd'], key: 'J' },
  projects: { mods: ['ctrl'], digits: true },
};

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

/** Every changeable shortcut: what is stored where it is a binding of the right kind, the default elsewhere. */
function withDefaults(stored) {
  const out = {};
  for (const row of ROWS) {
    const b = normalize(stored && stored[row.id]);
    const fits = b && (row.digits ? !!b.digits : !b.digits) && (row.global || !b.double);
    out[row.id] = fits ? b : { ...DEFAULTS[row.id] };
  }
  return out;
}

const comboText = (b) => (isDouble(b) ? SYMBOL[b.double] + SYMBOL[b.double] : sortMods(b.mods).map((m) => SYMBOL[m]).join('') + (b.digits ? DIGITS : b.key));
const comboLabel = (b) => (isDouble(b) ? `${SYMBOL[b.double]} twice` : comboText(b));
/** The keycaps of a binding, in order: ['⌘', 'J'], ['⌃', '1–9'], or ['⌘'] for a double tap (drawn with "twice" after it). */
const caps = (b) => (isDouble(b) ? [SYMBOL[b.double]] : [...sortMods(b.mods).map((m) => SYMBOL[m]), b.digits ? DIGITS : b.key]);
const same = (a, b) => !!a && !!b && comboText(a) === comboText(b);

// What macOS and common apps already hold (the workspace's Oct 24 note), and Engelbart's own fixed keys.
const TAKEN = {
  '⌘Space': 'Spotlight', '⌥Space': 'ChatGPT', '⌃Space': 'macOS input sources', '⌘⌥Space': 'Finder search',
  '⌘Tab': 'the app switcher', '⌘Q': 'every app, to quit', '⌘W': 'every app, to close a window', '⌘⇧3': 'macOS screenshots', '⌘⇧4': 'macOS screenshots', '⌘⇧5': 'macOS screenshots',
};
const OWN = { '⌘\\': 'Show or hide the sidebar', '⌘T': 'New tab', '⌘F': 'Find' };

/** Why `b` cannot be shortcut `id` given the others (`binds`), as a sentence; '' when it can. */
function conflictFor(id, b, binds) {
  const row = ROWS.find((r) => r.id === id), t = comboText(b);
  if (!row) return 'No such shortcut.';
  if (isDouble(b) && !row.global) return 'A double tap works only for Quick capture.';
  if (b.digits && sortMods(b.mods).join() === 'cmd') return '⌘1–9 already switches Stage and Terminal tabs. Choose another.';
  if (TAKEN[t]) return `${t} is used by ${TAKEN[t]}. Choose another.`;
  if (OWN[t]) return `${t} already does “${OWN[t]}”. Choose another.`;
  for (const other of ROWS) if (other.id !== id && binds && same(binds[other.id], b)) return `${t} is already “${other.label}”. Choose another.`;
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
function modsOf(press) {
  const held = { cmd: press.metaKey || press.meta, ctrl: press.ctrlKey || press.control, opt: press.altKey || press.alt, shift: press.shiftKey || press.shift };
  return MODS.filter((m) => held[m]);
}
/** Whether a key press is binding `b`. For a digits binding, the digit pressed (1–9) or 0. */
function matches(press, b) {
  if (!b || isDouble(b) || sortMods(b.mods).join() !== modsOf(press).join()) return b && b.digits ? 0 : false;
  const name = keyName(press);
  if (b.digits) return /^[1-9]$/.test(name || '') ? Number(name) : 0;
  return name === b.key;
}

const ACCEL_MOD = { cmd: 'Command', ctrl: 'Control', opt: 'Alt', shift: 'Shift' };
const ACCEL_KEY = { '↵': 'Return', '⌫': 'Backspace', '↑': 'Up', '↓': 'Down', '←': 'Left', '→': 'Right' };
/** A chord as Electron's globalShortcut takes it ('Command+Shift+Space'); null for a double tap or a digits binding. */
function accelerator(b) {
  if (!b || isDouble(b) || b.digits || !b.key) return null;
  return [...sortMods(b.mods).map((m) => ACCEL_MOD[m]), ACCEL_KEY[b.key] || b.key].join('+');
}

module.exports = { MODS, SYMBOL, DIGITS, ROWS, DEFAULTS, normalize, withDefaults, comboText, comboLabel, caps, same, conflictFor, keyName, modsOf, matches, accelerator, isDouble };
