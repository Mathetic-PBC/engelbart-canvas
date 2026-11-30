'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { parseBrowserUrl, isLoopback, cleanUserAgent, boundsFrom, pdfAddress, pdfAsDownload, pdfName, createBrowserViews, stagePartition, PARTITION, DEV_PARTITION, passageLink } = require('../src/main/browser/views.cjs');

const address = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/address.js')).href);

test('addresses: local servers get http, the web gets https', async () => {
  const { kindOf } = await address();
  assert.deepEqual(kindOf(''), { kind: 'blank' });
  assert.deepEqual(kindOf('apple.com'), { kind: 'web', url: 'https://apple.com' });
  assert.deepEqual(kindOf('http://example.com/a'), { kind: 'web', url: 'http://example.com/a' });
  assert.deepEqual(kindOf('localhost:3000'), { kind: 'local', url: 'http://localhost:3000' });
  assert.deepEqual(kindOf('https://localhost:8443/x'), { kind: 'local', url: 'https://localhost:8443/x' });
  assert.deepEqual(kindOf('3000'), { kind: 'local', url: 'http://localhost:3000' });
  assert.deepEqual(kindOf(':5173/docs'), { kind: 'local', url: 'http://localhost:5173/docs' });
  assert.deepEqual(kindOf('0.0.0.0:8000/api'), { kind: 'local', url: 'http://localhost:8000/api' });
  assert.deepEqual(kindOf('127.0.0.1:8080'), { kind: 'local', url: 'http://127.0.0.1:8080' });
  assert.deepEqual(kindOf('[::1]:3000'), { kind: 'local', url: 'http://[::1]:3000' });
  assert.deepEqual(kindOf('192.168.1.20:3000'), { kind: 'local', url: 'http://192.168.1.20:3000' });
  assert.deepEqual(kindOf('app.localhost:3000'), { kind: 'local', url: 'http://app.localhost:3000' });
  assert.deepEqual(kindOf('printer.local'), { kind: 'local', url: 'http://printer.local' });
  assert.deepEqual(kindOf('devbox:8080'), { kind: 'local', url: 'http://devbox:8080' });
  assert.equal(kindOf('172.32.0.1').kind, 'web');
  assert.deepEqual(kindOf('./notes.md'), { kind: 'file', path: './notes.md' });
  assert.deepEqual(kindOf('sandbox:demo'), { kind: 'sandbox', name: 'demo' });
  assert.deepEqual(kindOf('file:///Users/h/a%20b.html#top'), { kind: 'disk', url: 'file:///Users/h/a%20b.html#top' });
});

test('addresses: words that are not an address are a Google search', async () => {
  const { kindOf, stripScheme } = await address();
  const search = (q) => ({ kind: 'web', url: `https://www.google.com/search?q=${q}` });
  assert.deepEqual(kindOf('transformers'), search('transformers'));
  assert.deepEqual(kindOf('how do birds fly'), search('how%20do%20birds%20fly'));
  assert.deepEqual(kindOf('what is apple.com'), search('what%20is%20apple.com'));
  assert.deepEqual(kindOf('c++ & rust?'), search('c%2B%2B%20%26%20rust%3F'));
  assert.deepEqual(kindOf('e.g.'), search('e.g.'));
  assert.deepEqual(kindOf('foo:bar'), search('foo%3Abar'));
  assert.deepEqual(kindOf('http://intranet'), { kind: 'web', url: 'http://intranet' }); // a scheme says address
  assert.equal(kindOf('apple.com/mac?x=1').url, 'https://apple.com/mac?x=1');
  assert.equal(kindOf('8.8.8.8').url, 'https://8.8.8.8');
  assert.equal(kindOf('xn--bcher-kva.example').url, 'https://xn--bcher-kva.example');
  assert.equal(stripScheme(kindOf('how do birds fly').url), 'www.google.com/search?q=how%20do%20birds%20fly');
});

test('addresses: the scheme is hidden only when typing the rest leads back to the same place', async () => {
  const { stripScheme } = await address();
  assert.equal(stripScheme('https://www.apple.com/'), 'www.apple.com');
  assert.equal(stripScheme('http://localhost:3000/'), 'localhost:3000');
  assert.equal(stripScheme('http://example.com/'), 'http://example.com/');
  assert.equal(stripScheme('https://localhost:8443/'), 'https://localhost:8443/');
  assert.equal(stripScheme('about:blank'), '');
  assert.equal(stripScheme('file:///Users/h/a%20b.html#top'), '/Users/h/a b.html#top'); // a page on disk reads as its path
});

test('addresses: a copy from the field takes the scheme the field hides', async () => {
  const { copiedAddress, stripScheme } = await address();
  const full = 'https://www.apple.com/mac?x=1', shown = stripScheme(full);
  assert.equal(shown, 'www.apple.com/mac?x=1');
  assert.equal(copiedAddress(shown, full, 0, shown.length), full);
  assert.equal(copiedAddress('www.apple.com', 'https://www.apple.com/', 0, 13), 'https://www.apple.com/', 'all of it: the address itself');
  assert.equal(copiedAddress(shown, full, 0, 13), 'https://www.apple.com', 'from the start: the scheme and what was selected');
  assert.equal(copiedAddress(shown, full, 4, 13), null, 'from the middle: as selected');
  assert.equal(copiedAddress(shown, full, 0, 0), null);
  assert.equal(copiedAddress('localhost:3000', 'http://localhost:3000/', 0, 14), 'http://localhost:3000/');
  assert.equal(copiedAddress('http://example.com/', 'http://example.com/', 0, 19), null, 'a scheme that is shown is copied as it is');
  assert.equal(copiedAddress('/Users/h/a.html', 'file:///Users/h/a.html', 0, 15), null, 'a path is a path');
  assert.equal(copiedAddress('something typed', full, 0, 9), null, 'not what the field showed for the page');
});

