'use strict';

// Search over what things say (2026-11-11, store/search.cjs): one full-text document per library row in PGlite, built from
// its name, what is known about it, the person's ink on it and its text, and one ranked query with typos for every
// surface. The first test is Hudson's case: arXiv 2603.19504, a pdf named by its file ("2603.19504v1"), held by another
// project than the one searched from, annotated; "irene hau" and "beyond the desk" found nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const search = require('../src/main/store/search.cjs');
const pageTexts = require('../src/main/context/page-texts.cjs');

const homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-search-')));
const layout = ensureHome(homeDir);
let ctx;

test.before(async () => {
  ctx = { homeDir, root: layout.root, dataRoot: layout.testRoot, libraryDb: await db.openLibraryDb(layout.testRoot) };
});
test.after(async () => {
  await db.closeAll();
});

const insert = (name, more) => ctx.libraryDb.insert({ id: randomUUID(), name, ...more });
const ids = (answer) => answer.items.map((hit) => hit.id);
const writeInk = (id, ink) => {
  const file = path.join(ctx.dataRoot, 'annotations', `${id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ink));
};

// The start of the paper's text as the sweep's text pass reads it (pdf-text.cjs, one line per printed line).
const ARXIV_TEXT = [
  'Beyond the Desk: Barriers and Future Opportunities for AI to',
  'Assist Scientists in Embodied Physical Tasks',
  'Irene Hou', 'UC San Diego', 'La Jolla, CA, USA', 'ihou@ucsd.edu',
  'Alexander Qin', 'UC San Diego',
  'Figure 1: Via interviews with 12 scientific practitioners working in labs and field sites,',
  ...Array.from({ length: 400 }, (_, i) => (i === 300 ? 'Primate cognition labs improvise their own centrifuge parts.' : `Body line ${i} on fusion and biochemistry benches.`)),
].join('\n');

test('the arXiv case: a pdf named by its file, held by another project, annotated, is found by its title, by an author with a typo, and by a note', async () => {
  const holder = await projects.createProject(ctx, 'Hardware');
  const searcher = await projects.createProject(ctx, 'Exploration');
  const there = await projects.createWorkspace(ctx, holder.id, { name: 'Mockup' });
  const file = path.join(ctx.dataRoot, 'assets', 'pdfs', 'paper.pdf');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '%PDF-1.4 not read here: the sweep keeps its text');
  const paper = await insert('2603.19504v1', { type: 'pdf', tags: ['paper'], path: file, url: 'https://arxiv.org/abs/2603.19504', source: 'web' });
  await ctx.libraryDb.setText(paper.id, ARXIV_TEXT, 1);
  await projects.setWorkspaceContext(ctx, holder.id, there.id, [paper.id]);
  writeInk(paper.id, { 9: [{ id: 'm1', rects: [{ x: 0, y: 0, w: 1, h: 1 }], text: 'No one likes to do documentation when you are actually working.', note: 'Physical documentation is a hassle, so voice notes with auto-categorization may be the move' }],
    1: [{ id: 'm2', rects: [], text: 'embodied physical tasks', asks: [{ id: 'a1', question: 'what does this mean', answer: 'A study of twelve scientists [Beyond the Desk p. 1](/Users/someone/.engelbart/assets/pdfs/x.pdf#find=three)' }] }] });
  // Other things the library holds, some sharing a word or two.
  await insert('How desk work happens', { type: 'md', path: path.join(homeDir, 'desk.md') });
  fs.writeFileSync(path.join(homeDir, 'desk.md'), '# How desk work happens\nA desk, and work beyond it.');
  await insert('Irene notes', { type: 'website', url: 'https://example.org/irene' });

  const title = await search.searchLibrary(ctx, 'beyond the desk', { projectId: searcher.id });
  assert.equal(title.items[0].id, paper.id, 'first: its title is the start of its text, read as what is known about it');
  assert.equal(title.items[0].field, 'about');
  assert.equal(title.items[0].fuzzy, false);
  assert.match(title.items[0].snippet, /Beyond the Desk/);

  const typo = await search.searchLibrary(ctx, 'irene hau', { projectId: searcher.id });
  assert.equal(typo.items[0].id, paper.id, '"hau" is one letter from "hou", and the two words stand together in the paper');
  assert.equal(typo.items[0].fuzzy, true);
  assert.equal((await search.searchLibrary(ctx, 'Irene Hou')).items[0].id, paper.id, 'as printed, in any case');

  const note = await search.searchLibrary(ctx, 'voice notes');
  assert.deepEqual(ids(note), [paper.id], 'by a note on a highlight');
  assert.equal(note.items[0].field, 'notes');
  assert.match(note.items[0].snippet, /voice notes with auto-categorization/);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'twelve scientists')), [paper.id], 'by an @bart answer on a highlight');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'someone engelbart assets')), [], 'not by the address an answer cites');
  const deep = await search.searchLibrary(ctx, 'primate cognition');
  assert.deepEqual(ids(deep), [paper.id], 'by its text, far past its start');
  assert.equal(deep.items[0].field, 'body');
  assert.match(deep.items[0].snippet, /^….*Primate cognition labs improvise/);
  assert.deepEqual(ids(await search.searchLibrary(ctx, '2603.19504')), [paper.id], 'by its name, which is the arXiv id');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'arxiv.org/abs/2603')), [paper.id], 'by its address, typed halfway');
});

test('fold, edit distance and the typo allowance (Elasticsearch AUTO: none under 3 letters, 1 up to 5, 2 from 6)', () => {
  assert.equal(search.fold('Hôu’s “Naïve” ﬁle — Ève'), 'hou\'s "naive" file - eve');
  assert.equal(search.editDistance('hau', 'hou', 1), 1);
  assert.equal(search.editDistance('teh', 'the', 1), 1, 'a transposition is one edit');
  assert.equal(search.editDistance('kitten', 'sitting', 2), 2 + 1, 'past the bound: max + 1');
  assert.deepEqual([search.editsFor('ab'), search.editsFor('hau'), search.editsFor('irene'), search.editsFor('embodied')], [0, 1, 1, 2]);
  const terms = new Map([[3, [{ word: 'hou', count: 2 }, { word: 'has', count: 900 }, { word: 'hat', count: 3 }]], [4, [{ word: 'haul', count: 1 }]]]);
  assert.deepEqual(search.typoVariants('hau', terms), ['has', 'hat', 'hou'], 'one edit; the most common first; "haul" is found as the word "hau" starts');
  assert.deepEqual(search.typoVariants('ha', terms), [], 'two letters: no typo is guessed');
  assert.deepEqual(search.typoVariants('2603', terms), [], 'only words of letters');
});

test('every kind of thing is found by what it says: a page\'s kept words, an html copy, an md from disk, a note, a data file; a picture only by its name', async () => {
  const page = await insert('Quiet page', { type: 'website', url: 'https://example.org/quiet' });
  await ctx.libraryDb.setText(page.id, 'Malleable software in the age of LLMs, said [the essay](https://example.org/x).', Date.now());
  const htmlFile = path.join(homeDir, 'saved.html');
  fs.writeFileSync(htmlFile, '<html><head><title>Saved copy</title><meta name="citation_author" content="Geoffrey Litt"><script>var hidden = "zyzzyva";</script></head><body><p>Itemized operating systems, one <b>object</b> at a time.</p></body></html>');
  const html = await insert('saved.html', { type: 'html', path: htmlFile, url: `file://${htmlFile}` });
  const project = await projects.createProject(ctx, 'Notes here');
  const note = await projects.createNote(ctx, project.id, { name: 'Lab notebook', text: 'Pipetting protocols, tacit knowledge, improvised parts at a volcano.' });
  const csvFile = path.join(homeDir, 'problems.csv');
  fs.writeFileSync(csvFile, 'id,title\n1,Requirement elicitation drill\n');
  const csv = await insert('problems.csv', { type: 'csv', path: csvFile });
  const picture = await insert('Whiteboard sketch', { type: 'image', path: path.join(homeDir, 'sketch.png') });

  assert.deepEqual(ids(await search.searchLibrary(ctx, 'malleable software')), [page.id]);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'itemized operating')), [html.id], 'an html copy by its words');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'litt')), [html.id], 'and by its meta tags\' author');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'zyzzyva')), [], 'never by its scripts');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'example.org/x')), [], 'nor by a link\'s address in its words');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'volcano')), [note.id], 'a note written here');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'elicitation')), [csv.id], 'a data file');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'whiteboard')), [picture.id], 'a picture by its name');
  assert.equal((await search.searchLibrary(ctx, 'whiteboard')).items[0].field, 'name');
});

