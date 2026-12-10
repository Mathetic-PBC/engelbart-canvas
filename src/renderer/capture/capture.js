// The capture bar's page (2026-11-17): design/quick-capture-mockup's bar on the app's own data. Main opens it over
// whatever is in front (src/main/capture) and tells it what that is; everything it does goes through window.captureAPI
// (src/main/capture/preload.cjs).
//
//   Enter      sends what is typed. Main says whether it is a question or a thing to keep (src/main/capture/classify.cjs:
//              Haiku or Luna reads it) unless the person already has: /ask and /remember at the start, ⌘↵, the Ask Bart
//              row (a line that ends in "?" has it selected) and a project picked to save into.
//   kept       an entry in today's daily note, or in the project picked; the bar says so and closes.
//   asked      Chat answers under the bar, as it comes, and the exchange is kept in today's note. Engelbart is not
//              brought forward (Hudson, 2026-11-18: "it shouldnt open if it is just a quick question").
//   ⌘↵         asks Bart whatever is typed.
//   @discover  an agent named at the start is asked, as a line of a document asks it: @discover, @create, @brainstorm,
//              @chat (2026-11-24); what follows is its to read, flags and all (--opus, --max, --deep).
//   background while a question is answered, "Answer in background" closes the bar: the answer goes on into today's
//              note, and the question is a row of Agents until it is looked at.
//   ↑ ↓        through what the library has on a question; Enter on a row opens it in Engelbart.
//   ⌘S         saves the page or pdf in front, with the text selected in it.
//   ⌘K         adds a picture of the whole window in front to what is being typed (2026-11-23; until then it wrote an
//              entry of its own and closed the bar). The bar stays, the caret where it was.
//   ⌘V         a picture on the clipboard is added the same way; text is pasted as text.
//   pictures   shown small under the field, each with an × of its own; sent with what is typed (alone, when nothing is).
//   an answer  cites as Chat's does in a document (model/cite.js): a numbered circle a passage, its sources under it;
//              a circle, a source or a link clicked opens in Engelbart, on the Stage or beside the document.
//   Esc        closes the picker, then the bar; so do its × and a press elsewhere (2026-11-28; from 2026-11-22 a press
//              elsewhere left it up).
//   drag       a press on the bar away from the field, its buttons and an answer's text moves it (2026-11-28).
//   pills      under the bar: ⌘S's and ⌘K's when they apply, and Today's note, which opens it in Engelbart.
import './capture.css';
import { parseMode, bodyOf, agentOf, AGENT_LABEL, urlOf, previewHtml, answerHtml, markWords, esc } from '../../shared/capture-text.cjs';
import { citationTip } from '../model/cite.js';
import { answerBody } from './answer.js';

const api = window.captureAPI;
const $ = (s, el = document) => el.querySelector(s);
const icon = (id, size = 16) => `<svg width="${size}" height="${size}"><use href="#i-${id}"/></svg>`;

const q = $('#q'), barEl = $('#bar'), stack = $('#stack'), more = $('#more'), menu = $('#menu'), peek = $('#peek'), under = $('#under'), attsEl = $('#atts');
const treeEl = $('#menu-tree'), findEl = $('#menu-find');

const TOP_ROWS = 4; // top-level projects shown before More…
const bar = { open: false, forcedAsk: false, sel: 0, dest: 'today', menu: false, busy: false };
let front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false };
let today = '';
let chat = ''; // the step a question starts on ("Sonnet · high"), as main said when the bar opened
let layout = { side: 352 };
let TREE = [];
let NODES = new Map(); // id → { node, path: [names from the top-level project down to it] }
const pickMenu = { expanded: new Set(), all: false, q: '' };
let hits = [], hitWords = [], hitsFor = null, findTimer = null, findSeq = 0;
let lastPlace = null; // where the last capture went, for "Open in Engelbart"
// The answer under the bar, while a question is asked and after: { id, asked, noteId, step, activity, lines, names, done, foot, failed, stopped }.
let ans = null;
let sendId = null; // what was last sent, as main tells its answer by
const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
// The pictures held with what is typed: { id, name, mime, bytes (Uint8Array), url (a blob's, for the thumbnail) }.
const MAX_PICS = 6, MAX_PIC_BYTES = 20 * 1024 * 1024, PIC_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
let pics = [], picNote = '', picNoteTimer = null, shooting = false;
// How long the bar took (2026-11-22, Hudson: "find a way to make it faster"): main's stamps with the page's own, on the
// same clock, the last few openings and sendings; scripts/probe-capture-speed.cjs reads them. Nothing shows them.
const stamp = () => performance.timeOrigin + performance.now();
const timings = { open: [], send: [] };
window.__captureTiming = timings;
const keep = (list, entry) => { list.push(entry); if (list.length > 30) list.shift(); return entry; };

function indexTree(tree) {
  NODES = new Map();
  (function walk(list, above) {
    for (const node of list) { const path = [...above, node.name]; NODES.set(node.id, { node, path }); walk(node.children, path); }
  })(tree, []);
}
const destOf = () => (bar.dest === 'today' ? null : NODES.get(bar.dest) || null);
const destInput = () => { const d = destOf(); return d ? { projectId: d.node.projectId, workspaceId: d.node.workspaceId } : null; };
const modeOf = (text) => parseMode(text, bar.forcedAsk);
// What the library is searched for and the Ask row shows: what is typed without its command and the agent it names.
const queryOf = (text) => agentOf(text).rest;

