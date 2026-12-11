'use strict';
// The Stage's ad blocker (2026-11-30, main/browser/adblock.cjs): the lists it ships block an ad and let a page's own
// files through, never the page itself, never a request no Stage page made; the switch; the engine kept; the daily
// refresh, which never leaves it worse off.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { STAND_IN_SCHEME, createAdblock, readSetting, writeSetting, settingFile, LIST_URLS, LIST_SET, SHIPPED_DIR, DAY_MS } = require('../src/main/browser/adblock.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'adblock-test-'));
const noTimers = { setTimeout: () => null, setInterval: () => null, clearTimeout: () => {}, clearInterval: () => {} };

function fakePage(url = 'https://news.example.com/story') {
  const page = new EventEmitter();
  page.url = url;
  page.sheets = new Map();
  let n = 0;
  page.getURL = () => page.url;
  page.isDestroyed = () => false;
  page.isLoading = () => false;
  page.insertCSS = async (css, options) => { const key = `k${(n += 1)}`; page.sheets.set(key, { css, options }); return key; };
  page.removeInsertedCSS = async (key) => { page.sheets.delete(key); };
  return page;
}

function fakeSession() {
  const session = { listener: null, filter: null };
  session.webRequest = { onBeforeRequest: (filter, listener) => { session.filter = filter; session.listener = listener; } };
  session.ask = (details) => new Promise((resolve) => session.listener({ id: 1, method: 'GET', referrer: '', ...details }, resolve));
  return session;
}

async function attached({ cacheDir = temp(), on = true, owns = () => true, ...rest } = {}) {
  const blocker = createAdblock({ cacheDir, on, refresh: false, timers: noTimers, ...rest });
  const session = fakeSession();
  blocker.attach(session, { owns });
  await blocker.ready();
  return { blocker, session, cacheDir };
}

test('the switch is on until it is switched off, and kept in <data root>/adblock.json', () => {
  const root = temp();
  assert.deepEqual(readSetting(root), { on: true });
  assert.deepEqual(writeSetting(root, false), { on: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(settingFile(root), 'utf8')), { on: false });
  assert.deepEqual(readSetting(root), { on: false });
  assert.deepEqual(writeSetting(root, true), { on: true });
  fs.writeFileSync(settingFile(root), 'not json');
  assert.deepEqual(readSetting(root), { on: true }, 'a file that cannot be read is the default');
});

test('the shipped lists block an ad request from a Stage page and let the page and its own files through', async () => {
  const { session } = await attached();
  assert.deepEqual(session.filter, { urls: ['http://*/*', 'https://*/*'] });
  const page = fakePage();
  const ad = await session.ask({ url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'script', webContents: page, webContentsId: 7 });
  assert.ok(ad.cancel === true || ad.redirectURL === `${STAND_IN_SCHEME}://r/googlesyndication_adsbygoogle.js`, `an ad script is blocked (or answered by the app's stand-in): ${JSON.stringify(ad)}`);
  const pixel = await session.ask({ url: 'https://ad.doubleclick.net/ddm/trackimp/x.gif', resourceType: 'image', webContents: page, webContentsId: 7 });
  assert.ok(pixel.cancel === true || pixel.redirectURL, 'an ad image is blocked');
  assert.deepEqual(await session.ask({ url: 'https://news.example.com/app.js', resourceType: 'script', webContents: page, webContentsId: 7 }), {});
  assert.deepEqual(await session.ask({ url: 'https://cdn.jsdelivr.net/npm/katex@0.16.47/dist/katex.min.js', resourceType: 'script', webContents: page, webContentsId: 7 }), {});
  // the page the person opened always loads, an ad network's own address too
  assert.deepEqual(await session.ask({ url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'mainFrame', webContents: page, webContentsId: 7 }), {});
});