test('ranking: the phrase as typed, then with a typo, then the words anywhere; within each, the name, then what is known, the notes, the text', async () => {
  const marker = 'quokka';
  const filler = 'Navigation and other words a page starts with. '.repeat(20); // past the start a page is known by
  const inBody = await insert('Plain one', { type: 'website', url: 'https://example.org/1' });
  await ctx.libraryDb.setText(inBody.id, `${filler}the ${marker} lantern sits here`, Date.now());
  const inName = await insert(`${marker} lantern atlas`, { type: 'website', url: 'https://example.org/2' });
  const inNotes = await insert('Plain two', { type: 'website', url: 'https://example.org/3' });
  writeInk(inNotes.id, { web: [{ id: 'w1', quote: { exact: `a ${marker} and a lantern`, prefix: '', suffix: '' }, note: '' }] });
  const inSummary = await insert('Plain three', { type: 'website', url: 'https://example.org/4', });
  await ctx.libraryDb.setSummary(inSummary.id, `${marker} lantern, the summary says`, new Date());
  const typoPhrase = await insert('Plain four', { type: 'website', url: 'https://example.org/5' });
  await ctx.libraryDb.setText(typoPhrase.id, `${filler}a quokka lanterm, misspelled where it was printed`, Date.now());

  const found = await search.searchLibrary(ctx, `${marker} lantern`);
  assert.deepEqual(ids(found), [inName.id, inSummary.id, inBody.id, typoPhrase.id, inNotes.id],
    'together as typed: name, what is known, text; then together with a typo; then apart (the note)');
  assert.deepEqual(found.items.map((hit) => hit.field), ['name', 'about', 'body', 'body', 'notes']);
  assert.deepEqual(found.items.map((hit) => hit.fuzzy), [false, false, false, true, false]);
});

