'use strict';

// Adult content kept off the Stage (2026-12-11). Hudson, Dec 1 04:40 UTC, with a picture of the Stage showing a search
// for porn with its results: "it isnt working in engelbart". The block he keeps on this Mac covers his browsers; the
// Stage is a browser of Engelbart's own, which nothing outside the app sees into. So the Stage has its own, always on,
// with no switch here (a switch in Engelbart would be a way around the block he set for himself; AGENTS.md: making it
// stricter is always allowed, loosening goes through his blocker's own settings).
//
// Three parts, every request a Stage page makes (pages, frames, pictures, scripts), whether the ad blocker is on or not:
//  - searches are asked for with the search engine's own strict filter: Google safe=active, Bing adlt=strict,
//    DuckDuckGo kp=1, Yahoo vm=r, Brave safesearch=strict (each the engine's documented parameter);
//  - a host that says what it is: the .xxx, .porn, .sex and .adult domains, a name with "porn" or "hentai" in it, a name
//    part that is "xxx", "sex", "porno" or "nsfw", and the best-known sites by name, whatever their domain ends in;
//  - The Block List Project's porn list (github.com/blocklistproject/Lists, alt-version/porn-nl.txt, about 950,000
//    domains, MIT/Unlicense), fetched once a week into <userData>/adult-block/ and kept there as sorted 64-bit hashes of
//    the domains (8 MB, read at start), never shipped with the app. A host is blocked when it or a domain above it is
//    there. Until it is fetched, and offline, the first two parts hold on their own.
// A page blocked is not loaded (the Stage says why, views.cjs); anything else blocked simply does not arrive.

const fs = require('node:fs');
const path = require('node:path');

const LIST_URL = 'https://raw.githubusercontent.com/blocklistproject/Lists/master/alt-version/porn-nl.txt';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 2 * 60 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 120 * 1000;
const MIN_ENTRIES = 100000; // a list with fewer is not the list
const MUST_HOLD = ['pornhub.com', 'xvideos.com', 'xnxx.com'];
const MUST_NOT_HOLD = ['google.com', 'wikipedia.org', 'github.com', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'reddit.com', 'substack.com'];
const BLOCKED_TEXT = 'Engelbart doesn’t show adult sites on the Stage.';

const ADULT_TLDS = new Set(['xxx', 'porn', 'sex', 'adult']);
const INSIDE = /porn|hentai/;
const PARTS = new Set(['xxx', 'sex', 'porno', 'nsfw']);
// The best-known sites by the name before their domain's ending (xvideos.com, xvideos.es, …).
const NAMES = new Set([
  'xvideos', 'xnxx', 'xhamster', 'pornhub', 'redtube', 'youporn', 'tube8', 'spankbang', 'eporner', 'tnaflix', 'motherless',
  'chaturbate', 'stripchat', 'bongacams', 'livejasmin', 'cam4', 'camsoda', 'myfreecams', 'onlyfans', 'fansly', 'brazzers',
  'beeg', 'txxx', 'hqporner', 'rule34', 'nhentai', 'hanime', 'erome', 'fapello', 'thothub', 'porntrex', 'xxxbunker',
  'tubegalore', 'sunporno', 'drtuber', 'nuvid', 'hclips', 'upornia', 'vjav', 'javhd', 'missav', 'jable', 'iwara',
  'literotica', 'f95zone', 'manyvids', 'clips4sale', 'pornpics', 'imagefap', 'sxyprn', 'daftsex', 'noodlemagazine',
]);

/** A host as compared: lower case, no trailing dot, no leading www. */
const cleanHost = (host) => String(host || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
const hostOf = (url) => { try { return cleanHost(new URL(url).hostname); } catch { return ''; } };

/** Whether `host` says it is an adult site (its ending, a part of its name, a known name), without the list. */
function namedAdult(host) {
  const labels = cleanHost(host).split('.').filter(Boolean);
  if (labels.length < 2) return false;
  if (ADULT_TLDS.has(labels[labels.length - 1])) return true;
  for (const label of labels.slice(0, -1)) {
    if (INSIDE.test(label) || NAMES.has(label)) return true;
    for (const part of label.split('-')) if (PARTS.has(part)) return true;
  }
  return false;
}

// 64-bit hashes of domains, as two 32-bit FNV-1a runs with different seeds: a domain's is the same here and in the kept file.
function hash64(text) {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return (BigInt(a >>> 0) << 32n) | BigInt(b >>> 0);
}
/** Whether the sorted hashes hold `value`. */
function holds(sorted, value) {
  let lo = 0, hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1, at = sorted[mid];
    if (at === value) return true;
    if (at < value) lo = mid + 1; else hi = mid - 1;
  }
  return false;
}
/** Whether `host` or a domain above it (not its ending alone) is in the list's hashes. */
function listed(sorted, host) {
  if (!sorted || !sorted.length) return false;
  const labels = cleanHost(host).split('.').filter(Boolean);
  for (let i = 0; i < labels.length - 1; i += 1) if (holds(sorted, hash64(labels.slice(i).join('.')))) return true;
  return false;
}
/** The list's text → its domains' hashes, sorted and without repeats; read a slice at a time so the app stays responsive. */
async function hashesOf(text, { slice = 20000, yieldNow = () => new Promise((resolve) => setImmediate(resolve)) } = {}) {
  const lines = text.split('\n');
  const out = new BigUint64Array(lines.length);
  let n = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim().toLowerCase();
    if (line && line[0] !== '#' && !/\s/.test(line) && line.includes('.')) out[n++] = hash64(line.replace(/^\*\./, '').replace(/\.$/, ''));
    if (i % slice === slice - 1) await yieldNow();
  }
  const sorted = out.subarray(0, n).sort();
  let m = 0;
  for (let i = 0; i < sorted.length; i += 1) if (i === 0 || sorted[i] !== sorted[i - 1]) sorted[m++] = sorted[i];
  return sorted.slice(0, m);
}

