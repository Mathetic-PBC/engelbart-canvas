import React from 'react';
import { createRoot } from 'react-dom/client';
import '../tokens/typography.css';
import '@fontsource/caveat/500.css';
import 'katex/dist/katex.min.css';
import '../wave.css'; // .eb-wave, the document's text at work (this page has no styles.css)
import { inlineHtml, noteInkHtml } from '../model/doc.js';
import { citationNumbers, citationSources, citationSourcesHtml, openCitationRun, CITE_CSS } from '../model/cite.js';
import { noteQuestion, noteAsk, asksAt, askedByNote, runningLabel } from '../pdf/canvas.js';
import { NOTE_INK, NOTE_TYPE, ANSWER_FONT, ANSWER_INK, QUESTION_INK, ERROR_INK, ANSWER_GAP, CARD_GROUND, cardCss, styleOf } from '../pdf/card-look.js';
import { WAVE_SPAN, keepWaves } from '../ui/wave.js';
import { CARD_SHADE } from '../../shared/selection-card.cjs';

// The card beside a selected box on a web page (MATH-70 build 2, 2026-10-07): its own small view, one per window, which
// main places beside the box and moves with it (src/main/browser/views.cjs `card`). The one component Hudson will replace:
// everything it needs comes through window.boxCardAPI (src/main/browser/box-card-preload.cjs). It looks as the pdf's card
// does (2026-10-17, David: "exactly like the annotation card on PDFs"), from the same values (src/renderer/pdf/card-look.js,
// imported, never copied): the Caveat note, the answers' type and inks, room rather than a rule between the note and each
// answer, the buttons and the answer's paragraphs. What Bart is doing while he answers waves as the document's text at
// work does (2026-10-17, David: no spinner; ../ui/wave.js, ../wave.css). The pdf's card has no box of its own, only handwriting on
// the paper's white; over a web page this one is given that white (CARD_GROUND) and no edge, corners or shadow. ASK_W wide,
// with the trash.
// The note is saved on the box's mark as it is typed; Enter in a note that starts with @bart asks (Shift+Enter is a new
// line), and the answer comes in under it. Keys typed here are the card's: Backspace never removes the box.
// A selection's card (2026-10-18, David) is gone (Hudson, 2026-11-11: "having the white box overlapping text … is
// annoying"): a web page's notes are drawn in the page itself (src/main/browser/page-preload.cjs). This view is now also
// the popup a click on an answer's line in such a note opens (mode 'thread', ThreadCard below): the whole exchange,
// centred over the page, its answers in the note's own type ("i hate that @bart and bart response is in a standard font");
// Sources always shown, Continue in project, Copy and Delete only while the pointer is on that answer; what Bart is doing
// in the wave, never a spinner. A box's card keeps its look; its note and answers take its mark's type too (`type`).

const api = window.boxCardAPI;

const NOTE_LOOK = styleOf(NOTE_TYPE);
const ANSWER_LOOK = { ...styleOf(ANSWER_FONT), color: ANSWER_INK };
/** How a mark's words look (main's `type`, 2026-11-11: its style's note and answer type on the card's white), else as
 *  they always were: the note's Caveat, the answers' sans. → { note, answer, soft } as React style objects. */
function looksOf(type) {
  const t = type && typeof type === 'object' ? type : null;
  return {
    note: t && t.note ? { padding: '0 6px', ...styleOf(t.note) } : NOTE_LOOK,
    answer: t && t.answer ? styleOf(t.answer) : ANSWER_LOOK,
    soft: t && t.soft ? styleOf(t.soft) : { ...ANSWER_LOOK, color: QUESTION_INK },
  };
}
const ASK_W = 320;
// A card with no answers is only as wide as its note (David, 2026-10-07: "make the text box smaller"), from MIN_W to ASK_W:
// its longest line, measured in the note's ink, and the field's padding and edge.
const MIN_W = 140;
const NOTE_ROOM = 12 + 2 + 6;
const PLACEHOLDER = 'Write a note or ask @bart'; // one line: the card is as wide as it (MIN_W..ASK_W), see noteWidth
const GRIP = { height: 12, position: 'relative' }; // the trash's row (the pdf's card has no grip bar since 2026-10-16)
const TRASH = { position: 'absolute', top: 1, right: 3, width: 18, height: 18, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5, border: 0, background: 'rgba(255,255,255,.97)', color: '#8f8f8f', cursor: 'pointer' };
const GAP = styleOf(ANSWER_GAP); // between the note and an answer, and between two answers
const WAVE = styleOf(WAVE_SPAN);
const ANSWER_MAX = 320; // an answer scrolls inside past this many pixels

