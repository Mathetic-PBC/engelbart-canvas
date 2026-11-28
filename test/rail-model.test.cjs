'use strict';

// The library's searches and the document's @ menu (Canvas.dc.html, Add - Mention.dc.html, 2026-09-22). What the sidebar
// lists (its groups, its workspaces, each section's share) is test/sidebar-model.test.cjs's.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/rail.js')).href);

const row = (id, name, type, tags = [], more = {}) => ({ id, name, type, tags, ...more });
const library = [
  row('n1', 'Saving and importing library items', 'md', ['note']),
  row('p1', 'ColBERT', 'pdf', ['paper'], { path: '/Users/h/ColBERT.pdf' }),
  row('g1', 'VectifyAI/PageIndex', 'website', ['git'], { url: 'https://github.com/VectifyAI/PageIndex' }),
  row('w1', 'Contextual Retrieval', 'website', [], { url: 'https://www.anthropic.com/engineering/contextual-retrieval' }),
  row('i1', 'Attachment 1', 'image'),
  row('c1', 'problems.csv', 'csv', [], { path: '/Users/h/problems.csv' }),
  row('f1', 'fixtures', 'folder', [], { folder_path: '/Users/h/fixtures' }),
];

test('looksAddable: addresses, arXiv and DOI ids, remotes and paths, by their spelling', async () => {
  const { looksAddable } = await load();
  for (const yes of ['https://example.org/a', 'arxiv:2310.05292', '2310.05292v2', 'doi:10.1145/3544548.3580919', 'git@github.com:o/r.git', 'ssh://git@host/o/r', '~/papers/x.pdf', '/Users/h/x', 'file:///Users/h/x.html', '"https://example.org/q"']) assert.equal(looksAddable(yes), true, yes);
  for (const no of ['', 'colbert', 'Contextual Retrieval', 'notes/today.md', 'https://', 'a b']) assert.equal(looksAddable(no), false, no);
});

test('search: empty offers four things not here yet; typed, every match in the library, what is here included as `here`; no Note or Workspace rows (2026-09-22)', async () => {
  const { searchRows } = await load();
  const inRail = (id) => id === 'p1';
  const empty = searchRows({ query: '', library, inRail });
  assert.deepEqual(empty.map((r) => r.key), ['g1', 'w1', 'c1', 'f1'], 'no notes, no pictures, nothing already here, at most four');
  assert.deepEqual(empty.map((r) => r.tag), ['link · git', 'link', 'csv', 'folder']);
  assert.deepEqual(searchRows({ query: 'retriev', library, inRail }).map((r) => r.key), ['w1'], 'making a note or a workspace is the +\'s job now');
  assert.deepEqual(searchRows({ query: 'colbert', library, inRail }).map((r) => [r.key, r.tag]), [['p1', 'here']], 'what is here already is found too');
  assert.deepEqual(searchRows({ query: 'import', library, inRail }).map((r) => r.key)[0], 'n1', 'a note is found by name');
  assert.deepEqual(searchRows({ query: 'anthropic.com', library, inRail }).map((r) => r.key)[0], 'w1', 'and a page by its address');
  const many = Array.from({ length: 60 }, (_, i) => row(`m${i}`, `Match ${i}`, 'website', [], { url: `https://example.org/${i}` }));
  assert.equal(searchRows({ query: 'match', library: many, inRail }).length, 60, 'no cap: all of the library is searched and shown');
});

test('search: an address or a path is the one row the library has for it, or a new one, once the main process has answered', async () => {
  const { searchRows } = await load();
  const inRail = (id) => id === 'p1';
  const query = 'https://example.org/new-page';
  assert.deepEqual(searchRows({ query, library, inRail, found: undefined }), [], 'still asking');
  assert.deepEqual(searchRows({ query, library, inRail, found: { row: null, found: null, error: 'Nothing is at that path' } }), []);
  const fresh = searchRows({ query, library, inRail, found: { row: null, found: { type: 'website', tags: [], name: 'example.org/new-page', url: query }, error: null } });
  assert.deepEqual([fresh.length, fresh[0].kind, fresh[0].name, fresh[0].tag], [1, 'fresh', 'example.org/new-page', 'new link']);
  assert.deepEqual(searchRows({ query: '/Users/h/ColBERT.pdf', library, inRail, found: { row: library[1], found: {}, error: null } }).map((r) => [r.key, r.tag]), [['p1', 'here']]);
  assert.deepEqual(searchRows({ query: 'https://github.com/VectifyAI/PageIndex', library, inRail, found: { row: library[2], found: {}, error: null } }).map((r) => [r.key, r.tag]), [['g1', 'link · git']]);
});

