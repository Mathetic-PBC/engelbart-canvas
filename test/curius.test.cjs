'use strict';
// Curius (src/main/curius/curius.cjs) against a stand-in for its server that answers as its extension's calls expect.
// 2026-12-08: Curius moved to tRPC (its extension 0.3.16 calls no /api/ route). The stand-in answers as curius.app was seen
// to answer that day without a sign-in: `/trpc/<procedure>?batch=1`, a query's input in `input={"0":…}`, a mutation's as
// the body {"0":…}, every answer a list [{ result: { data } }] or [{ error: { message, data: { code, httpStatus } } }], and
// a plain { error: 'Too many requests' } with 429 when asked too fast.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCurius, networkOf, followingOf, syncable, commentOf, textOf, paperMarks, bareNote, pageKey } = require('../src/main/curius/curius.cjs');
const settings = require('../src/main/store/annotation-settings.cjs');

const ME = { id: 7, name: 'Ada L', handle: 'ada' };
const QUERIES = new Set(['user.me', 'user.following', 'bookmark.getByUrl', 'highlight.networkByUrl']);

function server() {
  const links = new Map(); // a page's address without its #… → { id, url, title, snippet, fullText, highlights, notes }
  const networks = new Map(); // the same → what highlight.networkByUrl answers for it
  const state = { following: [{ id: 8, name: 'Bo K', handle: 'bo' }], busy: 0, accepted: 'token' }; // `busy`: how many calls are answered 429 first; `accepted`: the sign-in it takes
  const calls = [];
  let nextLink = 1, nextHighlight = 100, nextComment = 500;
  const keyOf = (url) => String(url).split('#')[0];
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body });
  const fail = (status, code, message = code) => reply(status, [{ error: { message, code: -32000, data: { code, httpStatus: status } } }]);
  const owner = (userId) => (userId === ME.id ? ME : { id: userId, name: `User ${userId}`, handle: `u${userId}` });
  const linkById = (id) => [...links.values()].find((l) => l.id === id) || null;
  const commentById = (id) => {
    for (const link of links.values()) {
      const note = link.notes.find((n) => n.id === id);
      if (note) return { list: link.notes, row: note };
      for (const h of link.highlights) { const row = h.comments.find((c) => c.id === id); if (row) return { list: h.comments, row }; }
    }
    return null;
  };
  // bookmark.getByUrl's answer, as the extension's background reads it (`Ga`): null when the person has not saved the page
  const view = (link) => (link ? {
    bookmark: { id: link.id + 1000, updatedAt: '2026-12-08T00:00:00.000Z', isFavorite: false, isToRead: false, tags: [] },
    link: { id: link.id, url: link.url, title: link.title },
    owner: ME,
    highlights: link.highlights.map((h) => ({ ...h, comments: h.comments.map((c) => ({ ...c, user: owner(c.userId), mentionedUsers: [] })), user: owner(h.userId), mentions: [] })),
    notes: link.notes.map((n) => ({ ...n, user: owner(n.userId), mentionedUsers: [] })),
    mentions: [],
  } : null);
  const BAD = (why) => { throw [400, 'BAD_REQUEST', why]; };
  const procedures = {
    'user.me': () => ME,
    // its userId is text (2026-12-11, seen live: a number is refused "Invalid input: expected string, received number")
    'user.following': ({ userId }) => { if (typeof userId !== 'string') BAD('Invalid input: expected string, received number'); if (userId !== String(ME.id)) BAD('userId'); if (!state.following) throw [500, 'INTERNAL_SERVER_ERROR']; return state.following; },
    'bookmark.getByUrl': ({ url }) => view(links.get(keyOf(url))),
    'bookmark.create': ({ url, title, snippet, fullText }) => {
      if (!url || !title || typeof snippet !== 'string' || typeof fullText !== 'string') BAD('a link needs its url, title, snippet and fullText');
      const key = keyOf(url);
      if (!links.has(key)) links.set(key, { id: nextLink++, url: key, title, snippet, fullText, highlights: [], notes: [] });
      return { id: links.get(key).id + 1000, linkId: links.get(key).id };
    },
    // its answer carries an id that is not the highlight's: the client must find the highlight by its words
    'highlight.saveSnippet': ({ url, text, rawText, contextBefore, contextAfter }) => {
      const link = links.get(keyOf(url));
      if (!link) throw [404, 'NOT_FOUND'];
      if (typeof text !== 'string' || !text || typeof rawText !== 'string') BAD('text');
      link.highlights.push({ id: nextHighlight++, linkId: link.id, userId: ME.id, text, rawText, contextBefore, contextAfter, position: null, comments: [] });
      return { id: link.id };
    },
    'highlight.delete': ({ id }) => { for (const link of links.values()) link.highlights = link.highlights.filter((h) => h.id !== id); return null; },
    'comment.upsertForHighlight': ({ highlightId, text, mentionedUserIds }) => {
      if (!Array.isArray(mentionedUserIds) || typeof text !== 'string' || !text.trim()) BAD('text');
      const h = [...links.values()].flatMap((l) => l.highlights).find((x) => x.id === highlightId);
      if (!h) throw [404, 'NOT_FOUND'];
      const own = h.comments.find((c) => c.userId === ME.id && c.parentId === null);
      if (own) own.text = text; else h.comments.push({ id: nextComment++, text, parentId: null, userId: ME.id, createdAt: '2026-12-08T00:00:00.000Z' });
      return null;
    },
    'comment.createPage': ({ linkId, text, mentionedUserIds }) => {
      const link = linkById(linkId);
      if (!link) throw [404, 'NOT_FOUND'];
      if (!Array.isArray(mentionedUserIds) || typeof text !== 'string' || !text.trim()) BAD('text');
      link.notes.push({ id: nextComment++, linkId, text, parentId: null, userId: ME.id, createdAt: '2026-12-08T00:00:00.000Z' });
      return null;
    },
    'comment.update': ({ id, text, mentionedUserIds }) => {
      const found = commentById(id);
      if (!found) throw [404, 'NOT_FOUND'];
      if (!Array.isArray(mentionedUserIds) || typeof text !== 'string' || !text.trim()) BAD('text');
      found.row.text = text;
      return null;
    },
    'comment.delete': ({ id }) => { const found = commentById(id); if (!found) throw [404, 'NOT_FOUND']; found.list.splice(found.list.indexOf(found.row), 1); return null; },
    'highlight.networkByUrl': ({ url, requestedUserIds }) => { if (!Array.isArray(requestedUserIds)) BAD('requestedUserIds'); return networks.get(keyOf(url)) || { users: [], highlights: [], notes: [], pageMentions: [], requestedUserIds: [] }; },
  };
  const fetch = async (address, init) => {
    const at = new URL(address);
    const name = at.pathname.replace(/^\/trpc\//, '');
    const raw = init.method === 'GET' ? at.searchParams.get('input') : init.body;
    const input = raw ? JSON.parse(raw)['0'] : undefined;
    calls.push({ method: init.method, name, input, path: at.pathname, batch: at.searchParams.get('batch'), auth: init.headers.authorization });
    if (!at.pathname.startsWith('/trpc/') || at.searchParams.get('batch') !== '1') return reply(404, { error: `Not found: ${at.pathname}` });
    if (state.busy > 0) { state.busy -= 1; return reply(429, { error: 'Too many requests' }); }
    if (init.headers.authorization !== `Bearer ${state.accepted}`) return fail(401, 'UNAUTHORIZED');
    if (!procedures[name]) return fail(404, 'NOT_FOUND', `No procedure found on path "${name}"`);
    if ((init.method === 'GET') !== QUERIES.has(name)) return fail(405, 'METHOD_NOT_SUPPORTED');
    try {
      const data = procedures[name](input || {});
      return reply(200, [{ result: { data: data === undefined ? null : data } }]);
    } catch (thrown) {
      if (Array.isArray(thrown)) return fail(thrown[0], thrown[1], thrown[2]);
      throw thrown;
    }
  };
  // what a page holds there: each highlight's [words, the person's comment on it]; the notes on the page, oldest first
  const marks = (url) => ((links.get(keyOf(url)) || { highlights: [] }).highlights.map((h) => [h.text, (h.comments.find((c) => c.parentId === null) || { text: null }).text]));
  const notes = (url) => ((links.get(keyOf(url)) || { notes: [] }).notes.map((n) => n.text));
  const named = (name) => calls.filter((c) => c.name === name);
  return { fetch, links, networks, calls, state, marks, notes, named };
}

