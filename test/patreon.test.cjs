'use strict';

// The Patreon posts the person pays for (2026-12-18): the post as Markdown and the cache (src/main/patreon/posts.cjs), the
// fetch with the Stage's sign-in or Chrome's (patreon.cjs), the MCP server (mcp.cjs), every agent given it, and Chat's
// quote of a post checked against the post as kept.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../src/main/patreon/posts.cjs');
const { createPatreon, postsUrl, patreonApi, DEFAULT_CREATORS } = require('../src/main/patreon/patreon.cjs');
const M = require('../src/main/patreon/mcp.cjs');
const activity = require('../src/main/bart/activity.cjs');
const { codexOverrides } = require('../src/main/build/runner.cjs');

const scratch = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `engelbart-patreon-${name}-`));
const p = (...content) => ({ type: 'paragraph', content });
const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });
const doc = (...content) => JSON.stringify({ type: 'doc', content });

/* ------------------------------------------------------------------ the post as Markdown */

test('docText: Patreon\'s editor document as Markdown: headings, marks, links, lists, quotes, breaks, pictures', () => {
  const body = doc(
    { type: 'heading', attrs: { level: 2 }, content: [t('Why ratchets')] },
    p(t('A '), t('field', { type: 'italic' }), t(' is about '), t('ratcheting ', { type: 'bold' }), t('(see '), t('the essay', { type: 'link', attrs: { href: 'https://numinous.productions/ttft/' } }), t(').')),
    { type: 'orderedList', attrs: { order: 3 }, content: [{ type: 'listItem', content: [p(t('Insight'))] }, { type: 'listItem', content: [p(t('Systems'))] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('nested'))] }] }] }] },
    { type: 'blockquote', content: [p(t('first')), p(t('second'))] },
    p(t('line one'), { type: 'hardBreak' }, t('line two')),
    { type: 'image', attrs: { src: 'https://c10.patreonusercontent.com/x.png?token-time=1', caption: 'A poster' } },
    { type: 'image', attrs: { src: 'https://c10.patreonusercontent.com/y.png' } },
    p(t('a link to a script', { type: 'link', attrs: { href: 'javascript:alert(1)' } })),
    { type: 'mystery', content: [p(t('kept anyway'))] },
    p(),
  );
  assert.equal(P.docText(body), [
    '## Why ratchets',
    'A *field* is about **ratcheting** (see [the essay](https://numinous.productions/ttft/)).',
    '3. Insight\n4. Systems',
    '- one\n  - nested',
    '> first\n>\n> second',
    'line one\nline two',
    '[Image: A poster]',
    '[Image]',
    'a link to a script',
    'kept anyway',
  ].join('\n\n'));
  assert.equal(P.docText('not json'), '');
  assert.equal(P.docText(null), '');
});

test('postRecord: the editor document first, else the HTML; a post the sign-in cannot open keeps its title alone', () => {
  const open = P.postRecord({ id: '174603218', type: 'post', attributes: { title: ' Back to the lab ', published_at: '2026-11-06T22:38:18.000+00:00', edited_at: '2026-11-07T01:00:00.000+00:00', url: 'https://www.patreon.com/quantumcountry/posts/back-to-lab-174603218', current_user_can_view: true, post_type: 'text_only', content: '<p>old html</p>', content_json_string: doc(p(t('Last fall, I went on leave.'))) } });
  assert.deepEqual(open, { id: '174603218', title: 'Back to the lab', published: '2026-11-06T22:38:18.000+00:00', edited: '2026-11-07T01:00:00.000+00:00', url: 'https://www.patreon.com/quantumcountry/posts/back-to-lab-174603218', type: 'text_only', canView: true, text: 'Last fall, I went on leave.' });
  const html = P.postRecord({ id: '1', attributes: { title: 'Old', current_user_can_view: true, content: '<p>One &amp; two</p><p>A <a href="https://x.org/a">link</a><br>next</p><ul><li>item</li></ul>' } });
  assert.equal(html.text, 'One & two\n\nA [link](https://x.org/a)\nnext\n\n- item');
  assert.equal(html.url, 'https://www.patreon.com/posts/1', 'an address made from the id when none is given');
  const locked = P.postRecord({ id: '176883614', attributes: { title: 'Quote Leap', current_user_can_view: false, post_type: 'text_only', content: null, content_json_string: null, url: 'https://www.patreon.com/quantumcountry/posts/quote-leap-176883614' } });
  assert.deepEqual([locked.canView, locked.text], [false, '']);
  const video = P.postRecord({ id: '2', attributes: { title: 'Interview', current_user_can_view: true, post_type: 'video_embed', content_json_string: doc(p(t('Notes'))), embed: { url: 'https://youtu.be/x', subject: 'Joe Walker' } } });
  assert.deepEqual(video.embed, { url: 'https://youtu.be/x', subject: 'Joe Walker' });
});

test('postIdOf: a post\'s id from its address, its id, or nothing', () => {
  assert.equal(P.postIdOf('https://www.patreon.com/quantumcountry/posts/quote-leap-176883614'), '176883614');
  assert.equal(P.postIdOf('https://www.patreon.com/posts/176883614'), '176883614');
  assert.equal(P.postIdOf('https://patreon.com/posts/back-to-lab-174603218/'), '174603218');
  assert.equal(P.postIdOf('174603218'), '174603218');
  assert.equal(P.postIdOf('https://example.org/posts/back-to-lab-174603218'), '', 'Patreon\'s own addresses only');
  assert.equal(P.postIdOf('Back to the lab'), '');
});

/* ------------------------------------------------------------------ the cache and finding posts */