test('main accepts http and https only', () => {
  assert.equal(parseBrowserUrl('http://0.0.0.0:3000/a').href, 'http://localhost:3000/a');
  assert.equal(parseBrowserUrl('https://www.apple.com').href, 'https://www.apple.com/');
  for (const bad of ['file:///etc/passwd', 'engelbart://app/index.html', 'javascript:alert(1)', 'chrome://gpu', '', 42]) {
    assert.throws(() => parseBrowserUrl(bad), TypeError);
  }
});

test('loopback, user agent and bounds helpers', () => {
  for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.8.9.1', '[::1]']) assert.equal(isLoopback(host), true, host);
  for (const host of ['192.168.1.2', 'localhost.evil.com', 'example.com', '']) assert.equal(isLoopback(host), false, host);
  assert.equal(
    cleanUserAgent('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Engelbart/0.1.0 Chrome/150.0.0.0 Electron/44.4.1 Safari/537.36'),
    'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Engelbart/0.1.0 Chrome/150.0.0.0 Safari/537.36',
  );
  assert.equal(cleanUserAgent('Mozilla/5.0 Chrome/150.0.0.0 electron/44.4.1 Safari/537.36'), 'Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36');
  assert.deepEqual(boundsFrom({ x: 10.4, y: 20.6, width: 300.2, height: 0 }, 1.25), { x: 13, y: 26, width: 375, height: 1 });
  assert.throws(() => boundsFrom({ x: NaN, y: 0, width: 1, height: 1 }, 1), TypeError);
});

function fakeElectron() {
  const made = [];
  class WebContentsView {
    constructor(options) {
      this.options = options;
      this.visible = true;
      this.bounds = null;
      const contents = options.webContents || new EventEmitter();
      Object.assign(contents, {
        loaded: [], closed: false, url: '',
        loadURL(url) { this.loaded.push(url); this.url = url; return Promise.resolve(); },
        getURL() { return this.url; }, getTitle: () => 'Title', isLoading: () => false, isDestroyed() { return this.closed; },
        close() { this.closed = true; }, reload() { this.reloaded = (this.reloaded || 0) + 1; }, stop() {},
        captures: [], capturePage(rect, opts) { this.captures.push(opts || null); return Promise.resolve({ isEmpty: () => false, toJPEG: () => Buffer.from(this.url) }); },
        finds: [], findInPage(text, options) { this.finds.push([text, options]); return this.finds.length; }, stopFindInPage(action) { this.finds.push(['stop', action]); },
        focused: false, isFocused() { return this.focused; }, focus() { for (const other of made) other.webContents.focused = false; this.focused = true; },
        setWindowOpenHandler(handler) { this.windowOpen = handler; },
        navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack() {}, goForward() {} },
      });
      this.webContents = contents;
      made.push(this);
    }
    setBackgroundColor() {}
    setVisible(value) { this.visible = value; }
    getVisible() { return this.visible; }
    setBounds(bounds) { this.bounds = bounds; }
  }
  const browsing = {
    flushed: 0, removed: [], cookies: { on() {}, flushStore: async () => { browsing.flushed += 1; }, remove: async (url, name) => { browsing.removed.push([url, name]); } }, ua: 'X Electron/44.4.1 Y', setUserAgent(value) { this.ua = value; }, getUserAgent() { return this.ua; }, setPermissionRequestHandler(handler) { this.permission = handler; },
    webRequest: { onHeadersReceived(filter, handler) { browsing.headersFilter = filter; browsing.headers = handler; } },
    on(name, handler) { browsing[name] = handler; },
  };
  const children = [];
  const questions = [];
  const handed = [];
  const dialog = { answer: 1, showMessageBox: async (_win, options) => { questions.push(options.message); return { response: dialog.answer }; } };
  const shell = { openExternal: async (url) => { handed.push(url); } };
  const win = {
    isDestroyed: () => false,
    webContents: { getZoomFactor: () => 2, focus() { win.focused = (win.focused || 0) + 1; } },
    contentView: { addChildView: (view) => children.push(view), removeChildView: (view) => children.splice(children.indexOf(view), 1) },
  };
  return { made, browsing, children, win, dialog, questions, handed, electron: { WebContentsView, session: { fromPartition: () => browsing }, Menu: {}, clipboard: {}, dialog, shell } };
}

