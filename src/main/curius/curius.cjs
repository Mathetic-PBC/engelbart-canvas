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
// page, or anywhere on a pdf) has no highlight to hang on: the page's notes together are the link's own comment there
// (`PUT /api/links/:id/comment`), under whatever comment the person wrote on Curius itself. No length is cut: a
// highlight and a note go whole (they were cut at 8,000 characters).
//
// What does NOT go: a pdf with no address (a file from the disk: Curius keeps links), a box (a picture, not words), a
// note that asks @bart or @create and the answers (an exchange with an agent, not the person's comment), a preview or
// file: page, and any page Curius is switched off for (store/annotation-settings.cjs `curiusOff`, the Stage's sliders
// menu). A highlight made while a page was off stays here only, also after the page is switched on again.
//
// Curius has no documented API. These calls are the ones its own browser extension (0.2.8.45) makes, read from its
// source; none of the response shapes could be checked without an account, so every answer is read loosely
// (`linkOf`, `highlightsOf`) and a call that fails is said in the status, never thrown at the page:
//   sign-in   the site's `jwt` cookie on curius.app, sent as `Authorization: Bearer <jwt>` (the extension reads the
//             same cookie). Engelbart reads it from the Stage's session each time and never writes it anywhere.
//   GET  /api/user                               → the account ({ user: { id, firstName, lastName, userLink } })
//   POST /api/links/url        { url }           → { link } the person's saved link for a page, with its highlights
//   POST /api/links            { link: { link, title, snippet, doc, classify: false } }: `snippet` the page's first
//                              thousand characters and `doc` its first ten thousand, as the extension reads them off
//                              the page. Without them Curius answered "A valid link object must be provided"
//                              (Hudson, 2026-11-11), so they are always sent: the page's own words when a tab shows
//                              it (`pageWords`), else the highlight with the words around it.
//   POST /api/links/:id/highlights  { highlight: { highlightText, rawHighlight, leftContext, rightContext } }
//   DELETE /api/links/:id/highlights { highlightText }
//   PUT  /api/links/:id/highlight/comment { commentText, highlightId }
//   PUT  /api/links/:id/comment { commentText }  the link's own comment (the extension's "upsertLinkComment")
//
// What Engelbart remembers, <data root>/annotations/curius.json: { connected, user, past ('all' | 'none' |
// null: not said yet), since (ISO, with 'none'), marks: { [mark id]: { url, linkId, text, comment, local } }, pages:
// { [url]: { linkId, notes: { [mark id]: text }, sent, kept } } }: which marks are there (so one is sent once, and can
// be removed there after it is gone here), which stay here only (`local`), and each page's notes with no passage (`notes`),
// the comment last sent for them (`sent`) and the comment that was on the link before Engelbart wrote one (`kept`).

const fs = require('node:fs');
const path = require('node:path');
const { noteAsk } = require('../../shared/note-ask.cjs');

const ORIGIN = 'https://curius.app';
const COOKIE = 'jwt';
const TIMEOUT_MS = 15000;
const MAX_MARKS = 20000;
const PAPER_WAIT_MS = 4000; // a pdf's ink is saved as a note is typed: what follows within this goes once

const fileOf = (dataRoot) => path.join(dataRoot, 'annotations', 'curius.json');