function make({ token = 'token', off = async () => false, past = async () => [], signIn = null, forget = null, chrome = null, clock = () => 0, logs = [], website = null, pickFolder = null, now = () => '2026-11-11T12:00:00.000Z', dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-')), srv = server() } = {}) {
  const state = { token }, waits = [];
  // `chrome` (2026-12-11): Chrome's sign-ins as ./chrome-signin.cjs gives them, best first; a function, so a test can change
  // them or throw as a refused Keychain does. What is kept is written as the Stage's sign-in.
  const browser = chrome ? { fromBrowser: async () => chrome(state), keep: async (entry) => { (state.kept || (state.kept = [])).push(entry.token); state.token = entry.token; } } : {};
  const curius = createCurius({ fetch: srv.fetch, cookie: async () => state.token, signIn: signIn && ((options) => signIn(state, options)), forget: forget && (() => forget(state)), ...browser, clock, website, pickFolder, log: (line) => logs.push(line), dataRoot: async () => dataRoot, off, past, now, wait: async (ms) => { waits.push(ms); } });
  // most tests have already answered the popup: everything from before goes too
  const connect = async (which = 'all') => { await curius.connect(); if (which) await curius.choosePast(which); await curius.idle(); return curius.status(); };
  return { curius, srv, dataRoot, state, connect, waits };
}
const mark = (id, exact, note = '') => ({ id, quote: { exact, prefix: 'before ', suffix: ' after' }, note });
const spot = (id, note) => ({ id, spot: { x: 10, y: 20, vw: 1000 }, note, at: '2026-11-12T08:00:00.000Z' });
const URL1 = 'https://example.com/essay';
const stored = (dataRoot) => JSON.parse(fs.readFileSync(path.join(dataRoot, 'annotations', 'curius.json'), 'utf8'));

test('what can go to Curius', () => {
  assert.equal(syncable('https://example.com/a'), true);
  for (const url of ['file:///Users/x/a.html', 'http://127.0.0.1:3000/', 'http://localhost/', 'engelbart://app/x', '']) assert.equal(syncable(url), false, url);
  assert.equal(textOf({ id: 'b', box: { x: 0 }, quote: { exact: 'x' } }), '', 'a box is a picture');
  assert.equal(commentOf({ note: '@bart why?' }), '', 'a question to Bart is not a comment');
  assert.equal(commentOf({ note: 'my thought\n\n@bart why?' }), 'my thought', 'the words before a question are (2026-11-15: a note asks from anywhere in it)');
  assert.equal(commentOf({ note: ' my thought ' }), 'my thought');
  // Curius keeps a page by its address without the #… (2026-12-08: six anchors of one page were six pages here)
  assert.equal(pageKey('https://gwern.net/doc#fnref5'), 'https://gwern.net/doc');
  assert.equal(pageKey('https://example.com/a?b=1#:~:text=x'), 'https://example.com/a?b=1');
  assert.equal(pageKey('https://example.com/a'), 'https://example.com/a', 'otherwise the address as it is');
});

test('the calls are Curius\'s tRPC procedures as its extension (0.3.16) makes them: batched, the sign-in as a bearer, nothing under /api/', async () => {
  const { curius, srv, connect } = make();
  await connect();
  await curius.markChanged(`${URL1}#part-2`, mark('m1', 'some words', 'a thought'), 'Essay');
  assert.deepEqual(srv.calls.map((c) => `${c.method} ${c.name}`), [
    'GET user.me',
    'GET bookmark.getByUrl', 'POST bookmark.create', 'GET bookmark.getByUrl', // the page saved first
    'POST highlight.saveSnippet', 'GET bookmark.getByUrl', // the highlight, then its id read back by its words
    'POST comment.upsertForHighlight',
  ]);
  assert.ok(srv.calls.every((c) => c.batch === '1' && c.auth === 'Bearer token' && c.path.startsWith('/trpc/')));
  assert.deepEqual(srv.named('highlight.saveSnippet')[0].input, { url: URL1, text: 'some words', rawText: 'some words', contextBefore: 'before ', contextAfter: ' after' }, 'the address without its #…');
  assert.deepEqual(srv.named('comment.upsertForHighlight')[0].input, { highlightId: 100, text: 'a thought', mentionedUserIds: [] });
  assert.equal(srv.named('user.me')[0].input, undefined);
  assert.equal((await curius.status()).error, '');
});

test('nothing goes before it is connected; connect reads the account from the session sign-in', async () => {
  const { curius, srv } = make();
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.calls.length, 0);
  const status = await curius.connect();
  assert.equal(status.connected, true);
  assert.equal(status.name, 'Ada L');
  assert.equal(status.userLink, 'ada', 'the handle is the person\'s address there');
  assert.equal(status.choose, true, 'the popup is owed');
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.links.size, 0, 'nothing goes until the popup is answered');
});

test('the popup: retrospectively sends every saved page\'s highlights now; skip sends only what is made from then on', async () => {
  const old = { ...mark('old', 'from before', 'old note'), at: '2026-10-01T00:00:00.000Z' };
  const all = make({ past: async () => [{ url: URL1, title: 'Essay', marks: [old] }] });
  assert.equal((await all.connect('all')).choose, false);
  assert.deepEqual(all.srv.marks(URL1), [['from before', 'old note']]);
  const none = make({ past: async () => [{ url: URL1, title: 'Essay', marks: [old] }] });
  await none.connect('none');
  await none.curius.seen(URL1, [old], 'Essay');
  assert.equal(none.srv.links.size, 0, 'skipped: what was made before stays here');
  await none.curius.markChanged(URL1, { ...mark('new', 'made after'), at: '2026-11-11T12:00:01.000Z' }, 'Essay');
  assert.deepEqual(none.srv.marks(URL1), [['made after', null]]);
  assert.equal((await none.curius.disconnect()).choose, false);
  assert.equal((await none.curius.connect()).choose, true, 'asked again on connecting again');
});

