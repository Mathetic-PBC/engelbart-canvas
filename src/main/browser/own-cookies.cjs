'use strict';
// The installed app's Stage sign-ins, brought into a checkout's (Hudson, 2026-11-11: "ensure it is using my saved
// cookies it is making me sign into google again"). A checkout keeps the Stage's cookies apart from a package's
// (views.cjs DEV_PARTITION: a package encrypts its store and the stock Electron cannot read it), so everything signed
// in to in the installed app asked to be signed in to again in `npm run dev:real`. Once, at a checkout's launch, the
// package's store (<userData>/Partitions/browser/Cookies) is read as a browser's is (import-cookies.cjs: a copy of the
// file, decrypted with the key macOS keeps for the app, "Engelbart Safe Storage", which macOS asks the person to
// allow), and every live cookie in it is put into the checkout's session. Google's cookies bound to the browser that
// made them are left out, as an import from a browser leaves them. A cookie the checkout already has (the same name,
// site and path) and that was set later than the package's is kept. Values stay in this process: nothing is logged
// but counts. A file beside the stores says it was done, so it is done once; delete it to do it again.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readChromiumDb, normalizeChromium, deriveKey, withCopy, cookieSetDetails, boundToBrowser, keychainRunner } = require('./import-cookies.cjs');

const KEYCHAIN = 'Engelbart Safe Storage';
const MARK = 'stage-cookies-from-installed.json';

/**
 * `userDataDir`: the app's (both copies share it). `getSession()`: the checkout's Stage session. `keychain(service)`:
 * → the key's password (macOS may ask). → { status: 'done' | 'before' | 'none' | 'denied' | 'failed', imported, skipped }.
 */
async function bringOwnCookies({ userDataDir, getSession, keychain = (service) => keychainRunner(service, undefined, { timeoutMs: 5 * 60_000 }), tmpBase = os.tmpdir(), force = false }) {
  const mark = path.join(userDataDir, MARK);
  const source = path.join(userDataDir, 'Partitions', 'browser', 'Cookies');
  if (!force && fs.existsSync(mark)) return { status: 'before', imported: 0, skipped: 0 };
  if (!fs.existsSync(source)) return { status: 'none', imported: 0, skipped: 0 };
  let password;
  try { password = await keychain(KEYCHAIN); } catch (error) { return { status: error && error.denied ? 'denied' : 'failed', imported: 0, skipped: 0 }; }
  let read;
  try { read = withCopy(source, tmpBase, (copy) => normalizeChromium(readChromiumDb(copy), deriveKey(password))); } catch { return { status: 'failed', imported: 0, skipped: 0 }; }
  const store = getSession().cookies;
  // what the checkout holds already, by name, site and path: a cookie set here since the package last ran stays
  const held = new Map();
  try { for (const c of await store.get({})) held.set(`${c.name}\n${c.domain}\n${c.path}`, c); } catch { /* none read: all are set */ }
  let imported = 0, skipped = read.skipped;
  for (const cookie of read.cookies) {
    if (boundToBrowser(cookie)) { skipped += 1; continue; }
    if (held.has(`${cookie.name}\n${cookie.host}\n${cookie.path}`)) { skipped += 1; continue; }
    try { await store.set(cookieSetDetails(cookie)); imported += 1; } catch { skipped += 1; } // one Electron will not take: left out, its error unread
  }
  try { await store.flushStore(); } catch { /* written when the session next flushes */ }
  try { fs.writeFileSync(mark, `${JSON.stringify({ at: new Date().toISOString(), imported, skipped }, null, 2)}\n`, { mode: 0o600 }); } catch { /* asked again at the next launch */ }
  return { status: 'done', imported, skipped };
}

module.exports = { bringOwnCookies, KEYCHAIN, MARK };