test('@ menu: Bart, Chat, Brainstorm, Discover, Create and Note first (2026-10-12; Create 2026-10-13) by their first letters, the open page next, then ten from the library; no workspaces', async () => {
  const { mentionRows } = await load();
  const many = [...library, ...Array.from({ length: 12 }, (_, i) => row(`x${i}`, `Extra ${i}`, 'website', [], { url: `https://example.org/${i}` }))];
  const all = mentionRows({ query: '', library: many, page: null, pageRow: null });
  assert.deepEqual(all.slice(0, 6).map((r) => r.name), ['Bart', 'Chat', 'Brainstorm', 'Discover', 'Create', 'Note']);
  assert.equal(all.length, 6 + 10, 'ten from the library');
  assert.deepEqual(mentionRows({ query: 'cr', library, page: null, pageRow: null }).map((r) => r.key)[0], 'verb:create', '@create by its first letters (2026-10-13)');
  assert.deepEqual(mentionRows({ query: 'ch', library, page: null, pageRow: null }).map((r) => r.key)[0], 'verb:chat', '@chat by its first letters (2026-10-12)');
  assert.equal(all.some((r) => r.key === 'i1'), false, 'a picture comes after every other row before anything is typed (2026-10-17), here past the ten');
  assert.deepEqual(mentionRows({ query: 'b', library, page: null, pageRow: null }).map((r) => r.name).slice(0, 2), ['Bart', 'Brainstorm']);
  assert.deepEqual(mentionRows({ query: 'br', library, page: null, pageRow: null }).map((r) => r.key)[0], 'verb:brainstorm', '@brainstorm by its first letters (2026-09-30)');
  assert.deepEqual(mentionRows({ query: 'dis', library, page: null, pageRow: null }).map((r) => r.key)[0], 'verb:discover', '@discover by its first letters (2026-09-30)');
  assert.ok(!mentionRows({ query: 'or', library, page: null, pageRow: null }).some((r) => r.kind === 'verb'), 'no Orient: it went into Brainstorm (2026-10-05)');
  assert.deepEqual(mentionRows({ query: 'no', library, page: null, pageRow: null }).map((r) => r.key), ['verb:note', 'n1'], 'a verb by its first letters; a library row by its words, which include "md · note"');
  assert.deepEqual(mentionRows({ query: 'as', library, page: null, pageRow: null }).map((r) => r.key), [], 'Note is not matched from its middle; there is no Task (2026-09-29)');
  assert.deepEqual(mentionRows({ query: 'import', library, page: null, pageRow: null }).map((r) => r.key), ['n1']);

  const page = { input: 'https://arxiv.org/pdf/2005.11401', title: 'Retrieval-Augmented Generation [RAG]' };
  const fresh = mentionRows({ query: '', library, page, pageRow: null });
  assert.deepEqual([fresh[6].kind, fresh[6].name, fresh[6].input, fresh[6].open], ['fresh', 'Retrieval-Augmented Generation RAG', page.input, true], 'the open page leads the library, named so a mention can hold it');
  const held = mentionRows({ query: 'contextual', library, page: { input: 'https://www.anthropic.com/engineering/contextual-retrieval', title: 'Contextual Retrieval' }, pageRow: library[3] });
  assert.deepEqual(held.map((r) => [r.key, !!r.open]), [['w1', true]], 'a page the library holds is that row, once');
  assert.deepEqual(mentionRows({ query: 'colbert', library, page, pageRow: null }).map((r) => r.key), ['p1'], 'the page is left out when it does not match');
});

test('@ menu in a follow-up field: the same rows less Bart, Chat, Brainstorm, Discover, Create and Note (2026-10-02)', async () => {
  const { mentionRows, fieldRows, isVerbRow } = await load();
  const page = { input: 'https://arxiv.org/pdf/2005.11401', title: 'Retrieval-Augmented Generation' };
  const workspaces = [{ id: 'ws1', name: 'Brainstorm notes', above: [] }];
  const all = mentionRows({ query: '', library, page, pageRow: null, workspaces });
  assert.deepEqual(fieldRows(all).map((r) => r.key), all.slice(6).map((r) => r.key), 'the verbs lead the menu; everything after them stays, in order');
  assert.deepEqual(fieldRows(all).slice(0, 2).map((r) => r.kind), ['fresh', 'workspace'], 'the open page (added when picked) and the workspaces are kept');
  assert.deepEqual(fieldRows(mentionRows({ query: 'br', library, page: null, pageRow: null, workspaces })).map((r) => r.key), ['ws:ws1', 'n1'], 'a workspace named like a verb is still a mention (and "library" holds "br")');
  assert.deepEqual(fieldRows(mentionRows({ query: 'no', library, page: null, pageRow: null })).map((r) => r.key), ['n1']);
  // An editor with no list of its own (DocEditor's `mentionable`) names Bart and the agents by id.
  assert.deepEqual(fieldRows([{ id: 'bart', name: 'bart' }, { id: 'chat' }, { id: 'brainstorm' }, { id: 'discover' }, { id: 'create' }, library[0], null]).map((r) => r.id), ['n1']);
  assert.equal(isVerbRow(null), false);
});