test('a highlight saves the page and adds the highlight; its note becomes the comment; removed here, removed there by its id', async () => {
  const { curius, srv, dataRoot, connect } = make();
  await connect();
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  const link = srv.links.get(URL1);
  assert.equal(link.title, 'Essay');
  assert.deepEqual(link.highlights.map((h) => [h.text, h.contextBefore, h.contextAfter]), [['some words', 'before ', ' after']]);
  assert.equal(stored(dataRoot).marks.m1.highlightId, 100, 'the id Curius gave it is kept (its answer to the save named another id)');
  const before = srv.calls.length;
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.calls.length, before, 'sent once');
  await curius.markChanged(URL1, mark('m1', 'some words', 'a thought'), 'Essay');
  assert.deepEqual(srv.marks(URL1), [['some words', 'a thought']]);
  await curius.markChanged(URL1, mark('m1', 'some words', '@bart explain'), 'Essay');
  assert.deepEqual(srv.marks(URL1), [['some words', null]], 'a note turned into a question to Bart is no longer its comment (deleted: Curius takes no empty comment)');
  assert.equal((await curius.status()).error, '');
  assert.equal((await curius.status()).sent, 1);
  // one made in Chrome with other words stays
  link.highlights.push({ id: 1, linkId: link.id, userId: 7, text: 'made in Chrome', rawText: 'made in Chrome', comments: [] });
  await curius.markRemoved(URL1, 'm1');
  assert.deepEqual(srv.marks(URL1), [['made in Chrome', null]]);
  assert.deepEqual(srv.named('highlight.delete').map((c) => c.input), [{ id: 100 }]);
  assert.equal(stored(dataRoot).marks.m1, undefined);
  assert.ok(!fs.readFileSync(path.join(dataRoot, 'annotations', 'curius.json'), 'utf8').includes('token'), 'the sign-in is never written');
});

test('a highlight whose words change: the old one removed there, the new one added', async () => {
  const { curius, srv, connect } = make();
  await connect();
  await curius.markChanged(URL1, mark('m1', 'some words', 'kept note'), 'Essay');
  await curius.markChanged(URL1, mark('m1', 'some more words', 'kept note'), 'Essay');
  assert.deepEqual(srv.marks(URL1), [['some more words', 'kept note']]);
});

test('a page switched off: its new highlights stay here, also after it is switched on; marks from before connecting go when the page is opened', async () => {
  let off = true;
  const { curius, srv, connect } = make({ off: async () => off });
  await connect();
  await curius.markChanged(URL1, mark('m1', 'kept here'), 'Essay');
  assert.equal(srv.links.size, 0);
  off = false;
  await curius.seen(URL1, [mark('m1', 'kept here'), mark('old', 'from before', 'old note')], 'Essay');
  assert.deepEqual(srv.marks(URL1), [['from before', 'old note']]);
});

test('signed out (no sign-in here, or Curius refuses it): said in the status, nothing thrown; pdfs and local pages never go', async () => {
  const { curius, srv, state, connect } = make();
  await connect();
  state.token = '';
  await curius.markChanged(URL1, mark('m1', 'words'), 'Essay');
  assert.match((await curius.status()).error, /Sign in to Curius again/);
  state.token = 'expired';
  await curius.markChanged(URL1, mark('m0', 'other words'), 'Essay');
  assert.match((await curius.status()).error, /Sign in to Curius again/, 'tRPC\'s UNAUTHORIZED');
  state.token = 'token';
  const before = srv.calls.length;
  await curius.markChanged('file:///Users/x/page.html', mark('m2', 'words'), 'Local');
  assert.equal(srv.calls.length, before);
  await curius.disconnect();
  await curius.markChanged(URL1, mark('m3', 'more'), 'Essay');
  assert.equal(srv.calls.length, before, 'disconnected: nothing more goes');
});

test('a sign-in Curius refuses: not sent again, the status asks for a new one, Connect lets it go and signs in, and what waited goes (2026-12-11)', async () => {
  // Hudson's Stage held the jwt of 2026-11-12. After Curius's move every call with it was answered UNAUTHORIZED (Chrome's
  // extension had been given a new one), and nothing went from 2026-12-07 on: Connect opened no sign-in while a cookie was
  // there, and the sign-in window took that same cookie for "signed in".
  const pages = [];
  const opened = [], forgotten = [];
  const signIn = async (jar, { signedInNow }) => { opened.push(await signedInNow()); jar.token = 'fresh'; opened.push(await signedInNow()); return { status: 'signed-in' }; };
  const forget = async (jar) => { forgotten.push(jar.token); jar.token = ''; };
  const { curius, srv, connect } = make({ past: async () => pages, signIn, forget });
  await connect();
  assert.equal((await curius.status()).signedOut, false);
  srv.state.accepted = 'fresh'; // the old sign-in is refused from now on
  pages.push({ url: URL1, title: 'Essay', marks: [mark('a', 'first words', 'a thought')] });
  await curius.markChanged(URL1, mark('a', 'first words', 'a thought'), 'Essay');
  let now = await curius.status();
  assert.equal(now.connected, true, 'still connected: what is made here waits');
  assert.equal(now.signedOut, true, 'the status says the sign-in is gone');
  assert.match(now.error, /Sign in to Curius again/);
  const refusedCalls = srv.calls.length;
  await curius.markChanged(URL1, mark('b', 'second words'), 'Essay');
  assert.equal(srv.calls.length, refusedCalls, 'a refused sign-in is not sent again');
  pages[0].marks.push(mark('b', 'second words'));
  assert.deepEqual(srv.marks(URL1), []);
  await curius.connect();
  await curius.idle();
  assert.deepEqual(forgotten, ['token'], 'the refused cookie is let go, so the site asks for a sign-in');
  assert.deepEqual(opened, [false, true], 'the sign-in is done only once there is a sign-in other than the refused one');
  now = await curius.status();
  assert.equal(now.connected, true);
  assert.equal(now.signedOut, false);
  assert.equal(now.error, '');
  assert.equal(now.choose, false, 'what to do with the ones from before is not asked again');
  assert.deepEqual(srv.marks(URL1), [['first words', 'a thought'], ['second words', null]], 'what waited went, without the page being opened');
  assert.ok(srv.calls.slice(refusedCalls).every((c) => c.auth === 'Bearer fresh'));
});

test('a refused sign-in that cannot be let go: the sign-in window still waits for a new one', async () => {
  const seenBefore = [];
  const signIn = async (jar, { signedInNow }) => { seenBefore.push(await signedInNow()); jar.token = 'fresh'; return { status: 'signed-in' }; };
  const { curius, srv, connect } = make({ signIn });
  await connect();
  srv.state.accepted = 'fresh';
  await curius.markChanged(URL1, mark('a', 'words'), 'Essay');
  await curius.connect();
  assert.deepEqual(seenBefore, [false], 'the refused cookie, still there, is not "signed in"');
  assert.equal((await curius.status()).signedOut, false);
});

test('a new sign-in made in a Stage tab is taken up at once, and what waited goes', async () => {
  const made = (id, words) => ({ ...mark(id, words), at: '2026-12-11T19:40:00.000Z' });
  const pages = [{ url: URL1, title: 'Essay', marks: [mark('a', 'from before')] }];
  const { curius, srv, state, connect } = make({ past: async () => pages });
  await connect('all');
  srv.state.accepted = 'fresh';
  pages[0].marks.push(made('n', 'new words'));
  await curius.markChanged(URL1, made('n', 'new words'), 'Essay');
  assert.equal((await curius.status()).signedOut, true);
  state.token = 'fresh'; // signed in to curius.app on the Stage
  pages[0].marks.push(made('c', 'third words'));
  await curius.markChanged(URL1, made('c', 'third words'), 'Essay');
  await curius.idle();
  assert.equal((await curius.status()).signedOut, false);
  assert.deepEqual(srv.marks(URL1).map(([words]) => words).sort(), ['from before', 'new words', 'third words'], 'the one that waited went, without the page being opened');
});