test('sign-ins and the sites he reads on the Stage are not blocked', async () => {
  const { session } = await attached();
  const at = (url) => fakePage(url);
  const loads = [
    ['https://accounts.google.com/v3/signin/identifier?continue=x', 'subFrame', 'https://substack.com/sign-in'],
    ['https://accounts.google.com/gsi/client', 'script', 'https://substack.com/sign-in'],
    ['https://apis.google.com/js/platform.js', 'script', 'https://substack.com/sign-in'],
    ['https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js', 'script', 'https://substack.com/sign-in'],
    ['https://www.google.com/recaptcha/api.js', 'script', 'https://github.com/login'],
    ['https://github.githubassets.com/assets/app.js', 'script', 'https://github.com/login'],
    ['https://substackcdn.com/bundle/assets/entry.js', 'script', 'https://escapingflatland.substack.com/p/x'],
    ['https://substack.com/api/v1/posts/x', 'xhr', 'https://escapingflatland.substack.com/p/x'],
    ['https://curius.app/api/user', 'xhr', 'https://curius.app/'],
    ['https://challenges.cloudflare.com/turnstile/v0/api.js', 'script', 'https://www.example.org/'],
    ['https://arxiv.org/pdf/2401.00001', 'xhr', 'https://arxiv.org/abs/2401.00001'],
  ];
  for (const [url, resourceType, from] of loads) assert.deepEqual(await session.ask({ url, resourceType, webContents: at(from), webContentsId: 3 }), {}, `${url} from ${from}`);
});

test('nothing is blocked for a request no Stage page made, or while it is off', async () => {
  const mine = fakePage();
  const other = fakePage();
  const ad = (contents) => ({ url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'script', webContents: contents, webContentsId: contents ? 4 : undefined });
  const { blocker, session } = await attached({ owns: (contents) => contents === mine });
  assert.deepEqual(await session.ask(ad(null)), {}, "the app's own fetch through the session");
  assert.deepEqual(await session.ask(ad(other)), {}, 'another window in the session (GitHub sign-in)');
  assert.notDeepEqual(await session.ask(ad(mine)), {});
  assert.deepEqual(blocker.set(false), { on: false });
  assert.deepEqual(await session.ask(ad(mine)), {});
  blocker.set(true);
  assert.notDeepEqual(await session.ask(ad(mine)), {});
  const off = await attached({ on: false });
  assert.equal(off.blocker.isOn(), false);
  assert.deepEqual(await off.session.ask(ad(fakePage())), {});
});

test('a blocked analytics script a page calls is answered with a stand-in that does nothing, from the app\'s own scheme', async () => {
  const { blocker, session } = await attached();
  const got = await session.ask({ url: 'https://www.google-analytics.com/analytics.js', resourceType: 'script', webContents: fakePage(), webContentsId: 5 });
  assert.equal(got.redirectURL, `${STAND_IN_SCHEME}://r/google-analytics_analytics.js`, 'never a data: address, which Chromium drops');
  const response = blocker.standInResponse(got.redirectURL);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/javascript');
  assert.match(await response.text(), /\bga\b/);
  assert.equal(blocker.standInResponse(`${STAND_IN_SCHEME}://r/not-one.js`).status, 404, 'only a stand-in a list named');
});

test('the stand-ins are served on the Stage session it is attached to', async () => {
  const blocker = createAdblock({ cacheDir: temp(), refresh: false, timers: noTimers });
  const session = fakeSession();
  const handled = [];
  session.protocol = { handle: (scheme, fn) => handled.push([scheme, fn]) };
  blocker.attach(session, { owns: () => true });
  blocker.attach(session, { owns: () => true });
  assert.deepEqual(handled.map(([scheme]) => scheme), [STAND_IN_SCHEME], 'once');
});

test('a request made before the engine is read waits for it rather than going through', async () => {
  const blocker = createAdblock({ cacheDir: temp(), refresh: false, timers: noTimers });
  const session = fakeSession();
  blocker.attach(session, { owns: () => true });
  const got = await session.ask({ url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'script', webContents: fakePage(), webContentsId: 7 });
  assert.notDeepEqual(got, {});
});

test('the engine read from the lists is kept, and read back on the next launch', async () => {
  const cacheDir = temp();
  await attached({ cacheDir });
  const held = JSON.parse(fs.readFileSync(path.join(cacheDir, 'engine.json'), 'utf8'));
  const shipped = JSON.parse(fs.readFileSync(path.join(SHIPPED_DIR, 'lists.json'), 'utf8'));
  assert.match(held.key, new RegExp(`^${shipped.engine}\\|shipped:${shipped.taken.replace(/[.]/g, '\\.')}\\|[0-9a-f]{16}$`), 'the engine, the lists and the stand-ins');
  assert.ok(fs.statSync(path.join(cacheDir, 'engine.bin')).size > 1e6);
  const began = Date.now();
  const again = createAdblock({ cacheDir, refresh: false, timers: noTimers });
  await again.ready();
  assert.ok(Date.now() - began < 300, 'read back, not read from the lists again');
  // a kept engine that cannot be read: the lists again
  fs.writeFileSync(path.join(cacheDir, 'engine.bin'), 'broken');
  const third = createAdblock({ cacheDir, refresh: false, timers: noTimers });
  const { session } = { session: fakeSession() };
  third.attach(session, { owns: () => true });
  assert.notDeepEqual(await session.ask({ url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'script', webContents: fakePage(), webContentsId: 1 }), {});
});