test('views: one page shows at a time, pages stay locked down, windows become tabs', async () => {
  const fake = fakeElectron();
  const sent = [];
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => sent.push([channel, payload]), appName: 'Engelbart' });

  assert.throws(() => views.open('a', 'file:///etc/passwd'), TypeError);
  assert.equal(fake.made.length, 0);

  views.open('a', 'http://0.0.0.0:3000');
  views.open('b', 'https://www.apple.com');
  const [a, b] = fake.made;
  assert.deepEqual(a.webContents.loaded, ['http://localhost:3000/']);
  assert.deepEqual(a.options.webPreferences, { partition: 'persist:browser', nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
  assert.equal(a.options.webPreferences.preload, undefined);
  assert.equal(fake.browsing.ua, 'X Y');
  assert.equal(a.visible, false);

  views.show('a', { x: 10, y: 20, width: 300, height: 200 });
  views.show('b', { x: 10, y: 20, width: 300, height: 200 });
  assert.equal(a.visible, false);
  assert.equal(b.visible, true);
  assert.deepEqual(b.bounds, { x: 20, y: 40, width: 600, height: 400 }); // the window's zoom factor
  assert.equal(await views.hide(), null);
  assert.equal(b.visible, false);

  // Permissions: the clipboard may be written; camera, location and the like ask once per site; the rest is refused.
  const permit = (permission, requestingUrl) => new Promise((resolve) => { fake.browsing.permission(a.webContents, permission, resolve, { requestingUrl }); });
  assert.equal(await permit('clipboard-sanitized-write', 'https://example.com/'), true);
  assert.equal(await permit('midiSysex', 'https://example.com/'), false);
  assert.equal(fake.questions.length, 0);
  assert.equal(await permit('media', 'http://localhost:3000/call'), false);
  fake.dialog.answer = 0;
  assert.equal(await permit('media', 'http://localhost:3000/again'), false); // already answered for this site
  assert.equal(await permit('media', 'https://meet.example.com/'), true);
  assert.deepEqual(fake.questions, ['Allow http://localhost:3000 to use the camera or microphone?', 'Allow https://meet.example.com to use the camera or microphone?']);

  // Navigation outside http(s) is stopped; a new window is a tab.
  const blocked = { prevented: false, preventDefault() { this.prevented = true; } };
  a.webContents.emit('will-navigate', blocked, 'file:///etc/passwd');
  assert.equal(blocked.prevented, true);
  assert.equal(fake.questions.length, 2); // file: is never offered to another app
  // A link into another app (the end of a desktop app's sign-in) is stopped here and offered to that app.
  const app = { prevented: false, preventDefault() { this.prevented = true; } };
  a.webContents.emit('will-navigate', app, 'slack://open?team=T1');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.prevented, true);
  assert.deepEqual(fake.handed, ['slack://open?team=T1']);
  const fine = { prevented: false, preventDefault() { this.prevented = true; } };
  a.webContents.emit('will-navigate', fine, 'https://example.com/');
  assert.equal(fine.prevented, false);
  assert.deepEqual(a.webContents.windowOpen({ url: 'engelbart://app/index.html', disposition: 'new-window' }), { action: 'deny' });
  assert.deepEqual(a.webContents.windowOpen({ url: 'file:///etc/passwd', disposition: 'foreground-tab' }), { action: 'deny' });

  // Signing in: a popup is a real child window with its opener, locked down like a tab. It has the session's page preload
  // (MATH-54 build 2) as every page does, but it is no tab: main answers it nothing (web-page-marks.test.cjs).
  const popupAnswer = a.webContents.windowOpen({ url: 'about:blank', disposition: 'new-window' });
  assert.equal(popupAnswer.action, 'allow');
  assert.deepEqual(popupAnswer.overrideBrowserWindowOptions.webPreferences, a.options.webPreferences);
  const popup = Object.assign(new EventEmitter(), { title: '', isDestroyed: () => false, setTitle(value) { this.title = value; }, destroy() { this.destroyed = true; } });
  popup.webContents = Object.assign(new EventEmitter(), { getURL: () => 'https://accounts.example.com/o/oauth2', getTitle: () => 'Sign in', setWindowOpenHandler() {} });
  a.webContents.emit('did-create-window', popup);
  popup.webContents.emit('did-navigate');
  assert.equal(popup.title, 'accounts.example.com — Sign in');
  const popupNav = { prevented: false, preventDefault() { this.prevented = true; } };
  popup.webContents.emit('will-navigate', popupNav, 'file:///etc/passwd');
  assert.equal(popupNav.prevented, true);

  // Any other new window is a tab built around the contents Chromium made, so window.opener survives.
  const tabAnswer = a.webContents.windowOpen({ url: 'https://example.com/new', disposition: 'foreground-tab' });
  assert.equal(tabAnswer.action, 'allow');
  const made = Object.assign(new EventEmitter(), { marker: 'chromium-made' });
  assert.equal(tabAnswer.createWindow({ webContents: made }), made);
  const opened = sent.at(-1);
  assert.equal(opened[0], 'browser:open-tab');
  assert.equal(opened[1].from, 'a');
  assert.equal(views.has(opened[1].id), true);
  assert.equal(fake.made.at(-1).webContents.marker, 'chromium-made');
  assert.equal(opened[1].background, false);
  // window.close() from the page closes its tab.
  made.emit('destroyed');
  assert.equal(views.has(opened[1].id), false);
  assert.deepEqual(sent.at(-1), ['browser:closed', { id: opened[1].id }]);

  // A ⌘-click on a plain link (2026-11-14) is a navigation sent to another tab: Chromium made no contents for it, so no
  // view is made around nothing. The Stage is told the address and makes the tab, behind the page being read.
  const before = fake.made.length;
  const clicked = a.webContents.windowOpen({ url: 'https://example.com/next', disposition: 'background-tab' });
  assert.equal(clicked.action, 'allow');
  assert.equal(clicked.createWindow({ webContents: undefined, show: true }), a.webContents);
  assert.deepEqual(sent.at(-1), ['browser:open-tab', { url: 'https://example.com/next', from: 'a', background: true }]);
  assert.equal(fake.made.length, before, 'no view was made');
  // ⌘⇧-click: the same, and it comes to the front.
  a.webContents.windowOpen({ url: 'https://example.com/front', disposition: 'foreground-tab' }).createWindow({});
  assert.deepEqual(sent.at(-1), ['browser:open-tab', { url: 'https://example.com/front', from: 'a', background: false }]);
  // A ⌘-click on a link that asks for a window of its own: the contents Chromium made, adopted behind the page.
  const behind = Object.assign(new EventEmitter(), { marker: 'chromium-made-behind' });
  assert.equal(a.webContents.windowOpen({ url: 'https://example.com/blank', disposition: 'background-tab' }).createWindow({ webContents: behind }), behind);
  assert.equal(sent.at(-1)[0], 'browser:open-tab');
  assert.equal(sent.at(-1)[1].background, true);
  assert.equal(views.has(sent.at(-1)[1].id), true);
  behind.emit('destroyed');

  // HTTP authentication asks the person; no answer, or a malformed one, cancels.
  const given = [];
  a.webContents.emit('login', { preventDefault() {} }, {}, { host: 'staging.example.com', realm: 'Staging', isProxy: false }, (...args) => given.push(args));
  const asked1 = sent.at(-1);
  assert.deepEqual([asked1[0], asked1[1].host, asked1[1].realm], ['browser:login', 'staging.example.com', 'Staging']);
  assert.equal(views.answerLogin(asked1[1].requestId, { username: 'h', password: 'p' }), true);
  assert.equal(views.answerLogin(asked1[1].requestId, { username: 'h', password: 'p' }), false);
  a.webContents.emit('login', { preventDefault() {} }, {}, { host: 'staging.example.com' }, (...args) => given.push(args));
  views.answerLogin(sent.at(-1)[1].requestId, { username: 7 });
  assert.deepEqual(given, [['h', 'p'], []]);

  // Self-signed certificates: this machine only.
  const verdicts = [];
  const certEvent = () => ({ preventDefault() { verdicts.push('prevented'); } });
  a.webContents.emit('certificate-error', certEvent(), 'https://localhost:8443/', 'ERR_CERT', {}, (ok) => verdicts.push(ok));
  a.webContents.emit('certificate-error', certEvent(), 'https://example.com/', 'ERR_CERT', {}, (ok) => verdicts.push(ok));
  assert.deepEqual(verdicts, ['prevented', true]);

  // A failed load is reported and stays reported through a retry; aborted loads and subframes are not failures.
  a.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'http://localhost:3000/', true);
  a.webContents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/ad', false);
  assert.equal(sent.filter(([channel, payload]) => channel === 'browser:state' && payload.error).length, 0);
  a.webContents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/', true);
  assert.deepEqual(sent.at(-1)[1].error, { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://localhost:3000/' });
  assert.equal(sent.at(-1)[1].url, 'http://localhost:3000/');
  views.command('a', 'reload');
  assert.deepEqual(a.webContents.loaded, ['http://localhost:3000/', 'http://localhost:3000/']);
  a.webContents.emit('did-start-loading');
  assert.equal(sent.at(-1)[1].error.code, -102);
  a.webContents.emit('did-navigate');
  assert.equal(sent.at(-1)[1].error, null);
  // Before a page commits, the tab reports where it is headed, not the page before it.
  views.open('a', 'https://example.com/next');
  a.webContents.url = 'http://localhost:3000/';
  a.webContents.emit('did-start-loading');
  assert.equal(sent.at(-1)[1].url, 'https://example.com/next');
  a.webContents.emit('did-stop-loading');
  assert.equal(sent.at(-1)[1].url, 'http://localhost:3000/');

  views.close('a');
  assert.equal(a.webContents.closed, true);
  assert.equal(fake.children.length, 1);
  views.closeAll();
  assert.equal(b.webContents.closed, true);
  assert.equal(fake.children.length, 0);
  assert.equal(popup.destroyed, true);
  await views.flush();
  assert.equal(fake.browsing.flushed, 1);
  assert.equal(views.show('a', { x: 0, y: 0, width: 1, height: 1 }), false);
});