// A search engine's own strict filter: [host test, path test, parameter, value].
const SAFE = [
  [/^google\.[a-z]{2,3}(\.[a-z]{2})?$/, /^\/(search|images|imgres)\/?$/, 'safe', 'active'],
  [/^bing\.com$/, /^\/(search|images\/search|videos\/search|images\/async|videos\/async)\/?$/, 'adlt', 'strict'],
  [/^(html\.|lite\.)?duckduckgo\.com$/, /^\/(html|lite)?\/?$/, 'kp', '1'],
  [/^(images\.|video\.)?search\.yahoo\.com$/, /^\/search(\/images|\/video)?\/?/, 'vm', 'r'],
  [/^search\.brave\.com$/, /^\/(search|images|videos|news)\/?$/, 'safesearch', 'strict'],
];
/** `url` asked for with its search engine's strict filter, or null when it is not a search or has it already. */
function safeSearchUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = cleanHost(u.hostname);
  for (const [hostTest, pathTest, key, value] of SAFE) {
    if (!hostTest.test(host) || !pathTest.test(u.pathname)) continue;
    if (key === 'kp' && !u.searchParams.has('q')) return null; // DuckDuckGo's front page is not a search
    if (u.searchParams.get(key) === value) return null;
    u.searchParams.set(key, value);
    return u.href;
  }
  return null;
}

/**
 * The block. `dir`: where the list's hashes are kept (<userData>/adult-block). `fetch(url, init)`: the network, for the
 * weekly fetch only. `refresh`: false never fetches (headless runs). → { verdict(details), isBlocked(url), message,
 * refreshNow(), ready(), stop() }
 */
function createAdultBlock({ dir, fetch = globalThis.fetch, refresh = true, now = Date.now, timers = { setTimeout, setInterval, clearTimeout, clearInterval }, log = () => {} } = {}) {
  const file = (name) => path.join(dir, name);
  let sorted = null, refreshing = null;
  const handles = [];

  function readKept() {
    try {
      const bytes = fs.readFileSync(file('hashes.bin'));
      if (!bytes.length || bytes.length % 8) return null;
      const copy = new ArrayBuffer(bytes.length);
      new Uint8Array(copy).set(bytes);
      return new BigUint64Array(copy);
    } catch { return null; }
  }
  const state = () => { try { return JSON.parse(fs.readFileSync(file('state.json'), 'utf8')) || {}; } catch { return {}; } };
  const loading = new Promise((resolve) => setImmediate(resolve)).then(() => { sorted = readKept(); return sorted; });

  /** Whether a request for `url` is kept off the Stage. */
  function isBlocked(url) {
    const host = hostOf(url);
    return !!host && (namedAdult(host) || listed(sorted, host));
  }
  /** A request's answer (webRequest's callback argument), or null when the block has nothing to say about it. */
  function verdict(details) {
    const url = details && details.url;
    if (!url || !/^https?:/i.test(url)) return null;
    if (isBlocked(url)) return { cancel: true };
    const type = details.resourceType;
    if (type === 'mainFrame' || type === 'subFrame' || type === 'xhr') {
      const safer = safeSearchUrl(url);
      if (safer) return { redirectURL: safer };
    }
    return null;
  }

  async function writeAtomic(name, bytes) {
    fs.mkdirSync(dir, { recursive: true });
    const temporary = `${file(name)}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, file(name));
  }
  /** The list fetched again and put in use; the one in use stays when anything about it fails. → the number of domains */
  function refreshNow() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const at = now();
      try { await writeAtomic('state.json', JSON.stringify({ ...state(), triedAt: at })); } catch { /* tried again later */ }
      const response = await fetch(LIST_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`the list answered ${response.status}`);
      const made = await hashesOf(await response.text());
      if (made.length < MIN_ENTRIES) throw new Error(`the list has ${made.length} domains`);
      if (!MUST_HOLD.every((d) => holds(made, hash64(d))) || MUST_NOT_HOLD.some((d) => holds(made, hash64(d)))) throw new Error('the list does not look like the list');
      await writeAtomic('hashes.bin', Buffer.from(made.buffer, made.byteOffset, made.byteLength));
      await writeAtomic('state.json', JSON.stringify({ triedAt: at, fetchedAt: at, domains: made.length }));
      sorted = made;
      log(`adult block: ${made.length} domains`);
      return made.length;
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  function check() {
    if (refreshing) return;
    const held = state();
    const fetchedRecently = Number(held.fetchedAt) > now() - WEEK_MS && sorted;
    const triedRecently = Number(held.triedAt) > now() - 60 * 60 * 1000;
    if (fetchedRecently || triedRecently) return;
    refreshNow().catch((error) => log(`adult block: list not fetched (${error && error.message})`));
  }
  if (refresh) {
    const first = timers.setTimeout(() => { loading.then(check); }, FIRST_CHECK_MS);
    const every = timers.setInterval(check, CHECK_EVERY_MS);
    for (const handle of [first, every]) { if (handle && typeof handle.unref === 'function') handle.unref(); handles.push(handle); }
  }

  return {
    verdict, isBlocked, refreshNow, check, message: BLOCKED_TEXT,
    ready: () => loading,
    domains: () => (sorted ? sorted.length : 0),
    stop: () => { for (const handle of handles.splice(0)) { timers.clearTimeout(handle); timers.clearInterval(handle); } },
  };
}

module.exports = { createAdultBlock, namedAdult, safeSearchUrl, hash64, holds, listed, hashesOf, hostOf, LIST_URL, BLOCKED_TEXT, NAMES };