const CSS = `
*{box-sizing:border-box}
html,body,#root{margin:0;background:transparent;color:${ANSWER_INK};${ANSWER_FONT};overflow:hidden}
${cardCss('[data-card]')}
[data-card] [data-trash]:hover{background:#f2f2f2;color:#171717}
[data-card] textarea::placeholder{color:#b5b5b5}
`;

const TRASH_SVG = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" /></svg>
);

// An answer as the pdf's box draws it: a paragraph a line, bold, italic, code and links, a list's or a heading's mark
// taken off should one come anyway (PaperView answerParas).
// Chat's citations are its circles (../model/cite.js), numbered over the whole answer, each its card as its tooltip.
function answerParas(text) {
  const cites = citationNumbers(String(text || '')), opts = cites.size ? { cites, citeFocus: true, citeTitle: true } : undefined;
  return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const item = line.match(/^[-*] (.*)$/), head = line.match(/^#{1,6} (.*)$/);
    return item ? `• ${inlineHtml(item[1], opts)}` : head ? `<strong>${inlineHtml(head[1], opts)}</strong>` : inlineHtml(line, opts);
  });
}
// and its sources under it (../model/cite.js citationSources), always shown; room above them, never a rule (2026-11-11:
// no horizontal dividers)
const answerHtml = (text) => {
  const sources = citationSources(String(text || ''));
  return answerParas(text).map((inside) => `<p>${inside}</p>`).join('') + (sources.length ? `<div data-cite-sources="1" style="margin-top:10px;font:12px/1.5 var(--font-sans)">${citationSourcesHtml(sources)}</div>` : '');
};
// A link in an answer never takes the card's page anywhere (main refuses it too): a citation's circle, a number or a
// name in its Sources, or a plain link is handed to main, and the window's Stage opens it in a tab of its own, as a link
// in a pdf note's popup opens (2026-11-30, Hudson: "the hyperlkinks when i open up abrt whn annotating a document dont
// work"; it was only refused here, so a click did nothing). A folded run's "…" opens the run.
const openLink = (event) => {
  if (openCitationRun(event.target)) { event.preventDefault(); return; }
  const link = event.target.closest && event.target.closest('a[href]');
  if (!link) return;
  event.preventDefault();
  api.openLink(link.getAttribute('href'));
};

/** The card's width: ASK_W once it has answers or one is coming, else as wide as the note's longest line `noteW` (its
 *  ink, measured) and the field's room, from MIN_W to ASK_W. */
function noteWidth(noteW, answered) {
  return answered ? ASK_W : Math.min(ASK_W, Math.max(MIN_W, Math.ceil(Number(noteW) || 0) + NOTE_ROOM));
}

/** The field as tall as its lines at the width it has now: its height let go first, so what it had cannot hold it up. */
function fitField(ta) {
  if (!ta) return;
  ta.style.height = '0px';
  ta.style.height = `${ta.scrollHeight}px`;
}

/** The note: a field in the note's ink, a leading @bart drawn as the document's blue label under its transparent text.
 *  Its height follows its lines, and how many lines it has is its text at its width: so it is fitted again when either
 *  changes (`width`, the card's; `refit`, a font loaded). The card's width follows the note too, and is set after this
 *  field has been fitted to the text (BoxCard measures it in its own layout effect, which runs after this one): fitted on
 *  the text alone, a keystroke that widened the card left the field as tall as it was at the narrower width, where its
 *  last word had wrapped, a line too tall until the next keystroke (2026-10-17). Both passes come before the card is
 *  painted, so it is never seen at the wrong height. `look`: its type (looksOf). */