test('views: a checkout keeps the Stage\'s cookies in a partition of its own; a package uses persist:browser (2026-10-06)', () => {
  assert.equal(stagePartition(true), PARTITION);
  assert.equal(stagePartition(false), DEV_PARTITION);
  assert.notEqual(PARTITION, DEV_PARTITION);
  const fake = fakeElectron();
  const asked = [];
  fake.electron.session = { fromPartition: (name) => { asked.push(name); return fake.browsing; } };
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: () => {}, appName: 'Engelbart', partition: DEV_PARTITION });
  views.open('a', 'https://www.apple.com');
  assert.equal(fake.made[0].options.webPreferences.partition, DEV_PARTITION);
  assert.ok(asked.length && asked.every((name) => name === DEV_PARTITION), 'every session it asks for is the checkout\'s');
});

test('views: a first load that is cancelled is a failure; one replaced, one after a page, or a pdf is not (2026-10-04)', () => {
  const fake = fakeElectron();
  const sent = [];
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => sent.push([channel, payload]), appName: 'Engelbart' });
  const state = () => sent.filter(([channel]) => channel === 'browser:state').at(-1)[1];
  const abort = (contents, url) => contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', url, true);

  // A sandbox waking: the tab's first load is cancelled and nothing follows. It says so instead of staying blank.
  views.open('a', 'https://43110-sleepy.e2b.app/');
  const a = fake.made[0].webContents;
  a.url = '';
  abort(a, 'https://43110-sleepy.e2b.app/');
  a.emit('did-stop-loading');
  assert.deepEqual(state().error, { code: -3, description: 'The page did not load', url: 'https://43110-sleepy.e2b.app/' });
  assert.equal(state().drawn, false);
  // Retried, it arrives: drawn from then on.
  views.command('a', 'reload');
  a.emit('did-navigate');
  assert.equal(state().error, null);
  assert.equal(state().drawn, true);
  // Once a page is there, a cancelled load (Stop, a link the page itself replaced) is no failure.
  abort(a, 'https://43110-sleepy.e2b.app/next');
  a.emit('did-stop-loading');
  assert.equal(state().error, null);

  // Chromium may say nothing but stop (a 204 answer): the same.
  views.open('d', 'https://43110-quiet.e2b.app/');
  const d = fake.made[1].webContents;
  d.url = '';
  d.emit('did-stop-loading');
  assert.equal(state().id, 'd');
  assert.equal(state().error.description, 'The page did not load');

  // A first load replaced by another: the newer one is still loading when the cancelled one stops.
  views.open('b', 'https://example.com/one');
  const b = fake.made[2].webContents;
  b.isLoading = () => true;
  abort(b, 'https://example.com/one');
  b.emit('did-stop-loading');
  assert.equal(sent.filter(([channel, payload]) => channel === 'browser:state' && payload.id === 'b' && payload.error).length, 0);

  // A first load that turned into a pdf: the cancel is the download the viewer gets.
  views.open('c', 'https://arxiv.org/pdf/2310.05292');
  const c = fake.made[3].webContents;
  const item = Object.assign(new EventEmitter(), { getURL: () => 'https://arxiv.org/pdf/2310.05292', getMimeType: () => 'application/pdf', getFilename: () => 'x.pdf', getReceivedBytes: () => 1, setSavePath() {}, cancel() {} });
  fake.browsing['will-download']({}, item, c);
  abort(c, 'https://arxiv.org/pdf/2310.05292');
  c.emit('did-stop-loading');
  assert.equal(sent.filter(([channel, payload]) => channel === 'browser:state' && payload.id === 'c' && payload.error).length, 0);
  views.closeAll();
});

