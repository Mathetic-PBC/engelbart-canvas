'use strict';
// Curius (curius.app, the reading tool), connected (Hudson, 2026-11-11: "Connect the annotations and comments and
// highlights to curius, such that basically all my annotations, when connected, connect to my curius account … a way
// for me to toggle curius off for that page … i dont think this will work for pdfs").
//
// What goes there: a web page's highlight becomes a highlight on that page's link in the person's Curius (the link is
// saved there when it is not yet), and the note typed on it becomes that highlight's comment. A highlight removed here
// is removed there; one brought back (undo) is added again. On connecting, the person says once what becomes
// of the highlights made before (Hudson: "a popup to either connect retrospectively on the right or to skip on the
// left"; `choosePast`), and nothing goes until they have: 'all' sends every saved page's now (`past`) and any other
// page's the next time it is opened (`seen`: a page that is not in the library is filed by a hash of its address, which
// cannot be read back); 'none' sends only what is made from then on (`since`).
//
// 2026-11-12 (Hudson: "Some of my annotations aren't getting in" and "the retrospective isn't working. like it should
// add from like all the articles ive annotated in the past"): every annotation he had made before was on a pdf, and
// none went. Now a pdf that has an address on the web goes as a page does: Curius keeps a highlight as its words on a
// link, so the pdf's address is the link and each highlight's text a highlight on it (`paper`: the pdf's whole ink each
// time it is saved, a highlight no longer in it removed there). A note with no passage (typed at an empty place of a
// page, or anywhere on a pdf) has no highlight to hang on: the page's notes together are one note of Engelbart's on the
// link (`pageNotes`). No length is cut: a highlight and a note go whole (they were cut at 8,000 characters).
//
// What does NOT go: a pdf with no address (a file from the disk: Curius keeps links), a box (a picture, not words), a
// note that asks @bart or @create and the answers (an exchange with an agent, not the person's comment), a preview or
// file: page, and any page Curius is switched off for (store/annotation-settings.cjs `curiusOff`, the Stage's sliders
// menu). A highlight made while a page was off stays here only, also after the page is switched on again.
//
// Curius has no documented API: these calls are the ones its own browser extension makes, read from its source.
// 2026-12-08 (Hudson: "i think curius redid its api"): it did. The extension (0.3.16, read from the copy installed in his
// Chrome; these calls were first read from 0.2.8.45) calls no /api/ route any more: everything is tRPC at /trpc, batched
// (`?batch=1`, the input as {"0": …}: a query's in the address, a mutation's as the body), with no transformer. Checked
// against curius.app without signing in that day: an answer is a list, [{ result: { data } }] or [{ error: { message,
// data: { code: 'UNAUTHORIZED' | 'NOT_FOUND' | …, httpStatus } } }]; each procedure below answered UNAUTHORIZED (so it
// exists; an unknown one answers NOT_FOUND); asked faster than about one a minute without a sign-in, it answers 429
// { error: 'Too many requests' } (`call` waits and asks again). The old routes half answer (/api/user does, GET
// /api/links/url is "Not found"). The answers' shapes signed in could not be checked: they are read as the extension's
// own background reads them (its `Ga`, `Ka`, `K`), and loosely. The calls:
//   sign-in   the site's `jwt` cookie on curius.app, sent as `Authorization: Bearer <jwt>` (as before; the extension
//             reads the same cookie). Engelbart reads it from the Stage's session each time and never writes it anywhere.
//             2026-12-11: a sign-in from before the move is refused (UNAUTHORIZED). Hudson's Stage held the jwt of
//             2026-11-12 (good for a year) while Chrome's had been given a new one (2026-12-11, good for 30 days), and
//             nothing went from 2026-12-07 on: Connect opened no sign-in while any cookie was there. Now a refused
//             sign-in is not sent again (`refused`), the status says so (`signedOut`), Connect lets that cookie go
//             (`forget`) and signs in, and a sign-in that works again sends what waited (`sweep`). The extension
//             (0.3.18) also tries each sign-in it has with user.me and goes on to the next when one is refused.
//   user.me                          → { id, name, handle }
//   user.following { userId }        → [{ id, name, handle }]; userId as text (a number is refused, seen 2026-12-11)
//   bookmark.getByUrl { url }        → { bookmark, link: { id, url, title }, owner, highlights: [{ id, userId, text,
//                                       rawText, contextBefore, contextAfter, comments: [{ id, text, parentId, user }] }],
//                                       notes: [{ id, text, parentId, user }] }; null (or no `bookmark`): not saved by them
//   bookmark.create { url, title, snippet, fullText }: `snippet` the page's first thousand characters and `fullText` its
//                                       first ten thousand (the extension reads them off the page). Without them Curius
//                                       answered "A valid link object must be provided" (2026-11-11), so they are always
//                                       sent: the page's own words when a tab shows it (`pageWords`), else the highlight
//                                       with the words around it.
//   highlight.saveSnippet { url, text, rawText, contextBefore, contextAfter }   (the page saved first, as the extension does)
//   highlight.delete { id }
//   comment.upsertForHighlight { highlightId, text, mentionedUserIds }
//   comment.createPage { linkId, text, mentionedUserIds } · comment.update { id, text, mentionedUserIds } · comment.delete { id }
//   highlight.networkByUrl { url, requestedUserIds } → { users: [{ id, name, handle, savedAt, highlightCount }],
//                                       highlights: [{ id, userId, linkId, text, rawText, contextBefore, contextAfter,
//                                       comment: { text } | null }], notes, pageMentions }
// Two things changed shape, not only name:
//   - a highlight is removed by its id there, not by its words. Each mark keeps the id (`highlightId`), found by its words
//     on the link after it is sent (the save's own answer is not trusted for it: a wrong id would remove another of the
//     person's highlights); one sent before 2026-12-08 has only its words, and its id is found from them when needed.
//   - a page no longer has one comment: it has notes, each edited and removed by its id. The page's notes with no passage
//     go as ONE note of Engelbart's (`commentId`), never mixed into the person's own (what they write on Curius is its
//     own note there now). A page that had the old comment: its note on Curius whose words are what was sent last
//     (`legacy`) is taken as Engelbart's and rewritten; what the person had written there first (`kept`) stays on top.
// Found on the way (2026-12-08): Curius keeps a page by its address without the `#…`, and pages here were kept by the whole
// address, so gwern.net opened at six anchors was six pages, each taking the comment the one before had written as the
// person's (`kept`) and sending it again with the note: six copies of one note. Pages are kept by `pageKey` now.
//
// What Engelbart remembers, <data root>/annotations/curius.json: { connected, user, past ('all' | 'none' | null: not said
// yet), since (ISO, with 'none'), marks: { [mark id]: { url, linkId, highlightId, text, comment, local, paper } }, pages:
// { [page key]: { linkId, notes: { [mark id]: text }, sent, commentId, kept, legacy } } }: which marks are there (so one
// is sent once, and can be removed there after it is gone here), which stay here only (`local`), and each page's notes
// with no passage (`notes`), the words last sent for them (`sent`), the note there that holds them (`commentId`), what the
// person had written in the page's comment before Engelbart (`kept`), and the words a page's old comment may still hold
// (`legacy`, until that note is found).

const fs = require('node:fs');
const path = require('node:path');
const { noteAsk } = require('../../shared/note-ask.cjs');

