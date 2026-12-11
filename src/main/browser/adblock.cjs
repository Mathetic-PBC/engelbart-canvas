'use strict';
// The Stage's ad blocker (2026-11-30; Hudson's capture bar, Sun 10:27 am: "I should also add an ad blocker.", and at
// 12:21 pm he saved gorhill/uBlock).
//
// Why not uBlock Origin itself (checked on this Electron, 44.4.1, with session.loadExtension in a hidden probe against a
// page on this machine): Electron implements only some of Chrome's extension APIs (docs/api/extensions.md: no
// declarativeNetRequest, no webNavigation, contextMenus or privacy). uBlock Origin (MV2, 1.77.4) loads with those three
// permissions "unknown" and blocks nothing: both ad requests of the probe page reached the server. uBO Lite (MV3,
// 2026.1127.1828) blocks with declarativeNetRequest only, and its service worker does not even register ("Service
// worker registration failed. Status code: 15"). Neither works, and neither would keep working through Electron updates.
//
// So EasyList and EasyPrivacy, the two lists every blocker starts from, are read by Ghostery's filter engine
// (@ghostery/adblocker, MPL-2.0, the engine behind Ghostery's own browser extensions and its Electron package), vendored
// into ./adblock/ by scripts/vendor-adblock.mjs.
//
// What ships, and under what (2026-12-11; Engelbart is closed source, so nothing GPL goes in the app):
//   ghostery-adblocker.cjs  the engine and its dependencies: MPL-2.0 (LICENSE-MPL-2.0.txt), tldts MIT
//                           (LICENSE-tldts.txt). MPL-2.0 is per file: these files stay open (their source is
//                           github.com/ghostery/adblocker), the app around them does not have to be.
//   lists.txt.gz            EasyList and EasyPrivacy as easylist.to publishes them, unchanged: dual GPLv3 / CC BY-SA
//                           3.0, taken under CC BY-SA 3.0 with the attribution it asks for (LICENSE-EasyList.txt).
//   stand-ins.cjs           the stand-ins and the rules that name them, written for Engelbart.
// Left out of the first version (2026-11-30) for their licences: uBlock Origin's own lists (filters, badware, privacy,
// quick fixes, resource abuse, unbreak; uAssets, GPLv3), its stand-ins (resources.json, GPLv3), and Peter Lowe's
// list (no licence in the list; the site's licence page forbids any use that makes money). What that costs: fewer
// trackers and annoyances caught than uBO's defaults, and none of uBO's unbreak fixes for sites EasyList breaks.
//
// The engine is not @ghostery/adblocker-electron: that one takes the session's onHeadersReceived, and Electron keeps one
// listener per event, so the Stage's pdf and Cloudflare check (views.cjs joinSession) would go.
// Here only onBeforeRequest is taken, which nothing else in the Stage's session uses.
//
// What it does, while it is on (the default; <data root>/adblock.json { "on": false } when switched off in Settings or
// in the Stage's sliders menu):
//   - a request made by a Stage page (a tab or a popup a tab opened, `owns`) that a list blocks is cancelled, or
//     answered with a do-nothing stand-in (./adblock/stand-ins.cjs: a blocked analytics or ad script that a page
//     calls, so the page does not stop at the call). Chromium drops a redirect to a data: address (checked on Electron
//     44: the script never runs), so a stand-in is served from a scheme of the app's own, STAND_IN_SCHEME, registered
//     as privileged before the app is ready (main/index.cjs) and answered on the Stage's session only.
//     Never the page itself (mainFrame: a page the person opened always loads), never a request with no page (the
//     app's own fetches through the session: pdfs, Curius, Overleaf copies, page texts, cookie import), never another
//     window in the session (GitHub's sign-in window);
//   - each page gets the lists' rules that hide what is left of an ad (a style sheet inserted as the highlights' is, its
//     rules !important; taken out again when it is switched off). An author sheet, not a user one as uBO uses: Electron 44
//     never takes a user sheet out again (removeInsertedCSS leaves it, checked in a probe), and a switch that does not
//     undo until a reload is no switch.
// The lists ship in the app (./adblock/lists.txt.gz), so it works offline and from the first page. Once a day at most,
// in the background, they are fetched again from Ghostery's mirror into <userData>/adblock/ and used from then on; a
// fetch that fails or looks wrong leaves the lists in use as they were. The engine read from them is kept there too
// (engine.bin), so a launch reads it back in a few milliseconds instead of reading the lists again (about 350 ms).
// Nothing outside Electron's session is touched: no proxy, no DNS, no hosts file.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