test('views: a page on disk opens from inside the home directory only, and only a page on disk may link to another', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-pages-')));
  fs.writeFileSync(path.join(home, 'report.html'), '<h1>report</h1>');
  fs.symlinkSync('/etc/hosts', path.join(home, 'escape.html'));
  const inside = pathToFileURL(path.join(home, 'report.html')).href;
  const fake = fakeElectron();
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: () => {}, appName: 'Engelbart', fileRoot: () => home });

  views.open('a', `${inside}#results`);
  assert.deepEqual(fake.made[0].webContents.loaded, [`${inside}#results`]);
  assert.throws(() => views.open('a', 'file:///etc/hosts'), TypeError);
  assert.throws(() => views.open('a', pathToFileURL(path.join(home, 'escape.html')).href), TypeError); // a link out of the home directory
  assert.throws(() => views.open('a', 'file://server/share/x.html'), TypeError);

  const navigate = (contents, url) => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; contents.emit('will-navigate', event, url); return event.prevented; };
  const a = fake.made[0].webContents;
  assert.equal(navigate(a, pathToFileURL(path.join(home, 'next.html')).href), false); // from a page on disk to its neighbour
  assert.equal(navigate(a, 'file:///etc/hosts'), true);
  assert.equal(a.windowOpen({ url: inside, disposition: 'foreground-tab' }).action, 'allow');
  views.open('b', 'https://example.com/');
  const b = fake.made[1].webContents;
  assert.equal(navigate(b, inside), true); // the web never reaches the disk
  assert.deepEqual(b.windowOpen({ url: inside, disposition: 'foreground-tab' }), { action: 'deny' });
});

test('pdf helpers: a pdf answer becomes a download that keeps its file name', () => {
  assert.equal(pdfAddress('https://example.com/papers/a.PDF?x=1'), true);
  assert.equal(pdfAddress('https://arxiv.org/pdf/2310.05292'), false); // known only by its type, when it answers
  assert.equal(pdfAddress('not a url'), false);
  assert.equal(pdfAsDownload({ 'content-type': ['text/html'] }), null);
  assert.deepEqual(pdfAsDownload({ 'Content-Type': ['application/pdf'], 'x-a': ['1'] }), { 'Content-Type': ['application/pdf'], 'x-a': ['1'], 'Content-Disposition': ['attachment'] });
  assert.deepEqual(pdfAsDownload({ 'content-type': ['application/pdf; qs=0.001'], 'content-disposition': ['inline; filename="2310.05292v2.pdf"'] })['Content-Disposition'], ['attachment; filename="2310.05292v2.pdf"']);
  assert.equal(pdfName('2310.05292v2.pdf', 'https://arxiv.org/pdf/2310.05292'), '2310.05292v2');
  assert.equal(pdfName('', 'https://example.com/a%20b.pdf'), 'a b');
  assert.equal(pdfName('', 'https://example.com/'), 'pdf');
});

test('views: a tab\'s pdf is saved aside and sent to the viewer; other downloads, subframes and popups are left alone', async () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-pdfs-')));
  const pdfDir = path.join(home, 'tmp');
  const fake = fakeElectron();
  const sent = [];
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => sent.push([channel, payload]), appName: 'Engelbart', fileRoot: () => home, pdfDir });
  views.open('a', 'https://arxiv.org/abs/2310.05292');
  const a = fake.made[0].webContents;
  a.url = 'https://arxiv.org/abs/2310.05292';

  // The answer's headers: only a tab's main frame is turned into a download.
  assert.deepEqual(fake.browsing.headersFilter.types, ['mainFrame']);
  const headers = (details) => new Promise((resolve) => fake.browsing.headers({ resourceType: 'mainFrame', responseHeaders: { 'content-type': ['application/pdf'] }, ...details }, resolve));
  assert.deepEqual((await headers({ webContents: a })).responseHeaders['Content-Disposition'], ['attachment']);
  assert.deepEqual(await headers({ webContents: {} }), {}); // a popup's pdf is Chromium's
  assert.deepEqual(await headers({ webContents: a, resourceType: 'subFrame' }), {});
  assert.deepEqual(await headers({ webContents: a, responseHeaders: { 'content-type': ['text/html'] } }), {});

  const download = (url, mime, fileName) => Object.assign(new EventEmitter(), {
    getURL: () => url, getMimeType: () => mime, getFilename: () => fileName, getReceivedBytes: () => 12,
    setSavePath(file) { this.saved = file; }, cancel() { this.cancelled = true; },
  });
  const item = download('https://arxiv.org/pdf/2310.05292', 'application/pdf', '2310.05292v2.pdf');
  fake.browsing['will-download']({}, item, a);
  assert.ok(item.saved.startsWith(pdfDir + path.sep));
  assert.deepEqual(sent.at(-1), ['browser:pdf', { id: 'a', url: 'https://arxiv.org/pdf/2310.05292', name: '2310.05292v2', under: 'https://arxiv.org/abs/2310.05292', loading: true }]);
  fs.writeFileSync(item.saved, '%PDF-1.4 x');
  item.emit('done', {}, 'completed');
  const [channel, payload] = sent.at(-1);
  assert.equal(channel, 'browser:pdf');
  assert.equal(Buffer.from(payload.bytes).toString(), '%PDF-1.4 x');
  // The temporary copy goes once read (an fs.rm in the background: waited for, not timed, as the whole suite loads the Mac).
  for (let waited = 0; fs.existsSync(item.saved) && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fs.existsSync(item.saved), false);

  // Served as octet-stream, a .pdf address is still a pdf; a failed one says so.
  const octet = download('https://example.com/b.pdf', 'application/octet-stream', 'b.pdf');
  fake.browsing['will-download']({}, octet, a);
  octet.emit('done', {}, 'interrupted');
  assert.deepEqual(sent.at(-1)[1], { id: 'a', url: 'https://example.com/b.pdf', name: 'b', under: 'https://arxiv.org/abs/2310.05292', error: 'The pdf did not download' });
  // A zip, or a pdf from something that is not a tab, is Electron's to ask about.
  const zip = download('https://example.com/c.zip', 'application/zip', 'c.zip');
  fake.browsing['will-download']({}, zip, a);
  assert.equal(zip.saved, undefined);
  const stray = download('https://example.com/d.pdf', 'application/pdf', 'd.pdf');
  fake.browsing['will-download']({}, stray, {});
  assert.equal(stray.saved, undefined);

  // A pdf on disk is read, never loaded into the page: typed, or linked from a page on disk. Outside home: refused.
  fs.writeFileSync(path.join(home, 'paper.pdf'), '%PDF-1.4 disk');
  const disk = pathToFileURL(path.join(home, 'paper.pdf')).href;
  const before = a.loaded.length;
  views.open('a', disk);
  assert.equal(a.loaded.length, before);
  assert.equal(sent.at(-1)[1].name, 'paper');
  assert.equal(Buffer.from(sent.at(-1)[1].bytes).toString(), '%PDF-1.4 disk');
  views.open('a', pathToFileURL(path.join(home, 'missing.pdf')).href);
  assert.equal(sent.at(-1)[1].error, 'Nothing is at that path');
  assert.throws(() => views.open('a', 'file:///etc/x.pdf'), TypeError);
  views.open('b', pathToFileURL(path.join(home, 'index.html')).href);
  const b = fake.made[1].webContents;
  b.url = pathToFileURL(path.join(home, 'index.html')).href;
  const link = { prevented: false, preventDefault() { this.prevented = true; } };
  b.emit('will-navigate', link, disk);
  assert.equal(link.prevented, true);
  assert.deepEqual([sent.at(-1)[1].id, sent.at(-1)[1].url], ['b', disk]);
});