const CAMPAIGN = { id: '2538749', vanity: 'quantumcountry', name: 'Andy Matuschak', url: 'https://www.patreon.com/quantumcountry' };
const post = (id, title, published, text, extra = {}) => ({ id, title, published, edited: '', url: `https://www.patreon.com/quantumcountry/posts/${title.toLowerCase().replace(/\W+/g, '-')}-${id}`, type: 'text_only', canView: true, text, ...extra });
const POSTS = [
  post('100', 'Ratcheting progress in tools for thought', '2021-02-25T00:00:00Z', 'A field is about ratcheting. Michael Nielsen and I call it insight through making, a cycle of building and observing.'),
  post('101', 'Translating knowledge into spaced repetition prompts', '2022-03-01T00:00:00Z', 'Writing good prompts is a skill. Spaced repetition works when prompts are focused, precise and effortful.'),
  post('102', 'Memory Machines', '2026-04-22T00:00:00Z', 'Cards a model drafts from highlights tend to ask for trivia, and spaced repetition prompts written by models fail in new ways.'),
  post('103', 'Quote Leap', '2026-12-01T00:00:00Z', '', { canView: false }),
  post('104', 'Lessons from 2021', '2022-01-26T00:00:00Z', 'x '.repeat(20000).trim(), { type: 'podcast' }),
];
const kept = (dir, posts = POSTS, at = '2026-12-18T20:00:00.000Z', campaign = CAMPAIGN) => { P.writeCreator(dir, { campaign, posts, syncedAt: at }); return dir; };