// From their publisher (Ghostery's mirror of them was four months old on 2026-12-11).
const LIST_URLS = Object.freeze([
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
]);
// Lists fetched for another set of addresses (the first version's, with uBO's) are never used.
const LIST_SET = crypto.createHash('sha256').update(LIST_URLS.join('\n')).digest('hex').slice(0, 16);
const STAND_IN_SCHEME = 'engelbart-stand-in';
const STAND_IN_PRIVILEGES = Object.freeze({ standard: true, secure: true, supportFetchAPI: true, corsEnabled: true });
const SHIPPED_DIR = path.join(__dirname, 'adblock');
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 10 * 60 * 1000; // after the Stage is first used: never in the way of a launch
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 60 * 1000;
const MIN_LIST_LINES = 20000; // the two hold about 135,000 lines; far fewer is a page of something else
const PROBE_AD = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'; // what any good set of lists blocks
const ENGINE_OPTIONS = Object.freeze({ enableCompression: false, loadCosmeticFilters: true, loadNetworkFilters: true, enableHtmlFiltering: false, loadExtendedSelectors: false });
const COSMETICS = Object.freeze({ getBaseRules: true, getInjectionRules: false, getExtendedRules: false, getRulesFromDOM: false, getRulesFromHostname: true });

const loadLibrary = () => require('./adblock/ghostery-adblocker.cjs');
const STAND_INS = require('./adblock/stand-ins.cjs');

// The switch, kept with the person's other settings: <data root>/adblock.json. None, or one that cannot be read: on.
const settingFile = (dataRoot) => path.join(dataRoot, 'adblock.json');
/** → { on } */
function readSetting(dataRoot) {
  try { const held = JSON.parse(fs.readFileSync(settingFile(dataRoot), 'utf8')); return { on: !(held && held.on === false) }; } catch { return { on: true }; }
}
/** Keeps `on`. → { on } */
function writeSetting(dataRoot, on) {
  const file = settingFile(dataRoot), value = { on: on !== false };
  writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
  return value;
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, data, { mode: 0o600 });
  fs.renameSync(temporary, file);
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const gunzipText = (file) => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * The page a request is made for, as the lists mean it (for `$third-party` and `$domain=`): the frame that asks, else
 * the tab's page. A frame's own load is judged by the page it is in.
 */
function sourceOf(details, contents) {
  if (details.resourceType !== 'subFrame') {
    try { const frame = details.frame; if (frame && frame.url && /^https?:/i.test(frame.url)) return frame.url; } catch { /* the frame went */ }
  }
  try { const url = contents.getURL(); if (url) return url; } catch { /* the page went */ }
  return String(details.referrer || '');
}

/** Whether an engine read from fetched lists blocks the one ad every good set of lists blocks. */
function sane(lib, engine) {
  const verdict = engine.match(lib.Request.fromRawDetails({ url: PROBE_AD, sourceUrl: 'https://news.example.com/', type: 'script' }));
  return !!(verdict && (verdict.match || verdict.redirect));
}

/**
 * The blocker. `cacheDir`: where fetched lists and the engine read from them are kept (<userData>/adblock). `on`: the
 * switch as kept. `fetch(url, init)`: the network, for the daily refresh only. `refresh`: false never fetches (the
 * smokes, a headless run). `now`, `timers`, `shippedDir`, `library`: for the tests.
 */
