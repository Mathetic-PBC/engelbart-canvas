'use strict';

// npm run build && npx electron scripts/smoke-annotation-answer-links.cjs
// Runs the real app, hidden, against disposable project/user data, and clicks the links of an answer Bart gave to a note
// on a page (Hudson, 2026-11-29: "the hyperlkinks when i open up abrt whn annotating a document dont work"):
//  1. A web page's note: its answer opened in the popup over the page (main's browser/views.cjs openThread, drawn by
//     src/renderer/box-card/BoxCard.jsx). A click on a citation's circle, on a number in its Sources, on a source's name
//     and on a plain link each open that address in a Stage tab, as the same answer's links do in a document.
//  2. Continue in note from that popup: the exchange lands in the note in front (screens/Workspace.jsx continueAsk), and
//     its citation and link open from there too.
//  3. A pdf's note: its answer's popup (src/renderer/pdf/PaperView.jsx) opens its citation in a Stage tab.
// Every page the links point at is served from 127.0.0.1 here; nothing goes out. ENGELBART_ANNOTATION_LINK_SHOTS=<dir>
// saves pictures of the window and the popup.
const { app, BrowserWindow, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-annotation-links-smoke-')));
app.setPath('userData', path.join(root, 'electron'));
process.env.ENGELBART_HOME_DIR = root;
process.env.ENGELBART_SUMMARIES = 'off';
process.env.ENGELBART_CONNECT_OFFER = 'off';
process.env.ENGELBART_TOOLS = 'off';
process.env.ENGELBART_WEB_PDFS = 'off';
process.env.ENGELBART_BART_FAKE = '1';
process.env.ENGELBART_BUILD_FAKE = '1';
process.env.ENGELBART_HEADLESS = '1';
require('../src/main/index.cjs');
const { citeHref } = require('../src/shared/passage-link.cjs');

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, tries = 300) {
  for (let i = 0; i < tries; i++) { let result = null; try { result = await fn(); } catch { result = null; } if (result) return result; await pause(); }
  throw new Error(`Timed out: ${label}`);
}
const js = (wc, expression) => wc.executeJavaScript(expression, true);
const click = async (wc, { x, y }) => {
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y });
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y });
  await pause(150);
};
const spot = (wc, selector) => js(wc, `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return{x:Math.round(r.x+Math.min(r.width/2,30)),y:Math.round(r.y+r.height/2)}})()`);
const SHOTS = process.env.ENGELBART_ANNOTATION_LINK_SHOTS;
async function shot(wc, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const picture = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), picture.toPNG());
}