test('Chrome\'s sign-in (2026-12-11): Connect with none here, or a refused one, takes the first of Chrome\'s Curius takes, keeps it, and opens no window', async () => {
  const opened = [];
  const signIn = async () => { opened.push(true); return { status: 'closed' }; };
  const looked = [];
  const chrome = () => { looked.push(true); return [{ token: 'old-there', hostOnly: true }, { token: 'fresh', hostOnly: false, profile: 'Default' }]; };
  const srv = server();
  srv.state.accepted = 'fresh';
  const seen = [];
  const { curius, state } = make({ token: '', signIn, chrome: (jar) => { seen.push(curius.status()); return chrome(jar); }, srv });
  const now = await curius.connect();
  assert.equal((await seen[0]).reading, true, 'while Chrome\'s is read, the status says so');
  assert.equal(now.reading, false);
  assert.equal(now.connected, true);
  assert.equal(now.name, 'Ada L');
  assert.deepEqual(opened, [], 'no sign-in window: Chrome\'s was taken');
  assert.deepEqual(state.kept, ['fresh'], 'the one Curius took is kept as the Stage\'s; the refused one is not');
  assert.deepEqual(srv.named('user.me').map((c) => c.auth), ['Bearer old-there', 'Bearer fresh'], 'each of Chrome\'s tried in turn, best first');
  assert.equal(looked.length, 1);
  assert.equal(now.browser, true, 'on unless switched off');
  assert.equal(now.browserName, 'Chrome');
});

test('Chrome\'s sign-in refused too, or switched off: the sign-in window opens as before, the refused one let go first', async () => {
  const opened = [], forgotten = [];
  const signIn = async (jar) => { opened.push(true); jar.token = 'fresh'; return { status: 'signed-in' }; };
  const forget = async (jar) => { forgotten.push(jar.token); jar.token = ''; };
  const { curius, srv, state, connect } = make({ signIn, forget, chrome: () => [{ token: 'also-old', hostOnly: true }] });
  await connect();
  srv.state.accepted = 'fresh';
  await curius.markChanged(URL1, mark('a', 'words'), 'Essay');
  await curius.idle();
  await curius.connect();
  assert.deepEqual(opened, [true], 'Chrome\'s refused: the window');
  assert.deepEqual(forgotten, ['token']);
  assert.equal(state.kept, undefined, 'nothing of Chrome\'s kept');
  assert.equal((await curius.status()).signedOut, false);

  const off = make({ token: '', signIn: async (jar) => { jar.token = 'token'; return { status: 'signed-in' }; }, chrome: () => { throw new Error('not to be read'); } });
  await off.curius.connect();
  await off.curius.setOptions({ browser: false });
  assert.equal((await off.curius.status()).browser, false);
  await off.curius.disconnect();
  off.state.token = '';
  await off.curius.connect();
  assert.equal((await off.curius.status()).connected, true, 'switched off, Chrome is not read: the window signs in');
});

test('connected, the sign-in here refused: Chrome\'s is taken by itself, what waited goes, and Chrome is not read again for ten minutes', async () => {
  let at = 0, reads = 0, there = [{ token: 'token', hostOnly: true }];
  const pages = [{ url: URL1, title: 'Essay', marks: [mark('a', 'from before')] }];
  const { curius, srv, state, connect } = make({ past: async () => pages, chrome: () => { reads += 1; return there; }, clock: () => at });
  await connect('all');
  assert.equal(reads, 0, 'the Stage\'s sign-in works: Chrome is not read');
  srv.state.accepted = 'fresh';
  const made = { ...mark('n', 'new words'), at: '2026-12-11T19:40:00.000Z' };
  pages[0].marks.push(made);
  await curius.markChanged(URL1, made, 'Essay');
  await curius.idle();
  assert.equal(reads, 1, 'refused: Chrome looked at once');
  assert.equal((await curius.status()).signedOut, true, 'Chrome has only the same old one');
  assert.equal(srv.calls.filter((c) => c.auth === 'Bearer token' && c.name === 'user.me').length, 1, 'the refused one, Chrome\'s too, is not sent again');
  at = 5 * 60 * 1000;
  there = [{ token: 'fresh', hostOnly: true }];
  await curius.markChanged(URL1, made, 'Essay');
  await curius.idle();
  assert.equal(reads, 1, 'not again within ten minutes');
  at = 11 * 60 * 1000;
  const third = { ...mark('c', 'third words'), at: '2026-12-11T19:41:00.000Z' };
  pages[0].marks.push(third);
  await curius.markChanged(URL1, third, 'Essay');
  await curius.idle();
  assert.equal(reads, 2);
  assert.deepEqual(state.kept, ['fresh']);
  assert.equal((await curius.status()).signedOut, false);
  assert.deepEqual(srv.marks(URL1).map(([words]) => words).sort(), ['from before', 'new words', 'third words'], 'what waited went');
});

