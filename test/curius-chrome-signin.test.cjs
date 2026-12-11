'use strict';
// Curius's sign-in read from Chrome (src/main/curius/chrome-signin.cjs, 2026-12-11) against a fixture Chrome folder: its
// Local State and each profile's Cookies database as Chrome 130+ on macOS writes them (v10 values under the "Chrome Safe
// Storage" key, the 32-byte host hash before the value from meta version 24). Never this Mac's Chrome or Keychain.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createChromeSignIn, ranked, issuedAt } = require('../src/main/curius/chrome-signin.cjs');
const { deriveKey } = require('../src/main/browser/import-cookies.cjs');

const PASSWORD = 'fixture-safe-storage';
const KEY = deriveKey(PASSWORD);
const WINDOWS_TO_UNIX_SECONDS = 11644473600;
const toChrome = (seconds) => BigInt(Math.round((seconds + WINDOWS_TO_UNIX_SECONDS) * 1e6));
const NOW = 1765480000; // 2025-12-11, Unix seconds

const jwt = (iat, who = 7) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ id: who, iat })).toString('base64url'), 'sig'].join('.');

function encrypt(value, host) {
  const cipher = crypto.createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, ' '));
  const plain = Buffer.concat([crypto.createHash('sha256').update(host).digest(), Buffer.from(value, 'utf8')]);
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]);
}

function cookies(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE meta (key TEXT NOT NULL, value TEXT); INSERT INTO meta VALUES ('version', '24')");
  db.exec("CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT NOT NULL DEFAULT '', name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, has_expires INTEGER, is_persistent INTEGER, creation_utc INTEGER)");
  const insert = db.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const row of rows) {
    insert.run(row.host, row.topFrame || '', row.name || 'jwt', '', encrypt(row.value, row.host), '/', toChrome(row.expires || NOW + 30 * 86400), 1, 1, 1, 1, 1, toChrome(row.made || NOW - 86400));
  }
  db.close();
}

function chromeFolder(profiles) {
  const support = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-chrome-'));
  const root = path.join(support, 'Google', 'Chrome');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache: Object.fromEntries(Object.keys(profiles).map((dir) => [dir, { name: dir === 'Default' ? 'Person 1' : dir }])) } }));
  for (const [dir, rows] of Object.entries(profiles)) cookies(path.join(root, dir, 'Network', 'Cookies'), rows);
  return support;
}

test('Chrome\'s Curius sign-ins from every profile, best first as the extension picks: curius.app\'s own, then the newest issued', async () => {
  const support = chromeFolder({
    Default: [
      { host: '.curius.app', value: jwt(NOW - 10) }, // newest, but set for every subdomain
      { host: 'curius.app', value: jwt(NOW - 5000) },
      { host: 'curius.app', name: 'other', value: 'not-a-sign-in' },
      { host: 'example.com', value: jwt(NOW) },
      { host: 'curius.app', value: jwt(NOW - 1), expires: NOW - 60 }, // expired
      { host: 'curius.app', value: jwt(NOW - 2), topFrame: 'https://elsewhere.com' }, // a partitioned copy
    ],
    'Profile 1': [{ host: 'curius.app', value: jwt(NOW - 100, 8) }],
  });
  const asked = [];
  const chrome = createChromeSignIn({ supportDir: support, keychain: async (name) => { asked.push(name); return PASSWORD; }, now: () => NOW });
  const found = await chrome.tokens();
  assert.deepEqual(asked, ['Chrome Safe Storage']);
  assert.deepEqual(found.map((e) => [e.token, e.hostOnly, e.profile]), [
    [jwt(NOW - 100, 8), true, 'Profile 1'],
    [jwt(NOW - 5000), true, 'Person 1'],
    [jwt(NOW - 10), false, 'Person 1'],
  ]);
  assert.equal(found[0].expires, NOW + 30 * 86400);
  assert.equal(found[0].secure, true);
  assert.equal(found[0].httpOnly, true);
  assert.equal(found[0].sameSite, 'lax');
  assert.equal(chrome.name, 'Chrome');
});

test('no Curius sign-in in Chrome, or no Chrome: [] and the Keychain is never asked', async () => {
  const asked = [];
  const keychain = async (name) => { asked.push(name); return PASSWORD; };
  const none = chromeFolder({ Default: [{ host: 'example.com', value: 'x' }] });
  assert.deepEqual(await createChromeSignIn({ supportDir: none, keychain, now: () => NOW }).tokens(), []);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-nochrome-'));
  assert.deepEqual(await createChromeSignIn({ supportDir: empty, keychain, now: () => NOW }).tokens(), []);
  assert.deepEqual(asked, []);
});

test('a refused Keychain key is thrown as the Keychain runner throws it, for curius.cjs to say and stop asking', async () => {
  const support = chromeFolder({ Default: [{ host: 'curius.app', value: jwt(NOW) }] });
  const chrome = createChromeSignIn({ supportDir: support, keychain: async () => { throw Object.assign(new Error('Keychain access was denied'), { denied: true }); }, now: () => NOW });
  await assert.rejects(chrome.tokens(), (error) => error.denied === true);
});

test('the Stage\'s own sign-ins ranked the same way; the same token kept once; a JWT that says nothing counts as oldest', () => {
  assert.equal(issuedAt(jwt(123)), 123);
  assert.equal(issuedAt('not.a-jwt'), 0);
  assert.equal(issuedAt(''), 0);
  assert.deepEqual(ranked([
    { token: 'opaque', hostOnly: true },
    { token: jwt(50), hostOnly: false },
    { token: jwt(10), hostOnly: true },
    { token: jwt(10), hostOnly: true },
    { token: '' },
  ]).map((e) => e.token), [jwt(10), 'opaque', jwt(50)]);
});
