// The capture bar's page (2026-11-17): design/quick-capture-mockup's bar on the app's own data. Main opens it over
// whatever is in front (src/main/capture) and tells it what that is; everything it does goes through window.captureAPI
// (src/main/capture/preload.cjs).
//
//   Enter      sends what is typed. Main says whether it is a question or a thing to keep (src/main/capture/classify.cjs:
//              Haiku or Luna reads it) unless the person already has: /ask and /remember at the start, ⌘↵, the Ask Bart
//              row (a line that asks outright, a word that asks then "?", has it selected) and a project picked to save into.
//   kept       an entry in today's daily note, or in the project picked; the bar says so and closes.
//   asked      Chat answers under the bar, as it comes, and the exchange is kept in today's note. Engelbart is not
//              brought forward (Hudson, 2026-11-18: "it shouldnt open if it is just a quick question").
//   reply      under Chat's answer the field is for a reply (2026-11-30, Hudson: "i should be able to respond to cmd cmd
//              questions"): Enter or ⌘↵ asks it as the next turn of the same conversation, with no reader; it is drawn
//              under the turns before it and kept under them in today's note. Shift+Enter is a new line; /remember
//              keeps a line instead, and @discover, @create or @brainstorm asks that agent anew. While an answer comes the
//              field waits; Esc, the × and a press elsewhere close the bar as ever, and the answer goes on in the note.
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
//   @          the document's @ menu (2026-11-30, Hudson: "i should be able to @mention and use the same keybindings
//              within the cmd cmd thing"): its rows, its search and its keys (./mention.js). A pick is shown `@Name`, in
//              blue, and sent as the token a document writes, so it is a live mention in today's note. The words the
//              bar asks agents by (@chat, @bart, @discover, @create, @brainstorm, @orient) are its first rows, and
//              Enter on one writes it.
//   text keys  as a document's (./mention.js): ⌘B and ⌘I, Tab and Shift+Tab a step in and back, Shift+Enter goes on
//              with a list, Backspace takes a mention whole (Delete too, before one) and a list's mark at its start, a
//              paste from a PDF loses the page's line breaks and one from a web page keeps its links. ⌘Z is the field's.
import './capture.css';
import { parseMode, commandOf, bodyOf, agentOf, AGENT_LABEL, urlOf, previewHtml, answerHtml, markWords, esc } from '../../shared/capture-text.cjs';
import { citationTip } from '../model/cite.js';
import { hitMaps, nameParts, parentRel, isFolderRow } from '../model/rail.js';
import { kindKey } from '../model/kind.js';
import { withLinks } from '../model/doc.js';
import { pdfText } from '../model/paste.js';
import { answerBody } from './answer.js';
import { EFFORT_LABELS, effortOf } from '../../main/bart/question.cjs';
import { showPicker, hidePicker } from './picker.jsx';
import { whenLabel, quickChoices, localInput } from '../../shared/capture-when.cjs';
import { Picks, readMention, menuRows, startIndex, pickOf, folderPath, namesOf, wrapEdit, indentEdit, newLineEdit, deleteEdit } from './mention.js';

const api = window.captureAPI;
const $ = (s, el = document) => el.querySelector(s);
const icon = (id, size = 16) => `<svg width="${size}" height="${size}"><use href="#i-${id}"/></svg>`;
const kicon = (id, size = 16) => `<svg width="${size}" height="${size}"><use href="#k-${id}"/></svg>`;

const q = $('#q'), barEl = $('#bar'), stack = $('#stack'), more = $('#more'), menu = $('#menu'), peek = $('#peek'), under = $('#under'), attsEl = $('#atts');
const treeEl = $('#menu-tree'), findEl = $('#menu-find');

const TOP_ROWS = 4; // top-level projects shown before More…
const bar = { open: false, forcedAsk: false, sel: 0, dest: 'today', menu: false, busy: false, choice: null, picker: null, reminding: null };
let front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false };
let today = '';
let chat = ''; // the step a question starts on ("Sonnet · high"), as main said when the bar opened
// The models the selector lists and where a question starts ({ models, current }, main's `pick` as the bar opened), and
// the model and effort picked in it for this opening (bar.choice).
let pickable = null;
let layout = { side: 352 };
let TREE = [];
let NODES = new Map(); // id → { node, path: [names from the top-level project down to it] }
const pickMenu = { expanded: new Set(), all: false, q: '' };
let hits = [], hitWords = [], hitsFor = null, findTimer = null, findSeq = 0;
let lastPlace = null; // where the last capture went, for "Open in Engelbart"
// The answer under the bar, while a question is asked and after: { id, asked, step, activity, lines, names, done, foot, failed, stopped }.
let ans = null;
// The conversation it is the last turn of (2026-11-30, Hudson: "i should be able to respond to cmd cmd questions"):
// { thread (main's key for Chat's conversation; null for another agent's answer, which takes no reply), noteId, turns,
// error (a reply that was not sent, said on the foot) }. With a thread, what is typed under the answer is the next turn.
let talk = null;
const PLACEHOLDER = 'Capture a thought, or ask…';
/** Whether what is typed now goes on with the conversation under the bar: Chat's, its last answer in. */
const replying = () => !!(talk && talk.thread && ans && ans.done);
/** Whether `text`, typed under an answer, is a reply to it: not kept (/remember) and not for another agent (main's rule too). */
const isReply = (text) => replying() && commandOf(text) !== 'remember' && (!agentOf(text).agent || agentOf(text).agent === 'bart');
function dropTalk() { ans = null; talk = null; sendId = null; more.innerHTML = ''; syncHold(); }
// Held up while Bart answers (2026-12-01, Hudson: "if bart is stilln responding in a cmd cmd window cvlicking elsewhere on
// screenshouldnt cloise this … if ive hovered oncen its done generatign then clicking elsewhere dismisses it"): a press
// elsewhere leaves the bar up while an answer comes, and once it is done until the pointer has been over it (`seen`).
// Main keeps the word (window.cjs hold); Escape, the × and ⌘⌘ close it as ever.
let seen = false, holding = false;
function syncHold() {
  // also while a reminder's time is being picked: the picker's calendar is a window of its own (./capture.js remind)
  const on = !!(bar.open && ((ans && (!ans.done || !seen)) || (bar.reminding && bar.reminding.picking)));
  if (on === holding) return;
  holding = on;
  api.hold(on);
}
function lookedAt() {
  if (!ans || !ans.done || seen) return;
  seen = true;
  syncHold();
}
/* ---------------------------------------------------------------- the model and effort (2026-12-11)
   Hudson: "It should also like show the selector picker like a Bart chat because I don't see that here. It should also be
   able to escalate to a harder model, just like a Bart chat." The chip beside the field opens the document's selector for
   the next question or reply; the ↻ under a finished answer opens it with a send that asks that answer again on what is
   marked. A pick holds for this opening of the bar. Flags typed in the line (--opus, --max) still work; a pick wins. */