test('Chrome\'s Keychain key refused: said in the log, not asked again by itself, asked again on Connect', async () => {
  let asks = 0, at = 0;
  const logs = [];
  const chrome = () => { asks += 1; throw Object.assign(new Error('Keychain access was denied'), { denied: true }); };
  const { curius, srv, connect } = make({ chrome, clock: () => at, logs, signIn: async () => ({ status: 'closed' }) });
  await connect();
  srv.state.accepted = 'fresh';
  await curius.markChanged(URL1, mark('a', 'words'), 'Essay');
  await curius.idle();
  assert.equal(asks, 1);
  at = 60 * 60 * 1000;
  await curius.markChanged(URL1, mark('b', 'more words'), 'Essay');
  await curius.idle();
  assert.equal(asks, 1, 'refused once: not asked again by itself');
  assert.ok(logs.some((line) => /Chrome's sign-in could not be read \(its Keychain key was refused\)/.test(line)));
  assert.ok(logs.every((line) => !/fresh|token/.test(line)), 'no sign-in in the log');
  await curius.connect();
  assert.equal(asks, 2, 'Connect asks again');
});

test('a highlight goes with the page\'s own words when the page gave them (2026-12-11), so Curius\'s extension finds it in Chrome', async () => {
  const { curius, srv, connect } = make();
  await connect();
  const curiusForm = { rawText: 'it can be learned.\n    It is not fixed', contextBefore: 'about taste is that ', contextAfter: ' at birth, and the people' };
  await curius.markChanged(URL1, { ...mark('a', 'it can be learned. It is not fixed', 'a thought'), curius: curiusForm }, 'Essay');
  await curius.idle();
  const sent = srv.named('highlight.saveSnippet').map((c) => c.input);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'it can be learned. It is not fixed', 'the words read, spaced');
  assert.equal(sent[0].rawText, curiusForm.rawText, 'the page\'s own text, its line break kept');
  assert.equal(sent[0].contextBefore, curiusForm.contextBefore);
  assert.equal(sent[0].contextAfter, curiusForm.contextAfter);
  assert.deepEqual(srv.marks(URL1), [['it can be learned. It is not fixed', 'a thought']]);
});

test('sent before with spaced words the extension cannot find: made again with the page\'s words, its note with it; one it can find is left', async () => {
  const pages = [];
  const { curius, srv, connect } = make({ past: async () => pages });
  await connect();
  const wrapped = mark('a', 'it can be learned. It is not fixed', 'a thought'), plain = mark('b', 'plain words here', '');
  await curius.markChanged(URL1, wrapped, 'Essay');
  await curius.markChanged(URL1, plain, 'Essay');
  await curius.idle();
  const firstIds = srv.links.get(pageKey(URL1)).highlights.map((h) => h.id);
  const before = srv.calls.length;
  // the page opened again: it worked out each one's form (page-preload curiusForm) and they were kept on the marks
  const formed = { ...wrapped, curius: { rawText: 'it can be learned.\n    It is not fixed', contextBefore: 'x'.repeat(16), contextAfter: 'y'.repeat(16) } };
  const same = { ...plain, curius: { rawText: 'plain words here', contextBefore: 'z'.repeat(16), contextAfter: 'w'.repeat(16) } };
  await curius.seen(URL1, [formed, same], 'Essay');
  await curius.idle();
  const after = srv.calls.slice(before);
  assert.equal(after.filter((c) => c.name === 'highlight.delete').length, 1, 'only the one the extension could not find goes again');
  assert.deepEqual(after.filter((c) => c.name === 'highlight.saveSnippet').map((c) => c.input.rawText), ['it can be learned.\n    It is not fixed']);
  const there = srv.links.get(pageKey(URL1)).highlights;
  assert.deepEqual(there.map((h) => [h.rawText, (h.comments[0] || {}).text || null]).sort(), [['it can be learned.\n    It is not fixed', 'a thought'], ['plain words here', null]], 'the note went with it again');
  assert.ok(there.some((h) => h.id === firstIds[1]), 'the one it could find is the same one');
  // and once made again, never again
  const settled = srv.calls.length;
  await curius.seen(URL1, [formed, same], 'Essay');
  await curius.markChanged(URL1, formed, 'Essay');
  await curius.idle();
  assert.equal(srv.calls.filter((c, i) => i >= settled && /highlight\.(delete|saveSnippet)/.test(c.name)).length, 0);
});

test('⌘S saves a web page to Curius too (2026-12-11): while connected, writing on and the switch on; never a page switched off', async () => {
  const URL2 = 'https://example.com/another';
  let offPages = new Set();
  const { curius, srv, connect } = make({ off: async (url) => offPages.has(url) });
  await curius.saved(URL1, 'Essay');
  await curius.idle();
  assert.equal(srv.named('bookmark.create').length, 0, 'not connected: nothing');
  await connect('none');
  assert.equal((await curius.status()).saves, true, 'on unless switched off');
  await curius.saved(URL1, 'Essay');
  await curius.idle();
  assert.deepEqual(srv.named('bookmark.create').map((c) => [c.input.url, c.input.title]), [[pageKey(URL1), 'Essay']]);
  await curius.saved(URL1, 'Essay');
  await curius.idle();
  assert.equal(srv.named('bookmark.create').length, 1, 'there already: not saved twice');
  await curius.setOptions({ saves: false });
  assert.equal((await curius.status()).saves, false);
  await curius.saved(URL2, 'Another');
  offPages = new Set([URL2]);
  await curius.setOptions({ saves: true });
  await curius.saved(URL2, 'Another');
  await curius.saved('file:///Users/x/a.html', 'Local');
  await curius.idle();
  assert.equal(srv.named('bookmark.create').length, 1, 'switched off, a page switched off, a local file: none went');
});

test('the website (2026-12-11): off until switched on; on asks for its folder once; what is saved to Curius from then on is listed there, nothing from before', async () => {
  const added = [], picks = [];
  let clockIso = '2026-12-11T10:00:00.000Z';
  const website = { check: async (folder) => { if (folder !== '/Users/x/site.github.io') throw new Error('site is not a git repository.'); return { name: 'site.github.io' }; }, add: async (entry) => { added.push(entry); return { added: true }; } };
  let folder = '/Users/x/site.github.io';
  const pickFolder = async () => { picks.push(true); return folder; };
  const { curius, srv, connect } = make({ website, pickFolder, now: () => clockIso });
  await connect('all');
  let now = await curius.status();
  assert.deepEqual([now.site, now.siteable, now.siteName], [false, true, ''], 'off at first');
  const before = { ...mark('a', 'made before'), at: '2026-12-11T09:00:00.000Z' };
  // switched on: its folder asked for and checked
  now = await curius.setOptions({ site: true });
  assert.deepEqual([now.site, now.siteName, picks.length], [true, 'site.github.io', 1]);
  await curius.markChanged(URL1, before, 'Essay');
  await curius.idle();
  assert.equal(srv.named('bookmark.create').length, 1, 'the page goes to Curius');
  assert.deepEqual(added, [], 'but a highlight from before the switch puts nothing on the website');
  clockIso = '2026-12-11T11:00:00.000Z';
  const URL2 = 'https://example.com/fresh';
  await curius.markChanged(URL2, { ...mark('b', 'made after'), at: '2026-12-11T10:30:00.000Z' }, 'Fresh one');
  await curius.idle();
  assert.deepEqual(added, [{ folder: '/Users/x/site.github.io', url: pageKey(URL2), title: 'Fresh one' }], 'a page saved to Curius by a highlight made now: listed');
  await curius.markChanged(URL2, { ...mark('c', 'another after'), at: '2026-12-11T10:40:00.000Z' }, 'Fresh one');
  await curius.idle();
  assert.equal(added.length, 1, 'once: the page was on Curius already');
  await curius.saved(URL1, 'Essay');
  await curius.idle();
  assert.deepEqual(added.map((e) => e.url), [pageKey(URL2), pageKey(URL1)], '⌘S lists the page saved now, on Curius before or not');
  // off: nothing; on again: no folder asked, and on only from then
  await curius.setOptions({ site: false });
  await curius.saved('https://example.com/third', 'Third');
  await curius.idle();
  assert.equal(added.length, 2);
  await curius.setOptions({ site: true });
  assert.equal(picks.length, 1, 'its folder is remembered');
  // a folder chosen again that cannot take them: said, the one before kept
  folder = '/Users/x/plain';
  now = await curius.setOptions({ chooseSite: true });
  assert.equal(picks.length, 2);
  assert.match(now.error, /not a git repository/);
  assert.equal(now.siteName, 'site.github.io');
  // what git says when it fails is in the status
  website.add = async () => { throw new Error('Permission denied (publickey).'); };
  await curius.saved('https://example.com/fourth', 'Fourth');
  await curius.idle();
  assert.match((await curius.status()).error, /Your website was not updated: Permission denied/);
});

test('the website switched on with no folder chosen (the picker closed): stays off', async () => {
  const website = { check: async () => ({ name: 'x' }), add: async () => ({ added: true }) };
  const { curius, connect } = make({ website, pickFolder: async () => '' });
  await connect('none');
  const now = await curius.setOptions({ site: true });
  assert.equal(now.site, false);
  const without = make({});
  await without.connect('none');
  assert.deepEqual([(await without.curius.status()).siteable, (await without.curius.setOptions({ site: true })).site], [false, false], 'no website here: nothing to switch on');
});

test('Curius busy (429): the call waits and is asked again; still busy after three, said in the status', async () => {
  const { curius, srv, connect, waits } = make();
  await connect();
  srv.state.busy = 2;
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.deepEqual(srv.marks(URL1), [['some words', null]]);
  assert.equal(waits.length, 2);
  assert.equal((await curius.status()).error, '');
  srv.state.busy = 3;
  await curius.markChanged(URL1, mark('m2', 'more words'), 'Essay');
  assert.match((await curius.status()).error, /busy/);
  await curius.markChanged(URL1, mark('m2', 'more words'), 'Essay');
  assert.deepEqual(srv.marks(URL1), [['some words', null], ['more words', null]], 'goes the next time');
});

test('curiusOff is kept per source beside its other settings', () => {
  const ctx = { dataRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'curius-set-')) };
  const where = { url: 'https://example.com/a' };
  assert.equal(settings.get(ctx, where).curiusOff, false);
  settings.setSectionsHidden(ctx, where, true);
  assert.equal(settings.setCuriusOff(ctx, where, true).curiusOff, true);
  assert.equal(settings.get(ctx, where).sectionsHidden, true);
  assert.equal(settings.setCuriusOff(ctx, where, false).curiusOff, false);
});

