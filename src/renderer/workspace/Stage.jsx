import React from 'react';
import { EDGE as WINDOW_EDGE } from '../ui/WindowEdges.jsx';
import { isGithubSignIn } from '../../shared/github.cjs';
import { isPreviewAddress } from '../../shared/address-key.cjs';
import { matchPassage } from '../../shared/passage-text.cjs';
import { createPortal } from 'react-dom';
import { api, errorMessage } from '../api.js';
import { usePreviewTouch, useSandboxes } from '../ui/SandboxProgress.jsx';
import { previewLibraryId } from '../model/sandbox-notifications.js';
import { KindGlyph, SEARCH, FOLDER, Expand, Collapse } from '../ui/Icons.jsx';
import { kindOf, stripScheme, copiedAddress, OPEN_IN_BROWSER } from '../model/address.js';
import { CLOSED_MAX, closedEntry, SAVE_LABEL, TAB_ICON_SIDE_W, tabLook, tabWidth, WAKE_RETRY_MS, addressKey, afterClose, landTab, landingFinds, linkPlan, looksLikePlace, onStage, placeTab, previewName, previewWait, restoreTabs, keepsCopy, opensAtAddress, copyRowAt, stageRows, stageSnapshot, tabKey, tabPlace, parseTable, withPassage, withFoundSections, tabSource, sourceKey, sameSource } from '../model/stage.js';
import { markdownBlocks, inlineRuns } from '../model/markdown.js';
import { ZOOMS, fileZoomKey, pinchZooms, pinchZoom, zoomAfter, anchoredScroll, fileZooms } from '../model/file-zoom.js';
import PaperView from '../pdf/PaperView.jsx';
import { withAsk } from '../pdf/canvas.js';
import { ComposeIcon } from '../ui/SidebarIcons.jsx';
import AnnotationMenu, { SlidersGlyph } from './AnnotationMenu.jsx';
import FindCard from '../ui/FindCard.jsx';
import { ContextMenu } from './SidebarPanels.jsx';

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '');

// A person on Curius, round: their picture when Curius gives one, else their initial on the pale colour Curius gives
// their name (its extension's sum over the first name's letters; main/browser/page-preload.cjs curiusHue is the same).
function curiusHue(name) {
  let sum = 0;
  for (const ch of String(name || '')) sum = ch.charCodeAt(0) + ((sum << 5) - sum);
  return ((sum % 360) + 360) % 360;
}
function CuriusFace({ person, style }) {
  const [failed, setFailed] = React.useState(false);
  const first = person.first || person.name || '?', hue = curiusHue(first);
  return (
    <span data-curius-face="1" style={{ flex: 'none', width: 18, height: 18, borderRadius: '50%', overflow: 'hidden', boxSizing: 'border-box', border: '1.5px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', background: `hsl(${hue},55%,87%)`, color: `hsl(${hue},55%,28%)`, font: '600 9.5px/1 var(--font-sans)', ...style }}>
      {person.picture && !failed ? <img src={person.picture} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : first.trim()[0].toUpperCase()}
    </span>
  );
}

// The Stage (Claude Design "Add - Mention Stage.dc.html", 2026-09-23): the Browser and the Paper pane made one. A tab
// shows whatever it was given — a library row, a link, a file on disk — in the way its format asks:
//  · a page (the web, a local server, an html file) is a WebContentsView in the main process (src/main/browser/
//    views.cjs), laid over the placeholder here, so no site can refuse it as a frame; while a menu or a card reaches
//    over the placeholder the view is hidden behind a picture of itself (anything floating needs data-overlay="1");
//  · a pdf — from the web (main turns it into bytes: browser:pdf), from disk or from the library — is drawn by
//    PaperView, with its ink: a row's own, else kept by its address;
//  · a docx (macOS textutil) is a page made from it; markdown is drawn as text, a csv or tsv as a table, a picture
//    (heic through sips) as itself, other text as it is (main: stage-file).
// Tabs: at most 15; what is opened comes forward if it is open already, takes a blank tab in front, else gets its own
// (at 15 it takes the place of the tab in front). They are kept per project across ⌘R and quitting (MATH-10, main's
// state.json `stages`): each comes back with its title, unshown, and opens the first time it comes forward. ⌘T and ⌘W
// work from anywhere but the terminal and bring the Stage forward; ⌘F finds in whatever is in front. The address field opens anything: a link or a path goes there, words list
// this workspace, then the library (never notes: they open in the middle), then a web search. Its right end is the
// thing's place in the library (+ Save / + Project / ✓, Add - Mention.dc.html); a web pdf is saved as a copy.
// A link may name a passage (2026-09-30, @discover's guide: `address#find=words`, model/stage.js splitTarget): its tab
// keeps it as `pendingFind` until what it shows is ready — a pdf drawn (PaperView `target`), a page loaded, a file drawn
// here — then finds it once: the match in front is scrolled to, and in a pdf the find card opens with the words (a page
// or a file shows the highlight alone, 2026-10-03, unless the card is open already: it takes the words). `&to=` (round 2)
// is kept as `pendingTo` beside it, for a pdf only: PaperView tints the section it ends; a file ignores it, and a page
// tints its section to the next heading instead (2026-10-15, main's page-preload.cjs showSection).
// A link in an @discover guide (2026-10-03) brings the guide's other sections for the same paper (DocEditor, model/stage.js
// guideSections), kept on the tab as `sections` with the clicked one `activeSection`. In a pdf it opens no find card: the
// section is scrolled to and tinted, and a Sections menu where the find card sits shows another, or clears it (×).
// Since 2026-11-11 a source's sections are not the clicked guide's alone, nor do they go with the tab: main reads every
// @discover guide the person has for them (api.guideSections, main/store/guide-sections.cjs; `foundSections`), on open,
// once a page's address settles, and again a moment after any document changes; the clicked guide's (`linkSections`)
// are added to them. Shown, a pdf's viewer tints them all (PaperView `sections`) and a web page is given them
// (api.browserSections); the Sections menu's × hides them, and the sliders button in the address field (AnnotationMenu)
// shows them again. The same button picks how the source's new annotations look (`annotationStyle`, PaperView's), kept by
// main per source (api.annotationSettings; the tab's `annot`).
// A pdf's margin notes mention library items (MATH-21): `@` in a note opens the workspace's @ menu (`mentionItems`, its
// library rows only), and a mention clicked in a note opens its row as the sidebar does (`onOpenItem`).
// @bart on a highlight (MATH-27): a note on a pdf's highlight that starts with @bart asks through `onAsk`, given which pdf
// it is (its library row, else its address) and its name; what the answer is doing comes back as `pendingAsks` (the
// workspace's, each with its rowId or url), of which the viewer is given its own pdf's. The finished answer (`onAsk`'s
// result) goes onto its mark: through the viewer when it shows that pdf (it saves it as any edit), and into every tab
// that holds the pdf (landAnswer); main has put it in the kept ink already. Stop, close, Copy and Continue in workspace
// go up as they are.
// Second pass (2026-10-06): every tab holding a pdf takes its ink whenever the viewer saves it, so one brought forward
// later never saves what it read before over it; and main tells every window how a question from a highlight ended
// (onPaperAskDone), so its answer lands here too in a window reloaded since it asked, or another holding the pdf.
// Boxes on a page (MATH-70 build 1): the Box button lays main's drawing layer over the page (⌥ held in the page does the
// same, main: browser/views.cjs); a box removed in the page (Backspace) shows "Box removed · Undo" in the address row,
// beside the page and never over it, for about REMOVED_MS.
// A box's card (MATH-70 build 2, main's own view beside the selected box: browser/views.cjs): @bart asked from it comes
// here (onBrowserBoxAsk) and is asked through `onAsk` as from a highlight, its mark a web page's ({ source: 'web', url });
// Stop on it stops the run (onStopAsk), or closes a failed one (onDismissAsk). What is running from boxes goes back to
// main (browserBoxAsks) for the card to show; main has put each finished answer on the mark itself.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const EASE = 'cubic-bezier(.25,.1,.25,1)';
const ERR_CONNECTION_REFUSED = -102;
const RETRY_MS = 2000;
const STAGE_SAVE_MS = 150; // the tabs are kept this long after they last changed (and at once when the page goes away)
const REMOVED_MS = 5000; // how long "Box removed · Undo" stays (as a pdf's "Highlight removed")
const HOVER_MS = 650; // a tab's card, the first time; then quickly while moving along the strip
const newId = () => (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now() + Math.random()));
const blankTab = () => ({ id: newId(), url: 'about:blank', web: null, item: null, file: null, pdf: null, pendingFind: null, pendingTo: null, pendingPage: null, sections: null, activeSection: -1, linkSections: null, foundSections: null, sectionsKey: '', annot: null });
// Another paper or page in the tab: none of the last one's sections (main's for the new one come with its source).
const noSections = (t) => ((t.sections && t.sections.length) || t.linkSections || t.foundSections ? { ...t, sections: null, activeSection: -1, linkSections: null, foundSections: null, sectionsKey: '' } : t);
const SECTIONS_RELOAD_MS = 600; // after a document changes, how long before a source's guide sections are read again
const isPage = (k) => k.kind === 'web' || k.kind === 'local' || k.kind === 'disk';
const hasScheme = (input) => /^https?:\/\//i.test(input);
const quiet = (promise) => promise.catch(() => {});
const DISK_URL = /^file:/i;
const WEB_URL = /^https?:/i;
const fileUrl = (file) => `file://${String(file).split('/').map(encodeURIComponent).join('/')}`;
const editable = (el) => !!(el && el.closest && el.closest('input, textarea, [contenteditable="true"], [data-terminal]'));
const inTerminal = (el) => !!(el && el.closest && el.closest('[data-terminal]'));
const basename = (value) => String(value || '').split('/').pop();
const VIEWS = new Set(['md', 'table', 'text', 'image', 'folder', 'unsupported', 'error', 'loading']); // a file drawn here, not in the view

const ICON_BUTTON = { width: 26, height: 26, padding: 0, border: 0, borderRadius: 6, background: 'transparent', cursor: 'pointer', font: '14px/1 var(--font-sans)' };
// The pdf's "Highlight removed · Undo" (PaperView TOAST), standing in the address row.
const BOX_TOAST = { flex: 'none', display: 'flex', alignItems: 'center', gap: 4, height: 26, boxSizing: 'border-box', padding: '0 4px 0 10px', background: '#171717', borderRadius: 8, font: '400 12.5px/1 var(--font-sans)', color: '#fff', whiteSpace: 'nowrap' };
const BOX_TOAST_UNDO = { flex: 'none', height: 20, padding: '0 8px', border: 0, borderRadius: 5, background: 'transparent', font: '500 12.5px/1 var(--font-sans)', color: '#fff', cursor: 'pointer' };

// A file, for its glyph: what the library would call it. A tab given back and not shown yet (`restore`): what it will
// show, its library row found by `rowOf`.
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|svg)$/i;
function glyphItem(tab, rowOf) {
  if (!tab) return { type: 'website' };
  if (tab.restore) {
    const { item, address } = tab.restore;
    if (item) return (rowOf && rowOf(item)) || { type: 'website' };
    if (/\.pdf$/i.test(address)) return { type: 'pdf' };
    return glyphItem(address.startsWith('/') ? { url: 'about:blank', file: { path: address } } : { url: address });
  }
  if (tab.row) return tab.row;
  if (tab.pdf) return { type: 'pdf' };
  const where = tab.file && tab.file.path ? tab.file.path : '';
  if (where) {
    if (IMAGE_EXT.test(where)) return { type: 'image' };
    const ext = (where.match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    if (/^(md|markdown)$/i.test(ext)) return { type: 'md' };
    if (/^docx?$/i.test(ext)) return { type: 'docx' };
    if (/^(csv|tsv|json|jsonl)$/i.test(ext)) return { type: 'csv' };
    if (/^html?$/i.test(ext)) return { type: 'html' };
    if (tab.file.kind === 'folder') return { type: 'folder' };
    return { type: 'md' };
  }
  return kindOf(tab.url).kind === 'disk' ? { type: 'html' } : { type: 'website' };
}

/* ------------------------------------------------------------------------------------------------- small views */

// Three books on a shelf, one of them banded (Hudson's reference, Add - Mention.dc.html).
// Lucide's folder-plus, a Create file's Save (2026-10-14).
const FolderPlus = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 10v6" /><path d="M9 13h6" /><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>
);
const Shelf = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ display: 'block', flex: 'none', fill: 'currentColor', stroke: 'none' }}>
    <rect x="1.5" y="3" width="3.2" height="11" rx="1" />
    <path fillRule="evenodd" d="M6 5a1 1 0 0 1 1-1h1.4a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zM6.85 6.4a.5.5 0 0 1 .5-.5h.7a.5.5 0 0 1 0 1h-.7a.5.5 0 0 1-.5-.5zm0 5.2a.5.5 0 0 1 .5-.5h.7a.5.5 0 0 1 0 1h-.7a.5.5 0 0 1-.5-.5z" />
    <rect x="10.8" y="2" width="3.2" height="12" rx="1" />
  </svg>
);
// A dashed square with a pointer in its corner: the Box tool (MATH-70). Lucide's square-dashed-mouse-pointer, the icon of
// engelbart-web's Annotate control (components/annotate/control.tsx), which David liked (2026-10-07).
const BoxGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flex: 'none', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
    <path d="M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z M5 3a2 2 0 0 0-2 2 M19 3a2 2 0 0 1 2 2 M5 21a2 2 0 0 1-2-2 M9 3h1 M9 21h2 M14 3h1 M3 9v1 M21 9v2 M3 14v1" />
  </svg>
);
const Grid = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" style={{ display: 'block', flex: 'none', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round' }}>
    <path d="M2.5 1.5h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z M9 1.5h4.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-4.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z M2.5 8h4.5a1 1 0 0 1 1 1v4.5a1 1 0 0 1-1 1h-4.5a1 1 0 0 1-1-1v-4.5a1 1 0 0 1 1-1z M11 8h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z" />
  </svg>
);

function SaveTip({ text }) {
  return <div role="tooltip" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 50, padding: '6px 9px', border: '1px solid #eaeaea', borderRadius: 6, background: '#fff', color: '#4d4d4d', font: '400 11.5px/1.3 var(--font-sans)', whiteSpace: 'nowrap', pointerEvents: 'none', animation: `rise 120ms ${EASE}` }}>{text}</div>;
}

// "+ Save": the thing's name in the library, then where it goes — the library alone, or the library and this workspace
// (the heavier button, and what Enter does).
function SaveCard({ title, onSave, onClose, cardRef }) {
  const [name, setName] = React.useState(title);
  const [tip, setTip] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const commit = async (here) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await onSave(name.trim() || title, here); onClose(); } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
  };
  const button = { display: 'flex', alignItems: 'center', gap: 7, height: 28, padding: '0 9px 0 7px', borderRadius: 6, cursor: 'pointer', font: '500 12.5px/1 var(--font-sans)' };
  return (
    <div ref={cardRef} data-overlay="1" data-save-card="1" style={{ position: 'absolute', right: 10, top: 44, zIndex: 40, width: 360, maxWidth: 'calc(100% - 20px)', boxSizing: 'border-box', padding: '14px 16px 14px', background: '#fff', border: '1px solid #c9c9c9', borderRadius: 8, boxShadow: '0 12px 32px rgba(0,0,0,.06)', textAlign: 'left', animation: `rise 160ms ${EASE}` }}>
      <input
        ref={(element) => { if (element && !element.dataset.focused) { element.dataset.focused = '1'; element.focus({ preventScroll: true }); element.select(); } }}
        value={name}
        readOnly={busy}
        onChange={(event) => { setName(event.target.value); setError(''); }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void commit(true); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}
        aria-label="Name in the library"
        spellCheck={false}
        className="save-name"
        style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 9, padding: '0 0 4px', border: 0, borderBottom: '1px solid #eaeaea', background: 'transparent', font: '500 14.5px/1.4 var(--font-sans)', color: '#171717', transition: 'border-color 120ms' }}
      />
      {error && <div style={{ paddingTop: 6, font: '12px/1.5 var(--font-sans)', color: '#e70022', overflowWrap: 'anywhere' }}>{error}</div>}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginTop: 14 }}>
        <div style={{ position: 'relative', display: 'flex' }}>
          <button type="button" className="hov-outline" disabled={busy} onClick={() => commit(false)} onMouseEnter={() => setTip('lib')} onMouseLeave={() => setTip(null)} aria-label="Add to library only" style={{ ...button, border: '1px solid transparent', background: 'transparent', color: '#4d4d4d', transition: 'color 120ms, border-color 120ms' }}>
            <Shelf /><span>Library only</span>
          </button>
          {tip === 'lib' && <SaveTip text="Add to library only" />}
        </div>
        <div style={{ position: 'relative', display: 'flex' }}>
          <button type="button" className="hov-save" disabled={busy} onClick={() => commit(true)} onMouseEnter={() => setTip('ws')} onMouseLeave={() => setTip(null)} aria-label="Add to library and this project" style={{ ...button, border: '1px solid #eaeaea', background: '#f2f2f2', color: '#171717', transition: 'border-color 120ms, background 120ms' }}>
            <Grid /><span style={{ fontWeight: 600 }}>Project</span>
          </button>
          {tip === 'ws' && <SaveTip text="Add to library and this project" />}
        </div>
      </div>
    </div>
  );
}

