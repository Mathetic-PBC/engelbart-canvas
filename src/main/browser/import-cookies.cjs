'use strict';

// Import sign-ins from the person's own browsers into the Stage (MATH-18, 2026-10-06). The Stage keeps every tab in one
// shared cookie store (src/main/browser/views.cjs, `persist:browser`); this module reads the cookies a Chromium-family
// browser or Firefox has on disk and writes the ones the person ticks into that same store, so those sites open already
// signed in. Nothing is kept anywhere else: the picker and the IPC results carry domains and counts only, never values,
// and the only record is userData/browser-imports.json (domains and counts, never values — CK-12, CK-13).
//
// macOS only, and only against the person's own machine at import time: a Build must test this with fixtures alone and
// never read the real profiles or Keychain. So everything that touches the machine is injected (the Keychain runner, the
// browsing session, the folders), and the pure parts — the decryption, the time and sameSite conversions, the cookies.set
// details — are plain functions the tests drive directly.
//
// Reference, not a dependency (CK-06): the v10 decryption and the >= 24 hash-prefix strip follow what read-browser-cookies
// and yt-dlp do for Chromium on macOS. No native module is added; node:sqlite (built into Electron 44's Node) reads the
// database, and node:crypto does the decryption.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { endedGithubSession, GITHUB_SESSION_COOKIES } = require('../../shared/github.cjs');
const safari = require('./safari-cookies.cjs');
const { canReadHere } = require('../onboarding/disk-access.cjs');

// The Chromium-family browsers (CK-01). `dir` is under ~/Library/Application Support; `keychain` is the Keychain generic
// password whose value derives the decryption key; `bundle` the macOS bundle id `open -b` opens a page in (Connect your
// library's sign-in in another browser than the default, ../connect/web-signin.cjs). Chrome, Brave, Edge, Vivaldi, Opera and
// Chromium are the long-standing names. Arc, Comet and Dia are newer Chromium forks: their folders and Keychain names are set
// from their published layout but were NOT verified against an installed copy here (the Build may not read real profiles) —
// confirm before relying. Comet's and Dia's bundle ids are not confirmed, so they are left out: a page is never opened in them.
const CHROMIUM = [
  { id: 'chrome', name: 'Chrome', dir: 'Google/Chrome', keychain: 'Chrome Safe Storage', bundle: 'com.google.Chrome' },
  { id: 'brave', name: 'Brave', dir: 'BraveSoftware/Brave-Browser', keychain: 'Brave Safe Storage', bundle: 'com.brave.Browser' },
  { id: 'edge', name: 'Edge', dir: 'Microsoft Edge', keychain: 'Microsoft Edge Safe Storage', bundle: 'com.microsoft.edgemac' },
  { id: 'vivaldi', name: 'Vivaldi', dir: 'Vivaldi', keychain: 'Vivaldi Safe Storage', bundle: 'com.vivaldi.Vivaldi' },
  { id: 'opera', name: 'Opera', dir: 'com.operasoftware.Opera', keychain: 'Opera Safe Storage', bundle: 'com.operasoftware.Opera' },
  { id: 'chromium', name: 'Chromium', dir: 'Chromium', keychain: 'Chromium Safe Storage', bundle: 'org.chromium.Chromium' },
  { id: 'arc', name: 'Arc', dir: 'Arc/User Data', keychain: 'Arc Safe Storage', bundle: 'company.thebrowser.Browser' }, // verify
  { id: 'comet', name: 'Comet', dir: 'Comet', keychain: 'Comet Safe Storage' }, // verify
  { id: 'dia', name: 'Dia', dir: 'Dia/User Data', keychain: 'Dia Safe Storage' }, // verify
];
const FIREFOX = { id: 'firefox', name: 'Firefox', dir: 'Firefox', bundle: 'org.mozilla.firefox' };
// Safari (2026-10-16, C1): its own file format and no Keychain key (./safari-cookies.cjs), behind Full Disk Access instead.
// It has no folder under Application Support; its files are found from the home folder.
const SAFARI = { id: 'safari', name: 'Safari', bundle: 'com.apple.Safari' };
const BY_ID = new Map([...CHROMIUM.map((b) => [b.id, { ...b, family: 'chromium' }]), [FIREFOX.id, { ...FIREFOX, family: 'firefox' }], [SAFARI.id, { ...SAFARI, family: 'safari' }]]);

/** The macOS bundle id of a browser the importer knows, or null (none confirmed, or not one it knows). */
const bundleOf = (id) => (BY_ID.get(id) && BY_ID.get(id).bundle) || null;

// Chromium stores times as microseconds since 1601-01-01; Unix time counts seconds since 1970-01-01. The gap is fixed.
const WINDOWS_TO_UNIX_SECONDS = 11644473600;
const AES_IV = Buffer.alloc(16, ' '); // 16 spaces, the macOS Chromium IV
const V10 = Buffer.from('v10');

/** The key macOS Chromium derives from its Keychain password: PBKDF2-SHA1, salt 'saltysalt', 1003 rounds, 16 bytes. */
function deriveKey(password) {
  return crypto.pbkdf2Sync(Buffer.from(String(password), 'utf8'), Buffer.from('saltysalt'), 1003, 16, 'sha1');
}

/**
 * One Chromium cookie value, decrypted (CK-06). Values Chromium left in the clear (no `v10` prefix) are returned as they
 * are. A `v10` value is AES-128-CBC with the derived key and the space IV; when the database's meta version is >= 24 the
 * plaintext begins with a 32-byte domain hash that is dropped. Anything that will not decrypt cleanly returns null, so the
 * caller skips and counts it rather than writing a broken value.
 */
function decryptChromiumValue(encrypted, plainValue, key, metaVersion) {
  const buffer = encrypted && encrypted.length ? Buffer.from(encrypted.buffer || encrypted, encrypted.byteOffset || 0, encrypted.length) : Buffer.alloc(0);
  if (!buffer.length) return typeof plainValue === 'string' ? plainValue : '';
  if (!buffer.subarray(0, 3).equals(V10)) {
    // Not Chromium's macOS scheme (e.g. a DPAPI value copied from Windows): nothing to do here but the plaintext, if any.
    return typeof plainValue === 'string' && plainValue ? plainValue : null;
  }
  if (!key) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, AES_IV);
    let plain = Buffer.concat([decipher.update(buffer.subarray(3)), decipher.final()]);
    if (Number(metaVersion) >= 24) {
      if (plain.length < 32) return null;
      plain = plain.subarray(32);
    }
    return plain.toString('utf8');
  } catch {
    return null; // bad padding / wrong key: skip, counted by the caller
  }
}

