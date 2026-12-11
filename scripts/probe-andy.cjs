'use strict';
// A probe, not a smoke (2026-12-11, card page-broken): Andy Matuschak's live notes (https://notes.andymatuschak.org) on
// the Stage and in a bare BrowserWindow, with the network. It SHOWS its windows: run it only in the Linux VM under xvfb
//   vm.sh <worktree> andy 'PROBE_NOSHM=1 PROBE_MODE=stage PROBE_WIN_W=2560 electron scripts/probe-andy.cjs'
// It clicks three note links, wheels sideways and goes Back, logging the address, the panes, the page's own events
// (pushState, clicks and whether anything prevented them), failed requests and pictures of the page into $OUT.
// PROBE_MODE bare | stage | both; PROBE_W the bare window's width; PROBE_WIN_W the app window's; PROBE_HOOK
// before | headers puts a webRequest listener on the bare window's session; PROBE_ADBLOCK=off; PROBE_NOSHM=1 adds
// --disable-dev-shm-usage: the VM's containers have a 64 MB /dev/shm, and without it the Stage's renderer for this site
// runs out (net::ERR_INSUFFICIENT_RESOURCES on its note fetches, then the renderer crashes, exit code 133).
const { app, BrowserWindow, webContents } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-andy-probe-')));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
if (process.env.PROBE_ADBLOCK === 'off') { fs.mkdirSync(path.join(root, '.engelbart'), { recursive: true }); fs.writeFileSync(path.join(root, '.engelbart', 'adblock.json'), '{"on":false}'); }
setTimeout(() => { console.log('PROBE TIMED OUT'); app.exit(2); }, Number(process.env.PROBE_LIMIT || 150000)).unref();
for (const name of ['SUMMARIES', 'CONNECT_OFFER', 'TOOLS', 'WEB_PDFS', 'PAGE_TEXTS']) process.env[`ENGELBART_${name}`] = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
if (process.env.PROBE_NOSHM) app.commandLine.appendSwitch('disable-dev-shm-usage');
require('../src/main/index.cjs');
const OUT = process.env.OUT || root;
const URL0 = process.env.PROBE_URL || 'https://notes.andymatuschak.org/';
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 400) {
  for (let i = 0; i < tries; i++) { const r = await fn(); if (r) return r; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, e) => wc.executeJavaScript(e, true);
const shot = async (wc, name) => { try { const img = await wc.capturePage(); fs.writeFileSync(path.join(OUT, `${name}.png`), img.toPNG()); console.log(`  shot ${name} ${JSON.stringify(img.getSize())}`); } catch (e) { console.log(`  shot ${name} failed ${e.message}`); } };
const STATE = `(()=>{const se=document.scrollingElement||document.documentElement;
const links=[...document.querySelectorAll('a[href]')].filter(a=>{const h=a.getAttribute('href');return h&&h.startsWith('/')&&!h.startsWith('//')});
const vis=links.filter(a=>{const r=a.getBoundingClientRect();return r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.x<innerWidth&&r.y<innerHeight});
const cols=[...document.querySelectorAll('body *')].filter(el=>{const s=getComputedStyle(el);return (s.overflowX==='auto'||s.overflowX==='scroll')&&el.scrollWidth>el.clientWidth});
return {url:location.href,title:document.title,inner:[innerWidth,innerHeight],scroll:[se.scrollLeft,se.scrollTop,se.scrollWidth,se.scrollHeight],
 bodyKids:[...document.body.children].map(e=>e.tagName+'.'+e.className).slice(0,8),
 hscroll:cols.map(el=>({tag:el.tagName,cls:String(el.className).slice(0,60),sl:el.scrollLeft,sw:el.scrollWidth,cw:el.clientWidth})).slice(0,5),
 links:links.length,visLinks:vis.slice(0,8).map(a=>{const r=a.getClientRects()[0];return {h:a.getAttribute('href'),t:a.textContent.slice(0,40),x:Math.round(r.x+Math.min(r.width/2,12)),y:Math.round(r.y+r.height/2)}}),
 notes:document.querySelectorAll('[class*=note i]').length,
 text:(document.body.innerText||'').slice(0,200)}})()`;

async function exercise(wc, label) {
  const log = (what, v) => console.log(`${label} ${what}: ${JSON.stringify(v)}`);
  wc.on('console-message', (e, level, message) => { const msg = e && e.message !== undefined ? e.message : message; const lvl = e && e.level !== undefined ? e.level : level; if (/error|warn|2|3/i.test(String(lvl))) console.log(`${label} console[${lvl}] ${String(msg).slice(0, 300)}`); });
  try {
    wc.debugger.attach('1.3');
    wc.debugger.on('message', (_e, method, params) => {
      if (method === 'Network.requestWillBeSent' && /\.md$/.test(params.request.url)) { wc.__md = (wc.__md || 0) + 1; }
      if (method === 'Network.requestWillBeSent') wc.__req = Object.assign(wc.__req || {}, { [params.requestId]: params.request.url });
      if (method === 'Network.loadingFailed') console.log(`${label} NETFAIL ${(wc.__req || {})[params.requestId]} ${params.errorText} blocked=${params.blockedReason || ''} cors=${JSON.stringify(params.corsErrorStatus || '')}`);
      if (method === 'Network.responseReceived' && params.response.status >= 400) console.log(`${label} HTTP${params.response.status} ${params.response.url}`);
    });
    await wc.debugger.sendCommand('Network.enable');
  } catch (e) { console.log('debugger', e.message); }
  wc.on('did-navigate', (_e, url) => log('did-navigate', url));
  wc.on('render-process-gone', (_e, d) => log('RENDER-GONE', d));
  wc.on('did-navigate-in-page', (_e, url) => log('did-navigate-in-page', url));
  wc.on('will-navigate', (_e, url) => log('will-navigate', url));
  await until(() => !wc.isLoading(), `${label} loaded`, 600);
  await pause(4000);
  await js(wc, `(()=>{window.__log=[];const L=(...a)=>window.__log.push(a.join(' '));
    for(const t of ['pointerdown','mousedown','mouseup','click']){
      window.addEventListener(t,e=>L('cap',t,e.target&&e.target.tagName,(e.target.closest&&e.target.closest('a')||{}).href||'',e.defaultPrevented),true);
      window.addEventListener(t,e=>L('bub',t,e.defaultPrevented,e.cancelBubble),false);}
    const ps=history.pushState;history.pushState=function(...a){L('pushState',a[2]);return ps.apply(this,a)};
    const rs=history.replaceState;history.replaceState=function(...a){L('replaceState',a[2]);return rs.apply(this,a)};
    window.addEventListener('popstate',()=>L('popstate',location.href));})()`);
  let s = await js(wc, STATE); log('state0', s);
  await shot(wc, `${label}-0`);
  for (let step = 1; step <= 3; step++) {
    const cands = s.visLinks.filter((l) => /^\/z/.test(l.h) && l.y > 120 && l.y < s.inner[1] - 40);
    const target = cands[Math.min(cands.length - 1, step)] || s.visLinks[0];
    if (!target) { log('no link', step); break; }
    log(`click${step}`, target);
    wc.focus(); await pause(100);
    wc.sendInputEvent({ type: 'mouseMove', x: target.x, y: target.y });
    await pause(300);
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: target.x, y: target.y });
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: target.x, y: target.y });
    await pause(3500);
    s = await js(wc, STATE); log(`state${step}`, { url: s.url, hscroll: s.hscroll, text: s.text.slice(0, 80) });
    log(`events${step}`, await js(wc, '(window.__log||["(page reloaded)"]).splice(0)'));
    await shot(wc, `${label}-${step}`);
  }
  // horizontal wheel
  wc.sendInputEvent({ type: 'mouseWheel', x: 600, y: 400, deltaX: -400, deltaY: 0 });
  await pause(1000);
  s = await js(wc, STATE); log('after-wheel', { scroll: s.scroll, hscroll: s.hscroll });
  await shot(wc, `${label}-wheel`);
  // history back
  wc.goBack && (wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack());
  await pause(2000);
  s = await js(wc, STATE); log('after-back', { url: s.url, hscroll: s.hscroll, title: s.title });
  console.log(`${label} MDREQUESTS ${wc.__md || 0}`);
}