const ORIGIN = 'https://curius.app';
const COOKIE = 'jwt';
const TIMEOUT_MS = 15000;
const MAX_MARKS = 20000;
const PAPER_WAIT_MS = 4000; // a pdf's ink is saved as a note is typed: what follows within this goes once
const BUSY_TRIES = 3; // asked this many times while Curius answers 429
const BUSY_WAIT_MS = 2000; // the wait before asking again, times the try, unless Curius says how long (Retry-After, at most 30 s)
// Chrome's sign-in looked for again at most this often when Curius refuses the one here (each look reads Chrome's cookie
// file; Connect looks at once whatever this says)
const RESCUE_EVERY_MS = 10 * 60 * 1000;

const fileOf = (dataRoot) => path.join(dataRoot, 'annotations', 'curius.json');

/** Whether a page can be on Curius: an http(s) address that is not this machine's. */
function syncable(url) {
  try {
    const at = new URL(String(url || ''));
    if (at.protocol !== 'https:' && at.protocol !== 'http:') return false;
    return !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(at.hostname) && !at.hostname.endsWith('.local');
  } catch { return false; }
}

/** The address Curius keeps a page by: the address without its `#…` (one page at any anchor is one link there). */
function pageKey(url) {
  const text = String(url || ''), at = text.indexOf('#');
  return at < 0 ? text : text.slice(0, at);
}

/** The words of a mark Curius can hold, whole: a highlight's ({ quote: { exact } }); '' for a box or anything else. */
const textOf = (mark) => (mark && mark.quote && typeof mark.quote.exact === 'string' && !mark.box ? mark.quote.exact : '');

/** A mark's note as a Curius comment, whole: the note, less what it asks @bart or @create (that is said to an agent,
 *  not to Curius; shared/note-ask.cjs). The person's own words before a question stay a comment (2026-11-15). */
const commentOf = (mark) => {
  const note = mark && typeof mark.note === 'string' ? mark.note : '', ask = noteAsk(note);
  return (ask ? ask.before : note).trim();
};

/** Whether a mark is a note with no passage (typed at an empty place): no words of the page, not a box, something written. */
const bareNote = (mark) => !!(mark && !mark.box && !textOf(mark) && commentOf(mark));

/**
 * A pdf's ink ({ "<page>": [mark] }, a mark { id, rects, text, note }) as the marks Curius is sent: a highlight with words
 * is { id, quote: { exact }, note }, its text one line (a pdf's text layer breaks lines where the page does); a note
 * with no highlight under it is { id, note }. In page order. A box, and a mark with neither words nor a note, is left out.
 */
function paperMarks(ink) {
  const out = [];
  if (!ink || typeof ink !== 'object' || Array.isArray(ink)) return out;
  const pages = Object.keys(ink).filter((key) => /^\d+$/.test(key) && Array.isArray(ink[key])).sort((a, b) => Number(a) - Number(b));
  for (const page of pages) {
    for (const m of ink[page]) {
      if (!m || typeof m !== 'object' || typeof m.id !== 'string' || m.box) continue;
      const words = Array.isArray(m.rects) && m.rects.length && typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim() : '';
      const note = typeof m.note === 'string' ? m.note : '';
      if (words) out.push({ id: m.id, quote: { exact: words, prefix: '', suffix: '' }, note, ...(typeof m.at === 'string' ? { at: m.at } : {}) });
      else if (note.trim()) out.push({ id: m.id, note, ...(typeof m.at === 'string' ? { at: m.at } : {}) });
    }
  }
  return out;
}

/**
 * The words of a highlight as Curius's extension finds them on a page (2026-12-11), when the page gave them (page-preload's
 * curiusForm, kept on the mark as `curius`): `rawText` the page's text nodes as they are, every space and line break kept,
 * and as much of the raw text before and after as makes it one of a kind there. → { rawText, contextBefore, contextAfter }
 * or null (a mark from before, a pdf's).
 */
function rawOf(mark) {
  const c = mark && mark.curius;
  return c && typeof c === 'object' && typeof c.rawText === 'string' && c.rawText.trim() && typeof c.contextBefore === 'string' && typeof c.contextAfter === 'string' ? { rawText: c.rawText, contextBefore: c.contextBefore, contextAfter: c.contextAfter } : null;
}
/**
 * A mark as Curius's extension sends a highlight: `text` the selection's words, `rawText` and its context the page's own
 * text (rawOf). The extension draws a highlight only where `rawText` is in the page's text exactly (its content script's
 * anchor: indexOf over every text node joined, nothing collapsed), so the words as Engelbart keeps them (each run of
 * spaces one space) were found only where the page's source had no line break or double space inside them (2026-12-11,
 * Hudson: "Some also move or don't go to curious"). A mark from before has only those words.
 */
const highlightOf = (mark) => {
  const text = textOf(mark), raw = rawOf(mark);
  if (raw) return { text, ...raw };
  return { text, rawText: text, contextBefore: String((mark.quote && mark.quote.prefix) || ''), contextAfter: String((mark.quote && mark.quote.suffix) || '') };
};
/** A highlight sent before its page's own words were known, which the extension cannot find on the page (rawOf): sent again. */
const unfound = (was, mark) => { const raw = rawOf(mark); return !!(was && !was.local && was.text && !was.raw && raw && raw.rawText !== was.text); };

// Curius's answers, read loosely: the names bookmark.getByUrl and highlight.networkByUrl give (2026-12-08), and the
// older ones (the /api/ routes') where a field may still go by them.
const rows = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
const idOf = (value) => (value && (typeof value.id === 'number' || typeof value.id === 'string') ? value.id : null);
const userIdOf = (row) => (row.userId != null ? row.userId : row.user && row.user.id != null ? row.user.id : null);
const same = (a, b) => a != null && b != null && String(a) === String(b);
const spacedText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const sameText = (a, b) => spacedText(a) === spacedText(b);
/** A highlight's words as an answer gives them. */
const wordsOf = (h) => String(h.rawText || h.text || h.rawHighlight || h.highlight || h.highlightText || '');
/**
 * bookmark.getByUrl's answer as { id, url, title, highlights, notes }; null when the person has not saved the page there
 * (no answer, or one with no `bookmark` of theirs, as the extension reads it).
 */
const linkOf = (answer) => {
  if (!answer || typeof answer !== 'object') return null;
  if ('bookmark' in answer && !answer.bookmark) return null;
  const link = answer.link && typeof answer.link === 'object' ? answer.link : answer;
  const id = idOf(link);
  if (id == null) return null;
  return { id, url: String(link.url || link.link || ''), title: String(link.title || ''), highlights: rows(answer.highlights || link.highlights), notes: rows(answer.notes || link.notes) };
};
/** The person's highlight with these words on `link` (theirs first, as the link's answer may hold others'), or null. */
const highlightIn = (link, text, me = null) => {
  const all = link ? link.highlights.filter((h) => sameText(wordsOf(h), text)) : [];
  return all.find((h) => same(userIdOf(h), me)) || all.find((h) => userIdOf(h) == null || me == null) || null;
};
/** The person's own comment on highlight `h` there (the first of its thread), or null. */
const commentIn = (h, me = null) => {
  const thread = h ? (Array.isArray(h.comments) ? rows(h.comments) : h.comment && typeof h.comment === 'object' ? [h.comment] : []) : [];
  return thread.find((c) => c.parentId == null && (me == null || userIdOf(c) == null || same(userIdOf(c), me))) || null;
};
/** The person's own notes on the page (not replies), in the order the answer gives them. */
const ownNotes = (link, me = null) => (link ? link.notes.filter((n) => n.parentId == null && (me == null || userIdOf(n) == null || same(userIdOf(n), me))) : []);
const userOf = (answer) => {
  const user = answer && typeof answer === 'object' ? (answer.user && typeof answer.user === 'object' ? answer.user : answer) : null;
  if (!user) return null;
  const handle = typeof user.handle === 'string' ? user.handle : typeof user.userLink === 'string' ? user.userLink : '';
  if (user.id == null && !handle) return null;
  const name = (typeof user.name === 'string' && user.name.trim()) || [user.firstName, user.lastName].filter((part) => typeof part === 'string' && part).join(' ') || handle;
  return { id: user.id == null ? null : user.id, name, userLink: handle };
};

