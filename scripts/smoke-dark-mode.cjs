'use strict';

// npm run build && npx electron scripts/smoke-dark-mode.cjs
// Dark mode (2026-11-17; scripts/theme-colors.cjs, src/main/store/appearance.cjs, Settings › Appearance). Runs the real
// app, hidden, on disposable data with the fake @bart: a document with an asked question, then Settings › Appearance's
// switch pressed with (synthetic) input. It checks that the window is light before; that the switch turns the page
// (<html data-theme>), the app's theme, the window's ground and the file kept; that nothing drawn is still a light
// surface or dark words (every element in sight is read: the document and its answer, the sidebar, the Settings
// window, the projects screen), the pdf pane aside, which stays paper; that the terminal has its dark palette; that the
// switch back restores the light look exactly as it was; and, in a second launch on the same data, that a window opens
// dark from its first paint.
// ENGELBART_DARK_SHOTS=<dir> saves pictures of each.
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SECOND = process.env.ENGELBART_DARK_SMOKE_ROOT || '';
const root = SECOND || fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-dark-smoke-'));
app.setPath('userData', path.join(root, SECOND ? 'electron-2' : 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
process.env.ENGELBART_TERMINAL_RESTORE = 'off';
require('../src/main/index.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { const result = await fn(); if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const ED = 'main [data-editor]';
const click = async (wc, { x, y }) => {
  wc.focus();
  await pause();
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(150);
};
const key = async (wc, keyCode, { ch = null, modifiers = [] } = {}) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (ch) wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await pause(30);
};
const typeKeys = async (wc, text) => { for (const ch of text) { if (ch === '\n') await key(wc, 'Enter', { ch: '\r' }); else await key(wc, ch === ' ' ? 'Space' : ch, { ch }); } await pause(150); };
const rows = (wc) => js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d) => d.dataset.raw)`);
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
const press = async (wc, selector) => { const at = await until(() => spot(wc, selector), selector); await click(wc, at); };
const has = (wc, selector) => js(wc, `!!document.querySelector(${JSON.stringify(selector)})`);
const SHOTS = process.env.ENGELBART_DARK_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}
// The gear in sight: the sidebar's own in a workspace, the top right's elsewhere (styles.css, html[data-sidebar-gear]).
const openGear = async (wc) => click(wc, await until(() => js(wc, `(()=>{const el=[...document.querySelectorAll('button[aria-label="Settings"], button[title="Settings"]')].find((b)=>{const r=b.getBoundingClientRect();return r.width>4&&r.height>4&&getComputedStyle(b).visibility!=='hidden';});if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`), 'a Settings gear in sight'));
const DIALOG = '[data-levels-dialog]';
const SWITCH = '[data-appearance] [role="switch"]';
const kept = () => { try { return JSON.parse(fs.readFileSync(path.join(root, '.engelbart', 'appearance.json'), 'utf8')); } catch { return null; } };

// What is drawn, read from the page: every element in sight with its ground, its words' colour and its border's.
// → { light: [...], ink: [...] }: the surfaces still light and the words still dark in a window that is dark, each as
// "tag[marks] colour WxH". A pdf's pane and a picture are paper and stay; a ground under 0.5 opaque is a wash.
const LEAKS = `(() => {
  const lum = (c) => { const m = /rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)/.exec(c); if (!m) return null; const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return { l: 0.2126 * f(+m[1]) + 0.7152 * f(+m[2]) + 0.0722 * f(+m[3]), a: m[4] == null ? 1 : +m[4] }; };
  const name = (el) => { const marks = [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'role' || a.name === 'class').slice(0, 3).map((a) => a.name + (a.value && a.value.length < 24 ? '=' + a.value : '')).join(' '); return el.tagName.toLowerCase() + (marks ? '[' + marks + ']' : ''); };
  const light = [], ink = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('[data-pdf], svg, canvas, img, .xterm')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
    const bg = lum(cs.backgroundColor);
    if (bg && bg.a >= 0.5 && bg.l > 0.35 && !(el.matches('[role=switch] *, [data-appearance] *'))) light.push(name(el) + ' ' + cs.backgroundColor + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own) {
      const fg = lum(cs.color);
      // dark words are right on a light ground of their own (a filled button): look for the nearest ground
      let ground = null; for (let at = el; at && !ground; at = at.parentElement) { const g = lum(getComputedStyle(at).backgroundColor); if (g && g.a >= 0.5) ground = g; }
      // ink, or the light look's secondary grey (#4d4d4d); a dimmed mark's dark grey (#c9c9c9's twin) is meant
      if (fg && fg.a > 0.3 && (fg.l < 0.03 || cs.color === 'rgb(77, 77, 77)') && (!ground || ground.l < 0.35)) ink.push(name(el) + ' ' + cs.color + ' "' + el.textContent.trim().slice(0, 24) + '"');
    }
  }
  return { light: [...new Set(light)], ink: [...new Set(ink)] };
})()`;
async function noLeaks(wc, where) {
  const found = await js(wc, LEAKS);
  assert.deepEqual(found, { light: [], ink: [] }, `${where}: nothing still light, no words still dark`);
}
const look = (wc) => js(wc, `(() => { const g = (el, p) => (el ? getComputedStyle(el)[p] : null); return {
  theme: document.documentElement.dataset.theme || '', scheme: g(document.documentElement, 'colorScheme'),
  page: g(document.getElementById('root'), 'backgroundColor'), words: g(document.querySelector(${JSON.stringify(`${ED} [data-line] .t`)}) || document.getElementById('root'), 'color'),
  prefersDark: matchMedia('(prefers-color-scheme: dark)').matches }; })()`);

app.whenReady().then(async () => {
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false); // synthetic input only; do not capture the user's typing
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);

    if (SECOND) {
      /* ------------------------------------------------ a second launch on the same data: dark from the start */
      assert.equal(nativeTheme.themeSource, 'dark', 'the app is dark before its window is asked anything');
      assert.equal(win.getBackgroundColor().toLowerCase(), '#0a0a0a', "the window's ground is dark before its page draws");
      await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
      const at = await look(wc);
      assert.deepEqual([at.theme, at.scheme, at.page], ['dark', 'dark', 'rgb(10, 10, 10)'], 'the page is dark with nothing pressed');
      assert.deepEqual(await js(wc, 'window.engelbartAPI.appearance()'), { dark: true });
      await noLeaks(wc, 'the window a second launch opens');
      await shot(wc, '9-second-launch');
      console.log('PASS a second launch on the same data opens dark: the theme, the window\'s ground and the page, before anything is pressed');
      app.exit(0);
      return;
    }

    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
    await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Dark smoke', directory:${JSON.stringify(root)}})`);
    wc.reload();
    await until(() => js(wc, `!!document.querySelector(${JSON.stringify(ED)})`).catch(() => false), 'the workspace document');
    await pause(400);
    await press(wc, `${ED} [data-line="0"] .t`);
    await key(wc, 'A', { modifiers: ['meta'] });
    await key(wc, 'Backspace');
    await until(async () => (await rows(wc)).join('\n').trim() === '', 'an empty document');
    await typeKeys(wc, 'Notes\n@bart what is here\n');
    await until(async () => (await rows(wc)).some((line) => /FAKE ANSWER/.test(line)), 'the fake answer', 400);
    await pause(300);

    /* ------------------------------------------------ light, as it always was */
    const before = await look(wc);
    assert.deepEqual(before, { theme: '', scheme: 'light', page: 'rgb(255, 255, 255)', words: 'rgb(23, 23, 23)', prefersDark: false }, 'a new library is light');
    assert.equal(nativeTheme.themeSource, 'light', 'the app is pinned light, whatever the system is');
    assert.equal(kept(), null, 'nothing kept until the switch is pressed');
    // every element's colours, to compare with what the switch back leaves
    const PAINT = `JSON.stringify([...document.querySelectorAll('body *')].slice(0, 4000).map((el) => { const cs = getComputedStyle(el); return cs.color + cs.backgroundColor + cs.borderTopColor; }))`;
    const lightPaint = await js(wc, PAINT);
    await shot(wc, '1-light');
    console.log('PASS a window is light until the switch is pressed: the page, its words, the app\'s theme');

    /* ------------------------------------------------ Settings › Appearance: the switch */
    await openGear(wc);
    await until(() => has(wc, `${DIALOG} [data-settings-page="appearance"]`), 'the Settings window');
    await press(wc, '[data-settings-page="appearance"]');
    await until(() => js(wc, `(() => { const el = document.querySelector(${JSON.stringify(SWITCH)}); return !!el && !el.disabled && el.getAttribute('aria-checked') === 'false'; })()`), 'the switch, off');
    await shot(wc, '2-appearance-light');
    await press(wc, SWITCH);
    await until(async () => (await look(wc)).theme === 'dark', 'the page marked dark');
    await pause(300);
    const after = await look(wc);
    assert.deepEqual(after, { theme: 'dark', scheme: 'dark', page: 'rgb(10, 10, 10)', words: 'rgb(237, 237, 237)', prefersDark: true }, 'the page and its words turn');
    assert.equal(await js(wc, `document.querySelector(${JSON.stringify(SWITCH)}).getAttribute('aria-checked')`), 'true');
    assert.equal(nativeTheme.themeSource, 'dark', "the app's theme is dark: the Stage's pages and the menus follow");
    assert.equal(win.getBackgroundColor().toLowerCase(), '#0a0a0a', "the window's own ground");
    assert.deepEqual(kept(), { dark: true }, 'kept in appearance.json');
    await noLeaks(wc, 'the Settings window over the document');
    await shot(wc, '3-appearance-dark');
    for (const page of ['model', 'connections']) {
      await press(wc, `[data-settings-page="${page}"]`);
      await pause(500);
      await noLeaks(wc, `Settings › ${page}`);
      await shot(wc, `4-settings-${page}`);
    }
    await key(wc, 'Escape');
    await until(async () => !(await has(wc, DIALOG)), 'Settings closed');
    console.log('PASS the switch in Settings › Appearance turns the window at once: the page, the app\'s theme, the window\'s ground, the file kept; nothing in Settings is still light');

    /* ------------------------------------------------ the workspace: the document, its answer, the sidebar */
    await noLeaks(wc, 'the workspace');
    const answer = await js(wc, `(() => { const el = [...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].find((d) => /FAKE ANSWER/.test(d.dataset.raw || '')); const cs = getComputedStyle(el); return { color: cs.color }; })()`);
    assert.notEqual(answer.color, 'rgb(23, 23, 23)', "an answer's words are not ink on a dark page");
    await shot(wc, '5-workspace-dark');
    console.log('PASS the workspace is dark: the document, the asked question and its answer, the sidebar');

    /* ------------------------------------------------ a terminal: xterm's palette is its own, and turns with the switch */
    const pressButton = async (words) => click(wc, await until(() => js(wc, `(()=>{const el=[...document.querySelectorAll('button')].find((b)=>b.textContent.trim()===${JSON.stringify(words)}&&b.getBoundingClientRect().width>4);if(!el)return null;const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`), `the ${words} button`));
    // every opaque ground xterm drew (its viewport's, its rows')
    const termGrounds = () => js(wc, `[...new Set([...document.querySelectorAll('.xterm, .xterm *')].map((el) => getComputedStyle(el).backgroundColor).filter((c) => /^rgb\\(/.test(c)))]`);
    await pressButton('Terminal');
    await press(wc, 'button[aria-label="New terminal"]');
    await until(async () => (await termGrounds()).length > 0, 'a terminal drawn', 400);
    const DARK = 'rgb(10, 10, 10)', LIGHT = 'rgb(255, 255, 255)';
    const drawn = await termGrounds();
    assert.ok(drawn.includes(DARK) && !drawn.includes(LIGHT), `a terminal opened in a dark window has the dark ground (${drawn.join(' ')})`);
    await noLeaks(wc, 'the terminal pane');
    await shot(wc, '5b-terminal-dark');
    await js(wc, 'window.engelbartAPI.setAppearance(false)');
    await until(async () => { const now = await termGrounds(); return now.includes(LIGHT) && !now.includes(DARK); }, 'the terminal open takes the light palette');
    await js(wc, 'window.engelbartAPI.setAppearance(true)');
    await until(async () => { const now = await termGrounds(); return now.includes(DARK) && !now.includes(LIGHT); }, 'and the dark one again');
    await pressButton('Stage');
    console.log('PASS a terminal has its dark palette, and one already open takes the other when the switch is pressed');

    /* ------------------------------------------------ the projects screen */
    await js(wc, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await pause(900);
    await noLeaks(wc, await has(wc, ED) ? 'the workspace, again' : 'the projects screen');
    await shot(wc, '6-projects-dark');

    /* ------------------------------------------------ and back */
    await openGear(wc);
    await until(() => has(wc, `${DIALOG} [data-settings-page="appearance"]`), 'the Settings window');
    await press(wc, '[data-settings-page="appearance"]');
    await until(() => js(wc, `(() => { const el = document.querySelector(${JSON.stringify(SWITCH)}); return !!el && el.getAttribute('aria-checked') === 'true'; })()`), 'the switch, on');
    await press(wc, SWITCH);
    await until(async () => (await look(wc)).theme === '', 'the page light again');
    assert.equal(nativeTheme.themeSource, 'light');
    assert.equal(win.getBackgroundColor().toLowerCase(), '#ffffff');
    assert.deepEqual(kept(), { dark: false });
    await key(wc, 'Escape');
    await until(async () => !(await has(wc, DIALOG)), 'Settings closed');
    if (!(await has(wc, ED))) { wc.reload(); await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'the page again'); }
    else assert.equal(await js(wc, PAINT), lightPaint, 'every colour is what it was before the switch');
    console.log('PASS the switch back leaves the window as it was, colour for colour, and keeps light');

    /* ------------------------------------------------ dark kept, then a second launch */
    await js(wc, 'window.engelbartAPI.setAppearance(true)');
    assert.deepEqual(kept(), { dark: true });
    const second = spawnSync(process.execPath, [__filename], { env: { ...process.env, ENGELBART_DARK_SMOKE_ROOT: root }, encoding: 'utf8', timeout: 120000 });
    const said = `${second.stdout || ''}${second.stderr || ''}`;
    const line = said.split('\n').find((each) => each.startsWith('PASS '));
    assert.ok(second.status === 0 && line, `the second launch: ${said.split('\n').filter((each) => /Error|assert|FAIL|Timed out/.test(each)).slice(0, 6).join(' | ') || `exit ${second.status}`}`);
    console.log(line);
    console.log('dark mode smoke: ok');
    app.exit(0);
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