// The textarea grows a line at a time, up to six (24px lines + 8px padding), then scrolls.
const MAX_Q = 6 * 24 + 8;
function fitQ() {
  q.style.height = 'auto';
  const h = Math.min(q.scrollHeight, MAX_Q);
  q.style.height = `${h}px`;
  q.style.overflowY = q.scrollHeight > MAX_Q ? 'auto' : 'hidden';
}

/* ---------------------------------------------------------------- the glass under the bar, and where the mouse counts */
function tellBar() { const r = barEl.getBoundingClientRect(); api.bar({ x: r.left, y: r.top, width: r.width, height: r.height }); }
new ResizeObserver(tellBar).observe(barEl);
let solid = false, drag = null; // drag: { x, y } on the screen where a drag of the bar began
function setSolid(on) { if (solid !== on) { solid = on; api.solid(on); } }
// While the bar is dragged it stays solid: the window follows the pointer a beat behind, and a press let go must not
// land on the app behind.
document.addEventListener('mousemove', (e) => { if (!drag) setSolid(!!(e.target && e.target.closest && e.target.closest('[data-solid]'))); });
document.addEventListener('mouseleave', () => { if (!drag) setSolid(false); });

/* ---------------------------------------------------------------- dragging the bar (2026-11-28, Hudson: "i should be
   able to drag the cmd cmd window")
   A press on the bar's own surface (its edge, the logo, the space around the field, a results heading, a saved line)
   and a move: main moves the window by how far the pointer went on the screen since the press. The field, the buttons,
   an answer's text (it can be selected), the pictures, the picker and a preview keep their presses. The caret stays in
   the field. For this opening: the next is placed where the bar always opens. */
const DRAG_SKIP = 'textarea,input,button,a,[role=option],.ans-body,.atts,.menu,.peek';
barEl.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !bar.open || (e.target.closest && e.target.closest(DRAG_SKIP))) return;
  e.preventDefault();
  drag = { x: e.screenX, y: e.screenY };
  setSolid(true);
  api.drag({ start: true });
});
document.addEventListener('mousemove', (e) => {
  if (!drag) return;
  if (!(e.buttons & 1)) { endDrag(); return; } // let go where the page did not hear it
  api.drag({ dx: e.screenX - drag.x, dy: e.screenY - drag.y });
});
function endDrag() { if (!drag) return; drag = null; api.drag({ end: true }); }
// Linux (2026-12-09): the window there cannot let a press through to the app behind it (main/capture/window.cjs), so a press
// beside what the bar draws closes it, as a press on the app behind does on a Mac and on Windows.
if (api.platform === 'linux') {
  document.addEventListener('mousedown', (e) => { if (bar.open && !(e.target && e.target.closest && e.target.closest('[data-solid]'))) api.close(); }, true);
}
document.addEventListener('mouseup', endDrag);
window.addEventListener('blur', endDrag);

/* ---------------------------------------------------------------- a note hit's preview
   On the sidebar's own beats (SidebarPanels.jsx PEEK_OPEN, PEEK_SWITCH, PEEK_CLOSE): it opens once the pointer has rested
   on the row, and stays while the pointer is on the row or inside it, so it can be scrolled. */
const PEEK_OPEN = 350, PEEK_SWITCH = 90, PEEK_CLOSE = 180;
let peekIn = null, peekOut = null, peekAt = '';
function hidePeek() { clearTimeout(peekIn); clearTimeout(peekOut); peekAt = ''; peek.hidden = true; }
function leavePeek() { clearTimeout(peekIn); clearTimeout(peekOut); peekOut = setTimeout(hidePeek, PEEK_CLOSE); }
function restPeek(hit, row) {
  clearTimeout(peekIn); clearTimeout(peekOut);
  if (peekAt === hit.id) return;
  peekIn = setTimeout(() => { void showPeek(hit, row); }, peekAt ? PEEK_SWITCH : PEEK_OPEN);
}
async function showPeek(hit, row) {
  if (!row.isConnected) return;
  peekAt = hit.id;
  let got = null;
  try { got = await api.preview(hit.id); } catch { got = null; }
  if (peekAt !== hit.id || !row.isConnected) return;
  const body = got && got.text.trim() ? previewHtml(got.text, hitWords) : '<div class="pk-none">Nothing written yet.</div>';
  peek.innerHTML = `<div class="pk-t">${esc(hit.name)}</div>${body}`;
  peek.hidden = false;
  // Beside the bar, level with the row, where the window has room for it; under the bar where it has not.
  if (layout.side >= 240) {
    peek.style.width = `${Math.min(340, layout.side - 12)}px`;
    peek.style.left = `${barEl.offsetWidth + 10}px`;
    peek.style.top = `${Math.max(0, Math.min(row.offsetTop - 4, window.innerHeight - stack.offsetTop - peek.offsetHeight - 16))}px`;
  } else {
    peek.style.width = '100%'; peek.style.left = '0'; peek.style.top = `${barEl.offsetHeight + 8}px`;
  }
  peek.scrollTop = 0;
  const first = peek.querySelector('em');
  if (first && first.offsetTop > peek.clientHeight - 40) peek.scrollTop = first.offsetTop - 60;
}
peek.addEventListener('mouseenter', () => clearTimeout(peekOut));
peek.addEventListener('mouseleave', leavePeek);