const providerOf = (key) => (pickable ? Object.keys(pickable.models.providers).find((id) => pickable.models.providers[id].models[key]) : null) || null;
const pickedNow = () => (bar.choice && providerOf(bar.choice.model) ? { provider: providerOf(bar.choice.model), ...bar.choice } : pickable && pickable.current);
function chipLabel() {
  const at = pickedNow(), entry = at && pickable.models.providers[at.provider], model = entry && entry.models[at.model];
  return model ? `${model.name} ${EFFORT_LABELS[at.effort] || at.effort}` : chat.replace(' · ', ' ');
}
// What answered a turn, read from its foot ("Chat · Sonnet · high · 9 s"), as the document's Regenerate reads it.
function ranWith(foot) {
  if (!pickable) return null;
  const parts = String(foot || '').split(' · ');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const effort = effortOf(parts[i + 1]);
    if (!effort) continue;
    for (const [provider, entry] of Object.entries(pickable.models.providers)) for (const [key, model] of Object.entries(entry.models)) if (model.name === parts[i]) return { provider, model: key, effort };
  }
  return null;
}
// A choice as an answer's first line says its step: "Opus · max".
function stepText(choice) {
  const entry = pickable && pickable.models.providers[providerOf(choice.model)], model = entry && entry.models[choice.model];
  return model ? `${model.name} · ${String(EFFORT_LABELS[choice.effort] || choice.effort).toLowerCase()}` : chat;
}
function anchorOf(el) { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }
function drawPicker() {
  const pk = bar.picker;
  if (!pk || !pickable) { hidePicker(); return; }
  showPicker($('#pick'), {
    models: pickable.models,
    current: pk.kind === 'regen' ? pk.current : pickedNow(),
    anchor: pk.anchor,
    onPick: (choice) => {
      if (pk.kind === 'regen') { pk.current = { provider: providerOf(choice.model) || pk.current.provider, ...choice }; drawPicker(); return; }
      bar.choice = { model: choice.model, effort: choice.effort };
      $('#model-label').textContent = chipLabel();
      drawPicker();
    },
    onSend: pk.kind === 'regen' ? () => { const { model, effort } = pk.current; closePicker(); regenerate({ model, effort }); } : undefined,
  });
}
function openPicker(kind, el) {
  if (!pickable) return;
  if (bar.picker && bar.picker.kind === kind) { closePicker(); return; }
  bar.picker = { kind, anchor: anchorOf(el), current: kind === 'regen' ? ranWith(ans && ans.foot) || pickedNow() : null };
  if (kind === 'chip') $('#model').setAttribute('aria-expanded', 'true');
  drawPicker();
}
function closePicker() {
  if (!bar.picker) return;
  bar.picker = null;
  $('#model').setAttribute('aria-expanded', 'false');
  hidePicker();
}
// The last answer asked again on `choice` (main's capture:regenerate): its turn waits for the new answer, which comes on
// the same channel as a question's. Not asked, the answer it had is drawn again and the reason said on the foot.
function regenerate(choice) {
  if (!ans || !ans.done || !talk || !talk.thread || bar.busy) return;
  const was = { ...ans }, id = newId();
  Object.assign(ans, { id, lines: [], names: {}, done: false, foot: '', failed: false, stopped: false, activity: '', step: stepText(choice) });
  sendId = id; seen = false; talk.error = '';
  setReading(false); renderBar(); renderAnswer(); syncHold();
  void (async () => {
    let out = null;
    try { out = await api.regenerate({ id, thread: talk.thread, choice }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    if (!bar.open || !talk || ans.id !== id) return;
    if (!out || !out.ok) {
      Object.assign(ans, was); sendId = was.id;
      talk.error = `Not asked again${out && out.error ? `: ${out.error}` : ''}`;
      renderBar(); renderAnswer(); syncHold();
      return;
    }
    if (out.chat && !ans.lines.length && !ans.done) { ans.step = out.chat; renderAnswer(); }
  })();
}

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
// The mentions picked into the field from the @ menu: shown `@Name`, sent as their tokens (./mention.js Picks).
const picks = new Picks();
const wired = (text) => picks.wire(text);
const modeOf = (text) => parseMode(wired(text), bar.forcedAsk);
// What the library is searched for and the Ask row shows: what is typed without its command and the agent it names,
// a mention as its name.
const queryOf = (text) => namesOf(agentOf(wired(text)).rest);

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
const DRAG_SKIP = 'textarea,input,button,a,[role=option],.ans-body,.atts,.menu,.amenu,.peek,.pick';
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
  const text = q.value, mode = isReply(text) ? 'ask' : modeOf(text), url = mode === 'capture' && !ans ? urlOf(wired(text)) : null;
  hidePeek();
  fitQ();
  const send = $('#send'), reading = barEl.classList.contains('is-reading');
  send.disabled = (!bodyOf(text) && !pics.length) || bar.busy || (!!ans && !replying());
  send.setAttribute('aria-label', isReply(text) ? 'Reply' : mode === 'ask' ? 'Ask Bart' : 'Capture');
  const placeholder = talk && talk.thread ? 'Reply…' : PLACEHOLDER;
  if (q.placeholder !== placeholder) q.placeholder = placeholder;
  send.innerHTML = reading ? '<span class="spin"></span>' : mode === 'ask' ? icon('enter', 15) : icon('up', 16);
  const d = destOf();
  $('#dest-label').textContent = d ? d.node.name : 'Today';
  $('#dest').title = d ? d.path.join(' › ') : `Today’s daily note, ${today} (UTC)`;
  $('#dest').style.visibility = mode === 'ask' || ans ? 'hidden' : '';
  // The model chip, where a question to Chat is typed or a reply under its answer: in the place of the project picker.
  const chip = !!pickable && !reading && (replying() || (mode === 'ask' && !ans && (!agentOf(wired(text)).agent || agentOf(wired(text)).agent === 'bart')));
  const modelEl = $('#model');
  if (modelEl.hidden === chip) modelEl.hidden = !chip;
  $('#dest').style.display = chip ? 'none' : '';
  if (chip) $('#model-label').textContent = chipLabel();
  else if (bar.picker && bar.picker.kind === 'chip') closePicker();
  // An answer stays under the bar until something else is typed.
  if (ans) { under.innerHTML = ''; return; }
  if (reading) return;
  // A reminder waiting for its time stays under the bar until something is typed.
  if (bar.reminding && !text.trim()) { under.innerHTML = ''; return; }
  if (bar.reminding) { bar.reminding = null; syncHold(); }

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
        if (seq !== linkSeq || urlOf(wired(q.value)) !== url || modeOf(q.value) !== 'capture') return;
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
  const caps = (key) => `<span class="caps"><span class="cap sm">⌘</span><span class="cap sm">${key}</span></span>`;
  under.innerHTML = [
    // Resume (2026-12-11, Hudson: "add an always there pill that says resume … only if the last thing was a Bart chat"):
    // the bar's last conversation with Chat, drawn again with its reply field.
    bar.resume ? `<button type="button" class="act icon" id="resume" data-solid title="The last conversation with Bart in this bar">${kicon('chat', 14)}<span>Resume</span></button>` : '',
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
      <span class="what"><span class="bot">Ask ${AGENT_LABEL[agentOf(wired(q.value)).agent || 'bart']}</span><b>“${esc(query || q.value.trim())}”</b></span><span class="ic">${icon('up', 13)}</span>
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
  const shown = q.value, text = wired(shown);
  if ((!bodyOf(text) && !pics.length) || bar.busy || (ans && !replying())) return;
  if (isReply(text)) { sendReply(text, shown); return; }
  const d = destOf(), id = newId(), pictures = sentPics();
  // Under an answer, a line kept (/remember) or for another agent leaves the conversation: what it does is said as ever.
  const thread = talk && talk.thread && ans && ans.done ? talk.thread : undefined;
  sendId = id;
  closeMenu(); closeAt(); hidePeek(); closePicker();
  clearTimeout(findTimer); clearTimeout(linkTimer); clearTimeout(aheadTimer);
  setReading(true);
  const timing = keep(timings.send, { id, sent: stamp() });
  void run(async () => {
    renderBar();
    let out = null;
    try { out = await api.send({ id, text, dest: destInput(), intent, pictures, thread, choice: bar.choice }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    Object.assign(timing, (out && out.t) || {}, { back: stamp(), kind: out && out.kind });
    if (sendId !== id || !bar.open) return;
    setReading(false);
    if (!out.ok) { failed(out, intent === 'ask' ? 'Not asked' : 'Not saved'); return; }
    // Asked under an answer for another agent: a conversation of its own (its first events may have begun it already).
    if (out.kind === 'ask' && talk && !(ans && ans.id === id)) { dropTalk(); sendId = id; }
    clearPics(); // they went with it
    if (out.kind === 'ask') { startAnswer(id, out); return; }
    sendId = null;
    if (out.kind === 'remind') { reminded(out); return; }
    more.innerHTML = '';
    const from = front.kind && front.title ? `from ${front.title}${front.marks ? ' + highlight' : ''}` : front.kind === 'app' && front.app ? `from ${front.app}` : '';
    showSaved(`Saved to ${out.name}`, [d ? (d.path.length > 1 ? d.path.join(' › ') : 'top-level project') : 'daily note', from].filter(Boolean).join(' · '),
      { place: { noteId: out.noteId, projectId: out.projectId, workspaceId: out.workspaceId } });
  });
}

/* ---------------------------------------------------------------- a reminder (2026-12-11, board card `reminders`)
   The reader's third answer. A time the line gave: set, and the bar says what and when. No time: the bar shows a time
   pill, a few quick choices and a picker for any other; until one is picked nothing is set, and closing the bar sets
   nothing (Hudson: "it shouldn't default to the next day at 9 AM, that's stupid"). A day without a clock time ("remind me
   tomorrow to…") puts the choices on that day. */
function reminded(out) {
  q.value = ''; picks.clear();
  if (out.at) { showReminded(out); return; }
  bar.reminding = { text: out.text, day: out.day ? new Date(out.day) : null, picking: false };
  renderReminding();
  renderBar();
}
function showReminded(kept) {
  bar.reminding = null; syncHold();
  more.innerHTML = '';
  showSaved(`Reminder set for ${whenLabel(kept.at)}`, kept.text, { ms: 2600 });
}
function renderReminding() {
  const r = bar.reminding;
  if (!r) return;
  const now = new Date(), choices = quickChoices(now, r.day);
  const start = r.day && r.day > now ? new Date(r.day.getTime() + 9 * 3_600_000) : new Date(now.getTime() + 3_600_000);
  more.innerHTML = `<div class="remind" data-solid>
    <div class="rm-what"><span class="rm-k">Remind me</span><span class="rm-t">${esc(r.text)}</span></div>
    <div class="rm-times" role="group" aria-label="When">
      ${choices.map((c, i) => `<button type="button" class="act rm-at" data-i="${i}" title="${esc(whenLabel(c.at, now))}">${esc(c.label)}</button>`).join('')}
      <label class="act rm-pick"><input type="datetime-local" id="rm-when" value="${localInput(start)}" min="${localInput(now)}" aria-label="Another time"></label>
      <button type="button" class="act rm-set" id="rm-set">Set</button>
    </div>
    <div class="rm-err" id="rm-err" hidden></div>
  </div>`;
  more.querySelectorAll('.rm-at').forEach((el) => el.addEventListener('click', () => setReminder(choices[Number(el.dataset.i)].at)));
  const when = $('#rm-when');
  when.addEventListener('focus', () => { r.picking = true; syncHold(); });
  when.addEventListener('blur', () => { r.picking = false; syncHold(); });
  when.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setReminder(new Date(when.value)); } });
  $('#rm-set').addEventListener('click', () => setReminder(new Date(when.value)));
}
function setReminder(atTime) {
  const r = bar.reminding;
  if (!r || bar.busy) return;
  const err = $('#rm-err');
  if (Number.isNaN(atTime.getTime())) { err.hidden = false; err.textContent = 'Pick a time.'; return; }
  void run(async () => {
    let out = null;
    try { out = await api.remind({ text: r.text, at: atTime.toISOString() }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    if (!bar.open || bar.reminding !== r) return;
    if (!out || !out.ok) { err.hidden = false; err.textContent = `Not set${out && out.error ? `: ${out.error}` : ''}`; return; }
    showReminded(out);
  });
}

/* ---------------------------------------------------------------- a question's answer, under the bar
   Chat's answer as it comes (main's `capture:answer`), then its foot ("Chat · Sonnet · high · 9 s") and the way to the
   note that keeps the exchange. It goes on in main if the bar is closed meanwhile: the answer is in today's note. */
function newTurn(id, typed) {
  const asked = agentOf(typed).rest || bodyOf(typed);
  return { id, asked: asked || (pics.length ? 'Picture' : ''), typed, step: '', activity: '', lines: [], names: {}, done: false, foot: '', failed: false, stopped: false };
}
function startAnswer(id, out) {
  if (!ans || ans.id !== id) {
    ans = newTurn(id, q.value); seen = false;
    talk = { thread: null, noteId: null, turns: [ans], error: '' };
    // The question moves out of the field to the top of its conversation; the field is where a reply is typed.
    q.value = ''; picks.clear();
  }
  if (out && out.thread) talk.thread = out.thread;
  if (out && out.noteId) talk.noteId = out.noteId;
  if (out && out.chat && !ans.step) ans.step = out.chat;
  setReading(false);
  lastLink = null;
  renderBar();
  renderAnswer();
  syncHold();
}
// A reply typed under Chat's answer: its turn is drawn at once under the last, and main asks it in the same conversation
// (index.cjs capture:send with `thread`). Not sent, the turn goes and what was typed is back in the field, the reason
// said on the foot; the conversation stays.
function sendReply(text, shown = text) {
  closePicker();
  const id = newId(), pictures = sentPics(), turn = newTurn(id, shown);
  turn.step = bar.choice ? stepText(bar.choice) : chat;
  talk.turns.push(turn); talk.error = '';
  ans = turn; sendId = id; seen = false;
  q.value = '';
  clearTimeout(aheadTimer);
  setReading(false);
  renderBar(); renderAnswer(); syncHold();
  const timing = keep(timings.send, { id, sent: stamp(), reply: true });
  void run(async () => {
    let out = null;
    try { out = await api.send({ id, text, intent: 'ask', pictures, thread: talk.thread, choice: bar.choice }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    Object.assign(timing, (out && out.t) || {}, { back: stamp(), kind: out && out.kind });
    if (!bar.open || !talk || !talk.turns.includes(turn)) return;
    if (!out || !out.ok || out.kind !== 'ask') {
      talk.turns.pop(); ans = talk.turns[talk.turns.length - 1]; sendId = ans.id;
      talk.error = `Not asked${out && out.error ? `: ${out.error}` : ''}`;
      if (!q.value) q.value = shown;
      setReading(false); renderBar(); renderAnswer(); syncHold(); q.focus();
      return;
    }
    clearPics(); // they went with it
    if (!q.value) picks.clear();
    if (out.chat && !turn.done && !turn.lines.length) turn.step = out.chat;
    renderAnswer();
  });
}
// A turn as the conversation under the bar draws it: what was asked, then its answer (as it comes, then whole).
function turnBody(turn) {
  const text = turn.lines.join('\n');
  return text.trim() ? answerBody(text, turn.done, turn.names) : turn.done ? `<div class="ans-wait still">${turn.stopped ? 'Stopped.' : 'No answer came back.'}</div>` : `<div class="ans-wait">${esc(turn.activity || 'Thinking')}</div>`;
}
function renderAnswer() {
  if (!ans || !talk) return;
  let card = more.querySelector('.ans');
  if (!card) {
    more.innerHTML = '<div class="ans"><div class="ans-body" id="ans-body"></div><div class="ans-foot"><span class="m" id="ans-meta"></span><span id="ans-acts"></span></div></div>';
    card = more.querySelector('.ans');
  }
  const body = $('#ans-body');
  const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
  // Each turn drawn once it changes; earlier turns are left as they are (a selection in them stays).
  const shown = new Set(talk.turns.map((turn) => turn.id));
  for (const el of [...body.children]) if (!shown.has(el.dataset.turn)) el.remove();
  let added = null;
  talk.turns.forEach((turn, n) => {
    let el = body.querySelector(`[data-turn="${turn.id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'turn'; el.dataset.turn = turn.id;
      el.innerHTML = `<p class="ans-q"></p><div class="ans-a"></div>`;
      el.firstChild.textContent = turn.asked;
      body.appendChild(el);
      if (n > 0) added = el;
    }
    const a = el.lastChild, drawn = `${turn.done ? 'd' : 's'}${turn.lines.join('\n')}\u0000${turn.done ? '' : turn.activity || ''}`;
    if (a.dataset.drawn !== drawn) { a.dataset.drawn = drawn; a.innerHTML = turnBody(turn); }
  });
  // A reply just sent: its question at the top of what shows; while an answer comes, the end stays in view.
  if (added) body.scrollTop = Math.max(0, added.offsetTop - body.offsetTop - 2);
  else if (atEnd && !ans.done) body.scrollTop = body.scrollHeight;
  const text = ans.lines.join('\n');
  $('#ans-meta').textContent = talk.error || (ans.done ? (ans.foot || (ans.stopped ? 'Stopped' : '')) : [ans.step, text.trim() ? ans.activity : ''].filter(Boolean).join(' · '));
  // ↻ under Chat's finished answer (not one stopped): the selector, to ask it again on another model.
  const regen = ans.done && !ans.stopped && !!talk.thread && !!pickable;
  const acts = ans.done ? `${regen ? 'regen ' : ''}${talk.noteId ? 'open' : ''}` : 'stop';
  if ($('#ans-acts').dataset.acts !== acts) {
    $('#ans-acts').dataset.acts = acts;
    const regenEl = regen ? '<button type="button" class="lnk quiet regen" id="ans-regen" aria-label="Ask again on another model" title="Ask again on another model" aria-haspopup="dialog"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></button>' : '';
    $('#ans-acts').innerHTML = ans.done ? `${regenEl}${talk.noteId ? '<button type="button" class="lnk" id="ans-open">Open in Engelbart</button>' : ''}` : acts === 'open' ? '<button type="button" class="lnk" id="ans-open">Open in Engelbart</button>' : acts === 'stop' ? '<button type="button" class="lnk" id="ans-background">Answer in background</button><button type="button" class="lnk quiet" id="ans-stop">Stop</button>' : '';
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
    // The field is free again: a reply to Chat's answer is typed there (anything else typed starts the next thing).
    q.readOnly = false; q.focus();
    renderBar();
    renderAnswer();
    // the pointer already on the answer as it finishes: looked at
    if (more.querySelector('.ans:hover')) seen = true;
    syncHold();
    return;
  }
  renderAnswer();
});
// The pointer over the finished answer: it has been looked at, and a press elsewhere closes the bar again.
more.addEventListener('mousemove', (e) => { if (e.target.closest && e.target.closest('.ans')) lookedAt(); });
more.addEventListener('mouseover', (e) => { if (e.target.closest && e.target.closest('.ans')) lookedAt(); });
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
  if (e.target.closest('#ans-regen')) { openPicker('regen', e.target.closest('#ans-regen')); return; }
  if (e.target.closest('#ans-stop')) void api.stopAsk(ans.id);
  else if (e.target.closest('#ans-open') && talk && talk.noteId) { void api.openPlace({ noteId: talk.noteId }); api.close(); }
});
// ⌘S while the bar is open: the page or pdf in front goes to the library with its highlight (and what is typed, as a
// note on it), linked from today's daily note or filed in the project picked.
function savePage() {
  if (!front.noun || !bar.open || barEl.classList.contains('is-saved')) return;
  void run(async () => {
    const out = await api.savePage({ dest: destInput(), note: wired(q.value), pictures: sentPics() });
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
  if (!barEl.classList.contains('is-reading')) send.disabled = (!bodyOf(q.value) && !pics.length) || bar.busy || (!!ans && !replying());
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
  if (ans && !replying()) { dropTalk(); q.value = ''; renderBar(); }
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
  const plain = (data.getData('text/plain') || '').replace(/\r/g, '');
  if (plain) { if (e.target === q) { e.preventDefault(); pasteText(plain, data.getData('text/html')); } return; }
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
  // Something else typed: the answer under the bar gives way to it (it is in today's note), unless it is Chat's, whose
  // conversation what is typed goes on with.
  if (ans && !(talk && talk.thread)) dropTalk();
  if (talk && talk.error) { talk.error = ''; renderAnswer(); }
  bar.forcedAsk = bar.forcedAsk && !!q.value.trim(); bar.sel = Number.MAX_SAFE_INTEGER; renderBar();
  renderMarks();
  if (!writing) readAt();
  scheduleAhead();
});
// What is typed, sent to be read ahead once the typing rests (main's capture:prefetch): Enter on the same words then
// finds the reader's word already back (2026-11-22, for speed). Only what the reader would be asked: kept for today, no
// line that asks outright (Ask Bart takes those), no command.
const AHEAD_MS = 450;
let aheadTimer = null;
function scheduleAhead() {
  clearTimeout(aheadTimer);
  const text = q.value;
  if (bar.dest !== 'today' || bar.forcedAsk || ans || modeOf(text) !== 'capture' || bodyOf(text).trim().length < 4) return;
  aheadTimer = setTimeout(() => { if (bar.open && !bar.busy && !ans && q.value === text) api.prefetch(wired(text)); }, AHEAD_MS);
}
q.addEventListener('keydown', (e) => {
  if (atKey(e) || textKey(e)) return;
  const mode = modeOf(q.value);
  // While a question is read or answered, and over another agent's answer, Enter sends nothing again. Under Chat's
  // answer, Enter and ⌘↵ send what is typed as the next turn (a reply asks: no reader), and Shift+Enter is a new line.
  if (e.key === 'Enter' && !e.shiftKey && (barEl.classList.contains('is-reading') || (ans && !replying()))) { e.preventDefault(); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && replying()) { e.preventDefault(); if (q.value.trim() || pics.length) submit(e.metaKey || e.ctrlKey ? 'ask' : ''); return; }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    if (q.value.trim()) submit('ask');
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (mode === 'ask') openSelected(); else submit(''); return; }
  if (mode === 'ask' && !ans && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const shown = hitsFor === queryOf(q.value) ? hits : [];
    if (!shown.length) return;
    e.preventDefault();
    const n = shown.length + 1;
    bar.sel = (Math.min(bar.sel, shown.length) + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; markSel();
  }
});
$('#model').addEventListener('mousedown', (e) => e.preventDefault()); // the caret stays in the field
$('#model').addEventListener('click', () => openPicker('chip', $('#model')));
// A press anywhere but the selector and what opened it closes it.
document.addEventListener('mousedown', (e) => {
  if (!bar.picker || !e.target.closest) return;
  if (e.target.closest('#pick') || e.target.closest('#model') || e.target.closest('#ans-regen')) return;
  closePicker();
}, true);
$('#send').addEventListener('click', () => { if (replying() || modeOf(q.value) !== 'ask') submit(''); else openSelected(); });
under.addEventListener('click', (e) => {
  if (e.target.closest('#save-page')) savePage();
  else if (e.target.closest('#add-shot')) void addShot();
  else if (e.target.closest('#open-today')) openToday();
  else if (e.target.closest('#resume')) resume();
  else if (e.target.closest('#allow-front')) void api.allowFront();
});
// The last conversation with Chat in this bar, as it was when the bar closed (main's capture:resume): its turns, the one
// still being answered followed by its id, and the field for a reply.
function resume() {
  if (!bar.open || ans || barEl.classList.contains('is-reading')) return;
  void run(async () => {
    let out = null;
    try { out = await api.resume(); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
    if (!bar.open || ans) return;
    if (!out || !out.ok) { bar.resume = false; failed(out, 'Not resumed'); return; }
    const turn = (t, done) => ({ id: String(t.id), asked: String(t.asked || ''), typed: String(t.asked || ''), step: t.step || '', activity: t.activity || '', lines: Array.isArray(t.lines) ? t.lines : [], names: t.names && typeof t.names === 'object' ? t.names : {}, done, foot: t.foot || '', failed: false, stopped: false });
    const turns = (out.turns || []).map((t) => turn(t, true));
    if (out.live) turns.push(turn(out.live, false));
    if (!turns.length) return;
    talk = { thread: out.thread || null, noteId: out.noteId || null, turns, error: '' };
    ans = turns[turns.length - 1]; sendId = ans.id;
    seen = false;
    q.value = ''; picks.clear();
    setReading(false);
    renderBar(); renderMarks(); renderAnswer(); syncHold();
    q.focus();
  });
}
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

/* ---------------------------------------------------------------- the @ menu (2026-11-30)
   The document's (workspace/DocEditor.jsx, workspace/MentionMenu.jsx), from ./mention.js: what it lists and by which
   search, which keys pick, what a pick writes. Here: where it hangs, what main is asked for, and the field's edits.
   `at.menu`: { start (where its @ stands), query, caret, browse (a folder opened in it: { start, path, before, row, rel,
   listing }) } while it reads what is typed, else null. `at.data`: main's rows for it (capture:mentions), asked the
   first time an @ is typed in an opening. `at.bodies`: the search's answer for what follows the @. */
const qbox = $('#qbox'), qm = $('#qm'), amenu = $('#amenu');
const at = { menu: null, idx: 0, data: null, loading: null, bodies: null, searchFor: '', searchSeq: 0, searchTimer: null, listSeq: 0 };
let writing = false; // the field changed by this page (a pick, a key's edit): the menu is not read again from it
const SEARCH_MS = 90; // as the document asks (workspace/useContentSearch.js WAIT_MS)
const atRows = () => (at.menu ? menuRows(at.menu, at.data, at.bodies) : []);
function closeAt() {
  at.menu = null; at.idx = 0;
  clearTimeout(at.searchTimer);
  amenu.hidden = true; amenu.innerHTML = '';
}
// Main's rows, once an opening: the library, the projects of the project today's note opens in, Zotero, the page in front.
function ensureData() {
  if (at.data || at.loading) return;
  const asked = at.loading = Promise.resolve().then(() => api.mentions()).catch(() => null).then((data) => {
    if (at.loading !== asked) return;
    at.loading = null;
    at.data = data && typeof data === 'object' ? data : { library: [], workspaces: [] };
    if (bar.open && document.activeElement === q) readAt({ keep: true });
  });
}
// What the search finds for the words after the @ (store/search.cjs), asked once the keys pause.
function askSearch(query) {
  const typed = String(query || '').trim();
  if (typed === at.searchFor) return;
  at.searchFor = typed;
  clearTimeout(at.searchTimer);
  if (!typed) return;
  const seq = ++at.searchSeq;
  at.searchTimer = setTimeout(() => {
    Promise.resolve().then(() => api.mentionSearch(typed)).then((reply) => {
      if (seq !== at.searchSeq || !bar.open) return;
      at.bodies = hitMaps(reply);
      if (at.menu) renderAt();
    }).catch(() => {});
  }, SEARCH_MS);
}
/**
 * The menu read again from the field (DocEditor's caret moves and input): open while an @ and what follows it stand
 * before the caret, closed once they do not. `keep`: the keyboard's row stays where it was when the menu is still at
 * the same @ with the same words (an answer from main came in); otherwise it goes back to the start, as each key does
 * in a document.
 */
function readAt({ keep = false } = {}) {
  const busy = !bar.open || q.readOnly || barEl.classList.contains('is-saved');
  if (busy || q.selectionStart !== q.selectionEnd) { if (at.menu) closeAt(); return; }
  const caret = q.selectionStart, text = q.value, was = at.menu;
  const read = readMention(text, caret, { browse: was && was.browse, data: at.data, bodies: at.bodies });
  if (!read.found) { if (was) closeAt(); return; }
  ensureData();
  const same = was && was.start === read.found.start && was.query === read.found.query && (was.browse || null) === (read.browse || null);
  at.menu = { start: read.found.start, query: read.found.query, caret, browse: read.browse };
  if (!(keep && same)) at.idx = startIndex(at.menu);
  if (read.into != null) { browseInto(read.browse.row, read.into, read.browse.before); return; }
  if (!read.browse) askSearch(read.found.query);
  renderAt();
}
// The field's text from `from` to `to` replaced by `text` through the field's own editing, so ⌘Z takes it back; the
// selection then `sel`. The field hears it as input (renderBar), with the menu left as this page sets it.
function putText(from, to, text, sel = null) {
  if (q.readOnly) return false;
  if (document.activeElement !== q) q.focus();
  writing = true;
  try {
    q.setSelectionRange(from, to);
    if (text) document.execCommand('insertText', false, text);
    else if (to > from) document.execCommand('delete');
    if (sel) q.setSelectionRange(sel[0], sel[1]);
  } finally { writing = false; }
  return true;
}
const applyEdit = (change) => !!change && putText(change.from, change.to, change.text, change.sel);

// A row picked (DocEditor pickMention): a folder opens in the menu, the back row goes up a level, a mention or an
// agent's word takes the place of the @ and what follows it.
function pickAt(row) {
  const m = at.menu, out = pickOf(row);
  if (!m || !out) return;
  if (out.open) { openFolder(out.open.row, out.open.rel); return; }
  if (out.up) { leaveFolder(); return; }
  closeAt();
  if (out.token) picks.add(out.write, out.token, m.start);
  putText(m.start, m.caret, out.write);
  renderMarks();
}
// A library folder's level, opened in the menu (DocEditor openFolder, browseInto, leaveFolder): the field keeps its
// path, `@Folder/sub/`, in place of what was typed to find it; what is typed after it narrows the level, asked of main.
function openFolder(row, rel, before) {
  const m = at.menu; if (!m || !row) return;
  const was = before ?? (m.browse ? m.browse.before : m.query || '');
  const path = folderPath(row.name || '', rel);
  putText(m.start, m.caret, path);
  at.menu = { start: m.start, query: '', caret: m.start + path.length, browse: null };
  browseInto(row, rel, was);
}
function browseInto(row, rel, before) {
  const m = at.menu; if (!m) return;
  const path = folderPath(row.name || '', rel), seq = ++at.listSeq;
  at.menu = { ...m, query: '', caret: m.start + path.length, browse: { start: m.start, path, before, row, rel, listing: undefined } };
  at.idx = 0;
  renderAt();
  Promise.resolve().then(() => api.listFolder(row.id, rel)).catch((error) => ({ error: (error && error.message) || 'This folder could not be read' })).then((listing) => {
    const now = at.menu;
    if (seq !== at.listSeq || !now || !now.browse || now.browse.row.id !== row.id || now.browse.rel !== rel) return; // gone elsewhere meanwhile
    at.menu = { ...now, browse: { ...now.browse, listing: listing || { error: 'This folder could not be read' } } };
    at.idx = startIndex(at.menu);
    renderAt();
  });
}
function leaveFolder() {
  const m = at.menu, b = m && m.browse; if (!b) return;
  const up = parentRel(b.rel);
  if (up != null) { openFolder(b.row, up, b.before); return; }
  const text = `@${b.before}`;
  putText(m.start, m.caret, text);
  at.menu = { start: m.start, query: b.before, caret: m.start + text.length, browse: null };
  at.idx = 0;
  askSearch(b.before);
  renderAt();
}

// Where a character of the field is drawn, in the stack's coordinates: the field's text laid out again, as the copy
// under it is, up to that character.
function caretBox(pos) {
  const probe = document.createElement('div');
  probe.className = 'qm';
  probe.style.cssText = 'visibility:hidden;bottom:auto;height:auto;overflow:visible';
  probe.textContent = q.value.slice(0, pos);
  const mark = document.createElement('span');
  mark.textContent = '​';
  probe.appendChild(mark);
  qbox.appendChild(probe);
  const r = mark.getBoundingClientRect(), s = stack.getBoundingClientRect();
  probe.remove();
  return { left: r.left - s.left, top: r.top - s.top - q.scrollTop, bottom: r.bottom - s.top - q.scrollTop };
}
const GLYPH_SIZE = { note: 15, md: 15, docx: 15, html: 15, website: 14 };
const KIND_GLYPHS = new Set(['note', 'md', 'docx', 'html', 'pdf', 'git', 'folder', 'website', 'data', 'chat', 'workspace', 'image']);
function glyphOf(m) {
  const use = (id) => { const size = GLYPH_SIZE[id] || 12; return `<svg width="${size}" height="${size}" aria-hidden="true"><use href="#k-${id}"/></svg>`; };
  if (m.kind === 'back') return '<span class="back">←</span>';
  if (m.kind === 'note') return '';
  if (m.kind === 'self' || (m.kind === 'entry' && m.dir)) return use('folder');
  if (m.kind === 'entry') { const k = kindKey({ type: m.type || 'pdf', tags: [] }); return use(KIND_GLYPHS.has(k) ? k : 'md'); }
  if (m.kind === 'workspace') return use('workspace');
  if (m.kind === 'verb') return use(m.glyph === 'note' ? 'note' : 'chat');
  if (m.kind === 'fresh') return use(/^https?:/i.test(m.input || '') ? 'website' : 'md');
  const k = kindKey(m.row || m);
  return use(KIND_GLYPHS.has(k) ? k : 'md');
}
function rowHtml(m, i) {
  const say = m.kind === 'note';
  const { head, tail } = say ? { head: m.name, tail: '' } : nameParts(m.name);
  const hint = m.kind === 'back' && m.hint ? `<span class="am-hint path">${esc(m.hint)}</span>`
    : m.kind === 'entry' && m.zotero && m.hint ? `<span class="am-hint">${esc(m.hint)}</span>`
      : m.kind === 'workspace' && m.above && m.above.length ? `<span class="am-hint">${esc(m.above.join(' / '))}</span>` : '';
  const go = isFolderRow(m) || (m.kind === 'entry' && m.dir) ? '<span class="am-go">›</span>' : m.kind === 'fresh' ? '<span class="am-go">+</span>' : '';
  return `<div class="am-row${say ? ' say' : ''}" role="option" data-i="${i}" aria-selected="${i === at.idx}"${say ? '' : ` title="${esc(m.name)}"`}>`
    + `<span class="am-ic">${glyphOf(m)}</span><span class="am-nm"><span class="h">${esc(head)}</span>${tail ? `<span class="t">${esc(tail)}</span>` : ''}</span>${hint}${go}</div>`;
}
// Drawn under the line the @ is on, from the @, kept inside the bar's width and the window's height.
function renderAt() {
  const rows = atRows();
  if (!at.menu || !rows.length || !bar.open) { amenu.hidden = true; amenu.innerHTML = ''; return; }
  at.idx = Math.max(0, Math.min(at.idx, rows.length - 1));
  amenu.innerHTML = rows.map(rowHtml).join('');
  const box = caretBox(at.menu.start), width = Math.min(400, stack.offsetWidth);
  const top = Math.max(0, box.bottom) + 4;
  amenu.style.top = `${top}px`;
  amenu.style.left = `${Math.max(0, Math.min(box.left - 10, stack.offsetWidth - width))}px`;
  amenu.style.maxHeight = `${Math.max(120, Math.min(420, window.innerHeight - stack.getBoundingClientRect().top - top - 12))}px`;
  amenu.hidden = false;
  markAt();
}
function markAt() {
  amenu.querySelectorAll('[data-i]').forEach((el) => el.setAttribute('aria-selected', String(Number(el.dataset.i) === at.idx)));
  const on = amenu.querySelector('[aria-selected="true"]');
  if (on) on.scrollIntoView({ block: 'nearest' });
}
// A press on a row picks it and leaves the caret in the field (the menu never takes the keyboard: the bar would close);
// the pointer moved onto a row (not one that appeared under it) makes it the keyboard's.
amenu.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const el = e.target.closest('[data-i]'), row = el && atRows()[Number(el.dataset.i)];
  if (row && row.kind !== 'note') pickAt(row);
});
amenu.addEventListener('mousemove', (e) => {
  if (!e.movementX && !e.movementY) return;
  const el = e.target.closest('[data-i]'), i = el ? Number(el.dataset.i) : -1;
  if (i >= 0 && i !== at.idx) { at.idx = i; markAt(); }
});
// The caret moved without typing: the menu follows it.
q.addEventListener('keyup', (e) => { if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key) || (!at.menu && /^Arrow(Up|Down)$/.test(e.key))) readAt({ keep: true }); });
q.addEventListener('mouseup', () => readAt({ keep: true }));

/** The menu's keys (DocEditor editorKey), before any of the bar's: ↑ ↓ through its rows, Enter or Tab picks, Backspace right after a folder's `/` goes up. Escape is the page's (it closes the menu first). → whether the key was the menu's */
function atKey(e) {
  if (!at.menu || amenu.hidden || e.isComposing) return false;
  const rows = atRows(), n = Math.max(1, rows.length), mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Backspace' && !mod && q.selectionStart === q.selectionEnd && at.menu.browse && !at.menu.query && q.selectionStart === at.menu.browse.start + at.menu.browse.path.length) { e.preventDefault(); leaveFolder(); return true; }
  if (e.key === 'ArrowDown' && !mod) { e.preventDefault(); at.idx = (at.idx + 1) % n; markAt(); return true; }
  if (e.key === 'ArrowUp' && !mod) { e.preventDefault(); at.idx = (at.idx - 1 + n) % n; markAt(); return true; }
  // ⌘↵ stays the bar's (it asks); Enter and Tab pick, Shift held or not, as in a document.
  if ((e.key === 'Enter' || e.key === 'Tab') && !mod && rows.length) { e.preventDefault(); pickAt(rows[at.idx] || rows[0]); return true; }
  if (e.key === 'Enter' && mod) closeAt();
  return false;
}

/** A document's text keys, on the field (./mention.js). → whether the key was one of them */
function textKey(e) {
  if (q.readOnly || e.isComposing) return false;
  const mod = e.metaKey || e.ctrlKey, a = q.selectionStart, b = q.selectionEnd, value = q.value;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let change;
  if (mod && !e.shiftKey && !e.altKey && (key === 'b' || key === 'i')) change = wrapEdit(value, a, b, key === 'b' ? '**' : '*');
  else if (e.key === 'Tab' && !mod && !e.altKey) { e.preventDefault(); change = indentEdit(value, a, b, e.shiftKey ? -1 : 1); if (!change) return true; }
  else if (e.key === 'Enter' && e.shiftKey && !mod && !e.altKey) change = newLineEdit(value, a, b);
  else if ((e.key === 'Backspace' || e.key === 'Delete') && a === b && !mod && !e.altKey) change = deleteEdit(value, a, e.key === 'Backspace', picks);
  if (!change) return false;
  e.preventDefault();
  applyEdit(change);
  readAt();
  return true;
}

// Text pasted into the field, as a document takes it (DocEditor editorPaste): a PDF's line breaks and ligatures out
// (model/paste.js), a web page's links kept as `[title](address)` (model/doc.js withLinks), and a mention copied from a
// document kept a mention (shown `@Name`).
function pasteText(plain, html) {
  let text = pdfText(plain);
  if (html && !text.includes('](')) { try { text = withLinks(text, [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')].map((a) => ({ text: a.textContent, href: a.getAttribute('href') }))); } catch { /* as it is */ } }
  const from = q.selectionStart, to = q.selectionEnd;
  const shown = picks.adopt(text, from);
  putText(from, to, shown, [from + shown.length, from + shown.length]);
  renderMarks();
  readAt();
}
// ⌘C and ⌘X of what holds a mention: copied as its token, so it is a mention where it is pasted (a document, or here).
function copySelection(e, cut) {
  if (e.target !== q || q.selectionStart === q.selectionEnd) return;
  const a = q.selectionStart, b = q.selectionEnd, spans = picks.spans(q.value).filter((span) => span.from >= a && span.to <= b);
  if (!spans.length || !e.clipboardData) return;
  let out = '', from = a;
  for (const span of spans) { out += q.value.slice(from, span.from) + span.token; from = span.to; }
  out += q.value.slice(from, b);
  e.preventDefault();
  e.clipboardData.setData('text/plain', out);
  if (cut) { putText(a, b, ''); readAt(); }
}
document.addEventListener('copy', (e) => copySelection(e, false));
document.addEventListener('cut', (e) => copySelection(e, true));

// The copy under the field (.qm), with each mention picked drawn in blue; shown only while the field holds one.
function renderMarks() {
  const text = q.value, spans = picks.spans(text);
  qbox.classList.toggle('marked', spans.length > 0);
  if (!spans.length) { if (qm.textContent) qm.textContent = ''; return; }
  let html = '', from = 0;
  for (const span of spans) { html += `${esc(text.slice(from, span.from))}<span class="mn">${esc(text.slice(span.from, span.to))}</span>`; from = span.to; }
  qm.innerHTML = `${html}${esc(text.slice(from))}​`;
  qm.style.paddingRight = `${Math.max(0, q.offsetWidth - q.clientWidth)}px`;
  qm.scrollTop = q.scrollTop;
}
q.addEventListener('scroll', () => { qm.scrollTop = q.scrollTop; });

/* ---------------------------------------------------------------- keys that are the bar's wherever the caret is */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); if (bar.picker) { closePicker(); q.focus(); } else if (at.menu) { closeAt(); q.focus(); } else if (bar.menu) { closeMenu(); q.focus(); } else api.close(); return; }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === 'KeyS') { e.preventDefault(); savePage(); }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === 'KeyK') { e.preventDefault(); void addShot(); }
});

/* ---------------------------------------------------------------- opened and closed by main */
api.onOpen((payload) => {
  const timing = keep(timings.open, { ...((payload && payload.timing) || {}), got: stamp() });
  front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false, ...(payload && payload.front) };
  today = (payload && payload.today) || '';
  chat = (payload && payload.chat) || '';
  pickable = payload && payload.pick && payload.pick.models && payload.pick.current ? payload.pick : null;
  bar.choice = null; closePicker(); bar.reminding = null;
  layout = (payload && payload.layout) || layout;
  stack.style.setProperty('--left', `${layout.left}px`);
  stack.style.setProperty('--top', `${layout.top}px`);
  stack.style.setProperty('--bar-width', `${layout.barWidth}px`);
  bar.open = true; bar.forcedAsk = false; bar.sel = 0; bar.dest = 'today'; bar.busy = false;
  bar.resume = !!(payload && payload.resume);
  ans = null; talk = null; sendId = null; setReading(false); more.innerHTML = '';
  seen = false; holding = false; // main lets go of the hold as it shows the bar
  clearPics(); shooting = false;
  hits = []; hitWords = []; hitsFor = null; lastLink = null;
  picks.clear(); closeAt(); at.data = null; at.loading = null; at.bodies = null;
  clearTimeout(savedTimer);
  barEl.classList.remove('is-saved'); stack.classList.remove('saving');
  q.value = '';
  closeMenu();
  renderBar();
  renderMarks();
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
  ans = null; talk = null; sendId = null; setReading(false);
  seen = false; holding = false; bar.resume = false;
  closePicker(); bar.reminding = null;
  clearPics(); // nothing was kept of them: they are dropped with the bar
  clearTimeout(savedTimer); clearTimeout(findTimer); clearTimeout(linkTimer); clearTimeout(aheadTimer);
  closeMenu(); closeAt(); hidePeek();
  setSolid(false);
});
// What is in front, asked again while the bar is up (⌘⌘ gave it the keyboard back): the pills under it follow (an answer or a saved line has none).
api.onFront((said) => {
  if (!bar.open) return;
  front = { kind: '', app: '', title: '', where: '', noun: '', marks: 0, allow: false, shot: false, ...(said || {}) };
  if (!ans && !barEl.classList.contains('is-reading') && !barEl.classList.contains('is-saved')) renderUnder();
});
renderBar();