test('a typo anywhere is added only when the words as typed found few rows', async () => {
  const many = [];
  for (let i = 0; i < 10; i += 1) {
    const row = await insert(`Wombat ${i}`, { type: 'website', url: `https://example.org/w${i}` });
    many.push(row.id);
  }
  const typoed = await insert('Plain wombet', { type: 'website', url: 'https://example.org/wt' });
  await ctx.libraryDb.setText(typoed.id, 'wombet', Date.now());
  assert.deepEqual(new Set(ids(await search.searchLibrary(ctx, 'wombat'))), new Set(many), 'ten as typed: "wombet" is left out');
  const rare = await insert('Echidna', { type: 'website', url: 'https://example.org/e' });
  const near = await insert('Plain echidma', { type: 'website', url: 'https://example.org/e2' });
  await ctx.libraryDb.setText(near.id, 'echidma', Date.now());
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'echidna')), [rare.id, near.id], 'one as typed: the typo comes after it');
});

test('a document is built again when what it was built from changes, and goes with its row', async () => {
  const row = await insert('Changing', { type: 'website', url: 'https://example.org/changing' });
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'narwhal')), []);
  writeInk(row.id, { web: [{ id: 'n', quote: { exact: 'anything' }, note: 'narwhal tusks' }] });
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'narwhal')), [row.id], 'new ink');
  await ctx.libraryDb.rename(row.id, 'Renamed axolotl');
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'axolotl')), [row.id], 'a new name');
  const unchanged = await search.indexOnce(ctx);
  assert.equal(unchanged.indexed, 0, 'nothing changed, nothing is built');
  await ctx.libraryDb.remove(row.id);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'axolotl')), [], 'gone with its row');
  assert.equal((await ctx.libraryDb.query('select count(*)::int as n from library_search where library_id = $1', [row.id]))[0].n, 0);
});