test('the cache: one file a creator, written whole; read back newest first; anything else in the folder is let be', () => {
  const dir = kept(scratch('cache'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not ours');
  fs.writeFileSync(path.join(dir, '999.json'), '{ half');
  const cache = P.readCache(dir);
  assert.equal(cache.length, 1);
  assert.deepEqual(cache[0].posts.map((x) => x.id), ['103', '102', '101', '104', '100']);
  assert.equal(fs.statSync(path.join(dir, '2538749.json')).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp')), [], 'no temporary file left');
  assert.equal(P.anyKept(dir), true);
  assert.equal(P.anyKept(scratch('none')), false);
  assert.equal(P.anyKept(null), false);
  assert.equal(P.oldestSync(dir), Date.parse('2026-12-18T20:00:00.000Z'));
  assert.deepEqual(P.readCache(path.join(dir, 'missing')), []);
});

test('searchPosts: by words, a title counting more, the words as written counting extra; narrowed by creator and dates; the passage that matched', () => {
  const cache = P.readCache(kept(scratch('search')));
  const hits = P.searchPosts(cache, 'spaced repetition prompts');
  assert.deepEqual(hits.map((hit) => hit.post.id), ['101', '102']);
  assert.match(hits[0].snippet, /Spaced repetition works when prompts/);
  assert.equal(hits[0].creator.name, 'Andy Matuschak');
  assert.deepEqual(P.searchPosts(cache, 'insight through making').map((hit) => hit.post.id), ['100']);
  assert.match(P.searchPosts(cache, 'insight through making')[0].snippet, /insight through making/);
  assert.deepEqual(P.searchPosts(cache, 'spaced repetition', { since: '2023-01-01' }).map((hit) => hit.post.id), ['102']);
  assert.deepEqual(P.searchPosts(cache, 'spaced repetition', { until: '2022-12-31' }).map((hit) => hit.post.id), ['101']);
  assert.deepEqual(P.searchPosts(cache, 'spaced repetition', { creator: 'someone else' }), []);
  assert.equal(P.searchPosts(cache, 'spaced repetition', { creator: 'quantumcountry' }).length, 2);
  assert.deepEqual(P.searchPosts(cache, 'quote leap').map((hit) => [hit.post.id, hit.snippet]), [['103', '']], 'a locked post is found by its title');
  assert.deepEqual(P.searchPosts(cache, 'zettelkasten'), [], 'words no post has: nothing');
  assert.ok(P.searchPosts(cache, 'the of').length > 0, 'only common words: those are looked for');
  assert.deepEqual(P.searchPosts(cache, '  ,, '), [], 'no words at all: nothing');
  assert.equal(P.searchPosts(cache, 'spaced', { limit: 1 }).length, 1);
});

test('findPost and listPosts: by address, id or title; newest first, a page at a time', () => {
  const cache = P.readCache(kept(scratch('find')));
  assert.equal(P.findPost(cache, 'https://www.patreon.com/quantumcountry/posts/memory-machines-102').post.title, 'Memory Machines');
  assert.equal(P.findPost(cache, '101').post.title, 'Translating knowledge into spaced repetition prompts');
  assert.equal(P.findPost(cache, 'memory machines').post.id, '102');
  assert.equal(P.findPost(cache, 'Translating knowledge').post.id, '101', 'part of a title');
  assert.equal(P.findPost(cache, 'https://www.patreon.com/posts/999'), null);
  const page = P.listPosts(cache, { limit: 2, offset: 1 });
  assert.deepEqual([page.total, page.items.map((item) => item.post.id)], [5, ['102', '101']]);
  const at = kept(scratch('at'));
  assert.equal(P.postTextAt(at, 'https://www.patreon.com/quantumcountry/posts/memory-machines-102'), 'Memory Machines\n\nCards a model drafts from highlights tend to ask for trivia, and spaced repetition prompts written by models fail in new ways.');
  assert.equal(P.postTextAt(at, 'https://www.patreon.com/quantumcountry/posts/quote-leap-103'), null, 'a locked post has no text to check against');
  assert.equal(P.postTextAt(at, 'https://example.org/posts/x-102'), null);
});

/* ------------------------------------------------------------------ the fetch */

/** A stand-in patreon.com: `pages` [[items…], …] for campaign 2538749's posts, what a cookie can open, calls kept. */
function patreonSite({ pages, openWith = () => true, status = null, campaignName = 'Andy Matuschak', foreignNext = false } = {}) {
  const calls = [];
  const json = (body, code = 200, headers = {}) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/vnd.api+json', ...headers } });
  const fetch = async (url, init = {}) => {
    const headers = init.headers || {};
    calls.push({ url, cookie: headers.cookie || null, credentials: init.credentials || null, ua: headers['user-agent'] || null, accept: headers.accept || null });
    const u = new URL(url);
    if (status) { const code = status(u, calls.length); if (code) return json({ errors: [] }, code, code === 429 ? { 'retry-after': '1' } : {}); }
    if (u.pathname === '/api/campaigns/2538749') return json({ data: { id: '2538749', type: 'campaign', attributes: { name: campaignName, vanity: 'quantumcountry', url: 'https://www.patreon.com/quantumcountry' } } });
    if (u.pathname === '/quantumcountry') return new Response('<html>…"campaign":{"data":{"id":"2538749","type":"campaign"…<a href="/api/campaigns/2538749">', { status: 200, headers: { 'content-type': 'text/html' } });
    if (u.pathname !== '/api/posts') return json({}, 404);
    const at = Number(u.searchParams.get('page[cursor]') || 0);
    const open = openWith(headers.cookie || null, init.credentials || null);
    const data = pages[at].map(([id, title]) => ({ id, type: 'post', attributes: { title, published_at: `2026-0${(Number(id) % 9) + 1}-01T00:00:00Z`, url: `https://www.patreon.com/quantumcountry/posts/${id}`, post_type: 'text_only', current_user_can_view: open || id === '1', content_json_string: open || id === '1' ? doc(p(t(`Body of ${title}`))) : null } }));
    const next = at + 1 < pages.length ? (foreignNext ? `https://evil.example/api/posts?page[cursor]=${at + 1}` : `${postsUrl('2538749')}&page[cursor]=${at + 1}`) : undefined;
    return json({ data, links: next ? { next } : {}, meta: { pagination: { total: pages.flat().length } } });
  };
  return { fetch, calls };
}
const PAGES = [[['1', 'Public'], ['2', 'Patrons A']], [['3', 'Patrons B']]];
const noPause = async () => {};

test('postsUrl and patreonApi: the posts asked for as patreon.com asks; only Patreon\'s own API followed', () => {
  const u = new URL(postsUrl('2538749'));
  assert.deepEqual([u.origin, u.pathname, u.searchParams.get('filter[campaign_id]'), u.searchParams.get('sort'), u.searchParams.get('page[count]'), u.searchParams.get('filter[contains_exclusive_posts]')], ['https://www.patreon.com', '/api/posts', '2538749', '-published_at', '50', 'true']);
  assert.match(u.searchParams.get('fields[post]'), /content_json_string/);
  assert.equal(patreonApi('https://www.patreon.com/api/posts?x=1'), true);
  assert.equal(patreonApi('https://evil.example/api/posts'), false);
  assert.equal(patreonApi('http://www.patreon.com/api/posts'), false);
  assert.deepEqual(DEFAULT_CREATORS, [{ id: '2538749', vanity: 'quantumcountry', name: 'Andy Matuschak' }]);
});

test('sync: every page with the Stage\'s sign-in (credentials included), a 429 waited out, the cache written whole', async () => {
  const dir = scratch('sync');
  let n = 0;
  const site = patreonSite({ pages: PAGES, status: (u) => (u.pathname === '/api/posts' && ++n === 1 ? 429 : 0) });
  const waits = [], lines = [];
  const patreon = createPatreon({ dir, fetch: site.fetch, plainFetch: site.fetch, pause: async (ms) => { waits.push(ms); }, now: () => new Date('2026-12-18T20:00:00Z'), log: (line) => lines.push(line) });
  const out = await patreon.sync();
  assert.deepEqual(out, [{ id: '2538749', name: 'Andy Matuschak', posts: 3, readable: 3, fromBrowser: false }]);
  const stage = site.calls.filter((call) => call.url.includes('/api/posts'));
  assert.equal(stage.length, 3, 'the first page twice (429), then the second');
  assert.ok(stage.every((call) => call.credentials === 'include' && call.cookie === null && call.accept === 'application/vnd.api+json'));
  assert.deepEqual(waits, [1000, 1000], 'Retry-After, then a second between pages');
  const [cache] = P.readCache(dir);
  assert.deepEqual([cache.campaign, cache.syncedAt, cache.posts.map((x) => x.text).sort()], [{ id: '2538749', vanity: 'quantumcountry', name: 'Andy Matuschak', url: 'https://www.patreon.com/quantumcountry' }, '2026-12-18T20:00:00.000Z', ['Body of Patrons A', 'Body of Patrons B', 'Body of Public']]);
  assert.deepEqual(lines, ['[patreon] Andy Matuschak: 3 posts, 3 readable']);
});

test('sync: when the Stage\'s sign-in leaves posts locked, Chrome\'s sign-ins are tried in order; the one that opens more is used and kept; Chrome asked once a run', async () => {
  const dir = scratch('chrome');
  const site = patreonSite({ pages: PAGES, openWith: (cookie) => cookie === 'session_id=good' });
  const kept = [];
  let asked = 0;
  const patreon = createPatreon({
    dir, fetch: site.fetch, plainFetch: site.fetch, pause: noPause,
    fromBrowser: async () => { asked += 1; return [{ token: 'stale', profile: 'Default' }, { token: 'good', profile: 'Profile 2' }, { token: 'never-tried' }]; },
    keep: async (entry) => { kept.push(entry.token); },
  });
  const out = await patreon.sync();
  assert.deepEqual(out, [{ id: '2538749', name: 'Andy Matuschak', posts: 3, readable: 3, fromBrowser: true }]);
  assert.deepEqual(kept, ['good'], 'the sign-in that opened every post is kept as the Stage\'s');
  const tried = site.calls.filter((call) => call.cookie);
  assert.deepEqual([...new Set(tried.map((call) => call.cookie))], ['session_id=stale', 'session_id=good'], 'stopped once every post was open');
  assert.ok(tried.every((call) => /Chrome\//.test(call.ua) && call.credentials === null), 'sent as Chrome sends it, never with the Stage\'s cookies');
  assert.equal(P.readCache(dir)[0].posts.filter((x) => x.canView).length, 3);
  await patreon.sync();
  assert.equal(asked, 1, 'a tier that leaves posts locked does not ask the Keychain again this run');
});

test('sync: Chrome alone (Claude Code outside Engelbart) is asked every time; a failure keeps what was kept; a foreign next page is not followed', async () => {
  const dir = kept(scratch('alone'), POSTS.slice(0, 2), '2026-12-01T00:00:00.000Z');
  let asked = 0, fail = true;
  const site = patreonSite({ pages: PAGES, openWith: (cookie) => !!cookie, status: (u) => (fail && u.pathname === '/api/posts' ? 500 : 0) });
  const lines = [];
  const patreon = createPatreon({ dir, plainFetch: site.fetch, pause: noPause, fromBrowser: async () => { asked += 1; return [{ token: 'only' }]; }, log: (line) => lines.push(line) });
  const failed = await patreon.sync();
  assert.deepEqual(failed, [{ creator: 'Andy Matuschak', error: 'Patreon answered 500', status: 500 }]);
  assert.equal(P.readCache(dir)[0].syncedAt, '2026-12-01T00:00:00.000Z', 'what was kept stays');
  assert.match(lines[0], /not fetched \(Patreon answered 500\)/);
  fail = false;
  await patreon.sync();
  assert.equal(asked, 2, 'no Stage: Chrome is all it has, every time');
  assert.equal(P.readCache(dir)[0].posts.length, 3);
  const evil = patreonSite({ pages: PAGES, foreignNext: true });
  await createPatreon({ dir: scratch('evil'), fetch: evil.fetch, plainFetch: evil.fetch, pause: noPause }).sync();
  assert.ok(!evil.calls.some((call) => call.url.startsWith('https://evil.example')), 'links.next off patreon.com is never fetched');
  const none = await createPatreon({ dir: scratch('none'), plainFetch: site.fetch, pause: noPause }).sync();
  assert.equal(none[0].error, 'No Patreon sign-in to fetch with');
});

test('sync: a creator named by its page alone is found by its campaign id on that page; one sync at a time', async () => {
  const site = patreonSite({ pages: [[['1', 'Public']]], campaignName: 'Andy M.' });
  const patreon = createPatreon({ dir: scratch('vanity'), creators: [{ vanity: 'quantumcountry' }], fetch: site.fetch, plainFetch: site.fetch, pause: noPause });
  const [a, b] = [patreon.sync(), patreon.sync()];
  assert.equal(a, b, 'the second waits on the first');
  assert.deepEqual((await a)[0], { id: '2538749', name: 'Andy M.', posts: 1, readable: 1, fromBrowser: false });
  assert.ok(site.calls[0].url.endsWith('/quantumcountry'));
});

/* ------------------------------------------------------------------ the tools */

test('the tools: search, read and list over what is kept, each saying which creators, how much is readable and when fetched', () => {
  const dir = kept(scratch('tools'));
  const tools = M.patreonTools(P.readCache(dir));
  assert.deepEqual(tools.map((tool) => tool.name), ['search', 'read', 'list']);
  assert.match(tools[0].description, /Andy Matuschak \(patreon\.com\/quantumcountry, 5 posts\)/);
  assert.ok(tools.every((tool) => tool.annotations.readOnlyHint === true && tool.inputSchema.type === 'object'));
  assert.match(M.patreonTools([])[0].description, /none fetched yet/);

  const found = M.callTool(dir, 'search', { query: 'spaced repetition prompts', limit: 1 });
  const said = found.content[0].text;
  assert.match(said, /^Andy Matuschak \(patreon\.com\/quantumcountry\): 5 posts, 2021-02-25 to 2026-12-01, 4 readable with this sign-in; fetched 2026-12-18 20:00 UTC\n\n1 post for “spaced repetition prompts”, best first:\n\n1\. Translating knowledge into spaced repetition prompts · Andy Matuschak · 2022-03-01 · text\n {3}https:\/\/www\.patreon\.com\/quantumcountry\/posts\/translating-knowledge-into-spaced-repetition-prompts-101\n {3}.*Spaced repetition works/);
  assert.equal(found.isError, undefined);

  const read = M.callTool(dir, 'read', { post: 'https://www.patreon.com/quantumcountry/posts/memory-machines-102' }).content[0].text;
  assert.equal(read, '# Memory Machines\n\nAndy Matuschak on Patreon · 2026-04-22 · text\nAddress: https://www.patreon.com/quantumcountry/posts/memory-machines-102\n\nCards a model drafts from highlights tend to ask for trivia, and spaced repetition prompts written by models fail in new ways.');
  const locked = M.callTool(dir, 'read', { post: '103' }).content[0].text;
  assert.match(locked, /not readable with the Patreon sign-in Engelbart has/);
  const long = M.callTool(dir, 'read', { post: 'Lessons from 2021' }).content[0].text;
  assert.match(long, /Only the post's written text is here; its audio or video is not transcribed\./);
  assert.match(long, /\(continues: read again with offset 30000 of 39999\)$/);
  const rest = M.callTool(dir, 'read', { post: '104', offset: 30000 }).content[0].text;
  assert.match(rest, /\(from character 30000 of 39999\)/);
  assert.ok(!/continues/.test(rest));
  assert.equal(M.callTool(dir, 'read', { post: 'nothing like it' }).isError, true);

  const listed = M.callTool(dir, 'list', { limit: 2 }).content[0].text;
  assert.match(listed, /5 posts, 1 to 2 shown:\n\n- Quote Leap · Andy Matuschak · 2026-12-01 · text · not readable with this sign-in\n {2}https:\/\/www\.patreon\.com\/quantumcountry\/posts\/quote-leap-103\n- Memory Machines/);
  assert.match(listed, /\(3 older: list again with offset 2\)$/);
  assert.equal(M.callTool(dir, 'list', { since: '12/01/2026' }).isError, true, 'a day written otherwise is refused');
  assert.equal(M.callTool(dir, 'search', { query: '  ' }).isError, true);
  const empty = M.callTool(scratch('empty'), 'search', { query: 'x' }, { note: 'Fetching from Patreon failed (nope).' });
  assert.deepEqual([empty.isError, empty.content[0].text.split('\n\n')[0]], [true, 'Fetching from Patreon failed (nope).']);
  assert.equal(M.callTool(dir, 'delete', {}).isError, true);
});

test('chromeRefresher: fetches only when what is kept is six hours old or missing, one fetch at a time, and says when it failed', async () => {
  const dir = scratch('refresh');
  let syncs = 0, result = [{ id: '2538749', name: 'Andy Matuschak', posts: 1, readable: 1 }];
  const patreon = { sync: async () => { syncs += 1; await new Promise((resolve) => setTimeout(resolve, 5)); if (!result[0].error) kept(dir, POSTS.slice(0, 1), new Date(clock).toISOString()); return result; } };
  let clock = Date.parse('2026-12-18T20:00:00Z');
  const refresh = M.chromeRefresher(dir, { now: () => clock, patreon });
  assert.deepEqual(await Promise.all([refresh(), refresh()]), ['', '']);
  assert.equal(syncs, 1, 'nothing kept: fetched, once for both');
  clock += M.STALE_MS - 1;
  assert.equal(await refresh(), '');
  assert.equal(syncs, 1, 'fresh enough');
  clock += 2;
  result = [{ creator: 'Andy Matuschak', error: 'Patreon answered 403' }];
  assert.equal(await refresh(), 'Fetching from Patreon failed (Andy Matuschak: Patreon answered 403); what was kept before is used.');
  assert.equal(syncs, 2);
  assert.equal(M.defaultDir('darwin', {}, '/Users/h'), '/Users/h/Library/Application Support/Engelbart/patreon');
  assert.equal(M.defaultDir('linux', {}, '/home/h'), '/home/h/.config/Engelbart/patreon');
});

test('the server over stdio, as Claude Code starts it: its three tools, and a search answered from the folder it is given', async () => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  const dir = kept(scratch('stdio'));
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '../src/main/patreon/mcp.cjs')], env: { ...process.env, ENGELBART_PATREON_DIR: dir, ENGELBART_PATREON_CHROME: '' }, stderr: 'pipe' });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ['search', 'read', 'list']);
    const out = await client.callTool({ name: 'search', arguments: { query: 'flashcards highlights' } });
    assert.match(out.content[0].text, /1\. Memory Machines · Andy Matuschak · 2026-04-22 · text/);
  } finally {
    await client.close();
  }
});