test('a page saved to Curius goes with its words: the page\'s own when a tab shows it, else the highlight and what is around it', async () => {
  const srv = server();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-'));
  const curius = createCurius({ fetch: srv.fetch, cookie: async () => 'token', dataRoot: async () => dataRoot, pageWords: async (url) => (url === URL1 ? 'The whole page, as drawn.' : '') });
  await curius.connect(); await curius.choosePast('all');
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  await curius.markChanged('https://example.com/other', mark('m2', 'other words'), '');
  await curius.idle();
  const sent = srv.named('bookmark.create').map((c) => c.input);
  assert.deepEqual(sent.map((l) => [l.url, l.title, l.snippet, l.fullText]), [[URL1, 'Essay', 'The whole page, as drawn.', 'The whole page, as drawn.'], ['https://example.com/other', 'https://example.com/other', 'before other words after', 'before other words after']]);
  assert.equal((await curius.status()).error, '');
});

// 2026-11-12: "Some of my annotations aren't getting in" and "the retrospective isn't working".
const PDF1 = 'https://arxiv.org/pdf/2401.00001';
const hl = (id, text, note = null) => ({ id, rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], y: 0.2, text, note });
const free = (id, note) => ({ id, rects: [], y: 0.4, text: '', note, pos: { x: 0.1, y: 0.4 } });

test('a pdf\'s ink as Curius is sent it: highlights with words one line each, notes with no highlight, in page order; boxes and empty marks left out', () => {
  const ink = { 2: [hl('b', 'second\npage  words', 'why'), free('n', 'a thought')], 1: [hl('a', 'first page'), { id: 'e', rects: [], text: '', note: '  ' }, { id: 'x', box: { x: 0 }, text: 'in a box' }], web: [mark('w', 'not a pdf mark')] };
  assert.deepEqual(paperMarks(ink), [{ id: 'a', quote: { exact: 'first page', prefix: '', suffix: '' }, note: '' }, { id: 'b', quote: { exact: 'second page words', prefix: '', suffix: '' }, note: 'why' }, { id: 'n', note: 'a thought' }]);
  assert.deepEqual(paperMarks(null), []);
  assert.equal(bareNote({ id: 'n', note: 'a thought' }), true);
  assert.equal(bareNote({ id: 'n', note: '@bart what is this' }), false, 'a question to an agent is not a comment');
  assert.equal(bareNote(mark('m', 'words', 'note')), false);
});

test('retrospectively takes the pdfs too: every pdf with an address has its highlights and notes sent, a note of any length whole', async () => {
  const long = 'x'.repeat(30000), passage = 'p '.repeat(6000).trim();
  const past = async () => [
    { url: URL1, title: 'Essay', marks: [mark('w1', 'web words', 'web note')] },
    { url: PDF1, title: 'A paper', whole: true, marks: paperMarks({ 1: [hl('p1', 'pdf words', long)], 3: [hl('p2', passage)] }) },
  ];
  const { srv, connect, curius } = make({ past });
  await connect('all');
  assert.ok(srv.links.get(PDF1), 'the pdf\'s address is a link there');
  assert.deepEqual(srv.marks(PDF1), [['pdf words', long], [passage, null]], 'nothing cut');
  assert.equal(srv.marks(URL1).length, 1);
  assert.equal((await curius.status()).sent, 3);
});

test('a pdf saved: new highlights go, a changed note goes, a highlight gone from the ink is removed there; a web page\'s marks at the same address are not touched', async () => {
  const { srv, connect, curius } = make();
  await connect('all');
  curius.paper(PDF1, { 1: [hl('p1', 'one'), hl('p2', 'two', 'first')] }, 'A paper');
  curius.paper(PDF1, { 1: [hl('p1', 'one'), hl('p2', 'two', 'first words')] }, 'A paper'); // saved again as the note is typed: goes once
  await curius.idle();
  assert.deepEqual(srv.marks(PDF1), [['one', null], ['two', 'first words']]);
  assert.equal(srv.named('highlight.saveSnippet').length, 2);
  await curius.markChanged(PDF1, mark('w9', 'a web mark here'), 'A paper');
  curius.paper(`${PDF1}#page=2`, { 1: [hl('p2', 'two', 'first words')] }, 'A paper'); // the same pdf at another page
  await curius.idle();
  assert.deepEqual(srv.marks(PDF1).map(([words]) => words), ['two', 'a web mark here']);
  curius.paper('file:///Users/x/a.pdf', { 1: [hl('z', 'local')] }, 'Local');
  await curius.idle();
  assert.equal(srv.links.size, 1, 'a pdf with no address on the web stays here');
});

test('notes with no passage go as one note of Engelbart\'s on the page, beside the person\'s own there; changed and removed with them', async () => {
  const { srv, connect, curius } = make();
  await connect('all');
  await curius.markChanged(URL1, mark('m1', 'words'), 'Essay');
  srv.links.get(URL1).notes.push({ id: 1, linkId: srv.links.get(URL1).id, text: 'written on Curius', parentId: null, userId: 7 });
  await curius.markChanged(URL1, spot('s1', 'a long thought'), 'Essay');
  await curius.markChanged(URL1, spot('s2', 'another'), 'Essay');
  assert.deepEqual(srv.notes(URL1), ['written on Curius', 'a long thought\n\nanother'], 'the person\'s own note is left as it is');
  assert.equal(srv.named('comment.createPage').length, 1, 'one note, edited after');
  await curius.markChanged(URL1, spot('s1', '@bart what is this page'), 'Essay'); // now a question: not a comment
  assert.deepEqual(srv.notes(URL1), ['written on Curius', 'another']);
  await curius.markRemoved(URL1, 's2');
  assert.deepEqual(srv.notes(URL1), ['written on Curius'], 'the last gone: Engelbart\'s note is deleted');
  // a pdf's free notes the same way, and a page opened with notes from before
  curius.paper(PDF1, { 2: [free('f1', 'on the pdf')] }, 'A paper');
  await curius.idle();
  assert.deepEqual(srv.notes(PDF1), ['on the pdf']);
  const other = 'https://example.com/other';
  await curius.seen(other, [spot('o1', 'kept before')], 'Other');
  assert.deepEqual(srv.notes(other), ['kept before']);
  const before = srv.calls.length;
  await curius.seen(`${other}#later`, [spot('o1', 'kept before')], 'Other');
  assert.equal(srv.calls.length, before, 'sent once, at any anchor of the page');
  // deleted on Curius by the person, then changed here: written there again
  srv.links.get(other).notes.length = 0;
  await curius.seen(other, [spot('o1', 'kept before, and more')], 'Other');
  assert.deepEqual(srv.notes(other), ['kept before, and more']);
  assert.equal((await curius.status()).error, '');
});

