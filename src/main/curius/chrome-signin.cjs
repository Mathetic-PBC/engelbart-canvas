'use strict';

// Curius's sign-in taken from Chrome (2026-12-11, Hudson: "Add the ability for Curious to take Chrome sign-in"). curius.app
// and its Chrome extension keep the sign-in as the `jwt` cookie for curius.app in Chrome's own cookie store. Since Curius's
// move to tRPC its sign-ins last 30 days, so the Stage's copy runs out while Chrome's, which the extension and the site
// renew, is new. This reads Chrome's, from every Chrome profile, best first, for curius.cjs to try each with user.me and
// keep the one Curius takes as the Stage's sign-in.
//
// The order is the extension's own (0.3.18, its cookie pick): the cookie set for curius.app itself before one set for
// every subdomain (.curius.app), then the newest issued (the JWT's `iat`), then the newest set.
//
// A cookie value needs Chrome's Keychain key ("Chrome Safe Storage"), which macOS asks the person for the first time. It is
// asked for only when a profile has a Curius sign-in to read. Nothing here logs or returns anything but the sign-ins
// themselves, to main; the database is read from a private copy (import-cookies.cjs's withCopy), never in place.

const os = require('node:os');
const path = require('node:path');
const {
  CHROMIUM, deriveKey, decryptChromiumValue, readChromiumDb, withCopy, chromiumProfiles, chromiumKept,
  chromeTimeToUnixSeconds, sameSiteOf, CHROMIUM_SAMESITE,
} = require('../browser/import-cookies.cjs');

const HOST = 'curius.app';
const NAME = 'jwt';

/** When a JWT says it was issued (its payload's `iat`, in seconds), or 0 when it says nothing readable. */
function issuedAt(token) {
  try {
    const part = String(token || '').split('.')[1] || '';
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return Number(payload && payload.iat) || 0;
  } catch {
    return 0;
  }
}

/**
 * Sign-ins `list` ([{ token, hostOnly, stamp? }]) best first, as Curius's extension picks among its cookies: one set for
 * curius.app itself, then the newest issued, then the newest set. The same token twice is kept once.
 */
function ranked(list) {
  const seen = new Set();
  return [...(Array.isArray(list) ? list : [])]
    .filter((entry) => entry && entry.token)
    .sort((a, b) => (Number(!!b.hostOnly) - Number(!!a.hostOnly)) || (issuedAt(b.token) - issuedAt(a.token)) || ((b.stamp || 0) - (a.stamp || 0)))
    .filter((entry) => (seen.has(entry.token) ? false : (seen.add(entry.token), true)));
}

/**
 * Chrome's Curius sign-ins. `supportDir` is ~/Library/Application Support (a fixture folder in tests); `keychain(name)` →
 * the Keychain password named `name` (keychainRunner, or the app's remembered one). `browser` one of import-cookies's
 * CHROMIUM ids, Chrome unless said. → { name, tokens() }: tokens() → [{ token, hostOnly, stamp, profile, expires, secure,
 * httpOnly, sameSite }], best first; [] when Chrome or its Curius sign-in is not there. A Keychain refusal is thrown as
 * keychainRunner throws it (`denied`, `notFound`). `cookie` another site's sign-in in place of Curius's (2026-12-18,
 * ../patreon/patreon.cjs: { hosts: ['www.patreon.com', '.patreon.com'], name: 'session_id' }).
 */
function createChromeSignIn({ supportDir, keychain, tmpBase = os.tmpdir(), browser = 'chrome', now = () => Math.floor(Date.now() / 1000), cookie = { hosts: [HOST, `.${HOST}`], name: NAME } }) {
  const which = CHROMIUM.find((b) => b.id === browser) || null;
  async function tokens() {
    if (!which || !supportDir) return [];
    const at = now();
    const found = [];
    for (const profile of chromiumProfiles(path.join(supportDir, which.dir))) {
      let read;
      try { read = withCopy(profile.cookieFile, tmpBase, readChromiumDb); } catch { continue; }
      const rows = read.rows.filter((row) => row.name === cookie.name && cookie.hosts.includes(row.host) && chromiumKept(row, at));
      if (rows.length) found.push({ profile, version: read.version, rows });
    }
    if (!found.length) return []; // no such sign-in in Chrome: the Keychain is not asked
    const key = deriveKey(await keychain(which.keychain));
    const out = [];
    for (const { profile, version, rows } of found) {
      for (const row of rows) {
        const token = decryptChromiumValue(row.encrypted, row.plainValue, key, version);
        if (!token) continue;
        out.push({
          token,
          hostOnly: !row.host.startsWith('.'),
          stamp: row.stamp || 0,
          profile: profile.name,
          expires: row.persistent && row.hasExpires ? chromeTimeToUnixSeconds(row.expiresUtc) : 0,
          secure: !!row.secure,
          httpOnly: !!row.httpOnly,
          sameSite: sameSiteOf(CHROMIUM_SAMESITE, row.samesite),
        });
      }
    }
    return ranked(out);
  }
  return { name: which ? which.name : String(browser), tokens };
}

module.exports = { createChromeSignIn, ranked, issuedAt, HOST, NAME };