app.whenReady().then(async () => {
  try {
    const mode = process.env.PROBE_MODE || 'both';
    if (mode !== 'stage') {
      const bare = new BrowserWindow({ width: Number(process.env.PROBE_W || 1200), height: 860, show: true, webPreferences: { partition: 'bare' } });
      const ses = bare.webContents.session;
      if (process.env.PROBE_HOOK === 'before') ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => cb({}));
      if (process.env.PROBE_HOOK === 'headers') ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, (d, cb) => cb({}));
      if (process.env.PROBE_HOOK === 'beforeAsync') ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => setTimeout(() => cb({}), 5));
      bare.loadURL(URL0);
      await exercise(bare.webContents, 'BARE');
      bare.destroy();
    }
    if (mode !== 'bare') {
      const win = await until(() => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('engelbart:') || w.webContents.getURL() === '' ), 'app window');
      win.setBounds({ x: 0, y: 0, width: Number(process.env.PROBE_WIN_W || 1440), height: 900 });
      win.show();
      const wc = win.webContents;
      wc.setBackgroundThrottling(false);
      await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")').catch(() => false), 'app bootstrap');
      const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Andy probe', directory:${JSON.stringify(root)}})`);
      await js(wc, `window.engelbartAPI.setStage(${JSON.stringify(made.project.id)}, ${JSON.stringify({ active: 0, tabs: [{ address: URL0, title: 'notes' }] })})`);
      wc.reload();
      const page = await until(() => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== wc && /andymatuschak|127\.0\.0\.1|example/.test(w.getURL())), 'stage page', 600);
      await pause(1000);
      await shot(wc, 'STAGE-window-0');
      await exercise(page, 'STAGE');
      await shot(wc, 'STAGE-window-end');
    }
  } catch (error) { console.error(error); process.exitCode = 1; }
  app.exit(process.exitCode || 0);
});
