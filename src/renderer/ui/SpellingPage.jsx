// Settings › Spelling (2026-12-07, Hudson: "add a setting for spellcheck in settings to toggle on and off and spell check
// should also have an accept all feature or wtv. but it shoud only apply to whatevr note i currently have open when i
// toggle it on/off"). The page is the note in front's (model/spelling.js frontNote: the pane last clicked), named in its
// heading: its switch turns spellcheck on or off for that note alone, and Accept all puts every underlined word's best
// guess in, in one edit of the note (⌘Z there takes it back), listing what it changed.
import React from 'react';
import { Group, Row, BUTTON, SWITCH, KNOB, text } from './SettingsRows.jsx';
import { frontNote, spellOn, setSpellOn, subscribeSpelling, spellingVersion } from '../model/spelling.js';

export function SpellingPage() {
  const [note] = React.useState(() => frontNote()); // asked once: the window opens over the note
  React.useSyncExternalStore(subscribeSpelling, spellingVersion);
  const on = !!note && spellOn(note.key);
  const [slips, setSlips] = React.useState(null); // the underlined words, null while they are read
  const [done, setDone] = React.useState(null); // what Accept all changed: [{ word, guess }]
  const [busy, setBusy] = React.useState(false);
  const editor = React.useCallback(() => (note && note.editor ? note.editor() : null), [note]);
  React.useEffect(() => {
    setSlips(null);
    if (!on) return undefined;
    let live = true;
    // After the note has drawn itself with spellcheck on (its links, mentions and code marked not to be checked).
    const wait = setTimeout(async () => {
      const ed = editor();
      const found = ed && ed.spellingSlips ? await ed.spellingSlips() : [];
      if (live) setSlips(found);
    }, 60);
    return () => { live = false; clearTimeout(wait); };
  }, [on, done, editor]);
  const flip = () => { if (!note) return; setDone(null); setSpellOn(note.key, !on); };
  const accept = async () => {
    const ed = editor();
    if (!ed || !ed.acceptAllSpelling || busy) return;
    setBusy(true);
    try { setDone(await ed.acceptAllSpelling()); } finally { setBusy(false); }
  };
  const fixable = slips ? slips.filter((slip) => slip.guess) : null;
  const label = busy || !fixable ? 'Checking…' : fixable.length ? `Accept all ${fixable.length}` : 'Nothing to fix';
  return (
    <div data-spelling="1">
      {/* One row, its Accept all beside the switch: no line drawn between rows (Hudson, 2026-10-14). */}
      <Group title={note ? note.title : 'No note open'}>
        <Row key="on" label="Spellcheck"
          detail={on && done && done.length ? <div data-spelling-done="1" style={{ marginTop: 3, ...text(12.5, '#8f8f8f') }}>{done.map((d) => `${d.word} → ${d.guess}`).join(', ')}</div> : null}>
          {on && (
            <button type="button" data-spelling-accept="1" disabled={busy || !fixable || !fixable.length} onClick={accept} title="Accept all"
              style={{ ...BUTTON, marginRight: 6, opacity: busy || !fixable || !fixable.length ? 0.5 : 1, cursor: busy || !fixable || !fixable.length ? 'default' : 'pointer' }}>{label}</button>
          )}
          <button type="button" role="switch" aria-checked={on} aria-label="Spellcheck" data-spelling-on={on ? '1' : '0'} disabled={!note} onClick={flip}
            style={{ ...SWITCH, background: on ? '#171717' : '#d4d4d4', opacity: note ? 1 : 0.45, cursor: note ? 'pointer' : 'default' }}>
            <span aria-hidden="true" style={{ ...KNOB, transform: on ? 'translateX(14px)' : 'none' }} />
          </button>
        </Row>
      </Group>
    </div>
  );
}