test('@Bart, as the menu writes it, is a question like a typed @bart; both render as a token (2026-09-22)', async () => {
  const doc = await import(pathToFileURL(path.join(__dirname, '../src/renderer/model/doc.js')).href);
  assert.deepEqual(doc.parseLine('@Bart what is here?'), doc.parseLine('@bart what is here?'));
  assert.deepEqual(doc.parseLine('@Chat what is here?'), doc.parseLine('@chat what is here?'), '@Chat too (2026-10-12)');
  assert.equal(doc.parseLine('@Bart what is here?').type, 'bart');
  assert.deepEqual('@Bart hi'.split(doc.INLINE).filter(Boolean), ['@Bart', ' hi']);
  assert.match(doc.inlineHtml('@Bart hi'), /<span style="color:#0070f3;font-weight:500">@Bart<\/span> hi/);
  assert.equal(doc.parseLine('@Barty').type === 'bart', false);
});

test('the @ menu offers the project\'s other workspaces after the page and before the library (2026-09-25)', async () => {
  const { mentionRows } = await load();
  const workspaces = [
    { id: 'a', name: 'Agents', above: [] },
    { id: 'b', name: 'Inline chat agent', above: ['Agents'] },
    { id: 'c', name: 'Pulling in workspaces', above: [] },
    { id: 'd', name: 'Reading', above: [] },
    { id: 'e', name: 'Writing', above: [] },
  ];
  const empty = mentionRows({ query: '', library, page: null, pageRow: null, workspaces, hereId: 'a' });
  assert.deepEqual(empty.filter((r) => r.kind === 'workspace').map((r) => r.id), ['b', 'c', 'd'], 'three, in the order given, never the one you are in');
  assert.equal(empty.findIndex((r) => r.kind === 'workspace'), 6, 'right after Bart, Chat, Brainstorm, Discover, Create and Note');
  const typed = mentionRows({ query: 'ag', library, page: null, pageRow: null, workspaces, hereId: 'c' });
  assert.deepEqual(typed.filter((r) => r.kind === 'workspace').map((r) => [r.id, r.above]), [['a', []], ['b', ['Agents']]], 'names that start with the words first, each with what is above it');
  assert.deepEqual(typed[0], { kind: 'workspace', key: 'ws:a', id: 'a', name: 'Agents', above: [] });
  assert.deepEqual(mentionRows({ query: 'colbert', library, page: null, pageRow: null, workspaces }).map((r) => r.key), ['p1']);
});

test('"Add from library" in the Build panel: the ones written in last before anything is typed, then every match; no pictures, nothing attached already (2026-09-27)', async () => {
  const { attachRows } = await load();
  const dated = library.map((r, i) => ({ ...r, last_edited: `2026-09-${String(10 + i).padStart(2, '0')}T00:00:00Z` }));
  const inRail = (id) => id === 'p1';
  const empty = attachRows({ query: '', library: dated, taken: ['f1'], inRail });
  assert.deepEqual(empty.map((r) => r.key), ['c1', 'w1', 'g1', 'p1', 'n1'], 'newest first; the picture and what is attached are left out');
  assert.deepEqual(empty.find((r) => r.key === 'p1').tag, 'here');
  assert.deepEqual(attachRows({ query: 'retrieval contextual', library: dated }).map((r) => r.key), ['w1'], 'every word, in any order');
  assert.deepEqual(attachRows({ query: 'c', library: dated }).map((r) => r.key).slice(0, 3), ['w1', 'p1', 'c1'], 'names that start with it first, then the newest');
  const many = Array.from({ length: 30 }, (_, i) => row(`m${i}`, `Match ${i}`, 'website'));
  assert.equal(attachRows({ query: '', library: many }).length, 8);
  assert.equal(attachRows({ query: 'match', library: many }).length, 30);
});

/* -------------------------------------------------------- what things say (MATH-29) */

// What the main process's search answers (store/search.cjs, since 2026-11-11): the ids it found for a query, best first.
const answer = (query, items = [], workspaces = []) => ({ query, items: items.map((id) => ({ id, field: 'body', fuzzy: false, snippet: `…${id}…` })), workspaces: workspaces.map((id) => ({ id, snippet: '' })) });