/** Whether a page can be on Curius: an http(s) address that is not this machine's. */
function syncable(url) {
  try {
    const at = new URL(String(url || ''));
    if (at.protocol !== 'https:' && at.protocol !== 'http:') return false;
    return !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(at.hostname) && !at.hostname.endsWith('.local');
  } catch { return false; }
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

/** A mark as Curius's extension sends a highlight. */
const highlightOf = (mark) => {
  const text = textOf(mark);
  return { highlightText: text, rawHighlight: text, leftContext: String((mark.quote && mark.quote.prefix) || ''), rightContext: String((mark.quote && mark.quote.suffix) || '') };
};

// Curius's answers, read loosely: { link } or the link itself; its highlights under `highlights`.
const linkOf = (answer) => {
  const link = answer && typeof answer === 'object' ? (answer.link && typeof answer.link === 'object' ? answer.link : answer) : null;
  return link && (typeof link.id === 'number' || typeof link.id === 'string') ? link : null;
};
const highlightsOf = (link) => (link && Array.isArray(link.highlights) ? link.highlights.filter((h) => h && typeof h === 'object') : []);
const sameText = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();
const highlightIn = (link, text) => highlightsOf(link).find((h) => sameText(h.highlight, text) || sameText(h.rawHighlight, text) || sameText(h.highlightText, text)) || null;
/** The comment on a link itself, as its answer gives it (a string, or { text }); '' for none. */
const linkComment = (link) => {
  const c = link && link.comment;
  return typeof c === 'string' ? c : c && typeof c === 'object' ? String(c.text || c.commentText || c.comment || '') : '';
};
const userOf = (answer) => {
  const user = answer && typeof answer === 'object' ? (answer.user && typeof answer.user === 'object' ? answer.user : answer) : null;
  if (!user || (user.id == null && !user.userLink)) return null;
  return { id: user.id == null ? null : user.id, name: [user.firstName, user.lastName].filter((part) => typeof part === 'string' && part).join(' ') || String(user.userLink || ''), userLink: typeof user.userLink === 'string' ? user.userLink : '' };
};

/**
 * `fetch(url, init)`: the Stage session's. `cookie()`: → the `jwt` cookie's value on curius.app in that session, or ''.
 * `dataRoot()`: → the data root (async). `signIn()`: opens curius.app for the person to sign in, → when the cookie is
 * there or the window was closed. `off(url)`: → whether Curius is switched off for the page (async). `onChange(status)`.
 */
// What Curius has on a page, from its extension's own call (0.2.8.45, `getNetworkLink`):
//   POST /api/links/url/network { url } → { networkInfo: { id, users: [{ id, firstName, lastName, userLink }],
//     highlights: [[{ id, userId, highlight, rawHighlight, leftContext, rightContext, comment: { text } | null }], …]
//     (one list a person), comments, trail } }
// The extension finds a highlight on the page as leftContext + rawHighlight + rightContext; here those are a quote's
// prefix, exact and suffix, found as any mark's is (browser/page-preload.cjs anchor). Read loosely, as every answer is.
const NETWORK_KEEP_MS = 5 * 60 * 1000;
const FOLLOWING_KEEP_MS = 10 * 60 * 1000;
const NETWORK_PAGES = 200;
const MAX_THEIRS = 500;
const spacedText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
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
/** The ids of the people an answer of `GET /api/user/following/` names ({ following: [user] }, or the list itself). */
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
  for (const h of lists.flatMap((list) => (Array.isArray(list) ? list : [list]))) {
    if (!h || typeof h !== 'object' || highlights.length >= MAX_THEIRS) continue;
    const exact = String(h.rawHighlight || h.highlight || h.highlightText || '');
    if (!spacedText(exact)) continue;
    const own = isMe(h.userId);
    if (only && !own && !only.has(String(h.userId))) continue; // not someone the person follows
    if (own && mine.has(spacedText(exact))) continue; // drawn here as the person's own mark
    const key = `${h.userId}\n${spacedText(exact)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const named = byId.get(String(h.userId)) || null, loose = named ? null : userOf(h.user);
    const person = named || (loose ? { ...loose, first: firstOf(h.user, loose.name), picture: pictureOf(h.user), twitter: twitterOf(h.user) } : null);
    highlights.push({ id: `curius-${h.id != null ? h.id : highlights.length}`, quote: { exact, prefix: String(h.leftContext || ''), suffix: String(h.rightContext || '') }, who: person ? person.name : '', first: person ? person.first : '', picture: person ? person.picture : '', userLink: person ? person.userLink : '', twitter: person ? person.twitter || '' : '', me: own, comment: commentText(h.comment) });
  }
  return { linkId: info.id == null ? null : info.id, people, highlights };
}

function createCurius({ fetch, cookie, dataRoot, signIn = null, pageWords = async () => '', off = async () => false, past = async () => [], onChange = () => {}, log = () => {}, now = () => new Date().toISOString() }) {
  let held = null; // the file's contents, once read
  let turn = Promise.resolve();
  let busy = 0, problem = '', connecting = false;

  async function read() {
    if (held) return held;
    let value = null;
    try { value = JSON.parse(fs.readFileSync(fileOf(await dataRoot()), 'utf8')); } catch { value = null; }
    held = { connected: !!(value && value.connected), past: value && (value.past === 'all' || value.past === 'none') ? value.past : null, since: value && typeof value.since === 'string' ? value.since : null, user: (value && value.user && typeof value.user === 'object') ? value.user : null, marks: (value && value.marks && typeof value.marks === 'object' && !Array.isArray(value.marks)) ? value.marks : {}, pages: (value && value.pages && typeof value.pages === 'object' && !Array.isArray(value.pages)) ? value.pages : {}, write: !(value && value.write === false), read: !(value && value.read === false), everyone: !!(value && value.everyone === true) };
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

  const statusNow = () => ({
    connected: !!(held && held.connected), name: (held && held.user && held.user.name) || '', userLink: (held && held.user && held.user.userLink) || '',
    choose: !!(held && held.connected && !held.past), pending: connecting, syncing: busy > 0, error: problem, sent: held ? Object.values(held.marks).filter((m) => m && !m.local).length : 0,
    // the two switches (2026-11-22): whether what is made here goes there, and whether what is there is shown here
    write: !held || held.write !== false, read: !held || held.read !== false,
    // whose highlights reading shows: the people the person follows (false, the default), or everyone's
    everyone: !!(held && held.everyone === true),
  });
  const changed = () => { try { onChange(statusNow()); } catch { /* a window gone */ } };

  /** One call to Curius. → its answer (parsed), or throws an Error whose message can be shown. */
  async function call(method, pathname, body) {
    const token = await cookie();
    if (!token) { const error = new Error('Sign in to Curius again.'); error.signedOut = true; throw error; }
    let response;
    try {
      response = await fetch(`${ORIGIN}${pathname}`, {
        method, signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw new Error('Curius could not be reached.'); }
    let answer = null;
    try { answer = await response.json(); } catch { answer = null; }
    if (!response.ok) {
      const error = new Error(response.status === 401 || response.status === 403 ? 'Sign in to Curius again.' : (answer && typeof answer.error === 'string' && answer.error.slice(0, 200)) || `Curius answered ${response.status}.`);
      error.signedOut = response.status === 401 || response.status === 403;
      throw error;
    }
    return answer;
  }

  /** `work` with what failed said before Curius's own words for it ("Saving the page to Curius: …"), so the row says which step it was. */
  const step = async (what, work) => {
    try { return await work(); } catch (error) { if (error && !error.signedOut && error.message) error.message = `${what}: ${error.message}`; throw error; }
  };

  /** The person's link for `url` on Curius, saved there now when it is not yet. → the link, or null. */
  async function linkFor(url, title, { make = true, around = '' } = {}) {
    let link = linkOf(await call('POST', '/api/links/url', { url }).catch((error) => { if (error.signedOut) throw error; return null; }));
    if (link || !make) return link;
    let words = '';
    try { words = String((await pageWords(url)) || ''); } catch { words = ''; }
    words = (words.trim() || String(around || '').trim() || String(title || url)).replace(/\u0000/g, '');
    link = linkOf(await step('Saving the page to Curius', () => call('POST', '/api/links', { link: { link: url, title: String(title || url).slice(0, 500), snippet: words.slice(0, 1000), doc: words.slice(0, 10000), classify: false } })));
    return link || linkOf(await call('POST', '/api/links/url', { url }));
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
  async function send(url, mark, title, { paper: ofPaper = false } = {}) {
    const text = textOf(mark), comment = commentOf(mark);
    const was = held.marks[mark.id] || null;
    if (was && was.local) return;
    // made before connecting, and the person said to leave those: it stays here
    if (!was && held.past === 'none' && held.since && typeof mark.at === 'string' && mark.at < held.since) { held.marks[mark.id] = { url, local: true }; await write(); return; }
    // a note with no passage is part of the page's own comment (`pageNotes`); one that was such and now has none goes from it
    if (!text) {
      const page = held.pages[url];
      if (bareNote(mark)) { await pageNotes(url, { ...((page && page.notes) || {}), [mark.id]: comment }, title); return; }
      if (page && page.notes && mark.id in page.notes) { const notes = { ...page.notes }; delete notes[mark.id]; await pageNotes(url, notes, title); }
      return;
    }
    if (was && sameText(was.text, text) && (was.comment || '') === comment) return;
    let link = null;
    if (!was || !sameText(was.text, text)) {
      link = await linkFor(url, title, { around: `${(mark.quote && mark.quote.prefix) || ''}${text}${(mark.quote && mark.quote.suffix) || ''}` });
      if (!link) throw new Error('Curius did not save the page.');
      if (was && !sameText(was.text, text)) await call('DELETE', `/api/links/${link.id}/highlights`, { highlightText: was.text }).catch(() => null); // its words changed
      if (!highlightIn(link, text)) await step('Sending the highlight to Curius', () => call('POST', `/api/links/${link.id}/highlights`, { highlight: highlightOf(mark) }));
      held.marks[mark.id] = { url, linkId: link.id, text, comment: '', ...(ofPaper ? { paper: true } : {}) };
      await write();
    }
    const now = held.marks[mark.id];
    if ((now.comment || '') !== comment) {
      // the comment goes on the highlight by its id there, which only the link's own answer names
      const fresh = linkOf(await call('POST', '/api/links/url', { url }));
      const there = highlightIn(fresh, text);
      if (!there || there.id == null) throw new Error('Curius did not show the highlight to comment on.');
      await step('Sending the note to Curius', () => call('PUT', `/api/links/${fresh.id}/highlight/comment`, { commentText: comment, highlightId: there.id }));
      now.comment = comment;
      await write();
    }
  }

  /**
   * The notes with no passage on `url` ({ [mark id]: text }) as the comment on its link: joined, a blank line between,
   * under the comment that was there before Engelbart wrote one. Sent only when it differs from what was sent last; the
   * page is saved to Curius for it when there is something to say.
   */
  async function pageNotes(url, notes, title) {
    const page = held.pages[url] || { notes: {} };
    const said = Object.values(notes).map((text) => String(text || '').trim()).filter(Boolean);
    if (page.sent === undefined && !said.length) { if (held.pages[url]) { held.pages[url].notes = notes; await write(); } return; }
    let link = null, kept = page.kept || '';
    const compose = () => [kept, ...said].filter(Boolean).join('\n\n');
    if (page.sent === undefined || compose() !== page.sent) {
      // the page is saved there for a note; never only to say that the last one is gone
      link = await linkFor(url, title, { make: said.length > 0, around: said.join('\n\n') });
      if (!link && said.length) throw new Error('Curius did not save the page.');
      if (link && page.sent === undefined) kept = linkComment(link).trim(); // what the person wrote there themselves stays on top
      if (link && compose() !== (page.sent === undefined ? kept : page.sent)) {
        const put = step('Sending the page\'s notes to Curius', () => call('PUT', `/api/links/${link.id}/comment`, { commentText: compose() }));
        // the last note gone and nothing else to say: Curius may refuse an empty comment, and nothing is lost by it
        await (compose() ? put : put.catch((error) => { if (error && error.signedOut) throw error; }));
      }
    }
    held.pages[url] = { linkId: link ? link.id : page.linkId, notes, sent: compose(), ...(kept ? { kept } : {}) };
    await write();
  }

  const ready = async (url) => { await read(); return held.connected && held.write !== false && !!held.past && syncable(url); };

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
      const noted = !!(held.pages[url] && held.pages[url].notes && mark.id in held.pages[url].notes);
      if (!textOf(mark) && !bareNote(mark) && !noted) return; // nothing of it is, or was, on Curius
      if (!held.marks[mark.id] && !noted && await off(url)) { held.marks[mark.id] = { url, local: true }; await write(); return; } // made while the page is off: stays here
      if (await off(url)) return;
      await send(url, mark, title);
    });
  }

  /** A highlight removed here: removed there too, when it was there. */
  function markRemoved(url, markId) {
    return inTurn(async () => {
      await read();
      if (held.write === false) return; // writing is switched off: Curius keeps what it has
      const was = held.marks[markId];
      // a note with no passage: out of the page's comment
      const page = held.pages[url];
      if (page && page.notes && markId in page.notes) {
        const notes = { ...page.notes }; delete notes[markId];
        if (held.connected && !(await off(url))) await pageNotes(url, notes, '');
        else { page.notes = notes; await write(); }
      }
      if (!was) return;
      delete held.marks[markId];
      await write();
      if (was.local || !held.connected || !was.text || await off(url)) return;
      await call('DELETE', `/api/links/${was.linkId}/highlights`, { highlightText: was.text });
    });
  }

  /** A page opened with these marks: the ones Curius has not been sent go there now (those from before it was connected). */
  function seen(url, marks, title = '', { whole = false } = {}) {
    const all = (Array.isArray(marks) ? marks : []).filter((m) => m && typeof m.id === 'string' && !m.box);
    const list = all.filter((m) => textOf(m)), bare = all.filter((m) => !textOf(m) && bareNote(m));
    if (!all.length && !whole) return Promise.resolve();
    return inTurn(async () => {
      if (!(await ready(url))) return;
      const todo = list.filter((m) => { const was = held.marks[m.id]; return !was || (!was.local && (!sameText(was.text, textOf(m)) || (was.comment || '') !== commentOf(m))); });
      const page = held.pages[url] || null;
      // `whole`: `marks` is all the page has now (a pdf's ink as saved), so what Curius was sent and is not in it is removed there
      const here = new Set(all.map((m) => m.id));
      // (only a pdf's own, `paper`: a web page's marks are removed one by one as they are removed here, `markRemoved`)
      const gone = whole ? Object.keys(held.marks).filter((id) => held.marks[id] && held.marks[id].paper && held.marks[id].url === url && !here.has(id)) : [];
      // the page's notes with no passage, as they are now: those kept from before connecting (`local`) left out
      const notes = {};
      for (const m of bare) { const was = held.marks[m.id]; if (!(was && was.local) && !(!was && held.past === 'none' && held.since && typeof m.at === 'string' && m.at < held.since)) notes[m.id] = commentOf(m); }
      // `marks` is every mark the page has (its list as it is opened, a saved page's, a pdf's ink), so these are all its notes
      const before = (page && page.notes) || {};
      const notesChanged = Object.keys(notes).length !== Object.keys(before).length || Object.keys(notes).some((id) => before[id] !== notes[id]);
      if ((!todo.length && !gone.length && !notesChanged) || await off(url)) return;
      for (const mark of todo) await send(url, mark, title, { paper: whole });
      for (const id of gone) {
        const was = held.marks[id];
        delete held.marks[id];
        await write();
        if (was && !was.local && was.text && was.linkId != null) await call('DELETE', `/api/links/${was.linkId}/highlights`, { highlightText: was.text }).catch((error) => { if (error && error.signedOut) throw error; });
      }
      if (notesChanged) await pageNotes(url, notes, title);
    });
  }

  /**
   * A pdf with an address on the web, its ink as it is now (`ink`: { "<page>": [mark] }): its highlights and notes go as a
   * page's do, and a highlight no longer in it is removed there. Called on each save of the ink; a save that follows
   * another within PAPER_WAIT_MS goes once, as it ended (a note is saved as it is typed).
   */
  const papers = new Map(); // url → { ink, title, timer }
  function paper(url, ink, title = '') {
    if (!syncable(url)) return;
    const waiting = papers.get(url);
    if (waiting) clearTimeout(waiting.timer);
    const timer = setTimeout(() => { const now = papers.get(url); papers.delete(url); if (now) void seen(url, paperMarks(now.ink), now.title, { whole: true }); }, PAPER_WAIT_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
    papers.set(url, { ink, title, timer });
  }

  /** The account the Stage's session is signed in to Curius as, or null. */
  async function account() {
    if (!(await cookie())) return null;
    return userOf(await call('GET', '/api/user'));
  }

  async function status() { await read(); return statusNow(); }

  /** Connect: with the Stage's sign-in to curius.app when there is one, else after the person signs in (`signIn`). */
  async function connect() {
    await read();
    if (connecting) return statusNow();
    connecting = true; problem = ''; changed();
    try {
      // `signIn()` → { status }: 'signed-in', 'closed' (the person closed it), or 'rejected' (Google refused the window)
      const result = !(await cookie()) && signIn ? await signIn() : null;
      const user = await account();
      if (!user) {
        problem = (await cookie()) ? 'Curius did not say who is signed in.' : result && result.status === 'rejected' ? 'Google would not sign in in this window. Use “Use email instead” there, or sign in to curius.app in a Stage tab and press Connect again.' : '';
        return statusNow();
      }
      held.connected = true; held.user = user;
      await write();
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
  async function setOptions(options) {
    await read();
    const input = options && typeof options === 'object' ? options : {};
    const now = { write: held.write !== false, read: held.read !== false, everyone: held.everyone === true };
    let moved = false;
    for (const key of ['write', 'read', 'everyone']) if (typeof input[key] === 'boolean' && now[key] !== input[key]) { held[key] = input[key]; moved = true; }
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
  const seenPages = new Map(); // url → { at, value } | { at, wait }
  // The people the person follows (2026-11-22, Hudson: "It needs to just pull from the people who I follow ... the default
  // should be only people I follow"), from the extension's own call, GET /api/user/following/ → { following: [user] },
  // asked once and kept for FOLLOWING_KEEP_MS. A call that fails is nobody: only the person's own highlights show.
  let follows = null; // { at, ids } | { at, wait }
  async function followed() {
    const clock = Date.now();
    if (follows && clock - follows.at < FOLLOWING_KEEP_MS) return follows.wait || follows.ids;
    const wait = (async () => {
      try { const ids = followingOf(await call('GET', '/api/user/following/')); follows = { at: clock, ids }; return ids; } catch (error) { follows = null; log('[engelbart] curius: reading who is followed:', (error && error.message) || 'failed'); return new Set(); }
    })();
    follows = { at: clock, wait };
    return wait;
  }
  async function network(url) {
    await read();
    if (!held.connected || held.read === false || !syncable(url)) return null;
    try { if (await off(url)) return null; } catch { return null; }
    const had = seenPages.get(url), clock = Date.now();
    if (had && clock - had.at < NETWORK_KEEP_MS) return had.wait || had.value;
    const wait = (async () => {
      try {
        const mine = new Set(Object.values(held.marks).filter((m) => m && m.url === url && !m.local && m.text).map((m) => spacedText(m.text)));
        const only = held.everyone === true ? null : await followed();
        const value = networkOf(await call('POST', '/api/links/url/network', { url }), { me: held.user, mine, only });
        seenPages.set(url, { at: clock, value });
        return value;
      } catch (error) {
        seenPages.delete(url);
        log('[engelbart] curius: reading a page:', (error && error.message) || 'failed');
        return null;
      }
    })();
    seenPages.set(url, { at: clock, wait });
    if (seenPages.size > NETWORK_PAGES) seenPages.delete(seenPages.keys().next().value);
    return wait;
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
    for (const [url, waiting] of [...papers]) { clearTimeout(waiting.timer); papers.delete(url); void seen(url, paperMarks(waiting.ink), waiting.title, { whole: true }); }
    let last = null;
    while (last !== turn) { last = turn; await last; }
  };

  return { status, connect, disconnect, choosePast, setOptions, network, sweep, markChanged, markRemoved, seen, paper, idle };
}

module.exports = { createCurius, networkOf, followingOf, syncable, textOf, commentOf, bareNote, paperMarks, highlightOf, linkOf, linkComment, highlightIn, userOf, ORIGIN, COOKIE, PAPER_WAIT_MS };