/* ---------------------------------------------------------------- the bar */
let linkTimer = null, lastLink = null, linkSeq = 0;
function renderBar() {
  const text = q.value, mode = modeOf(text), url = mode === 'capture' ? urlOf(text) : null;
  hidePeek();
  fitQ();
  const send = $('#send'), reading = barEl.classList.contains('is-reading');
  send.disabled = (!bodyOf(text) && !pics.length) || bar.busy || !!ans;
  send.setAttribute('aria-label', mode === 'ask' ? 'Ask Bart' : 'Capture');
  send.innerHTML = reading ? '<span class="spin"></span>' : mode === 'ask' ? icon('enter', 15) : icon('up', 16);
  const d = destOf();
  $('#dest-label').textContent = d ? d.node.name : 'Today';
  $('#dest').title = d ? d.path.join(' › ') : `Today’s daily note, ${today} (UTC)`;
  $('#dest').style.visibility = mode === 'ask' || ans ? 'hidden' : '';
  // An answer stays under the bar until something else is typed.
  if (ans) { under.innerHTML = ''; return; }
  if (reading) return;

  if (mode === 'ask') {
    const query = queryOf(text);
    if (hitsFor !== query) scheduleFind(query);
    renderHits(query);
    lastLink = null;
  } else if (url) {
    if (url !== lastLink) {
      lastLink = url;
      const domain = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase();
      const card = (l) => `<div class="link">
        <div class="th${l ? '' : ' loading'}">${l ? esc(domain[0].toUpperCase()) : ''}</div>
        <div class="tx">
          <div class="ti">${l ? esc(l.title) : 'Fetching preview…'}</div>
          <div class="de">${esc(l ? l.description || `A page on ${l.host}.` : domain)}</div>
          <div class="do">${l ? `${esc(l.host)}${l.held ? '<span class="pill gray">In your library</span>' : '<span class="pill">Saves as a website</span>'}` : ''}</div>
        </div></div>`;
      clearTimeout(linkTimer);
      more.innerHTML = card(null);
      const seq = ++linkSeq;
      linkTimer = setTimeout(async () => {
        let got = null;
        try { got = await api.link(url); } catch { got = null; }
        if (seq !== linkSeq || urlOf(q.value) !== url || modeOf(q.value) !== 'capture') return;
        more.innerHTML = card(got || { title: domain, description: '', host: domain, held: '' });
      }, 350);
    }
  } else {
    lastLink = null;
    clearTimeout(linkTimer);
    more.innerHTML = '';
  }
  renderUnder();
}
// Under the bar: what ⌘S saves from the app in front, with the highlight it would take along; ⌘K's picture of the window
// in front, when the helper named one; and the way to today's note (2026-11-22, Hudson: "there should also be a button
// to the right of the Command+S … also add a Command+K pill when it applies. There should be a button to go to …
// today's note … It should just say today's note, maybe with an icon of a note").
function renderUnder() {
  const caps = (key) => `<span class="caps"><span class="cap sm">${api.platform === 'darwin' ? '⌘' : 'Ctrl'}</span><span class="cap sm">${key}</span></span>`;
  under.innerHTML = [
    front.noun
      ? `<button type="button" class="act" id="save-page" data-solid title="${esc(front.title)} · ${esc(front.where)}">${caps('S')}<span>Save ${esc(front.noun)}</span>${front.marks ? '<span class="x">+ highlight</span>' : ''}</button>`
      : front.allow ? `<button type="button" class="act plain" id="allow-front" data-solid>Let Engelbart see the page in ${esc(front.app)}</button>` : '',
    front.shot ? `<button type="button" class="act" id="add-shot" data-solid title="${esc(front.title || front.app)}${front.app && front.title ? ` · ${esc(front.app)}` : ''}">${caps('K')}<span>Add screenshot</span></button>` : '',
    `<button type="button" class="act icon" id="open-today" data-solid title="Today’s daily note, ${esc(today)} (UTC)">${icon('note', 14)}<span>Today’s note</span></button>`,
  ].join('');
}
function renderHits(query) {
  const shown = hitsFor === query ? hits : [];
  bar.sel = Math.max(0, Math.min(bar.sel, shown.length));
  more.innerHTML = `${shown.length ? `
    <div class="res-head"><span>${shown.length} from your library</span><span class="r">all projects</span></div>
    <div class="hits" role="listbox">${shown.map((h, i) => `
      <button type="button" class="hit" role="option" data-i="${i}" aria-selected="${i === bar.sel}">
        <span class="ic">${icon(h.icon, 18)}</span>
        <span class="tx"><div class="ti">${esc(h.name)}<span class="ty">${esc(h.type)}</span></div><div class="sn">${markWords(h.snippet, hitWords)}</div></span>
        <span class="op">Open in Engelbart ↵</span>
      </button>`).join('')}</div>` : ''}
    <button type="button" class="askbart" data-i="${shown.length}" aria-selected="${bar.sel === shown.length}">
      <span class="what"><span class="bot">Ask ${AGENT_LABEL[agentOf(q.value).agent || 'bart']}</span><b>“${esc(query || q.value.trim())}”</b></span><span class="ic">${icon('up', 13)}</span>
    </button>`;
  more.querySelectorAll('[data-i]').forEach((el) => {
    const i = Number(el.dataset.i);
    // The pointer moved onto the row: rows that appear under a pointer at rest must not take Enter from Ask Bart.
    const over = (e) => { if (e.type === 'mousemove' && !e.movementX && !e.movementY) return; if (bar.sel !== i) { bar.sel = i; markSel(); } if (shown[i] && shown[i].peek) restPeek(shown[i], el); else leavePeek(); };
    el.addEventListener('mousemove', over);
    el.addEventListener('mouseleave', leavePeek);
    el.addEventListener('click', () => { bar.sel = i; openSelected(); });
  });
}
function markSel() { more.querySelectorAll('[data-i]').forEach((el) => el.setAttribute('aria-selected', String(Number(el.dataset.i) === bar.sel))); }
// What the library has on the question, a little after the typing stops. A question is Bart's to answer, so Ask Bart
// stays the row Enter takes (the last one) however many rows come back above it.
function scheduleFind(query) {
  clearTimeout(findTimer);
  const seq = ++findSeq;
  findTimer = setTimeout(async () => {
    let got = { hits: [], words: [] };
    try { got = await api.find(query); } catch { /* nothing found */ }
    if (seq !== findSeq) return;
    const onBart = bar.sel >= hits.length;
    hits = got.hits || []; hitWords = got.words || []; hitsFor = query;
    if (onBart) bar.sel = hits.length;
    if (bar.open && modeOf(q.value) === 'ask' && queryOf(q.value) === query && !barEl.classList.contains('is-saved')) renderHits(query);
  }, 160);
}

