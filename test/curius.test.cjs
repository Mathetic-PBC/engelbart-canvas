'use strict';
// Curius (src/main/curius/curius.cjs) against a stand-in for its server that answers as its extension's calls expect.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCurius, syncable, commentOf, textOf, paperMarks, bareNote } = require('../src/main/curius/curius.cjs');
const settings = require('../src/main/store/annotation-settings.cjs');

function server() {
  const links = new Map(); // url → { id, link, title, highlights }
  const calls = [];
  let nextLink = 1, nextHighlight = 1;
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, init) => {
    const at = new URL(url), body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path: at.pathname, body, auth: init.headers.authorization });
    if (init.headers.authorization !== 'Bearer token') return answer(401, { error: 'no' });
    if (at.pathname === '/api/user') return answer(200, { user: { id: 7, firstName: 'Ada', lastName: 'L', userLink: 'ada' } });
    if (at.pathname === '/api/links/url') return answer(200, { link: links.get(body.url) || null });
    if (at.pathname === '/api/links' && init.method === 'POST' && !(body.link && body.link.link && body.link.title && body.link.snippet && body.link.doc)) return answer(400, { error: 'A valid link object must be provided' });
    if (at.pathname === '/api/links' && init.method === 'POST') { const link = { id: nextLink++, link: body.link.link, title: body.link.title, highlights: [] }; links.set(link.link, link); return answer(200, { link }); }
    const m = at.pathname.match(/^\/api\/links\/(\d+)\/(highlights|highlight\/comment|comment)$/);
    const link = m && [...links.values()].find((l) => String(l.id) === m[1]);
    if (!link) return answer(404, { error: 'not found' });
    if (m[2] === 'highlights' && init.method === 'POST') { link.highlights.push({ id: nextHighlight++, highlight: body.highlight.highlightText, leftContext: body.highlight.leftContext, rightContext: body.highlight.rightContext, comment: null }); return answer(200, {}); }
    if (m[2] === 'highlights' && init.method === 'DELETE') { link.highlights = link.highlights.filter((h) => h.highlight !== body.highlightText); return answer(200, {}); }
    if (m[2] === 'comment' && init.method === 'PUT') { link.comment = body.commentText ? { text: body.commentText } : null; return answer(200, {}); }
    if (m[2] === 'highlight/comment') { const h = link.highlights.find((x) => x.id === body.highlightId); if (!h) return answer(404, { error: 'no highlight' }); h.comment = body.commentText; return answer(200, {}); }
    return answer(404, { error: 'not found' });
  };
  return { fetch, links, calls };
}

function make({ token = 'token', off = async () => false, past = async () => [] } = {}) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-'));
  const srv = server();
  const state = { token };
  const curius = createCurius({ fetch: srv.fetch, cookie: async () => state.token, dataRoot: async () => dataRoot, off, past, now: () => '2026-11-11T12:00:00.000Z' });
  // most tests have already answered the popup: everything from before goes too
  const connect = async (which = 'all') => { await curius.connect(); if (which) await curius.choosePast(which); await curius.idle(); return curius.status(); };
  return { curius, srv, dataRoot, state, connect };
}
const mark = (id, exact, note = '') => ({ id, quote: { exact, prefix: 'before ', suffix: ' after' }, note });
const URL1 = 'https://example.com/essay';

test('what can go to Curius', () => {
  assert.equal(syncable('https://example.com/a'), true);
  for (const url of ['file:///Users/x/a.html', 'http://127.0.0.1:3000/', 'http://localhost/', 'engelbart://app/x', '']) assert.equal(syncable(url), false, url);
  assert.equal(textOf({ id: 'b', box: { x: 0 }, quote: { exact: 'x' } }), '', 'a box is a picture');
  assert.equal(commentOf({ note: '@bart why?' }), '', 'a question to Bart is not a comment');
  assert.equal(commentOf({ note: 'my thought\n\n@bart why?' }), 'my thought', 'the words before a question are (2026-11-15: a note asks from anywhere in it)');
  assert.equal(commentOf({ note: ' my thought ' }), 'my thought');
});

test('nothing goes before it is connected; connect reads the account from the session sign-in', async () => {
  const { curius, srv } = make();
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.calls.length, 0);
  const status = await curius.connect();
  assert.equal(status.connected, true);
  assert.equal(status.name, 'Ada L');
  assert.equal(status.choose, true, 'the popup is owed');
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.links.size, 0, 'nothing goes until the popup is answered');
});