test('passageLink: a file: address and its passage, as a document\'s link spells them (2026-12-01)', () => {
  assert.equal(passageLink('file:///Users/h/My%20Notes/Cosmos%20Outline.md#:~:text=a%20workspace%20with'), '/Users/h/My Notes/Cosmos Outline.md#find=a%20workspace%20with&cite=you', 'a text fragment is the passage, in the person\'s own words');
  assert.equal(passageLink('file:///Users/h/a.md#:~:text=pre-,well%2Dknown%20words,the%20end,-suf'), '/Users/h/a.md#find=well-known%20words&cite=you', 'its prefix, end and suffix let go; an encoded dash is a dash');
  assert.equal(passageLink('file:///Users/h/a.md#find=x%20y&cite=other'), '/Users/h/a.md#find=x%20y&cite=other', 'a passage already in Engelbart\'s own spelling is kept as it is');
  assert.equal(passageLink('file:///Users/h/How%20Might%20We%20Learn%3F.md'), '/Users/h/How Might We Learn?.md', 'no passage: the path');
  assert.equal(passageLink('file:///Users/h/a.md#section-2'), '/Users/h/a.md', 'an ordinary anchor is no passage');
});

test('views: a page on disk linking to a note on disk opens it as a document\'s link does, not as raw text (2026-12-01)', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-links-')));
  const fake = fakeElectron();
  const sent = [];
  let take = true; // whether a window took what was sent
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => { sent.push([channel, payload]); return take; }, appName: 'Engelbart', fileRoot: () => home });
  const outline = pathToFileURL(path.join(home, 'outline.html')).href;
  views.open('a', outline);
  const a = fake.made[0].webContents;
  a.url = outline;
  const click = (url) => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; a.emit('will-navigate', event, url); return event.prevented; };
  const note = pathToFileURL(path.join(home, 'Cosmos Outline.md')).href;

  assert.equal(click(`${note}#:~:text=a%20workspace`), true, 'the tab stays on the page that linked');
  assert.deepEqual(sent.at(-1), ['stage:open-link', { url: `${path.join(home, 'Cosmos Outline.md')}#find=a%20workspace&cite=you`, newTab: true }]);
  const n = sent.length;
  assert.equal(click(pathToFileURL(path.join(home, 'transcript.html')).href + '#c1309'), false, 'a page on disk is still the page\'s to open');
  assert.equal(click('https://example.com/'), false, 'and a web page is');
  assert.equal(sent.length, n);
  take = false;
  assert.equal(click(note), false, 'with no window to take it, the page opens it as before');
});

test('views: the keyboard goes with the page shown (2026-11-15): a page hidden for another hands it over; one that did not have it gives none', () => {
  const fake = fakeElectron();
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: () => {}, appName: 'Engelbart' });
  const rect = { x: 0, y: 0, width: 10, height: 10 };
  for (const id of ['a', 'b', 'c']) views.open(id, 'https://example.com/' + id);
  const [a, b, c] = fake.made.map((view) => view.webContents);
  views.show('a', rect);
  assert.deepEqual([a.focused, b.focused], [false, false], 'showing a page does not take the keyboard from the app');
  a.focused = true; // the person clicked in page a, then a link there opened b in front
  views.show('b', rect);
  assert.deepEqual([a.focused, b.focused], [false, true], 'the page in front has the keyboard, not the one behind it');
  b.focused = false; // the address field, or the document, was clicked
  views.show('c', rect);
  assert.deepEqual([a.focused, b.focused, c.focused], [false, false, false], 'the keyboard stays where the person put it');
});