let savedTimer = null;
function showSaved(text, sub, { ms = 1500, bad = false, place = null } = {}) {
  $('#saved-text').textContent = text;
  $('#saved-sub').textContent = sub || '';
  const mark = $('#saved-mark');
  mark.classList.toggle('bad', bad);
  mark.innerHTML = bad ? icon('warn', 14) : icon('check', 14);
  lastPlace = place;
  $('#saved-open').hidden = !place;
  closeMenu(); hidePeek();
  barEl.classList.add('is-saved'); stack.classList.add('saving');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { if (barEl.classList.contains('is-saved')) api.close(); }, ms);
}
const failed = (out, what) => showSaved(what, (out && out.error) || '', { ms: 3200, bad: true });
async function run(work) {
  if (bar.busy) return;
  bar.busy = true; $('#send').disabled = true;
  try { await work(); } finally { bar.busy = false; }
}

// What is typed, sent. Main keeps it (an entry in today's daily note, or in the project picked, with what was in front
// when it was written) or asks it, as the person said or as its reader says (src/main/capture/index.cjs kindOf).
// `intent`: 'ask' from ⌘↵ and the Ask Bart row, '' when Enter alone was pressed.
function setReading(on) {
  barEl.classList.toggle('is-reading', on);
  q.readOnly = on || !!(ans && !ans.done);
}
function submit(intent = '') {
  const text = q.value;
  if ((!bodyOf(text) && !pics.length) || bar.busy || ans) return;
  const d = destOf(), id = newId(), pictures = sentPics();
  sendId = id;
  closeMenu(); hidePeek();
  clearTimeout(findTimer); clearTimeout(linkTimer); clearTimeout(aheadTimer);
  setReading(true);
  const timing = keep(timings.send, { id, sent: stamp() });
  void run(async () => {
    renderBar();
    let out = null;
    try { out = await api.send({ id, text, dest: destInput(), intent, pictures }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    Object.assign(timing, (out && out.t) || {}, { back: stamp(), kind: out && out.kind });
    if (sendId !== id || !bar.open) return;
    setReading(false);
    if (!out.ok) { failed(out, intent === 'ask' ? 'Not asked' : 'Not saved'); return; }
    clearPics(); // they went with it
    if (out.kind === 'ask') { startAnswer(id, out); return; }
    sendId = null;
    more.innerHTML = '';
    const from = front.kind && front.title ? `from ${front.title}${front.marks ? ' + highlight' : ''}` : front.kind === 'app' && front.app ? `from ${front.app}` : '';
    showSaved(`Saved to ${out.name}`, [d ? (d.path.length > 1 ? d.path.join(' › ') : 'top-level project') : 'daily note', from].filter(Boolean).join(' · '),
      { place: { noteId: out.noteId, projectId: out.projectId, workspaceId: out.workspaceId } });
  });
}

/* ---------------------------------------------------------------- a question's answer, under the bar
   Chat's answer as it comes (main's `capture:answer`), then its foot ("Chat · Sonnet · high · 9 s") and the way to the
   note that keeps the exchange. It goes on in main if the bar is closed meanwhile: the answer is in today's note. */
function startAnswer(id, out) {
  if (!ans || ans.id !== id) ans = { id, asked: q.value, noteId: null, step: '', activity: '', lines: [], names: {}, done: false, foot: '', failed: false, stopped: false };
  if (out && out.noteId) ans.noteId = out.noteId;
  if (out && out.chat && !ans.step) ans.step = out.chat;
  setReading(false);
  lastLink = null;
  renderBar();
  renderAnswer();
}
function renderAnswer() {
  if (!ans) return;
  let card = more.querySelector('.ans');
  if (!card) {
    more.innerHTML = '<div class="ans"><div class="ans-body" id="ans-body"></div><div class="ans-foot"><span class="m" id="ans-meta"></span><span id="ans-acts"></span></div></div>';
    card = more.querySelector('.ans');
  }
  const body = $('#ans-body'), text = ans.lines.join('\n'), drawn = `${ans.done ? 'd' : 's'}${text}`;
  if (body.dataset.text !== drawn || body.dataset.wait !== (ans.activity || '')) {
    const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
    body.dataset.text = drawn; body.dataset.wait = ans.activity || '';
    body.innerHTML = text.trim() ? answerBody(text, ans.done, ans.names) : ans.done ? `<div class="ans-wait still">${ans.stopped ? 'Stopped.' : 'No answer came back.'}</div>` : `<div class="ans-wait">${esc(ans.activity || 'Thinking')}</div>`;
    if (atEnd && !ans.done) body.scrollTop = body.scrollHeight;
  }
  $('#ans-meta').textContent = ans.done ? (ans.foot || (ans.stopped ? 'Stopped' : '')) : [ans.step, text.trim() ? ans.activity : ''].filter(Boolean).join(' · ');
  const acts = ans.done ? (ans.noteId ? 'open' : '') : 'stop';
  if ($('#ans-acts').dataset.acts !== acts) {
    $('#ans-acts').dataset.acts = acts;
    $('#ans-acts').innerHTML = acts === 'open' ? '<button type="button" class="lnk" id="ans-open">Open in Engelbart</button>' : acts === 'stop' ? '<button type="button" class="lnk" id="ans-background">Answer in background</button><button type="button" class="lnk quiet" id="ans-stop">Stop</button>' : '';
  }
}
api.onAnswer((event) => {
  const timing = event && timings.send.find((entry) => entry.id === event.id);
  if (timing) { if (!timing.first) timing.first = stamp(); if (event.done) Object.assign(timing, event.t || {}, { finished: stamp() }); }
  if (!event || !bar.open || event.id !== sendId) return;
  if (!ans || ans.id !== event.id) startAnswer(event.id, null);
  if (event.step) ans.step = event.step;
  if (typeof event.activity === 'string') ans.activity = event.activity;
  if (Array.isArray(event.lines)) ans.lines = event.lines;
  if (event.done) {
    ans.done = true; ans.lines = Array.isArray(event.body) ? event.body : ans.lines; ans.names = event.names && typeof event.names === 'object' ? event.names : {}; ans.foot = event.foot || ''; ans.failed = !!event.failed; ans.stopped = !!event.stopped;
    // The question stays in the bar over its answer, selected: typing starts the next thing.
    q.readOnly = false; q.focus(); q.select();
  }
  renderAnswer();
});
// A citation's card on hover, as an answer box has it (model/cite.js citationTip).
const tip = citationTip(document);
more.addEventListener('mouseover', tip.over);
more.addEventListener('mouseout', tip.out);
// No link is this page's to follow.
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[href]')) e.preventDefault(); }, true);
more.addEventListener('click', (e) => {
  if (!ans) return;
  // A citation, a source or a link: opened in Engelbart, which comes forward; the bar gives way to it.
  const link = e.target.closest('.ans-body a[href]');
  if (link) {
    tip.hide();
    void api.openLink(link.getAttribute('href')).then((out) => { if (out && out.ok) api.close(); else failed(out, 'Not opened'); });
    return;
  }
  // The bar closes and the answer goes on into today's note; main makes the question a row of Agents (capture/index.cjs).
  if (e.target.closest('#ans-background')) { api.close(); return; }
  if (e.target.closest('#ans-stop')) void api.stopAsk(ans.id);
  else if (e.target.closest('#ans-open') && ans.noteId) { void api.openPlace({ noteId: ans.noteId }); api.close(); }
});
// ⌘S while the bar is open: the page or pdf in front goes to the library with its highlight (and what is typed, as a
// note on it), linked from today's daily note or filed in the project picked.
function savePage() {
  if (!front.noun || !bar.open || barEl.classList.contains('is-saved')) return;
  void run(async () => {
    const out = await api.savePage({ dest: destInput(), note: q.value, pictures: sentPics() });
    if (!out.ok) { failed(out, `${front.noun === 'PDF' ? 'PDF' : 'Page'} not saved`); return; }
    clearPics();
    showSaved(out.existed ? `Already in the Library` : `Saved ${out.noun} to Library`,
      [out.name, out.marks ? `${out.marks} highlight${out.marks === 1 ? '' : 's'}` : '', out.noted ? 'with your note' : '', out.where ? `in ${out.where}` : `linked from ${out.daily}`].filter(Boolean).join(' · '),
      { ms: 1900, place: { rowId: out.rowId, noteId: out.noteId, projectId: out.projectId, workspaceId: out.workspaceId } });
  });
}
/* ---------------------------------------------------------------- pictures held with what is typed
   ⌘K's picture of the window in front and pictures pasted in (2026-11-23, Hudson: "it wont let me paste in a screenshot
   and also cmd + k doesnt just add the screenshot to the message im typing it like just saved screenshot and doesnt let
   me finsih my message"). Nothing is kept until the bar sends: the bytes stay here, and go with Enter, ⌘↵ or ⌘S. */
const sentPics = () => pics.map(({ name, mime, bytes }) => ({ name, mime, bytes }));
function renderPics() {
  attsEl.hidden = !pics.length && !picNote;
  attsEl.innerHTML = `${pics.map((p) => `<span class="att" data-pic="${esc(p.id)}" title="${esc(p.name)}"><img src="${esc(p.url)}" alt="${esc(p.name)}"><button type="button" class="att-x" data-drop="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">${icon('x', 7)}</button></span>`).join('')}${picNote ? `<span class="att-note" role="status">${esc(picNote)}</span>` : ''}`;
  const send = $('#send');
  if (!barEl.classList.contains('is-reading')) send.disabled = (!bodyOf(q.value) && !pics.length) || bar.busy || !!ans;
}
// What went wrong adding a picture, said in the bar, which stays as it is (the saved line would close it).
function notePic(text) {
  picNote = String(text || '').slice(0, 200);
  clearTimeout(picNoteTimer);
  if (picNote) picNoteTimer = setTimeout(() => { picNote = ''; renderPics(); }, 5000);
  renderPics();
}
function addPic({ name, mime, bytes }) {
  const held = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!PIC_TYPES.includes(mime)) { notePic('Only png, jpeg, gif and webp images can be attached.'); return false; }
  if (!held.length || held.length > MAX_PIC_BYTES) { notePic('The picture is empty or larger than 20 MB.'); return false; }
  if (ans && !ans.done) return false; // a question is being answered: the field is not written in meanwhile
  if (pics.length >= MAX_PICS) { notePic(`At most ${MAX_PICS} pictures go with one message.`); return false; }
  // A new thing is being written: an answer under the bar gives way to it, as it does to typing.
  if (ans) { ans = null; sendId = null; more.innerHTML = ''; q.value = ''; renderBar(); }
  pics.push({ id: newId(), name: String(name || 'Attachment').slice(0, 200), mime, bytes: held, url: URL.createObjectURL(new Blob([held], { type: mime })) });
  picNote = ''; clearTimeout(picNoteTimer);
  renderPics();
  return true;
}
function dropPic(id) {
  const at = pics.findIndex((p) => p.id === id);
  if (at < 0) return;
  URL.revokeObjectURL(pics[at].url);
  pics.splice(at, 1);
  renderPics();
}
function clearPics() {
  for (const p of pics) URL.revokeObjectURL(p.url);
  pics = []; picNote = ''; clearTimeout(picNoteTimer);
  renderPics();
}
attsEl.addEventListener('click', (e) => { const drop = e.target.closest('[data-drop]'); if (drop) { dropPic(drop.dataset.drop); q.focus(); } });
// ⌘K while the bar is open: a picture of the whole window in front, added to what is being typed. The bar stays and the
// caret stays where it was.
async function addShot() {
  if (!bar.open || shooting || bar.busy || barEl.classList.contains('is-saved') || barEl.classList.contains('is-reading')) return;
  shooting = true;
  let out = null;
  try { out = await api.shot(); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
  shooting = false;
  if (!bar.open) return;
  if (!out || !out.ok) notePic((out && out.error) || 'No screenshot was taken.');
  else addPic(out);
  q.focus();
}
// ⌘V: pictures on the clipboard are added; anything else is pasted as the field pastes it. A paste that carries neither
// a file nor text (some apps copy a picture that way) is asked of main, which reads the clipboard's image itself.
const pastedName = (file) => (!file.name || /^image\.\w+$/i.test(file.name) ? 'Pasted image' : file.name.replace(/\.\w+$/, ''));
document.addEventListener('paste', (e) => {
  if (!bar.open || e.target === findEl) return;
  const data = e.clipboardData;
  if (!data) return;
  const files = [...(data.files || [])].filter((file) => /^image\//.test(file.type));
  const fromItems = files.length ? [] : [...(data.items || [])].filter((item) => item.kind === 'file' && /^image\//.test(item.type)).map((item) => item.getAsFile()).filter(Boolean);
  const images = files.length ? files : fromItems;
  if (images.length) {
    e.preventDefault();
    void (async () => {
      for (const file of images) {
        let bytes = null;
        try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { bytes = null; }
        if (!bar.open) return;
        if (bytes) addPic({ name: pastedName(file), mime: file.type, bytes }); else notePic('That picture could not be read.');
      }
      q.focus();
    })();
    return;
  }
  if (data.getData('text/plain')) return; // text: the field's own paste
  e.preventDefault();
  void (async () => {
    let out = null;
    try { out = await api.clipImage(); } catch { out = null; }
    if (bar.open && out && out.ok) { addPic(out); q.focus(); }
  })();
});
function openSelected() {
  const shown = hitsFor === queryOf(q.value) ? hits : [];
  const hit = shown[bar.sel];
  if (!hit) { submit('ask'); return; }
  void run(async () => {
    showSaved(`Opening “${hit.name}”`, 'in Engelbart', { ms: 1300 });
    const out = await api.open(hit.id);
    if (!out.ok) failed(out, 'Not opened');
  });
}

q.addEventListener('input', () => {
  // Something else typed: the answer under the bar gives way to it (it is in today's note).
  if (ans) { ans = null; sendId = null; more.innerHTML = ''; }
  bar.forcedAsk = bar.forcedAsk && !!q.value.trim(); bar.sel = Number.MAX_SAFE_INTEGER; renderBar();
  scheduleAhead();
});
// What is typed, sent to be read ahead once the typing rests (main's capture:prefetch): Enter on the same words then
// finds the reader's word already back (2026-11-22, for speed). Only what the reader would be asked: kept for today, no
// question mark (Ask Bart takes those), no command.
const AHEAD_MS = 450;
let aheadTimer = null;
function scheduleAhead() {
  clearTimeout(aheadTimer);
  const text = q.value;
  if (bar.dest !== 'today' || bar.forcedAsk || modeOf(text) !== 'capture' || bodyOf(text).trim().length < 4) return;
  aheadTimer = setTimeout(() => { if (bar.open && !bar.busy && !ans && q.value === text) api.prefetch(text); }, AHEAD_MS);
}
q.addEventListener('keydown', (e) => {
  const mode = modeOf(q.value);
  // While a question is read or answered, and over its answer, Enter sends nothing again.
  if (e.key === 'Enter' && !e.shiftKey && (ans || barEl.classList.contains('is-reading'))) { e.preventDefault(); return; }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    if (q.value.trim()) submit('ask');
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (mode === 'ask') openSelected(); else submit(''); return; }
  if (mode === 'ask' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const shown = hitsFor === queryOf(q.value) ? hits : [];
    if (!shown.length) return;
    e.preventDefault();
    const n = shown.length + 1;
    bar.sel = (Math.min(bar.sel, shown.length) + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; markSel();
  }
});
$('#send').addEventListener('click', () => { if (modeOf(q.value) === 'ask') openSelected(); else submit(''); });
under.addEventListener('click', (e) => {
  if (e.target.closest('#save-page')) savePage();
  else if (e.target.closest('#add-shot')) void addShot();
  else if (e.target.closest('#open-today')) openToday();
  else if (e.target.closest('#allow-front')) void api.allowFront();
});
// Today's note, in Engelbart, which comes forward; the bar gives way to it.
function openToday() {
  if (!bar.open) return;
  void run(async () => {
    let out = null;
    try { out = await api.openToday(); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    if (out && out.ok) api.close(); else failed(out, 'Not opened');
  });
}
// The bar's ×: closes it as Escape does, and as a press elsewhere does again (2026-11-28; from 2026-11-22, Hudson: "if I
// click elsewhere on the screen, it should not hide the command like Engelbart popup … add a small X though so I can
// close it", a press elsewhere left it up).
$('#shut').addEventListener('click', () => api.close());
// The × never holds the keyboard (2026-11-24, Hudson: "when i do cmd cmd it is not auto allowing me to type the cursor is
// like on the x"): a press on it does not take the caret, and should anything else put it there it goes back to the field.
$('#shut').addEventListener('mousedown', (e) => e.preventDefault());
$('#shut').addEventListener('focus', () => { if (bar.open) q.focus(); });
// The keyboard on the bar's window (as it opens, or given back by ⌘⌘): the caret goes into the field where it was, unless
// a press put it somewhere of its own (the picker's search). What was typed stays.
window.addEventListener('focus', () => {
  if (!bar.open) return;
  const at = document.activeElement;
  if (!at || at === document.body || at === $('#shut')) q.focus();
});
$('#saved-open').addEventListener('click', () => { if (lastPlace) void api.openPlace(lastPlace); });

/* ---------------------------------------------------------------- the picker
   The sidebar's Projects panel (SidebarPanels.jsx ProjectsPanel, ProjectTree) with Today above it. The chosen row is
   filled; top-level projects carry the project icon and what is in them is plain text indented under them. A row's name
   picks it; its chevron opens and folds it (always shown on a top-level project, on hover below one). Find shows a
   project when it or something in it matches, with everything open, as the panel's own search does. */
function closeMenu() { bar.menu = false; menu.hidden = true; $('#dest').setAttribute('aria-expanded', 'false'); }
function renderMenu() {
  const needle = pickMenu.q.trim().toLowerCase();
  const own = (n) => n.name.toLowerCase().includes(needle);
  const matches = (n) => !needle || own(n) || n.children.some(matches);
  $('#menu-today').innerHTML = `<div class="prow top"${bar.dest === 'today' ? ' data-active="1"' : ''}><button type="button" class="pick" data-pick="today" title="Today’s daily note, ${esc(today)} (UTC)"><span class="nm">Today</span></button></div>`;
  const walk = (list, depth) => list.filter(matches).map((n) => {
    const kids = n.children.length, open = needle ? true : pickMenu.expanded.has(n.id), on = n.id === bar.dest;
    return `<div class="prow${depth ? '' : ' top'}"${on ? ' data-active="1"' : ''}>
        <button type="button" class="pick" data-pick="${esc(n.id)}"${needle && own(n) ? ' data-own="1"' : ''} title="${esc(NODES.get(n.id).path.join(' › '))}">${depth ? '' : `<span class="pi">${icon('project', 18)}</span>`}<span class="nm">${esc(n.name)}</span></button>
        <span class="slot">${kids ? `<button type="button" class="chev${depth && !open ? ' on-hover' : ''}" data-tog="${esc(n.id)}" data-open="${open ? 1 : 0}" aria-label="${open ? 'Fold' : 'Open'} ${esc(n.name)}">${icon('pchev', 13)}</button>` : ''}</span>
      </div>${kids && open ? `<div class="kids" style="padding-left:${depth ? 18 : 22}px">${walk(n.children, depth + 1)}</div>` : ''}`;
  }).join('');
  const short = !needle && !pickMenu.all && TREE.length > TOP_ROWS;
  let rows = walk(short ? TREE.slice(0, TOP_ROWS) : TREE, 0);
  if (short) rows += `<div class="prow top rest"><button type="button" class="pick" data-more><span class="pi"></span><span class="nm">More…</span><span class="s">${TREE.length - TOP_ROWS} more</span></button></div>`;
  const scroll = treeEl.scrollTop;
  treeEl.innerHTML = rows || `<div class="m-empty">${TREE.length ? 'No project by that name.' : 'No projects yet.'}</div>`;
  treeEl.scrollTop = scroll;
  $('#menu-count').textContent = NODES.size || '';
}
findEl.addEventListener('input', () => { pickMenu.q = findEl.value; treeEl.scrollTop = 0; renderMenu(); });
// Enter takes the first project whose own name matches.
findEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const first = treeEl.querySelector('[data-own]');
  if (first) first.click();
});
function openMenu() {
  bar.menu = true; $('#dest').setAttribute('aria-expanded', 'true');
  hidePeek();
  // Each opening starts folded, showing only where the capture is going: the way down to the chosen project is open,
  // and More… too if it is past the first four.
  pickMenu.expanded.clear(); pickMenu.all = false; pickMenu.q = ''; findEl.value = '';
  const at = destOf();
  if (at) {
    let id = '';
    for (const node of pathNodes(at.node.id).slice(0, -1)) { id = node.id; pickMenu.expanded.add(id); }
    if (TREE.findIndex((n) => n.id === pathNodes(at.node.id)[0].id) >= TOP_ROWS) pickMenu.all = true;
  }
  // Anchored under the Today button, wherever the growing bar has put it.
  const dest = $('#dest'), r = dest.getBoundingClientRect(), s = stack.getBoundingClientRect();
  const top = r.bottom - s.top + 6;
  menu.style.top = `${top}px`;
  menu.style.right = `${s.right - r.right}px`;
  menu.style.maxHeight = `${Math.max(160, Math.min(420, window.innerHeight - s.top - top - 12))}px`;
  renderMenu();
  menu.hidden = false;
  treeEl.scrollTop = 0;
  const chosen = treeEl.querySelector('[data-active]'), down = chosen ? chosen.offsetTop - treeEl.offsetTop : 0;
  if (down > treeEl.clientHeight - 40) treeEl.scrollTop = down - treeEl.clientHeight / 2;
  findEl.focus({ preventScroll: true });
}
// The nodes from a top-level project down to `id`.
function pathNodes(id) {
  const out = [];
  (function find(list, above) {
    for (const node of list) { const here = [...above, node]; if (node.id === id) { out.push(...here); return true; } if (find(node.children, here)) return true; }
    return false;
  })(TREE, []);
  return out;
}
$('#dest').addEventListener('click', (e) => { e.stopPropagation(); if (bar.menu) closeMenu(); else openMenu(); });
menu.addEventListener('click', (e) => {
  e.stopPropagation(); // the menu re-renders under the click, so the document listener would no longer find the target in it
  const tog = e.target.closest('[data-tog]'), rest = e.target.closest('[data-more]'), pick = e.target.closest('[data-pick]');
  if (tog) {
    const id = tog.dataset.tog;
    if (pickMenu.expanded.has(id)) { const under = new Set(descendants(id)); for (const held of [...pickMenu.expanded]) if (held === id || under.has(held)) pickMenu.expanded.delete(held); }
    else pickMenu.expanded.add(id);
    renderMenu();
  } else if (rest) { pickMenu.all = true; renderMenu(); }
  else if (pick) { bar.dest = pick.dataset.pick; closeMenu(); renderBar(); q.focus(); }
});
function descendants(id) {
  const out = [], at = NODES.get(id);
  (function walk(list) { for (const node of list) { out.push(node.id); walk(node.children); } })(at ? at.node.children : []);
  return out;
}
document.addEventListener('click', (e) => { if (bar.menu && !menu.contains(e.target)) closeMenu(); });

/* ---------------------------------------------------------------- keys that are the bar's wherever the caret is */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); if (bar.menu) { closeMenu(); q.focus(); } else api.close(); return; }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === 'KeyS') { e.preventDefault(); savePage(); }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === 'KeyK') { e.preventDefault(); void addShot(); }
});