/* ------------------------------------------------------------------ the agents */

test('what the person sees while an agent reads Patreon, from Claude Code\'s events and Codex\'s', () => {
  const use = (name, input) => activity.claudeUpdate({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } }).activity;
  assert.equal(use('mcp__patreon__search', { query: 'spaced repetition' }), 'Searching Patreon posts for “spaced repetition”');
  assert.equal(use('mcp__patreon__read', { post: 'https://www.patreon.com/posts/1' }), 'Reading a Patreon post');
  assert.equal(use('mcp__patreon__read', { post: 'Memory Machines' }), 'Reading the Patreon post “Memory Machines”');
  assert.equal(use('mcp__patreon__list', {}), 'Listing Patreon posts');
  const codex = activity.codexUpdate({ type: 'item.started', item: { type: 'mcp_tool_call', server: 'patreon', tool: 'search', arguments: { query: 'orbit' } } }, (x) => x);
  assert.equal(codex && codex.activity, 'Searching Patreon posts for “orbit”');
});

test('Build\'s Codex gets the Patreon server among its settings, its folder through env', () => {
  const policy = { subagents: false, writable: ['/w'], computerUse: true };
  const out = codexOverrides(policy, { instructions: 'x', home: '/no-home', patreon: { command: '/Apps/Engelbart', args: ['/Apps/patreon/mcp.cjs'], env: { ELECTRON_RUN_AS_NODE: '1', ENGELBART_PATREON_DIR: '/U/patreon' } } });
  assert.deepEqual(out.filter((line) => line.startsWith('mcp_servers.patreon')), ['mcp_servers.patreon.command="/Apps/Engelbart"', 'mcp_servers.patreon.args=["/Apps/patreon/mcp.cjs"]', 'mcp_servers.patreon.env={ ELECTRON_RUN_AS_NODE = "1", ENGELBART_PATREON_DIR = "/U/patreon" }']);
  assert.ok(!codexOverrides(policy, { instructions: 'x', home: '/no-home' }).some((line) => line.includes('patreon')));
});

