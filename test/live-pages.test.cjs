'use strict';

// A page that plays is saved as its address, and the ones kept as copies before become addresses again (2026-11-21,
// Hudson: "fix the saving of youtube links they like omit the youtube.com and i cant create a note from them so fix
// and also fix retroactively").

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const library = require('../src/main/store/library.cjs');
const { settleLivePages, MAX_ATTEMPTS } = require('../src/main/store/live-pages.cjs');
const { isLivePage, liveTitle } = require('../src/shared/live-page.cjs');

const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-live-pages-'));
const layout = ensureHome(homeDir);
let ctx;
test.before(async () => { ctx = { homeDir, root: layout.root, dataRoot: layout.testRoot, libraryDb: await db.openLibraryDb(layout.testRoot) }; });
test.after(async () => { await db.closeAll(); });

test('isLivePage: any page of YouTube\'s, however its host is spelled; nothing else', () => {
  for (const yes of ['https://www.youtube.com/watch?v=B6rKUf9DWRI', 'https://youtube.com/shorts/abc', 'https://m.youtube.com/watch?v=x', 'https://music.youtube.com/watch?v=x', 'https://youtu.be/B6rKUf9DWRI?t=4', 'http://www.youtube-nocookie.com/embed/x']) assert.equal(isLivePage(yes), true, yes);
  for (const no of ['https://example.org/youtube.com/watch', 'https://notyoutube.com/watch?v=x', 'https://youtube.com.evil.org/watch', 'file:///watch?v=x', '/Users/h/youtube.com.html', '', null, 'youtube']) assert.equal(isLivePage(no), false, String(no));
});

test('liveTitle: without the count before a title and " - YouTube" after it', () => {
  assert.equal(liveTitle('(1431) Alto System Project: Larry Tesler demonstration of Gypsy - YouTube'), 'Alto System Project: Larry Tesler demonstration of Gypsy');
  assert.equal(liveTitle('(99+) A talk - YouTube'), 'A talk');
  assert.equal(liveTitle('A talk - YouTube'), 'A talk');
  assert.equal(liveTitle('(2019) in review'), 'in review', 'what is lost: a title that begins with a number in brackets reads as a count');
  assert.equal(liveTitle('In review (2019)'), 'In review (2019)');
  assert.equal(liveTitle('YouTube'), '');
  assert.equal(liveTitle('  Plain   name '), 'Plain name');
});

test('addItem: a YouTube page is a website named by its title, cleaned; addPageCopy refuses one', async () => {
  const row = await library.addItem(ctx, 'https://www.youtube.com/watch?v=aaaaaaaaaaa', { name: '(12) The Mother of All Demos - YouTube' });
  assert.deepEqual([row.type, row.path, row.url, row.name], ['website', null, 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'The Mother of All Demos']);
  const told = await library.addItem(ctx, 'https://youtu.be/bbbbbbbbbbb', { describe: async () => ({ title: '(3) Gypsy demonstration - YouTube', description: '' }) });
  assert.equal(told.name, 'Gypsy demonstration');
  const other = await library.addItem(ctx, 'https://example.org/post', { name: '(12) A post - YouTube' });
  assert.equal(other.name, '(12) A post - YouTube', 'another site\'s title is left as it is');
  let saved = false;
  await assert.rejects(() => library.addPageCopy(ctx, 'https://www.youtube.com/watch?v=ccccccccccc', async () => { saved = true; return null; }), /saved as its address/);
  assert.equal(saved, false, 'nothing is written');
});