// ⌘F's card is ui/FindCard.jsx (shared with the middle canvas's find since 2026-10-16).

// The sections an @discover guide suggested for the paper in front (2026-10-03), where the find card sits, and under it
// while it is open: the one shown, a list of them all to show another, and × to clear the tint and the menu. Since
// 2026-11-11 they are every guide's for the paper, shown whenever it opens: with none chosen yet the button says how many
// there are, and × hides them for the paper (the sliders menu in the address field shows them again).
function SectionsMenu({ sections, active, below, onPick, onClose }) {
  const [open, setOpen] = React.useState(false);
  const boxRef = React.useRef(null);
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false); };
    document.addEventListener('mousedown', away, true);
    return () => document.removeEventListener('mousedown', away, true);
  }, [open]);
  const current = sections[active];
  const small = { flex: 'none', width: 24, height: 24, padding: 0, border: 0, borderRadius: 6, background: 'transparent', cursor: 'pointer', font: '13px/1 var(--font-sans)', color: '#8f8f8f' };
  return (
    <div ref={boxRef} data-overlay="1" data-sections-menu="1" onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); } }} style={{ position: 'absolute', top: below ? 52 : 10, right: 14, zIndex: 30, width: 'max-content', maxWidth: 'min(360px, calc(100% - 28px))' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, height: 34, boxSizing: 'border-box', padding: '0 4px', background: '#fff', border: '1px solid #c9c9c9', borderRadius: 8, animation: `rise 160ms ${EASE}` }}>
        <button type="button" className="hov-wash" data-sections-button="1" aria-haspopup="listbox" aria-expanded={open} title="The sections the guide suggested" onClick={() => setOpen((o) => !o)} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, height: 26, padding: '0 6px 0 8px', border: 0, borderRadius: 6, background: open ? '#f2f2f2' : 'transparent', cursor: 'pointer', textAlign: 'left' }}>
          <span style={{ flex: 'none', font: '500 9px/1 var(--font-sans)', letterSpacing: '1.6px', textTransform: 'uppercase', color: '#8f8f8f' }}>Sections</span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '13px/1.4 var(--font-sans)', color: current ? '#171717' : '#8f8f8f' }}>{current ? current.label : `${sections.length} suggested`}</span>
          <span aria-hidden="true" style={{ flex: 'none', font: '10px/1 var(--font-sans)', color: '#8f8f8f' }}>▾</span>
        </button>
        <span style={{ flex: 'none', width: 1, height: 16, margin: '0 2px', background: '#eaeaea' }} />
        <button type="button" className="hov-ink-wash" data-sections-close="1" onClick={onClose} aria-label="Hide the suggested sections" title="Hide the suggested sections" style={small}>×</button>
      </div>
      {open && (
        <div role="listbox" aria-label="Sections" style={{ marginTop: 6, maxHeight: 320, overflowY: 'auto', boxSizing: 'border-box', padding: 4, background: '#fff', border: '1px solid #eaeaea', borderRadius: 8, boxShadow: '0 12px 32px rgba(0,0,0,.06)', animation: `rise 160ms ${EASE}` }}>
          {sections.map((section, i) => (
            <div key={`${i}:${section.find}`} role="option" aria-selected={i === active} data-section-row={i} className="hov-wash" onClick={() => { setOpen(false); onPick(i); }} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '7px 10px', borderRadius: 6, cursor: 'pointer' }}>
              <span style={{ flex: 'none', width: 14, textAlign: 'center', font: '12px/1.4 var(--font-sans)', color: '#171717' }}>{i === active ? '✓' : ''}</span>
              <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717', overflowWrap: 'anywhere' }}>{section.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// HTTP authentication (a staging site, a proxy). In the document, not in the pane: a popup can ask too.
function LoginPrompt({ request, onAnswer }) {
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const field = { padding: '8px 10px', border: '1px solid #eaeaea', borderRadius: 8, background: '#fafafa', font: '13px/1.4 var(--font-sans)', color: '#171717' };
  return (
    <div data-overlay="1" role="dialog" aria-modal="true" aria-label={`Sign in to ${request.host}`} onKeyDown={(event) => { if (event.key === 'Escape') onAnswer(null); }} style={{ position: 'fixed', inset: 0, zIndex: 130, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '18vh', background: 'rgba(255,255,255,.35)' }}>
      <form onSubmit={(event) => { event.preventDefault(); onAnswer({ username, password }); }} style={{ width: 'min(360px, calc(100vw - 32px))', display: 'flex', flexDirection: 'column', gap: 10, padding: 18, background: '#fff', border: '1px solid #c9c9c9', borderRadius: 12, boxShadow: '0 12px 40px #0000001f', animation: `rise 160ms ${EASE}` }}>
        <span style={{ font: '500 14px/1.4 var(--font-sans)', color: '#171717', overflowWrap: 'anywhere' }}>{request.host}</span>
        {request.realm && <span style={{ marginTop: -6, font: '12px/1.5 var(--font-mono)', color: '#8f8f8f', overflowWrap: 'anywhere' }}>{request.realm}</span>}
        <input autoFocus value={username} onChange={(event) => setUsername(event.target.value)} aria-label="Username" autoComplete="off" spellCheck={false} style={field} />
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} aria-label="Password" autoComplete="off" style={field} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 14, marginTop: 4 }}>
          <button type="button" className="hov-ink" onClick={() => onAnswer(null)} style={{ padding: 0, border: 0, background: 'transparent', cursor: 'pointer', font: '13px/1 var(--font-sans)', color: '#8f8f8f' }}>Cancel</button>
          <button type="submit" style={{ padding: '9px 14px', border: 0, borderRadius: 8, background: '#0070f3', color: '#fff', cursor: 'pointer', font: '500 13px/1 var(--font-sans)' }}>Sign in</button>
        </div>
      </form>
    </div>
  );
}

// A markdown file, drawn from its blocks: nothing in it is read as html.
function Runs({ text }) {
  return inlineRuns(text).map((run, i) => {
    if (run.code) return <code key={i} style={{ padding: '1px 4px', borderRadius: 4, background: '#f2f2f2', font: '0.88em/1 var(--font-mono)' }}>{run.text}</code>;
    if (run.href) return <a key={i} href={run.href} data-stage-link={run.href}>{run.text}</a>;
    if (run.bold) return <b key={i} style={{ fontWeight: 600 }}>{run.text}</b>;
    if (run.italic) return <i key={i}>{run.text}</i>;
    return <React.Fragment key={i}>{run.text}</React.Fragment>;
  });
}
const H_SIZE = { 1: 22, 2: 18, 3: 16, 4: 14.5, 5: 14.5, 6: 14.5 };
function MarkdownView({ text }) {
  const blocks = React.useMemo(() => markdownBlocks(text), [text]);
  return (
    <div style={{ boxSizing: 'border-box', padding: 24 }}>
      <div style={{ maxWidth: '65ch', margin: '0 auto', font: '400 14.5px/1.7 var(--font-sans)', color: '#171717' }}>
        {blocks.map((b, i) => {
          if (b.type === 'h') return <div key={i} style={{ margin: `${i ? 22 : 0}px 0 0`, font: `${b.level <= 2 ? 500 : 600} ${H_SIZE[b.level]}px/1.35 var(--font-sans)`, letterSpacing: b.level === 1 ? '-0.2px' : 0, textWrap: 'pretty' }}><Runs text={b.text} /></div>;
          if (b.type === 'p') return <p key={i} style={{ margin: '10px 0 0', textWrap: 'pretty' }}><Runs text={b.text} /></p>;
          if (b.type === 'li') {
            return (
              <div key={i} style={{ display: 'flex', gap: 10, margin: '4px 0 0', paddingLeft: b.depth * 22 }}>
                <span style={{ flex: 'none', minWidth: 12, color: '#8f8f8f', fontVariantNumeric: 'tabular-nums' }}>{b.checked != null ? (b.checked ? '☑' : '☐') : b.ordered ? b.marker : '•'}</span>
                <span style={{ minWidth: 0, textWrap: 'pretty', color: b.checked ? '#8f8f8f' : undefined }}><Runs text={b.text} /></span>
              </div>
            );
          }
          if (b.type === 'quote') return <div key={i} style={{ margin: '12px 0 0', padding: '2px 0 2px 14px', borderLeft: '3px solid #eaeaea', color: '#4d4d4d', textWrap: 'pretty' }}><Runs text={b.text} /></div>;
          if (b.type === 'code') return <pre key={i} style={{ margin: '12px 0 0', padding: '12px 14px', border: '1px solid #eaeaea', borderRadius: 8, background: '#fafafa', overflowX: 'auto', font: '12.5px/1.6 var(--font-mono)', color: '#171717' }}>{b.text}</pre>;
          return <hr key={i} style={{ margin: '18px 0 0', border: 0, borderTop: '1px solid #eaeaea' }} />;
        })}
      </div>
    </div>
  );
}

const TABLE_ROWS = 2000;
function TableView({ text, delimiter, truncated }) {
  const rows = React.useMemo(() => parseTable(text, delimiter, TABLE_ROWS + 1), [text, delimiter]);
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const shown = rows.slice(0, TABLE_ROWS);
  const cell = { flex: 'none', width: 200, boxSizing: 'border-box', padding: '8px 12px', borderRight: '1px solid #eaeaea', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '12px/1.5 var(--font-mono)', color: '#171717' };
  return (
    <div style={{ boxSizing: 'border-box', padding: 16 }}>
      <div style={{ background: '#fff', border: '1px solid #eaeaea', borderRadius: 8, overflow: 'auto' }}>
        {shown.map((row, i) => (
          <div key={i} style={{ display: 'flex', minWidth: 'max-content', borderBottom: i === shown.length - 1 ? 0 : '1px solid #eaeaea', background: i === 0 ? '#fafafa' : '#fff' }}>
            <div style={{ flex: 'none', width: 48, boxSizing: 'border-box', padding: '8px 10px', borderRight: '1px solid #eaeaea', textAlign: 'right', font: '11px/1.5 var(--font-mono)', color: '#8f8f8f' }}>{i === 0 ? '' : i}</div>
            {Array.from({ length: width }, (_, j) => <div key={j} title={row[j] || ''} style={{ ...cell, fontWeight: i === 0 ? 500 : 400 }}>{row[j] || ''}</div>)}
          </div>
        ))}
      </div>
      <div style={{ marginTop: 10, font: '11.5px/1.5 var(--font-sans)', color: '#8f8f8f' }}>{`${Math.max(0, shown.length - 1)}${rows.length > TABLE_ROWS || truncated ? '+' : ''} rows · ${width} columns`}</div>
    </div>
  );
}