test('views: find in the page, and the keys a page cannot keep (⌘T, ⌘W; ⇧⌘W stays the window\'s)', () => {
  const fake = fakeElectron();
  const sent = [];
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => sent.push([channel, payload]), appName: 'Engelbart' });
  views.open('a', 'https://example.com/');
  const a = fake.made[0].webContents;

  views.find('a', 'hello');
  views.find('a', 'hello');
  views.find('a', 'hello', { backward: true });
  views.find('a', 'help');
  views.stopFind('a');
  views.find('a', 'help'); // after a stop, the same words start over
  views.find('a', '');
  assert.deepEqual(a.finds, [
    ['hello', { forward: true, findNext: true, matchCase: false }],
    ['hello', { forward: true, findNext: false, matchCase: false }],
    ['hello', { forward: false, findNext: false, matchCase: false }],
    ['help', { forward: true, findNext: true, matchCase: false }],
    ['stop', 'keepSelection'],
    ['help', { forward: true, findNext: true, matchCase: false }],
    ['stop', 'clearSelection'],
  ]);
  assert.throws(() => views.find('a', 'x'.repeat(1001)), TypeError);
  a.emit('found-in-page', {}, { requestId: 1, matches: 4, activeMatchOrdinal: 2, finalUpdate: true });
  assert.deepEqual(sent.at(-1), ['browser:found', { id: 'a', matches: 4, active: 2 }]);

  const key = (input) => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; a.emit('before-input-event', event, { type: 'keyDown', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false, ...input }); return event.prevented; };
  assert.equal(key({ key: 't' }), true);
  assert.deepEqual(sent.at(-1), ['browser:shortcut', { name: 'new-tab', tab: 'a' }]);
  assert.equal(fake.win.focused, 1); // the address, in the app, takes the keyboard
  assert.equal(key({ key: 'w' }), true);
  assert.deepEqual(sent.at(-1), ['browser:shortcut', { name: 'close-tab', tab: 'a' }]);
  // ⌘⇧T brings the tab closed last back (2026-11-15): the Stage's, sent as the others are
  assert.equal(key({ key: 'T', shift: true }), true);
  assert.deepEqual(sent.at(-1), ['browser:shortcut', { name: 'reopen-tab', tab: 'a' }]);
  const count = sent.length;
  assert.equal(key({ key: 'W', shift: true }), false);
  assert.equal(key({ key: 'f' }), false); // the Edit menu's, after the page
  assert.equal(sent.length, count);

  // The Edit menu's Find names the tab whose page has the keyboard, else none.
  views.shortcut('find');
  assert.deepEqual(sent.at(-1), ['browser:shortcut', { name: 'find', tab: null }]);
  views.show('a', { x: 0, y: 0, width: 10, height: 10 });
  a.focused = true;
  views.shortcut('find-next');
  assert.deepEqual(sent.at(-1), ['browser:shortcut', { name: 'find-next', tab: 'a' }]);

  // A page taking the keyboard is told (2026-10-16): the renderer sees no click in a native view, and ⌘T, ⌘W and ⌘F go
  // to the place clicked last (model/key-side.js).
  a.emit('focus');
  assert.deepEqual(sent.at(-1), ['browser:focused', { id: 'a' }]);
});

test('GitHub pages open on the Stage; only its sign-in pages go to the default browser', () => {
  const f = fakeElectron();
  const external = [];
  f.electron.shell = { openExternal: async url => { external.push(url); } };
  const views = createBrowserViews({ electron: f.electron, getWindow: () => f.win, send() {} });
  views.open('github', 'https://github.com/Mathetic-PBC/engelbart-canvas');
  assert.equal(external.length, 0);
  assert.equal(f.made.length, 1);
  views.open('login', 'https://github.com/login?return_to=%2Fsettings');
  assert.deepEqual(external, ['https://github.com/login?return_to=%2Fsettings']);
  assert.equal(f.made.length, 1);
  views.open('web', 'https://example.com');
  const contents = f.made[1].webContents;
  for (const event of ['will-navigate', 'will-redirect']) {
    let stopped = false;
    contents.emit(event, { preventDefault() { stopped = true; } }, 'https://github.com/login');
    assert.equal(stopped, true);
    stopped = false;
    contents.emit(event, { preventDefault() { stopped = true; } }, 'https://github.com/Mathetic-PBC/engelbart-canvas/pulls');
    assert.equal(stopped, false);
  }
  assert.deepEqual(contents.windowOpen({ url: 'https://github.com/apps/engelbart-mathetic/installations/new', disposition: 'new-window' }), { action: 'deny' });
  assert.equal(external.length, 4);
  views.open('lookalike', 'https://github.com.evil.example/login');
  assert.equal(external.length, 4);
});

test('a GitHub page sent to /login by an ended sign-in drops that sign-in and loads again, once, on the Stage', async () => {
  const f = fakeElectron();
  const external = [];
  f.electron.shell = { openExternal: async url => { external.push(url); } };
  const sent = [];
  const views = createBrowserViews({ electron: f.electron, getWindow: () => f.win, send: (channel, payload) => sent.push([channel, payload]) });
  const repo = 'https://github.com/mqo00/rope';
  const login = 'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fmqo00%2Frope';
  views.open('t', repo);
  const contents = f.made[0].webContents;
  const redirect = (url) => { const event = { isMainFrame: true, stopped: false, preventDefault() { this.stopped = true; } }; contents.emit('will-redirect', event, url); return event.stopped; };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  contents.emit('did-start-navigation', { url: repo, isMainFrame: true, isSameDocument: false });
  assert.equal(redirect(login), true);
  contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', repo, true);
  contents.emit('did-stop-loading'); // the cancelled load, before the page is asked for again: no "did not load"
  assert.equal(sent.filter(([channel]) => channel === 'browser:state').at(-1)[1].error, null);
  await settle();
  assert.deepEqual(f.browsing.removed, [['https://github.com', 'user_session'], ['https://github.com', '__Host-user_session_same_site']]);
  assert.deepEqual(contents.loaded, [repo, repo]);
  assert.equal(external.length, 0);

  // Sent to /login again: a sign-in after all, for the default browser.
  contents.emit('did-start-navigation', { url: repo, isMainFrame: true, isSameDocument: false });
  assert.equal(redirect(login), true);
  await settle();
  assert.deepEqual(external, [login]);
  assert.deepEqual(contents.loaded, [repo, repo]);
  assert.equal(f.browsing.removed.length, 2);

  // Neither a sign-in page asked for, nor a page elsewhere sent to GitHub's sign-in, nor a frame's redirect is retried.
  for (const from of ['https://github.com/login', 'https://example.com/']) {
    contents.emit('did-start-navigation', { url: from, isMainFrame: true, isSameDocument: false });
    assert.equal(redirect(login), true);
  }
  contents.emit('did-start-navigation', { url: 'https://github.com/other/repo', isMainFrame: true, isSameDocument: false });
  const frame = { isMainFrame: false, stopped: false, preventDefault() { this.stopped = true; } };
  contents.emit('will-redirect', frame, login);
  assert.equal(frame.stopped, true);
  await settle();
  assert.equal(external.length, 4);
  assert.equal(f.browsing.removed.length, 2);
});