test('the popup: retrospectively sends every saved page\'s highlights now; skip sends only what is made from then on', async () => {
  const old = { ...mark('old', 'from before', 'old note'), at: '2026-10-01T00:00:00.000Z' };
  const all = make({ past: async () => [{ url: URL1, title: 'Essay', marks: [old] }] });
  assert.equal((await all.connect('all')).choose, false);
  assert.deepEqual(all.srv.links.get(URL1).highlights.map((h) => [h.highlight, h.comment]), [['from before', 'old note']]);
  const none = make({ past: async () => [{ url: URL1, title: 'Essay', marks: [old] }] });
  await none.connect('none');
  await none.curius.seen(URL1, [old], 'Essay');
  assert.equal(none.srv.links.size, 0, 'skipped: what was made before stays here');
  await none.curius.markChanged(URL1, { ...mark('new', 'made after'), at: '2026-11-11T12:00:01.000Z' }, 'Essay');
  assert.deepEqual(none.srv.links.get(URL1).highlights.map((h) => h.highlight), ['made after']);
  assert.equal((await none.curius.disconnect()).choose, false);
  assert.equal((await none.curius.connect()).choose, true, 'asked again on connecting again');
});

test('a highlight saves the page and adds the highlight; its note becomes the comment; removed here, removed there', async () => {
  const { curius, srv, dataRoot, connect } = make();
  await connect();
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  const link = srv.links.get(URL1);
  assert.equal(link.title, 'Essay');
  assert.deepEqual(link.highlights.map((h) => [h.highlight, h.leftContext, h.rightContext, h.comment]), [['some words', 'before ', ' after', null]]);
  const before = srv.calls.length;
  await curius.markChanged(URL1, mark('m1', 'some words'), 'Essay');
  assert.equal(srv.calls.length, before, 'sent once');
  await curius.markChanged(URL1, mark('m1', 'some words', 'a thought'), 'Essay');
  assert.equal(link.highlights[0].comment, 'a thought');
  await curius.markChanged(URL1, mark('m1', 'some words', '@bart explain'), 'Essay');
  assert.equal(link.highlights[0].comment, '', 'a note turned into a question to Bart is no longer its comment');
  assert.equal((await curius.status()).sent, 1);
  await curius.markRemoved(URL1, 'm1');
  assert.equal(srv.links.get(URL1).highlights.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataRoot, 'annotations', 'curius.json'), 'utf8')).marks.m1, undefined);
  assert.ok(!fs.readFileSync(path.join(dataRoot, 'annotations', 'curius.json'), 'utf8').includes('token'), 'the sign-in is never written');
});

test('a page switched off: its new highlights stay here, also after it is switched on; marks from before connecting go when the page is opened', async () => {
  let off = true;
  const { curius, srv, connect } = make({ off: async () => off });
  await connect();
  await curius.markChanged(URL1, mark('m1', 'kept here'), 'Essay');
  assert.equal(srv.links.size, 0);
  off = false;
  await curius.seen(URL1, [mark('m1', 'kept here'), mark('old', 'from before', 'old note')], 'Essay');
  assert.deepEqual(srv.links.get(URL1).highlights.map((h) => [h.highlight, h.comment]), [['from before', 'old note']]);
});

test('signed out: said in the status, nothing thrown; pdfs and local pages never go', async () => {
  const { curius, srv, state, connect } = make();
  await connect();
  state.token = '';
  await curius.markChanged(URL1, mark('m1', 'words'), 'Essay');
  assert.match((await curius.status()).error, /Sign in to Curius again/);
  state.token = 'token';
  const before = srv.calls.length;
  await curius.markChanged('file:///Users/x/page.html', mark('m2', 'words'), 'Local');
  assert.equal(srv.calls.length, before);
  await curius.disconnect();
  await curius.markChanged(URL1, mark('m3', 'more'), 'Essay');
  assert.equal(srv.calls.length, before, 'disconnected: nothing more goes');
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
  const sent = srv.calls.filter((c) => c.path === '/api/links' && c.method === 'POST').map((c) => c.body.link);
  assert.deepEqual(sent.map((l) => [l.title, l.snippet, l.doc, l.classify]), [['Essay', 'The whole page, as drawn.', 'The whole page, as drawn.', false], ['https://example.com/other', 'before other words after', 'before other words after', false]]);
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
  const paper = srv.links.get(PDF1);
  assert.ok(paper, 'the pdf\'s address is a link there');
  assert.deepEqual(paper.highlights.map((h) => [h.highlight, h.comment]), [['pdf words', long], [passage, null]], 'nothing cut');
  assert.equal(srv.links.get(URL1).highlights.length, 1);
  assert.equal((await curius.status()).sent, 3);
});

