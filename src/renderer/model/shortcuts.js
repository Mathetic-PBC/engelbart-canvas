// The changeable keyboard shortcuts as a window holds them (2026-11-17; what they are: src/shared/shortcuts.cjs; where
// they are kept and registered: src/main/capture/shortcuts.cjs). Read from main once, and again whenever any window
// changes one, so a listener or a label asks for the binding in force now.
import React from 'react';
import { api } from '../api.js';
import { DEFAULTS, MAC, withDefaults, comboText } from '../../shared/shortcuts.cjs';

let state = { binds: withDefaults(null), capture: { ok: true, why: '', label: '' }, accessibility: false, helper: false, taps: MAC, loaded: false };
const listeners = new Set();
let started = false;

function take(next) {
  if (!next || !next.binds) return;
  // `taps`: main says whether a double tap is watched for here (Windows has it with its helper)
  state = { ...state, ...next, binds: withDefaults(next.binds, MAC, next.taps == null ? MAC : !!next.taps), loaded: true };
  for (const listener of listeners) listener(state);
}
function start() {
  if (started || !api || !api.shortcuts) return;
  started = true;
  api.shortcuts().then(take).catch(() => {});
  if (api.onShortcutsChanged) api.onShortcutsChanged(take);
}

/** The bindings in force now ({ capture, next, projects }); the defaults until main has answered. */
export const shortcutsNow = () => { start(); return state.binds; };
/** A binding as it is written beside what it does: "⌘J", "⌃1–9". */
export const shortcutText = (id) => comboText(shortcutsNow()[id] || DEFAULTS[id]);
/** What main said last ({ binds, capture: { ok, why, label }, accessibility, helper }), taken into a component's state. */
export const setShortcutState = take;

/** The shortcuts' state, drawn again when one changes. */
export function useShortcuts() {
  const [held, setHeld] = React.useState(state);
  React.useEffect(() => { start(); listeners.add(setHeld); setHeld(state); return () => { listeners.delete(setHeld); }; }, []);
  return held;
}