// The pages the answer cites and links, on this machine.
const SOURCE_FIND = 'An operating system is a collection of things that do not fit into a language';
const server = http.createServer((req, res) => {
  const name = String(req.url || '/').split(/[?#]/)[0];
  const body = name === '/source.html' ? `<!doctype html><title>Design Principles</title><p>${SOURCE_FIND}. There should not be one.</p>`
    : name === '/plain.html' ? '<!doctype html><title>Plain</title><p>A plain page.</p>'
      : name === '/second.html' ? '<!doctype html><title>Second</title><p>Even existing windows get the new scrollbars.</p>' : null;
  if (!body) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
});

// Every address a web view starts loading: what a click opened.
const navigations = [];
app.on('web-contents-created', (_event, contents) => {
  contents.on('did-start-navigation', (details, legacy) => { const url = details && details.url ? details.url : legacy; if (url) navigations.push(String(url)); });
});
const opened = (part) => navigations.some((u) => u.includes(part));

app.whenReady().then(async () => {
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const SOURCE = `${base}/source.html`, PLAIN = `${base}/plain.html`, SECOND = `${base}/second.html`;
    const cite = (label, address, find) => `[${label}](${citeHref({ address, find, cite: 'source' })})`;
    // As Chat wrote it on 2026-11-29: a citation in the text, a second source, a plain link
    const ANSWER = [
      'The core of the passage is well supported.',
      '',
      `**What holds up.** Ingalls says so directly: ${cite(`“${SOURCE_FIND}.”`, SOURCE, SOURCE_FIND)} Shirriff shows it running. ${cite('Even existing windows get the new scrollbars.', SECOND, 'Even existing windows get the new scrollbars')}`,
      '',
      `See also [the plain page](${PLAIN}).`,
    ].join('\n');

    const win = await until(() => BrowserWindow.getAllWindows()[0], 'app window');
    win.setFocusable(false);
    assert.equal(win.isVisible(), false, 'smoke runs must not show a desktop window');
    win.setBounds({ x: 0, y: 0, width: 1600, height: 1000 });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    await until(() => js(wc, '!!window.engelbartAPI && !!document.querySelector("button")'), 'app bootstrap');
    const made = await js(wc, `window.engelbartAPI.createProjectWithWelcome({name:'Annotation links', directory:${JSON.stringify(root)}})`);
    const pid = made.project.id, wid = made.workspaceId;
    const api = (call) => js(wc, `window.engelbartAPI.${call}`);

    // The page with a note on it, a file on this Mac as Hudson's was, and its ink: the note asked Bart, who answered.
    const pageFile = path.join(root, 'meeting-notes.html');
    const PASSAGE = 'the idea that the Alto operated under meant that the buttons and menus were actually their direct APIs';
    fs.writeFileSync(pageFile, `<!doctype html><html><head><meta charset="utf-8"><title>Notes on Meeting</title></head><body style="max-width:560px;margin:40px auto;font:16px/1.6 Georgia,serif">${'<p>Some words to read before the passage, and more of them.</p>'.repeat(3)}<p>However, ${PASSAGE}, and one could add menu options by learning about APIs.</p>${'<p>More words after it.</p>'.repeat(6)}</body></html>`);
    const pageUrl = pathToFileURL(pageFile).href;
    const markId = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b', askId = 'hmx279f2hfzhbt2';
    const mark = { id: markId, quote: { exact: PASSAGE, prefix: 'However, ', suffix: ', and one' }, note: '@bart find this', at: new Date().toISOString(), asks: [{ id: askId, question: 'find this', answer: ANSWER, meta: { foot: 'Chat · Sonnet · high · 24 s' }, at: new Date().toISOString(), pos: null, collapsed: false }] };
    assert.ok(await api(`writePageAnnotations(${JSON.stringify(pageUrl)}, ${JSON.stringify({ web: [mark] })})`), 'the page\'s ink is written');
    // The first source is in the library, as Hudson's "Design Principles Behind Smalltalk" was: a link to it opens its row.
    await api(`addLibraryItem(${JSON.stringify(SOURCE)}, {name:'Design Principles Behind Smalltalk'})`);

    // A note in front in the middle, as Hudson's "Notes on Meeting with Andy Matuschak" was.
    const note = await api(`createNote(${JSON.stringify(pid)}, {name:'Notes on the meeting', workspaceId:${JSON.stringify(wid)}})`);
    await api(`writeDoc(${JSON.stringify(pid)}, ${JSON.stringify({ kind: 'note', id: note.id })}, ${JSON.stringify('Notes on the meeting\nA line of my own.\n')})`);
    wc.reload();
    await until(() => js(wc, '!!document.querySelector("[data-doc-tab]")'), 'the project screen');
    await click(wc, await until(() => spot(wc, `[data-sb-tree-note="${note.id}"]`), 'the note in the sidebar'));
    await until(() => js(wc, `(document.querySelector('main [data-doc-title]')||{}).value==='Notes on the meeting'`), 'the note in front');

    // The page on the Stage
    await js(wc, `window.dispatchEvent(new CustomEvent('engelbart:open-on-stage',{cancelable:true,detail:{url:${JSON.stringify(pageFile)}}}))`);
    const page = await until(() => webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL() === pageUrl && !c.isLoading()), 'the page on the Stage', 200)
      .catch((error) => { console.log('web contents:', webContents.getAllWebContents().map((c) => c.getURL())); throw error; });
    page.setBackgroundThrottling(false);
    await until(() => js(page, '!!document.querySelector("html > engelbart-ink")'), 'the page\'s notes drawn');
    await pause(500);

    /* ------------------------------------------------ 1. the popup over the page */
    const pageTab = await until(() => js(wc, '(document.querySelector("[data-stage-tab]")||{dataset:{}}).dataset.stageTab||null'), 'the page\'s Stage tab');
    // Back to the page alone in the Stage: a link opened before put a tab of its own in front, which hid the popup.
    const backToPage = async () => {
      await js(wc, `(()=>{for(const b of document.querySelectorAll('[data-stage-tab-close]'))if(b.dataset.stageTabClose!==${JSON.stringify(pageTab)})b.click();return true})()`);
      await js(wc, `(()=>{const t=document.querySelector('[data-stage-tab=${JSON.stringify(pageTab)}]');if(t)t.click();return true})()`);
      await until(() => js(wc, 'document.querySelectorAll("[data-stage-tab]").length===1'), 'the page alone on the Stage');
      await pause(300);
    };
    const cardOf = () => webContents.getAllWebContents().find((c) => !c.isDestroyed() && /box-card\.html/.test(c.getURL()));
    const shown = (contents) => !!win.contentView.children.find((v) => v.webContents === contents && v.getVisible());
    // What the page's note sends when its answer's line is clicked (page-preload.cjs: CHANNELS.open): main opens the popup.
    const openPopup = async () => {
      page.ipc.emit('engelbart-page:open', { sender: page, senderFrame: page.mainFrame }, { id: markId, askId });
      const card = await until(() => { const c = cardOf(); return c && shown(c) ? c : null; }, 'the popup, shown over the page');
      card.setBackgroundThrottling(false);
      await until(() => js(card, '!!document.querySelector("[data-thread] [data-ask-body] a[data-cite]")'), 'the answer in the popup, with its citations');
      await pause(300);
      return card;
    };
    await shot(await openPopup().then((c) => c), '1-popup');
    const inPopup = [
      ['a citation\'s circle', '[data-thread] [data-ask-body] a[data-cite][data-n="1"]', '/source.html'],
      ['a number in its Sources', '[data-thread] [data-cite-sources] a[data-cite-source="2"]', '/second.html'],
      ['a source\'s name in its Sources', '[data-thread] [data-cite-sources] [data-cite-row="1"] a[data-cite-name]', '/source.html'],
      ['a plain link', '[data-thread] [data-ask-body] a[data-link]:not([data-cite])', '/plain.html'],
    ];
    const failures = [];
    for (const [what, selector, part] of inPopup) {
      await backToPage();
      const card = await openPopup();
      navigations.length = 0;
      const at = await until(() => spot(card, selector), `${what} in the popup`);
      // the harness's own check: the press lands on that link (what the popup then does with it is the test)
      await js(card, `window.__clicked=null;document.addEventListener('click',(e)=>{const a=e.target.closest&&e.target.closest('a[href]');window.__clicked=a?a.getAttribute('href'):'(no link)'},{capture:true,once:true});true`);
      card.focus();
      await click(card, at);
      const landed = await js(card, 'window.__clicked');
      assert.ok(landed && landed.includes(part), `the press landed on ${what} (${landed})`);
      const went = await until(() => opened(part), `${what} opened`, 60).catch(() => false);
      const stayed = !card.isDestroyed() && card.getURL().includes('box-card.html');
      const tabs = await js(wc, 'document.querySelectorAll("[data-stage-tab]").length');
      console.log(`${went ? 'PASS' : 'FAIL'} the popup: ${what} ${went ? `opened ${navigations.find((u) => u.includes(part))}` : 'opened nothing'}; Stage tabs: ${tabs}; the popup still up: ${shown(card)}`);
      if (!went) failures.push(`popup: ${what}`);
      assert.equal(stayed, true, 'the popup\'s page is never taken anywhere');
      if (went) {
        assert.equal(tabs, 2, 'in a tab of its own, the page and its notes kept in theirs');
        assert.equal(shown(card), false, 'the popup goes with its page out of sight');
      }
    }
    await shot(wc, '2-after-popup-clicks');

    /* ------------------------------------------------ 2. Continue in note, and the links there */
    await backToPage();
    const card = await openPopup();
    await js(card, 'document.querySelector(\'[data-thread] [data-act="continue"]\').click()');
    const ED = 'main [data-editor]';
    await until(() => js(wc, `document.querySelectorAll(${JSON.stringify(`${ED} a[data-cite]`)}).length>=2`), 'the exchange in the note, its citations drawn')
      .catch(async (error) => { console.log('the note:', JSON.stringify(await js(wc, `[...document.querySelectorAll(${JSON.stringify(`${ED} [data-line]`)})].map((d)=>d.dataset.raw)`))); await shot(wc, 'fail-continue'); throw error; });
    await pause(300);
    await shot(wc, '3-continued-in-note');
    assert.equal(await js(wc, `(document.querySelector(${JSON.stringify(`${ED} [data-cite-sources] [data-cite-row="1"] a[data-cite-name]`)})||{}).textContent`), 'Design Principles Behind Smalltalk', 'a source the library holds is named as it is there');
    const inNote = [
      ['a citation\'s circle', `${ED} a[data-cite][data-n="1"]`, '/source.html'],
      ['a number in its Sources', `${ED} [data-cite-sources] a[data-cite-source="2"]`, '/second.html'],
      ['a source\'s name in its Sources', `${ED} [data-cite-sources] [data-cite-row="1"] a[data-cite-name]`, '/source.html'],
      ['a plain link', `${ED} a[data-link]:not([data-cite]):not([data-cite-source]):not([data-cite-name])`, '/plain.html'],
    ];
    for (const [what, selector, part] of inNote) {
      await backToPage();
      navigations.length = 0;
      wc.focus();
      const at = await until(() => spot(wc, selector), `${what} in the note`);
      await click(wc, at);
      const went = await until(() => opened(part), `${what} opened`, 60).catch(() => false);
      console.log(`${went ? 'PASS' : 'FAIL'} the note: ${what} ${went ? `opened ${navigations.find((u) => u.includes(part))}` : 'opened nothing'}`);
      if (!went) failures.push(`note: ${what}`);
    }

    /* ------------------------------------------------ 3. a pdf's note: its popup's links */
    await backToPage();
    const pdfFile = path.join(root, 'paper.pdf');
    fs.copyFileSync(path.join(__dirname, '../fixtures/hypocompass.pdf'), pdfFile);
    const pdfMark = { id: 'm-pdf-note', rects: [{ x: 0.12, y: 0.24, w: 0.3, h: 0.02 }], side: 'right', y: 0.24, note: '@bart find this', text: 'a passage of the paper', pos: null, asks: [{ id: 'pdf-ask-1', question: 'find this', answer: ANSWER, meta: { foot: 'Chat · Sonnet · high · 24 s' }, at: new Date().toISOString() }] };
    assert.ok(await api(`writePageAnnotations(${JSON.stringify(pdfFile)}, ${JSON.stringify({ 1: [pdfMark] })})`), 'the pdf\'s ink is written');
    await js(wc, `window.dispatchEvent(new CustomEvent('engelbart:open-on-stage',{cancelable:true,detail:{url:${JSON.stringify(pdfFile)}}}))`);
    const LINE = '[data-pdf] [data-thread="m-pdf-note"]';
    await until(() => spot(wc, LINE), 'the pdf note\'s answer line', 400);
    const inPdf = [
      ['a citation\'s circle', '[data-thread-card] a[data-cite][data-n="1"]', '/source.html'],
      ['a number in its Sources', '[data-thread-card] [data-cite-sources] a[data-cite-source="2"], [data-thread-card] a[data-cite-source="2"]', '/second.html'],
      ['a plain link', '[data-thread-card] a[data-link]:not([data-cite]):not([data-cite-source]):not([data-cite-name])', '/plain.html'],
    ];
    const pdfTab = await js(wc, '[...document.querySelectorAll("[data-stage-tab]")].at(-1).dataset.stageTab');
    for (const [what, selector, part] of inPdf) {
      await js(wc, `(()=>{for(const b of document.querySelectorAll('[data-stage-tab-close]'))if(b.dataset.stageTabClose!==${JSON.stringify(pdfTab)}&&b.dataset.stageTabClose!==${JSON.stringify(pageTab)})b.click();const t=document.querySelector('[data-stage-tab=${JSON.stringify(pdfTab)}]');if(t)t.click();return true})()`);
      await pause(300);
      wc.focus();
      await click(wc, await until(() => spot(wc, LINE), 'the pdf note\'s answer line'));
      await until(() => spot(wc, selector), `${what} in the pdf's popup`);
      await pause(200);
      navigations.length = 0;
      await click(wc, await spot(wc, selector));
      const went = await until(() => opened(part), `${what} opened`, 60).catch(() => false);
      console.log(`${went ? 'PASS' : 'FAIL'} the pdf's popup: ${what} ${went ? `opened ${navigations.find((u) => u.includes(part))}` : 'opened nothing'}`);
      if (!went) failures.push(`pdf popup: ${what}`);
    }
    await shot(wc, '4-pdf');

    assert.deepEqual(failures, [], 'every link of an annotation\'s answer opens');
    console.log('ALL PASS');
    server.close();
    app.exit(0);
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    server.close();
    app.exit(1);
  }
});