test('a pdf saved: new highlights go, a changed note goes, a highlight gone from the ink is removed there; a web page\'s marks at the same address are not touched', async () => {
  const { srv, connect, curius } = make();
  await connect('all');
  curius.paper(PDF1, { 1: [hl('p1', 'one'), hl('p2', 'two', 'first')] }, 'A paper');
  curius.paper(PDF1, { 1: [hl('p1', 'one'), hl('p2', 'two', 'first words')] }, 'A paper'); // saved again as the note is typed: goes once
  await curius.idle();
  const link = srv.links.get(PDF1);
  assert.deepEqual(link.highlights.map((h) => [h.highlight, h.comment]), [['one', null], ['two', 'first words']]);
  assert.equal(srv.calls.filter((c) => c.method === 'POST' && /highlights$/.test(c.path)).length, 2);
  await curius.markChanged(PDF1, mark('w9', 'a web mark here'), 'A paper');
  curius.paper(PDF1, { 1: [hl('p2', 'two', 'first words')] }, 'A paper');
  await curius.idle();
  assert.deepEqual(link.highlights.map((h) => h.highlight), ['two', 'a web mark here']);
  curius.paper('file:///Users/x/a.pdf', { 1: [hl('z', 'local')] }, 'Local');
  await curius.idle();
  assert.equal(srv.links.size, 1, 'a pdf with no address on the web stays here');
});

test('notes with no passage are the page\'s own comment on Curius: together, under what was written there, changed and removed with them', async () => {
  const { srv, connect, curius } = make();
  await connect('all');
  await curius.markChanged(URL1, mark('m1', 'words'), 'Essay');
  srv.links.get(URL1).comment = { text: 'written on Curius' };
  const spot = (id, note) => ({ id, spot: { x: 10, y: 20, vw: 1000 }, note, at: '2026-11-12T08:00:00.000Z' });
  await curius.markChanged(URL1, spot('s1', 'a long thought'), 'Essay');
  await curius.markChanged(URL1, spot('s2', 'another'), 'Essay');
  assert.equal(srv.links.get(URL1).comment.text, 'written on Curius\n\na long thought\n\nanother');
  await curius.markChanged(URL1, spot('s1', '@bart what is this page'), 'Essay'); // now a question: not a comment
  assert.equal(srv.links.get(URL1).comment.text, 'written on Curius\n\nanother');
  await curius.markRemoved(URL1, 's2');
  assert.equal(srv.links.get(URL1).comment.text, 'written on Curius');
  // a pdf's free notes the same way, and a page opened with notes from before
  curius.paper(PDF1, { 2: [free('f1', 'on the pdf')] }, 'A paper');
  await curius.idle();
  assert.equal(srv.links.get(PDF1).comment.text, 'on the pdf');
  const other = 'https://example.com/other';
  await curius.seen(other, [spot('o1', 'kept before')], 'Other');
  assert.equal(srv.links.get(other).comment.text, 'kept before');
  const puts = srv.calls.filter((c) => c.method === 'PUT' && /\/comment$/.test(c.path) && !/highlight/.test(c.path)).length;
  await curius.seen(other, [spot('o1', 'kept before')], 'Other');
  assert.equal(srv.calls.filter((c) => c.method === 'PUT' && /\/comment$/.test(c.path) && !/highlight/.test(c.path)).length, puts, 'sent once');
});

test('skip: a pdf\'s highlights from before connecting stay here, also when its ink is saved again', async () => {
  const past = async () => [{ url: PDF1, title: 'A paper', whole: true, marks: paperMarks({ 1: [hl('p1', 'old words')] }) }];
  const { srv, connect, curius } = make({ past });
  await connect('none');
  curius.paper(PDF1, { 1: [hl('p1', 'old words'), hl('p2', 'new words')] }, 'A paper');
  await curius.idle();
  assert.deepEqual(srv.links.get(PDF1).highlights.map((h) => h.highlight), ['new words']);
});
