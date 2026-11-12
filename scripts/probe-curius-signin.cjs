'use strict';
// npx electron scripts/probe-curius-signin.cjs <out-dir>
// What Curius's sign-in page does in Engelbart's sign-in window (connect/signin-window.cjs) when "Continue with Google"
// is pressed: every navigation, pop-up, failed load and console error, and a picture before and after. Nothing is signed
// in to and no account is named; a throwaway session, an offscreen window.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createSignInWindow } = require('../src/main/connect/signin-window.cjs');
const { cleanUserAgent } = require('../src/main/browser/views.cjs');

if (app.dock) app.dock.hide();
// `--no-fedcm`: with Chromium's FedCM off, as the app runs (index.cjs); without it, as Electron ships
if (process.argv.includes('--no-fedcm')) app.commandLine.appendSwitch('disable-features', 'FedCm');
const out = path.resolve(process.argv.slice(2).filter((a) => !a.endsWith('.cjs') && !a.startsWith('--'))[0] || '.');
fs.mkdirSync(out, { recursive: true });
const log = [];
const say = (...parts) => { const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' '); log.push(line); console.log(line); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const ses = session.fromPartition(`probe-curius-${process.pid}`);
  app.on('browser-window-created', (_e, win) => {
    const wc = win.webContents, name = `win${win.id}`;
    say(name, 'created', win.getBounds());
    for (const ev of ['did-start-navigation', 'did-navigate', 'did-navigate-in-page', 'will-navigate', 'will-redirect', 'did-redirect-navigation']) wc.on(ev, (e, url) => say(name, ev, String(typeof url === 'string' ? url : (e && e.url) || '').slice(0, 160), e && e.defaultPrevented ? 'PREVENTED' : ''));
    wc.on('did-fail-load', (_e, code, desc, url) => say(name, 'did-fail-load', code, desc, String(url).slice(0, 120)));
    wc.on('console-message', (e, level, message) => { const text = String((e && e.message) || message || ''); if (/error|fail|refus|block|denied|cookie|idpiframe|popup/i.test(text)) say(name, 'console', text.slice(0, 300)); });
    wc.on('render-process-gone', (_e, d) => say(name, 'render-process-gone', d));
    wc.on('page-title-updated', (_e, title) => say(name, 'title', title));
    win.on('closed', () => say(name, 'closed'));
  });
  const signIn = createSignInWindow({ BrowserWindow, getSession: () => ses, userAgent: (ua) => cleanUserAgent(ua), signedIn: async () => false, headless: true });
  const done = signIn.openUntil({ name: 'Curius', url: 'https://curius.app/extension-login', signedInNow: async () => { const c = await ses.cookies.get({ url: 'https://curius.app', name: 'jwt' }); return !!(c[0] && c[0].value); } });
  await pause(6000);
  const win = BrowserWindow.getAllWindows()[0];
  const wc = win.webContents;
  const shot = async (name) => { try { fs.writeFileSync(path.join(out, name), (await wc.capturePage()).toPNG()); } catch (e) { say('shot failed', String(e)); } };
  say('before', await wc.executeJavaScript('({ url: location.href, text: document.body.innerText.slice(0, 300), buttons: [...document.querySelectorAll("button")].map((b) => b.innerText).slice(0, 8), ua: navigator.userAgent })'));
  await shot('1-before.png');
  say('click', await wc.executeJavaScript('(() => { const b = [...document.querySelectorAll("button")].find((x) => /google/i.test(x.innerText)); if (!b) return "no button"; b.click(); return "clicked " + b.innerText; })()', true));
  await pause(9000);
  say('after', await wc.executeJavaScript('({ url: location.href, text: document.body.innerText.slice(0, 300), html: document.body.innerHTML.length })').catch((e) => String(e)));
  await shot('2-after.png');
  say('windows', BrowserWindow.getAllWindows().map((w) => ({ id: w.id, url: w.webContents.getURL().slice(0, 140), title: w.getTitle(), bounds: w.getBounds() })));
  fs.writeFileSync(path.join(out, 'log.txt'), log.join('\n'));
  signIn.close();
  void done;
  app.quit();
});