function ImageView({ file }) {
  const [src, setSrc] = React.useState(null);
  React.useEffect(() => {
    const url = URL.createObjectURL(new Blob([file.bytes], { type: file.mime || 'application/octet-stream' }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div style={{ minHeight: '100%', boxSizing: 'border-box', padding: 24, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {src && <img src={src} alt={file.name} draggable={false} style={{ display: 'block', maxWidth: '100%', maxHeight: 'calc(100vh - 200px)', objectFit: 'contain', background: '#fff' }} />}
    </div>
  );
}

// What cannot be drawn here (a folder, a format the Stage does not read, a path with nothing at it): its name and where it is.
// `prose`: the detail is a sentence, not a path or an error code. `children`: what can be done about it (buttons).
function Plain({ title, detail, error, prose, children }) {
  return (
    <div style={{ minHeight: '100%', boxSizing: 'border-box', padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, textAlign: 'center' }}>
      <span style={{ font: '500 14px/1.4 var(--font-sans)', color: '#171717', overflowWrap: 'anywhere' }}>{title}</span>
      {detail && <span style={{ maxWidth: prose ? 320 : undefined, font: prose ? '12.5px/1.5 var(--font-sans)' : '12px/1.6 var(--font-mono)', color: error ? '#e70022' : '#8f8f8f', overflowWrap: 'anywhere' }}>{detail}</span>}
      {children && <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>{children}</div>}
    </div>
  );
}

// A button under a Plain message: Retry, Build details.
function PlainAction({ onClick, primary, children }) {
  return <button type="button" className="hov-bd2" onClick={onClick} style={{ height: 30, padding: '0 12px', border: `1px solid ${primary ? '#171717' : '#eaeaea'}`, borderRadius: 8, background: primary ? '#171717' : '#fff', cursor: 'pointer', font: '500 12.5px/1 var(--font-sans)', color: primary ? '#fff' : '#171717', transition: 'border-color 120ms' }}>{children}</button>;
}

/* ------------------------------------------------------------------------------ find in a file drawn here */
// CSS Custom Highlights over the view's text nodes (the page's DOM is never changed), as PaperView does for a pdf.
const FIND = 'stage-find', FIND_ON = 'stage-find-cur';
const highlights = () => (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' ? CSS.highlights : null);
function textRanges(root, query) {
  const needle = String(query || '').toLowerCase();
  if (!root || !needle.trim()) return [];
  const ranges = [], nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node);
    const hay = node.data.toLowerCase();
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges.length || needle.trim().split(/\s+/).length < 3 ? ranges : passageRanges(nodes, query);
}
// A passage a link or a citation names (2026-10-21) that no one text node holds: the words across the nodes bold, a link
// or a line break split it into, folded as main checked the citation (shared/passage-text.cjs), a workspace's line
// prefixes ("bart> ") left out. Nodes are joined with a line break, so words never run together and a prefix starts a line.
function passageRanges(nodes, query) {
  let joined = '';
  const starts = [];
  for (const node of nodes) { starts.push(joined.length); joined += `${node.data}\n`; }
  const at = (offset, end) => {
    let i = starts.length - 1;
    while (i > 0 && (end ? starts[i] >= offset : starts[i] > offset)) i -= 1;
    return { node: nodes[i], offset: Math.min(offset - starts[i], nodes[i].data.length) };
  };
  return matchPassage(joined, query, { prefixes: true }).map((hit) => {
    const a = at(hit.start, false), b = at(hit.end, true);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    return range;
  }).filter((range) => !range.collapsed);
}
function paintRanges(ranges, active, scroller) {
  const h = highlights();
  if (h) {
    h.set(FIND, new Highlight(...ranges.filter((range, i) => i !== active)));
    const on = new Highlight(...(ranges[active] ? [ranges[active]] : []));
    on.priority = 1;
    h.set(FIND_ON, on);
  }
  const range = ranges[active];
  if (!range || !scroller) return;
  const box = scroller.getBoundingClientRect(), r = range.getBoundingClientRect();
  if (r.top < box.top + 24 || r.bottom > box.bottom - 24) scroller.scrollTop += r.top - box.top - scroller.clientHeight / 3;
}
const clearRanges = () => { const h = highlights(); if (h) { h.delete(FIND); h.delete(FIND_ON); } };

/* --------------------------------------------------------------------------------------------------- Stage */

// The pdf an answer is for, as the workspace keeps it ({ rowId } or { url }), and whether a tab's pdf is it.
const pdfWhere = (p) => (p.rowId ? { rowId: p.rowId } : { url: p.url });
const samePdf = (p, where) => !!p && !!where && (where.rowId ? p.rowId === where.rowId : !p.rowId && !!where.url && p.url === where.url);
const Stage = React.forwardRef(function Stage({ projectId, visible, full, onFull, onShow, onPage, onFront, save, library, inRail, onError, onOpenItem, mentionItems, onMentionOpen, listFolder, fileState, onOpenFile, pendingAsks, onAsk, onStopAsk, onDismissAsk, onContinueAsk, continueIn, onCopyText, onOpenCited, onTabs, keysToDoc }, ref) {
  const [tabs, setTabs] = React.useState(() => [blankTab()]);
  const [activeId, setActiveId] = React.useState(() => null);
  const [draft, setDraft] = React.useState('');
  const [noting, setNoting] = React.useState(false); // the note on what is in front is being made (save.onNote)
  const [occluded, setOccluded] = React.useState(false);
  const [snapshot, setSnapshot] = React.useState(null);
  const [logins, setLogins] = React.useState([]); // HTTP authentication a page (or a popup) is waiting on
  const [typing, setTyping] = React.useState(false); // the address has the keyboard: its list is open, Save steps aside
  const [pick, setPick] = React.useState(0); // the row of the address list Enter takes
  const [found, setFound] = React.useState(null); // the library's answer for a typed place: { input, row }
  const [saving, setSaving] = React.useState(false); // the Save card is open
  const [finding, setFinding] = React.useState(false); // the find card is open
  const [findText, setFindText] = React.useState('');
  const [matches, setMatches] = React.useState(null); // { matches, active } in the tab in front
  const [findFocus, setFindFocus] = React.useState(0); // bumped to put the keyboard in the find field
  const [hover, setHover] = React.useState(null); // { id, left, width }: the tab whose card shows (left in the strip)
  const [room, setRoom] = React.useState(null); // the px the strip has for tabs, measured
  const [frozen, setFrozen] = React.useState(null); // a tab width kept after a close by mouse, until the pointer leaves
  const [edges, setEdges] = React.useState({ left: false, right: false }); // tabs scrolled out of sight on either side
  const [tabMenu, setTabMenu] = React.useState(null); // { at, items }: a tab's right click
  const stripRef = React.useRef(null);
  const tabsBoxRef = React.useRef(null);
  const hoverTimer = React.useRef(0);
  const hoverWarm = React.useRef(false);
  const warmTimer = React.useRef(0);
  const findRef = React.useRef(null);
  const paperRef = React.useRef(null);
  const rootRef = React.useRef(null);
  const viewRef = React.useRef(null); // a file drawn here: what find searches, and what scrolls
  const fileRanges = React.useRef({ ranges: [], active: -1, query: '' });
  const pdfSeq = React.useRef(0);
  const keys = React.useRef(null); // the handlers the key listeners call, current every render
  const jumped = React.useRef(null); // { tabId, text }: a link's passage just found, which the find card's next run keeps
  const saveCard = React.useRef(null);
  const saveButton = React.useRef(null);
  const addressRef = React.useRef(null);
  const slotRef = React.useRef(null); // where the page goes
  // What claim() decides from: the tabs and the one in front as of the last decision, not the last render — several
  // things opened in one go (files picked together) each see where the one before them went.
  const tabsRef = React.useRef(tabs);
  const frontRef = React.useRef(activeId);
  tabsRef.current = tabs;
  frontRef.current = activeId;

  const tab = tabs.find((t) => t.id === activeId) || tabs[0];
  const activeIndex = tabs.indexOf(tab);
  const pdf = tab.pdf || null; // { url, input, name, under, seq, loading, bytes, error, marks (undefined until read), rowId }
  const view = !pdf && tab.file && VIEWS.has(tab.file.kind) ? tab.file : null; // a file drawn here
  // A Markdown, text or table file's zoom (2026-11-30, Hudson: "allow me to zoom in on md files as well"): ⌘+ ⌘− ⌘0 while
  // the Stage has the keyboard and a pinch over the file, as a web page on the Stage zooms (main's views.cjs), by the same
  // steps; kept by the file's path while the app runs (model/file-zoom.js), as Chromium keeps a site's.
  const zoomable = view && ZOOMS.has(view.kind) ? view : null;
  const [, setZoomDrawn] = React.useState(0);
  const zoomed = () => setZoomDrawn((n) => n + 1);
  const fileZoom = zoomable ? fileZooms.get(zoomable.path) : 1;
  const zoomScroll = React.useRef(null); // { path, top }: where the pane scrolls once the file is drawn at its new zoom
  const zoomFile = (to, at) => {
    const host = viewRef.current;
    if (!zoomable) return;
    const from = fileZooms.get(zoomable.path);
    if (Math.abs(to - from) < 0.001) return;
    zoomScroll.current = host ? { path: zoomable.path, top: anchoredScroll(host.scrollTop, at == null ? host.clientHeight / 2 : at, from, to) } : null;
    fileZooms.set(zoomable.path, to);
    zoomed();
  };
  const k = kindOf(tab.url); // under a pdf: the page that led to it
  const page = !pdf && !view && (isPage(k) || !!tab.opened);
  const blank = !pdf && !view && !page && k.kind === 'blank' && !tab.restore; // (a tab given back shows nothing while it opens)
  const web = tab.web;
  const failed = page && web && web.error ? web.error : null;
  // A saved page whose address cannot be reached (no network, the site gone) shows the copy kept of it (2026-11-21): the
  // tab goes to the copy's file, once for that failure, and the address field then says so by showing the file.
  const fallBack = failed && keepsCopy(tab.row) && addressKey(failed.url || '') === addressKey(tab.row.url) ? tab.row : null;
  React.useEffect(() => {
    if (fallBack) readPath(tab.id, fallBack.path, fallBack.id);
  }, [tab.id, fallBack ? fallBack.id : null, failed ? failed.code : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // A sandbox's preview waits for its first page (2026-10-04): asleep, it can take seconds to wake and its first load can
  // fail meanwhile. "Waking…" shows in its place, a failed load is retried, and after a minute Couldn't load says so.
  const sandboxes = useSandboxes();
  const previewId = page && sandboxes ? previewLibraryId(sandboxes.items, (failed && failed.url) || (web && web.url) || tab.url) : null;
  const previewRow = previewId && sandboxes.library ? sandboxes.library.find((row) => row.id === previewId) || null : null;
  const [waits, setWaits] = React.useState({}); // tab id → when its preview's first page began to be waited for
  const [now, setNow] = React.useState(() => Date.now());
  const waitSince = waits[tab.id] || 0;
  const wait = previewWait({ preview: !!previewId, web, since: waitSince, now: Math.max(now, waitSince) });
  const showing = visible && page && !failed && !occluded && !wait;
  usePreviewTouch((web && web.url) || tab.url, visible && page); // a repository's live preview in use stays awake
  // Where the tab is, as the address field shows it: a file by its path (a docx too, though a page made from it is shown).
  const shownUrl = pdf ? (pdf.input || pdf.url) : tab.file && tab.file.path ? tab.file.path : tab.restore && tab.restore.address ? tab.restore.address : tab.url;
  const shownDraft = stripScheme(shownUrl);

  const update = React.useCallback((id, fn) => setTabs((current) => current.map((t) => (t.id === id ? fn(t) : t))), []);

  // The thing in front, for the library: its address or path, and for a pdf from the web its bytes (Save keeps a copy).
  const pageInput = pdf ? (pdf.error ? null : pdf.input || (DISK_URL.test(pdf.url) ? stripScheme(pdf.url) : pdf.url))
    : view ? (view.path && view.kind !== 'error' && view.kind !== 'loading' ? view.path : null)
      : tab.file && tab.file.kind === 'doc' ? tab.file.path
        : page ? ((web && web.url) || tab.url) : null;
  const pageTitle = tab.row ? tab.row.name : pdf ? pdf.name : view || (tab.file && tab.file.kind === 'doc') ? (tab.file.name || basename(pageInput)) : page ? ((web && web.title) || stripScheme(pageInput || '')) : '';
  const savable = !!pageInput && !/^about:/i.test(pageInput) && kindOf(pdf ? pdf.url : tab.url).kind !== 'local';
  const pdfBytes = pdf && !pdf.rowId && WEB_URL.test(pdf.url) ? pdf.bytes : null;
  // a page from the web in this tab's view, which Save can keep whole (MATH-17): the tab names it to main
  const webPage = page && WEB_URL.test(pageInput || '');
  // Boxes (MATH-70): a page whose ink is kept can be boxed; which tab has the drawing layer, and the box last removed.
  const boxable = page && !failed && !wait && !!web && (WEB_URL.test(web.url || '') || DISK_URL.test(web.url || '')) && !isPreviewAddress(web.url || '');
  const [boxing, setBoxing] = React.useState(null);
  const [boxRemoved, setBoxRemoved] = React.useState(null); // { id (the tab), markId }
  const boxTimer = React.useRef(0);
  React.useEffect(() => {
    if (!api.onBrowserBoxing) return undefined;
    const offBoxing = api.onBrowserBoxing(({ id, on }) => setBoxing((current) => (on ? id : current === id ? null : current)));
    const offRemoved = api.onBrowserBoxRemoved(({ id, markId }) => {
      clearTimeout(boxTimer.current);
      setBoxRemoved({ id, markId });
      boxTimer.current = setTimeout(() => setBoxRemoved(null), REMOVED_MS);
    });
    const offRestored = api.onBrowserBoxRestored(({ id }) => setBoxRemoved((current) => (current && current.id === id ? null : current)));
    return () => { offBoxing(); offRemoved(); offRestored(); clearTimeout(boxTimer.current); };
  }, []);
  React.useEffect(() => { if (onPage) onPage(savable ? { input: pageInput, title: pageTitle || stripScheme(pageInput), bytes: pdfBytes || null, tabId: tab.id, webPage } : null); }, [savable, pageInput, pageTitle, pdfBytes, tab.id, webPage, onPage]);
  React.useEffect(() => { if (onFront) onFront(tab.item || null); }, [tab.item, onFront]);
  // Where every tab is, a file by its path (2026-10-14): the editor greys a Create row while its file is open here.
  const tabPlaces = tabs.map((t) => (t.file && t.file.path) || (t.pdf && t.pdf.input) || (/^file:/i.test(t.url || '') ? t.url : '') || '').join('\n');
  React.useEffect(() => { if (onTabs) onTabs(tabPlaces ? tabPlaces.split('\n').filter(Boolean) : []); }, [tabPlaces, onTabs]);
  React.useEffect(() => { setSaving(false); }, [tab.id, pageInput]);
  // The card closes on a press anywhere else.
  React.useEffect(() => {
    if (!saving) return undefined;
    const away = (event) => { if (![saveCard, saveButton].some((r) => r.current && r.current.contains(event.target))) setSaving(false); };
    document.addEventListener('mousedown', away, true);
    return () => document.removeEventListener('mousedown', away, true);
  }, [saving]);
  const saveState = save && savable ? save.state : null;
  // A file @create made (2026-10-14): Save puts it in the library at once (no card); once there it is "✓ Saved", and the
  // address reads where the library keeps it ("Library / Assets / <name>", save.crumb) until the address is typed in.
  const made = saveState === 'made' || saveState === 'made-saved';
  // One press saves (2026-11-17, Hudson: "make the save button auto save to project i shouldnt have to like press
  // something twice"): a page the library does not hold goes into it under its title and into this project, at once.
  // Until then the press opened the card below, and a second press on its Workspace button saved. The card is still
  // there for what it alone does, a name of one's own or the library without the project: ⌥ and a press opens it.
  const [adding, setAdding] = React.useState(false);
  const onSaveClick = (event) => {
    if (saveState === 'made') { save.onSave(); return; }
    if (saveState === 'none') {
      if (event && event.altKey) { setSaving((open) => !open); return; }
      if (adding) return;
      setSaving(false);
      setAdding(true);
      Promise.resolve().then(() => save.onSave(pageTitle || stripScheme(pageInput), true)).catch((error) => { if (onError) onError(error); }).finally(() => setAdding(false));
    } else if (saveState === 'lib') save.onLink().catch(() => {});
  };

  /* ------------------------------------------- a source's annotation settings and guide sections (2026-11-11) */
  // What the tab in front shows that can be annotated (model/stage.js tabSource: a pdf, a page in a native view) and the
  // one string it is known by here; a page's is read once its address has settled (not while it loads or redirects).
  const source = tabSource(tab);
  const srcKey = sourceKey(source);
  const loadKey = source && !(page && web && web.loading) ? srcKey : '';
  const annot = tab.annot && tab.annot.key === srcKey ? tab.annot : null; // { key, style, own, sectionsHidden }
  const sectionsHere = tab.sections && tab.sections.length && (!tab.sectionsKey || tab.sectionsKey === srcKey) ? tab.sections : null;
  const sectionsShown = !!sectionsHere && !(annot && annot.sectionsHidden);
  const [annotMenu, setAnnotMenu] = React.useState(null); // { x, y }: the sliders button's right and bottom, while its menu is open
  const slidersRef = React.useRef(null);
  const [sectionsTick, setSectionsTick] = React.useState(0); // bumped a moment after a document changes
  const [settingsTick, setSettingsTick] = React.useState(0); // bumped when any window changes a source's settings
  React.useEffect(() => {
    if (!loadKey || !visible || typeof api.guideSections !== 'function') return undefined;
    let live = true;
    const id = tab.id;
    Promise.resolve(api.guideSections(projectId, source)).catch(() => null).then((list) => {
      if (live && Array.isArray(list)) update(id, (t) => withFoundSections(t, loadKey, list));
    });
    return () => { live = false; };
  }, [loadKey, tab.id, visible, sectionsTick, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const takeSettings = React.useCallback((id, key, settings) => {
    if (!settings || typeof settings !== 'object') return;
    const annot = { key, style: settings.style || null, own: !!settings.own, sectionsHidden: !!settings.sectionsHidden, curiusOff: !!settings.curiusOff };
    update(id, (t) => (sourceKey(tabSource(t)) === key ? { ...t, annot } : t));
  }, [update]);
  React.useEffect(() => {
    if (!loadKey || typeof api.annotationSettings !== 'function') return undefined;
    let live = true;
    const id = tab.id;
    Promise.resolve(api.annotationSettings(source)).catch(() => null).then((settings) => { if (live) takeSettings(id, loadKey, settings); });
    return () => { live = false; };
  }, [loadKey, tab.id, settingsTick, takeSettings]); // eslint-disable-line react-hooks/exhaustive-deps
  // Any window's change to a source's settings: every tab holding that source takes them, and the tab in front reads its
  // own again (a new style is the default for every source with none of its own).
  React.useEffect(() => {
    if (typeof api.onAnnotationSettings !== 'function') return undefined;
    return api.onAnnotationSettings((change) => {
      const { where, settings } = change || {};
      if (!where || !settings || typeof settings !== 'object') return;
      setTabs((current) => {
        let changed = false;
        const next = current.map((t) => {
          const mine = tabSource(t);
          if (!sameSource(mine, where)) return t;
          changed = true;
          return { ...t, annot: { key: sourceKey(mine), style: settings.style || null, own: !!settings.own, sectionsHidden: !!settings.sectionsHidden } };
        });
        return changed ? next : current;
      });
      setSettingsTick((n) => n + 1);
    });
  }, []);
  // A guide written or edited anywhere (another window's save, an answer arriving, Clear, a project changed): the sections
  // are read again once the documents have been still for SECTIONS_RELOAD_MS.
  React.useEffect(() => {
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(() => setSectionsTick((n) => n + 1), SECTIONS_RELOAD_MS); };
    const offDoc = typeof api.onDocChanged === 'function' ? api.onDocChanged(later) : null;
    const offProject = typeof api.onProjectChanged === 'function' ? api.onProjectChanged(later) : null;
    return () => { clearTimeout(timer); if (typeof offDoc === 'function') offDoc(); if (typeof offProject === 'function') offProject(); };
  }, []);
  // A web page is given its sections to tint (main's browser views, api.browserSections), [] while they are hidden or it
  // has none; again whenever it has loaded, as a new document drops what the last one was given.
  const pageSections = page && loadKey && web && web.url && !web.loading ? JSON.stringify(sectionsShown ? sectionsHere : []) : '';
  React.useEffect(() => {
    if (!pageSections || typeof api.browserSections !== 'function') return;
    quiet(Promise.resolve(api.browserSections(tab.id, JSON.parse(pageSections))));
  }, [tab.id, pageSections, web && web.url]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { setAnnotMenu(null); }, [tab.id, srcKey]);
  // Curius (2026-11-11): while it is connected, a web page's menu has its switch; a pdf's too when it has an address on
  // the web (2026-11-12: its highlights go there as a page's do, main/curius/curius.cjs `paper`).
  // 2026-11-22: its two switches (write, read) are in the menu too, and with reading on the page in front says who saved
  // it on Curius (`curiusPage`: main asks Curius once for a page, curius.cjs network).
  const [curiusNow, setCuriusNow] = React.useState(null); // the connection's status
  React.useEffect(() => {
    if (typeof api.curiusStatus !== 'function') return undefined;
    let live = true;
    api.curiusStatus().then((status) => { if (live) setCuriusNow(status || null); }).catch(() => {});
    const off = typeof api.onCurius === 'function' ? api.onCurius((status) => { if (live && status) setCuriusNow(status); }) : () => {};
    return () => { live = false; off(); };
  }, []);
  const curiusOn = !!(curiusNow && curiusNow.connected);
  const setCuriusOption = (key, on) => {
    if (typeof api.curiusOptions !== 'function') return;
    setCuriusNow((now) => (now ? { ...now, [key]: on } : now));
    Promise.resolve(api.curiusOptions({ [key]: on })).then((status) => {
      if (status) setCuriusNow(status);
      // the website not switched on (its folder not chosen, or one that cannot take readings): why, said
      if (key === 'site' && on && status && !status.site && status.error && onError) onError(new Error(status.error));
    }, (error) => { if (onError) onError(error); });
  };
  // The ad blocker (2026-11-30, main/browser/adblock.cjs): a web page's menu has its switch, the same one Settings ›
  // Stage has; a switch in either (or another window) is heard here.
  const [adblockOn, setAdblockOn] = React.useState(null); // null until main says, or an app without it
  React.useEffect(() => {
    if (typeof api.adblock !== 'function') return undefined;
    let live = true;
    api.adblock().then((value) => { if (live) setAdblockOn(!(value && value.on === false)); }).catch(() => {});
    const off = typeof api.onAdblock === 'function' ? api.onAdblock((value) => { if (live && value) setAdblockOn(value.on !== false); }) : () => {};
    return () => { live = false; off(); };
  }, []);
  const setAdblock = (on) => {
    if (typeof api.setAdblock !== 'function') return;
    setAdblockOn(on);
    Promise.resolve(api.setAdblock(on)).then((value) => { if (value) setAdblockOn(value.on !== false); }, (error) => { setAdblockOn(!on); if (onError) onError(error); });
  };
  const pdfRow = pdf && pdf.rowId ? (library || []).find((r) => r && r.id === pdf.rowId) || null : null;
  const pdfAddress = pdf ? (pdfRow ? pdfRow.url || '' : pdf.url || '') : '';
  const curiusHere = curiusOn && (pdf ? /^https?:/i.test(pdfAddress) : !!web && /^https?:/i.test(web.url || ''));
  const setCurius = (on) => {
    if (!source) return;
    const id = tab.id, key = srcKey, where = source;
    update(id, (t) => ({ ...t, annot: { key, own: false, style: null, ...(t.annot && t.annot.key === key ? t.annot : {}), curiusOff: !on } }));
    Promise.resolve(api.setCuriusOff(where, !on)).then((settings) => takeSettings(id, key, settings), (error) => { if (onError) onError(error); });
  };
  // Who saved the page in front on Curius, and how many highlights it has there: asked when the page, the connection,
  // reading or the page's own switch changes; nothing while reading is off.
  const curiusReads = curiusOn && curiusNow.read !== false && !pdf && !!web && /^https?:/i.test(web.url || '') && !(web && web.loading) && !(annot && annot.curiusOff);
  const curiusAddress = curiusReads ? web.url : '';
  const [curiusPage, setCuriusPage] = React.useState(null); // { url, people, highlights }
  React.useEffect(() => {
    if (!curiusAddress || typeof api.curiusPage !== 'function') { setCuriusPage(null); return undefined; }
    let live = true;
    Promise.resolve(api.curiusPage(curiusAddress)).then((got) => { if (live) setCuriusPage(got ? { url: curiusAddress, ...got } : null); }, () => { if (live) setCuriusPage(null); });
    return () => { live = false; };
  }, [curiusAddress, !!(curiusNow && curiusNow.everyone)]); // (asked again when whose highlights show changes)
  const curiusOthers = curiusPage && curiusPage.url === curiusAddress ? (curiusPage.people || []).filter((person) => !person.me) : [];
  const closeAnnotMenu = React.useCallback(() => setAnnotMenu(null), []);
  // A style picked in the menu: the tab's at once, then main's answer (which every window hears).
  const pickStyle = (style) => {
    if (!source) return;
    const id = tab.id, key = srcKey, where = source;
    update(id, (t) => ({ ...t, annot: { key, sectionsHidden: !!(t.annot && t.annot.key === key && t.annot.sectionsHidden), curiusOff: !!(t.annot && t.annot.key === key && t.annot.curiusOff), style, own: true } }));
    Promise.resolve(api.setAnnotationStyle(where, style)).then((settings) => takeSettings(id, key, settings), (error) => { if (onError) onError(error); });
  };
  // The suggested sections shown or hidden, for the source wherever it is open (main keeps it: set-sections-hidden).
  const showSections = (on) => {
    if (!source) return;
    const id = tab.id, key = srcKey, where = source;
    update(id, (t) => ({ ...t, annot: { key, own: false, style: null, ...(t.annot && t.annot.key === key ? t.annot : {}), sectionsHidden: !on } }));
    if (pdf && paperRef.current) {
      const active = sectionsHere && tab.activeSection >= 0 ? sectionsHere[tab.activeSection] : null;
      if (!on) paperRef.current.clearSection();
      else if (active) paperRef.current.showSection(active.find, active.to);
    }
    Promise.resolve(api.setSectionsHidden(where, !on)).then((settings) => takeSettings(id, key, settings), (error) => { if (onError) onError(error); });
  };

  /* -------------------------------------------------------------------------------------------- tabs */

  const dropTab = React.useCallback((id) => {
    setTabs((current) => {
      const at = current.findIndex((t) => t.id === id);
      if (at < 0) return current;
      const rest = current.filter((t) => t.id !== id);
      if (!rest.length) {
        const fresh = blankTab();
        setActiveId(fresh.id);
        return [fresh];
      }
      const gone = current[at];
      setActiveId((active) => {
        const front = current.findIndex((t) => t.id === (active || current[0].id));
        if (front !== at) return active;
        const back = rest.find((t) => t.id === gone.from); // back to the tab that opened it, as a sign-in expects
        return back ? back.id : rest[afterClose(current.length, front, at)].id;
      });
      return rest;
    });
  }, []);

  // A tab a page opened arrives with its view already made (id); nothing else is loaded here. `background` (the link
  // that asked for it was ⌘-clicked): behind the page being read.
  const adoptTab = React.useCallback((url, id, from, background = false) => {
    const next = { ...blankTab(), id, url: url || 'about:blank', from: from || null, opened: true };
    setTabs((current) => [...current, next]);
    if (!background) setActiveId(next.id);
  }, []);

  // Where something being opened goes (model/stage.js placeTab); answers the tab's id, or null when it was open already.
  // `find`: a passage to find there once it is ready, given to the new tab or to the one that comes forward; `to`, where its section ends.
  // `newTab` (a ⌘-click on a link): a tab of its own, even when one shows it already. `sections`: an @discover guide's for
  // the paper, which come with the passage and replace the tab's (model/stage.js withPassage). `background` (a ⌘-click on
  // a link in a page, 2026-11-14): a tab added stays behind the one in front, as in any browser; one that takes the place
  // of the tab in front (a blank one, or at the most tabs) is in front as it was.
  const claim = (key, find = '', to = '', { newTab = false, sections = null, also = '', page = null, background = false } = {}) => {
    const current = tabsRef.current;
    const front = Math.max(0, current.findIndex((t) => t.id === (frontRef.current || current[0].id)));
    const place = placeTab(current, front, key, { newTab, also });
    if (place.focus != null) {
      const id = current[place.focus].id;
      frontRef.current = id;
      setActiveId(id);
      if (find) update(id, (t) => withPassage(t, find, to, sections, page));
      return null;
    }
    const fresh = withPassage({ ...blankTab(), claimed: true }, find, to, sections, page);
    if (place.replace != null) {
      const old = current[place.replace];
      quiet(api.browserClose(old.id));
      tabsRef.current = current.map((t) => (t.id === old.id ? fresh : t));
      setTabs((list) => list.map((t) => (t.id === old.id ? fresh : t)));
    } else {
      tabsRef.current = [...current, fresh];
      setTabs((list) => [...list, fresh]);
      if (background) return fresh.id;
    }
    frontRef.current = fresh.id;
    setActiveId(fresh.id);
    return fresh.id;
  };

  /* -------------------------------------------------------------------------------------------- loading */

  // A page main refuses (a file outside the home directory) fails like one that did not load.
  const load = (id, url) => api.browserOpen(id, url).catch((error) => update(id, (t) => ({ ...t, web: { ...(t.web || {}), id, url, error: { code: 0, description: errorMessage(error), url } } })));

  // A pdf's ink: a library row's own, else kept by the pdf's address.
  const readInk = (id, bytes, rowId, url) => {
    const read = rowId ? api.readAnnotations(rowId) : api.readPageAnnotations(url);
    read.catch(() => null).then((marks) => update(id, (t) => (t.pdf && t.pdf.bytes === bytes ? { ...t, pdf: { ...t.pdf, marks: marks || {} } } : t)));
  };

  // What main read at a path (stage-file) goes into the tab: a pdf to the viewer, a page (or a docx made one) to the view,
  // anything else drawn here.
  const apply = (id, result, rowId) => {
    if (result.kind === 'pdf') {
      const seq = (pdfSeq.current += 1);
      update(id, (t) => ({ ...t, url: 'about:blank', file: null, pdfForward: null, pdf: { url: result.url, input: t.row ? (t.row.url || t.row.path) : result.path, name: t.row ? t.row.name : result.name, under: 'about:blank', seq, loading: false, bytes: result.bytes, error: '', marks: undefined, rowId: rowId || null } }));
      readInk(id, result.bytes, rowId, result.url);
      return;
    }
    if (result.kind === 'page' || result.kind === 'doc') {
      update(id, (t) => ({ ...t, url: result.url, pdf: null, pdfForward: null, opened: false, file: result.kind === 'doc' ? result : null, web: t.web ? { ...t.web, error: null } : null }));
      load(id, result.url);
      return;
    }
    update(id, (t) => ({ ...t, url: 'about:blank', pdf: null, pdfForward: null, file: result }));
  };

  const readPath = (id, input, rowId) => {
    update(id, (t) => ({ ...t, url: 'about:blank', pdf: null, pdfForward: null, file: { kind: 'loading', path: input, name: basename(input) } }));
    api.stageFile(projectId, input)
      .then((result) => apply(id, result, rowId)) // a tab closed meanwhile is simply not there to update
      .catch((error) => update(id, (t) => ({ ...t, file: { kind: 'error', path: input, name: basename(input), message: errorMessage(error) } })));
  };

  // A library row in a tab of its own: its file when it has one (read here), else its address, else its folder.
  const showRow = (id, row) => {
    if (isGithubSignIn(row.url) && !row.path) { quiet(api.openExternal(row.url)); return; }
    update(id, (t) => ({ ...t, item: row.id, row }));
    if (row.type === 'pdf' && row.path) {
      const seq = (pdfSeq.current += 1);
      update(id, (t) => ({ ...t, url: 'about:blank', file: null, pdf: { url: row.url || fileUrl(row.path), input: row.url || row.path, name: row.name, under: 'about:blank', seq, loading: true, bytes: null, error: '', marks: undefined, rowId: row.id } }));
      api.readLibraryFile(row.id).then((file) => {
        update(id, (t) => (t.pdf && t.pdf.seq === seq ? { ...t, pdf: { ...t.pdf, loading: false, bytes: file.bytes } } : t));
        readInk(id, file.bytes, row.id, null);
      }).catch((error) => update(id, (t) => (t.pdf && t.pdf.seq === seq ? { ...t, pdf: { ...t.pdf, loading: false, error: errorMessage(error) } } : t)));
      return;
    }
    // (a picture kept with the address it was dragged from shows its copy, as a saved pdf does: MATH-19; a saved page
    // opens where it came from, 2026-11-21: model/stage.js opensAtAddress)
    if (opensAtAddress(row)) { update(id, (t) => ({ ...t, url: row.url, file: null, pdf: null })); load(id, row.url); return; }
    if (row.path) readPath(id, row.path, row.id);
    else if (row.folder_path) readPath(id, row.folder_path, row.id);
  };

  // Typed (or picked) into the tab in front: a path is read, anything else is where the page goes.
  const navigate = async (id, input) => {
    if (isGithubSignIn(kindOf(input).url)) { await api.openExternal(kindOf(input).url); setTyping(false); setDraft(stripScheme(tab.url)); return; }
    // the address field is the front tab's: a tab loading behind it (a ⌘-clicked link) writes nothing there
    const showDraft = (value) => { if ((frontRef.current || tabsRef.current[0].id) === id) setDraft(value); };
    update(id, (t) => ({ ...t, pdf: null, pdfForward: null, item: null, row: null }));
    let next = kindOf(input);
    const path = next.kind === 'disk' || next.kind === 'file' || (!hasScheme(input) && next.kind !== 'local' && next.kind !== 'sandbox' && next.kind !== 'blank' && looksLikePlace(input) && /^[.~/]|\.[a-z0-9]{1,8}(?:[#?].*)?$/i.test(input) && !/\.(com|org|net|io|dev|ai|app|edu|gov|co|xyz|me)(?:[/:#?].*)?$/i.test(input));
    if (path) {
      const place = next.kind === 'disk' ? next.url : input;
      try {
        const result = await api.stageFile(projectId, place);
        apply(id, result, null);
        showDraft(stripScheme(result.path || place));
        return;
      } catch (error) {
        if (next.kind === 'file' || next.kind === 'disk') {
          update(id, (t) => ({ ...t, url: 'about:blank', file: { kind: 'error', path: input, name: basename(input), message: errorMessage(error) } }));
          showDraft(input);
          return;
        }
        next = kindOf(`https://${input}`); // `report.html` that is no file here: a site after all
      }
    }
    if (isPage(next)) load(id, next.url);
    update(id, (t) => ({ ...t, opened: false, file: null, url: next.url || input, web: isPage(next) && t.web ? { ...t.web, error: null } : t.web }));
    showDraft(stripScheme(next.url || input));
  };

  // Opened from elsewhere — the sidebar, an @mention, a link in the document or the terminal, the all-projects screen.
  const openRow = (row, find = '', to = '', options = {}) => {
    if (isGithubSignIn(row.url) && !row.path) { quiet(api.openExternal(row.url)); return; }
    // Open already (MATH-16): its tab comes to the front as it was left, where it was read to; ⌘-click opens another.
    const where = opensAtAddress(row) && row.type !== 'pdf' ? row.url : row.path ? fileUrl(row.path) : row.url || '', also = where && addressKey(where) ? `l:${addressKey(where)}` : '';
    const id = claim(`i:${row.id}`, find, to, { ...options, also });
    if (id) showRow(id, row);
  };
  // A link with a passage to a library row opens the row (its ink shows); any link opens its address without the passage.
  // `{ newTab: true }`: a ⌘-click, in a tab of its own.
  const openInput = (input, options = {}) => {
    const plan = linkPlan(input, library);
    if (plan.row) { openRow(plan.row, plan.find, plan.to, { ...options, page: plan.page }); return; }
    const k0 = kindOf(plan.address);
    if (isGithubSignIn(k0.url)) { quiet(api.openExternal(k0.url)); return; }
    const id = claim(plan.key, plan.find, plan.to, { ...options, page: plan.page });
    if (id) void navigate(id, plan.address);
  };
  // A file inside a library folder, mentioned (MATH-22): its tab, as a file from the computer has, unless one is open already.
  const openFile = (file, options = {}) => {
    const id = claim(`l:${addressKey(fileUrl(file))}`, '', '', options);
    if (id) readPath(id, file, null);
  };
  // Files from the computer open as tabs of their own; + Save is what puts them in the library.
  const openPaths = (paths) => {
    for (const file of paths) {
      const id = claim(`l:${addressKey(fileUrl(file))}`);
      if (id) readPath(id, file, null);
    }
  };
  const chooseFiles = async () => {
    setTyping(false);
    if (addressRef.current) addressRef.current.blur();
    try { const paths = await api.pickLibraryPaths(); if (paths && paths.length) openPaths(paths); } catch (error) { if (onError) onError(error); }
  };

  const newTab = () => {
    const fresh = blankTab();
    setTabs((current) => [...current, fresh]);
    setActiveId(fresh.id);
    setDraft('');
    setFinding(false);
    // the caret goes to the address, once the new tab is in front
    const go = () => { if (addressRef.current) { addressRef.current.focus({ preventScroll: true }); addressRef.current.select(); } };
    requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
  };
  // The tabs closed by hand, the last one last, as what brings each back (model/stage.js closedEntry): ⌘⇧T, as in a
  // browser (Hudson, 2026-11-15: "cmd + shift + t should bring back a closed tab"). Kept while the workspace is open.
  const closed = React.useRef([]);
  const closeTab = (id) => {
    const gone = tabsRef.current.find((t) => t.id === id), entry = gone ? closedEntry(gone) : null;
    if (entry) closed.current = [...closed.current, entry].slice(-CLOSED_MAX);
    quiet(api.browserClose(id)); dropTab(id); setHover(null);
  };
  // The tab closed last comes back in a tab of its own, in front; a lone tab nothing was opened in gives way to it.
  const reopenTab = () => {
    const entry = closed.current[closed.current.length - 1];
    if (!entry) return false;
    closed.current = closed.current.slice(0, -1);
    const back = { ...blankTab(), restore: { ...entry } };
    setTabs((current) => (current.length === 1 && current[0].url === 'about:blank' && !current[0].item && !current[0].file && !current[0].pdf && !current[0].restore ? [back] : [...current, back]));
    setActiveId(back.id);
    setTyping(false);
    return true;
  };
  const select = (t) => { setActiveId(t.id); setTyping(false); setHover(null); };

  // ⌘1–9 (MATH-12, 2026-10-06): the Stage's n-th tab, when the Stage is what was last clicked (Workspace decides).
  const tabAt = (index) => { const t = tabs[index]; if (!t) return false; select(t); return true; };
  // What is in front (MATH-27, 2026-10-06), for @bart's <stage>: { rowId, url, page, kind }, a pdf's page the one in view.
  // A web page (MATH-54) is { kind: 'web', url, title, tab }: where the tab is now and what the page calls itself (main finds
  // the library's row and the ink by the address; a sandbox preview's is not kept), and the tab, whose selection and
  // picture main asks for (build 3a).
  const front = () => {
    const t = tabsRef.current.find((x) => x.id === frontRef.current) || tabsRef.current[0];
    if (!t) return null;
    const p = t.pdf;
    if (!p && !t.file && (isPage(kindOf(t.url)) || t.opened)) { // a file (one drawn here, a docx made a page) is no web page
      const url = (t.web && t.web.url) || t.url;
      if (url && url !== 'about:blank') return url.length > 4096 ? null : { kind: 'web', url, title: (t.web && t.web.title) || (t.row && t.row.name) || '', tab: t.id };
    }
    if (!p || p.error || (!p.rowId && !p.url)) return { rowId: null, url: null, page: 1, kind: t.file ? 'file' : 'page' };
    if (!p.rowId && String(p.url).length > 4096) return null; // past what main takes
    const viewer = paperRef.current;
    const page = viewer && typeof viewer.currentPage === 'function' ? viewer.currentPage() : 0;
    return { rowId: p.rowId || null, url: p.rowId ? null : p.url, page: page > 0 ? page : 1, kind: 'pdf' };
  };
  // What is in front, for the capture bar (2026-11-22): what it is called, its address or path (what ⌘S saves), the
  // library's row when it is one, and the tab (a web page's selection is asked of its view by main).
  const shown = () => (pageInput ? { kind: pdf ? 'pdf' : page ? 'web' : 'file', title: pageTitle || stripScheme(pageInput), input: pageInput, rowId: (tab.row && tab.row.id) || (pdf && pdf.rowId) || null, tab: tab.id, savable } : null);
  React.useImperativeHandle(ref, () => ({ openRow, openInput, openPaths, openFile, newTab, closeTab: () => closeTab(tab.id), tabAt, front, shown }));

  /* ------------------------------------------------------------------- @bart on a highlight (MATH-27) */
  // A finished answer onto its mark: the viewer in front adds it when it shows that pdf, and every tab holding the pdf
  // takes it, so none brought forward later saves its ink without it. Main has put it in the ink kept on disk already
  // (library.addMarkAnswer). A mark gone meanwhile takes nothing, and an answer already there is not added again: the
  // window that asked hears it twice (the ask's answer and main's paper-ask-done).
  const landAnswer = (where, page, markId, entry) => {
    const front = tabsRef.current.find((t) => t.id === frontRef.current) || tabsRef.current[0];
    const viewer = paperRef.current;
    if (front && samePdf(front.pdf, where) && viewer && typeof viewer.addAsk === 'function') viewer.addAsk(page, markId, entry);
    setTabs((current) => {
      let changed = false;
      const next = current.map((t) => {
        if (!t.pdf || !t.pdf.marks || !samePdf(t.pdf, where)) return t;
        const marks = withAsk(t.pdf.marks, page, markId, entry);
        if (marks === t.pdf.marks) return t;
        changed = true;
        return { ...t, pdf: { ...t.pdf, marks } };
      });
      return changed ? next : current;
    });
  };
  // How a question from a highlight ended, told to every window by main: its answer lands here too (landAnswer).
  const landRef = React.useRef(landAnswer);
  landRef.current = landAnswer;
  React.useEffect(() => {
    if (!api.onPaperAskDone) return undefined;
    return api.onPaperAskDone((done) => {
      // a web page's mark (MATH-54, `page` null) is no pdf's: main has put its answer in the page's ink
      if (done && done.entry && done.markId && done.page != null && (done.rowId || done.url)) landRef.current(done.rowId ? { rowId: done.rowId } : { url: done.url }, done.page, done.markId, done.entry);
    });
  }, []);
  // A box's card (MATH-70 build 2): its asks and Stops, through what the workspace gave; what runs goes back to main.
  const boxHandlers = React.useRef(null);
  // A link in a note's answer, in a pdf's popup or a web page's (main's card): a citation of a project's document or a note
  // goes beside the document (Workspace openCited), anything else to a tab of its own here, the page with its notes kept.
  const openAnswerLink = (href) => { if (!(onOpenCited && onOpenCited(href))) openInput(href, { newTab: true }); };
  boxHandlers.current = { onAsk, onStopAsk, onDismissAsk, pendingAsks, onContinueAsk, onOpenItem, library, openAnswerLink };
  // Where Continue goes, for a web note's popup to say (main's browser views; a pdf's popup takes the prop).
  React.useEffect(() => { if (typeof api.browserContinueIn === 'function') api.browserContinueIn(continueIn === 'note' ? 'note' : 'project').catch(() => {}); }, [continueIn]);
  React.useEffect(() => {
    if (!api.onBrowserBoxAsk) return undefined;
    // a highlight's card (2026-10-18, a selection's) sends its quote and the page's text around it; a box's has none
    const offAsk = api.onBrowserBoxAsk(({ markId, url, title, question, note, turns, quote, pageText, agent }) => {
      const h = boxHandlers.current;
      if (h.onAsk && markId && url && question) void h.onAsk({ markId, source: 'web', url, agent: agent === 'create' ? 'create' : 'bart', question, note: note || '', turns: turns || [], quote: typeof quote === 'string' ? quote : '', pageText: typeof pageText === 'string' ? pageText : '', paper: title || '' });
    });
    const offStop = api.onBrowserBoxStop(({ askId }) => {
      const h = boxHandlers.current, held = (h.pendingAsks || []).find((p) => p && p.askId === askId);
      if (held && held.error != null) { if (h.onDismissAsk) h.onDismissAsk(askId); } else if (h.onStopAsk && askId) h.onStopAsk(askId);
    });
    // Continue in project from a page note's popup (2026-11-11, main's browser/views.cjs `browser:box-continue`): as a
    // pdf's answer continues, its paper the page.
    const offContinue = api.onBrowserBoxContinue ? api.onBrowserBoxContinue(({ markId, url, title, quote, question, answer, foot }) => {
      const h = boxHandlers.current;
      if (h.onContinueAsk && markId) h.onContinueAsk({ markId, quote: quote || '', question: question || '', answer: answer || '', foot: foot || '', paper: { name: title || '', rowId: null, url: url || null } });
    }) : () => {};
    // a mention clicked in a page's note opens its row, as one in a pdf's note does
    const offItem = api.onBrowserOpenItem ? api.onBrowserOpenItem(({ id }) => {
      const h = boxHandlers.current, row = (h.library || []).find((r) => r && r.id === id);
      if (row && h.onOpenItem) h.onOpenItem(row);
    }) : () => {};
    // a link or citation clicked in an answer in a page note's popup or a box's card (main's browser/views.cjs `browser:card-link`)
    const offLink = api.onBrowserCardLink ? api.onBrowserCardLink(({ url }) => { if (typeof url === 'string' && url) boxHandlers.current.openAnswerLink(url); }) : () => {};
    return () => { offAsk(); offStop(); offContinue(); offItem(); offLink(); };
  }, []);
  const boxAsks = React.useMemo(() => (pendingAsks || []).filter((p) => p && p.source === 'web' && p.askId && p.markId), [pendingAsks]);
  React.useEffect(() => { if (api.browserBoxAsks) quiet(api.browserBoxAsks(boxAsks)); }, [boxAsks]);
  const askFromPaper = async (p, ask) => {
    if (!onAsk || !p) return;
    const where = pdfWhere(p);
    const entry = await onAsk({ ...ask, ...where, paper: p.name || '' });
    if (entry) landAnswer(where, ask.page, ask.markId, entry);
  };

  /* ------------------------------------------------------------------- kept across ⌘R and quitting (MATH-10) */
  // Main keeps the project's tabs (model/stage.js stageSnapshot) a moment after they change, and at once when the page
  // goes away (⌘R, quitting: no cleanup runs then) or the project closes. Nothing is kept before the kept ones have come
  // back, so the blank tab the Stage starts with never takes their place. They come back (restoreTabs) unshown, each a
  // blank tab with `restore` ({ item } or { address }, and its title), behind anything opened meanwhile.
  const libraryRef = React.useRef(library);
  libraryRef.current = library;
  const restored = React.useRef(false);
  const stageSent = React.useRef(''); // the last tabs given to main, as JSON
  const stageQueued = React.useRef(null);
  const stageTimer = React.useRef(0);
  const flushStage = React.useCallback(() => {
    clearTimeout(stageTimer.current);
    stageTimer.current = 0;
    const value = stageQueued.current;
    stageQueued.current = null;
    if (value) quiet(api.setStage(projectId, value));
  }, [projectId]);
  React.useEffect(() => {
    let live = true;
    api.stage(projectId).catch(() => null).then((saved) => { // a read that fails gives nothing back
      if (!live) return;
      restored.current = true;
      // Merged into the tabs as they are when React applies it (a file may have landed since the last render), one tab
      // made per kept entry however often that is; the tab in front is the kept one, or stays the one it was.
      const made = new Map();
      const make = (entry) => { if (!made.has(entry)) made.set(entry, { ...blankTab(), restore: { ...entry } }); return made.get(entry); };
      let front = null;
      setTabs((current) => {
        const plan = restoreTabs(current, saved, libraryRef.current, make);
        const was = current.find((t) => t.id === frontRef.current) || current[0];
        front = plan.front || (was ? was.id : null);
        return plan.tabs;
      });
      setActiveId((active) => front || active);
    });
    window.addEventListener('pagehide', flushStage);
    return () => { live = false; window.removeEventListener('pagehide', flushStage); flushStage(); };
  }, [projectId, flushStage]);
  React.useEffect(() => {
    if (!restored.current) return;
    const value = stageSnapshot(tabs, activeId);
    const text = JSON.stringify(value);
    if (text === stageSent.current) return;
    stageSent.current = text;
    stageQueued.current = value;
    clearTimeout(stageTimer.current);
    stageTimer.current = setTimeout(flushStage, STAGE_SAVE_MS);
  }, [tabs, activeId, flushStage]);
  // A tab given back opens when it comes forward: a library row as the sidebar opens it (one gone from the library closes),
  // a place as if typed. A place keeps `restore` until it is there, so it is kept and titled meanwhile.
  React.useEffect(() => {
    const entry = tab.restore;
    if (!entry || entry.opening) return;
    const id = tab.id;
    if (entry.item) {
      const row = (libraryRef.current || []).find((r) => r.id === entry.item);
      update(id, (t) => ({ ...t, restore: null }));
      if (row && onStage(row)) showRow(id, row); else dropTab(id);
      return;
    }
    // (kept while it showed a saved page's copy, before a saved page opened at its address: it comes back as the page)
    const saved = copyRowAt(libraryRef.current, entry.address);
    if (saved) { update(id, (t) => ({ ...t, restore: null })); showRow(id, saved); return; }
    update(id, (t) => ({ ...t, restore: { ...entry, opening: true } }));
    navigate(id, entry.address).catch(() => {}).then(() => update(id, (t) => (t.restore ? { ...t, restore: null } : t)));
  }, [tab.id, tab.restore]); // eslint-disable-line react-hooks/exhaustive-deps

  // A tab's pdf from a page: loading, then its bytes (and the ink kept for its address) or why not. A new one is a new viewer.
  const receivePdf = React.useCallback((got) => {
    const fresh = (pdfSeq.current += 1);
    setTabs((current) => current.map((t) => {
      if (t.id !== got.id) return t;
      const seq = t.pdf && t.pdf.loading && t.pdf.url === got.url ? t.pdf.seq : fresh;
      const rowId = t.row && t.row.url && addressKey(t.row.url) === addressKey(got.url) ? t.row.id : null; // a library row that is this pdf's address
      const next = { url: got.url, input: got.url, name: t.row && rowId ? t.row.name : got.name, under: got.under || 'about:blank', seq, loading: !!got.loading, bytes: got.bytes || null, error: got.error || '', marks: undefined, rowId };
      const was = t.pdf || t.pdfForward, same = !!t.pendingFind || (was && addressKey(was.url) === addressKey(got.url)); // a guide's sections are its paper's
      return { ...(same ? t : noSections(t)), url: next.under, pdf: next, pdfForward: null, file: null };
    }));
    if (!got.bytes) return;
    api.readPageAnnotations(got.url).catch(() => null).then((marks) => setTabs((current) => current.map((t) => (
      t.id === got.id && t.pdf && t.pdf.bytes === got.bytes ? { ...t, pdf: { ...t.pdf, marks: marks || {} } } : t
    ))));
  }, []);

  // The page reports where it is; a tab showing a file keeps its own address. When the page under a pdf goes somewhere
  // else (a reload answered with a page), the pdf is gone, and so is Forward to one.
  React.useEffect(() => {
    const offState = api.onBrowserState((state) => setTabs((current) => current.map((t) => {
      if (t.id !== state.id) return t;
      const next = { ...t, web: state, url: (t.opened || isPage(kindOf(t.url))) && state.url ? state.url : t.url };
      const moved = (under) => !state.loading && (state.url || 'about:blank') !== (under || 'about:blank');
      // (a pdf that no page led to — from disk or the library — is not the page's to take away)
      if (t.pdf && !t.pdf.loading && t.pdf.under !== 'about:blank' && moved(t.pdf.under)) next.pdf = null;
      if (t.pdfForward && moved(t.pdfForward.under)) next.pdfForward = null;
      // a page that went elsewhere by a link is no longer the library row the tab was opened with
      if (t.row && t.row.url && state.url && !state.loading && !t.pdf && addressKey(state.url) !== addressKey(t.row.url) && !(t.file && t.file.kind === 'doc')) { next.item = null; next.row = null; }
      if (t.file && t.file.kind === 'doc' && state.url && !state.loading && !DISK_URL.test(state.url)) next.file = null;
      return next;
    })));
    const offPdf = api.onBrowserPdf(receivePdf);
    const offFound = api.onBrowserFound((result) => { const h = keys.current; if (h && h.finding && result.id === h.tabId) setMatches({ matches: result.matches, active: result.active }); });
    const offShortcut = api.onBrowserShortcut(({ name, tab: from }) => { if (keys.current) keys.current.shortcut(name, from); });
    // A tab a page asked for: with its view made (id), adopted; with none (a ⌘-click on a plain link, Open Link in New
    // Tab), opened here as any link is, in a tab of its own.
    const offOpen = api.onBrowserOpenTab(({ url, id, from, background }) => {
      if (id) adoptTab(url, id, from, !!background);
      else if (url && keys.current) keys.current.openInput(url, { newTab: true, background: !!background });
    });
    const offClosed = api.onBrowserClosed(({ id }) => dropTab(id));
    const offLogin = api.onBrowserLogin((request) => setLogins((current) => [...current, request]));
    const offFocus = api.onBrowserFocusAddress(() => { if (addressRef.current) { addressRef.current.focus(); addressRef.current.select(); } });
    const onAsk = (event) => { if (event.detail && event.detail.url && keys.current) keys.current.openInput(event.detail.url); }; // a link clicked in the terminal
    window.addEventListener(OPEN_IN_BROWSER, onAsk);
    return () => { offState(); offPdf(); offFound(); offShortcut(); offOpen(); offClosed(); offLogin(); offFocus(); window.removeEventListener(OPEN_IN_BROWSER, onAsk); quiet(api.browserCloseAll()); };
  }, [adoptTab, dropTab, receivePdf]);

  // The address follows the tab unless it is being typed in.
  React.useEffect(() => {
    if (document.activeElement !== addressRef.current) setDraft(shownDraft);
  }, [tab.id, shownDraft]);

  // Anything marked data-overlay that reaches over the page would sit under the native view.
  React.useEffect(() => {
    if (!visible || !page) { setOccluded(false); return undefined; }
    let timer = 0; // a timer, not a frame: frames stop while the window is covered
    const check = () => {
      timer = 0;
      const slot = slotRef.current;
      if (!slot) return;
      const r = slot.getBoundingClientRect();
      let hit = false;
      for (const overlay of document.querySelectorAll('[data-overlay]')) {
        if (overlay.dataset.findBar) continue; // the find card sits in a band above the page, never over it
        const b = overlay.getBoundingClientRect();
        if (b.width && b.height && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) { hit = true; break; }
      }
      setOccluded(hit);
    };
    const schedule = () => { if (!timer) timer = setTimeout(check, 16); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-overlay'] });
    check();
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [visible, page, tab.id]);

  // Where the page goes, in the window: the placeholder, short of the window's right and bottom edges, where the resize
  // strips are (WindowEdges.jsx). null when there is no place for it.
  const slotRect = () => {
    const slot = slotRef.current;
    if (!slot) return null;
    const r = slot.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    return { x: r.left, y: r.top, width: Math.min(r.width, window.innerWidth - WINDOW_EDGE - r.left), height: Math.min(r.height, window.innerHeight - WINDOW_EDGE - r.top) };
  };
  // Something over the page (a chat window left over the Stage, a menu): the page gives way to a picture of itself.
  const under = visible && page && !failed && !wait && occluded;
  const frontUrl = (web && web.url) || tab.url;
  const snapUrl = React.useRef(''); // the page the picture shown is of
  // The view follows the placeholder; one page shows at a time, and none when there is no place for it.
  React.useLayoutEffect(() => {
    let cancelled = false;
    if (!showing) {
      const url = frontUrl;
      quiet(api.browserHide(under ? { snapshot: true, tab: tab.id, rect: slotRect() } : { snapshot: false }).then((picture) => {
        if (cancelled) return;
        setSnapshot(picture || null);
        snapUrl.current = picture ? url : '';
      }));
      return () => { cancelled = true; };
    }
    const place = () => {
      const at = slotRect();
      if (!at) { quiet(api.browserHide()); return; }
      quiet(api.browserShow(tab.id, at).then(() => { if (!cancelled) setSnapshot(null); }));
    };
    const slot = slotRef.current;
    const observer = new ResizeObserver(place);
    observer.observe(slot);
    if (slot.parentElement) observer.observe(slot.parentElement);
    window.addEventListener('resize', place);
    place();
    return () => { cancelled = true; observer.disconnect(); window.removeEventListener('resize', place); };
  }, [showing, visible, page, !!failed, occluded, tab.id, finding, full]);

  // A page that arrives while something lies over the Stage (2026-11-30, Hudson: "Sometimes websites don't load in the
  // browser and I have to reload the window"): a tab opened, brought forward or gone to another page under a chat
  // window was never shown, so the Stage had no picture of it and showed nothing, or kept the picture of the page before
  // (the address saying one page, the picture another), until the window was reloaded and the chat window with it. Once
  // the page in front has stopped loading, main pictures it where it stands hidden (views.cjs hide's `tab`); a picture
  // of another page is never left standing for it.
  const settled = !!web && !web.loading;
  React.useEffect(() => {
    if (!under || !settled) return undefined;
    let cancelled = false;
    const url = frontUrl;
    quiet(api.browserHide({ snapshot: true, tab: tab.id, rect: slotRect() }).then((picture) => {
      if (cancelled) return;
      if (picture) { setSnapshot(picture); snapUrl.current = url; } else if (snapUrl.current && snapUrl.current !== url) { setSnapshot(null); snapUrl.current = ''; }
    }));
    return () => { cancelled = true; };
  }, [under, settled, frontUrl, tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A local server that is not up yet: keep knocking while its tab is in front.
  React.useEffect(() => {
    if (!visible || k.kind !== 'local' || !failed || failed.code !== ERR_CONNECTION_REFUSED) return undefined;
    const timer = setTimeout(() => quiet(api.browserCommand(tab.id, 'reload')), RETRY_MS);
    return () => clearTimeout(timer);
  }, [visible, k.kind, failed, tab.id]);

  // A preview's first page: the wait starts when its tab is in front, a clock runs while it lasts ("Waking…" from the
  // click, Couldn't load after a minute), and a failed load is tried again every few seconds, never over one still on its way.
  const drawn = !!(web && web.drawn);
  React.useEffect(() => {
    if (previewId && !drawn && !waitSince) setWaits((current) => ({ ...current, [tab.id]: Date.now() }));
  }, [previewId, drawn, waitSince, tab.id]);
  const ticking = !!previewId && !drawn && !!waitSince && wait !== 'failed' && visible;
  React.useEffect(() => {
    if (!ticking) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [ticking]);
  React.useEffect(() => {
    if (!visible || wait !== 'waking' || !failed || (web && web.loading)) return undefined;
    const timer = setTimeout(() => quiet(api.browserCommand(tab.id, 'reload')), WAKE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [visible, wait, failed, web && web.loading, tab.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Retry from Couldn't load: the wait starts over and the page is asked for again.
  const retryPreview = () => {
    setWaits((current) => ({ ...current, [tab.id]: Date.now() }));
    setNow(Date.now());
    const target = (failed && failed.url) || (web && web.url) || tab.url;
    if (target && !/^about:/i.test(target)) load(tab.id, target);
  };

  // Back and forward are the page's own history; from a pdf, the page that led to it, and forward from there is the pdf again.
  const canBack = pdf ? pdf.under !== 'about:blank' || !!(web && web.url) : page ? !!(web && web.canGoBack) : !!(web && web.url);
  const canForward = !pdf && (!!tab.pdfForward || (page && !!(web && web.canGoForward)));
  const back = () => {
    if (!canBack) return;
    if (pdf) update(tab.id, (t) => ({ ...t, pdf: null, pdfForward: t.pdf, url: t.pdf.under !== 'about:blank' ? t.pdf.under : (t.web && t.web.url) || 'about:blank' }));
    else if (page) quiet(api.browserCommand(tab.id, 'back'));
    else update(tab.id, (t) => ({ ...t, file: null, url: t.web.url }));
  };
  const forward = () => {
    if (!canForward) return;
    if (tab.pdfForward) update(tab.id, (t) => ({ ...t, pdf: t.pdfForward, pdfForward: null }));
    else quiet(api.browserCommand(tab.id, 'forward'));
  };
  const loading = page && !!(web && web.loading) && !failed;
  const reload = () => {
    if (pdf) { if (pdf.rowId && tab.row) showRow(tab.id, tab.row); else if (!pdf.loading && WEB_URL.test(pdf.url)) load(tab.id, pdf.url); else if (DISK_URL.test(pdf.url)) readPath(tab.id, stripScheme(pdf.url), null); }
    else if (page) quiet(api.browserCommand(tab.id, loading ? 'stop' : 'reload'));
    else if (tab.file && tab.file.path) readPath(tab.id, tab.file.path, tab.item);
  };

  /* ------------------------------------------------------------------------------------------ the address list */

  // The field hides the scheme; a copy of the address it shows carries it (model/address.js copiedAddress).
  const copyAddress = (event) => {
    const el = event.target, text = draft === shownDraft ? copiedAddress(draft, shownUrl, el.selectionStart, el.selectionEnd) : null;
    if (!text || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    if (event.type === 'cut') { setDraft(draft.slice(el.selectionEnd)); setTyping(true); }
  };
  const query = typing && draft !== shownDraft ? draft.trim() : '';
  React.useEffect(() => {
    if (!query || !looksLikePlace(query)) { setFound(null); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      api.lookupLibraryItem(query).then((answer) => { if (live) setFound({ input: query, row: answer.row || null }); }).catch(() => { if (live) setFound(null); });
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  const rows = React.useMemo(
    () => (typing ? stageRows({ query, library: library || [], inRail: inRail || (() => false), found: found && found.input === query ? found : undefined }) : []),
    [typing, query, library, inRail, found],
  );
  React.useEffect(() => { setPick(0); }, [query]);
  const leaveAddress = () => { setTyping(false); if (addressRef.current) addressRef.current.blur(); };
  const choose = (r) => {
    if (!r) return;
    if (r.kind === 'disk') { void chooseFiles(); return; }
    leaveAddress();
    if (r.kind === 'item') { openRow(r.row); return; }
    update(tab.id, noSections); // somewhere else: not the paper the guide's sections are in
    void navigate(tab.id, r.input); // a place goes there; words are a web search (model/address.js kindOf)
  };
  // Enter takes the row picked with the arrows; with nothing typed and nothing picked it goes to the address again (a reload).
  const arrowed = React.useRef(false);
  React.useEffect(() => { arrowed.current = false; }, [query, typing]);
  const onAddressKey = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); arrowed.current = true; setPick((i) => (i + 1) % Math.max(1, rows.length)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); arrowed.current = true; setPick((i) => (i - 1 + rows.length) % Math.max(1, rows.length)); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (!query && !arrowed.current) { if (draft.trim()) reload(); leaveAddress(); return; }
      choose(rows[pick] || rows[0]);
    } else if (event.key === 'Escape') { setDraft(shownDraft); leaveAddress(); }
  };

  /* ---------------------------------------------------------------------------------------------- find */
  // One query for the pane; it follows the tab in front. A page is searched by Chromium (main: findInPage), a pdf by its
  // viewer, a file drawn here by its text. A new query starts over; Enter, ↓ and ⌘G step (1), ⇧Enter, ↑ and ⇧⌘G back (-1).
  const pdfReady = !!(pdf && pdf.bytes && pdf.marks !== undefined);
  // The answers being written for the pdf in front (the same list while nothing of it changed).
  const paperAsks = React.useMemo(() => (pdf ? (pendingAsks || []).filter((p) => samePdf(pdf, p)) : []), [pendingAsks, pdf && pdf.rowId, pdf && pdf.url]); // eslint-disable-line react-hooks/exhaustive-deps
  const runFind = (text, step) => {
    if (pdf) { setMatches(pdfReady && paperRef.current ? paperRef.current.find(text, step) : null); return; }
    if (view) {
      const box = fileRanges.current;
      if (!text.trim()) { clearRanges(); fileRanges.current = { ranges: [], active: -1, query: '' }; setMatches(null); return; }
      if (text !== box.query || step === 0) {
        const ranges = textRanges(viewRef.current, text);
        const keep = text === box.query ? Math.min(box.active, ranges.length - 1) : 0;
        fileRanges.current = { ranges, active: ranges.length ? Math.max(0, keep) : -1, query: text };
      } else if (box.ranges.length) {
        box.active = (box.active + step + box.ranges.length) % box.ranges.length;
      }
      const now = fileRanges.current;
      paintRanges(now.ranges, now.active, viewRef.current);
      setMatches({ matches: now.ranges.length, active: now.active + 1 });
      return;
    }
    if (!page || !web) { setMatches(null); return; }
    if (!text) { quiet(api.browserFind(tab.id, '')); setMatches(null); return; }
    quiet(api.browserFind(tab.id, text, { backward: step < 0 }));
  };
  React.useEffect(() => {
    if (!finding) return undefined;
    // A passage a link found just now is already found, in front and scrolled to: running the search again would not keep it.
    const landed = jumped.current && jumped.current.tabId === tab.id && jumped.current.text === findText;
    jumped.current = null;
    if (!landed) runFind(findText, 0);
    const id = tab.id, inPdf = !!pdf, inView = !!view;
    return () => {
      if (jumped.current && jumped.current.tabId === id) return; // the passage that replaces this search is painted already
      if (inPdf) {
        if (!paperRef.current) return;
        paperRef.current.stopFind();
        // A link's section went with its search, as ever, but for a guide's: that stays until the Sections menu changes it.
        if (landingFinds(tabsRef.current.find((t) => t.id === id))) paperRef.current.clearSection();
      }
      else if (inView) { clearRanges(); fileRanges.current = { ranges: [], active: -1, query: '' }; }
      else quiet(api.browserStopFind(id));
    };
  }, [finding, findText, tab.id, !!pdf, pdfReady, !!view, view && view.kind, page && !!web]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!findFocus || !findRef.current) return;
    findRef.current.focus();
    findRef.current.select();
  }, [findFocus]);
  const openFind = () => { setFinding(true); setFindFocus((n) => n + 1); };
  const closeFind = () => { setFinding(false); setMatches(null); };

  // A link's passage, found once its tab is ready (DG-03). In a pdf PaperView has shown it as a section (`result`) by the
  // time it says so: the find card opens with the words, and the passage waits no longer. In a pdf with an @discover
  // guide's sections (2026-10-03) the find card stays as it was: the Sections menu says which one is shown. A page or a
  // drawn file is searched as ⌘F would, with no card (land, below).
  const clearPending = (id, text) => update(id, (t) => (t.pendingFind === text ? { ...t, pendingFind: null, pendingTo: null, pendingPage: null } : t));
  const landed = (id, text, result) => {
    const t = tabsRef.current.find((x) => x.id === id);
    update(id, (x) => landTab(x, text));
    if (t && !landingFinds(t)) return;
    const found = paperRef.current ? paperRef.current.find(text, 0, { fromStart: true }) : result; // find's match in front, as before
    const h = keys.current;
    if (!h.finding || h.findText !== text) jumped.current = { tabId: id, text };
    setFindText(text);
    setFinding(true);
    setMatches(found);
  };
  // The Sections menu: another section shown, or (×, 2026-11-11) the suggested sections hidden for the source, until the
  // sliders menu shows them again. It shows while a pdf has any and they are not hidden.
  const sectionsOn = !!(pdf && sectionsShown);
  const pickSection = (i) => {
    const section = sectionsHere && sectionsHere[i];
    if (!section) return;
    update(tab.id, (t) => ({ ...t, activeSection: i }));
    if (paperRef.current) paperRef.current.showSection(section.find, section.to);
  };
  const closeSections = () => showSections(false);
  // A page or a drawn file: the passage is found and scrolled to without the card (2026-10-03). Chromium keeps a page's
  // highlight until stopFindInPage and a file's stays painted until clearRanges, and only the card's closing does either.
  // With the card open already its query becomes the passage, as before; ⌘F later opens it with the last one typed.
  const land = (id, text) => {
    clearPending(id, text);
    const h = keys.current;
    if (!h.finding || h.findText === text) runFind(text, 0);
    else setFindText(text);
  };
  React.useEffect(() => {
    const text = tab.pendingFind;
    if (!text || pdf || !visible) return;
    if (view) {
      if (view.kind === 'error') clearPending(tab.id, text);
      else if (view.kind !== 'loading') land(tab.id, text);
      return;
    }
    // A page that has loaded, at an address: one that turned into a pdf (a download) never commits one, and waits for the viewer.
    // Its section is tinted, from the words to the next heading, and scrolled to (2026-10-15; main's page-preload.cjs
    // showSection): find runs only when the page could not show it, so no orange match sits on its first words (David).
    if (page && web && !web.loading && !failed && web.url && web.url !== 'about:blank') {
      const id = tab.id;
      if (!api.browserSection) { land(id, text); return; }
      clearPending(id, text);
      Promise.resolve(api.browserSection(id, text)).then((shown) => { if (!shown) land(id, text); }, () => land(id, text));
    }
  }, [tab.id, tab.pendingFind, !!pdf, visible, view && view.kind, page, web && web.loading, web && web.url, !!failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘T while the Stage shows and ⌘W from anywhere but the terminal, bringing the Stage forward; ⌘F while the Stage shows and has the keyboard
  // (its fields, a pdf, a page: main forwards those) or nothing else that takes typing does; ⌘G / ⇧⌘G while finding.
  // While the middle canvas was clicked last (`keysToDoc`, Workspace.jsx; 2026-10-16) the ones pressed in the app's page
  // and the Edit menu's Find items are its own; the ones a page on the Stage sends (they name its tab) stay the Stage's.
  const toDoc = React.useRef(keysToDoc);
  toDoc.current = keysToDoc;
  const docHas = () => !!(toDoc.current && toDoc.current());
  keys.current = {
    tabId: tab.id,
    zoomKind: zoomable ? zoomable.kind : null,
    zoom: (command) => { if (zoomable) zoomFile(zoomAfter(fileZooms.get(zoomable.path), command)); },
    pinch: (by, at) => { if (zoomable && by) zoomFile(pinchZoom(fileZooms.get(zoomable.path), by), at); },
    finding,
    findText,
    openInput,
    shortcut: (name, from) => {
      if (name === 'new-tab') { if (onShow) onShow(); newTab(); return; }
      // ⌘W closes the tab in front, whichever page the key was pressed in (2026-11-15): a link that opens a tab in front
      // leaves the keyboard in the page it was clicked in, and ⌘W then closed that page's tab, the one behind.
      if (name === 'close-tab') { if (onShow) onShow(); closeTab(tab.id); return; }
      if (name === 'reopen-tab') { if (onShow) onShow(); reopenTab(); return; }
      if (typeof name === 'string' && /^tab-[1-9]$/.test(name)) { const t = tabs[Number(name.slice(4)) - 1]; if (t) select(t); return; } // ⌘1–9 pressed in a page
      if (!visible) return;
      if (!from && /^find/.test(String(name)) && docHas()) return;
      if (name === 'find') { if (from || !editable(document.activeElement) || (rootRef.current && rootRef.current.contains(document.activeElement))) openFind(); }
      else if ((name === 'find-next' || name === 'find-previous') && finding) runFind(findText, name === 'find-next' ? 1 : -1);
    },
  };
  React.useEffect(() => {
    const onKey = (event) => {
      if (!event.metaKey || event.altKey || event.ctrlKey || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      const inside = rootRef.current && event.target && rootRef.current.contains(event.target);
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      // ⌘+ ⌘− ⌘0 on a Markdown, text or table file in front, while the Stage has the keyboard (a web page takes them in
      // main only while it has it): with the middle canvas clicked last they stay its own.
      const zoom = fileZoomKey(event, { stageKeys: visible && !docHas(), terminal: inTerminal(event.target), kind: keys.current.zoomKind });
      if (zoom) { take(); keys.current.zoom(zoom); return; }
      if (key === 't' && event.shiftKey) {
        if (inTerminal(event.target) || docHas() || !visible) return;
        take();
        keys.current.shortcut('reopen-tab', null);
      } else if ((key === 't' || key === 'w') && !event.shiftKey) {
        if (inTerminal(event.target)) return; // the terminal's own tabs
        if (docHas()) return; // the middle canvas's tabs (Workspace.jsx)
        if (key === 't' && !visible) return; // the Terminal shows: ⌘T opens a terminal there (TerminalPane, 2026-09-25)
        take();
        keys.current.shortcut(key === 't' ? 'new-tab' : 'close-tab', null);
      } else if (!visible) {
        /* the rest only while the Stage shows */
      } else if ((key === 'f' || key === 'g') && docHas()) {
        /* the middle canvas's find (Workspace.jsx) */
      } else if (key === 'f' && !event.shiftKey && (inside || !editable(event.target))) { take(); keys.current.shortcut('find', null); }
      else if (key === 'g' && keys.current.finding) { take(); keys.current.shortcut(event.shiftKey ? 'find-previous' : 'find-next', null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [visible]);

  // The file drawn at its new zoom: the point it was zoomed about (the pointer, or the pane's middle) stays near where it was.
  React.useLayoutEffect(() => {
    const want = zoomScroll.current, host = viewRef.current;
    zoomScroll.current = null;
    if (want && host && zoomable && want.path === zoomable.path) host.scrollTop = want.top;
  }, [fileZoom, zoomable && zoomable.path]); // eslint-disable-line react-hooks/exhaustive-deps
  // A pinch over the file (a ⌃ wheel, as it reaches a web page) zooms it instead of scrolling. A native listener: React's
  // wheel listener is passive and cannot keep the pane from scrolling.
  React.useEffect(() => {
    const host = viewRef.current;
    if (!host || !zoomable || typeof host.addEventListener !== 'function') return undefined;
    const onWheel = (event) => {
      if (!pinchZooms(event)) return;
      event.preventDefault();
      const k = keys.current;
      if (k && k.pinch) k.pinch(event.deltaY, event.clientY - host.getBoundingClientRect().top);
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [zoomable && zoomable.kind, zoomable && zoomable.path, tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link in a markdown file opens here too.
  const onViewClick = (event) => {
    const link = event.target.closest && event.target.closest('a[data-stage-link]');
    if (!link) return;
    event.preventDefault();
    openInput(link.dataset.stageLink);
  };

  /* ------------------------------------------------------------------------------------------ tab cards */
  // `card`: whether this tab gets one — not the tab in front, unless it is too narrow to show its title.
  const enterTab = (event, t, card) => {
    clearTimeout(hoverTimer.current);
    if (!card) return;
    const r = event.currentTarget.getBoundingClientRect();
    const pane = rootRef.current ? rootRef.current.getBoundingClientRect() : { left: 0, right: window.innerWidth };
    const strip = stripRef.current ? stripRef.current.getBoundingClientRect() : { left: 0 };
    const width = Math.max(160, Math.min(260, pane.right - pane.left - 16));
    const left = Math.max(pane.left + 8, Math.min(r.left + 4, pane.right - 8 - width));
    hoverTimer.current = setTimeout(() => { hoverWarm.current = true; setHover({ id: t.id, left: Math.round(left - strip.left), width: Math.round(width) }); }, hoverWarm.current ? 60 : HOVER_MS);
  };
  const leaveTab = () => {
    clearTimeout(hoverTimer.current);
    setHover(null);
    clearTimeout(warmTimer.current);
    warmTimer.current = setTimeout(() => { hoverWarm.current = false; }, 400);
  };
  React.useEffect(() => () => { clearTimeout(hoverTimer.current); clearTimeout(warmTimer.current); }, []);

  // A tab given back and not shown yet goes by the title it was kept with, and the place it will open.
  const rowOf = (id) => (library || []).find((row) => row.id === id) || null;
  const titleOf = (t) => {
    if (t.restore) { const row = t.restore.item ? rowOf(t.restore.item) : null; return t.restore.title || (row ? row.name : stripScheme(t.restore.address || '')) || 'New tab'; }
    if (t.row) return t.row.name;
    if (t.pdf) return t.pdf.name;
    if (t.file && t.file.name) return t.file.name;
    if (t.url === 'about:blank') return 'New tab';
    return (isPage(kindOf(t.url)) && t.web && t.web.title) || stripScheme(t.url);
  };
  const keptPlace = (entry) => { const row = entry.item ? rowOf(entry.item) : null; return row ? row.url || row.path || row.folder_path : entry.address || ''; };
  const placeOf = (t) => (t.restore ? tabPlace(keptPlace(t.restore)) : t.url === 'about:blank' && !t.pdf && !t.file ? 'new tab' : tabPlace(t.pdf ? (t.pdf.input || t.pdf.url) : t.file && t.file.path ? t.file.path : (t.web && t.web.url) || t.url));

  /* ----------------------------------------------------------------------------------- the tab strip */
  // Chrome's tab strip (2026-10-18). Each tab's width comes from the room the strip has (model/stage.js tabWidth); below
  // 90px a tab drops its title (tabLook), and at 36px it stops shrinking and the tabs scroll under the + and full-screen
  // buttons, which stay put. A tab closed by mouse leaves the others as wide as they were until the pointer leaves the
  // strip, so the next tab's × comes under the pointer and several close in a row.
  React.useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    // the strip's padding (10 + 8), the + (28, 6 each side), the full-screen button (28)
    const measure = () => { const w = strip.clientWidth; if (w > 0) setRoom(w - 18 - 40 - (onFull ? 28 : 0)); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [!!onFull]);
  const tabCount = React.useRef(tabs.length);
  React.useEffect(() => {
    if (tabs.length > tabCount.current) setFrozen(null); // one opened: lay the strip out again
    tabCount.current = tabs.length;
  }, [tabs.length]);
  const tabW = frozen != null ? frozen : room == null ? 220 : tabWidth(room, tabs.length);
  const closeByMouse = (id) => { setFrozen(tabW); closeTab(id); };
  const closeOthers = (t) => {
    if (t.id !== tab.id) select(t);
    for (const other of tabsRef.current) if (other.id !== t.id) closeTab(other.id);
  };
  const closeRight = (t) => {
    const at = tabsRef.current.findIndex((x) => x.id === t.id);
    const right = tabsRef.current.slice(at + 1);
    if (right.some((x) => x.id === tab.id)) select(t);
    for (const other of right) closeTab(other.id);
  };
  const pressTab = (event, t) => {
    if (event.button === 0) select(t);
    else if (event.button === 1) event.preventDefault(); // a middle click closes it (onAuxClick), and starts no autoscroll
  };
  const openTabMenu = (event, t) => {
    event.preventDefault();
    clearTimeout(hoverTimer.current);
    setHover(null);
    const at = tabs.findIndex((x) => x.id === t.id);
    setTabMenu({ at: { x: event.clientX, y: event.clientY }, items: [
      { label: 'Close tab', onClick: () => closeTab(t.id) },
      { label: 'Close other tabs', disabled: tabs.length < 2, onClick: () => closeOthers(t) },
      { label: 'Close tabs to the right', disabled: at < 0 || at >= tabs.length - 1, onClick: () => closeRight(t) },
    ] });
  };
  const readEdges = React.useCallback(() => {
    const box = tabsBoxRef.current;
    if (!box) return;
    const left = box.scrollLeft > 1;
    const right = box.scrollLeft + box.clientWidth < box.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  React.useLayoutEffect(readEdges, [readEdges, tabs.length, tabW, room, visible]);
  // The tab in front scrolls into sight when it is chosen or opened (and stays there as the strip narrows).
  React.useLayoutEffect(() => {
    const box = tabsBoxRef.current;
    if (!box || !visible) return;
    const el = [...box.children].find((child) => child.dataset && child.dataset.stageTab === tab.id);
    if (!el) return;
    const margin = 28; // clear of the fade
    if (el.offsetLeft - margin < box.scrollLeft) box.scrollLeft = el.offsetLeft - margin;
    else if (el.offsetLeft + el.offsetWidth + margin > box.scrollLeft + box.clientWidth) box.scrollLeft = el.offsetLeft + el.offsetWidth + margin - box.clientWidth;
    readEdges();
  }, [tab.id, tabW, visible, readEdges]);
  // A mouse wheel scrolls the tabs sideways; a trackpad's sideways swipe and shift+wheel already do.
  const onTabsWheel = (event) => {
    const box = event.currentTarget;
    if (event.shiftKey || box.scrollWidth <= box.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) box.scrollLeft += event.deltaY;
  };
  const onTabsScroll = () => { readEdges(); clearTimeout(hoverTimer.current); setHover(null); };
  const FADE = 28;
  const tabsMask = edges.left && edges.right ? `linear-gradient(90deg,transparent,#000 ${FADE}px,#000 calc(100% - ${FADE}px),transparent)`
    : edges.left ? `linear-gradient(90deg,transparent,#000 ${FADE}px)`
      : edges.right ? `linear-gradient(90deg,#000 calc(100% - ${FADE}px),transparent)` : 'none';
  const hoverTab = hover ? tabs.find((t) => t.id === hover.id) : null;

  // The page fills the panel. Until 2026-11-15 a ⋮ menu here set a device's width (iPhone SE … iPad mini, or a custom
  // one), with zoom, Open in default browser, Developer tools and Import sign-ins: Hudson, "get rid of this drop down and
  // replace it with an icon … create a new note for the current resource". Zoom keeps its keys (⌘+ ⌘− ⌘0, main's),
  // Import sign-ins is in Settings (ui/Settings.jsx); the rest went with the menu.
  const slotStyle = { flex: 1, width: '100%', background: '#fff' };
  const listOpen = typing && rows.length > 0;

  return (
    <div ref={rootRef} data-stage="1" data-browser="1" style={{ flex: 1, minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column', background: '#fff', overflow: 'hidden' }}>
      {/* The tabs: the one in front is white and runs into the address row below; the rest have no box. */}
      <div ref={stripRef} data-stage-strip="1" onMouseLeave={() => setFrozen(null)} style={{ flex: 'none', position: 'relative', zIndex: 5, display: 'flex', alignItems: 'flex-end', height: 40, boxSizing: 'border-box', padding: '0 8px 0 10px', background: '#fafafa' }}>
        {/* 10px each side inside the scroller for the front tab's curved corners; the margins put it back where it was */}
        <div ref={tabsBoxRef} className="stage-tabs" data-stage-tabs="1" onWheel={onTabsWheel} onScroll={onTabsScroll} style={{ position: 'relative', flex: '0 1 auto', minWidth: 0, display: 'flex', alignItems: 'flex-end', height: '100%', boxSizing: 'border-box', margin: '0 -10px', padding: '0 10px', overflowX: 'auto', overflowY: 'hidden', WebkitMaskImage: tabsMask, maskImage: tabsMask }}>
          {tabs.map((t, i) => {
            const on = t.id === tab.id;
            const look = tabLook(tabW, on);
            const sep = !on && tabs[i + 1] && tabs[i + 1].id !== tab.id;
            const isBlank = t.url === 'about:blank' && !t.pdf && !t.file && !t.restore;
            const title = titleOf(t);
            const glyph = <KindGlyph item={glyphItem(t, rowOf)} box={16} color={on ? '#4d4d4d' : '#8f8f8f'} />;
            const titleSpan = <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', WebkitMaskImage: 'linear-gradient(90deg,#000 calc(100% - 22px),transparent)', maskImage: 'linear-gradient(90deg,#000 calc(100% - 22px),transparent)', font: '400 12.5px/1.3 var(--font-sans)', color: isBlank ? '#8f8f8f' : on ? '#171717' : '#4d4d4d' }}>{title}</span>;
            const closeStyle = { flex: 'none', width: 20, height: 20, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '14px/1 var(--font-sans)', color: '#8f8f8f', transition: 'background 120ms' };
            const closeProps = { type: 'button', 'data-stage-tab-close': t.id, onClick: (event) => { event.stopPropagation(); closeByMouse(t.id); }, onMouseDown: (event) => event.stopPropagation(), 'aria-label': 'Close tab', title: '⌘W' };
            const close = <button {...closeProps} className="hov-x" style={closeStyle}>×</button>;
            const narrow = look !== 'full';
            return (
              <div
                key={t.id}
                data-stage-tab={t.id}
                data-stage-tab-look={look}
                onMouseEnter={(event) => enterTab(event, t, !on || narrow)}
                onMouseLeave={leaveTab}
                onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeByMouse(t.id); } }}
                onContextMenu={(event) => openTabMenu(event, t)}
                style={{ position: 'relative', flex: 'none', width: tabW, height: 34, display: 'flex', alignItems: 'stretch' }}
              >
                {on ? (
                  <div onMouseDown={(event) => pressTab(event, t)} style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: look === 'x' ? 'flex-end' : narrow ? 'center' : 'flex-start', gap: narrow ? 4 : 8, boxSizing: 'border-box', padding: look === 'x' ? '0 6px 0 0' : narrow ? 0 : '0 6px 0 12px', background: '#fff', borderRadius: '10px 10px 0 0', cursor: 'default' }}>
                    <span aria-hidden="true" style={{ position: 'absolute', left: -10, bottom: 0, width: 10, height: 10, background: 'radial-gradient(circle at 0 0, transparent 9.5px, #fff 10px)' }} />
                    <span aria-hidden="true" style={{ position: 'absolute', right: -10, bottom: 0, width: 10, height: 10, background: 'radial-gradient(circle at 100% 0, transparent 9.5px, #fff 10px)' }} />
                    {look === 'full' ? <>{glyph}{titleSpan}{close}</> : look === 'icon-x' ? <>{glyph}{close}</> : close}
                  </div>
                ) : look === 'full' ? (
                  <div className="hov-tab" onMouseDown={(event) => pressTab(event, t)} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, boxSizing: 'border-box', margin: '0 2px 4px', padding: '0 4px 0 10px', borderRadius: 8, background: 'transparent', cursor: 'default', transition: 'background 120ms' }}>
                    {glyph}{titleSpan}{close}
                  </div>
                ) : (
                  // The icon alone; under the pointer the × shows at the tab's right edge and the icon moves left to make
                  // room (2026-10-23: a × where the icon was took the click meant to open the tab). Unseen, it takes no
                  // click. A tab too narrow for both hides its icon under the pointer.
                  <div className="hov-tab stage-tab-icon" onMouseDown={(event) => pressTab(event, t)} style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', margin: '0 2px 4px', padding: 0, borderRadius: 8, background: 'transparent', cursor: 'default', transition: 'background 120ms' }}>
                    <span className="stage-tab-glyph" data-crowded={tabW < TAB_ICON_SIDE_W ? '1' : undefined} style={{ display: 'flex', '--tab-glyph-shift': `${Math.min(0, 14 - (tabW - 4) / 2)}px` }}>{glyph}</span>
                    <button {...closeProps} className="hov-x stage-tab-x" style={{ ...closeStyle, position: 'absolute', right: 3, top: '50%', marginTop: -10 }}>×</button>
                  </div>
                )}
                {sep && <span aria-hidden="true" style={{ position: 'absolute', right: 0, top: 9, width: 1, height: 16, background: '#c9c9c9' }} />}
              </div>
            );
          })}
        </div>
        {hover && hoverTab && (hoverTab.id !== tab.id || tabLook(tabW, true) !== 'full') && (
          <div data-overlay="1" style={{ position: 'absolute', left: hover.left, top: 'calc(100% + 6px)', zIndex: 60, width: hover.width, boxSizing: 'border-box', padding: '10px 12px', background: '#fff', border: '1px solid #c9c9c9', borderRadius: 8, pointerEvents: 'none', animation: `rise 160ms ${EASE}` }}>
            <div style={{ font: '500 13px/1.4 var(--font-sans)', color: '#171717', overflowWrap: 'anywhere', textWrap: 'pretty' }}>{titleOf(hoverTab)}</div>
            <div style={{ marginTop: 3, font: '12px/1.4 var(--font-sans)', color: '#8f8f8f', overflowWrap: 'anywhere' }}>{placeOf(hoverTab)}</div>
          </div>
        )}
        <button type="button" className="hov-tab-plus" onClick={newTab} aria-label="New tab" title="⌘T" style={{ position: 'relative', flex: 'none', alignSelf: 'center', width: 28, height: 28, margin: '2px 6px 0 6px', padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', font: '18px/1 var(--font-sans)', color: '#4d4d4d', transition: 'background 120ms' }}>+</button>
        {onFull && (
          <button type="button" className="hov-wash2" onClick={() => { setHover(null); onFull(); }} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'} data-stage-full={full ? '1' : '0'} style={{ flex: 'none', alignSelf: 'center', width: 28, height: 28, margin: '2px 0 0 auto', padding: 0, border: 0, borderRadius: 6, background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 120ms' }}>{full ? <Collapse /> : <Expand />}</button>
        )}
        {tabMenu && <ContextMenu at={tabMenu.at} items={tabMenu.items} onClose={() => setTabMenu(null)} />}
      </div>

      <div style={{ position: 'relative', flex: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderBottom: '1px solid #eaeaea' }}>
        <button type="button" className="hov-wash" onClick={back} aria-label="Back" style={{ ...ICON_BUTTON, color: canBack ? '#171717' : '#c9c9c9' }}>←</button>
        <button type="button" className="hov-wash" onClick={forward} aria-label="Forward" style={{ ...ICON_BUTTON, color: canForward ? '#171717' : '#c9c9c9' }}>→</button>
        <button type="button" className="hov-wash" onClick={reload} aria-label={loading ? 'Stop' : 'Reload'} style={{ ...ICON_BUTTON, color: '#4d4d4d' }}>{loading ? '×' : '↻'}</button>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, height: 30, boxSizing: 'border-box', padding: (saveState || source) && !typing ? '0 3px 0 10px' : '0 10px', border: `1px solid ${typing ? '#c9c9c9' : 'transparent'}`, borderRadius: 8, background: '#fafafa', transition: 'border-color 120ms' }}>
          <KindGlyph item={glyphItem(tab, rowOf)} box={14} color="#8f8f8f" />
          {made && save.crumb && !typing && (
            <span data-stage-crumb="1" onMouseDown={(event) => { event.preventDefault(); setTyping(true); setTimeout(() => { if (addressRef.current) { addressRef.current.focus(); addressRef.current.select(); } }, 0); }} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '400 13px/1.4 var(--font-sans)', color: '#171717', cursor: 'text' }}>{save.crumb}</span>
          )}
          <input
            ref={addressRef}
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setTyping(true); }}
            onFocus={(event) => { const el = event.target; setTyping(true); setTimeout(() => { try { el.select(); } catch { /* gone */ } }, 0); }}
            onBlur={() => { setTyping(false); if (document.activeElement !== addressRef.current) setDraft((d) => (d.trim() ? d : shownDraft)); }}
            onKeyDown={onAddressKey}
            onCopy={copyAddress}
            onCut={copyAddress}
            spellCheck={false}
            aria-label="Open on stage"
            style={{ flex: 1, minWidth: 0, padding: 0, border: 0, outline: 'none', background: 'transparent', font: '400 13px/1.4 var(--font-sans)', color: '#171717', textAlign: 'left', ...(made && save.crumb && !typing ? { position: 'absolute', width: 1, opacity: 0, pointerEvents: 'none' } : {}) }}
          />
          {/* Who saved the page on Curius (2026-11-22: "You don't have the profile pictures or the names"): each a round
              picture (theirs when Curius gives one, else their initial on the pale colour Curius gives their name), the
              first three, then their first names. */}
          {curiusOthers.length > 0 && !typing && (
            <span data-curius-people={curiusOthers.length} title={`On Curius: ${curiusOthers.map((person) => person.name).filter(Boolean).join(', ')}`} style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, maxWidth: 220, cursor: 'default' }}>
              <span style={{ flex: 'none', display: 'flex', alignItems: 'center' }}>
                {curiusOthers.slice(0, 3).map((person, i) => <CuriusFace key={person.userLink || i} person={person} style={{ marginLeft: i ? -5 : 0 }} />)}
              </span>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '400 12px/1.5 var(--font-sans)', color: '#4d4d4d' }}>
                {curiusOthers.slice(0, 2).map((person) => person.first || person.name).join(', ')}{curiusOthers.length > 2 ? ` +${curiusOthers.length - 2}` : ''}
              </span>
            </span>
          )}
          {source && !typing && (
            <button
              ref={slidersRef}
              type="button"
              className="hov-ink-wash"
              data-annotation-button="1"
              aria-label="Annotations and suggested sections"
              title="Annotations and suggested sections"
              aria-haspopup="dialog"
              aria-expanded={!!annotMenu}
              onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); setAnnotMenu((open) => (open ? null : { x: r.right, y: r.bottom })); }}
              style={{ flex: 'none', width: 24, height: 24, padding: 0, border: 0, borderRadius: 5, background: annotMenu ? '#eaeaea' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: annotMenu ? '#171717' : '#8f8f8f', transition: 'background 120ms, color 120ms' }}
            ><SlidersGlyph /></button>
          )}
          {saveState && !typing && (
            <button
              ref={saveButton}
              type="button"
              data-page-save={saveState}
              className={saveState === 'here' || saveState === 'made-saved' ? undefined : 'hov-ink'}
              onClick={onSaveClick}
              disabled={saveState === 'made-saved' || (made && !!save.busy) || adding}
              aria-expanded={made ? undefined : saving}
              style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 8px', border: 0, borderRadius: 5, background: saving ? '#eaeaea' : 'transparent', cursor: saveState === 'here' || saveState === 'made-saved' ? 'default' : 'pointer', font: '500 12px/1 var(--font-sans)', color: saveState === 'here' || saveState === 'made-saved' ? '#8f8f8f' : saving ? '#171717' : '#4d4d4d', whiteSpace: 'nowrap', transition: 'background 120ms, color 120ms' }}
            >{saveState === 'made' ? <><FolderPlus />{save.busy ? 'Saving…' : 'Save'}</> : saveState === 'made-saved' ? '✓ Saved' : adding && saveState === 'none' ? 'Saving…' : SAVE_LABEL[saveState]}</button>
          )}
        </div>
        {/* The site answered with Cloudflare's check (2026-11-11, main: `cf-mitigated: challenge`). Cloudflare lists embedded
            browsers as limited support, and the check may not accept this one however the box is pressed: the page is
            offered in the person's own browser, beside the page and never over it. */}
        {web && web.challenge && !pdf && !typing && (
          <div data-stage-challenge="1" role="status" style={BOX_TOAST} onMouseDown={(event) => event.preventDefault()}>
            <span>Stuck on the check?</span>
            <button type="button" data-stage-challenge-open="1" style={BOX_TOAST_UNDO} onClick={() => quiet(api.openExternal(web.url || tab.url))}>Open in browser</button>
          </div>
        )}
        {boxRemoved && boxRemoved.id === tab.id && (
          <div data-box-removed="1" role="status" style={BOX_TOAST} onMouseDown={(event) => event.preventDefault()}>
            <span>Box removed</span>
            <span style={{ color: '#8f8f8f' }}>·</span>
            <button type="button" data-box-undo="1" style={BOX_TOAST_UNDO} onClick={() => { const id = boxRemoved.id; clearTimeout(boxTimer.current); setBoxRemoved(null); quiet(api.browserBoxUndo(id)); }}>Undo</button>
          </div>
        )}
        {boxable && (
          <button type="button" className="hov-wash" data-stage-box={boxing === tab.id ? 'on' : 'off'} aria-pressed={boxing === tab.id} onClick={() => quiet(api.browserBox(tab.id))} aria-label="Box part of the page" title="Box part of the page (or hold ⌥ and drag)" style={{ ...ICON_BUTTON, display: 'flex', alignItems: 'center', justifyContent: 'center', background: boxing === tab.id ? '#f2f2f2' : 'transparent', color: boxing === tab.id ? '#0070f3' : '#4d4d4d' }}><BoxGlyph /></button>
        )}
        {annotMenu && source && !typing && (
          <AnnotationMenu at={annotMenu} anchor={slidersRef} settings={annot} sections={sectionsHere ? sectionsHere.length : 0} onStyle={pickStyle} onSections={showSections} curius={null /* its own switch for the page went (2026-11-22, Hudson: "Get rid of the top one because it's redundant"): Write and Read are the switches */} onCurius={setCurius} curiusOptions={curiusOn ? { write: curiusNow.write !== false, read: curiusNow.read !== false, site: curiusNow.site === true, siteable: !!curiusNow.siteable } : null} onCuriusOption={setCuriusOption} adblock={!pdf && web ? adblockOn : null} onAdblock={setAdblock} onClose={closeAnnotMenu} />
        )}
        {saving && saveState === 'none' && <SaveCard key={pageInput} title={pageTitle || stripScheme(pageInput)} onSave={save.onSave} onClose={() => setSaving(false)} cardRef={saveCard} />}
        {/* A note on what is in front (2026-11-15, where the ⋮ menu was): named after it, its first line the item's
            mention; what the library does not hold yet is added to it first (the workspace's `save.onNote`). One made
            for it already opens instead. A file @create made has one too (2026-12-05: "a new note for that HTML"). */}
        {saveState && save.onNote && !typing && (
          <button type="button" className="hov-wash" data-stage-note="1" disabled={noting} onClick={() => { setNoting(true); Promise.resolve(save.onNote()).catch((error) => { if (onError) onError(error); }).finally(() => setNoting(false)); }} aria-label="New note on this" title="New note on this" style={{ ...ICON_BUTTON, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#4d4d4d', opacity: noting ? 0.5 : 1 }}><ComposeIcon size={16} /></button>
        )}
        {listOpen && (
          <div data-overlay="1" data-stage-list="1" onMouseDown={(event) => event.preventDefault()} style={{ position: 'absolute', left: 92, right: 10, top: 44, zIndex: 40, maxHeight: 420, overflowY: 'auto', boxSizing: 'border-box', padding: 6, background: '#fff', border: '1px solid #c9c9c9', borderRadius: 8, boxShadow: '0 12px 32px rgba(0,0,0,.06)', animation: `rise 160ms ${EASE}` }}>
            {rows.map((r, i) => {
              const glyph = r.kind === 'item' ? <KindGlyph item={r.row} box={16} color="#4d4d4d" />
                : r.kind === 'search' ? <span className="glyph-fit" style={{ display: 'flex', width: 13, height: 13, margin: '0 1.5px', color: '#4d4d4d' }}><SEARCH /></span>
                  : r.kind === 'disk' ? <span className="glyph-fit" style={{ display: 'flex', width: 12, height: 12, margin: '0 2px', color: '#4d4d4d' }}><FOLDER /></span>
                    : <KindGlyph item={glyphItem({ url: kindOf(r.input).url || 'about:blank', file: /^[.~/]/.test(r.input) ? { path: r.input } : null })} box={16} color="#4d4d4d" />;
              const name = r.kind === 'item' ? r.row.name : r.kind === 'disk' ? 'Choose a file from your computer…' : r.input;
              return (
                <button key={r.key} type="button" data-stage-row={r.kind} onClick={() => choose(r)} onMouseMove={() => { arrowed.current = true; if (pick !== i) setPick(i); }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', padding: '7px 10px', border: 0, borderRadius: 6, background: i === pick ? '#f2f2f2' : 'transparent', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ flex: 'none', width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{glyph}</span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '400 13px/1.4 var(--font-sans)', color: '#171717' }}>{name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column', background: pdf ? '#fff' : '#fafafa' }}>
        {finding && <FindCard inputRef={findRef} text={findText} found={matches} onText={setFindText} onStep={(step) => runFind(findText, step)} onClose={closeFind} />}
        {sectionsOn && pdfReady && <SectionsMenu key={tab.id} sections={sectionsHere} active={tab.activeSection} below={finding} onPick={pickSection} onClose={closeSections} />}
        {/* a page sits under a band while the find card is open: a native view would cover it */}
        {finding && page && <div style={{ flex: 'none', height: 54 }} />}

        {pdf && (
          pdfReady ? (
            <PaperView
              key={`${tab.id}:${pdf.seq}`}
              ref={paperRef}
              bytes={pdf.bytes}
              marks={pdf.marks}
              target={tab.pendingFind || null}
              targetTo={tab.pendingTo || null}
              targetPage={tab.pendingPage || null}
              initialSection={sectionsOn ? sectionsHere[tab.activeSection] || null : null}
              sections={sectionsShown ? sectionsHere : null}
              annotationStyle={annot ? annot.style : null}
              view={pdf.view || null}
              onView={(view) => { const { seq } = pdf; update(tab.id, (t) => (t.pdf && t.pdf.seq === seq ? { ...t, pdf: { ...t.pdf, view } } : t)); }}
              onTarget={(text, result) => landed(tab.id, text, result)}
              onFind={(result) => { if (keys.current && keys.current.finding) setMatches(result); }}
              library={library}
              mentionItems={mentionItems}
              onMentionOpen={onMentionOpen}
              listFolder={listFolder}
              fileState={fileState}
              onOpenFile={onOpenFile}
              onOpenMention={(id) => { const row = (library || []).find((r) => r.id === id); if (row && onOpenItem) onOpenItem(row); }}
              pendingAsks={paperAsks}
              onAsk={onAsk ? (ask) => { void askFromPaper(pdf, ask); } : undefined}
              onStopAsk={onStopAsk}
              onDismissAsk={onDismissAsk}
              onContinueAsk={onContinueAsk ? (asked) => onContinueAsk({ ...asked, paper: { name: pdf.name || '', rowId: pdf.rowId || null, url: pdf.url || null } }) : undefined}
              continueIn={continueIn}
              onCopyText={onCopyText}
              // a citation of the person's own workspace or note opens beside the document (Workspace openIfCited)
              onOpenLink={openAnswerLink}
              onMarksChange={(marks) => {
                const { seq, url, rowId } = pdf, where = pdfWhere(pdf);
                // Every other tab holding this pdf takes the ink as it is now: brought forward, it must not save what it read before.
                setTabs((current) => current.map((t) => {
                  const mine = t.id === tab.id ? !!t.pdf && t.pdf.seq === seq : !!t.pdf && t.pdf.marks !== undefined && samePdf(t.pdf, where);
                  return mine ? { ...t, pdf: { ...t.pdf, marks } } : t;
                }));
                (rowId ? api.writeAnnotations(rowId, marks) : api.writePageAnnotations(url, marks)).catch((error) => { if (onError) onError(error); });
              }}
            />
          ) : (
            pdf.error ? <Plain title={stripScheme(pdf.input || pdf.url)} detail={pdf.error} error /> : <Plain title="" detail="" />
          )
        )}
        {view && (
          <div ref={viewRef} onClick={onViewClick} data-stage-view={view.kind} style={{ flex: 1, minHeight: 0, overflow: 'auto', background: view.kind === 'md' || view.kind === 'text' ? '#fff' : '#fafafa' }}>
            {zoomable && (
              // A Markdown, text or table file at its zoom (model/file-zoom.js): CSS zoom, so the text reflows to the pane as a
              // web page's does at its zoom.
              <div data-stage-zoom={fileZoom} style={{ zoom: fileZoom }}>
                {view.kind === 'md' && <MarkdownView text={view.text} />}
                {view.kind === 'table' && <TableView text={view.text} delimiter={view.delimiter} truncated={view.truncated} />}
                {view.kind === 'text' && <pre style={{ margin: 0, padding: '14px 16px', font: '12.5px/1.7 var(--font-mono)', color: '#171717', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{view.text}</pre>}
              </div>
            )}
            {view.kind === 'image' && <ImageView file={view} />}
            {view.kind === 'folder' && <Plain title={view.name} detail={view.path} />}
            {view.kind === 'unsupported' && <Plain title={view.name} detail={view.path} />}
            {view.kind === 'error' && <Plain title={view.path} detail={view.message} error />}
          </div>
        )}
        {blank && (
          <div style={{ flex: 1, minHeight: 0, boxSizing: 'border-box', padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, textAlign: 'center' }}>
            <div style={{ marginTop: -48, font: '500 34px/1 var(--font-sans)', letterSpacing: '-0.4px', color: '#171717', userSelect: 'none' }}>Engelbart</div>
            <button type="button" className="hov-bd2" onClick={chooseFiles} style={{ marginTop: 22, height: 32, padding: '0 14px', border: '1px solid #eaeaea', borderRadius: 8, background: '#fff', cursor: 'pointer', font: '500 13px/1 var(--font-sans)', color: '#171717', transition: 'border-color 120ms' }}>Choose a file…</button>
          </div>
        )}
        {page && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', justifyContent: 'center', background: '#f2f2f2', overflow: 'hidden' }}>
            <div ref={slotRef} data-browser-slot="1" style={{ ...slotStyle, position: 'relative', minHeight: 0, overflow: 'hidden' }}>
              {wait ? (
                <div data-stage-wait={wait} style={{ position: 'absolute', inset: 0, background: '#fafafa' }}>
                  {wait === 'waking' ? (
                    <Plain title={previewName(previewRow) ? `Waking ${previewName(previewRow)}'s sandbox…` : 'Waking the sandbox…'} detail="It was asleep — this can take a few seconds." prose />
                  ) : (
                    <Plain title={previewName(previewRow) ? `Couldn't load ${previewName(previewRow)}'s preview` : "Couldn't load the preview"} detail="The sandbox didn't answer. It may still be starting, or its app has stopped." prose>
                      <PlainAction primary onClick={retryPreview}>Retry</PlainAction>
                      {previewRow && sandboxes.openBuild && <PlainAction onClick={(event) => sandboxes.openBuild(previewRow, event.currentTarget)}>Build details</PlainAction>}
                    </Plain>
                  )}
                </div>
              ) : failed ? (
                <div style={{ position: 'absolute', inset: 0, background: '#fafafa' }}>
                  <Plain title={stripScheme(failed.url || tab.url)} detail={failed.description || `error ${failed.code}`}>
                    <PlainAction onClick={() => quiet(api.browserCommand(tab.id, 'reload'))}>Retry</PlainAction>
                  </Plain>
                </div>
              ) : snapshot && !showing ? (
                <img src={snapshot} alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'left top', userSelect: 'none' }} />
              ) : null}
            </div>
          </div>
        )}
        {!pdf && !view && !page && k.kind === 'sandbox' && <Plain title={k.name} detail="" />}
      </div>
      {logins[0] && createPortal(
        <LoginPrompt
          key={logins[0].requestId}
          request={logins[0]}
          onAnswer={(credentials) => { quiet(api.browserLoginReply(logins[0].requestId, credentials)); setLogins((current) => current.slice(1)); }}
        />,
        document.body,
      )}
    </div>
  );
});

export default Stage;