test('a text too large for one tsvector is cut rather than left unfound; reopening the library keeps the documents', async () => {
  const row = await insert('Enormous', { type: 'website', url: 'https://example.org/enormous' });
  // 500,000 characters of distinct three-character CJK words, 3 bytes each: Postgres refuses it ("string is too long
  // for tsvector (1749996 bytes, max 1048575 bytes)").
  const word = (i) => String.fromCodePoint(0x4e00 + (i % 20000), 0x4e00 + Math.floor(i / 20000), 0x4e00 + ((i * 7) % 20000));
  const parts = ['okapi'];
  for (let i = 0, n = 6; n < 520_000; i += 1) { parts.push(word(i)); n += 4; }
  await ctx.libraryDb.setText(row.id, parts.join(' '), Date.now());
  await assert.rejects(ctx.libraryDb.query("select to_tsvector('simple', $1)", [parts.join(' ').slice(0, 500_000)]), /too long for tsvector/, 'the whole text cannot be one document');
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'okapi')), [row.id], 'its start is still found');
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'enormous')), [row.id], 'and its name');
  const before = await ctx.libraryDb.searchStamps();
  await db.closeDb(path.join(ctx.dataRoot, 'library.pglite'));
  ctx.libraryDb = await db.openLibraryDb(ctx.dataRoot);
  assert.deepEqual(await ctx.libraryDb.searchStamps(), before, 'the schema is added once; nothing is rebuilt or lost');
});

test('with a project, its workspaces are found by their documents too; the whole library is searched whichever project asks', async () => {
  const mine = await projects.createProject(ctx, 'Workspaces searched');
  const draft = await projects.createWorkspace(ctx, mine.id, { name: 'Draft' });
  const nested = await projects.createWorkspace(ctx, mine.id, { name: 'Nested', parentId: draft.id });
  await projects.writeDoc(ctx, mine.id, { kind: 'workspace', workspaceId: draft.id }, 'Notes on the pangolin study.');
  await projects.writeDoc(ctx, mine.id, { kind: 'workspace', workspaceId: nested.id }, 'Pangolins, deeper down.');
  const answer = await search.searchLibrary(ctx, 'pangolin', { projectId: mine.id });
  assert.deepEqual(answer.workspaces.map((w) => w.id), [draft.id, nested.id]);
  assert.match(answer.workspaces[0].snippet, /pangolin study/);
  assert.deepEqual((await search.searchLibrary(ctx, 'pangolin')).workspaces, [], 'no project, no workspaces');
  assert.deepEqual((await search.searchLibrary(ctx, '   ')).items, []);
  // Whatever is typed is read as words, never as query syntax.
  for (const odd of ["don't", 'a & b | !c', '(', "'", '\\', ':*', 'pangolin <-> study', '%_', 'ünïcödé', '漢字', 'x'.repeat(3000), '@#$%^']) {
    const answer = await search.searchLibrary(ctx, odd);
    assert.ok(Array.isArray(answer.items), odd);
  }
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'pangolin <-> study')), [], 'workspaces are not library rows');
});

/* ------------------------------------------------------------- page texts */

const response = (status, type, body) => new Response(body, { status, headers: type ? { 'content-type': type } : {} });

test('pages known by their address are read once for their words; a pdf-to-be, a repository and a file are left alone', async () => {
  const essay = await insert('An essay', { type: 'website', url: 'https://example.org/essay' });
  const json = await insert('An api', { type: 'website', url: 'https://example.org/api' });
  const broken = await insert('Broken', { type: 'website', url: 'https://example.org/broken' });
  const arxiv = await insert('arXiv 2501.00001', { type: 'website', tags: ['paper'], url: 'https://arxiv.org/abs/2501.00001' });
  const repo = await insert('o/r', { type: 'website', tags: ['git'], url: 'https://github.com/o/r' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (url.endsWith('/essay')) return response(200, 'text/html; charset=utf-8', '<html><body><h1>Tapir</h1><p>Read with the <a href="https://example.org/s">Stage</a> session.</p></body></html>');
    if (url.endsWith('/api')) return response(200, 'application/json', '{"tapir":1}');
    return response(503, 'text/html', 'busy');
  };
  const first = await pageTexts.readPageTexts(ctx, { fetch });
  assert.ok(asked.includes(essay.url) && asked.includes(json.url) && asked.includes(broken.url));
  for (const left of [arxiv.url, repo.url]) assert.equal(asked.includes(left), false, left);
  assert.ok(first.kept >= 1 && first.none >= 1 && first.failed >= 1);
  const kept = await ctx.libraryDb.textsFor([essay.id, json.id], 1000);
  assert.match(kept.get(essay.id), /Tapir/);
  assert.equal(kept.has(json.id), false);
  const record = pageTexts.readRecord(ctx);
  assert.equal(record.rows[broken.id].state, 'failed');
  assert.equal(record.rows[broken.id].attempts, 1);
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'tapir')), [essay.id]);

  asked.length = 0;
  await pageTexts.readPageTexts(ctx, { fetch });
  assert.deepEqual(asked.filter((url) => url.startsWith('https://example.org/') && ['/essay', '/api', '/broken'].some((end) => url.endsWith(end))), [broken.url], 'only the failed one is asked again');
  for (let i = 0; i < pageTexts.MAX_ATTEMPTS; i += 1) await pageTexts.readPageTexts(ctx, { fetch });
  asked.length = 0;
  await pageTexts.readPageTexts(ctx, { fetch });
  assert.equal(asked.includes(broken.url), false, `given up after ${pageTexts.MAX_ATTEMPTS} attempts`);
});

