// Settings › Keyboard shortcuts (2026-11-17), from design/quick-capture-mockup's second screen. Hudson: "Add a Keyboard
// shortcuts section of the settings. cmd + j, ctrl + 1-9, and now [quick capture] should all be able to be changed."
//
// Each row's shortcut is a chip of keycaps. A press on it records: the next chord pressed is the shortcut (for quick
// capture a modifier tapped twice is one too), Esc cancels, and a chord that is taken says by what and keeps recording.
// A shortcut off its default has "Reset to …" beside it. Quick capture's is asked of macOS, which may refuse it: the
// banner says so and offers another.
import React from 'react';
import { api } from '../api.js';
import { Group, Row, BUTTON, text } from './SettingsRows.jsx';
import { useShortcuts, setShortcutState } from '../model/shortcuts.js';
import { ROWS, DEFAULTS, MODS, MAC, symbolOf, caps, comboLabel, same, keyName, modsOf, isDouble } from '../../shared/shortcuts.cjs';

const DOUBLE_MS = 450; // as the helper's (src/native/keys.swift)
const MOD_OF_KEY = { Meta: 'cmd', Control: 'ctrl', Alt: 'opt', Shift: 'shift' };

const CAP = { minWidth: 24, height: 24, boxSizing: 'border-box', padding: '0 7px', borderRadius: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(#fff,#f4f4f5)', border: '1px solid #00000024', boxShadow: '0 1px 0 #0000001f', ...text(12.5, '#262626', 500), lineHeight: 1 };
const CHIP = { display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 32, boxSizing: 'border-box', padding: '3px 5px', border: '1px solid transparent', borderRadius: 9, background: 'transparent', cursor: 'pointer' };
const LINK = { border: 0, background: 'transparent', padding: 0, cursor: 'pointer', ...text(12.5, '#0070f3', 500) };

/** A binding as keycaps: ⌘ J, ⌃ 1–9, or ⌘ "twice". */
export function Keycaps({ binding }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {caps(binding).map((cap, index) => <span key={index} style={CAP}>{cap}</span>)}
      {isDouble(binding) && <span style={{ marginLeft: 1, ...text(11.5, '#6f6f6f', 500) }}>twice</span>}
    </span>
  );
}

const WARN = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg>
);