/** Chromium's microseconds-since-1601 to Unix seconds. 0 (no expiry recorded) comes back as 0. */
function chromeTimeToUnixSeconds(microseconds) {
  const value = Number(microseconds);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value / 1e6 - WINDOWS_TO_UNIX_SECONDS);
}

// Chromium's `samesite` column: -1 unspecified, 0 None, 1 Lax, 2 Strict (CK-08).
const CHROMIUM_SAMESITE = { '-1': 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' };
// Firefox's `sameSite` column: 0 means unset here (older rows default to it), 1 Lax, 2 Strict — there is no explicit None,
// so 0 maps to 'unspecified' and lets Chromium apply its own default rather than claiming cross-site None.
const FIREFOX_SAMESITE = { 0: 'unspecified', 1: 'lax', 2: 'strict' };

function sameSiteOf(table, value) {
  const key = String(value);
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : 'unspecified';
}

const stripLeadingDot = (host) => String(host || '').replace(/^\./, '');

/**
 * The cookies.set details for one normalized cookie (CK-08, CK-09). `host_key` with a leading dot is a domain cookie and
 * keeps its domain; a host-only cookie gets none. A `__Host-` cookie is written without a domain whatever its host_key
 * says. `secure`/`httpOnly` carry over; `sameSite` is already mapped. A persistent cookie keeps its expiry in Unix seconds;
 * a session cookie is written as a session cookie (no expirationDate), so it lasts only as long as the Stage runs.
 */
function cookieSetDetails(cookie) {
  const host = stripLeadingDot(cookie.host);
  const cookiePath = cookie.path || '/';
  const url = `${cookie.secure ? 'https' : 'http'}://${host}${cookiePath.startsWith('/') ? '' : '/'}${cookiePath}`;
  const details = {
    url,
    name: cookie.name,
    value: cookie.value,
    path: cookiePath,
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    sameSite: cookie.sameSite || 'unspecified',
  };
  const hostPrefixed = /^__Host-/.test(cookie.name);
  if (!hostPrefixed && String(cookie.host || '').startsWith('.')) details.domain = cookie.host;
  if (cookie.persistent && cookie.expires > 0) details.expirationDate = cookie.expires;
  return details;
}

/* ------------------------------------------------------------------------------------------ reading the databases */

// node:sqlite ships with Electron 44's Node but is still gated; load it lazily and let the caller report a clear stop
// rather than reaching for a native module (CK-04).
function loadSqlite() {
  try {
    // eslint-disable-next-line global-require
    return require('node:sqlite');
  } catch {
    return null;
  }
}

/** A private copy of `source` and its -wal/-shm siblings in a fresh temp dir, read by `read`, deleted in a finally (CK-04). */
function withCopy(source, tmpBase, read) {
  const dir = fs.mkdtempSync(path.join(tmpBase || os.tmpdir(), 'engelbart-cookies-'));
  try {
    const copy = path.join(dir, 'Cookies');
    fs.copyFileSync(source, copy);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(source + suffix)) fs.copyFileSync(source + suffix, copy + suffix);
    }
    return read(copy);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function openDb(file) {
  const sqlite = loadSqlite();
  if (!sqlite) throw new Error('This build of Engelbart cannot read cookie databases (node:sqlite is missing).');
  return new sqlite.DatabaseSync(file, { readOnly: false });
}

function tableColumns(db, table) {
  try { return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name))); } catch { return new Set(); }
}

/** The Chromium `meta` table's schema version (the `version` row), or 0 when it cannot be read. */
function metaVersion(db) {
  try {
    const row = db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
    return row ? Number(row.value) || 0 : 0;
  } catch {
    return 0;
  }
}