/**
 * `fetch(url, init)`: the Stage session's. `cookie()`: → the `jwt` cookie's value on curius.app in that session, or ''.
 * `dataRoot()`: → the data root (async). `signIn()`: opens curius.app for the person to sign in, → when the cookie is
 * there or the window was closed. `off(url)`: → whether Curius is switched off for the page (async). `onChange(status)`.
 */
// What Curius has on a page, from the extension's own call (`highlight.networkByUrl`, read as its `Ka` reads it):
// { users: [{ id, name, handle, savedAt, highlightCount }], highlights: [{ id, userId, linkId, text, rawText,
// contextBefore, contextAfter, comment: { text } | null }], notes, pageMentions }. Until 2026-12-08 the same came from
// POST /api/links/url/network as { networkInfo: { users, highlights: [[…] a person] } }, also read here.
// The extension finds a highlight on the page as contextBefore + rawText + contextAfter; here those are a quote's
// prefix, exact and suffix, found as any mark's is (browser/page-preload.cjs anchor). Read loosely, as every answer is.
const NETWORK_KEEP_MS = 5 * 60 * 1000;
const FOLLOWING_KEEP_MS = 10 * 60 * 1000;
const NETWORK_PAGES = 200;
const MAX_THEIRS = 500;
const commentText = (c) => (typeof c === 'string' ? c : c && typeof c === 'object' ? String(c.text || c.commentText || '') : '').trim();
/**
 * → { linkId, people: [{ id, name, first, picture, userLink, me }], highlights: [{ id, quote: { exact, prefix, suffix },
 * who, first, picture, userLink, me, comment }] }; null when the answer holds no page. `me`: the connected account (userOf's); `mine`: the texts of the
 * person's highlights that went there from here (spaced), which are left out.
 */