function Note({ value, onChange, onKeyDown, fieldRef, width, refit, look = NOTE_LOOK }) {
  const inked = noteQuestion(value) != null;
  React.useLayoutEffect(() => fitField(fieldRef.current), [value, width, refit, fieldRef]);
  const field = { ...look, display: 'block', width: '100%', margin: 0, border: 0, background: 'transparent', resize: 'none', overflow: 'hidden', outline: 'none', ...(inked ? { position: 'relative', color: 'transparent', caretColor: look.color || NOTE_INK } : {}) };
  return (
    <div style={{ flex: 'none', paddingBottom: 4, position: 'relative' }}>
      {inked && <div aria-hidden="true" style={{ ...look, position: 'absolute', inset: 0, margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', overflow: 'hidden', pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: noteInkHtml(value) }} />}
      <textarea ref={fieldRef} rows={1} value={value} placeholder={PLACEHOLDER} spellCheck={false} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} style={field} />
    </div>
  );
}

/** A finished answer: its question in grey when it is not what the note asks now, then the answer, in the mark's type
 *  (`looks`). The model that wrote it (ask.meta) is kept but not shown (MATH-70 build 3). */
function Answer({ ask, note, divided, looks = looksOf(null) }) {
  const asked = askedByNote(ask.question, note) ? '' : String(ask.question || '');
  return (
    <div data-ask={ask.id} style={{ ...(divided ? GAP : {}), flex: 'none', display: 'flex', flexDirection: 'column', ...looks.answer }}>
      {asked && <div title={asked} style={{ flex: 'none', padding: '0 6px 6px', ...looks.soft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{asked}</div>}
      <div data-ask-body="1" onClick={openLink} style={{ flex: 'none', maxHeight: ANSWER_MAX, overflow: 'auto', padding: '0 6px 2px', overflowWrap: 'anywhere' }} dangerouslySetInnerHTML={{ __html: answerHtml(ask.answer) }} />
    </div>
  );
}

/** An answer being written: what Bart is doing, in the wave, and Stop, then the answer as it comes; a failure says why, with ×. */
function Running({ run, note, divided, looks = looksOf(null), max = ANSWER_MAX }) {
  const failed = run.error != null;
  const lines = !failed && run.activity === 'Writing' && Array.isArray(run.lines) ? run.lines : [];
  const asked = askedByNote(run.question, note) ? '' : String(run.question || '');
  return (
    <div data-ask-run={run.askId} style={{ ...(divided ? GAP : {}), flex: 'none', display: 'flex', flexDirection: 'column', ...looks.answer }}>
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, padding: '0 0 4px 6px' }}>
        {failed ? <span style={{ flex: 1, minWidth: 0, color: looks.answer.color || ANSWER_INK }}>Bart · No answer</span>
          : <span style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}><span className="eb-wave" style={WAVE}>{runningLabel(run)}</span></span>}
        <button type="button" aria-label={failed ? 'Close' : 'Stop'} onClick={() => api.stop(run.askId)}>{failed ? '×' : 'Stop'}</button>
      </div>
      {asked && <div title={asked} style={{ flex: 'none', padding: '0 6px 6px', ...looks.soft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{asked}</div>}
      {failed && <div style={{ flex: 'none', padding: '0 6px 8px', color: ERROR_INK, overflowWrap: 'anywhere' }}>{run.error || 'The run failed.'}</div>}
      {lines.length > 0 && <div data-run-body="1" onClick={openLink} style={{ flex: 'none', maxHeight: max, overflow: 'auto', padding: '0 6px 8px', ...looks.soft, overflowWrap: 'anywhere' }} dangerouslySetInnerHTML={{ __html: answerHtml(lines.join('\n')) }} />}
    </div>
  );
}

const NOTE_SAVE_MS = 300;

/** A box's card: its note saved as it is typed, Enter in an @bart note asks; `msg`, what main last said. */
function BoxCard({ msg }) {
  const [state, setState] = React.useState(null); // { mark: { id, note, asks }, running, type }
  const [note, setNote] = React.useState('');
  const [noteW, setNoteW] = React.useState(0);
  const [fonts, setFonts] = React.useState(0); // a font loaded: the note measured again (Caveat may come after the first draw)
  const field = React.useRef(null), mirror = React.useRef(null), shown = React.useRef(null), timer = React.useRef(0), unsaved = React.useRef(null);

  const flush = React.useCallback(() => {
    clearTimeout(timer.current);
    timer.current = 0;
    if (unsaved.current != null) { api.note(unsaved.current); unsaved.current = null; }
  }, []);
  React.useEffect(() => {
    const next = msg;
    if (!next || !next.mark) return;
    if (document.activeElement === field.current && !document.hasFocus()) field.current.blur();
    // another box: its note, whatever was typed for the last one saved first; the same box: the kept note, unless
    // this one is being typed in
    if (shown.current !== next.mark.id) { flush(); shown.current = next.mark.id; setNote(next.mark.note || ''); }
    else if (document.activeElement !== field.current && unsaved.current == null) setNote(next.mark.note || '');
    setState(next);
  }, [msg, flush]);
  React.useEffect(() => () => flush(), [flush]);
  React.useEffect(() => {
    const off = () => flush();
    window.addEventListener('blur', off);
    return () => window.removeEventListener('blur', off);
  }, [flush]);
  React.useEffect(() => {
    const set = document.fonts;
    if (!set || typeof set.addEventListener !== 'function') return undefined;
    const again = () => setFonts((n) => n + 1);
    set.addEventListener('loadingdone', again);
    return () => set.removeEventListener('loadingdone', again);
  }, []);
  const looks = looksOf(state && state.type);
  // the note's longest line (the placeholder's while it is empty), for the card's width; the field is fitted again at it
  React.useLayoutEffect(() => {
    const el = mirror.current;
    if (!el) return;
    el.textContent = note || PLACEHOLDER;
    setNoteW(el.getBoundingClientRect().width);
  }, [note, fonts, state && state.type && state.type.note]);

  const change = (value) => {
    setNote(value);
    unsaved.current = value;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, NOTE_SAVE_MS);
  };
  const key = (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    const question = asksAt(event.currentTarget.value, event.currentTarget.selectionStart) ? noteQuestion(event.currentTarget.value) : null;
    if (question == null) return;
    event.preventDefault();
    if (!question) return;
    flush();
    api.ask(question);
  };

  const asks = state && state.mark ? state.mark.asks || [] : [];
  const running = state && Array.isArray(state.running) ? state.running : [];
  const width = noteWidth(noteW, asks.length > 0 || running.length > 0);
  return (
    <div style={{ padding: 8, width: width + 16 }}>
      <span ref={mirror} aria-hidden="true" style={{ ...looks.note, padding: 0, position: 'absolute', left: -9999, top: 0, visibility: 'hidden', whiteSpace: 'pre' }} />
      <div data-card="1" style={{ width, display: 'flex', flexDirection: 'column', background: CARD_GROUND, paddingBottom: 4 }}>
        <div style={GRIP}>
          <button type="button" data-trash="1" title="Remove box" aria-label="Remove box" onMouseDown={(event) => event.preventDefault()} onClick={() => api.remove()} style={TRASH}>{TRASH_SVG}</button>
        </div>
        <Note value={note} onChange={change} onKeyDown={key} fieldRef={field} width={width} refit={fonts} look={looks.note} />
        {/* the note is first: every answer comes with room above it */}
        {asks.map((ask, i) => <Answer key={ask.id || `ask-${i}`} ask={ask} note={note} looks={looks} divided />)}
        {running.map((run) => <Running key={run.askId} run={run} note={note} looks={looks} divided />)}
      </div>
    </div>
  );
}

// A note's exchange in a popup over its page (2026-11-11, Hudson: "similar to how bart chats fold up in main canvas … the
// same should happen for the note and then clicking should open a popup modal thing instead of showing inline"): a white
// card with rounded corners, a hairline edge and a soft shadow, THREAD_W wide (narrower on a narrow page), in the view's
// CARD_SHADE of room. The passage it is on in grey, then the note in its own type (a leading @bart in blue), each answer in
// the note's type with its Sources always under it, and Continue in project, Copy and Delete only while the pointer is
// on that answer (THREAD_CSS); an answer being written says what Bart is doing in the wave, with Stop. No rule anywhere.
// The answer clicked is scrolled into view. × or Escape (main's) closes it, and so does a click anywhere else.
const THREAD_W = 560;
const THREAD_CSS = `
[data-thread] [data-acts]{opacity:0;transition:opacity .12s}
[data-thread] [data-thread-ask]:hover [data-acts],[data-thread] [data-acts]:focus-within{opacity:1}
[data-thread] [data-close]{border:0;background:transparent;width:24px;height:24px;padding:0;border-radius:6px;color:#8f8f8f;cursor:pointer;font:18px/1 var(--font-sans)}
[data-thread] [data-close]:hover{background:#f2f2f2;color:#171717}
${cardCss('[data-thread]')}
`;

/** The note at the popup's top, as the page draws it: a leading @bart in blue in the note's own type (not the document's
 *  sans label), the rest in its ink. */
function ThreadNote({ note, look }) {
  const ask = noteAsk(note); // anywhere in the note since 2026-11-15
  return (
    <div data-thread-note="1" style={{ flex: 'none', ...look, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' }}>
      {ask ? <>{ask.before ? shownMentions(ask.before) : null}<span style={{ color: '#0070f3' }}>{ask.token}</span>{shownMentions(String(note).slice(ask.end))}</> : shownMentions(note)}
    </div>
  );
}

/** One answer in the popup: its question in grey when the note does not ask it now, the answer, its sources, and the
 *  actions shown on hover. */
function ThreadAnswer({ ask, note, looks, continueIn }) {
  const asked = askedByNote(ask.question, note) ? '' : shownMentions(ask.question);
  const [said, setSaid] = React.useState(null);
  const say = (what) => { setSaid(what); setTimeout(() => setSaid(null), 1400); };
  return (
    <div data-thread-ask={ask.id} style={{ ...GAP, flex: 'none', display: 'flex', flexDirection: 'column', ...looks.answer }}>
      {asked && <div style={{ flex: 'none', padding: '0 6px 6px', ...looks.soft, overflowWrap: 'anywhere' }}>{asked}</div>}
      <div data-ask-body="1" onClick={openLink} style={{ flex: 'none', padding: '0 6px 2px', overflowWrap: 'anywhere' }} dangerouslySetInnerHTML={{ __html: answerHtml(ask.answer) }} />
      <div data-acts="1" style={{ flex: 'none', display: 'flex', flexWrap: 'wrap', gap: 2, padding: '2px 0 0' }}>
        <button type="button" data-act="continue" onClick={() => { api.continueAsk(ask.id); say('continue'); }}>{said === 'continue' ? 'Added' : continueIn === 'note' ? 'Continue in note' : 'Continue in project'}</button>
        <button type="button" data-act="copy" onClick={() => { api.copy(ask.answer || ''); say('copy'); }}>{said === 'copy' ? 'Copied' : 'Copy'}</button>
        <button type="button" data-act="delete" onClick={() => api.deleteAsk(ask.id)}>Delete</button>
      </div>
    </div>
  );
}

/**
 * The popup's field, as the document's reply field is drawn (DocEditor fieldBox; Hudson, 2026-11-11: "make the bart send
 * bar look similar to middle canvas like w blue arrow"): on the cards' grey with no outline, a blue @bart, the words in
 * the note's own type, and a round send at its lower right that is blue once something is typed. Enter sends.
 * `@` opens the library's rows for what is typed after it (main finds them, api.mention), above the field, as a
 * document's menu: ↑ ↓ move, Enter or Tab picks (never sends), Escape closes it. A pick writes the mention as a document does.
 */
const MENTION_SHOWN = /@\[([^\]\n]+)\]\(lib:[\w-]+(?::[^)\s]+)?\)/g;
/** Text with each library mention as its name (`@Name`), for the popup's question lines. */
const shownMentions = (text) => String(text == null ? '' : text).replace(MENTION_SHOWN, '@$1');
const mentionQuery = (text, caret) => { const m = String(text || '').slice(0, caret).match(/@([^\s@[\]]{0,30})$/); return m ? { query: m[1], start: caret - m[0].length } : null; };
const mentionToken = (name, id) => `@[${String(name || '').replace(/[[\]\n]/g, '').trim() || 'Untitled'}](lib:${id})`;

function ThreadField({ look }) {
  const field = React.useRef(null);
  const [typed, setTyped] = React.useState(false);
  const [menu, setMenu] = React.useState(null); // { start, rows, idx }
  const seq = React.useRef(0);
  const send = () => {
    const el = field.current, q = el ? el.value.trim() : '';
    if (!q) return;
    el.value = ''; el.style.height = 'auto'; setTyped(false); setMenu(null);
    api.ask(q);
  };
  const look4 = () => {
    const el = field.current, at = el ? mentionQuery(el.value, el.selectionStart) : null;
    if (!at || typeof api.mention !== 'function') { seq.current += 1; setMenu(null); return; }
    const mine = (seq.current += 1);
    Promise.resolve(api.mention(at.query)).catch(() => []).then((rows) => {
      if (seq.current !== mine) return;
      const list = (Array.isArray(rows) ? rows : []).filter((r) => r && r.id && r.name).slice(0, 8);
      setMenu(list.length ? { start: at.start, rows: list, idx: 0 } : null);
    });
  };
  const pick = (row) => {
    const el = field.current;
    if (!el || !menu || !row) return;
    el.setRangeText(`${mentionToken(row.name, row.id)} `, menu.start, Math.max(menu.start, el.selectionStart), 'end');
    seq.current += 1; setMenu(null); setTyped(!!el.value.trim());
    el.style.height = 'auto'; el.style.height = `${Math.min(160, el.scrollHeight)}px`;
    el.focus();
  };
  return (
    <>
    {menu ? (
      <div data-thread-menu="1" style={{ flex: 'none', margin: '8px 0 0', padding: 4, border: '1px solid #eaeaea', borderRadius: 8, background: '#fff', font: '13px/1.4 var(--font-sans)', color: '#171717' }}>
        {menu.rows.map((row, i) => (
          <div key={row.id} data-thread-menu-row={row.id} onMouseDown={(e) => { e.preventDefault(); pick(row); }}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap', background: i === menu.idx ? '#f2f2f2' : 'transparent' }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.name}</span>
            <span style={{ flex: 'none', color: '#8f8f8f', fontSize: 12 }}>{row.type}</span>
          </div>
        ))}
      </div>
    ) : null}
    <div data-thread-bar="1" style={{ flex: 'none', display: 'flex', alignItems: 'flex-end', gap: 8, margin: '10px 0 0', padding: '8px 8px 8px 12px', borderRadius: 10, background: '#fafafa', ...look }}>
      <span style={{ flex: 'none', alignSelf: 'flex-start', color: '#0070f3' }}>@bart</span>
      <textarea ref={field} data-thread-field="1" rows={1} placeholder="Respond…" aria-label="Ask Bart" spellCheck={false}
        onInput={(e) => { e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(160, e.currentTarget.scrollHeight)}px`; setTyped(!!e.currentTarget.value.trim()); look4(); }}
        onKeyDown={(e) => {
          if (menu && !e.nativeEvent.isComposing) {
            const n = menu.rows.length;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, idx: (menu.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n }); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(menu.rows[menu.idx] || menu.rows[0]); return; }
            if (e.key === 'Escape') { e.preventDefault(); seq.current += 1; setMenu(null); return; }
          }
          if (e.key === 'Escape') { api.close(); return; }
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
        style={{ flex: 1, minWidth: 0, display: 'block', margin: 0, padding: 0, border: 0, background: 'none', outline: 'none', resize: 'none', overflow: 'auto', font: 'inherit', letterSpacing: 'inherit', color: 'inherit' }} />
      <button type="button" data-thread-send="1" aria-label="Send" onClick={send}
        style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, padding: 0, border: 0, borderRadius: '50%', background: typed ? '#0070f3' : '#ececec', color: typed ? '#fff' : '#a3a3a3', cursor: 'pointer' }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></svg>
      </button>
    </div>
    </>
  );
}

function ThreadCard({ msg }) {
  const body = React.useRef(null);
  const mark = (msg && msg.mark) || { id: '', note: '', quote: '', asks: [] };
  const looks = looksOf(msg && msg.type);
  const running = msg && Array.isArray(msg.running) ? msg.running : [];
  const maxHeight = Math.max(120, Number(msg && msg.maxHeight) || 600) - CARD_SHADE.top - CARD_SHADE.bottom - 16;
  // the answer clicked in the page, in view
  React.useEffect(() => {
    const el = body.current, at = msg && msg.focusAsk;
    if (!el || !at) return;
    const one = [...el.querySelectorAll('[data-thread-ask],[data-ask-run]')].find((node) => (node.dataset.threadAsk || node.dataset.askRun) === at);
    // within the popup's own scroller, never the card's page (its view is exactly the card's size)
    if (one) { const top = one.offsetTop - el.offsetTop; if (top < el.scrollTop || top + one.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - 8); }
    try { window.scrollTo(0, 0); } catch { /* no window */ }
  }, [msg && msg.focusAsk, mark.id]);
  return (
    <div style={{ padding: `${CARD_SHADE.top}px ${CARD_SHADE.side}px ${CARD_SHADE.bottom}px` }}>
      <div data-thread="1" style={{ width: Math.max(240, Math.min(THREAD_W, Number(msg && msg.width) || THREAD_W)), maxHeight, display: 'flex', flexDirection: 'column', background: CARD_GROUND, borderRadius: 12, border: '1px solid #ececec', boxShadow: '0 6px 24px rgba(0,0,0,.12)', padding: '12px 12px 14px 12px' }}>
        <div style={{ flex: 'none', display: 'flex', alignItems: 'flex-start', gap: 8, padding: '0 0 6px 6px' }}>
          <div style={{ flex: 1, minWidth: 0, font: '13px/1.45 var(--font-sans)', color: QUESTION_INK, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{mark.quote ? `“${mark.quote}”` : ''}</div>
          <button type="button" data-close="1" aria-label="Close" title="Close" onClick={() => api.close()}>×</button>
        </div>
        <div ref={body} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
          {mark.note && <ThreadNote note={mark.note} look={looks.note} />}
          {(mark.asks || []).map((ask, i) => <ThreadAnswer key={ask.id || `ask-${i}`} ask={ask} note={mark.note} looks={looks} continueIn={msg && msg.continueIn} />)}
          {running.map((run) => <Running key={run.askId} run={run} note={mark.note} looks={looks} max={100000} divided />)}
        </div>
        {msg && msg.canAsk ? <ThreadField look={looks.note} /> : null}
      </div>
    </div>
  );
}

/** The card's page: main's state to whichever card it is for, and the card's size back for main to size the view. */
function CardPage() {
  const [msg, setMsg] = React.useState(null);
  const root = React.useRef(null);
  React.useEffect(() => {
    const off = api.onState((next) => { if (next) setMsg(next); });
    api.ready();
    return off;
  }, []);
  // what Bart is doing waves on the page's clock, so a row drawn again goes on where it was (as the document's do)
  React.useLayoutEffect(() => keepWaves(root.current));
  // how big it is, for main to give its view that size
  React.useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => api.size({ height: el.offsetHeight, width: el.offsetWidth }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // …and once for every state main sends: a popup opened again on the same exchange is the size it was, which the
  // observer never reports, and main had given its view the least height (2026-11-11: the popup cut to a strip).
  React.useEffect(() => {
    const el = root.current;
    if (el && msg) api.size({ height: el.offsetHeight, width: el.offsetWidth });
  }, [msg]);
  const thread = !!(msg && msg.mode === 'thread');
  return (
    <div ref={root} style={{ display: 'inline-block', verticalAlign: 'top' }}>
      <style>{CSS}{THREAD_CSS}{CITE_CSS}</style>
      {thread ? <ThreadCard msg={msg} /> : <BoxCard msg={msg} />}
    </div>
  );
}

export { answerHtml, noteWidth, fitField, looksOf, Running, ThreadCard, ThreadAnswer, PLACEHOLDER, ASK_W, MIN_W, THREAD_W, THREAD_CSS }; // for test/math.test.cjs and test/box-card.test.cjs

createRoot(document.getElementById('root')).render(<CardPage />);