/* ------------------------------------------------------------------ every agent, with the store */

const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const { normalizeModels } = require('../src/main/bart/models.cjs');
const { createBart, CLAUDE_TOOLS, PATREON_TOOLS } = require('../src/main/bart/ask.cjs');

const homeDir = scratch('home');
const layout = ensureHome(homeDir);
let ctx, project, workspace;
test.before(async () => {
  ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  project = await projects.createProject(ctx, { name: 'Reading Andy', directory: scratch('code') });
  workspace = await projects.createWorkspace(ctx, project.id, { name: 'Notes' });
});
test.after(async () => { await db.closeAll(); });

const CLAUDE = normalizeModels(null); // Claude Code first
const CODEX = { ...CLAUDE, provider: 'openai' };
const QUOTED = 'Spaced repetition works when prompts are focused';
const ANSWER = `Andy says prompts must be focused [Translating knowledge](https://www.patreon.com/quantumcountry/posts/translating-knowledge-into-spaced-repetition-prompts-101#find=${encodeURIComponent(QUOTED)}&cite=other), and that models fail [Memory Machines](https://www.patreon.com/quantumcountry/posts/memory-machines-102#find=${encodeURIComponent('models never fail')}&cite=other).`;

/** A stand-in login shell: each command, its env and its MCP config kept; Claude Code or Codex answering `reply`. */
function shell(calls, reply = () => 'An answer.') {
  return (_shell, args, options, callback) => {
    const command = args[args.length - 1];
    const mcp = options.env.ENGELBART_BART_MCP ? JSON.parse(fs.readFileSync(options.env.ENGELBART_BART_MCP, 'utf8')) : null;
    const home = options.env.CODEX_HOME;
    calls.push({ command, env: options.env, mcp, toml: home && fs.existsSync(path.join(home, 'config.toml')) ? fs.readFileSync(path.join(home, 'config.toml'), 'utf8') : null });
    if (/codex/.test(command)) { fs.writeFileSync(options.env.ENGELBART_BART_OUTPUT, reply(command)); callback(null, '{"type":"thread.started","thread_id":"01a0bc2d-7c18-77d2-8b21-3cc7e942cbce"}\n'); }
    else callback(null, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: reply(command) })}\n`);
  };
}
const agentBart = (models, run, patreonDir) => {
  const authFile = path.join(homeDir, 'auth.json');
  fs.writeFileSync(authFile, JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'x' } }));
  return createBart({ readModels: () => models, environment: { PATH: '/usr/bin', SHELL: '/bin/zsh', HOME: homeDir }, runDirectory: path.join(homeDir, 'runs'), codexHome: path.join(homeDir, 'codex-home'), codexAuthFile: authFile, run, node: '/Apps/Engelbart', papersServer: '/Apps/papers-mcp.cjs', patreonDir, patreonServer: '/Apps/patreon/mcp.cjs', makeLine: async () => ({ line: 'A page.', named: true, ms: 1 }) });
};
const ask = (bart, askId, agent, text = 'what does Andy say about prompts?') => bart.ask(ctx, project.id, { askId, ref: { kind: 'workspace', workspaceId: workspace.id }, workspaceId: workspace.id, text, turns: [], agent });
const SERVER = (dir) => ({ command: '/Apps/Engelbart', args: ['/Apps/patreon/mcp.cjs'], env: { ELECTRON_RUN_AS_NODE: '1', ENGELBART_PATREON_DIR: dir } });

test('every agent on Claude Code gets the Patreon tools while posts are kept: Chat, Brainstorm, Discover (settling and searching), Create (in its rules); none without posts', async () => {
  const dir = kept(scratch('agents'));
  const calls = [];
  const bart = agentBart(CLAUDE, shell(calls), dir);
  await ask(bart, 'c1', 'bart');
  await ask(bart, 'c2', 'brainstorm');
  await ask(bart, 'c3', 'discover');
  await ask(bart, 'c4', 'discover', '--research prompts');
  await ask(bart, 'c5', 'create', 'make a page of Andy\'s posts on prompts');
  assert.equal(calls.length, 5);
  for (const call of calls) assert.match(call.command, /--strict-mcp-config --mcp-config "\$ENGELBART_BART_MCP" /);
  assert.deepEqual(calls[0].mcp, { mcpServers: { patreon: SERVER(dir) } });
  assert.match(calls[0].command, new RegExp(`--allowedTools "${CLAUDE_TOOLS},mcp__patreon__\\*" `));
  assert.match(calls[1].command, /--tools "Read,Grep,Glob" --allowedTools "Read,Grep,Glob,mcp__patreon__\*" /, 'Brainstorm: its file tools and Patreon\'s, still no web');
  assert.deepEqual(Object.keys(calls[2].mcp.mcpServers), ['patreon'], 'Discover settling: no paper tools yet');
  assert.deepEqual(calls[3].mcp, { mcpServers: { papers: { command: '/Apps/Engelbart', args: ['/Apps/papers-mcp.cjs'], env: { ELECTRON_RUN_AS_NODE: '1' } }, patreon: SERVER(dir) } });
  assert.match(calls[3].command, /--allowedTools "Read,Grep,Glob,WebSearch,WebFetch,mcp__papers__\*,mcp__patreon__\*" /);
  assert.match(calls[4].command, /--allowedTools "\$ENGELBART_BART_RULES" --permission-mode dontAsk /);
  assert.match(calls[4].env.ENGELBART_BART_RULES, /^Read,Grep,Glob,WebSearch,WebFetch,Edit\(\/\/.+\/\*\*\),Write\(\/\/.+\/\*\*\),mcp__patreon__\*$/, 'Create: allowed by its rules, as dontAsk refuses the rest');
  assert.equal(PATREON_TOOLS, 'mcp__patreon__*');

  const none = [];
  const without = agentBart(CLAUDE, shell(none), scratch('no-posts'));
  await ask(without, 'n1', 'bart');
  await ask(without, 'n2', 'discover', '--research prompts');
  assert.ok(!/--mcp-config/.test(none[0].command) && none[0].mcp === null, 'no posts kept: no server, no config');
  assert.match(none[0].command, new RegExp(`--allowedTools "${CLAUDE_TOOLS}" `));
  assert.deepEqual(Object.keys(none[1].mcp.mcpServers), ['papers'], 'Discover\'s search keeps its paper tools alone');
});

test('every agent on Codex gets the Patreon server in its home\'s config.toml while posts are kept', async () => {
  const dir = kept(scratch('codex'));
  const calls = [];
  const bart = agentBart(CODEX, shell(calls), dir);
  await ask(bart, 'x1', 'bart');
  await ask(bart, 'x2', 'brainstorm');
  await ask(bart, 'x3', 'create', 'make a page of Andy\'s posts on prompts');
  const entry = `[mcp_servers.patreon]\ncommand = "/Apps/Engelbart"\nargs = ["/Apps/patreon/mcp.cjs"]\nenv = { ELECTRON_RUN_AS_NODE = "1", ENGELBART_PATREON_DIR = ${JSON.stringify(dir)} }\nstartup_timeout_sec = 30\ntool_timeout_sec = 90\n`;
  for (const call of calls) assert.ok(call.toml.endsWith(entry), call.env.CODEX_HOME);
  assert.ok(!calls[0].toml.includes('mcp_servers.papers'));
});

test('Chat\'s quote of a Patreon post is checked against the post as kept: a quote it holds stays, one it does not is taken out, the sentence kept', async () => {
  const dir = kept(scratch('cite'));
  const calls = [];
  const bart = agentBart(CLAUDE, shell(calls, () => ANSWER), dir);
  const out = await ask(bart, 'q1', 'bart');
  const body = out.lines.filter((line) => !/^bart> \*Chat/.test(line)).join('\n');
  assert.match(body, /prompts must be focused \[Translating knowledge\]\(https:\/\/www\.patreon\.com\/quantumcountry\/posts\/translating-knowledge-into-spaced-repetition-prompts-101#find=Spaced%20repetition%20works%20when%20prompts%20are%20focused&cite=other\)/, 'a locked page on the open web, the words found in the kept post');
  assert.ok(!body.includes('memory-machines-102'), 'words the post does not have: the citation goes');
  assert.match(body, /and that models fail\./);
});

/* ------------------------------------------------------------------ every post a row of the library */

const { addPosts, readRecord, MAX_TRIES } = require('../src/main/patreon/library.cjs');
const { pending: pagesToRead } = require('../src/main/context/page-texts.cjs');
const { CATEGORY_RULES, TITLE_RULES } = require('../src/main/store/library.cjs');

/** A library of its own, empty. */
async function emptyLibrary(name) {
  const home = scratch(name);
  const { root } = ensureHome(home);
  return { homeDir: home, root, dataRoot: root, libraryDb: await db.openLibraryDb(root) };
}
/** A stand-in summarizer: each call kept; answers "Summary of <name>", or what `answer(call)` says (an Error thrown). */
function summarizer(answer = (call) => `Summary of ${call.name}`) {
  const calls = [];
  const summarize = async (call) => { calls.push(call); const said = answer(call); if (said instanceof Error) throw said; return { summary: said, meta: {} }; };
  return { calls, summarize };
}
const failing = (kind) => Object.assign(new Error(`the model ${kind}`), { kind });
const byUrl = (rows) => new Map(rows.map((row) => [row.url, row]));

test('library: every post kept becomes a page row of the library, its words the row\'s text, its summary written newest first; locked posts by title', async () => {
  const lib = await emptyLibrary('lib-add');
  const dir = kept(scratch('lib-add-posts'));
  const { calls, summarize } = summarizer();
  let changes = 0;
  const report = await addPosts(lib, dir, { summarize, systemPrompt: () => 'Summarize.', onChange: () => { changes += 1; } });
  assert.deepEqual(report, { added: 5, texts: 4, summarized: 4, failed: [], waiting: 0 });
  const rows = await lib.libraryDb.list();
  const added = ['Ratcheting progress in tools for thought', 'Lessons from 2021', 'Translating knowledge into spaced repetition prompts', 'Memory Machines', 'Quote Leap'].map((name) => Date.parse(rows.find((row) => row.name === name).created));
  assert.equal(rows.length, 5);
  assert.ok(added.every((at, n) => n === 0 || at >= added[n - 1]), 'oldest first, the newest added last');
  const memory = byUrl(rows).get(POSTS[2].url);
  assert.deepEqual({ type: memory.type, tags: memory.tags, path: memory.path, source: memory.source, category: memory.category, item_date: memory.item_date, place: memory.place, project_id: memory.project_id, categorized: memory.categorized, titled: memory.titled, summary: memory.summary },
    { type: 'website', tags: [], path: null, source: 'web', category: 'web', item_date: '2026-04-22', place: 'Andy Matuschak on Patreon', project_id: null, categorized: CATEGORY_RULES, titled: TITLE_RULES, summary: 'Summary of Memory Machines' });
  const texts = await lib.libraryDb.textsFor(rows.map((row) => row.id), 100000);
  assert.equal(texts.get(memory.id), `Memory Machines\n\n${POSTS[2].text}`);
  const locked = byUrl(rows).get(POSTS[3].url);
  assert.equal(texts.has(locked.id), false, 'a post this sign-in cannot open: its title and address alone');
  assert.equal(locked.summary, null);
  assert.deepEqual(calls.map((call) => call.name), ['Memory Machines', 'Translating knowledge into spaced repetition prompts', 'Lessons from 2021', 'Ratcheting progress in tools for thought'], 'newest first');
  assert.deepEqual([calls[0].text, calls[0].currentSummary, calls[0].systemPrompt], [`By Andy Matuschak, on Patreon, 2026-04-22\n\nMemory Machines\n\n${POSTS[2].text}`, null, 'Summarize.'], 'who wrote it and when, then its words');
  assert.equal(changes, 5, 'once for the rows and texts, once for each summary');
  assert.deepEqual(pagesToRead(rows, await lib.libraryDb.textStamps(), { rows: {} }, { rows: {} }).map((row) => row.name), ['Quote Leap'], 'the page-texts pass leaves the posts it has words for alone');

  const again = await addPosts(lib, dir, { summarize, systemPrompt: () => 'Summarize.' });
  assert.deepEqual(again, { added: 0, texts: 0, summarized: 0, failed: [], waiting: 0 }, 'run again: nothing to do');
  assert.equal((await lib.libraryDb.list()).length, 5);
  assert.equal(calls.length, 4);
});

test('library: a new post is added at the next fetch; an edited one is kept again and summarized again from its summary; one opened since gets its words', async () => {
  const lib = await emptyLibrary('lib-new');
  const dir = kept(scratch('lib-new-posts'));
  const { calls, summarize } = summarizer();
  await addPosts(lib, dir, { summarize });
  calls.length = 0;
  const edited = { ...POSTS[1], text: `${POSTS[1].text} Added a section on cues.` };
  const opened = { ...POSTS[3], canView: true, text: 'A plugin for quoting aloud while reading.' };
  const fresh = post('105', 'Thinking with posters', '2026-12-10T00:00:00Z', 'Posters made of cut-out passages.');
  kept(dir, [fresh, opened, POSTS[2], edited, POSTS[0], POSTS[4]]);
  const report = await addPosts(lib, dir, { summarize });
  assert.deepEqual(report, { added: 1, texts: 3, summarized: 3, failed: [], waiting: 0 });
  assert.deepEqual(calls.map((call) => [call.name, call.currentSummary]), [
    ['Thinking with posters', null],
    ['Quote Leap', null],
    ['Translating knowledge into spaced repetition prompts', 'Summary of Translating knowledge into spaced repetition prompts'],
  ]);
  const rows = byUrl(await lib.libraryDb.list());
  const texts = await lib.libraryDb.textsFor([...rows.values()].map((row) => row.id), 100000);
  assert.equal(texts.get(rows.get(edited.url).id), `${edited.title}\n\n${edited.text}`);
  assert.equal(rows.get(fresh.url).item_date, '2026-12-10');
});

test('library: a post whose row the person took out is not added again; one already in the library by its address is that row, summarized from the post', async () => {
  const lib = await emptyLibrary('lib-own');
  const dir = kept(scratch('lib-own-posts'));
  // saved from the Stage before, with the description Patreon's page gave as its summary
  const own = await lib.libraryDb.insert({ id: require('node:crypto').randomUUID(), name: 'Memory Machines | Patreon', type: 'website', tags: [], url: POSTS[2].url.replace('https://www.', 'http://'), path: null, folder_path: null, project_id: null, source: 'web' });
  await lib.libraryDb.setSummary(own.id, 'Get more from Andy Matuschak on Patreon', new Date());
  const { calls, summarize } = summarizer();
  const report = await addPosts(lib, dir, { summarize });
  assert.equal(report.added, 4, 'the one saved by hand is not added twice');
  const mine = (await lib.libraryDb.get(own.id));
  assert.deepEqual([mine.name, mine.summary], ['Memory Machines | Patreon', 'Summary of Memory Machines | Patreon'], 'its name kept; its summary written from the post');
  assert.equal(calls.find((call) => call.name === 'Memory Machines | Patreon').currentSummary, null, 'Patreon\'s own blurb is not a summary to bring up to date');
  assert.equal(readRecord(lib).posts['102'].row, own.id);

  const ratchet = (await lib.libraryDb.list()).find((row) => row.url === POSTS[0].url);
  await lib.libraryDb.remove(ratchet.id);
  const after = await addPosts(lib, dir, { summarize });
  assert.equal(after.added, 0, 'taken out by the person: left out');
  assert.equal((await lib.libraryDb.list()).some((row) => row.url === POSTS[0].url), false);
});

test('library: words a page read put over a post\'s are put back; a summary written by hand stays until the post changes', async () => {
  const lib = await emptyLibrary('lib-heal');
  const dir = kept(scratch('lib-heal-posts'));
  const { calls, summarize } = summarizer();
  await addPosts(lib, dir, { summarize });
  const row = (await lib.libraryDb.list()).find((one) => one.url === POSTS[1].url);
  await lib.libraryDb.setText(row.id, 'Log in · Patreon', Date.now() + 5);
  await lib.libraryDb.setSummary(row.id, 'My own words on this post.', new Date());
  calls.length = 0;
  const report = await addPosts(lib, dir, { summarize });
  assert.deepEqual([report.texts, report.summarized], [1, 0]);
  assert.equal((await lib.libraryDb.textsFor([row.id], 1000)).get(row.id), `${POSTS[1].title}\n\n${POSTS[1].text}`);
  assert.equal((await lib.libraryDb.get(row.id)).summary, 'My own words on this post.');
});

test('library: summaries wait while the model is unavailable, go on past a post that fails, and leave one that failed MAX_TRIES times on the same words', async () => {
  const lib = await emptyLibrary('lib-fail');
  const dir = kept(scratch('lib-fail-posts'));
  const down = summarizer(() => failing('unavailable'));
  const first = await addPosts(lib, dir, { summarize: down.summarize, log: () => {} });
  assert.deepEqual([first.added, first.summarized, first.waiting, down.calls.length, first.failed.map((one) => one.kind)], [5, 0, 4, 1, ['unavailable']], 'the first answer says the model is down: none asked after it');

  const picky = summarizer((call) => (call.name === 'Memory Machines' ? failing('failed') : `Summary of ${call.name}`));
  const second = await addPosts(lib, dir, { summarize: picky.summarize, log: () => {} });
  assert.deepEqual([second.summarized, second.waiting, second.failed.map((one) => one.title)], [3, 1, ['Memory Machines']], 'one post that fails does not hold up the rest');
  for (let n = 1; n < MAX_TRIES; n += 1) await addPosts(lib, dir, { summarize: picky.summarize, log: () => {} });
  picky.calls.length = 0;
  const given = await addPosts(lib, dir, { summarize: picky.summarize, log: () => {} });
  assert.deepEqual([given.waiting, picky.calls.length], [0, 0], `failed ${MAX_TRIES} times on these words: left`);
  kept(dir, [POSTS[0], POSTS[1], { ...POSTS[2], text: `${POSTS[2].text} Revised.` }, POSTS[3], POSTS[4]]);
  const ok = summarizer();
  assert.equal((await addPosts(lib, dir, { summarize: ok.summarize })).summarized, 1, 'new words: tried again');

  const quiet = await emptyLibrary('lib-off');
  const off = await addPosts(quiet, kept(scratch('lib-off-posts')), { summarize: null });
  assert.deepEqual(off, { added: 5, texts: 4, summarized: 0, failed: [], waiting: 0 }, 'summaries off: rows and words all the same');
  assert.deepEqual(await addPosts(quiet, scratch('lib-none'), {}), { added: 0, texts: 0, summarized: 0, failed: [], waiting: 0 }, 'no posts kept: nothing');
});