/* ------------------------------------------------- the name a web pdf is shown by */

test('a pdf kept from the web, still named by its address, takes its metadata Title (it was listed as "2603.19504v1"); a name anyone gave stays', async () => {
  const library = require('../src/main/store/library.cjs');
  const file = (name) => { const at = path.join(ctx.dataRoot, 'assets', 'pdfs', `${name}.pdf`); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, '%PDF-1.4'); return at; };
  const arxiv = await insert('2603.19504v1', { type: 'pdf', tags: ['paper'], path: file('a1'), url: 'https://arxiv.org/abs/2603.19504', titled: library.TITLE_RULES });
  const plain = await insert('report', { type: 'pdf', path: file('a2'), url: 'https://example.org/files/report.pdf', titled: library.TITLE_RULES });
  const named = await insert('My reading copy', { type: 'pdf', path: file('a3'), url: 'https://arxiv.org/abs/2603.11111', titled: library.TITLE_RULES });
  const noTitle = await insert('2603.22222v2', { type: 'pdf', path: file('a4'), url: 'https://arxiv.org/abs/2603.22222', titled: library.TITLE_RULES });
  const titles = { [arxiv.path]: 'Beyond the Desk: Barriers and Future Opportunities for AI to Assist Scientists in Embodied Physical Tasks', [plain.path]: 'Quarterly Report', [named.path]: 'Something Else', [noTitle.path]: '' };
  const before = await ctx.libraryDb.get(arxiv.id);
  const report = await library.describeRows(ctx, { pdfTitle: async (at) => titles[at] ?? '' });
  const after = async (row) => (await ctx.libraryDb.get(row.id)).name;
  assert.equal(await after(arxiv), titles[arxiv.path]);
  assert.equal(await after(plain), 'Quarterly Report');
  assert.equal(await after(named), 'My reading copy', 'named by someone: kept');
  assert.equal(await after(noTitle), '2603.22222v2', 'no Title: kept');
  assert.deepEqual(report.renamed.map((r) => r.id).filter((id) => [arxiv.id, plain.id, named.id, noTitle.id].includes(id)).sort(), [arxiv.id, plain.id].sort());
  const now = await ctx.libraryDb.get(arxiv.id);
  assert.deepEqual([now.last_edited, now.titled, now.summary], [before.last_edited, before.titled, before.summary], 'only its name: no edit, the title rules\' version as it was');
  assert.equal(library.TITLE_RULES, 1, 'not bumped: that would run the rules again over every md an import named');
  assert.equal((await search.searchLibrary(ctx, 'beyond the desk barriers')).items[0].id, arxiv.id, 'and search finds it by that name');
});

test('a page as the Stage drew it keeps its words when they say more than a fetch read (keepRenderedText)', async () => {
  const app = await insert('A script-built page', { type: 'website', url: 'https://example.org/app#top' });
  assert.equal(await pageTexts.keepRenderedText(ctx, 'https://www.example.org/app/', 'Loading…'), app.id, 'found by its address however it is spelled');
  assert.equal(await pageTexts.keepRenderedText(ctx, 'https://example.org/app', 'Load'), null, 'less than what is kept: left');
  assert.equal(await pageTexts.keepRenderedText(ctx, 'https://example.org/app', 'Loading… then the capybara dashboard, drawn by its scripts'), app.id);
  assert.equal(await pageTexts.keepRenderedText(ctx, 'https://example.org/not-in-the-library', 'words'), null);
  await search.refreshIndex(ctx);
  assert.deepEqual(ids(await search.searchLibrary(ctx, 'capybara dashboard')), [app.id]);
});