function asBuffer(value) {
  if (value == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return Buffer.alloc(0);
}

// Chromium times (expires_utc) and Firefox creationTime/lastAccessed are 64-bit and overflow a JS number, so the rows are
// read with BigInt integers; this makes a plain number of whatever comes back (a BigInt loses sub-second precision only).
const num = (value) => (typeof value === 'bigint' ? Number(value) : Number(value || 0));
function allRows(db, sql) {
  const statement = db.prepare(sql);
  if (typeof statement.setReadBigInts === 'function') statement.setReadBigInts(true);
  return statement.all();
}

/**
 * Every row of a Chromium Cookies database, column names handled across versions (older `secure`/`httponly`, newer
 * `is_secure`/`is_httponly`). Values are not decrypted here — that waits for a key, so listing domains needs no Keychain.
 * `topFrameSiteKey` is set on a partitioned (CHIPS) cookie: a copy a site keeps while embedded in another site.
 */
function readChromiumDb(file) {
  const db = openDb(file);
  try {
    const cols = tableColumns(db, 'cookies');
    const secureCol = cols.has('is_secure') ? 'is_secure' : 'secure';
    const httpCol = cols.has('is_httponly') ? 'is_httponly' : 'httponly';
    const rows = allRows(db, 'SELECT * FROM cookies');
    return {
      version: metaVersion(db),
      rows: rows.map((row) => ({
        host: String(row.host_key || ''),
        name: String(row.name || ''),
        plainValue: typeof row.value === 'string' ? row.value : '',
        encrypted: asBuffer(row.encrypted_value),
        path: String(row.path || '/'),
        expiresUtc: num(row.expires_utc),
        secure: !!num(row[secureCol]),
        httpOnly: !!num(row[httpCol]),
        samesite: cols.has('samesite') ? num(row.samesite) : -1,
        persistent: cols.has('is_persistent') ? !!num(row.is_persistent) : true,
        hasExpires: cols.has('has_expires') ? !!num(row.has_expires) : true,
        topFrameSiteKey: cols.has('top_frame_site_key') ? String(row.top_frame_site_key || '') : '',
        // When the cookie was last set (a new sign-in sets it again): last_update_utc where the schema has it, else its creation.
        stamp: num(cols.has('last_update_utc') ? row.last_update_utc : row.creation_utc),
      })),
    };
  } finally {
    db.close();
  }
}

// Firefox's cookie schema 14 stores moz_cookies.expiry in milliseconds; before it, seconds (2026-10-06, Mozilla's
// netwerk/test/unit/test_schema_14_migration.js). The schema is the database's user_version.
const FIREFOX_EXPIRY_MS_SCHEMA = 14;

/** A SQLite database's user_version (Firefox's cookie schema), or 0 when it cannot be read. */
function userVersion(db) {
  try {
    const row = db.prepare('PRAGMA user_version').get();
    return row ? Number(row.user_version) || 0 : 0;
  } catch {
    return 0;
  }
}

/**
 * Every row of a Firefox cookies.sqlite (CK-02). Firefox leaves values in the clear, so there is no key and no decryption.
 * `expirySeconds` is Unix seconds whatever the schema: milliseconds from schema 14 on are divided down. A non-empty
 * `originAttributes` marks a container's, a partitioned or a first-party-isolated copy rather than the plain sign-in.
 */
function readFirefoxDb(file) {
  const db = openDb(file);
  try {
    const cols = tableColumns(db, 'moz_cookies');
    const schema = userVersion(db);
    const rows = allRows(db, 'SELECT * FROM moz_cookies');
    return {
      schema,
      rows: rows.map((row) => ({
        host: String(row.host || ''),
        name: String(row.name || ''),
        plainValue: typeof row.value === 'string' ? row.value : '',
        path: String(row.path || '/'),
        expirySeconds: schema >= FIREFOX_EXPIRY_MS_SCHEMA ? Math.floor(num(row.expiry) / 1000) : num(row.expiry),
        secure: !!num(row.isSecure),
        httpOnly: !!num(row.isHttpOnly),
        samesite: cols.has('sameSite') ? num(row.sameSite) : 0,
        originAttributes: cols.has('originAttributes') ? String(row.originAttributes || '') : '',
        stamp: num(row.creationTime),
      })),
    };
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------------------------------------- normalizing */

// A few multi-part public suffixes, enough to group cookies by the site a person recognizes (github.com, google.co.uk)
// without a full public-suffix list. A miss only changes how domains are grouped in the picker, never what is written.
const MULTI_SUFFIX = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'co.jp', 'co.nz', 'co.za', 'com.au', 'com.br', 'co.in']);

/** The registrable domain of a host, for grouping and matching ('.www.github.com' -> 'github.com'). */
function registrableDomain(host) {
  const clean = stripLeadingDot(host).toLowerCase();
  const labels = clean.split('.').filter(Boolean);
  if (labels.length <= 2) return clean;
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_SUFFIX.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

// Which rows are left out before anything else (2026-10-06): neither listed in the picker, nor imported, nor counted.
//  - Expired: the browser has not yet swept them from disk, and the site would refuse them anyway.
//  - Partitioned or contained: a copy a site keeps while embedded in another site (Chromium's top_frame_site_key, CHIPS)
//    or in a Firefox container (a non-empty originAttributes). The Stage keeps one unpartitioned store, so writing such a
//    copy would overwrite the real top-level sign-in of the same name, domain and path.
const nowSeconds = () => Math.floor(Date.now() / 1000);

// Google's cookies tied to the browser that made them (2026-10-12): rotated in that browser and checked against it, so a
// copy goes stale and can end the sign-in it came with. Never copied, wherever Google's sign-in is (the Stage's import and
// Connect's); counted as skipped, not failed.
const GOOGLE_BOUND_COOKIES = new Set(['SIDCC', '__Secure-1PSIDCC', '__Secure-3PSIDCC', '__Secure-STRP', 'AEC']);

/** Whether a cookie (host, name) is one of Google's bound to the browser that made it (GOOGLE_BOUND_COOKIES). */
function boundToBrowser(cookie) {
  const domain = registrableDomain(cookie.host || '');
  return /^google\.[a-z.]+$/.test(domain) && GOOGLE_BOUND_COOKIES.has(String(cookie.name || ''));
}

/** Whether a Chromium row is the plain, live cookie (see above). `now` is Unix seconds. */
function chromiumKept(row, now) {
  if (row.topFrameSiteKey) return false;
  const expires = chromeTimeToUnixSeconds(row.expiresUtc);
  return !(row.persistent && row.hasExpires && expires > 0 && expires <= now);
}

/** Whether a Firefox row is the plain, live cookie (see above). `now` is Unix seconds. */
function firefoxKept(row, now) {
  if (row.originAttributes) return false;
  return !(row.expirySeconds > 0 && row.expirySeconds <= now);
}

/**
 * Chromium rows -> cookies for cookies.set, decrypting values and dropping those that will not decrypt (counted). When
 * `want` (a Set of registrable domains) is given, only rows for those domains are considered, so the skipped count and the
 * decryption are scoped to what is being imported — a value from a domain the person did not tick is never even decrypted.
 * Expired and partitioned rows are left out uncounted (chromiumKept); `now` is Unix seconds.
 */
function normalizeChromium({ version, rows }, key, { want = null, now = nowSeconds() } = {}) {
  const cookies = [];
  let skipped = 0;
  for (const row of rows) {
    if (want && !want.has(registrableDomain(row.host))) continue;
    if (!chromiumKept(row, now)) continue;
    const value = decryptChromiumValue(row.encrypted, row.plainValue, key, version);
    if (value == null) { skipped += 1; continue; }
    cookies.push({
      host: row.host,
      name: row.name,
      value,
      path: row.path,
      secure: row.secure,
      httpOnly: row.httpOnly,
      sameSite: sameSiteOf(CHROMIUM_SAMESITE, row.samesite),
      persistent: row.persistent && row.hasExpires,
      expires: chromeTimeToUnixSeconds(row.expiresUtc),
    });
  }
  return { cookies, skipped };
}

/** Firefox rows -> cookies for cookies.set. Nothing to decrypt, so nothing is skipped for decryption. `want`, `now` as above. */
function normalizeFirefox({ rows }, { want = null, now = nowSeconds() } = {}) {
  const cookies = rows.filter((row) => (!want || want.has(registrableDomain(row.host))) && firefoxKept(row, now)).map((row) => ({
    host: row.host,
    name: row.name,
    value: row.plainValue,
    path: row.path,
    secure: row.secure,
    httpOnly: row.httpOnly,
    sameSite: sameSiteOf(FIREFOX_SAMESITE, row.samesite),
    persistent: row.expirySeconds > 0,
    expires: row.expirySeconds,
  }));
  return { cookies, skipped: 0 };
}

/**
 * Safari's parsed cookies (./safari-cookies.cjs parseBinaryCookies) -> cookies for cookies.set. Values are in the clear; a
 * record that didn't parse was counted there. Safari writes only persistent cookies to disk, so each keeps its expiry; no
 * SameSite is kept, so 'unspecified'. `want`, `now` as above.
 */
function normalizeSafari({ cookies: rows, skipped = 0 }, { want = null, now = nowSeconds() } = {}) {
  const cookies = rows.filter((row) => (!want || want.has(registrableDomain(row.host))) && safari.safariKept(row, now)).map((row) => ({
    host: row.host,
    name: row.name,
    value: row.value,
    path: row.path,
    secure: row.secure,
    httpOnly: row.httpOnly,
    sameSite: 'unspecified',
    persistent: row.expires > 0,
    expires: row.expires,
  }));
  return { cookies, skipped };
}

/* ------------------------------------------------------------------------------------------- sign-in checks (CK-14) */

// Each site a person is likely to import, with a page that needs a sign-in: asked for over the Stage's session without
// following redirects, it answers 2xx when the session is live and redirects to a login page when it is not.
//
// The request is Electron's net.request, not net.fetch (2026-10-06, tried against Electron 44.4.1): net.fetch with
// redirect:'manual' throws "Redirect was cancelled" instead of returning the 3xx, and with redirects followed its Response
// has no url, so neither says where the page was sent. net.request's 'redirect' event gives the status and the target. A
// "Redirect was cancelled" error that comes back anyway is a redirect to somewhere unknown: not confirmed either way
// (2026-10-16; it counted as signed out before the one rule below).
//
// GitHub has the signed-out tests the Stage itself uses (src/shared/github.cjs, src/main/browser/views.cjs): the Stage
// holds none of GITHUB_SESSION_COOKIES (nothing to be signed in with, so the page is not even asked for), or the page was
// sent to GitHub's /login (endedGithubSession). A GitHub redirect anywhere else (a device check, say) is not one GitHub
// means as signed out, so it comes back null: not confirmed either way. Every other check is read the same way (below).
//
// Google's is Drive's own page (2026-10-16, tried against Electron 44.4.1): myaccount.google.com answered every net.request,
// signed in or out, with a 429 "unusual traffic" page, so a live sign-in read as signed out and was dropped (curl got a 302
// to /intro, so it was the client, not the network). Drive's page answers both ways in one request: 200 signed in, a 302
// to accounts.google.com/ServiceLogin signed out. A redirect anywhere else (a bot check, say) is not confirmed either way.
//
// One verdict rule for every check (2026-10-16, C2: "Please ensure the changes propogate to Zotero, Overleaf, and all of
// the other API sign in methods we use"): a 2xx is signed in; a redirect to that site's own login page, or a 401, is signed
// out; anything else (403, 429, 5xx, a redirect elsewhere or to nowhere known, a timeout, a network error) is null, not
// confirmed either way, and the caller keeps the cookies. Each check names its login page (`signedOut`): what the site
// itself answered signed out, asked from net.request over an empty session on 2026-10-16 (with Electron's user agent and
// the Stage's alike): Drive 302 → accounts.google.com/ServiceLogin; GitHub 302 → github.com/login; Overleaf 302 →
// www.overleaf.com/login; Zotero /settings/ 303 → www.zotero.org/user/login (its /settings/keys answers a bare 403, so it
// is not the page); Evernote /client/web 302 → www.evernote.com/Login.action. Signed in, Drive answered 200 (real cookies,
// the same day); the others' signed-in answers were not tried here (a Chromium profile's cookies need macOS's Keychain),
// and whatever they are, an answer other than a 2xx reads as null, never as signed out. ChatGPT (backend-api/me: 401, it
// wants a bearer token, not cookies), Notion, Perplexity, Grok and Linear (200 signed out) have no page that tells, so
// their sign-ins are held on their cookies alone. Claude's API answers signed out with a 403 whose body says so (the one
// check that reads the answer, `signedOutAnswer`); signed in, a request with only its sessionKey cookie gets its list
// (2026-10-16: the claude-chats tool's urllib call, outside any browser), so a 2xx is signed in there too.
const GOOGLE_LOGIN_PATH = /^\/(?:ServiceLogin|signin|v\d+\/signin|AccountChooser)(?:[/?]|$)/i;

/** A Google page redirected to Google's own sign-in page: Google no longer takes the sign-in the browser holds. */
function endedGoogleSession(_from, to) {
  try {
    const login = new URL(to);
    return login.protocol === 'https:' && login.hostname === 'accounts.google.com' && GOOGLE_LOGIN_PATH.test(login.pathname);
  } catch { return false; }
}

/**
 * Claude's API turning the session away (asked over an empty session from net.request and from a page, 2026-10-16):
 * 403 {"type":"error","error":{"type":"permission_error","message":"Invalid authorization","details":{"error_code":
 * "account_session_invalid"}}}. Cloudflare's 403 (an HTML check page) is not it.
 */
function endedClaudeSession(status, body) {
  if (status !== 403 || !body) return false;
  try {
    const error = (JSON.parse(body) || {}).error || {};
    return (error.details && error.details.error_code === 'account_session_invalid') || /invalid authorization/i.test(String(error.message || ''));
  } catch { return false; }
}

/** A login page on `hosts` whose path matches `pattern`, as a check's `signedOut(from, to)` (a relative `to` read from `from`). */
const loginAt = (hosts, pattern) => (from, to) => {
  try {
    const login = new URL(to, from);
    return login.protocol === 'https:' && hosts.includes(login.hostname) && pattern.test(login.pathname);
  } catch { return false; }
};

const SIGN_IN_CHECKS = [
  { site: 'GitHub', domain: 'github.com', url: 'https://github.com/settings/profile', sessionCookies: GITHUB_SESSION_COOKIES, signedOut: endedGithubSession },
  { site: 'Google', domain: 'google.com', url: 'https://drive.google.com/drive/u/0/', signedOut: endedGoogleSession },
  { site: 'Overleaf', domain: 'overleaf.com', url: 'https://www.overleaf.com/project', signedOut: loginAt(['www.overleaf.com', 'overleaf.com'], /^\/login\/?$/) },
  { site: 'Zotero', domain: 'zotero.org', url: 'https://www.zotero.org/settings/', signedOut: loginAt(['www.zotero.org', 'zotero.org'], /^\/user\/login\/?$/) },
  // An "Other" tool's check (copyFor, 2026-10-16): Evernote is reached through the browser while its MCP is in beta.
  { site: 'Evernote', domain: 'evernote.com', url: 'https://www.evernote.com/client/web', signedOut: loginAt(['www.evernote.com', 'evernote.com'], /^\/Login\.action$/i) },
  // Claude's is its API's own list of the account's organizations (2026-10-16, the onboarding beta's "Claude's chats
  // couldn't be read"): its 403 that names the session invalid is signed out (endedClaudeSession; read from the answer).
  { site: 'Claude', domain: 'claude.ai', url: 'https://claude.ai/api/organizations', signedOutAnswer: endedClaudeSession },
];
const CHECK_BY_DOMAIN = new Map(SIGN_IN_CHECKS.map((check) => [check.domain, check]));
// The Stage's import picker pre-ticks the sites a person is likely to import (Evernote's and Claude's checks are Connect's only).
const DEFAULT_DOMAINS = SIGN_IN_CHECKS.filter((check) => check.domain !== 'evernote.com' && check.domain !== 'claude.ai').map((check) => check.domain);
// A check that has not answered by then is null ("not confirmed"): the picker never waits on "Importing…" for longer.
const CHECK_TIMEOUT_MS = 10_000;
const REDIRECT_CANCELLED = /Redirect was cancelled/i;

/** Whether the check page was sent elsewhere (a 3xx, or an opaque redirect) rather than shown. */
function wasRedirect(response) {
  if (!response) return false;
  const status = Number(response.status) || 0;
  return response.type === 'opaqueredirect' || status === 0 || (status >= 300 && status < 400);
}

/** A site whose sign-in lives in known cookies (GitHub's), and the Stage holds none of them: nothing to be signed in with. */
const lacksSession = (check, held) => !!(check.sessionCookies && held && !check.sessionCookies.some((name) => held.has(name)));

/**
 * The signed-in verdict for one site, by the rule above: true signed in (a 2xx), false signed out (sent to its own login
 * page, a 401, or none of its session cookies held), null not confirmed either way (a site declining to answer, rate-limited,
 * bot-checked or down, says nothing about the sign-in). `response` is probe()'s { status, location }; `held` the names of
 * the cookies the Stage holds for the check page (a Set), or null when unknown.
 */
function checkResult(check, response, held = null) {
  if (lacksSession(check, held)) return false;
  if (!response) return null;
  if (wasRedirect(response)) return !!response.location && typeof check.signedOut === 'function' && check.signedOut(check.url, response.location) ? false : null;
  const status = Number(response.status) || 0;
  if (status === 401) return false;
  if (typeof check.signedOutAnswer === 'function' && check.signedOutAnswer(status, response.body)) return false;
  return status >= 200 && status < 300 ? true : null;
}

/** A redirect target as the trace keeps it: its origin and path, the query (a continue URL, an account hint) left off. */
function shownLocation(location, from) {
  if (!location) return '';
  try { const to = new URL(location, from); return `${to.origin}${to.pathname}`; } catch { return ''; }
}

/**
 * Ask for one check page over `session` with Electron's net.request (`request`): redirects not followed, the session's
 * cookies sent. Resolves { status, location } (`location` when the page redirected), or null when it failed or had not
 * answered in `timeoutMs`. The body is never read (the request is aborted as soon as the status or the redirect is known),
 * except for a check that reads its answer (`body`, Claude's): a non-2xx answer's first BODY_MAX bytes, as `body`.
 */
const BODY_MAX = 4096;
function probe(request, session, url, timeoutMs = CHECK_TIMEOUT_MS, { body: readBody = false } = {}) {
  return new Promise((resolve) => {
    let req = null;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (req) req.abort(); } catch { /* already over */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      req = request({ url, session, useSessionCookies: true, redirect: 'manual', cache: 'no-store' });
      req.on('redirect', (status, _method, location) => finish({ status: Number(status) || 302, location: String(location || '') }));
      req.on('response', (response) => {
        if (response && typeof response.on === 'function') response.on('error', () => {}); // aborted under it: not ours to report
        const status = response ? Number(response.statusCode) || 0 : 0;
        if (!readBody || (status >= 200 && status < 300) || !response || typeof response.on !== 'function') { finish({ status }); return; }
        let text = '';
        response.on('data', (chunk) => { text += String(chunk); if (text.length >= BODY_MAX) finish({ status, body: text.slice(0, BODY_MAX) }); });
        response.on('end', () => finish({ status, body: text }));
      });
      req.on('error', (error) => finish(REDIRECT_CANCELLED.test(String(error && error.message)) ? { status: 302, location: '' } : null));
      req.end();
    } catch {
      finish(null);
    }
  });
}

/** The names of the cookies the Stage would send to `url` (their values are dropped unread), or null if the store can't say. */
async function heldNames(store, url) {
  if (!store || typeof store.get !== 'function') return null;
  try {
    return new Set((await store.get({ url })).map((cookie) => cookie.name));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------------ the record (CK-12) */

/** Append one import to userData/browser-imports.json: browser, profile, domains, time and counts. Never values. */
function recordImport(file, entry) {
  let list = [];
  try { const text = fs.readFileSync(file, 'utf8'); const parsed = JSON.parse(text); if (Array.isArray(parsed)) list = parsed; } catch { list = []; }
  list.push(entry);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2));
  return entry;
}

/* ------------------------------------------------------------------------------------------- finding what is installed */

const existsDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const existsFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/** The Cookies file for a Chromium profile: newer Chromium keeps it under Network/, older alongside the profile. */
function chromiumCookieFile(profileDir) {
  const network = path.join(profileDir, 'Network', 'Cookies');
  if (existsFile(network)) return network;
  const direct = path.join(profileDir, 'Cookies');
  return existsFile(direct) ? direct : '';
}

/** A Chromium browser's profiles from its Local State (profile.info_cache gives each its own name), only those with cookies. */
function chromiumProfiles(root) {
  const profiles = [];
  let info = {};
  try { info = (JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')).profile || {}).info_cache || {}; } catch { info = {}; }
  const dirs = new Set(Object.keys(info));
  // A fresh browser may have Default before Local State lists it.
  if (existsDir(path.join(root, 'Default'))) dirs.add('Default');
  for (const dir of dirs) {
    const file = chromiumCookieFile(path.join(root, dir));
    if (!file) continue;
    // The account a profile is signed in to Chrome with (user_name), when it has one: shown under the profile's name where
    // Connect asks which profile to use (2026-10-12). Chrome's own record, not checked against the cookies.
    const email = info[dir] && typeof info[dir].user_name === 'string' ? info[dir].user_name.trim() : '';
    profiles.push({ id: dir, name: (info[dir] && info[dir].name) || dir, ...(email ? { email } : {}), cookieFile: file });
  }
  return profiles;
}

/** A Firefox installation's profiles: each Profiles/* folder that has a cookies.sqlite. */
function firefoxProfiles(root) {
  const base = path.join(root, 'Profiles');
  if (!existsDir(base)) return [];
  const names = firefoxNames(root);
  const profiles = [];
  for (const dir of fs.readdirSync(base)) {
    const file = path.join(base, dir, 'cookies.sqlite');
    if (!existsFile(file)) continue;
    profiles.push({ id: dir, name: names.get(dir) || dir, cookieFile: file });
  }
  return profiles;
}

/**
 * Each Firefox profile folder's own name, from profiles.ini (2026-10-12): a [Profile…] section's Name= for its Path= →
 * Map(folder → name). Where Connect asks which profile to use, the name the person gave it, else the folder's.
 */
function firefoxNames(root) {
  const names = new Map();
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { return names; }
  for (const section of text.split(/^\s*\[/m)) {
    if (!/^Profile/i.test(section)) continue;
    const name = (section.match(/^Name=(.*)$/m) || [])[1];
    const where = (section.match(/^Path=(.*)$/m) || [])[1];
    if (name && where) names.set(path.basename(where.trim().replace(/\\/g, '/')), name.trim());
  }
  return names;
}

function profilesFor(browser, supportDir) {
  if (!browser.dir) return []; // Safari: found from the home folder, behind Full Disk Access (createCookieImport)
  const root = path.join(supportDir, browser.dir);
  if (!existsDir(root)) return [];
  return browser.family === 'firefox' ? firefoxProfiles(root) : chromiumProfiles(root);
}

/* --------------------------------------------------------------------------------------------------- the importer */

/**
 * The cookie importer. Everything that reaches the machine is injected so a Build can exercise it against fixtures:
 *  - `supportDir`  : ~/Library/Application Support (where the browser folders are).
 *  - `userDataDir` : Electron's userData (browser-imports.json goes here).
 *  - `tmpBase`     : where the private database copy is made.
 *  - `getSession()`: the Stage's session (src/main/browser/views.cjs; its `cookies` store).
 *  - `request(options)`: Electron's net.request, for the sign-in checks (probe()). Without it every check is null.
 *  - `keychain(serviceName)`: the Keychain password for a Chromium browser, or a thrown denial or miss (CK-05).
 *  - `now()`       : the time written into the record, and what an expired cookie is expired by.
 *  - `checkTimeoutMs`: how long a sign-in check may take (CHECK_TIMEOUT_MS).
 *  - `installed(bundleId)`: whether macOS has that browser's app, answered at once (./installed-apps.cjs `has`). A browser
 *    dragged to the Trash leaves its profiles behind, so without its app it is never listed, read, copied from or opened
 *    (2026-10-12). A browser with no confirmed bundle id is then left out too. Without `installed`, every browser whose
 *    folder is there is listed.
 *  - `settled(bundleId)`: the same, once macOS has answered (at most ~2 s; ./installed-apps.cjs `settled`) → Promise<boolean>.
 *    Waited for before macOS is asked for a browser's key (`unlock`, `import`) or a page is opened in it (`ready`).
 *  - `homeDir`: the home folder Safari's files are under (C1); by default the one `supportDir` is in.
 *  - `fullDiskAccess()`: whether this process may read what macOS guards (../onboarding/disk-access.cjs canReadHere, by
 *    default). Safari's files are never touched without it, so a read can't bring up macOS's "access data from other apps"
 *    prompt: Safari is listed with one locked profile, and reading it answers `needs: 'disk-access'`.
 */
function createCookieImport({ supportDir, userDataDir, tmpBase = os.tmpdir(), getSession, request = null, keychain, now = () => new Date(), checkTimeoutMs = CHECK_TIMEOUT_MS, installed = null, settled = null, homeDir = path.resolve(supportDir || '.', '..', '..'), fullDiskAccess = () => canReadHere(homeDir) === true }) {
  const importsFile = path.join(userDataDir || '.', 'browser-imports.json');
  const unixNow = () => Math.floor(now().getTime() / 1000);

  const granted = () => { try { return !!fullDiskAccess(); } catch { return false; } };
  const LOCKED_SAFARI = Object.freeze([Object.freeze({ id: 'Default', name: 'Safari', cookieFile: '', locked: true })]);
  /** Safari's profiles: read only with Full Disk Access; without it (or refused anyway), one locked profile. */
  function safariHere() {
    if (!granted()) return LOCKED_SAFARI;
    try {
      const sqlite = loadSqlite();
      return safari.safariProfiles(homeDir, { openDb: sqlite ? (file) => new sqlite.DatabaseSync(file, { readOnly: true }) : null });
    } catch (error) {
      if (error && error.needsDiskAccess) return LOCKED_SAFARI;
      return [];
    }
  }
  const profilesOf = (browser) => (browser.family === 'safari' ? safariHere() : profilesFor(browser, supportDir));
  const needsDiskAccess = () => Object.assign(new Error('Engelbart needs Full Disk Access to read Safari\'s sign-ins.'), { needsDiskAccess: true, needs: 'disk-access', browser: 'Safari' });

  /**
   * Whether a browser's cookies can be read now → true, or false for Safari without Full Disk Access (C1). Any other
   * browser: true (its Keychain, if any, is asked when it is read).
   */
  function canRead(browserId) {
    const browser = BY_ID.get(browserId);
    if (!browser) return false;
    if (browser.family !== 'safari') return true;
    return !safariHere().some((profile) => profile.locked);
  }

  /** The installed browsers and their profiles, domains and values untouched (CK-03). */
  function sources() {
    const out = [];
    for (const browser of BY_ID.values()) {
      if (!has(browser)) continue;
      const profiles = profilesOf(browser);
      // Locked Safari is listed only when macOS says Safari is there (`installed`): with no install check, only its files say so.
      if (browser.family === 'safari' && typeof installed !== 'function' && profiles.some((p) => p.locked)) continue;
      if (profiles.length) out.push({ id: browser.id, name: browser.name, family: browser.family, bundle: browser.bundle || null, profiles: profiles.map((p) => ({ id: p.id, name: p.name, ...(p.email ? { email: p.email } : {}), ...(p.locked ? { locked: true } : {}) })) });
    }
    return out;
  }

  /**
   * The installed Chromium browsers, with their profiles or none yet (2026-10-15: a new account with Chrome installed but
   * never opened has no profile, so no browser could be read and a web app's sign-in could never be made). A sign-in page
   * opened in one makes its first profile, which `sources` then lists.
   */
  function installedChromium() {
    const out = [];
    for (const browser of BY_ID.values()) {
      if (browser.family !== 'chromium' || !browser.bundle || !has(browser)) continue;
      out.push({ id: browser.id, name: browser.name, family: browser.family, bundle: browser.bundle, profiles: profilesFor(browser, supportDir).map((p) => ({ id: p.id, name: p.name })) });
    }
    return out;
  }

  /** Whether the browser's app is installed (`installed`), or no check was given. */
  function has(browser) {
    if (typeof installed !== 'function') return true;
    if (!browser.bundle) return false;
    try { return !!installed(browser.bundle); } catch { return false; }
  }

  /** Whether the browser is installed, once macOS has answered (`settled`), else as `has` says → Promise<boolean>. */
  async function ready(browserId) {
    const browser = BY_ID.get(browserId);
    if (!browser || !has(browser)) return false;
    if (typeof settled !== 'function' || !browser.bundle) return true;
    try { return !!(await settled(browser.bundle)); } catch { return true; }
  }

  /** The browser's Keychain key, asked of macOS after its install answer (`ready`); a refusal thrown as `run` throws it. */
  async function keyOf(browser) {
    if (!(await ready(browser.id))) throw Object.assign(new Error(`${browser.name} is not installed.`), { notInstalled: true, browser: browser.name });
    try {
      return deriveKey(await keychain(browser.keychain));
    } catch (error) {
      const failure = keychainFailure(error);
      const thrown = new Error(failure === 'not-found'
        ? `Engelbart couldn't find ${browser.name}'s key in the Keychain, so its cookies can't be read. Nothing was imported.`
        : failure === 'denied'
          ? `Engelbart needs Keychain access to read ${browser.name}'s cookies, and the request was denied. Nothing was imported.`
          : `Engelbart could not read ${browser.name}'s Keychain key. Nothing was imported.`);
      // Which way it failed, for a caller that goes on to another browser (../connect/web-signin.cjs).
      thrown.denied = failure === 'denied';
      thrown.notFound = failure === 'not-found';
      thrown.browser = browser.name;
      throw thrown;
    }
  }

  /**
   * Ask macOS for a Chromium browser's Keychain key now, copying nothing (2026-10-12: Connect's Continue, so the prompt comes
   * while the person is looking at what it is for, not minutes later) → { browser, keychain: true } | { browser, keychain:
   * false } (Firefox, which has none). The caller's `keychain` keeps the key for the run, so a copy later needs no prompt.
   */
  async function unlock(browserId) {
    const browser = BY_ID.get(browserId);
    if (!browser) throw new Error('That browser is not one Engelbart can import from.');
    if (browser.family !== 'chromium') return { browser: browser.id, keychain: false };
    await keyOf(browser);
    return { browser: browser.id, keychain: true };
  }

  function resolveProfile(browserId, profileId) {
    const browser = BY_ID.get(browserId);
    if (!browser) throw new Error('That browser is not one Engelbart can import from.');
    if (!has(browser)) throw new Error(`${browser.name} is not installed.`);
    const profile = profilesOf(browser).find((p) => p.id === profileId);
    if (!profile) throw new Error('That browser profile is no longer there.');
    return { browser, profile };
  }

  /** A Safari profile's file parsed; locked (no Full Disk Access) or refused by macOS: `needs: 'disk-access'` thrown. */
  function readSafari(profile) {
    if (profile.locked || !profile.cookieFile || !granted()) throw needsDiskAccess();
    try { return safari.readSafariFile(profile.cookieFile); } catch (error) { if (error && error.needsDiskAccess) throw needsDiskAccess(); throw error; }
  }

  /** The ticked domains' cookies for a profile, read from a private copy and (Chromium) decrypted. Values stay in main. */
  function readProfile(browser, profile, key, want) {
    const options = { want, now: unixNow() };
    if (browser.family === 'safari') return normalizeSafari(readSafari(profile), options);
    if (browser.family === 'firefox') return normalizeFirefox(withCopy(profile.cookieFile, tmpBase, readFirefoxDb), options);
    return normalizeChromium(withCopy(profile.cookieFile, tmpBase, readChromiumDb), key, options);
  }

  /** A profile's rows for listing, with no value decrypted → { rows: [{ host, name, stamp, … }], kept(row, now) }. */
  function listed(browser, profile) {
    if (browser.family === 'safari') {
      return { rows: readSafari(profile).cookies.map((cookie) => ({ ...cookie, value: undefined, stamp: cookie.created })), kept: safari.safariKept };
    }
    const firefox = browser.family === 'firefox';
    const read = firefox ? withCopy(profile.cookieFile, tmpBase, readFirefoxDb) : withCopy(profile.cookieFile, tmpBase, readChromiumDb);
    return { rows: read.rows, kept: firefox ? firefoxKept : chromiumKept };
  }

  /** The domains a profile has cookies for, with counts (CK-07). No Keychain: listing never decrypts. Expired and
   *  partitioned rows are not counted, as they will not be imported (chromiumKept, firefoxKept). Safari without Full Disk
   *  Access: no domains, and `needs: 'disk-access'`. */
  function domains(browserId, profileId) {
    const { browser, profile } = resolveProfile(browserId, profileId);
    const counts = new Map();
    let read;
    try { read = listed(browser, profile); } catch (error) {
      if (error && error.needsDiskAccess) return { browser: browser.id, profile: profile.id, defaults: DEFAULT_DOMAINS, domains: [], needs: 'disk-access' };
      throw error;
    }
    const { kept } = read;
    const at = unixNow();
    for (const row of read.rows) {
      if (!kept(row, at)) continue;
      const domain = registrableDomain(row.host);
      if (!domain) continue;
      counts.set(domain, (counts.get(domain) || 0) + 1);
    }
    const list = [...counts.entries()].map(([domain, count]) => ({ domain, count })).sort((a, b) => (b.count - a.count) || a.domain.localeCompare(b.domain));
    return { browser: browser.id, profile: profile.id, defaults: DEFAULT_DOMAINS, domains: list };
  }

  /**
   * The names of the live cookies a profile holds for `wanted` registrable domains → [{ domain, name, stamp }]. No Keychain
   * and no values, as domains(): enough to tell whether a site's sign-in cookie is there before anything is decrypted or
   * written (Connect your library's sign-in in the default browser, ../connect/web-signin.cjs). `stamp` is when the cookie
   * was last set, so a copy found signed out is not copied again until the browser signs in anew (2026-10-12; Safari keeps
   * no such time, so its creation time). Safari without Full Disk Access: thrown, with `needs: 'disk-access'`.
   */
  function cookieNames(browserId, profileId, wanted) {
    const { browser, profile } = resolveProfile(browserId, profileId);
    const want = new Set((Array.isArray(wanted) ? wanted : []).map((d) => String(d).toLowerCase()));
    const read = listed(browser, profile);
    const { kept } = read;
    const at = unixNow();
    const out = [];
    for (const row of read.rows) {
      const domain = registrableDomain(row.host);
      if (want.has(domain) && kept(row, at)) out.push({ domain, name: row.name, stamp: row.stamp || 0 });
    }
    return out;
  }

  /** The signed-in check for each imported domain that has one, all at once over the Stage's session, so together they
   *  take no longer than one (checkTimeoutMs). A check that fails or times out comes back null. */
  async function runChecks(session, importedDomains) {
    const checks = importedDomains.map((domain) => CHECK_BY_DOMAIN.get(domain)).filter(Boolean);
    return Promise.all(checks.map(async (check) => {
      const held = check.sessionCookies ? await heldNames(session.cookies, check.url) : null;
      const skippedForNoSession = lacksSession(check, held);
      const response = skippedForNoSession || !request ? null : await probe(request, session, check.url, checkTimeoutMs, { body: typeof check.signedOutAnswer === 'function' });
      // What the site answered, for the trace (C2): the status (0 when nothing came back) and where a redirect went.
      const answered = skippedForNoSession ? { status: 0, location: '', reason: 'no-session-cookie' } : response ? { status: Number(response.status) || 0, location: shownLocation(response.location, check.url) } : { status: 0, location: '', reason: request ? 'no-answer' : 'no-request' };
      return { site: check.site, domain: check.domain, url: check.url, signedIn: checkResult(check, response, held), ...answered };
    }));
  }

  /**
   * Whether the Stage's sign-in for `domain` works, by its check page alone (no import) → true signed in, false signed out,
   * null when it has no check page or the check could not answer (offline, timed out). Connect asks this after copying a
   * sign-in over (2026-10-12): a cookie that is there can still belong to a sign-in Google has ended.
   */
  async function check(domain) {
    const result = await checkDetail(domain);
    return result ? result.signedIn : null;
  }

  /**
   * check(domain) with what the site answered (C2, every check in the trace) → { site, domain, url, signedIn, status,
   * location, reason? } | null (no check page for it).
   */
  async function checkDetail(domain) {
    const known = CHECK_BY_DOMAIN.get(String(domain || '').toLowerCase());
    if (!known) return null;
    const [result] = await runChecks(getSession(), [known.domain]);
    return result || null;
  }

  /**
   * Import the ticked domains' cookies into the Stage (CK-08–CK-13). Returns counts only — { imported, skipped, sessionOnly,
   * checks } — with no cookie value anywhere in it. A Keychain denial or miss (Chromium) throws before anything is written
   * (CK-05). No domains is nothing to import (2026-10-06): no Keychain prompt, no read, no write and no record. Safari
   * without Full Disk Access (C1): nothing written, nothing recorded, and `needs: 'disk-access'` (never an empty copy).
   */
  async function run({ browser: browserId, profile: profileId, domains: wanted, quiet = false }) {
    const { browser, profile } = resolveProfile(browserId, profileId);
    const want = new Set((Array.isArray(wanted) ? wanted : []).map((d) => String(d).toLowerCase()));
    if (!want.size) return { browser: browser.id, profile: profile.name, imported: 0, skipped: 0, sessionOnly: 0, checks: [] };

    const key = browser.family === 'chromium' ? await keyOf(browser) : null;

    let read;
    try { read = readProfile(browser, profile, key, want); } catch (error) {
      if (error && error.needsDiskAccess) return { browser: browser.id, profile: profile.name, imported: 0, skipped: 0, sessionOnly: 0, checks: [], needs: 'disk-access' };
      throw error;
    }
    const cookies = read.cookies.filter((cookie) => !boundToBrowser(cookie));
    const skipped = read.skipped + (read.cookies.length - cookies.length);
    const session = getSession();
    const store = session.cookies;
    let imported = 0;
    let sessionOnly = 0;
    for (const cookie of cookies) {
      try {
        await store.set(cookieSetDetails(cookie));
        imported += 1;
        if (!(cookie.persistent && cookie.expires > 0)) sessionOnly += 1;
      } catch {
        // A value Chromium holds that Electron will not take (an out-of-range expiry, a host it rejects) is skipped, not
        // fatal. The error is swallowed unread, so no value can leak through its message.
      }
    }
    await store.flushStore();

    const importedDomains = [...want];
    // `quiet` (an import Connect makes itself, again until the person has signed in): no sign-in checks over the network and
    // no record; the caller checks for itself.
    if (quiet) return { browser: browser.id, profile: profile.name, imported, skipped, sessionOnly, checks: [] };
    const checks = await runChecks(session, importedDomains);
    recordImport(importsFile, {
      browser: browser.id,
      browserName: browser.name,
      profile: profile.name,
      domains: importedDomains,
      time: now().toISOString(),
      imported,
      skipped,
      sessionOnly,
    });
    return { browser: browser.id, profile: profile.name, imported, skipped, sessionOnly, checks };
  }

  return { sources, installedChromium, domains, cookieNames, check, checkDetail, canRead, import: run, unlock, ready };
}

// `security` exits with the low byte of the Keychain's OSStatus (2026-10-06): 44 is errSecItemNotFound (-25300), no key of
// that name (the browser never stored one here, or its name in CHROMIUM is wrong); 128 errSecUserCanceled (-128) and 51
// errSecAuthFailed (-25293) are the person saying no at the prompt.
const KEYCHAIN_NOT_FOUND = 44;
const KEYCHAIN_DENIED = new Set([128, 51]);

/** Which way a Keychain read failed: 'not-found', 'denied' or 'other' (keychainRunner's flags, else the message). */
function keychainFailure(error) {
  if (!error) return 'other';
  if (error.notFound) return 'not-found';
  if (error.denied) return 'denied';
  const message = String(error.message || '');
  if (/could not be found|no such key/i.test(message)) return 'not-found';
  if (/denied|-128|cancel/i.test(message)) return 'denied';
  return 'other';
}

/**
 * The default Keychain runner (CK-05): `security find-generic-password -w -s "<name>"`, through `run` (execFile; a fake in
 * the tests). A missing key rejects with `notFound`, a denial with `denied`, anything else with neither. `timeoutMs` how
 * long macOS's prompt may wait for an answer (a minute; Connect's checks, which the person was told about, longer).
 */
function keychainRunner(serviceName, run = execFile, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    run('/usr/bin/security', ['find-generic-password', '-w', '-s', serviceName], { timeout: timeoutMs }, (error, stdout) => {
      if (error) {
        const notFound = error.code === KEYCHAIN_NOT_FOUND;
        // No answer within the time it waits (the prompt left on screen, execFile's timeout kills it) counts as a no.
        const timedOut = !notFound && !!error.killed;
        const denied = !notFound && (timedOut || KEYCHAIN_DENIED.has(error.code) || /denied|user (?:name|interaction)|cancel/i.test(error.message || ''));
        const failure = new Error(notFound ? 'The Keychain has no such key' : denied ? 'Keychain access was denied' : 'The Keychain key could not be read');
        failure.notFound = notFound;
        failure.denied = denied;
        failure.timedOut = timedOut;
        reject(failure);
        return;
      }
      resolve(String(stdout).replace(/\n$/, ''));
    });
  });
}

module.exports = {
  GOOGLE_BOUND_COOKIES,
  boundToBrowser,
  CHROMIUM,
  FIREFOX,
  SAFARI,
  bundleOf,
  DEFAULT_DOMAINS,
  SIGN_IN_CHECKS,
  deriveKey,
  decryptChromiumValue,
  chromeTimeToUnixSeconds,
  sameSiteOf,
  CHROMIUM_SAMESITE,
  FIREFOX_SAMESITE,
  registrableDomain,
  cookieSetDetails,
  readChromiumDb,
  readFirefoxDb,
  normalizeChromium,
  normalizeFirefox,
  normalizeSafari,
  shownLocation,
  withCopy,
  chromiumProfiles,
  chromiumKept,
  checkResult,
  probe,
  CHECK_TIMEOUT_MS,
  FIREFOX_EXPIRY_MS_SCHEMA,
  recordImport,
  createCookieImport,
  keychainRunner,
  loadSqlite,
};