test('a row\'s summary is searched like its name, with or without bodies (MATH-29)', async () => {
  const { searchRows, mentionRows, attachRows } = await load();
  const summed = [...library, row('s1', 'Lewis et al.', 'website', ['paper'], { url: 'https://arxiv.org/abs/2005.11401', summary: 'Retrieval-Augmented GENERATION for knowledge-intensive tasks.' })];
  assert.deepEqual(searchRows({ query: 'augmented generation', library: summed, inRail: () => false }).map((r) => r.key), ['s1']);
  assert.deepEqual(mentionRows({ query: 'Augmented', library: summed, page: null, pageRow: null }).map((r) => r.key), ['s1']);
  assert.deepEqual(attachRows({ query: 'knowledge lewis', library: summed }).map((r) => r.key), ['s1']);
});

test('hitMaps and hitsFor: the main process\'s answer, used for its own query, and for one typed on from it while the next is on its way (2026-11-11)', async () => {
  const { hitMaps, hitsFor } = await load();
  const hits = hitMaps(answer('Beyond the', ['p1', 'n1'], ['ws1']));
  assert.equal(hits.query, 'beyond the', 'lowercased, as the needle is');
  assert.deepEqual([...hits.items.keys()], ['p1', 'n1']);
  assert.deepEqual(hits.items.get('n1'), { order: 1, field: 'body', fuzzy: false, snippet: '…n1…' });
  assert.ok(hits.workspaces.has('ws1'));
  assert.equal(hitsFor(hits, 'beyond the'), hits);
  assert.equal(hitsFor(hits, 'beyond the desk'), hits, 'typed on: kept until the answer for it comes');
  assert.equal(hitsFor(hits, 'beyond'), null, 'typed back: not the answer for it');
  assert.equal(hitsFor(hits, 'colbert'), null);
  assert.equal(hitsFor(null, 'x'), null);
  assert.deepEqual([...hitMaps(null).items.keys()], []);
});

test('the sidebar\'s search: a row found only by the main process\'s search comes after the rows its name finds, in that search\'s order; without it, as before (MATH-29)', async () => {
  const { searchRows, hitMaps } = await load();
  const inRail = (id) => id === 'p1';
  const bodies = hitMaps(answer('retrieval', ['p1', 'n1', 'w1']));
  const found = searchRows({ query: 'retrieval', library, inRail, bodies });
  assert.deepEqual(found.map((r) => r.key), ['w1', 'p1', 'n1'], 'the name match first, then the rest in the search\'s order (relevance, not the library\'s)');
  assert.deepEqual(found.map((r) => r.tag), ['link', 'here', 'md · note'], 'a row found by its text looks like any other');
  assert.deepEqual(found.map((r) => Object.keys(r).sort()), found.map(() => ['key', 'kind', 'name', 'row', 'tag']), 'no snippet');
  // Since 2026-11-22 a name holding some of the words ("Contextual Retrieval") is listed too, before what holds them only in its text.
  assert.deepEqual(searchRows({ query: 'PASSAGE Retrieval', library, inRail, bodies: hitMaps(answer('passage retrieval', ['p1'])) }).map((r) => r.key), ['w1', 'p1'], 'in any case');
  assert.deepEqual(searchRows({ query: 'passage retrieval', library, inRail }).map((r) => r.key), ['w1'], 'no answer: only names, places, kinds and summaries');
  assert.deepEqual(searchRows({ query: 'passage retrieval', library, inRail, bodies: hitMaps(answer('colbert', ['p1'])) }).map((r) => r.key), ['w1'], 'an answer for another query is not used');
  for (const query of ['retrieval', 'colbert', 'import', '', 'xyz']) {
    const before = searchRows({ query, library, inRail }).map((r) => r.key);
    assert.deepEqual(searchRows({ query, library, inRail, bodies: null }).map((r) => r.key), before, query);
    assert.deepEqual(searchRows({ query, library, inRail, bodies: hitMaps(answer(query)) }).map((r) => r.key), before, query);
  }
  assert.deepEqual(searchRows({ query: '', library, inRail, bodies }).map((r) => r.key), ['g1', 'w1', 'c1', 'f1'], 'empty: the same four');
  // An address or a path goes to the main process as before; what things say plays no part.
  const address = 'https://example.org/new-page';
  const withAddress = hitMaps(answer(address, ['n1']));
  assert.deepEqual(searchRows({ query: address, library, inRail, bodies: withAddress, found: undefined }), []);
  assert.deepEqual(searchRows({ query: '/Users/h/ColBERT.pdf', library, inRail, bodies: hitMaps(answer('/Users/h/ColBERT.pdf', ['n1'])), found: { row: library[1], found: {}, error: null } }).map((r) => r.key), ['p1']);
});

