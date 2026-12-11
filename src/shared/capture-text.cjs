'use strict';

// How the capture bar reads what is typed into it (2026-11-17), one grammar for its page (src/renderer/capture) and
// for the main process, which does what the page asked (src/main/capture/actions.cjs).
//
// "/ask" and "/remember" at the start say which it is outright ("i should be able to do /ask and /remember to make it
// explicit"). Without one, a line that asks outright (a word that asks, then "?": asksOutright, 2026-11-30) is shown as a
// question while it is typed (what the library has on it, and the Ask Bart row, selected); "/remember" wins over it and
// over ⌘↵. That is only how the bar reads it as the keys go down, where no model can answer in time. Anything else sent
// with Enter alone, "?" or not, is read by the small model the spec names (src/main/capture/classify.cjs, 2026-11-18),
// which says whether it is a question or a thing to keep.

const CMD_RE = /^\s*\/(ask|remember)\b\s*/i;
/** 'ask' or 'remember' when what was typed starts with the command, else ''. */
const commandOf = (text) => { const m = CMD_RE.exec(String(text || '')); return m ? m[1].toLowerCase() : ''; };
/** What was typed, without a command at its start. */
const bodyOf = (text) => String(text || '').replace(CMD_RE, '').trim();
// An agent named at the start, as a line of a document names one (2026-11-24, Hudson: "it should be able to ... call
// different things like discover and create and so on, just like normal bart"): `@discover`, `@create`, `@brainstorm`
// (`@orient` is it too), and `@chat` or `@bart` for Chat, which is who answers when none is named. What follows is the
// agent's to read, flags and all (`--opus`, `--max`, `--deep`: src/main/bart/question.cjs), as after the same word in a
// document.
const AGENT_RE = /^@(chat|bart|discover|create|brainstorm|orient)(?=\s|$)\s*/i;
const AGENT_OF = { chat: 'bart', bart: 'bart', discover: 'discover', create: 'create', brainstorm: 'brainstorm', orient: 'brainstorm' };
const AGENT_LABEL = { bart: 'Bart', discover: 'Discover', create: 'Create', brainstorm: 'Brainstorm' };
/** Who what was typed is addressed to → { agent: 'bart' | 'discover' | 'create' | 'brainstorm' | '' (none named), rest: what follows }. */
function agentOf(text) {
  const body = bodyOf(text), m = AGENT_RE.exec(body);
  return m ? { agent: AGENT_OF[m[1].toLowerCase()], rest: body.slice(m[0].length).trim() } : { agent: '', rest: body };
}
// A line that asks outright (2026-11-30, Hudson: "we need a less primitive way of questions than the literal presence of
// a question mark"): it ends in "?" and opens with a word that asks ("what", "how", "is", "did", "can"…). Such a line is
// asked at once, with no model, as every "?" line was before; any other line, "?" or not, is the reader's to say
// (src/main/capture/classify.cjs). Measured on his November captures (prototype/PROTOTYPE.md on branch overnight-11-30/barreply, not in the product).
const ASKS_RE = /^(?:what|what's|whats|why|how|how's|who|who's|whom|whose|when|where|which|is|isn't|are|aren't|was|were|do|does|did|don't|doesn't|didn't|can|can't|could|should|would|will|won't|have|has|had|am)\b/i;
/** Whether what was typed asks outright: a word that asks at its start and "?" at its end. */
const asksOutright = (text) => { const body = agentOf(text).rest; return /\?\s*$/.test(body) && ASKS_RE.test(body); };
/** 'ask' or 'capture'. `forcedAsk`: ⌘↵ was pressed on it. An agent named is asked, and a line that asks outright; any
 * other line, "?" at its end or not, is kept unless its reader says it is a question (main's kindOf). */
function parseMode(text, forcedAsk = false) {
  const cmd = commandOf(text);
  if (cmd === 'remember' || !String(text || '').trim()) return 'capture';
  return forcedAsk || cmd === 'ask' || asksOutright(text) || !!agentOf(text).agent ? 'ask' : 'capture';
}

