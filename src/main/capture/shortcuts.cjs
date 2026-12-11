'use strict';

// The changeable shortcuts, kept and registered (2026-11-17; what they are: src/shared/shortcuts.cjs). They are kept in
// ~/.engelbart/shortcuts.json, a file of their own as model-choices.json is (config.json takes only the keys it knows),
// holding only what differs from the defaults.
//
// Quick capture's is the one macOS is asked for. A chord goes to Electron's globalShortcut, which says no when another
// app holds it. A double tap (⌘ twice, the default) cannot be registered that way: the helper watches for it
// (./keys.cjs), and where there is no helper it cannot be watched at all. `status()` says which of those happened, for
// Settings' banner ("Engelbart couldn't register …").

const fs = require('node:fs');
const path = require('node:path');
const { ROWS, DEFAULTS, withDefaults, normalize, same, conflictFor, accelerator, isDouble, comboLabel } = require('../../shared/shortcuts.cjs');

const SHORTCUTS_FILE = 'shortcuts.json';

function readStored(file) {
  try { const held = JSON.parse(fs.readFileSync(file, 'utf8')); return held && typeof held === 'object' ? held : {}; } catch { return {}; }
}
function writeStored(file, binds) {
  const changed = {};
  for (const row of ROWS) if (!same(binds[row.id], DEFAULTS[row.id])) changed[row.id] = binds[row.id];
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify({ about: 'Keyboard shortcuts changed in Settings; a shortcut not listed is at its default.', ...changed }, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * `file`: shortcuts.json. `globalShortcut`: Electron's. `keys`: the helper (./keys.cjs), or null. `onCapture(front)`:
 * quick capture's shortcut was pressed (`front` given when the helper saw it). `changed(state)`: told after every change.
 */
function createShortcuts({ file, globalShortcut, keys = null, onCapture, changed = () => {}, enabled = true, captureDefault = null }) {
  // `captureDefault`: quick capture's shortcut where the file sets none, in place of ⌘ twice (a window on a copy of the
  // data, scripts/dev-copy.sh, beside the real app: both would open their bar on the same ⌘⌘, 2026-11-30).
  const stored = readStored(file);
  let binds = withDefaults(captureDefault && !stored.capture ? { ...stored, capture: captureDefault } : stored);
  let registered = null; // the accelerator held now
  let capture = { ok: false, why: 'off' };

  function apply() {
    if (registered) { try { globalShortcut.unregister(registered); } catch { /* not held */ } registered = null; }
    if (!enabled) { capture = { ok: false, why: 'off' }; if (keys) keys.watch(''); return capture; }
    const bind = binds.capture;
    if (isDouble(bind)) {
      capture = keys && keys.available && keys.watch(bind.double) ? { ok: true, why: '' } : { ok: false, why: 'helper' };
      return capture;
    }
    if (keys) keys.watch('');
    const accel = accelerator(bind);
    let ok = false;
    try { ok = !!accel && globalShortcut.register(accel, () => onCapture(null)); } catch { ok = false; }
    if (ok) registered = accel;
    capture = ok ? { ok: true, why: '' } : { ok: false, why: 'taken' };
    return capture;
  }

  const state = () => ({ binds, defaults: DEFAULTS, capture: { ...capture, label: comboLabel(binds.capture) }, accessibility: !!(keys && keys.trusted), helper: !!(keys && keys.available) });

  return {
    read: () => binds,
    state,
    apply,
    /** Sets shortcut `id`. → { ok, error?, ...state } */
    save(id, binding) {
      const row = ROWS.find((r) => r.id === id), next = normalize(binding);
      if (!row) return { ok: false, error: 'No such shortcut.', ...state() };
      if (!next || (row.digits ? !next.digits : !!next.digits)) return { ok: false, error: row.digits ? 'Press a modifier with a number.' : 'Press a modifier with a key.', ...state() };
      const clash = conflictFor(id, next, binds);
      if (clash) return { ok: false, error: clash, ...state() };
      binds = { ...binds, [id]: next };
      writeStored(file, binds);
      if (id === 'capture') apply();
      const out = state();
      changed(out);
      return { ok: true, ...out };
    },
    reset(id) {
      if (!DEFAULTS[id]) return { ok: false, error: 'No such shortcut.', ...state() };
      binds = { ...binds, [id]: { ...DEFAULTS[id] } };
      writeStored(file, binds);
      if (id === 'capture') apply();
      const out = state();
      changed(out);
      return { ok: true, ...out };
    },
    stop() {
      if (registered) { try { globalShortcut.unregister(registered); } catch { /* not held */ } registered = null; }
      if (keys) keys.watch('');
    },
  };
}

module.exports = { createShortcuts, SHORTCUTS_FILE };