test('a page opened at several anchors is one page there: a note goes once (2026-12-08: gwern.net had the same note six times)', async () => {
  const { srv, connect, curius, dataRoot } = make();
  await connect('all');
  for (const anchor of ['', '#fnref1', '#fnref5', '#:~:text=x']) await curius.markChanged(`${URL1}${anchor}`, spot('s1', 'a thought'), 'Essay');
  assert.deepEqual(srv.notes(URL1), ['a thought']);
  assert.deepEqual(Object.keys(stored(dataRoot).pages), [URL1]);
});

test('kept from before the move to tRPC: anchors merged into one page, the old comment (now a note) taken as Engelbart\'s and rewritten once; an old highlight found by its words', async () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-'));
  const URL2 = 'https://example.com/second';
  const thought = 'a thought';
  // as 2026-11-11..12-07 wrote it: each anchor its own page, each taking the comment already there (its own) as the person's
  const x2 = `${thought}\n\n${thought}`, x3 = `${x2}\n\n${thought}`;
  fs.mkdirSync(path.join(dataRoot, 'annotations'), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, 'annotations', 'curius.json'), JSON.stringify({
    connected: true, past: 'all', since: null, user: { id: 99, name: 'Ada L', userLink: 'ada' }, // an id from before: read again
    marks: { m1: { url: URL1, linkId: 1, text: 'old words', comment: 'old note' } },
    pages: {
      [URL1]: { linkId: 1, notes: { s1: thought }, sent: thought },
      [`${URL1}#a`]: { linkId: 1, notes: { s1: thought }, sent: x2, kept: thought },
      [`${URL1}#b`]: { linkId: 1, notes: { s1: thought }, sent: x3, kept: x2 },
      [URL2]: { linkId: 2, notes: { s9: 'mine' }, sent: 'written on Curius\n\nmine', kept: 'written on Curius' },
    },
  }));
  const srv = server();
  // what Curius has: the last comment written is a note now, beside one the person wrote there
  srv.links.set(URL1, { id: 1, url: URL1, title: 'Essay', highlights: [{ id: 100, linkId: 1, userId: 7, text: 'old words', rawText: 'old words', contextBefore: '', contextAfter: '', comments: [{ id: 200, text: 'old note', parentId: null, userId: 7 }] }], notes: [{ id: 300, linkId: 1, text: x3, parentId: null, userId: 7 }, { id: 301, linkId: 1, text: 'mine, on Curius', parentId: null, userId: 7 }] });
  srv.links.set(URL2, { id: 2, url: URL2, title: 'Second', highlights: [], notes: [{ id: 302, linkId: 2, text: 'written on Curius\n\nmine', parentId: null, userId: 7 }] });
  const { curius } = make({ dataRoot, srv });
  await curius.seen(`${URL1}#c`, [spot('s1', thought), mark('m1', 'old words', 'old note')], 'Essay');
  assert.deepEqual(srv.notes(URL1), [thought, 'mine, on Curius'], 'once, in the note that held it; the person\'s own untouched');
  assert.equal(srv.named('comment.createPage').length, 0);
  assert.deepEqual(Object.keys(stored(dataRoot).pages), [URL1, URL2]);
  assert.equal(stored(dataRoot).pages[URL1].commentId, 300);
  assert.deepEqual(stored(dataRoot).user, { id: 7, name: 'Ada L', userLink: 'ada' }, 'the account read again before anything went');
  assert.equal(srv.named('user.me').length, 1, 'once a launch');
  // what the person had written before Engelbart stays on top, as it did
  await curius.seen(URL2, [spot('s9', 'mine, changed')], 'Second');
  assert.deepEqual(srv.notes(URL2), ['written on Curius\n\nmine, changed']);
  // a highlight sent before ids were kept: removed by finding its words there
  await curius.markRemoved(URL1, 'm1');
  assert.deepEqual(srv.marks(URL1), []);
  assert.deepEqual(srv.named('highlight.delete').map((c) => c.input), [{ id: 100 }]);
  assert.equal((await curius.status()).error, '');
});

test('skip: a pdf\'s highlights from before connecting stay here, also when its ink is saved again', async () => {
  const past = async () => [{ url: PDF1, title: 'A paper', whole: true, marks: paperMarks({ 1: [hl('p1', 'old words')] }) }];
  const { srv, connect, curius } = make({ past });
  await connect('none');
  curius.paper(PDF1, { 1: [hl('p1', 'old words'), hl('p2', 'new words')] }, 'A paper');
  await curius.idle();
  assert.deepEqual(srv.marks(PDF1), [['new words', null]]);
});

// 2026-11-22, Hudson: "not only can you have me writing to Curius, but can you also pull from Curius and overlay how it is
// in Chrome ... write should be one setting to turn on and off, and then read should be one setting to turn on and off".
// highlight.networkByUrl's answer (2026-12-08): the people and every highlight in one list, each with its userId.
const NETWORK = {
  users: [{ id: 7, name: 'Ada L', handle: 'ada', savedAt: '2026-12-01T00:00:00.000Z', highlightCount: 2 }, { id: 8, name: 'Bo K', handle: 'bo', highlightCount: 1 }, { id: 9, name: 'Cy', handle: 'cy', highlightCount: 1 }],
  highlights: [
    { id: 100, linkId: 41, userId: 7, text: 'some words', rawText: 'some words', contextBefore: 'before ', contextAfter: ' after', position: null, comment: null, mentionedUsers: [] },
    { id: 101, linkId: 41, userId: 7, text: 'made in Chrome', rawText: 'made in Chrome', contextBefore: '', contextAfter: '', position: null, comment: { id: 5, text: 'mine, from the extension', replies: [] }, mentionedUsers: [] },
    { id: 102, linkId: 41, userId: 8, text: 'a passage Bo liked', rawText: 'a passage  Bo\nliked', contextBefore: 'here is ', contextAfter: ' and more', position: null, comment: { id: 6, text: 'This is the crux.', replies: [] }, mentionedUsers: [] },
    { id: 103, linkId: 41, userId: 9, text: '', rawText: '   ', contextBefore: '', contextAfter: '', position: null, comment: null, mentionedUsers: [] },
  ],
  notes: [], pageMentions: [], requestedUserIds: [],
};