const LINK_RE = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|xyz|edu|dev|app|co|me|gov|us|uk|ca|de|fr|so|sh|page|blog)(?:\/[^\s]*)?)/i;
// A mention, as a document writes one and the bar's @ menu picks one (2026-11-30): `@[Name]`, then `(ws:…)`, `(lib:…)`,
// `(zotero:…)` or `(made:…)` (src/renderer/model/doc.js). A page's is named by its title or its address's host and path.
const MENTION_RE = /@\[([^\]\n]+)\](?:\((?:ws|lib|zotero|made):[^)\s]*\))?/g;
/** What was typed with each mention as its name alone ("@[Paper](lib:1)" → "Paper"). */
const mentionNames = (text) => String(text || '').replace(MENTION_RE, '$1');
/** The first web address in what was typed, as typed, or null. A mention is no address, whatever its name looks like. */
const urlOf = (text) => { const m = LINK_RE.exec(String(text || '').replace(MENTION_RE, ' ')); return m ? m[1] : null; };
/** The same, with its scheme ('' for none). */
const firstLink = (text) => { const url = urlOf(text); return !url ? '' : /^https?:\/\//i.test(url) ? url : `https://${url}`; };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** `text` as HTML with each of `words` (where a word starts) marked `<em>`. */
function markWords(text, words = []) {
  const safe = esc(text), list = (words || []).filter((w) => typeof w === 'string' && w.length > 1).map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!list.length) return safe;
  return safe.replace(new RegExp(`(^|[^\\p{L}\\p{N}])((?:${list.join('|')})[\\p{L}\\p{N}]*)`, 'giu'), '$1<em>$2</em>');
}

// A line's own marks, for a preview: bold, code and mentions shown as their words. A link is its words too, unless
// `link(label, href)` draws it (an answer's citations and links, which the bar opens): its HTML stands in the line, kept
// out of the way of the marks by a placeholder no text holds.
const HELD = '\uE000';
function inline(text, words, link = null) {
  const held = [];
  const plain = String(text)
    .replace(/@\[([^\]\n]+)\]\((?:ws|lib|zotero|made):[^)]*\)/g, '$1')
    .replace(/!\[([^\]\n]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]\n]+)\]\(([^)]*)\)/g, (all, label, href) => {
      const html = link ? link(label, href) : null;
      if (typeof html !== 'string') return label;
      held.push(html);
      return `${HELD}${held.length - 1}${HELD}`;
    });
  return markWords(plain, words)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(new RegExp(`${HELD}(\\d+)${HELD}`, 'g'), (all, n) => held[Number(n)] || '');
}
/**
 * A note's text as the preview beside its row shows it: headings, lists, quotes and paragraphs, with a chat's lines
 * read as what was asked and answered. Not the editor's rendering (model/doc.js), which needs the whole app; enough
 * to read a note by.
 */
function previewHtml(text, words = [], { link = null } = {}) {
  const out = [];
  let list = false, fence = '', code = [];
  const close = () => { if (list) { out.push('</ul>'); list = false; } };
  const shut = () => { out.push(`<pre>${esc(code.join('\n'))}</pre>`); fence = ''; code = []; };
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, '');
    // A fenced block is kept as written, an answer's too (its lines carry the answer's prefix).
    const inner = line.replace(/^bart\+?> ?/, ''), mark = /^ {0,3}(`{3,}|~{3,})/.exec(inner);
    if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(inner)) shut(); else code.push(inner); continue; }
    if (mark) { close(); fence = mark[1]; continue; }
    if (/^bart~> /.test(line) || /^build> /.test(line) || /^bart#\+? ?\[[^\]]*\]\s*$/.test(line)) continue; // a run's own bookkeeping
    const title = /^bart#\+? ?(?:\[[^\]]*\] ?)?(.*)$/.exec(line);
    if (title) { close(); if (title[1].trim()) out.push(`<h4>${inline(title[1].trim(), words, link)}</h4>`); continue; }
    const answer = /^bart\+?> ?(.*)$/.exec(line);
    if (answer) line = answer[1];
    if (!line.trim()) { close(); continue; }
    const head = /^(#{1,3}) (.*)$/.exec(line);
    if (head) { close(); out.push(`<h4>${inline(head[2], words, link)}</h4>`); continue; }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (item) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(item[1], words, link)}</li>`); continue; }
    close();
    const quote = /^> ?(.*)$/.exec(line);
    if (quote) { out.push(`<blockquote>${inline(quote[1], words, link)}</blockquote>`); continue; }
    const asked = /^@(?:bart|chat|brainstorm|orient|discover|create)\b\s*(.*)$/i.exec(line);
    if (asked) { out.push(`<p><span class="pk-q">@bart</span> ${inline(asked[1].replace(/(^|\s)--\S+/g, '$1').trim(), words)}</p>`); continue; }
    out.push(`<p>${inline(line, words, link)}</p>`);
  }
  if (fence) shut();
  close();
  return out.join('');
}
/** An answer's text as the bar shows it under a question: the same reading, nothing marked; `link(label, href)` draws its links. */
const answerHtml = (text, { link = null } = {}) => previewHtml(text, [], { link });

module.exports = { CMD_RE, commandOf, bodyOf, agentOf, AGENT_LABEL, ASKS_RE, asksOutright, parseMode, LINK_RE, MENTION_RE, mentionNames, urlOf, firstLink, esc, markWords, previewHtml, answerHtml };