function createAdblock({ cacheDir, on = true, fetch = globalThis.fetch, refresh = true, now = Date.now, timers = { setTimeout, setInterval, clearTimeout, clearInterval }, shippedDir = SHIPPED_DIR, library = loadLibrary, log = () => {} } = {}) {
  let isOn = on !== false;
  let engine = null;
  let loading = null;
  let lib = null;
  let refreshing = null;
  let scheduled = false;
  const handles = [];
  const pages = new Set(); // the Stage's pages, each dressed (cosmetics) with each new document
  const sheets = new WeakMap(); // page -> the key of the style sheet inserted in its document
  const counts = { blocked: 0, redirected: 0, allowed: 0 };
  const sessionsAttached = new WeakSet();
  const standIns = new Map(); // a stand-in's name -> { body, contentType }, as the lists' redirects name them

  const file = (name) => path.join(cacheDir, name);
  const lib$ = () => (lib || (lib = library()));

  /** Where the lists in use come from: the ones fetched last, when newer than those the app ships. */
  function source() {
    const shipped = readJson(path.join(shippedDir, 'lists.json')) || {};
    const state = readJson(file('state.json')) || {};
    const shippedAt = Date.parse(shipped.taken) || 0;
    const fetched = { id: `fetched:${state.fetchedAt}`, lists: () => gunzipText(file('lists.txt.gz')) };
    const ours = { id: `shipped:${shipped.taken || ''}`, lists: () => gunzipText(path.join(shippedDir, 'lists.txt.gz')) };
    return Number(state.fetchedAt) > shippedAt && state.set === LIST_SET ? [fetched, ours] : [ours];
  }

  // The lists, with the rules that name the stand-ins, and the stand-ins themselves (./adblock/stand-ins.cjs).
  function build(text) {
    const made = lib$().FiltersEngine.parse(`${text}\n${STAND_INS.RULES}\n`, ENGINE_OPTIONS);
    const resources = STAND_INS.resourcesText();
    try { made.updateResources(resources, sha(resources)); } catch (error) { log(`adblock: stand-ins not read (${error && error.message})`); }
    return made;
  }
  // A kept engine is read back only while the engine, the lists and the stand-ins are the same.
  const STAND_INS_KEY = sha(`${STAND_INS.RULES}\n${STAND_INS.resourcesText()}`);

  function keepEngine(made, key) {
    try {
      writeAtomic(file('engine.bin'), Buffer.from(made.serialize()));
      writeAtomic(file('engine.json'), JSON.stringify({ key }));
    } catch (error) { log(`adblock: engine not kept (${error && error.message})`); }
  }

  function loadEngine() {
    const { FiltersEngine, ENGINE_VERSION } = lib$();
    for (const from of source()) {
      const key = `${ENGINE_VERSION}|${from.id}|${STAND_INS_KEY}`;
      const held = readJson(file('engine.json'));
      if (held && held.key === key) {
        try { return FiltersEngine.deserialize(new Uint8Array(fs.readFileSync(file('engine.bin')))); } catch { /* read the lists again */ }
      }
      try {
        const made = build(from.lists());
        keepEngine(made, key);
        return made;
      } catch (error) { log(`adblock: lists ${from.id} not read (${error && error.message})`); }
    }
    throw new Error('No ad block lists could be read');
  }

  /** The engine, read once (a promise, so a request made while it is read waits for it rather than going through). */
  function ready() {
    if (engine) return Promise.resolve(engine);
    if (!loading) {
      loading = new Promise((resolve) => setImmediate(resolve)).then(() => { engine = loadEngine(); return engine; });
      loading.catch((error) => { log(`adblock: ${error && error.message}`); loading = null; });
    }
    return loading;
  }

  /** The answer for a request (webRequest's callback argument): {} to let it go, { cancel } or { redirectURL }. */
  function verdict(details, contents, using = engine) {
    const { Request } = lib$();
    const request = Request.fromRawDetails({ requestId: String(details.id), tabId: details.webContentsId || 0, url: details.url, sourceUrl: sourceOf(details, contents), type: details.resourceType || 'other' });
    if (request.type === 'other') request.guessTypeOfRequest();
    const { match, redirect } = using.match(request);
    if (redirect && redirect.filename && details.resourceType !== 'subFrame') { // a frame is never sent to the app's scheme
      counts.redirected += 1;
      standIns.set(redirect.filename, { body: redirect.body, contentType: redirect.contentType });
      return { redirectURL: `${STAND_IN_SCHEME}://r/${encodeURIComponent(redirect.filename)}` };
    }
    if (match || redirect) { counts.blocked += 1; return { cancel: true }; }
    counts.allowed += 1;
    return {};
  }

  /**
   * Takes the session's onBeforeRequest. `owns(contents)`: whether a page is the Stage's (a tab or its popup). `first(details)`:
   * asked before the blocker, on or off, for every request of the session (the adult block, ./adult.cjs): its answer, or null.
   */
  function attach(browsing, { owns, first = null }) {
    if (sessionsAttached.has(browsing)) return;
    sessionsAttached.add(browsing);
    if (browsing.protocol && typeof browsing.protocol.handle === 'function') browsing.protocol.handle(STAND_IN_SCHEME, (request) => standInResponse(request.url));
    browsing.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      let answered = false;
      const answer = (value) => { if (!answered) { answered = true; callback(value); } };
      try {
        const before = first ? first(details) : null;
        if (before) return answer(before);
        if (!isOn || details.resourceType === 'mainFrame') return answer({});
        const contents = details.webContents;
        if (!contents || contents.isDestroyed() || !owns(contents)) return answer({});
        if (engine) return answer(verdict(details, contents));
        ready().then((made) => { try { answer(isOn && !contents.isDestroyed() ? verdict(details, contents, made) : {}); } catch { answer({}); } }, () => answer({}));
      } catch (error) {
        log(`adblock: ${error && error.message}`);
        answer({});
      }
    });
    void ready().catch(() => {});
    schedule();
  }

  /** What a stand-in's address answers (a Response): its body, base64 ones decoded; anything else, nothing. */
  function standInResponse(url) {
    let name = '';
    try { name = decodeURIComponent(new URL(url).pathname.slice(1)); } catch { name = ''; }
    const held = standIns.get(name);
    if (!held) return new Response('', { status: 404 });
    const base64 = /;base64$/i.test(held.contentType || '');
    const type = String(held.contentType || 'text/plain').replace(/;base64$/i, '');
    return new Response(base64 ? Buffer.from(held.body, 'base64') : held.body, { status: 200, headers: { 'content-type': type, 'access-control-allow-origin': '*' } });
  }

  async function dress(contents) {
    if (!contents || contents.isDestroyed()) return;
    sheets.delete(contents); // a new document has none of the last one's
    if (!isOn) return;
    const url = contents.getURL();
    if (!/^https?:/i.test(url)) return;
    const made = await ready();
    if (!isOn || contents.isDestroyed() || contents.getURL() !== url) return;
    const page = lib$().Request.fromRawDetails({ url, type: 'mainFrame' });
    const { styles } = made.getCosmeticsFilters({ url, hostname: page.hostname, domain: page.domain || '', ...COSMETICS });
    if (!styles) return;
    const key = await contents.insertCSS(styles, { cssOrigin: 'author' });
    if (contents.isDestroyed()) return;
    if (!isOn) { await contents.removeInsertedCSS(key).catch(() => {}); return; }
    sheets.set(contents, key);
  }

  /** A Stage page (tab or popup): the rules that hide what is left of an ad, with each document it loads. */
  function page(contents) {
    if (!contents || pages.has(contents)) return;
    pages.add(contents);
    contents.on('dom-ready', () => { void dress(contents).catch(() => {}); });
    contents.once('destroyed', () => pages.delete(contents));
  }

  /** The switch: at once for every request from now on, and the hiding rules taken out of or put into open pages. */
  function set(value) {
    isOn = value !== false;
    for (const contents of pages) {
      if (contents.isDestroyed()) { pages.delete(contents); continue; }
      const key = sheets.get(contents);
      if (!isOn && key) { sheets.delete(contents); void contents.removeInsertedCSS(key).catch(() => {}); }
      if (isOn && !key && !contents.isLoading()) void dress(contents).catch(() => {});
    }
    return { on: isOn };
  }

  const due = () => { const state = readJson(file('state.json')) || {}; return !(now() - (Number(state.triedAt) || 0) < DAY_MS); };

  async function get(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response || !response.ok) throw new Error(`${url}: ${response ? response.status : 'no answer'}`);
    const text = await response.text();
    if (!text || text.length < 1000) throw new Error(`${url}: too short`);
    return text;
  }

  /** The lists fetched again and put in use; the ones in use stay when anything about it fails. → true when replaced */
  function refreshNow() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const state = readJson(file('state.json')) || {};
      writeAtomic(file('state.json'), JSON.stringify({ ...state, triedAt: now() }));
      const texts = [];
      for (const url of LIST_URLS) texts.push(await get(url));
      const text = texts.join('\n');
      if (text.split('\n').length < MIN_LIST_LINES) throw new Error('the fetched lists do not look like lists');
      const made = build(text);
      if (!sane(lib$(), made)) throw new Error('the fetched lists do not look like lists');
      const fetchedAt = now();
      writeAtomic(file('lists.txt.gz'), zlib.gzipSync(text));
      writeAtomic(file('state.json'), JSON.stringify({ triedAt: fetchedAt, fetchedAt, set: LIST_SET }));
      keepEngine(made, `${lib$().ENGINE_VERSION}|fetched:${fetchedAt}|${STAND_INS_KEY}`);
      engine = made;
      loading = Promise.resolve(made);
      return true;
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function check() {
    if (!due()) return;
    refreshNow().catch((error) => log(`adblock: lists not refreshed (${error && error.message})`));
  }

  function schedule() {
    if (!refresh || scheduled) return;
    scheduled = true;
    const first = timers.setTimeout(check, FIRST_CHECK_MS);
    const every = timers.setInterval(check, CHECK_EVERY_MS);
    for (const handle of [first, every]) { if (handle && typeof handle.unref === 'function') handle.unref(); handles.push(handle); }
  }

  function stop() {
    for (const handle of handles.splice(0)) { timers.clearTimeout(handle); timers.clearInterval(handle); }
    scheduled = false;
  }

  return { attach, page, set, isOn: () => isOn, ready, refreshNow, check, stop, verdict: (details, contents) => verdict(details, contents), standInResponse, counts };
}

module.exports = { STAND_IN_SCHEME, STAND_IN_PRIVILEGES, createAdblock, readSetting, writeSetting, settingFile, sourceOf, LIST_URLS, LIST_SET, SHIPPED_DIR, DAY_MS };