test('savePage: the page a tab shows, saved complete into a folder; not a tab that is missing, loading or failed (MATH-17)', async () => {
  const f = fakeElectron();
  const views = createBrowserViews({ electron: f.electron, getWindow: () => f.win, send() {} });
  views.open('t', 'https://blog.example.org/post');
  const contents = f.made[0].webContents;
  const saved = [];
  contents.savePage = async (file, type) => { saved.push([file, type]); };
  contents.getTitle = () => 'A Post';
  assert.deepEqual(await views.savePage('t', '/data/assets/pages/x'), { file: '/data/assets/pages/x/index.html', url: 'https://blog.example.org/post', title: 'A Post' });
  assert.deepEqual(saved, [['/data/assets/pages/x/index.html', 'HTMLComplete']]);

  await assert.rejects(() => views.savePage('gone', '/d'), /not open/);
  await assert.rejects(() => views.savePage(42, '/d'), TypeError);
  contents.isLoading = () => true;
  await assert.rejects(() => views.savePage('t', '/d'), /still loading/);
  contents.isLoading = () => false;
  contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://blog.example.org/post', true);
  await assert.rejects(() => views.savePage('t', '/d'), /did not load/);
  assert.equal(saved.length, 1);
  // Chromium's own failure is the caller's to report
  contents.emit('did-navigate');
  contents.savePage = async () => { throw new Error('Failed to save the page'); };
  await assert.rejects(() => views.savePage('t', '/d'), /Failed to save/);
});

test('views: a page whose process went loads again, in front at once and behind when it comes forward (2026-11-30)', () => {
  const fake = fakeElectron();
  const sent = [];
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: (channel, payload) => sent.push([channel, payload]), appName: 'Engelbart' });
  const state = (id) => sent.filter(([channel, payload]) => channel === 'browser:state' && payload.id === id).at(-1)[1];
  const rect = { x: 0, y: 0, width: 300, height: 200 };
  views.open('a', 'https://example.com/a');
  views.open('b', 'https://example.com/b');
  const [a, b] = fake.made.map((view) => view.webContents);
  a.emit('did-navigate'); b.emit('did-navigate');
  views.show('a', rect);

  // The tab in front: its page is asked for again at once, and nothing stands in the tab.
  a.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 });
  assert.deepEqual(a.loaded, ['https://example.com/a', 'https://example.com/a']);
  assert.equal(state('a').error, null);

  // Gone again straight after: it says so, with Retry, instead of going round.
  a.emit('render-process-gone', {}, { reason: 'oom', exitCode: 0 });
  assert.equal(a.loaded.length, 2, 'not loaded a third time on its own');
  assert.deepEqual(state('a').error, { code: -1000, description: 'The page ran out of memory', url: 'https://example.com/a' });
  views.command('a', 'reload'); // Retry
  assert.equal(a.loaded.length, 3);
  a.emit('did-navigate');
  assert.equal(state('a').error, null);

  // A tab behind: left as it is until it comes forward, then loaded again.
  b.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 });
  assert.equal(b.loaded.length, 1, 'nothing loads behind');
  views.show('b', rect);
  assert.deepEqual(b.loaded, ['https://example.com/b', 'https://example.com/b']);
  assert.equal(fake.made[1].visible, true);
  views.show('a', rect);
  views.show('b', rect);
  assert.equal(b.loaded.length, 2, 'once');

  // The tab closing (its process ending as it goes) is no page lost.
  a.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
  views.show('a', rect);
  assert.equal(a.loaded.length, 3);
  views.closeAll();
});

test('views: under something over the Stage, the tab in front is pictured even when its page never showed (2026-11-30)', async () => {
  const fake = fakeElectron();
  const views = createBrowserViews({ electron: fake.electron, getWindow: () => fake.win, send: () => {}, appName: 'Engelbart' });
  const rect = { x: 10, y: 20, width: 300, height: 200 };
  views.open('a', 'https://example.com/a');
  views.open('b', 'https://example.com/b');
  const [a, b] = fake.made;
  views.show('a', rect);

  // The page showing is pictured as before, and hidden.
  assert.equal(await views.hide({ snapshot: true, tab: 'a', rect }), `data:image/jpeg;base64,${Buffer.from('https://example.com/a').toString('base64')}`);
  assert.deepEqual(a.webContents.captures, [null]);
  assert.equal(a.visible, false);

  // A tab that came forward under it, never shown: its own page, laid out where the Stage keeps it, and kept hidden.
  assert.equal(await views.hide({ snapshot: true, tab: 'b', rect }), `data:image/jpeg;base64,${Buffer.from('https://example.com/b').toString('base64')}`);
  assert.deepEqual(b.webContents.captures, [{ stayHidden: true }]);
  assert.deepEqual(b.bounds, { x: 20, y: 40, width: 600, height: 400 });
  assert.equal(b.visible, false);

  // No picture asked for, or a tab whose load failed: nothing.
  assert.equal(await views.hide({ snapshot: false, tab: 'b', rect }), null);
  b.webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://example.com/b', true);
  assert.equal(await views.hide({ snapshot: true, tab: 'b', rect }), null);
  assert.equal(await views.hide({ snapshot: true, tab: 'nope', rect }), null);
  views.closeAll();
});