// A person's picture, when the answer has one under any of the names such a field goes by (the extension draws none:
// it shows a name on the person's own pale colour); only an https address.
const pictureOf = (user) => { for (const key of ['profilePic', 'profilePicture', 'profileImage', 'avatar', 'avatarUrl', 'image', 'imageUrl', 'picture', 'photo', 'photoUrl']) if (user && typeof user[key] === 'string' && /^https:\/\//i.test(user[key])) return user[key].slice(0, 2000); return ''; };
// A person's Twitter handle, when the answer has one under any field named for it (a handle, an @handle or an address).
const twitterOf = (user) => {
  if (!user || typeof user !== 'object') return '';
  for (const key of Object.keys(user)) {
    if (!/twitter/i.test(key) || typeof user[key] !== 'string') continue;
    const m = user[key].trim().match(/^(?:https?:\/\/(?:www\.)?(?:twitter|x)\.com\/)?@?([A-Za-z0-9_]{1,15})\/?$/);
    if (m) return m[1];
  }
  return '';
};
const firstOf = (user, name) => (user && typeof user.firstName === 'string' && user.firstName.trim() ? user.firstName.trim() : String(name || '').split(' ')[0]);
/** The ids of the people an answer of `user.following` names (a list of users; until 2026-12-08 { following: [user] }). */
function followingOf(answer) {
  const list = Array.isArray(answer) ? answer : answer && Array.isArray(answer.following) ? answer.following : answer && Array.isArray(answer.users) ? answer.users : [];
  return new Set(list.map((each) => (each && typeof each === 'object' ? (each.id != null ? each.id : each.user && each.user.id) : each)).filter((id) => id != null).map(String));
}
// `only`: the ids of the people whose highlights are shown (the ones the person follows), besides the person's own;
// null shows everyone's the answer holds.
function networkOf(answer, { me = null, mine = new Set(), only = null } = {}) {
  const info = answer && typeof answer === 'object' ? (answer.networkInfo && typeof answer.networkInfo === 'object' ? answer.networkInfo : answer) : null;
  if (!info || (!Array.isArray(info.users) && !Array.isArray(info.highlights))) return null;
  const isMe = (id) => !!me && me.id != null && id != null && String(id) === String(me.id);
  const people = [], byId = new Map();
  for (const each of Array.isArray(info.users) ? info.users : []) {
    const user = userOf(each);
    if (!user || byId.has(String(user.id))) continue;
    if (only && !isMe(user.id) && !only.has(String(user.id))) continue; // not someone the person follows
    const person = { ...user, first: firstOf(each, user.name), picture: pictureOf(each), twitter: twitterOf(each), me: isMe(user.id) };
    byId.set(String(user.id), person); people.push(person);
  }
  const highlights = [], seen = new Set();
  const lists = Array.isArray(info.highlights) ? info.highlights : [];
  let linkId = info.id == null ? null : info.id;
  for (const h of lists.flatMap((list) => (Array.isArray(list) ? list : [list]))) {
    if (!h || typeof h !== 'object' || highlights.length >= MAX_THEIRS) continue;
    if (linkId == null && h.linkId != null) linkId = h.linkId;
    const exact = wordsOf(h);
    if (!spacedText(exact)) continue;
    const userId = userIdOf(h), own = isMe(userId);
    if (only && !own && !only.has(String(userId))) continue; // not someone the person follows
    if (own && mine.has(spacedText(exact))) continue; // drawn here as the person's own mark
    const key = `${userId}\n${spacedText(exact)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const named = byId.get(String(userId)) || null, loose = named ? null : userOf(h.user);
    const person = named || (loose ? { ...loose, first: firstOf(h.user, loose.name), picture: pictureOf(h.user), twitter: twitterOf(h.user) } : null);
    highlights.push({ id: `curius-${h.id != null ? h.id : highlights.length}`, quote: { exact, prefix: String(h.contextBefore ?? h.leftContext ?? ''), suffix: String(h.contextAfter ?? h.rightContext ?? '') }, who: person ? person.name : '', first: person ? person.first : '', picture: person ? person.picture : '', userLink: person ? person.userLink : '', twitter: person ? person.twitter || '' : '', me: own, comment: commentText(h.comment) });
  }
  return { linkId, people, highlights };
}

/**
 * Pages as kept before 2026-12-08 (`pages`), by `pageKey` now: one page's anchors merged (their notes together), and each
 * page that had the old comment written marked `legacy` with the words written (any anchor's), so its note there can be
 * found. A `kept` that is only words Engelbart wrote (another anchor's `sent`) is dropped: it was never the person's.
 */
function pagesByKey(pages) {
  const written = new Set(Object.values(pages).map((p) => (p && typeof p.sent === 'string' ? p.sent : '')).filter(Boolean));
  const out = {};
  for (const [url, page] of Object.entries(pages)) {
    if (!page || typeof page !== 'object') continue;
    const key = pageKey(url);
    const into = out[key] || (out[key] = { notes: {} });
    if (into.linkId == null && page.linkId != null) into.linkId = page.linkId;
    if (page.notes && typeof page.notes === 'object' && !Array.isArray(page.notes)) Object.assign(into.notes, page.notes);
    if (page.commentId != null) { into.commentId = page.commentId; into.sent = page.sent; }
    if (typeof page.kept === 'string' && page.kept && (page.commentId != null || !written.has(page.kept)) && !into.kept) into.kept = page.kept;
    const legacy = [...(Array.isArray(page.legacy) ? page.legacy : []), ...(page.commentId == null && typeof page.sent === 'string' && page.sent ? [page.sent] : [])];
    if (legacy.length && into.commentId == null) into.legacy = [...new Set([...(into.legacy || []), ...legacy])];
  }
  for (const page of Object.values(out)) if (page.commentId != null) delete page.legacy;
  return out;
}

function createCurius({ fetch, cookie, dataRoot, signIn = null, forget = null, fromBrowser = null, keep = null, browserName = 'Chrome', clock = () => Date.now(), website = null, pickFolder = null, pageWords = async () => '', off = async () => false, past = async () => [], onChange = () => {}, log = () => {}, now = () => new Date().toISOString(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  let held = null; // the file's contents, once read
  let turn = Promise.resolve();
  let busy = 0, problem = '', connecting = false, reading = false;
  // The sign-ins Curius refused (UNAUTHORIZED / FORBIDDEN), never sent again: the next is one made since. `out`: the
  // last call found no sign-in it could send, or had it refused (2026-12-11). `cookie()` → the Stage's sign-in, or its
  // sign-ins best first (an array): the first one not refused is sent.
  const refused = new Set();
  let out = false;
  const here = async () => { let value; try { value = await cookie(); } catch { value = ''; } return (Array.isArray(value) ? value : [value]).filter((token) => typeof token === 'string' && token); };
  const usable = async () => (await here()).find((token) => !refused.has(token)) || '';

  async function read() {
    if (held) return held;
    let value = null;
    try { value = JSON.parse(fs.readFileSync(fileOf(await dataRoot()), 'utf8')); } catch { value = null; }
    const pages = (value && value.pages && typeof value.pages === 'object' && !Array.isArray(value.pages)) ? value.pages : {};
    held = { connected: !!(value && value.connected), past: value && (value.past === 'all' || value.past === 'none') ? value.past : null, since: value && typeof value.since === 'string' ? value.since : null, user: (value && value.user && typeof value.user === 'object') ? value.user : null, marks: (value && value.marks && typeof value.marks === 'object' && !Array.isArray(value.marks)) ? value.marks : {}, pages: pagesByKey(pages), write: !(value && value.write === false), read: !(value && value.read === false), everyone: !!(value && value.everyone === true), browser: !(value && value.browser === false), saves: !(value && value.saves === false), site: !!(value && value.site === true), siteFolder: value && typeof value.siteFolder === 'string' ? value.siteFolder : '', siteSince: value && typeof value.siteSince === 'string' ? value.siteSince : null };
    return held;
  }
  async function write() {
    const file = fileOf(await dataRoot());
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const keys = Object.keys(held.marks);
    if (keys.length > MAX_MARKS) for (const key of keys.slice(0, keys.length - MAX_MARKS)) delete held.marks[key];
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(held, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, file);
  }

  const me = () => (held && held.user && held.user.id != null ? held.user.id : null);
  const statusNow = () => ({
    connected: !!(held && held.connected), name: (held && held.user && held.user.name) || '', userLink: (held && held.user && held.user.userLink) || '',
    choose: !!(held && held.connected && !held.past), pending: connecting, syncing: busy > 0, error: problem, sent: held ? Object.values(held.marks).filter((m) => m && !m.local).length : 0,
    // connected, but with no sign-in Curius takes: what is made here waits until the person signs in again (Connect)
    signedOut: !!(held && held.connected) && out,
    // the two switches (2026-11-22): whether what is made here goes there, and whether what is there is shown here
    write: !held || held.write !== false, read: !held || held.read !== false,
    // whose highlights reading shows: the people the person follows (false, the default), or everyone's
    everyone: !!(held && held.everyone === true),
    // Chrome's sign-in taken when the one here is refused or missing (2026-12-11): on unless switched off; '' when this
    // Mac has no way to read it
    browser: !!fromBrowser && (!held || held.browser !== false), browserName: fromBrowser ? browserName : '',
    // Connect is reading Chrome's sign-in (macOS may be asking for Chrome's key)
    reading: connecting && reading,
    // a page saved with ⌘S goes to Curius too (2026-12-11): on unless switched off
    saves: !held || held.saves !== false,
    // a page Engelbart saves to Curius is listed on the person's website too (website.cjs): off until switched on, and the
    // folder it is in (its name only)
    site: !!website && !!held && held.site === true, siteName: held && held.siteFolder ? path.basename(held.siteFolder) : '', siteable: !!website,
  });
  const changed = () => { try { onChange(statusNow()); } catch { /* a window gone */ } };

  /** How long to wait before asking again after a 429: what Curius says (Retry-After, in seconds), else longer each try. */
  const busyWait = (response, tries) => {
    const said = Number(response && response.headers && typeof response.headers.get === 'function' ? response.headers.get('retry-after') : NaN);
    return Number.isFinite(said) && said > 0 ? Math.min(said * 1000, 30000) : BUSY_WAIT_MS * tries;
  };

  /**
   * One call to Curius: tRPC procedure `procedure`, a 'query' (GET, the input in the address) or a 'mutation' (POST, the
   * input as the body), batched as the extension sends it. → the answer's data, or throws an Error whose message can be
   * shown (`signedOut` when the sign-in is missing or refused; `code`, tRPC's: 'NOT_FOUND', …).
   */
  async function call(kind, procedure, input, given = '') {
    // `given`: a sign-in being tried (Chrome's, `borrow`), not the Stage's: its refusal is not the Stage's
    const token = given || await usable();
    if (!token) { out = true; rescue(); const error = new Error('Sign in to Curius again.'); error.signedOut = true; throw error; }
    const batch = JSON.stringify({ 0: input });
    const query = kind === 'query';
    const address = `${ORIGIN}/trpc/${procedure}?batch=1${query ? `&input=${encodeURIComponent(batch)}` : ''}`;
    for (let tries = 1; ; tries += 1) {
      let response;
      try {
        response = await fetch(address, {
          method: query ? 'GET' : 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit',
          headers: { ...(query ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${token}` },
          ...(query ? {} : { body: batch }),
        });
      } catch { throw new Error('Curius could not be reached.'); }
      let answer = null;
      try { answer = await response.json(); } catch { answer = null; }
      const one = Array.isArray(answer) ? answer[0] : answer;
      const failure = one && typeof one === 'object' && one.error ? one.error : null;
      const data = failure && typeof failure === 'object' && failure.data && typeof failure.data === 'object' ? failure.data : {};
      const status = Number(data.httpStatus) || response.status;
      if (response.ok && !failure) { if (out && !given) back(); return one && one.result && one.result.data !== undefined ? one.result.data : null; }
      if (status === 429 && tries < BUSY_TRIES) { await wait(busyWait(response, tries)); continue; }
      const signedOut = status === 401 || status === 403 || data.code === 'UNAUTHORIZED' || data.code === 'FORBIDDEN';
      if (signedOut && !given) { refused.add(token); out = true; rescue(); }
      const said = typeof failure === 'string' ? failure : failure && typeof failure.message === 'string' ? failure.message : '';
      const error = new Error(signedOut ? 'Sign in to Curius again.' : status === 429 ? 'Curius is busy (too many requests); it goes again later.' : (said && said.slice(0, 200)) || `Curius answered ${status}.`);
      error.signedOut = signedOut; error.code = typeof data.code === 'string' ? data.code : ''; error.status = status;
      throw error;
    }
  }

  /** `work` with what failed said before Curius's own words for it ("Saving the page to Curius: …"), so the row says which step it was. */
  const step = async (what, work) => {
    try { return await work(); } catch (error) { if (error && !error.signedOut && error.message) error.message = `${what}: ${error.message}`; throw error; }
  };

  /** The person's link for page `url` on Curius as it is there now, or null when they have not saved it. */
  const linkThere = async (url) => linkOf(await call('query', 'bookmark.getByUrl', { url: pageKey(url) }));

  /** The person's link for `url` on Curius, saved there now when it is not yet. → the link, or null. */
  async function linkFor(url, title, { make = true, around = '', live = false } = {}) {
    const key = pageKey(url);
    let link = await linkThere(key).catch((error) => { if (error.code === 'NOT_FOUND') return null; throw error; });
    if (link || !make) return link;
    let words = '';
    try { words = String((await pageWords(url)) || ''); } catch { words = ''; }
    words = (words.trim() || String(around || '').trim() || String(title || key).trim() || key).replace(/\u0000/g, '');
    await step('Saving the page to Curius', () => call('mutation', 'bookmark.create', { url: key, title: String(title || key).slice(0, 500), snippet: words.slice(0, 1000), fullText: words.slice(0, 10000) }));
    link = await linkThere(key);
    if (link && live) onSite(url, title); // saved to Curius now, by something done now: on the website too
    return link;
  }

  /** The id there of highlight `entry` ({ url, highlightId, text }): the one kept, else found by its words. null: not there. */
  async function highlightIdOf(entry, link = null) {
    if (entry.highlightId != null) return entry.highlightId;
    const there = highlightIn(link || await linkThere(entry.url), entry.text, me());
    return there ? idOf(there) : null;
  }

  /** Highlight `entry` removed there, when it is there. */
  async function removeThere(entry, link = null) {
    const id = await highlightIdOf(entry, link);
    if (id != null) await step('Removing the highlight on Curius', () => call('mutation', 'highlight.delete', { id }));
  }

  /** One thing at a time, each failure said in the status and never thrown. */
  function inTurn(work) {
    turn = turn.then(async () => {
      busy += 1; changed();
      try { await work(); problem = ''; } catch (error) { problem = (error && error.message) || 'Curius could not be reached.'; log('[engelbart] curius:', problem); } finally { busy -= 1; changed(); }
    });
    return turn;
  }

  /** Mark `mark` of `url` as Curius should have it now: its highlight there, and its note as the comment. */
  async function send(url, mark, title, { paper: ofPaper = false, live = false } = {}) {
    const text = textOf(mark), comment = commentOf(mark), key = pageKey(url);
    const was = held.marks[mark.id] || null;
    if (was && was.local) return;
    // made before connecting, and the person said to leave those: it stays here
    if (!was && held.past === 'none' && held.since && typeof mark.at === 'string' && mark.at < held.since) { held.marks[mark.id] = { url, local: true }; await write(); return; }
    // a note with no passage is part of the page's own note (`pageNotes`); one that was such and now has none goes from it
    if (!text) {
      const page = held.pages[key];
      if (bareNote(mark)) { await pageNotes(url, { ...((page && page.notes) || {}), [mark.id]: comment }, title); return; }
      if (page && page.notes && mark.id in page.notes) { const notes = { ...page.notes }; delete notes[mark.id]; await pageNotes(url, notes, title); }
      return;
    }
    const again = unfound(was, mark); // there, but where the extension cannot find it on the page: made again with the page's words
    if (was && sameText(was.text, text) && (was.comment || '') === comment && !again) return;
    if (!was || !sameText(was.text, text) || again) {
      const link = await linkFor(url, title, { live, around: `${(mark.quote && mark.quote.prefix) || ''}${text}${(mark.quote && mark.quote.suffix) || ''}` });
      if (!link) throw new Error('Curius did not save the page.');
      if (was && was.text) await removeThere(was, link).catch((error) => { if (error && error.signedOut) throw error; }); // its words changed
      // (made again: the one just removed is still in `link`, as it was asked before)
      let there = again ? null : highlightIn(link, text, me());
      if (!there) {
        await step('Sending the highlight to Curius', () => call('mutation', 'highlight.saveSnippet', { url: key, ...highlightOf(mark) }));
        there = highlightIn(await linkThere(key), text, me());
      }
      held.marks[mark.id] = { url, linkId: link.id, ...(there && idOf(there) != null ? { highlightId: idOf(there) } : {}), text, comment: '', ...(rawOf(mark) ? { raw: true } : {}), ...(ofPaper ? { paper: true } : {}) };
      await write();
    }
    const entry = held.marks[mark.id];
    if ((entry.comment || '') !== comment) {
      // the comment goes on the highlight by its id there
      const id = await highlightIdOf(entry);
      if (id == null) throw new Error('Curius did not show the highlight to comment on.');
      if (entry.highlightId == null) entry.highlightId = id;
      if (comment) await step('Sending the note to Curius', () => call('mutation', 'comment.upsertForHighlight', { highlightId: id, text: comment, mentionedUserIds: [] }));
      else {
        // no note now: Curius takes no empty comment, so the one there is deleted
        const there = (await linkThere(key) || { highlights: [] }).highlights.find((h) => same(idOf(h), id));
        const row = commentIn(there, me());
        if (row && idOf(row) != null) await step('Removing the note on Curius', () => call('mutation', 'comment.delete', { id: idOf(row) }));
      }
      entry.comment = comment;
      await write();
    }
  }

  /**
   * The notes with no passage on `url` ({ [mark id]: text }) as one note of Engelbart's on its link: joined, a blank line
   * between, under what the person had written in the page's old comment (`kept`, pages from before 2026-12-08). Sent
   * only when it differs from what was sent last; the page is saved to Curius for it when there is something to say; the
   * last one gone, the note is deleted there.
   */
  async function pageNotes(url, notes, title) {
    const key = pageKey(url), page = held.pages[key] || { notes: {} };
    const said = Object.values(notes).map((text) => String(text || '').trim()).filter(Boolean);
    const owed = page.sent !== undefined || page.commentId != null || Array.isArray(page.legacy);
    if (!owed && !said.length) { if (held.pages[key]) { held.pages[key].notes = notes; await write(); } return; }
    const kept = page.kept || '';
    const text = [kept, ...said].filter(Boolean).join('\n\n');
    let link = null, commentId = page.commentId != null ? page.commentId : null;
    if (text !== page.sent || Array.isArray(page.legacy)) {
      // the page is saved there for a note; never only to say that the last one is gone
      link = await linkFor(url, title, { make: said.length > 0, around: said.join('\n\n') });
      if (!link && said.length) throw new Error('Curius did not save the page.');
      if (link) {
        // the page's old comment, a note there now: the one holding what was written last is Engelbart's
        if (commentId == null && Array.isArray(page.legacy)) {
          const old = ownNotes(link, me()).find((n) => page.legacy.some((words) => sameText(n.text, words)));
          if (old) commentId = idOf(old);
        }
        if (text) {
          let done = false;
          if (commentId != null) {
            // deleted there by the person since: written again
            done = await step('Sending the page\'s notes to Curius', () => call('mutation', 'comment.update', { id: commentId, text, mentionedUserIds: [] })).then(() => true, (error) => { if (error && error.code === 'NOT_FOUND') return false; throw error; });
          }
          if (!done) {
            await step('Sending the page\'s notes to Curius', () => call('mutation', 'comment.createPage', { linkId: link.id, text, mentionedUserIds: [] }));
            const made = ownNotes(await linkThere(key), me()).filter((n) => sameText(n.text, text)).pop();
            commentId = made ? idOf(made) : null;
          }
        } else if (commentId != null) {
          // the last note gone and nothing else to say: Engelbart's note goes; one already gone there is nothing lost
          await step('Removing the page\'s note on Curius', () => call('mutation', 'comment.delete', { id: commentId })).catch((error) => { if (error && (error.signedOut || error.code !== 'NOT_FOUND')) throw error; });
          commentId = null;
        }
      }
    }
    held.pages[key] = { linkId: link ? link.id : page.linkId, notes, sent: text, ...(commentId != null ? { commentId } : {}), ...(kept ? { kept } : {}) };
    await write();
  }

  // The account read again once a launch before anything goes (2026-12-08): which highlights and notes there are the
  // person's own is told by its id, and the one kept was read from the routes before the move to tRPC.
  let named = false;
  async function sure() {
    if (named || !held.connected) return;
    named = true;
    try { const user = await account(); if (user && user.id != null) { held.user = user; await write(); changed(); } } catch (error) { if (error && error.signedOut) named = false; }
  }

  const ready = async (url) => { await read(); const go = held.connected && held.write !== false && !!held.past && syncable(url); if (go) await sure(); return go; };

  /** A highlight made, or its note or words changed, on web page `url` (`title`: the page's). */
  const latest = new Map(); // mark id → its newest change still to send: a note saved as it is typed goes once, as it ended
  function markChanged(url, mark, title = '') {
    if (!mark || typeof mark.id !== 'string') return Promise.resolve();
    const waiting = latest.has(mark.id);
    latest.set(mark.id, mark);
    if (waiting) return turn;
    return inTurn(async () => {
      mark = latest.get(mark.id) || mark;
      latest.delete(mark.id);
      if (!(await ready(url)) || mark.box) return;
      const page = held.pages[pageKey(url)];
      const noted = !!(page && page.notes && mark.id in page.notes);
      if (!textOf(mark) && !bareNote(mark) && !noted) return; // nothing of it is, or was, on Curius
      if (!held.marks[mark.id] && !noted && await off(url)) { held.marks[mark.id] = { url, local: true }; await write(); return; } // made while the page is off: stays here
      if (await off(url)) return;
      // made since the website was switched on: a page it saves to Curius now goes there too (never one from before)
      await send(url, mark, title, { live: !!(held.site && held.siteSince && typeof mark.at === 'string' && mark.at >= held.siteSince) });
    });
  }

  /**
   * A web page the person saved to the library with ⌘S (2026-12-11, Hudson: "when I do Command+S and save a website, that
   * should also save it to my Curius if it's a website. Though of course I should be able to toggle that off ... It should
   * just be on or off, and it shouldn't be retroactive"): saved to Curius too while connected, writing on, the switch
   * `saves` on and the page not switched off; and listed on the website when that is on. Only the save made now.
   */
  function saved(url, title = '') {
    if (!syncable(url)) return Promise.resolve();
    return inTurn(async () => {
      if (!(await ready(url)) || held.saves === false || await off(url)) return;
      // (on Curius already, saved in Chrome: the website takes the save made now all the same)
      if (await step('Saving the page to Curius', () => linkFor(url, title))) onSite(url, title);
    });
  }

  /** `url` listed on the person's website, when that is switched on; what fails said in the status. */
  let siteTurn = Promise.resolve();
  function onSite(url, title) {
    if (!website || !held || !held.site || !held.siteFolder) return;
    const folder = held.siteFolder;
    siteTurn = siteTurn.then(() => website.add({ folder, url: pageKey(url), title: String(title || '').trim() || pageKey(url) })).then((done) => {
      if (done && done.added) log(`[engelbart] curius: listed on the website (${path.basename(folder)})`);
    }, (error) => {
      problem = `Your website was not updated: ${(error && error.message) || 'git failed'}`;
      log(`[engelbart] curius: ${problem}`);
      changed();
    });
  }

  /** A highlight removed here: removed there too, when it was there. */
  function markRemoved(url, markId) {
    return inTurn(async () => {
      await read();
      if (held.write === false) return; // writing is switched off: Curius keeps what it has
      const was = held.marks[markId];
      // a note with no passage: out of the page's note
      const page = held.pages[pageKey(url)];
      if (page && page.notes && markId in page.notes) {
        const notes = { ...page.notes }; delete notes[markId];
        if (held.connected && !(await off(url))) await pageNotes(url, notes, '');
        else { page.notes = notes; await write(); }
      }
      if (!was) return;
      delete held.marks[markId];
      await write();
      if (was.local || !held.connected || !was.text || await off(url)) return;
      await removeThere(was);
    });
  }

  /** A page opened with these marks: the ones Curius has not been sent go there now (those from before it was connected). */
  function seen(url, marks, title = '', { whole = false } = {}) {
    const all = (Array.isArray(marks) ? marks : []).filter((m) => m && typeof m.id === 'string' && !m.box);
    const list = all.filter((m) => textOf(m)), bare = all.filter((m) => !textOf(m) && bareNote(m));
    if (!all.length && !whole) return Promise.resolve();
    return inTurn(async () => {
      if (!(await ready(url))) return;
      const key = pageKey(url);
      const todo = list.filter((m) => { const was = held.marks[m.id]; return !was || (!was.local && (!sameText(was.text, textOf(m)) || (was.comment || '') !== commentOf(m) || unfound(was, m))); });
      const page = held.pages[key] || null;
      // `whole`: `marks` is all the page has now (a pdf's ink as saved), so what Curius was sent and is not in it is removed there
      const here = new Set(all.map((m) => m.id));
      // (only a pdf's own, `paper`: a web page's marks are removed one by one as they are removed here, `markRemoved`)
      const gone = whole ? Object.keys(held.marks).filter((id) => held.marks[id] && held.marks[id].paper && pageKey(held.marks[id].url) === key && !here.has(id)) : [];
      // the page's notes with no passage, as they are now: those kept from before connecting (`local`) left out
      const notes = {};
      for (const m of bare) { const was = held.marks[m.id]; if (!(was && was.local) && !(!was && held.past === 'none' && held.since && typeof m.at === 'string' && m.at < held.since)) notes[m.id] = commentOf(m); }
      // `marks` is every mark the page has (its list as it is opened, a saved page's, a pdf's ink), so these are all its notes
      const before = (page && page.notes) || {};
      // a page whose old comment's note is still to be found (2026-12-08) is gone through once, notes changed or not
      const notesChanged = (page && Array.isArray(page.legacy)) || Object.keys(notes).length !== Object.keys(before).length || Object.keys(notes).some((id) => before[id] !== notes[id]);
      if ((!todo.length && !gone.length && !notesChanged) || await off(url)) return;
      for (const mark of todo) await send(url, mark, title, { paper: whole });
      for (const id of gone) {
        const was = held.marks[id];
        delete held.marks[id];
        await write();
        if (was && !was.local && was.text) await removeThere(was).catch((error) => { if (error && error.signedOut) throw error; });
      }
      if (notesChanged) await pageNotes(url, notes, title);
    });
  }

  /**
   * A pdf with an address on the web, its ink as it is now (`ink`: { "<page>": [mark] }): its highlights and notes go as a
   * page's do, and a highlight no longer in it is removed there. Called on each save of the ink; a save that follows
   * another within PAPER_WAIT_MS goes once, as it ended (a note is saved as it is typed).
   */
  const papers = new Map(); // page key → { url, ink, title, timer }
  function paper(url, ink, title = '') {
    if (!syncable(url)) return;
    const key = pageKey(url);
    const waiting = papers.get(key);
    if (waiting) clearTimeout(waiting.timer);
    const timer = setTimeout(() => { const now = papers.get(key); papers.delete(key); if (now) void seen(now.url, paperMarks(now.ink), now.title, { whole: true }); }, PAPER_WAIT_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
    papers.set(key, { url, ink, title, timer });
  }

  /**
   * Chrome's sign-in (./chrome-signin.cjs, 2026-12-11, Hudson: "Add the ability for Curious to take Chrome sign-in"):
   * each of `fromBrowser()`'s, best first, tried with user.me; the first Curius takes is kept as the Stage's (`keep`) and
   * its account returned. null: none there, none taken, reading Chrome's sign-in switched off, or its Keychain key refused
   * (said in the log). One look at a time; a sign-in of Chrome's that Curius refused is not tried again.
   */
  let borrowing = null, lastRescue = -Infinity, keyRefused = false, rescuing = Promise.resolve();
  const triedThere = new Set();
  function borrow() {
    if (!fromBrowser || !keep || (held && held.browser === false)) return Promise.resolve(null);
    if (borrowing) return borrowing;
    borrowing = (async () => {
      let entries = [];
      try { entries = await fromBrowser(); } catch (error) {
        if (error && error.denied) keyRefused = true;
        log(`[engelbart] curius: ${browserName}'s sign-in could not be read${error && error.denied ? ' (its Keychain key was refused)' : error && error.notFound ? ' (its Keychain key is not there)' : ''}`);
        return null;
      }
      for (const entry of Array.isArray(entries) ? entries : []) {
        const token = typeof entry === 'string' ? entry : entry && typeof entry.token === 'string' ? entry.token : '';
        if (!token || triedThere.has(token) || refused.has(token)) continue;
        let user = null;
        try { user = userOf(await call('query', 'user.me', undefined, token)); } catch (error) { if (error && error.signedOut) { triedThere.add(token); continue; } throw error; }
        if (!user) continue;
        await keep(typeof entry === 'string' ? { token } : entry);
        log(`[engelbart] curius: signed in with ${browserName}'s sign-in`);
        return user;
      }
      return null;
    })().finally(() => { borrowing = null; });
    return borrowing;
  }
  /** Curius refused the sign-in here, or there is none, while connected: Chrome's looked for (at most every RESCUE_EVERY_MS). */
  function rescue() {
    if (!fromBrowser || !keep || keyRefused || !held || !held.connected || held.browser === false) return;
    const at = clock();
    if (at - lastRescue < RESCUE_EVERY_MS) return;
    lastRescue = at;
    rescuing = borrow().then((user) => { if (user && out) back(); }, (error) => log(`[engelbart] curius: ${browserName}'s sign-in could not be tried: ${(error && error.message) || error}`));
  }

  /** The account the Stage's session is signed in to Curius as, or null. */
  async function account() {
    if (!(await usable())) return null;
    return userOf(await call('query', 'user.me'));
  }

  async function status() { await read(); return statusNow(); }

  /** Connect: with the Stage's sign-in to curius.app when there is one, else after the person signs in (`signIn`). */
  async function connect() {
    await read();
    if (connecting) return statusNow();
    connecting = true; problem = ''; changed();
    try {
      // the Stage's sign-in when Curius takes it; else the person signs in, a refused one let go first so that the site
      // asks for a new one (2026-12-11). `signIn({ signedInNow })` → { status }: 'signed-in', 'closed' (the person
      // closed it), or 'rejected' (Google refused the window); `signedInNow` is true once there is a sign-in to try.
      let user = null, result = null;
      try { user = await account(); } catch (error) { if (!error || !error.signedOut) throw error; }
      // else Chrome's sign-in, when Curius takes it (the person pressed Connect: macOS may ask for Chrome's key now)
      if (!user && fromBrowser && held.browser !== false) { keyRefused = false; reading = true; changed(); try { user = await borrow(); } finally { reading = false; } }
      if (!user && signIn) {
        const mine = await here();
        if (mine.length && mine.every((token) => refused.has(token)) && forget) { try { await forget(); } catch { /* the window still opens */ } }
        result = await signIn({ signedInNow: async () => !!(await usable()) });
        user = await account();
      }
      if (!user) {
        problem = (await usable()) ? 'Curius did not say who is signed in.' : result && result.status === 'rejected' ? 'Google would not sign in in this window. Use “Use email instead” there, or sign in to curius.app in a Stage tab and press Connect again.' : '';
        return statusNow();
      }
      held.connected = true; held.user = user; named = true;
      await write();
      if (out) back();
    } catch (error) { problem = (error && error.message) || 'Curius could not be reached.'; } finally { connecting = false; changed(); }
    return statusNow();
  }

  /**
   * What becomes of the highlights made before connecting, said once: 'all' → every saved page's go now (and the rest as
   * their pages are opened), 'none' → only what is made from now on.
   */
  async function choosePast(which) {
    await read();
    if (!held.connected || (which !== 'all' && which !== 'none')) return statusNow();
    held.past = which; held.since = which === 'none' ? now() : null;
    // skipped: what is there now stays here. A web mark says when it was made (`at`); a pdf's does not, so each is noted.
    if (which === 'none') {
      let pages = [];
      try { pages = await past(); } catch { pages = []; }
      for (const page of Array.isArray(pages) ? pages : []) for (const m of (page && Array.isArray(page.marks) ? page.marks : [])) if (m && typeof m.id === 'string' && typeof m.at !== 'string' && !held.marks[m.id]) held.marks[m.id] = { url: page.url, local: true };
    }
    await write();
    changed();
    if (which === 'all') await sweep();
    return statusNow();
  }

  /**
   * Every saved page's highlights that Curius has not been sent, sent now: on "connect retrospectively", and at each
   * launch after it (what failed before, or was made while Curius could not be reached, goes then). Nothing when the
   * person skipped the earlier ones.
   */
  // A sign-in that works again after none did (a new one, by Connect or in a Stage tab): what waited goes now, not at the
  // next launch, and who is followed is asked again.
  let sweeping = Promise.resolve();
  function back() {
    out = false; named = false; follows = null;
    changed();
    sweeping = sweeping.then(() => sweep()).catch(() => {});
  }

  async function sweep() {
    await read();
    if (!held.connected || held.write === false || held.past !== 'all') return;
    let pages = [];
    try { pages = await past(); } catch { pages = []; }
    const list = (Array.isArray(pages) ? pages : []).filter((page) => page && page.url && syncable(page.url));
    // only counts: how much there was to look at, so "nothing went" can be told from "there was nothing with an address"
    log(`[engelbart] curius: the saved pages with ink: ${list.filter((p) => !p.whole).length} web, ${list.filter((p) => p.whole).length} pdf with an address, ${list.reduce((n, p) => n + (Array.isArray(p.marks) ? p.marks.length : 0), 0)} marks; ${Object.values(held.marks).filter((m) => m && !m.local).length} sent before`);
    for (const page of list) void seen(page.url, page.marks, page.title || '', { whole: page.whole === true });
  }

  /**
   * The two switches (2026-11-22, Hudson: "write should be one setting to turn on and off, and then read should be one
   * setting to turn on and off"): `write` — what is highlighted and noted here goes to Curius; `read` — what Curius has
   * on the page in front is shown on it (`network`). Both on until switched off. Writing switched on again, a page's
   * highlights made meanwhile go the next time the page is opened (`seen`).
   */
  const stamp = () => now(); // (setOptions has a `now` of its own)
  async function setOptions(options) {
    await read();
    const input = options && typeof options === 'object' ? options : {};
    const now = { write: held.write !== false, read: held.read !== false, everyone: held.everyone === true, browser: held.browser !== false, saves: held.saves !== false };
    let moved = false;
    // the website (website.cjs): switched on, its folder chosen the first time (or again, `chooseSite`) and checked; on from
    // now, never for what was saved before (`siteSince`)
    if (website && (input.chooseSite === true || (input.site === true && !held.site))) {
      let folder = held.siteFolder;
      if (input.chooseSite === true || !folder) folder = pickFolder ? String((await pickFolder()) || '') : '';
      if (folder) {
        try { await website.check(folder); held.siteFolder = folder; problem = ''; } catch (error) { problem = (error && error.message) || 'That folder cannot take readings.'; folder = ''; }
      }
      if (folder && (input.site === true || held.site)) { if (!held.site) held.siteSince = stamp(); held.site = true; }
      moved = true;
    } else if (input.site === false && held.site) { held.site = false; held.siteSince = null; moved = true; }
    for (const key of ['write', 'read', 'everyone', 'browser', 'saves']) if (typeof input[key] === 'boolean' && now[key] !== input[key]) { held[key] = input[key]; moved = true; }
    if (moved) { seenPages.clear(); await write(); changed(); }
    return statusNow();
  }

  /**
   * What Curius has on page `url`, as its extension shows it on the page in Chrome (2026-11-22, Hudson: "pull from Curius
   * and overlay how it is in Chrome"): who saved it and every highlight on it, each with its words, the words around
   * them, who made it and the comment on it (`networkOf`). The person's own highlights that went there from here are
   * left out: the page draws those as its own marks. Asked once for a page and kept for NETWORK_KEEP_MS; a page asked
   * while it is being asked joins that call. null: not connected, reading switched off, a page Curius cannot hold or
   * is switched off for, or a call that failed (said in the log, never in the status: nothing was lost).
   * Asking sends the page's address to Curius, as its extension does for every page opened.
   */
  const seenPages = new Map(); // page key → { at, value } | { at, wait }
  // The people the person follows (2026-11-22, Hudson: "It needs to just pull from the people who I follow ... the default
  // should be only people I follow"), from the extension's own call, user.following { userId } → [user], asked once and
  // kept for FOLLOWING_KEEP_MS. A call that fails is nobody: only the person's own highlights show.
  let follows = null; // { at, ids } | { at, wait }
  async function followed() {
    const clock = Date.now();
    if (follows && clock - follows.at < FOLLOWING_KEEP_MS) return follows.wait || follows.ids;
    const pending = (async () => {
      try {
        if (me() == null) throw new Error('no account');
        const ids = followingOf(await call('query', 'user.following', { userId: String(me()) })); // text, not a number (2026-12-11)
        follows = { at: clock, ids };
        return ids;
      } catch (error) { follows = null; log('[engelbart] curius: reading who is followed:', (error && error.message) || 'failed'); return new Set(); }
    })();
    follows = { at: clock, wait: pending };
    return pending;
  }
  async function network(url) {
    await read();
    if (!held.connected || held.read === false || !syncable(url)) return null;
    try { if (await off(url)) return null; } catch { return null; }
    await sure();
    const key = pageKey(url);
    const had = seenPages.get(key), clock = Date.now();
    if (had && clock - had.at < NETWORK_KEEP_MS) return had.wait || had.value;
    const pending = (async () => {
      try {
        const mine = new Set(Object.values(held.marks).filter((m) => m && m.url && pageKey(m.url) === key && !m.local && m.text).map((m) => spacedText(m.text)));
        const only = held.everyone === true ? null : await followed();
        const value = networkOf(await call('query', 'highlight.networkByUrl', { url: key, requestedUserIds: [] }), { me: held.user, mine, only });
        seenPages.set(key, { at: clock, value });
        return value;
      } catch (error) {
        seenPages.delete(key);
        log('[engelbart] curius: reading a page:', (error && error.message) || 'failed');
        return null;
      }
    })();
    seenPages.set(key, { at: clock, wait: pending });
    if (seenPages.size > NETWORK_PAGES) seenPages.delete(seenPages.keys().next().value);
    return pending;
  }

  /** Disconnect: nothing more goes to Curius. What is there stays there; the Stage stays signed in to the site. */
  async function disconnect() {
    await read();
    held.connected = false; held.past = null; held.since = null; problem = '';
    for (const waiting of papers.values()) clearTimeout(waiting.timer);
    papers.clear();
    seenPages.clear(); follows = null;
    await write();
    changed();
    return statusNow();
  }

  /** Everything asked of it so far done: a pdf's save still waiting goes now. */
  const idle = async () => {
    for (const [key, waiting] of [...papers]) { clearTimeout(waiting.timer); papers.delete(key); void seen(waiting.url, paperMarks(waiting.ink), waiting.title, { whole: true }); }
    let last = null, swept = null, looked = null, listed = null;
    while (last !== turn || swept !== sweeping || looked !== rescuing || listed !== siteTurn) { looked = rescuing; await looked; swept = sweeping; await swept; last = turn; await last; listed = siteTurn; await listed; }
  };

  return { status, connect, disconnect, choosePast, setOptions, network, sweep, markChanged, markRemoved, seen, saved, paper, idle };
}

module.exports = { createCurius, rawOf, networkOf, followingOf, syncable, pageKey, textOf, commentOf, bareNote, paperMarks, highlightOf, linkOf, highlightIn, userOf, ORIGIN, COOKIE, PAPER_WAIT_MS };