test('what Curius has on a page, read loosely: who saved it, and each highlight with its words, who made it and the comment', () => {
  const net = networkOf(NETWORK, { me: { id: 7 }, mine: new Set(['some words']) });
  assert.equal(net.linkId, 41);
  assert.deepEqual(net.people.map((p) => [p.name, p.first, p.userLink, p.me]), [['Ada L', 'Ada', 'ada', true], ['Bo K', 'Bo', 'bo', false], ['Cy', 'Cy', 'cy', false]]);
  assert.deepEqual(net.highlights, [
    { id: 'curius-101', quote: { exact: 'made in Chrome', prefix: '', suffix: '' }, who: 'Ada L', first: 'Ada', picture: '', userLink: 'ada', twitter: '', me: true, comment: 'mine, from the extension' },
    { id: 'curius-102', quote: { exact: 'a passage  Bo\nliked', prefix: 'here is ', suffix: ' and more' }, who: 'Bo K', first: 'Bo', picture: '', userLink: 'bo', twitter: '', me: false, comment: 'This is the crux.' },
  ], 'the one that went there from here is left out (the page draws it as its own); one with no words is none');
  // only the people followed (2026-11-22: "the default should be only people I follow"), and always the person's own
  const followed = networkOf({ ...NETWORK, highlights: [...NETWORK.highlights, { id: 105, userId: 9, rawText: 'something Cy marked' }] }, { me: { id: 7 }, only: new Set(['8']) });
  assert.deepEqual(followed.people.map((p) => p.name), ['Ada L', 'Bo K'], 'Cy is not followed');
  assert.deepEqual(followed.highlights.map((h) => h.who), ['Ada L', 'Ada L', 'Bo K']);
  assert.deepEqual(networkOf(NETWORK, { me: { id: 7 }, only: new Set() }).people.map((p) => p.name), ['Ada L'], 'following nobody: one\'s own only');
  assert.deepEqual([...followingOf([{ id: 8 }, { id: 9, name: 'Cy' }, null, {}])], ['8', '9'], 'user.following answers a list');
  assert.deepEqual([...followingOf({ following: [{ id: 3 }] })], ['3']);
  assert.deepEqual([...followingOf({ error: 'no' })], []);
  // a Twitter handle, when the answer has one, however it is written
  const tw = networkOf({ users: [{ id: 8, name: 'Bo', handle: 'bo', twitter: 'https://twitter.com/bo_k' }, { id: 9, name: 'Cy', handle: 'cy', twitterHandle: '@cy' }, { id: 10, name: 'Di', handle: 'di', twitter: 'not a handle at all' }], highlights: [{ id: 1, userId: 8, rawText: 'x y z' }] });
  assert.deepEqual(tw.people.map((p) => p.twitter), ['bo_k', 'cy', '']);
  assert.equal(tw.highlights[0].twitter, 'bo_k');
  // a picture, when the answer has one
  assert.equal(networkOf({ users: [{ id: 8, name: 'Bo K', handle: 'bo', image: 'https://img.example/bo.png' }, { id: 9, name: 'Cy', handle: 'cy', avatar: 'javascript:alert(1)' }], highlights: [] }).people.map((p) => p.picture).join('|'), 'https://img.example/bo.png|');
  assert.equal(networkOf(null), null);
  assert.equal(networkOf({ error: 'nope' }), null);
  assert.deepEqual(networkOf({ users: [], highlights: 'x' }), { linkId: null, people: [], highlights: [] });
  assert.equal(networkOf({ users: [], highlights: [{ id: 1, userId: 5, rawText: 'by someone not listed' }] }).highlights[0].who, '', 'someone the answer does not name');
});

test('reading: asked once for a page, only while connected, switched on, and the page not switched off', async () => {
  const offFor = new Set();
  const { curius, srv, connect, dataRoot } = make({ off: async (url) => offFor.has(url) });
  srv.networks.set(URL1, NETWORK);
  const asked = () => srv.named('highlight.networkByUrl').length;
  assert.equal(await curius.network(URL1), null, 'not connected: nothing, and nothing asked');
  assert.equal(asked(), 0);
  const status = await connect();
  assert.deepEqual([status.write, status.read], [true, true], 'both on until switched off');
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  await curius.idle();
  const [a, b] = await Promise.all([curius.network(URL1), curius.network(`${URL1}#somewhere`)]);
  assert.equal(asked(), 1, 'asked together, asked once (one page at any anchor)');
  assert.equal(a, b);
  assert.deepEqual(srv.named('highlight.networkByUrl')[0].input, { url: URL1, requestedUserIds: [] });
  assert.deepEqual(a.highlights.map((h) => [h.who, h.quote.exact, h.me]), [['Ada L', 'made in Chrome', true], ['Bo K', 'a passage  Bo\nliked', false]], 'the highlight sent from here is not among them');
  assert.deepEqual(a.people.map((p) => p.name), ['Ada L', 'Bo K'], 'only the people followed, and oneself: Cy saved it too and is not shown');
  assert.deepEqual(srv.named('user.following').map((c) => c.input), [{ userId: '7' }], 'who is followed was asked once, the id as text (a number is refused)');
  await curius.network(URL1);
  assert.equal(asked(), 1, 'kept for a while: not asked again');
  assert.equal(await curius.network('http://localhost:3000/x'), null, 'a page Curius cannot hold');
  assert.deepEqual(await curius.network('https://example.com/unknown'), { linkId: null, people: [], highlights: [] }, 'a page nobody saved');
  offFor.add(URL1);
  assert.equal(await curius.network(URL1), null, 'the page switched off: nothing');
  offFor.delete(URL1);
  // reading switched off: nothing is asked, so no address goes to Curius
  const before = srv.calls.length;
  assert.equal((await curius.setOptions({ read: false })).read, false);
  assert.equal(await curius.network(URL1), null);
  assert.equal(await curius.network('https://example.com/other'), null);
  assert.equal(srv.calls.length, before, 'with reading off no call is made');
  assert.equal(stored(dataRoot).read, false, 'kept');
  assert.equal((await curius.setOptions({ read: true })).read, true);
  assert.equal((await curius.network(URL1)).people.length, 2);
  assert.equal(asked(), 3, 'asked again after reading was switched back on (the unknown page was the second)');
  // everyone's, switched on in Settings: asked again, and Cy is among them
  assert.equal((await curius.status()).everyone, false, 'the people followed, until switched');
  assert.equal((await curius.setOptions({ everyone: true })).everyone, true);
  assert.deepEqual((await curius.network(URL1)).people.map((p) => p.name), ['Ada L', 'Bo K', 'Cy']);
  assert.equal(asked(), 4);
  assert.equal(stored(dataRoot).everyone, true, 'kept');
  // who is followed cannot be read: nobody's but one's own
  await curius.setOptions({ everyone: false });
  srv.state.following = null;
  const alone = createCurius({ fetch: srv.fetch, cookie: async () => 'token', dataRoot: async () => dataRoot });
  assert.deepEqual((await alone.network(URL1)).people.map((p) => p.name), ['Ada L']);
  assert.equal((await alone.status()).error, '', 'and no error in the status');
  // a call that fails is nothing shown, and no error in the status
  srv.networks.clear();
  const failing = createCurius({ fetch: async () => { throw new Error('offline'); }, cookie: async () => 'token', dataRoot: async () => dataRoot });
  assert.equal(await failing.network('https://example.com/elsewhere'), null);
  assert.equal((await failing.status()).error, '');
});

test('writing switched off: nothing made here goes to Curius, and nothing there is removed; on again, a page\'s marks go when it is opened', async () => {
  const { curius, srv, connect, dataRoot } = make();
  await connect();
  await curius.markChanged(URL1, mark('m1', 'kept there'), 'Essay');
  await curius.idle();
  assert.equal(srv.marks(URL1).length, 1);
  assert.equal((await curius.setOptions({ write: false })).write, false);
  const before = srv.calls.length;
  await curius.markChanged(URL1, mark('m2', 'made while off'), 'Essay');
  await curius.markRemoved(URL1, 'm1');
  await curius.seen(URL1, [mark('m2', 'made while off')], 'Essay');
  await curius.sweep();
  await curius.idle();
  assert.equal(srv.calls.length, before, 'no call at all while writing is off');
  assert.deepEqual(srv.marks(URL1).map(([words]) => words), ['kept there']);
  // a new start reads the switch as it was left
  const again = createCurius({ fetch: srv.fetch, cookie: async () => 'token', dataRoot: async () => dataRoot });
  assert.deepEqual([(await again.status()).write, (await again.status()).read], [false, true]);
  assert.equal((await again.setOptions({ write: true, read: 'yes', other: 1 })).write, true, 'only a true or false moves a switch');
  await again.seen(URL1, [mark('m2', 'made while off')], 'Essay');
  await again.idle();
  assert.deepEqual(srv.marks(URL1).map(([words]) => words).sort(), ['kept there', 'made while off']);
});