test('the @ menu: library rows and workspaces found only by what they say come after the ones their names find, within the same caps (MATH-29)', async () => {
  const { mentionRows, hitMaps } = await load();
  const workspaces = [
    { id: 'a', name: 'Late interaction', above: [] },
    { id: 'b', name: 'Reading', above: [] },
    { id: 'c', name: 'Writing', above: ['Reading'] },
    { id: 'd', name: 'Here', above: [] },
  ];
  const bodies = hitMaps(answer('late interaction', ['p1'], ['c', 'd']));
  const menu = mentionRows({ query: 'late interaction', library, page: null, pageRow: null, workspaces, hereId: 'd', bodies });
  assert.deepEqual(menu.map((r) => r.key), ['ws:a', 'ws:c', 'p1'], 'the workspace by its name, then the one by its document (never the one you are in), then the paper by its text');
  assert.deepEqual(menu[1], { kind: 'workspace', key: 'ws:c', id: 'c', name: 'Writing', above: ['Reading'] }, 'a workspace found by its document looks like any other');
  assert.deepEqual(mentionRows({ query: 'Late Interaction', library, page: null, pageRow: null, workspaces, hereId: 'd' }).map((r) => r.key), ['ws:a'], 'no answer: names only');
  assert.deepEqual(mentionRows({ query: 'LATE INTERACTION', library, page: null, pageRow: null, workspaces, hereId: 'd', bodies }).map((r) => r.key), ['ws:a', 'ws:c', 'p1'], 'case does not matter');
  assert.deepEqual(mentionRows({ query: 'retrieval', library, page: null, pageRow: null, workspaces, bodies: hitMaps(answer('retrieval', ['w1'], ['c'])) }).map((r) => r.key), ['w1', 'ws:c'], 'the page by its name, then a workspace by its document (2026-11-22: names first)');
  // Hudson's case: a paper another project holds, named by its file, found by a typo'd author (2026-11-11).
  const arxiv = row('ax', '2603.19504v1', 'pdf', ['paper'], { url: 'https://arxiv.org/abs/2603.19504' });
  assert.deepEqual(mentionRows({ query: 'irene hau', library: [...library, arxiv], page: null, pageRow: null, here: new Set(['p1']), bodies: hitMaps(answer('irene hau', ['ax'])) }).map((r) => r.key), ['ax']);

  // Ten library rows at most, and six workspaces at most: what is found by name fills them first.
  const named = Array.from({ length: 10 }, (_, i) => row(`m${i}`, `Interaction ${i}`, 'website', [], { url: `https://example.org/${i}` }));
  const capped = mentionRows({ query: 'interaction', library: [row('t1', 'Talk', 'website', [], { url: 'https://example.org/t' }), ...named], page: null, pageRow: null, bodies: hitMaps(answer('interaction', ['t1'])) });
  assert.deepEqual(capped.map((r) => r.key), named.map((r) => r.id), 'the row found by its text is past the ten');
  assert.deepEqual(mentionRows({ query: 'interaction', library: [row('t1', 'Talk', 'website'), ...named.slice(0, 9)], page: null, pageRow: null, bodies: hitMaps(answer('interaction', ['t1'])) }).map((r) => r.key).slice(-1), ['t1'], 'with room, it is last');
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, name: `Interaction ${i}`, above: [] }));
  const spaces = (list) => mentionRows({ query: 'interaction', library: [], page: null, pageRow: null, workspaces: list, bodies: hitMaps(answer('interaction', [], ['z'])) }).filter((r) => r.kind === 'workspace').map((r) => r.id);
  assert.deepEqual(spaces([{ id: 'z', name: 'Zed', above: [] }, ...many]), many.map((w) => w.id), 'six by name; the one by its document is past the cap');
  assert.deepEqual(spaces([{ id: 'z', name: 'Zed', above: [] }, ...many.slice(0, 2)]), ['n0', 'n1', 'z']);
});

test('"Add from library": every word in the name, place, kind or summary first; then what the main process\'s search found, in its order (MATH-29)', async () => {
  const { attachRows, hitMaps } = await load();
  const dated = library.map((r, i) => ({ ...r, last_edited: `2026-09-${String(10 + i).padStart(2, '0')}T00:00:00Z` }));
  const bodies = hitMaps(answer('retrieval', ['n1', 'p1', 'i1']));
  assert.deepEqual(attachRows({ query: 'retrieval', library: dated, bodies }).map((r) => r.key), ['w1', 'n1', 'p1'], 'the name match, then the text matches in the search\'s order; never a picture');
  assert.deepEqual(attachRows({ query: 'colbert late', library: dated, bodies: hitMaps(answer('colbert late', ['p1'])) }).map((r) => r.key), ['p1'], 'one word in the name, the other in the text');
  assert.deepEqual(attachRows({ query: 'Late Interaction', library: dated, bodies: hitMaps(answer('late interaction', ['p1'])) }).map((r) => r.key), ['p1'], 'case does not matter');
  assert.deepEqual(attachRows({ query: 'retrieval', library: dated, bodies, taken: ['p1'] }).map((r) => r.key), ['w1', 'n1'], 'what is attached already stays out');
  assert.deepEqual(attachRows({ query: 'colbert late', library: dated }).map((r) => r.key), [], 'no answer: as before');
  for (const query of ['', 'c', 'retrieval contextual']) {
    assert.deepEqual(attachRows({ query, library: dated, bodies: null }).map((r) => r.key), attachRows({ query, library: dated }).map((r) => r.key), query);
  }
  assert.deepEqual(attachRows({ query: '', library: dated, bodies }).map((r) => r.key), attachRows({ query: '', library: dated }).map((r) => r.key), 'empty: the newest, as before');
});