/* ---------------------------------------------------------------- opened and closed by main */
api.onOpen((payload) => {
  const timing = keep(timings.open, { ...((payload && payload.timing) || {}), got: stamp() });
  front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false, ...(payload && payload.front) };
  today = (payload && payload.today) || '';
  chat = (payload && payload.chat) || '';
  layout = (payload && payload.layout) || layout;
  stack.style.setProperty('--left', `${layout.left}px`);
  stack.style.setProperty('--top', `${layout.top}px`);
  stack.style.setProperty('--bar-width', `${layout.barWidth}px`);
  bar.open = true; bar.forcedAsk = false; bar.sel = 0; bar.dest = 'today'; bar.busy = false;
  ans = null; sendId = null; setReading(false); more.innerHTML = '';
  clearPics(); shooting = false;
  hits = []; hitWords = []; hitsFor = null; lastLink = null;
  clearTimeout(savedTimer);
  barEl.classList.remove('is-saved'); stack.classList.remove('saving');
  q.value = '';
  closeMenu();
  renderBar();
  tellBar();
  q.focus();
  timing.drawn = stamp();
  requestAnimationFrame(() => { timing.frame = stamp(); });
  // The projects as they are now; the picker shows the ones from last time until they come.
  api.tree().then((tree) => { TREE = Array.isArray(tree) ? tree : []; indexTree(TREE); if (bar.menu) renderMenu(); }).catch(() => {});
});
api.onClosed(() => {
  bar.open = false;
  drag = null;
  ans = null; sendId = null; setReading(false);
  clearPics(); // nothing was kept of them: they are dropped with the bar
  clearTimeout(savedTimer); clearTimeout(findTimer); clearTimeout(linkTimer); clearTimeout(aheadTimer);
  closeMenu(); hidePeek();
  setSolid(false);
});
// What is in front, asked again while the bar is up (⌘⌘ gave it the keyboard back): the pills under it follow (an answer or a saved line has none).
api.onFront((said) => {
  if (!bar.open) return;
  front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false, shot: false, ...(said || {}) };
  if (!ans && !barEl.classList.contains('is-reading') && !barEl.classList.contains('is-saved')) renderUnder();
});
renderBar();
