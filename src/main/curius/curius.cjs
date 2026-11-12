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
// cannot be read back); 'none' sends only what is made from then on (`since`). What does NOT go: a pdf's marks (Curius anchors a highlight in a
// page's text, and a pdf's are the viewer's own), a box (a picture, not words), a note that asks @bart and Bart's
// answers (an exchange with an agent, not the person's comment), a preview or file: page, and any page Curius is
// switched off for (store/annotation-settings.cjs `curiusOff`, the Stage's sliders menu). A highlight made while a page
// was off stays here only, also after the page is switched on again.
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
//
// What Engelbart remembers, <data root>/annotations/curius.json: { connected, user, past ('all' | 'none' |
// null: not said yet), since (ISO, with 'none'), marks: { [mark id]: { url, linkId, text, comment, local } } }: which marks are there (so one is sent once, and can be removed there after it is gone
// here), and which stay here only (`local`).

const fs = require('node:fs');
const path = require('node:path');

const ORIGIN = 'https://curius.app';
const COOKIE = 'jwt';
const TIMEOUT_MS = 15000;
const MAX_TEXT = 8000;
const MAX_MARKS = 20000;

const fileOf = (dataRoot) => path.join(dataRoot, 'annotations', 'curius.json');

/** Whether a page can be on Curius: an http(s) address that is not this machine's. */
function syncable(url) {
  try {
    const at = new URL(String(url || ''));
    if (at.protocol !== 'https:' && at.protocol !== 'http:') return false;
    return !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(at.hostname) && !at.hostname.endsWith('.local');
  } catch { return false; }
}

/** The words of a mark Curius can hold: a highlight's ({ quote: { exact } }); '' for a box or anything else. */
const textOf = (mark) => (mark && mark.quote && typeof mark.quote.exact === 'string' && !mark.box ? mark.quote.exact.slice(0, MAX_TEXT) : '');

/** A mark's note as a Curius comment: the note, or '' when it asks @bart (that is said to Bart, not to Curius). */
const commentOf = (mark) => {
  const note = mark && typeof mark.note === 'string' ? mark.note.trim() : '';
  return /^@(?:bart|create)(\s|$)/i.test(note) ? '' : note.slice(0, MAX_TEXT);
};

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
function createCurius({ fetch, cookie, dataRoot, signIn = null, pageWords = async () => '', off = async () => false, past = async () => [], onChange = () => {}, log = () => {}, now = () => new Date().toISOString() }) {
  let held = null; // the file's contents, once read
  let turn = Promise.resolve();
  let busy = 0, problem = '', connecting = false;

  async function read() {
    if (held) return held;
    let value = null;
    try { value = JSON.parse(fs.readFileSync(fileOf(await dataRoot()), 'utf8')); } catch { value = null; }
    held = { connected: !!(value && value.connected), past: value && (value.past === 'all' || value.past === 'none') ? value.past : null, since: value && typeof value.since === 'string' ? value.since : null, user: (value && value.user && typeof value.user === 'object') ? value.user : null, marks: (value && value.marks && typeof value.marks === 'object' && !Array.isArray(value.marks)) ? value.marks : {} };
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
  async function send(url, mark, title) {
    const text = textOf(mark), comment = commentOf(mark);
    const was = held.marks[mark.id] || null;
    if (!text || (was && was.local)) return;
    // made before connecting, and the person said to leave those: it stays here
    if (!was && held.past === 'none' && held.since && typeof mark.at === 'string' && mark.at < held.since) { held.marks[mark.id] = { url, local: true }; await write(); return; }
    if (was && sameText(was.text, text) && (was.comment || '') === comment) return;
    let link = null;
    if (!was || !sameText(was.text, text)) {
      link = await linkFor(url, title, { around: `${(mark.quote && mark.quote.prefix) || ''}${text}${(mark.quote && mark.quote.suffix) || ''}` });
      if (!link) throw new Error('Curius did not save the page.');
      if (was && !sameText(was.text, text)) await call('DELETE', `/api/links/${link.id}/highlights`, { highlightText: was.text }).catch(() => null); // its words changed
      if (!highlightIn(link, text)) await step('Sending the highlight to Curius', () => call('POST', `/api/links/${link.id}/highlights`, { highlight: highlightOf(mark) }));
      held.marks[mark.id] = { url, linkId: link.id, text, comment: '' };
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

  const ready = async (url) => { await read(); return held.connected && !!held.past && syncable(url); };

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
      if (!(await ready(url)) || !textOf(mark)) return;
      if (!held.marks[mark.id] && await off(url)) { held.marks[mark.id] = { url, local: true }; await write(); return; } // made while the page is off: stays here
      if (await off(url)) return;
      await send(url, mark, title);
    });
  }

  /** A highlight removed here: removed there too, when it was there. */
  function markRemoved(url, markId) {
    return inTurn(async () => {
      await read();
      const was = held.marks[markId];
      if (!was) return;
      delete held.marks[markId];
      await write();
      if (was.local || !held.connected || !was.text || await off(url)) return;
      await call('DELETE', `/api/links/${was.linkId}/highlights`, { highlightText: was.text });
    });
  }

  /** A page opened with these marks: the ones Curius has not been sent go there now (those from before it was connected). */
  function seen(url, marks, title = '') {
    const list = (Array.isArray(marks) ? marks : []).filter((m) => m && typeof m.id === 'string' && textOf(m));
    if (!list.length) return Promise.resolve();
    return inTurn(async () => {
      if (!(await ready(url))) return;
      const todo = list.filter((m) => { const was = held.marks[m.id]; return !was || (!was.local && (!sameText(was.text, textOf(m)) || (was.comment || '') !== commentOf(m))); });
      if (!todo.length || await off(url)) return;
      for (const mark of todo) await send(url, mark, title);
    });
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
    if (!held.connected || held.past !== 'all') return;
    let pages = [];
    try { pages = await past(); } catch { pages = []; }
    for (const page of Array.isArray(pages) ? pages : []) if (page && page.url) void seen(page.url, page.marks, page.title || '');
  }

  /** Disconnect: nothing more goes to Curius. What is there stays there; the Stage stays signed in to the site. */
  async function disconnect() {
    await read();
    held.connected = false; held.past = null; held.since = null; problem = '';
    await write();
    changed();
    return statusNow();
  }

  return { status, connect, disconnect, choosePast, sweep, markChanged, markRemoved, seen, idle: () => turn };
}

module.exports = { createCurius, syncable, textOf, commentOf, highlightOf, linkOf, highlightIn, userOf, ORIGIN, COOKIE };