test('looksAddable: a web address typed without https:// is one, a file\'s bare name is not (2026-10-06)', async () => {
  const { looksAddable } = await load();
  for (const yes of ['github.com', 'github.com/anthropics/claude-code', 'www.example.org/a?b=1', 'example.co.uk']) assert.equal(looksAddable(yes), true, yes);
  for (const no of ['notes.md', 'paper.pdf', 'localhost', 'hello']) assert.equal(looksAddable(no), false, no);
});

test('search: a bare address is still found as text in the library first, then the row the main process found for it (2026-10-06)', async () => {
  const { searchRows } = await load();
  const inRail = () => false;
  const pages = [row('w1', 'Contextual Retrieval', 'website', [], { url: 'https://www.anthropic.com/news/contextual-retrieval' })];
  assert.deepEqual(searchRows({ query: 'anthropic.com', library: pages, inRail }).map((r) => r.key), ['w1']);
  const fresh = { found: { name: 'anthropic.com', type: 'website', tags: [], url: 'https://anthropic.com/' } };
  assert.deepEqual(searchRows({ query: 'anthropic.com', library: pages, inRail, found: fresh }).map((r) => [r.kind, r.key]), [['item', 'w1'], ['fresh', 'fresh:anthropic.com']]);
});

/* -------------------------------------------------------- ranked before the cut (MATH-59) */

test('@List puts a note named List first even with ten older rows whose summaries say "list" (MATH-59)', async () => {
  const { mentionRows, searchRows, hitMaps } = await load();
  const older = Array.from({ length: 10 }, (_, i) => row(`o${i}`, `Older ${i}`, 'md', ['note'], { summary: `This bug report lists issue ${i}; a TODO list.` }));
  const named = [
    ...older,
    row('a1', 'Shopping', 'website', [], { url: 'https://example.org/lists/shopping' }),
    row('b1', 'Reading list', 'md', ['note']),
    row('l1', 'List', 'md', ['note']),
  ];
  const menu = mentionRows({ query: 'List', library: named, page: null, pageRow: null }).filter((r) => r.kind === 'item');
  assert.equal(menu.length, 10, 'still ten');
  assert.deepEqual(menu.slice(0, 3).map((r) => r.key), ['l1', 'b1', 'a1'], 'a name that starts with it, a name that holds it, then its place, then summaries');
  assert.deepEqual(menu.slice(3).map((r) => r.key), older.slice(0, 7).map((r) => r.id), 'summaries after, in library order, cut after sorting');
  const bodies = hitMaps(answer('list', ['o9']));
  const only = [row('x1', 'Said list', 'website', [], { url: 'https://example.org/x' }), row('x2', 'Quiet', 'website', [], { url: 'https://example.org/y' })];
  assert.deepEqual(mentionRows({ query: 'list', library: [...only, ...older], page: null, pageRow: null, bodies }).filter((r) => r.kind === 'item').map((r) => r.key)[0], 'x1', 'what only its text holds stays last');
  assert.deepEqual(searchRows({ query: 'list', library: named, inRail: () => false }).map((r) => r.key).slice(0, 3), ['l1', 'b1', 'a1'], 'the sidebar\'s search ranks the same way, uncut');
  assert.equal(searchRows({ query: 'list', library: named, inRail: () => false }).length, 13);
});

/* -------------------------------------------------------- notes let go of (MATH-58) */