/** `initial`: what api.shortcuts() gave, when it is already known (the tests' static render). */
export function ShortcutsPage({ initial = null }) {
  const live = useShortcuts();
  const state = live.loaded || !initial ? live : { ...live, ...initial };
  const { binds } = state;
  const [rec, setRec] = React.useState(null); // { id, held: [mods], error }
  const recRef = React.useRef(rec);
  recRef.current = rec;
  const tap = React.useRef({ mod: '', alone: false, last: 0, lastMod: '' });
  const tapsRef = React.useRef(MAC);
  tapsRef.current = state.taps == null ? MAC : !!state.taps;

  const stop = React.useCallback(() => { setRec(null); if (api.shortcutsRecording) api.shortcutsRecording(false).catch(() => {}); }, []);
  const start = (id) => {
    tap.current = { mod: '', alone: false, last: 0, lastMod: '' };
    setRec({ id, held: [], error: '' });
    if (api.shortcutsRecording) api.shortcutsRecording(true).catch(() => {});
  };
  const save = React.useCallback(async (id, binding) => {
    let out;
    try { out = await api.saveShortcut(id, binding); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    if (out && out.binds) setShortcutState(out);
    if (out && out.ok) stop(); else setRec((held) => (held && held.id === id ? { ...held, held: [], error: (out && out.error) || 'That shortcut cannot be used.' } : held));
  }, [stop]);
  const reset = async (id) => { try { const out = await api.resetShortcut(id); if (out && out.binds) setShortcutState(out); } catch { /* stays as it was */ } };

  // While a row records, every key is its own: taken before the window's Escape and the workspace's shortcuts see it.
  React.useEffect(() => {
    if (!rec) return undefined;
    const id = rec.id, row = ROWS.find((candidate) => candidate.id === id);
    const down = (event) => {
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      const mod = MOD_OF_KEY[event.key];
      if (mod) {
        const held = modsOf(event);
        tap.current = { ...tap.current, mod, alone: held.length === 1 };
        if (!tap.current.alone) tap.current.last = 0;
        setRec((now) => (now ? { ...now, held, error: now.error } : now));
        return;
      }
      tap.current.alone = false; tap.current.last = 0;
      if (event.key === 'Escape' && !modsOf(event).length) { stop(); return; }
      const name = keyName(event), mods = modsOf(event);
      if (!name) return;
      // off the Mac the Windows (Super) key is no shortcut's (shared/shortcuts.cjs modsOf)
      if (mods[0] === 'meta') { setRec((now) => (now ? { ...now, error: 'The Windows or Super key cannot be part of a shortcut. Use Ctrl or Alt.' } : now)); return; }
      if (row.digits) {
        if (!/^[1-9]$/.test(name) || !mods.length) { setRec((now) => (now ? { ...now, error: 'Press a modifier with any number.' } : now)); return; }
        void save(id, { mods, digits: true });
        return;
      }
      void save(id, { mods, key: name });
    };
    const up = (event) => {
      event.preventDefault(); event.stopPropagation();
      const mod = MOD_OF_KEY[event.key], held = modsOf(event);
      setRec((now) => (now ? { ...now, held } : now));
      const t = tap.current;
      if (!mod || mod !== t.mod || !t.alone) { t.alone = false; return; }
      t.alone = false;
      const at = performance.now();
      // The same modifier pressed and released twice inside DOUBLE_MS, alone each time: a double tap.
      // (a helper watches for it: the Mac's, Windows'; where there is none, Linux, a double tap is not taken)
      if (tapsRef.current && t.last && t.lastMod === mod && at - t.last < DOUBLE_MS) { t.last = 0; void save(id, { double: mod }); return; }
      t.last = at; t.lastMod = mod;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); };
  }, [rec && rec.id, save, stop]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the page while recording gives quick capture its shortcut back.
  React.useEffect(() => () => { if (recRef.current && api.shortcutsRecording) api.shortcutsRecording(false).catch(() => {}); }, []);

  const groups = [];
  for (const row of ROWS) { const last = groups[groups.length - 1]; if (last && last.title === row.group) last.rows.push(row); else groups.push({ title: row.group, rows: [row] }); }
  const failed = state.loaded && !state.capture.ok && state.capture.why !== 'off';
  const label = comboLabel(binds.capture);

  return (
    <div data-shortcuts-page="1" data-shortcut-recording={rec ? '1' : undefined}>
      <div style={{ marginTop: 6, ...text(13, '#6f6f6f') }}>Click a shortcut to change it. Esc cancels.</div>
      {failed && (
        <div role="alert" data-shortcut-banner="1" style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '18px -16px 0', padding: '10px 14px', border: '1px solid #e7002233', borderRadius: 10, background: '#e7002212', ...text(13, '#171717') }}>
          <span style={{ color: '#e70022', display: 'flex' }}>{WARN}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            {state.capture.why === 'helper'
              ? <><b style={{ fontWeight: 600 }}>Engelbart can’t watch for {label} on this {MAC ? 'Mac' : 'computer'}.</b> Pick a shortcut with a key.</>
              : <><b style={{ fontWeight: 600 }}>Engelbart couldn’t register {label}.</b> Another app may be using it. Pick another shortcut.</>}
          </div>
          <button type="button" className="hov-bd2" data-shortcut-pick="1" onClick={() => start('capture')} style={BUTTON}>Pick another</button>
        </div>
      )}
      {groups.map((group) => (
        <Group key={group.title} title={group.title} note={<span style={text(12.5, '#8f8f8f')}>{group.title === 'Everywhere' ? 'works in any app' : 'while its window is in front'}</span>}>
          {group.rows.map((row) => {
            const binding = binds[row.id], on = !!rec && rec.id === row.id, changed = !same(binding, (state.defaults || DEFAULTS)[row.id]);
            const live = on && rec.held.length ? MODS.filter((mod) => rec.held.includes(mod)).map((mod) => symbolOf(mod)) : null;
            const prompt = row.digits ? 'Press a modifier with any number…' : row.global ? (MAC ? 'Press a shortcut, or tap ⌘ twice…' : tapsRef.current ? 'Press a shortcut, or tap Ctrl twice…' : 'Press a shortcut…') : 'Press new shortcut…';
            return (
              <Row key={row.id} label={row.label} hint={row.hint} data-shortcut-row={row.id}
                detail={on && rec.error ? <div role="alert" data-shortcut-error="1" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, ...text(12.5, '#e70022') }}>{rec.error}</div> : null}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flex: 'none' }}>
                  <button type="button" className={on ? undefined : 'hov-wash'} data-shortcut-chip={row.id} aria-label={`${row.label} shortcut: ${comboLabel(binding)}. Click to change.`}
                    onClick={() => (on ? stop() : start(row.id))}
                    style={{ ...CHIP, ...(on ? { padding: '3px 10px', background: '#fff', boxShadow: `0 0 0 1.5px ${rec.error ? '#e70022' : '#0070f3'}, 0 0 0 5px ${rec.error ? '#e7002214' : '#0070f31f'}` } : {}) }}>
                    {on
                      ? (live ? <span style={{ display: 'inline-flex', gap: 4 }}>{live.map((cap) => <span key={cap} style={CAP}>{cap}</span>)}</span> : <span style={text(12.5, rec.error ? '#e70022' : '#0070f3', 500)}>{prompt}</span>)
                      : <Keycaps binding={binding} />}
                  </button>
                  {changed && !on && <button type="button" data-shortcut-reset={row.id} onClick={() => reset(row.id)} style={LINK}>Reset to {comboLabel((state.defaults || DEFAULTS)[row.id])}</button>}
                </div>
              </Row>
            );
          })}
          {group.title === 'Everywhere' && state.helper ? (
            <Row key="front" label="What is in front" hint={MAC ? 'A capture notes the page, window and selected text it was written over, and ⌘S saves that page. macOS asks for Accessibility.' : 'A capture notes the page, window and selected text it was written over, and Ctrl+S saves that page.'} data-shortcut-row="front">
              {state.accessibility
                ? <span style={text(13, '#14894a', 500)}>Allowed</span>
                : <button type="button" className="hov-bd2" data-shortcut-allow="1" onClick={() => { if (api.allowFront) api.allowFront().catch(() => {}); }} style={BUTTON}>Allow…</button>}
            </Row>
          ) : null}
        </Group>
      ))}
      <div style={{ marginTop: 18, ...text(12.5, '#8f8f8f') }}>{MAC ? '⌘1–9 switches Stage and Terminal tabs and ⌘\\ shows or hides the sidebar' : 'Ctrl+\\ shows or hides the sidebar'}; {MAC ? 'they aren’t' : 'it isn’t'} changeable yet.</div>
    </div>
  );
}