test('settleLivePages: copies become addresses (the same rows, their folders kept aside), names are cleaned, titles asked for once', async () => {
  const pages = path.join(fs.realpathSync(ctx.dataRoot), 'assets', 'pages');
  const copy = async (name, url) => {
    const id = randomUUID(), dir = path.join(pages, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), `<title>${name}</title>`);
    return ctx.libraryDb.insert({ id, name, type: 'html', tags: [], path: path.join(dir, 'index.html'), url, categorized: library.CATEGORY_RULES });
  };
  const video = await copy('(1431) Alto System Project - YouTube', 'https://www.youtube.com/watch?v=ddddddddddd');
  const blog = await copy('A blog post', 'https://blog.example.org/kept');
  const link = await ctx.libraryDb.insert({ id: randomUUID(), name: '(1410) Stanford Seminar - YouTube', type: 'website', tags: [], url: 'https://www.youtube.com/watch?v=eeeeeeeeeee', categorized: library.CATEGORY_RULES });
  const bare = await ctx.libraryDb.insert({ id: randomUUID(), name: 'youtube.com/watch', type: 'website', tags: [], url: 'https://www.youtube.com/watch?v=fffffffffff', categorized: library.CATEGORY_RULES });
  const down = await ctx.libraryDb.insert({ id: randomUUID(), name: 'youtube.com/watch', type: 'website', tags: [], url: 'https://www.youtube.com/watch?v=ggggggggggg', categorized: library.CATEGORY_RULES });
  await library.writeAnnotations(ctx, video.id, { 1: [] });
  const edited = (await ctx.libraryDb.get(video.id)).last_edited;

  const asked = [];
  const describe = async ({ url }) => { asked.push(url); if (url.endsWith('ggggggggggg')) throw new Error('offline'); return { title: '(7) Here I Stand - YouTube' }; };
  let changes = 0;
  const first = await settleLivePages(ctx, { describe, onChange: () => { changes += 1; } });
  assert.deepEqual(first, { unkept: 1, renamed: 2, titled: 1, failed: 1 });
  assert.equal(changes, 3);

  const now = await ctx.libraryDb.get(video.id);
  assert.deepEqual([now.type, now.path, now.url, now.name], ['website', null, 'https://www.youtube.com/watch?v=ddddddddddd', 'Alto System Project']);
  assert.deepEqual(now.last_edited, edited, 'not an edit');
  assert.equal(fs.existsSync(path.join(pages, video.id)), false, 'its copy is out of assets/pages');
  assert.equal(fs.readFileSync(path.join(ctx.dataRoot, '.backups', 'page-copies', video.id, 'index.html'), 'utf8'), '<title>(1431) Alto System Project - YouTube</title>', 'and kept, not deleted');
  assert.ok(await library.readAnnotations(ctx, video.id), 'its ink is still its own');
  const kept = await ctx.libraryDb.get(blog.id);
  assert.deepEqual([kept.type, kept.path], ['html', blog.path], 'another site\'s copy is left alone');
  assert.equal(fs.existsSync(blog.path), true);
  assert.equal((await ctx.libraryDb.get(link.id)).name, 'Stanford Seminar');
  assert.equal((await ctx.libraryDb.get(bare.id)).name, 'Here I Stand');
  assert.equal((await ctx.libraryDb.get(down.id)).name, 'youtube.com/watch');
  assert.deepEqual(asked.sort(), ['https://www.youtube.com/watch?v=fffffffffff', 'https://www.youtube.com/watch?v=ggggggggggg']);

  // Again: nothing but the one that did not answer, and that MAX_ATTEMPTS times in all.
  for (let i = 1; i < MAX_ATTEMPTS; i += 1) assert.deepEqual(await settleLivePages(ctx, { describe }), { unkept: 0, renamed: 0, titled: 0, failed: 1 });
  assert.deepEqual(await settleLivePages(ctx, { describe }), { unkept: 0, renamed: 0, titled: 0, failed: 0 });
  assert.equal(asked.length, 1 + MAX_ATTEMPTS);
  // With nobody to ask (a scripted run) the copies and names are still settled and no title is asked for.
  const second = await copy('Another - YouTube', 'https://youtu.be/hhhhhhhhhhh');
  assert.deepEqual(await settleLivePages(ctx, {}), { unkept: 1, renamed: 1, titled: 0, failed: 0 });
  assert.equal((await ctx.libraryDb.get(second.id)).name, 'Another');
});