test('a note trashed from its only workspace is not in the @ menu nor the search; a paper in no workspace is (MATH-58)', async () => {
  const { letGoNotes, mentionRows, searchRows } = await load();
  const lib = [
    row('n1', 'Old plan', 'md', ['note']),
    row('n2', 'Old ideas', 'md', ['note']),
    row('n3', 'Old card note', 'md', ['note']),
    row('p9', 'Old paper', 'pdf', ['paper'], { path: '/Users/h/old.pdf' }),
  ];
  // n1 made in a and trashed there; n2 trashed from a but still in b's context; n3 a post-it's +Note, in no workspace ever;
  // p9 trashed from a, a paper.
  const notes = [{ id: 'n1', workspaceId: 'a' }, { id: 'n2', workspaceId: 'a' }, { id: 'n3', workspaceId: null }];
  const workspaces = [
    { id: 'a', context: [], removed: ['n1', 'n2', 'p9'], children: [{ id: 'b', context: ['n2'], removed: [], children: [] }] },
  ];
  const gone = letGoNotes({ workspaces, notes });
  assert.deepEqual([...gone], ['n1'], 'only the note no workspace holds any more');
  const findable = lib.filter((r) => !gone.has(r.id));
  assert.deepEqual(mentionRows({ query: 'old', library: findable, page: null, pageRow: null }).map((r) => r.key), ['n2', 'n3', 'p9']);
  assert.deepEqual(searchRows({ query: 'old', library: findable, inRail: () => false }).map((r) => r.key), ['n2', 'n3', 'p9']);
  assert.ok(lib.some((r) => r.id === 'n1'), 'the library keeps it');
  // Brought back into a workspace, it is found again; made in a workspace that did not throw it away, it was never gone.
  assert.equal(letGoNotes({ workspaces: [{ ...workspaces[0], context: ['n1'], removed: ['n2', 'p9'] }], notes }).has('n1'), false);
  assert.equal(letGoNotes({ workspaces: [workspaces[0], { id: 'c', context: [], removed: [], children: [] }], notes: [{ id: 'n1', workspaceId: 'c' }] }).has('n1'), false);
  assert.equal(letGoNotes({ workspaces: [], notes }).size, 0, 'nothing trashed, nothing let go');
});

test('the Library panel with a chip on (2026-10-09): Recent is the last edited of that kind alone; a search sees only that kind', async () => {
  const { libraryPanelRows, LIBRARY_RECENT } = await load();
  const inRail = () => false;
  const day = (n) => new Date(Date.UTC(2026, 9, n)).toISOString();
  // 60 notes, all edited after every paper, so an unfiltered Recent holds no paper at all
  const notes = Array.from({ length: 60 }, (_, i) => row(`n${i}`, `Note ${i} on retrieval`, 'md', ['note'], { last_edited: day(10 + (i % 15)) }));
  const papers = [3, 1, 5, 2, 4].map((n) => row(`p${n}`, `Retrieval paper ${n}`, 'pdf', ['paper'], { last_edited: day(n) }));
  const all = [...papers, ...notes, row('i1', 'Attachment 1', 'image', [], { last_edited: day(30) })];
  const recent = libraryPanelRows({ query: '', library: all, inRail });
  assert.equal(recent.length, LIBRARY_RECENT);
  assert.ok(recent.every((r) => r.row.type === 'md'), 'All: forty notes, no picture');
  const papersRecent = libraryPanelRows({ query: '', library: all, chip: 'papers', inRail });
  assert.deepEqual(papersRecent.map((r) => r.key), ['p5', 'p4', 'p3', 'p2', 'p1'], 'the five papers, most recently edited first');
  assert.equal(libraryPanelRows({ query: '', library: all, chip: 'notes', inRail }).length, LIBRARY_RECENT, 'a chip\'s Recent still shows up to forty');
  const typed = libraryPanelRows({ query: 'retrieval', library: all, chip: 'papers', inRail });
  assert.deepEqual(typed.map((r) => r.key).sort(), ['p1', 'p2', 'p3', 'p4', 'p5'], 'a matching note is left out');
  assert.ok(libraryPanelRows({ query: 'retrieval', library: all, inRail }).some((r) => r.key === 'n0'), 'and found under All');
  assert.deepEqual(libraryPanelRows({ query: 'Note 1', library: all, chip: 'papers', inRail }), [], 'nothing of that kind matches');
  // a pasted link is the main process's answer whatever chip is on
  const fresh = libraryPanelRows({ query: 'https://example.org/new', library: all, chip: 'papers', inRail, found: { row: null, found: { name: 'New page', type: 'website', tags: [] } } });
  assert.deepEqual(fresh.map((r) => r.kind), ['fresh']);
});

