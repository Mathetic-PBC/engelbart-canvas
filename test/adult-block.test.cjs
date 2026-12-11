'use strict';
// Adult content kept off the Stage (2026-12-11, main/browser/adult.cjs): hosts that say what they are, the weekly list's
// hashes, searches asked for with their engine's strict filter, the answer the Stage's request hook gives first (the ad
// blocker on or off), and a list that does not look right never put in use. Nothing leaves this machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAdultBlock, namedAdult, safeSearchUrl, hash64, hashesOf, listed, BLOCKED_TEXT } = require('../src/main/browser/adult.cjs');
const { createAdblock } = require('../src/main/browser/adblock.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'adult-block-test-'));
const noTimers = { setTimeout: () => null, setInterval: () => null, clearTimeout: () => {}, clearInterval: () => {} };

test('a host that says it is an adult site is one; ordinary hosts, place names among them, are not', () => {
  for (const host of ['xvideos.com', 'www.pornhub.com', 'es.xnxx.es', 'tik.porn', 'anything.xxx', 'free-sex.net', 'nsfw-pics.org', 'myhentai.com', 'sub.onlyfans.com', 'chaturbate.com', 'xxx-videos.info', 'xhamster.desi']) {
    assert.equal(namedAdult(host), true, host);
  }
  for (const host of ['google.com', 'essex.ac.uk', 'www.middlesex.edu', 'sussex.com', 'notes.andymatuschak.org', 'en.wikipedia.org', 'sexualhealth.org.au', 'curius.app', 'github.com', 'localhost', '']) {
    assert.equal(namedAdult(host), false, host);
  }
});

test('a search is asked for with its engine\'s strict filter; anything else, or one that has it, is left as it is', () => {
  assert.equal(safeSearchUrl('https://www.google.com/search?q=porn'), 'https://www.google.com/search?q=porn&safe=active');
  assert.equal(safeSearchUrl('https://www.google.com/search?q=x&safe=off'), 'https://www.google.com/search?q=x&safe=active');
  assert.equal(safeSearchUrl('https://www.google.co.uk/search?q=x&tbm=isch'), 'https://www.google.co.uk/search?q=x&tbm=isch&safe=active');
  assert.equal(safeSearchUrl('https://www.google.com/search?q=x&safe=active'), null);
  assert.equal(safeSearchUrl('https://www.bing.com/search?q=x'), 'https://www.bing.com/search?q=x&adlt=strict');
  assert.equal(safeSearchUrl('https://www.bing.com/images/search?q=x&adlt=off'), 'https://www.bing.com/images/search?q=x&adlt=strict');
  assert.equal(safeSearchUrl('https://duckduckgo.com/?q=x'), 'https://duckduckgo.com/?q=x&kp=1');
  assert.equal(safeSearchUrl('https://html.duckduckgo.com/html/?q=x'), 'https://html.duckduckgo.com/html/?q=x&kp=1');
  assert.equal(safeSearchUrl('https://duckduckgo.com/'), null, 'the front page is not a search');
  assert.equal(safeSearchUrl('https://search.yahoo.com/search?p=x'), 'https://search.yahoo.com/search?p=x&vm=r');
  assert.equal(safeSearchUrl('https://search.brave.com/search?q=x'), 'https://search.brave.com/search?q=x&safesearch=strict');
  for (const url of ['https://docs.google.com/document/d/1', 'https://scholar.google.com/scholar?q=x', 'https://www.google.com/maps?q=x', 'https://mail.google.com/', 'https://example.com/search?q=x', 'not a url', 'file:///search']) {
    assert.equal(safeSearchUrl(url), null, url);
  }
});

test('the list\'s domains, kept as sorted hashes: a domain and any host under it are listed, its ending alone is not', async () => {
  const sorted = await hashesOf('# a comment\n\nniche-site.com\nNiche-Site.com\nother.example.net\n*.wild.org\nnot a domain\n', { slice: 2 });
  assert.equal(sorted.length, 3, 'repeats, comments and blank lines dropped');
  assert.ok([...sorted].every((v, i, a) => i === 0 || a[i - 1] < v), 'sorted');
  assert.equal(listed(sorted, 'niche-site.com'), true);
  assert.equal(listed(sorted, 'www.niche-site.com'), true);
  assert.equal(listed(sorted, 'cdn.images.niche-site.com'), true);
  assert.equal(listed(sorted, 'wild.org'), true);
  assert.equal(listed(sorted, 'example.net'), false, 'the domain above a listed one is not listed');
  assert.equal(listed(sorted, 'com'), false);
  assert.equal(listed(sorted, 'site.com'), false);
  assert.equal(hash64('a.com'), hash64('a.com'));
  assert.notEqual(hash64('a.com'), hash64('b.com'));
});

// A stand-in for the weekly list: the three it must hold, `extra`, and enough made-up ones to be the size of a list.
const listText = (extra = []) => ['# Title: Porn Block List', 'pornhub.com', 'xvideos.com', 'xnxx.com', 'niche-site.com', ...extra, ...Array.from({ length: 100050 }, (_, i) => `made-up-${i}.example`)].join('\n');
const answering = (text, status = 200) => async () => ({ ok: status === 200, status, text: async () => text });

test('the request hook\'s answer: an adult host is cancelled, whatever kind of request; a search goes strict; the rest is the ad blocker\'s', async () => {
  const dir = temp();
  const block = createAdultBlock({ dir, refresh: false, timers: noTimers, fetch: answering(listText()) });
  await block.ready();
  assert.deepEqual(block.verdict({ url: 'https://www.xvideos.com/', resourceType: 'mainFrame' }), { cancel: true });
  assert.deepEqual(block.verdict({ url: 'https://img.xnxx-cdn.porn/a.jpg', resourceType: 'image' }), { cancel: true });
  assert.deepEqual(block.verdict({ url: 'https://www.google.com/search?q=x', resourceType: 'mainFrame' }), { redirectURL: 'https://www.google.com/search?q=x&safe=active' });
  assert.deepEqual(block.verdict({ url: 'https://www.google.com/search?q=x&async=1', resourceType: 'xhr' }), { redirectURL: 'https://www.google.com/search?q=x&async=1&safe=active' });
  assert.equal(block.verdict({ url: 'https://www.google.com/search?q=x', resourceType: 'image' }), null, 'a picture is not a search');
  assert.equal(block.verdict({ url: 'https://niche-site.com/', resourceType: 'mainFrame' }), null, 'not listed until the list is fetched');
  assert.equal(block.verdict({ url: 'https://notes.andymatuschak.org/x', resourceType: 'mainFrame' }), null);
  assert.equal(block.message, BLOCKED_TEXT);

  // the weekly list: fetched, kept, used; a fresh start reads what was kept
  assert.ok(await block.refreshNow() > 100000);
  assert.deepEqual(block.verdict({ url: 'https://www.niche-site.com/a', resourceType: 'mainFrame' }), { cancel: true });
  assert.equal(block.isBlocked('https://niche-site.com.evil.example/'), false);
  const again = createAdultBlock({ dir, refresh: false, timers: noTimers });
  await again.ready();
  assert.equal(again.isBlocked('https://niche-site.com/'), true, 'kept on disk and read at start');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).domains, again.domains());

  // in the Stage's session the adult block answers first, the ad blocker switched off or not, a page or not
  const adblock = createAdblock({ cacheDir: temp(), on: false, refresh: false, timers: noTimers });
  const session = { webRequest: { onBeforeRequest: (filter, listener) => { session.listener = listener; } } };
  adblock.attach(session, { owns: () => true, first: (details) => block.verdict(details) });
  const ask = (details) => new Promise((resolve) => session.listener({ id: 1, method: 'GET', referrer: '', webContents: { isDestroyed: () => false, getURL: () => 'https://a.example/' }, ...details }, resolve));
  assert.deepEqual(await ask({ url: 'https://pornhub.com/', resourceType: 'mainFrame' }), { cancel: true });
  assert.deepEqual(await ask({ url: 'https://www.bing.com/search?q=x', resourceType: 'mainFrame' }), { redirectURL: 'https://www.bing.com/search?q=x&adlt=strict' });
  assert.deepEqual(await ask({ url: 'https://a.example/page', resourceType: 'mainFrame' }), {});
});

test('a list that does not look right is never put in use, and the one in use stays', async () => {
  const dir = temp();
  let text = listText(['google.com']);
  const block = createAdultBlock({ dir, refresh: false, timers: noTimers, fetch: async () => ({ ok: true, status: 200, text: async () => text }) });
  await block.ready();
  await assert.rejects(block.refreshNow(), /does not look like the list/, 'an ordinary site in it');
  text = 'pornhub.com\nxvideos.com\nxnxx.com\n';
  await assert.rejects(block.refreshNow(), /has 3 domains/, 'too short');
  const failing = createAdultBlock({ dir, refresh: false, timers: noTimers, fetch: answering('', 503) });
  await assert.rejects(failing.refreshNow(), /answered 503/);
  assert.equal(fs.existsSync(path.join(dir, 'hashes.bin')), false);
  assert.equal(block.domains(), 0);
  assert.equal(block.isBlocked('https://google.com/'), false);
  assert.equal(block.isBlocked('https://xvideos.com/'), true, 'the names hold with no list');
});