test('each document of a Stage page gets the hiding rules as a style sheet, taken out when switched off', async () => {
  const { blocker } = await attached();
  const page = fakePage('https://www.nytimes.com/');
  blocker.page(page);
  page.emit('dom-ready');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(page.sheets.size, 1);
  const [{ css, options }] = page.sheets.values();
  assert.match(css, /display: none !important/);
  assert.deepEqual(options, { cssOrigin: 'author' }, 'an author sheet: Electron never takes a user one out again');
  blocker.set(false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(page.sheets.size, 0);
  page.emit('dom-ready');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(page.sheets.size, 0, 'nothing while off');
  blocker.set(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(page.sheets.size, 1, 'back when switched on');
  const disk = fakePage('file:///Users/x/page.html');
  blocker.page(disk);
  disk.emit('dom-ready');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(disk.sheets.size, 0, 'a page on disk is left alone');
});

const shippedText = () => zlib.gunzipSync(fs.readFileSync(path.join(SHIPPED_DIR, 'lists.txt.gz'))).toString('utf8');

test('the daily refresh puts fetched lists in use, kept for the next launch', async () => {
  const cacheDir = temp();
  let clock = Date.parse('2030-01-01T00:00:00Z');
  const asked = [];
  const text = shippedText();
  const body = (url) => (url === LIST_URLS[0] ? `${text}\n||widgets.fetched-only.example^` : '! a list\n'.repeat(200));
  const fetch = async (url) => { asked.push(url); return { ok: true, status: 200, text: async () => body(url) }; };
  const { blocker, session } = await attached({ cacheDir, fetch, now: () => clock });
  const fresh = { url: 'https://widgets.fetched-only.example/widget.js', resourceType: 'script', webContents: fakePage(), webContentsId: 2 };
  assert.deepEqual(await session.ask(fresh), {}, 'not in the shipped lists');
  assert.equal(await blocker.refreshNow(), true);
  assert.deepEqual(asked, [...LIST_URLS]);
  assert.deepEqual(await session.ask(fresh), { cancel: true });
  const state = JSON.parse(fs.readFileSync(path.join(cacheDir, 'state.json'), 'utf8'));
  assert.equal(state.fetchedAt, clock);
  assert.equal(state.set, LIST_SET, 'kept with the set of lists it was fetched for');
  // the next launch uses them, from its kept engine
  const next = await attached({ cacheDir, now: () => clock });
  assert.deepEqual(await next.session.ask(fresh), { cancel: true });
  // at most once a day
  asked.length = 0;
  blocker.check();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(asked.length, 0);
  clock += DAY_MS + 1;
  blocker.check();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(asked.length > 0, 'a day later it fetches again');
});

test('a refresh that fails, or fetches something that is not lists, leaves the lists in use', async () => {
  const cacheDir = temp();
  const clock = Date.parse('2030-01-01T00:00:00Z');
  const failing = async () => ({ ok: false, status: 503, text: async () => '' });
  const { blocker, session } = await attached({ cacheDir, fetch: failing, now: () => clock });
  await assert.rejects(blocker.refreshNow(), /503/);
  const ad = { url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', resourceType: 'script', webContents: fakePage(), webContentsId: 2 };
  assert.notDeepEqual(await session.ask(ad), {});
  assert.equal(JSON.parse(fs.readFileSync(path.join(cacheDir, 'state.json'), 'utf8')).triedAt, clock, 'tried today: not again until tomorrow');
  assert.equal(fs.existsSync(path.join(cacheDir, 'lists.txt.gz')), false);
  const portal = async () => ({ ok: true, status: 200, text: async () => `<html>${'<p>Sign in to the wifi</p>'.repeat(100)}</html>` });
  const other = await attached({ cacheDir: temp(), fetch: portal, now: () => clock });
  await assert.rejects(other.blocker.refreshNow(), /do not look like lists/);
  assert.notDeepEqual(await other.session.ask(ad), {});
});

test('the refresh is never scheduled when refresh is off, and once a day at most when on', () => {
  const made = [];
  const timers = { setTimeout: (fn, ms) => { made.push(['timeout', ms]); return { unref() {} }; }, setInterval: (fn, ms) => { made.push(['interval', ms]); return { unref() {} }; }, clearTimeout: () => {}, clearInterval: () => {} };
  createAdblock({ cacheDir: temp(), refresh: false, timers }).attach(fakeSession(), { owns: () => true });
  assert.deepEqual(made, []);
  const on = createAdblock({ cacheDir: temp(), refresh: true, timers });
  on.attach(fakeSession(), { owns: () => true });
  assert.equal(made.length, 2);
  assert.ok(made[0][1] >= 60 * 1000, 'not at launch');
  on.stop();
});

// 2026-12-11: Engelbart ships closed source, so the blocker ships nothing GPL (the first version answered blocked scripts
// with uBlock Origin's stand-ins and read uBO's own lists, both GPLv3).
test('what ships in adblock/: the MPL engine, EasyList and EasyPrivacy from easylist.to with their notice, stand-ins of our own; nothing of uBlock Origin', () => {
  const files = fs.readdirSync(SHIPPED_DIR).sort();
  assert.deepEqual(files, ['LICENSE-EasyList.txt', 'LICENSE-MPL-2.0.txt', 'LICENSE-tldts.txt', 'ghostery-adblocker.cjs', 'lists.json', 'lists.txt.gz', 'stand-ins.cjs']);
  const shipped = JSON.parse(fs.readFileSync(path.join(SHIPPED_DIR, 'lists.json'), 'utf8'));
  assert.deepEqual(shipped.lists, ['https://easylist.to/easylist/easylist.txt', 'https://easylist.to/easylist/easyprivacy.txt']);
  assert.deepEqual(LIST_URLS, shipped.lists, 'the refresh fetches the same two');
  assert.equal(shipped.resources, undefined, 'no resources.json');
  const titles = shippedText().match(/^! Title: .*$/gm);
  assert.deepEqual(titles, ['! Title: EasyList', '! Title: EasyPrivacy']);
  assert.ok(!/^! Title: (uBlock|Peter Lowe)|^! (Homepage|License): .*(uAssets|pgl\.yoyo)/im.test(shippedText()), 'no header of another list');
  const notice = fs.readFileSync(path.join(SHIPPED_DIR, 'LICENSE-EasyList.txt'), 'utf8');
  assert.match(notice, /The EasyList authors \(https:\/\/easylist\.to\/\)/);
  assert.match(notice, /Attribution-ShareAlike 3\.0/);
  for (const name of files.filter((n) => /\.(cjs|json|txt)$/.test(n))) {
    assert.ok(!/GNU GENERAL PUBLIC LICENSE|gorhill|uBlock Origin/.test(fs.readFileSync(path.join(SHIPPED_DIR, name), 'utf8').replace(/nothing here is taken from uBlock Origin|uBlock Origin, whose/g, '')), `${name}: nothing GPL`);
  }
  const head = fs.readFileSync(path.join(SHIPPED_DIR, 'ghostery-adblocker.cjs'), 'utf8').split('\n')[0];
  assert.ok(head.split(/, |: /).filter((part) => /@\d/.test(part)).every((part) => /\((MPL-2\.0|MIT)\)\.?$/.test(part)), `every bundled package MPL-2.0 or MIT: ${head}`);
});

test('the stand-ins: a redirect-rule answers only what a list already blocks; the page\'s ga(), dataLayer and googletag calls go on', async () => {
  const { RESOURCES, RULES } = require('../src/main/browser/adblock/stand-ins.cjs');
  assert.ok(RULES.split('\n').filter((line) => line && !line.startsWith('!')).every((line) => /\$script,redirect-rule=/.test(line)), 'never a plain block');
  const { session, blocker } = await attached();
  const ask = (url) => session.ask({ url, resourceType: 'script', webContents: fakePage(), webContentsId: 6 });
  assert.equal((await ask('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')).redirectURL, `${STAND_IN_SCHEME}://r/googlesyndication_adsbygoogle.js`);
  assert.equal((await ask('https://securepubads.g.doubleclick.net/tag/js/gpt.js')).redirectURL, `${STAND_IN_SCHEME}://r/googletagservices_gpt.js`);
  assert.equal((await ask('https://www.googletagmanager.com/gtm.js?id=GTM-X')).redirectURL, `${STAND_IN_SCHEME}://r/googletagmanager_gtm.js`);
  // a request a list names a stand-in for that is not ours: the engine's own empty file of its kind
  const named = RESOURCES.redirects.flatMap((r) => [r.name, ...r.aliases]);
  for (const name of ['noopjs', 'nooptext', '1x1.gif']) assert.ok(named.includes(name), name);
  assert.equal(blocker.standInResponse(`${STAND_IN_SCHEME}://r/nothing-asked.js`).status, 404);

  const vm = require('node:vm');
  const run = async (name, page) => {
    const body = RESOURCES.redirects.find((r) => r.name === name).body;
    const window = { setTimeout, Date, Proxy, Array, ...page };
    window.window = window;
    vm.runInNewContext(body, window);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return window;
  };
  // analytics.js: the queue the page's snippet left is run, a hitCallback is called (a link that waits on it goes)
  const calls = [];
  const queued = function () { (queued.q = queued.q || []).push(arguments); };
  queued('create', 'UA-1', 'auto');
  queued((tracker) => calls.push(typeof tracker.get));
  const ga = await run('google-analytics_analytics.js', { ga: queued });
  ga.ga('send', 'event', 'outbound', 'click', { hitCallback: () => calls.push('went') });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(calls, ['function', 'went']);
  assert.equal(typeof ga.ga.getAll()[0].send, 'function');
  // gtm.js / gtag: dataLayer kept, an eventCallback called
  const done = [];
  const gtm = await run('googletagmanager_gtm.js', { dataLayer: [{ event: 'gtm.js' }] });
  gtm.dataLayer.push({ event: 'click', eventCallback: () => done.push('cb') });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(done, ['cb']);
  assert.equal(gtm.dataLayer.length, 2);
  // gpt.js: cmd runs what was queued and what is pushed; any chain of calls answers
  const ran = [];
  const gpt = await run('googletagservices_gpt.js', { googletag: { cmd: [() => ran.push('queued')] } });
  gpt.googletag.cmd.push(() => { ran.push('pushed'); gpt.googletag.defineSlot('/1/x', [300, 250], 'div-1').addService(gpt.googletag.pubads()); gpt.googletag.pubads().enableSingleRequest().setTargeting('a', 'b'); gpt.googletag.enableServices(); gpt.googletag.display('div-1'); });
  assert.deepEqual(ran, ['queued', 'pushed']);
  assert.equal(gpt.googletag.pubads().getSlots().length, 0);
  assert.equal(gpt.googletag.then, undefined, 'not taken for a promise');
  // adsbygoogle.js
  const ads = await run('googlesyndication_adsbygoogle.js', { adsbygoogle: [{}] });
  assert.equal(ads.adsbygoogle.loaded, true);
  assert.doesNotThrow(() => ads.adsbygoogle.push({}));
});

test('lists fetched for another set of addresses (the first version\'s, with uBlock Origin\'s) are never used', async () => {
  const cacheDir = temp();
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'lists.txt.gz'), zlib.gzipSync(`${shippedText()}\n||widgets.old-set.example^`));
  fs.writeFileSync(path.join(cacheDir, 'state.json'), JSON.stringify({ triedAt: Date.parse('2030-01-01'), fetchedAt: Date.parse('2030-01-01') }));
  const { session } = await attached({ cacheDir });
  assert.deepEqual(await session.ask({ url: 'https://widgets.old-set.example/w.js', resourceType: 'script', webContents: fakePage(), webContentsId: 2 }), {}, 'the shipped lists, not the old fetch');
  fs.writeFileSync(path.join(cacheDir, 'state.json'), JSON.stringify({ triedAt: Date.parse('2030-01-01'), fetchedAt: Date.parse('2030-01-01'), set: LIST_SET }));
  const again = await attached({ cacheDir });
  assert.deepEqual(await again.session.ask({ url: 'https://widgets.old-set.example/w.js', resourceType: 'script', webContents: fakePage(), webContentsId: 2 }), { cancel: true }, 'a fetch of this set is used');
});