// The sidebar mockup's add picker (Hudson, 2026-10-15: desktop engelbart-sidebar-mockup.html): several links or paths
// pasted into "Upload URL or path" at once, each judged by its spelling; what is not one says why.
test('parseSources: several at once, split on commas, lines or spaces; a path keeps its spaces; each one that is not says why', async () => {
  const { parseSources } = await load();
  const of = (raw) => parseSources(raw).map((one) => [one.text, one.ok]);
  assert.deepEqual(of('example.org, https://a.com/x\n~/papers/x.pdf'), [['example.org', true], ['https://a.com/x', true], ['~/papers/x.pdf', true]]);
  assert.deepEqual(of('github.com/o/r arxiv:2310.05292 doi:10.1145/3544548.3580919'), [['github.com/o/r', true], ['arxiv:2310.05292', true], ['doi:10.1145/3544548.3580919', true]]);
  assert.deepEqual(of('~/Desktop/Screen Shot 2026-10-15.png'), [['~/Desktop/Screen Shot 2026-10-15.png', true]], 'a screenshot\'s name has spaces');
  assert.deepEqual(of('~/a.pdf ~/b.pdf'), [['~/a.pdf', true], ['~/b.pdf', true]]);
  assert.deepEqual(of('github.com notes.md'), [['github.com', true], ['notes.md', false]], 'a file\'s bare name is not an address');
  // A path with spaces is tried whole first; if nothing is there, its words are tried one by one (`split`).
  const [both] = parseSources('~/notes/plan.md notes.md');
  assert.equal(both.text, '~/notes/plan.md notes.md');
  assert.deepEqual(both.split.map((one) => [one.text, one.ok]), [['~/notes/plan.md', true], ['notes.md', false]]);
  assert.equal(parseSources('~/a.pdf').at(0).split, undefined);
  assert.equal(parseSources('notes.md')[0].why, '"notes.md" is not a link or a path');
  assert.deepEqual(parseSources('  \n , '), []);
});

test('the @ menu offers the whole library, what this workspace holds first, then the rest (2026-10-16)', async () => {
  const { mentionRows } = await load();
  const lib = [
    row('a', 'Zebra elsewhere', 'md', ['note'], { project_id: 'other' }),
    row('b', 'Zebra outside any project', 'md', [], { project_id: null }),
    row('c', 'Zebra here', 'md', ['note'], { project_id: 'mine' }),
    row('d', 'Other here', 'pdf', ['paper']),
  ];
  const items = (rows) => rows.filter((r) => r.kind === 'item').map((r) => r.key);
  const here = new Set(['c', 'd']);
  assert.deepEqual(items(mentionRows({ query: 'zeb', library: lib, here })), ['c', 'a', 'b'], 'typed: here first, then every other match');
  assert.deepEqual(items(mentionRows({ query: '', library: lib, here })), ['c', 'd', 'a', 'b'], 'nothing typed: the same order');
  assert.deepEqual(items(mentionRows({ query: 'zeb', library: lib })), ['a', 'b', 'c'], 'without `here`, the library\'s order');
  const bodies = { query: 'zeb', items: new Map([['d', { order: 0 }]]), workspaces: new Map() };
  assert.deepEqual(items(mentionRows({ query: 'zeb', library: lib, here, bodies })), ['c', 'a', 'b', 'd'], 'found only by what it says: after every name, even here');
  assert.deepEqual(items(mentionRows({ query: 'zebra outside', library: lib, here })), ['b'], 'words with a space between them; a name with only some of them is not offered when one has them all (2026-11-22)');
  assert.deepEqual(items(mentionRows({ query: 'zebra inside', library: lib, here })), ['c', 'a', 'b'], 'when none has them all, the names with some, here first (2026-11-22)');
});

test('the @ menu stays open past a space while the search finds the words in what is known about a thing or in its notes, never for running text alone (2026-11-11)', async () => {
  const { contentHolds, hitMaps } = await import(require('node:url').pathToFileURL(require('node:path').join(__dirname, '../src/renderer/model/rail.js')).href);
  const answer = (query, items) => hitMaps({ query, items, workspaces: [] });
  // `@irene hau`: the paper's authors, with a typo, are in what is known about it.
  assert.equal(contentHolds(answer('irene hau', [{ id: 'p', field: 'about', fuzzy: true }]), 'irene hau'), true);
  assert.equal(contentHolds(answer('voice notes', [{ id: 'p', field: 'notes' }]), 'voice notes'), true, 'the person\'s note on it');
  assert.equal(contentHolds(answer('beyond the desk', [{ id: 'p', field: 'name' }]), 'Beyond the Desk '), true, 'any case, a space after');
  // Found only in a thing's text: writing, not a search.
  assert.equal(contentHolds(answer('wrote that the', [{ id: 'p', field: 'body' }]), 'wrote that the'), false);
  assert.equal(contentHolds(answer('irene', [{ id: 'p', field: 'about' }]), 'irene h'), true, 'the answer it goes on from holds it while the next is on its way');
  assert.equal(contentHolds(answer('irene', [{ id: 'p', field: 'about' }]), 'other words'), false, 'an answer for something else does not');
  assert.equal(contentHolds(answer('a b c d e f', [{ id: 'p', field: 'about' }]), 'a b c d e f'), false, 'six words are a sentence');
  assert.equal(contentHolds(null, 'irene hau'), false);
  assert.equal(contentHolds(answer('', []), ''), false);
});
