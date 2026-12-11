'use strict';

// What the capture bar does (2026-11-17), each as the bar's window asks for it (./ipc.cjs):
//
//   remember   what was typed goes into today's daily note (store/daily.cjs) or the project picked, under a heading that
//              says when (UTC), with what was in front when it was written: the page, the app, the text selected there.
//   ask        the question is written the same way as an `@chat` line and Chat answers it (Sonnet at high, or Codex's
//              counterpart), with no window: the bar shows the answer as it comes, and the answer is put under the
//              question in the note. Hudson, 2026-11-18, of the first build, which brought Engelbart forward on the
//              note and asked there: "it shouldnt open if it is just a quick question". It is asked of no project
//              (2026-11-21, of the build that asked it from the project the window last showed: "I don't want it to
//              carry the last project. I think questions should be able to search the entire library"): Chat is given
//              the whole library and today's note (bart/context.cjs buildLibraryContext).
//   search     what the library holds on the words of a question, for the rows under the bar.
//   open       a row found, opened in Engelbart: a note as a tab, anything else on the Stage.
//   savePage   ⌘S: the page or pdf in front goes to the library with the text selected in it, and is mentioned from
//              today's note or filed in the project picked.
//   shot       ⌘K: a picture of the whole window in front, given to the bar, which holds it with what is being typed
//              (2026-11-23, Hudson: "cmd + k doesnt just add the screenshot to the message im typing it like just saved
//              screenshot and doesnt let me finsih my message"). Until then ⌘K wrote its own entry and closed the bar.
//   pictures   what the bar holds when it sends (⌘K's, and images pasted into it): each kept as an image of the library
//              and shown in the entry under what was typed; a question carries them to Chat as a pasted image is.
//   openToday  "Today's note" under the bar: today's daily note, made if need be, opened in Engelbart (2026-11-22).
//   openLink   a citation or a link in an answer, opened in Engelbart as the same one in a document is: a paper, a page
//              or a file on the Stage at the passage quoted, a project's document or note beside the document.
//
// Hudson (the workspace "Quick Capture", 2026-11-16): "If I save to today's note it isn't a project, but if I save to
// another existing project obviously it is for that"; "When I ask a question is should basically like just call Bart
// sonnet high or the equivalent for GPT. if remember it should just remember it. when i save something to be remembered
// it should like note what i was looking at at that time".
//
// Everything a document says is changed through `changeDoc` (ipc.cjs): in the document's turn and told to the windows
// that have it open, as a save from another window is.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { dailyTime, ensureDaily, isDaily } = require('../store/daily.cjs');
const { bodyOf, agentOf, firstLink, mentionNames } = require('../../shared/capture-text.cjs');
const { letGo } = require('../../shared/project-holds.cjs');
const { splitTarget } = require('../../shared/passage-link.cjs');
const { addressKey } = require('../../shared/address-key.cjs');
const { failureLines, REPLY_PREFIX } = require('../bart/reply.cjs');
const { fallbackTitle } = require('../bart/name-chat.cjs');
const { windowsOf, shotTarget } = require('./shot.cjs');
const { withFollowUp, withoutLastAnswer } = require('./thread.cjs');

const MAX_TEXT = 20000;
const MAX_QUOTE = 5000; // as a web highlight's (browser/page-preload.cjs MAX_EXACT)
const MAX_HITS = 5;
const MAX_PREVIEW = 24000;
const MAX_SHOT_BYTES = 20 * 1024 * 1024; // as a pasted image's (store/projects.cjs)
const MAX_PICTURES = 6;
const PICTURE_TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }); // store/projects.cjs IMAGE_TYPES
const INLINE_LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

const two = (n) => String(n).padStart(2, '0');
const isoDay = (date) => `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
const oneLine = (text) => String(text || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
// A name inside `[…]`: the brackets and line breaks a mention or a link cannot hold are taken out.
const bracketed = (text) => oneLine(text).replace(/[[\]]/g, '').slice(0, 200);
const isHttp = (value) => /^https?:\/\//i.test(String(value || ''));
const isPdfAddress = (value) => /\.pdf(?:$|[?#])/i.test(String(value || ''));


/**
 * What is in front, as the bar and an entry say it. `front`: the helper's answer (./keys.cjs); `own`: Engelbart's own
 * window when it is the app in front ({ title, where, workspaceId, projectId }).
 * → { kind: 'page' | 'pdf' | 'file' | 'engelbart' | 'app' | '', app, title, where, url, file, selection, noun }
 * `noun`: what ⌘S would save ('page', 'PDF'), '' when there is nothing it could. Engelbart's own (`own`: with `noteId`
 * for a note in front, `stage` { kind, title, input, rowId } for what the Stage shows, `selection` and `selectionIn`
 * 'stage' | 'doc') says its Stage's item as `url` or `file` and `stage` { title, rowId }. `window`, when the helper knows it:
 * the window server's number for the window in front (what ⌘K takes a picture of).
 */
function describeFront(front, own = null) {
  const said = describeApp(front, own), number = front && Number.isInteger(front.window) && front.window > 0 ? front.window : 0;
  // ⌘K's picture (./shot.cjs): the app in front's first window, and every app's windows on screen with where they are
  const windows = windowsOf(front && front.windows), pid = front && Number.isInteger(front.pid) ? front.pid : 0;
  return { ...said, ...(number ? { window: number } : {}), ...(windows.length ? { windows, pid } : {}) };
}
function describeApp(front, own) {
  const app = oneLine(front && front.app), selection = String((front && front.selection) || '').trim().slice(0, MAX_QUOTE);
  if (own) {
    // What the Stage shows is what ⌘S saves from Engelbart itself, as a browser's page is from a browser.
    const stage = own.stage && typeof own.stage === 'object' && own.stage.input ? own.stage : null;
    const input = stage ? String(stage.input) : '', url = isHttp(input) ? input : '', file = !url && path.isAbsolute(input) ? input : '';
    const pdf = !!stage && (stage.kind === 'pdf' || isPdfAddress(input));
    const picked = String(own.selection || '').trim().slice(0, MAX_QUOTE);
    return {
      kind: 'engelbart', app: 'Engelbart', title: own.title || '', where: own.where || 'Engelbart', url, file, selection: picked, noun: url || file ? (pdf ? 'PDF' : 'page') : '',
      workspaceId: own.workspaceId || null, projectId: own.projectId || null,
      ...(own.noteId ? { noteId: own.noteId } : {}),
      ...(url || file ? { stage: { title: oneLine(stage.title) || path.basename(input), rowId: stage.rowId || null } } : {}),
      ...(picked ? { selectionIn: own.selectionIn === 'stage' && (url || file) ? 'stage' : 'doc' } : {}),
    };
  }
  if (!front || !app) return { kind: '', app: '', title: '', where: '', url: '', file: '', selection: '', noun: '' };
  const title = oneLine(front.title), url = isHttp(front.url) ? String(front.url) : '';
  if (url) {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { host = ''; }
    const pdf = isPdfAddress(url) || /\.pdf$/i.test(title);
    // A browser's window is titled "Page - Browser": the page's own name is what comes before the last dash.
    const named = title.replace(/\s[-–—]\s(?:Google Chrome|Chrome|Safari|Arc|Brave|Microsoft Edge|Firefox|Dia|Chromium)(?:\s[-–—].*)?$/i, '') || host;
    return { kind: pdf ? 'pdf' : 'page', app, title: named, where: host, url, file: '', selection, noun: pdf ? 'PDF' : 'page' };
  }
  let file = '';
  if (/^file:\/\//i.test(String(front.document || ''))) { try { file = decodeURIComponent(new URL(front.document).pathname); } catch { file = ''; } }
  if (file && /\.pdf$/i.test(file)) return { kind: 'pdf', app, title: title || path.basename(file), where: app, url: '', file, selection, noun: 'PDF' };
  return { kind: 'app', app, title, where: app, url: '', file: file || '', selection, noun: '' };
}

/** What Engelbart's Stage showed when an entry was written there: "On the Stage: @[Name](lib:id)", "On the Stage: [Title](url)", a file by its name. '' for none. */
function stageLine(at) {
  if (!at || at.kind !== 'engelbart' || !at.stage) return '';
  const title = bracketed(at.stage.title || at.url || at.file);
  return at.stage.rowId ? `On the Stage: @[${title}](lib:${at.stage.rowId})` : at.url ? `On the Stage: [${title}](${at.url})` : `On the Stage: ${title}`;
}

/** The line of an entry that says where it was written: "From [Title](url)", "From @[Workspace](ws:id)", "From @[Note](lib:id)", "From App: Title". */
function fromLine(at) {
  if (!at || !at.kind) return '';
  if (at.kind === 'engelbart') return at.noteId && at.title ? `From @[${bracketed(at.title)}](lib:${at.noteId})` : at.workspaceId && at.title ? `From @[${bracketed(at.title)}](ws:${at.workspaceId})` : at.title ? `From Engelbart: ${oneLine(at.title)}` : '';
  if (at.url) return `From [${bracketed(at.title || at.where || at.url)}](${at.url})`;
  return at.title && at.title !== at.app ? `From ${at.app}: ${oneLine(at.title)}` : `From ${at.app}`;
}
const quoteLines = (text) => String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => `> ${line}`);

/**
 * An entry's lines: its heading (when, UTC; with the date in a project's document, whose name does not say the day),
 * then `saved` (a row ⌘S saved, mentioned), what was typed, `pictures` (image rows, shown), where it was written and what was selected there.
 */
/** An image row as a document shows it: as a pasted image is written (store/projects.cjs saveImage). */
const pictureToken = (row) => `![${bracketed(row.name)}](img:${row.id})`;
function entryLines({ at = new Date(), withDate = false, text = '', front = null, saved = null, pictures = [], question = '', title = '', word = 'chat' } = {}) {
  const lines = [`## ${withDate ? `${isoDay(at)} ` : ''}${dailyTime(at)}`];
  if (saved) lines.push(`Saved @[${bracketed(saved.name)}](lib:${saved.id})`);
  for (const line of String(text || '').slice(0, MAX_TEXT).split(/\r?\n/)) if (line.trim() || lines.length > 1) lines.push(line.replace(/\s+$/, ''));
  while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
  for (const picture of pictures || []) lines.push(pictureToken(picture));
  // Written in Engelbart: the document in front, then what the Stage showed, the text selected under the one it was
  // selected in (the combination is what is kept). What ⌘S saved is the Stage's item itself, so it is not said twice,
  // and text selected in it goes under it.
  const from = saved && !(front && front.kind === 'engelbart') ? '' : fromLine(front);
  const stage = saved ? '' : stageLine(front);
  const quote = front && front.selection ? quoteLines(front.selection) : [], onStage = quote.length > 0 && front.selectionIn === 'stage';
  if (saved && onStage) lines.push(...quote);
  if (from) lines.push(from);
  if (!onStage) lines.push(...quote);
  if (stage) lines.push(stage);
  if (!saved && onStage) lines.push(...quote);
  if (question && title) lines.push(title);
  if (question) lines.push(`@${word} ${oneLine(question)}`);
  return lines;
}
/** `text` with `lines` after it, a blank line between them and what was there. */
function appended(text, lines) {
  const before = String(text || '').replace(/\s+$/, '');
  return `${before ? `${before}\n\n` : ''}${lines.join('\n')}\n`;
}

/** A conversation's title line as the editor writes it (src/renderer/model/doc.js titleLine): Chat's, asked at `at`. */
const titleLine = (title, at, word = 'chat') => `bart# [${word} ${at.toISOString()}] ${oneLine(title)}`;
// The word a document's line names each agent by (src/renderer/model/doc.js): Chat is `@chat`.
const AGENT_WORD = { bart: 'chat', discover: 'discover', create: 'create', brainstorm: 'brainstorm' };
// A question's words without its flags (`--opus`, `--max`, `--deep`), for its title and for what the library is searched for.
const withoutFlags = (text) => String(text || '').replace(/(^|\s)--[\w-]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
const UNANSWERED_NEXT = /^bart[+~]?> ?/;
// A title line folded (doc.js TITLE_RE: `bart#+ `). The editor folds a finished conversation it did not ask when the
// note is opened, and saves that 400 ms later; a capture arriving in between met "Saved in another window while you
// were editing" (scripts/smoke-capture.cjs, 2026-11-18). Written folded, opening the note changes nothing.
const foldedTitle = (line) => String(line).replace(/^bart# /, 'bart#+ ');
/**
 * `text` with an answer's `lines` under the question it answers: the last line that is `asked` with no answer under it
 * yet. `named`: the conversation's title once a model has named it, put in place of `title` (the line above the
 * question) while that is still what the bar wrote; either way that line is left folded. A question no longer there
 * (the person took it out while it ran) is written again at the end, with its answer.
 */
function answered(text, { title = '', asked, lines, named = '' }) {
  const all = String(text || '').replace(/\n$/, '').split('\n');
  let at = -1;
  for (let i = all.length - 1; i >= 0; i -= 1) if (all[i] === asked && !UNANSWERED_NEXT.test(all[i + 1] || '')) { at = i; break; }
  if (at < 0) return appended(text, [...(named || title ? [foldedTitle(named || title)] : []), asked, ...lines]);
  if (title && all[at - 1] === title) all[at - 1] = foldedTitle(named || title);
  all.splice(at + 1, 0, ...lines);
  return `${all.join('\n')}\n`;
}
/** An answer's lines as the bar shows them: without the document's prefix, its foot ("Chat · Sonnet · high · 9 s") apart. */
function shownAnswer(lines, meta) {
  const body = (lines || []).map((line) => (line.startsWith(REPLY_PREFIX) ? line.slice(REPLY_PREFIX.length) : line.replace(/^bart>$/, '')));
  let foot = '';
  if (meta && body.length && /^\*.+\*$/.test(body[body.length - 1])) { foot = body.pop().slice(1, -1); while (body.length && !body[body.length - 1].trim()) body.pop(); }
  return { body, foot };
}

// Words that say nothing about what a question is on: left out of what the library is searched for.
const STOP = new Set('a an and are as at be but by can could did do does for from had has have how i if in into is it its me my of on or our should so that the their them then there these they this to was we were what when where which who why will with would you your about any all some more most not no than too very just also been being am im ive dont didnt write wrote written say said says know think find found show tell'.split(' '));
/** The words of a question worth searching for, longest first, at most six. */
function keywords(question) {
  const words = oneLine(mentionNames(bodyOf(question))).toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter((w) => w.length > 1 && !STOP.has(w.replace(/'/g, '')));
  return [...new Set(words)].slice(0, 6);
}

// A stretch of a note as a row's second line: without the marks of its lines (headings, quotes, a chat's prefixes).
const plainSnippet = (text) => oneLine(text).replace(/(^|\s)(?:#{1,3}|>|bart[+~]?>|bart#\+?(?: \[[^\]]*\])?)(?=\s|$)/g, '$1').replace(/@\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 220);
const KIND = (row) => {
  const tags = Array.isArray(row.tags) ? row.tags : [];
  if (tags.includes('note')) return { type: 'Note', icon: 'note' };
  if (tags.includes('paper')) return { type: 'Paper', icon: 'paper' };
  if (tags.includes('git')) return { type: 'Repo', icon: 'folder' };
  if (row.type === 'website' || row.type === 'html') return { type: 'Website', icon: 'globe' };
  if (row.type === 'pdf') return { type: 'PDF', icon: 'paper' };
  if (row.type === 'md') return { type: 'Markdown', icon: 'note' };
  if (row.type === 'folder') return { type: 'Folder', icon: 'folder' };
  if (row.type === 'image') return { type: 'Image', icon: 'file' };
  return { type: String(row.type || '').toUpperCase(), icon: 'file' };
};
// A note, or an md of the library's own: what a preview can show ("a note or md or something that isnt a webpage or pdf").
const previews = (row) => row.type === 'md' && !!row.path;

/**
 * `context()`: the store's context. `changeDoc`, `addLink`, `describeLink`: ipc.cjs's. `reveal(target)`: brings a window
 * forward on a place (index.cjs revealPlace). `placeNow()`: the project the window used last shows, or null (where a
 * row opened from the bar is shown; a question is asked of none).
 * `announce(channel, payload)`: to every window. `shoot(windowNumber)`: a picture of that window → its png bytes
 * (index.cjs: macOS's screencapture).
 */
function createCapture({ context, projects, library, search, folders = null, zotero = null, changeDoc, addLink, describeLink = async () => null, reveal, placeNow = () => null, announce = () => {}, bart = () => null, nameChat = () => null, importHighlights = null, shoot = null, savedPage = () => {}, markOwn = async () => false, now = () => new Date(), newId = randomUUID, log = () => {} }) {
  /** Where an entry goes: today's note, or the document of the project (or the project in it) picked. */
  async function destination(ctx, dest, at) {
    if (dest && typeof dest === 'object' && dest.projectId) {
      const project = projects.findProject(ctx, dest.projectId);
      if (dest.workspaceId) {
        const { workspace } = projects.findWorkspace(ctx, dest.projectId, dest.workspaceId);
        return { projectId: project.id, workspaceId: workspace.id, ref: { kind: 'workspace', workspaceId: workspace.id }, name: workspace.name, withDate: true, daily: null };
      }
      return { projectId: project.id, workspaceId: null, ref: { kind: 'project' }, name: project.name, withDate: true, daily: null };
    }
    const { row, made } = await ensureDaily(ctx, at);
    if (made) announce('engelbart:library-changed', {});
    return { projectId: null, workspaceId: null, ref: { kind: 'note', id: row.id }, name: row.name, withDate: false, daily: row };
  }
  async function write(ctx, to, lines) {
    const out = await changeDoc(to.projectId, to.ref, (text) => appended(text, lines));
    if (to.projectId) announce('engelbart:project-changed', { projectId: to.projectId });
    return out;
  }
  // The project a note of no project is shown in: the one the window used last shows, else the one edited last.
  async function someProject(ctx) {
    const here = placeNow();
    if (here && here.projectId) { try { return projects.findProject(ctx, here.projectId).id; } catch { /* gone */ } }
    const first = (await projects.listProjects(ctx))[0];
    return first ? first.id : null;
  }

  /**
   * What the bar held when it sent (`pictures`: [{ name, mime, bytes }]), each kept as an image of the library: the
   * project's own when one is picked, as a pasted one is; else beside the daily notes. → the rows
   */
  async function keepPictures(ctx, to, pictures) {
    const list = Array.isArray(pictures) ? pictures.slice(0, MAX_PICTURES) : [], rows = [];
    for (const picture of list) {
      const mime = String((picture && picture.mime) || ''), extension = PICTURE_TYPES[mime];
      if (!extension) throw new Error('Only png, jpeg, gif and webp images can be attached.');
      const bytes = Buffer.isBuffer(picture.bytes) ? picture.bytes : Buffer.from(picture.bytes || []);
      if (!bytes.length || bytes.length > MAX_SHOT_BYTES) throw new Error('The picture is empty or larger than 20 MB.');
      const name = bracketed(picture.name || 'Attachment').slice(0, 120) || 'Attachment';
      if (to.projectId) rows.push(await projects.saveImage(ctx, to.projectId, { bytes, mime, name }));
      else {
        const id = newId(), dir = path.join(ctx.dataRoot, 'assets', 'images'), file = path.join(dir, `${id}.${extension}`);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, bytes, { mode: 0o600 });
        rows.push(await ctx.libraryDb.insert({ id, name, type: 'image', path: file, project_id: null, source: 'engelbart', category: 'image' }));
      }
    }
    if (rows.length) announce('engelbart:library-changed', {});
    return rows;
  }

  /** What was typed, kept, with the pictures the bar held (alone, when nothing was typed). → { name, daily, sub } */
  async function remember({ text, dest = null, front = null, pictures = [] } = {}) {
    const body = bodyOf(text), held = Array.isArray(pictures) ? pictures : [];
    if (!body && !held.length) throw new Error('There is nothing to remember.');
    const ctx = await context(), at = now(), to = await destination(ctx, dest, at);
    await write(ctx, to, entryLines({ at, withDate: to.withDate, text: body, front, pictures: await keepPictures(ctx, to, held) }));
    // A link typed is saved to the library as well, as the bar's card says; the entry is not kept waiting on it.
    const link = firstLink(body);
    if (link) void addLink(link).then(async ({ row }) => { if (to.projectId && row) { await projects.addToProject(ctx, to.projectId, [row.id], { workspaceId: to.workspaceId }); announce('engelbart:project-changed', { projectId: to.projectId }); } }).catch((error) => log(`capture link: ${error.message}`));
    return { name: to.name, daily: !!to.daily, noteId: to.daily ? to.daily.id : null, projectId: to.projectId, workspaceId: to.workspaceId };
  }

  const pause = (ms) => new Promise((resolve) => { const timer = setTimeout(() => resolve(null), ms); if (timer.unref) timer.unref(); });

  /**
   * A question, written into today's note and answered there by Chat, with no window. `onProgress`: what the run is
   * doing and the answer as it comes (bart/activity.cjs createFeed: { step, name, effort }, { activity }, { lines }).
   * → { askId, name, noteId, done }; `done` settles when the answer is in the note:
   * { body, foot, names, failed, stopped } (never rejects). `names`: what the library calls each source the answer
   * cites or links to, by its address as the answer writes it (the bar's Sources).
   */
  async function ask({ text, front = null, pictures = [], choice = null, onProgress = () => {} } = {}) {
    const addressed = agentOf(text), agent = addressed.agent || 'bart', word = AGENT_WORD[agent], words = oneLine(addressed.rest), plain = withoutFlags(words);
    if (!words) throw new Error(agent === 'create' ? 'There is nothing to make.' : 'There is no question to ask.');
    const chat = bart();
    if (!chat) throw new Error('Engelbart is still starting. Ask again in a moment.');
    const ctx = await context(), at = now();
    // Chat is asked of no project. Discover, Create and Brainstorm work in one (bart/ask.cjs), as the same line typed
    // into today's note would: the project and the project in it that the window used last shows.
    const within = agent === 'bart' ? null : await workPlace(ctx);
    const to = await destination(ctx, null, at);
    // The pictures the bar held go in the question's own line, as an image pasted into a question is: Chat is sent each
    // as the path of its file (bart/ask.cjs withImagePaths).
    const question = [words, ...(await keepPictures(ctx, to, pictures)).map(pictureToken)].join(' ');
    const askId = `capture-${newId()}`, title = titleLine(fallbackTitle(plain || words), at, word), asked = `@${word} ${question}`;
    // The question first, with what was in front when it was asked: Chat reads the note, so it sees both.
    await write(ctx, to, entryLines({ at, front, question, title, word }));
    // Named as a conversation started in a document is (bart/name-chat.cjs), alongside its answer.
    const namer = nameChat();
    const naming = namer ? Promise.resolve().then(() => namer({ text: plain || words, provider: null })).catch(() => null) : Promise.resolve(null);
    const done = answering(ctx, { chat, askId, ref: to.ref, question, plain, asked, title, naming, at, word, within, agent, choice: agent === 'bart' ? choice : null, onProgress });
    return { askId, name: to.name, noteId: to.daily.id, done, agent, projectId: within ? within.projectId : null, workspaceId: within ? within.workspaceId : null, ref: to.ref, at: at.toISOString(), title, question: words };
  }
  /**
   * The run of a question already written into a note, and its answer put under it there (`asked`, its line). Settles
   * { body, foot, names, failed, stopped } (never rejects). `turns`: the conversation's earlier turns as the note holds
   * them (a reply typed into the bar under an answer); `naming`: the title a model is giving it, put in place of `title`.
   */
  // `choice`: the model and effort picked in the bar's selector ({ model, effort }, 2026-12-11), Chat's alone; else its flags and start.
  function answering(ctx, { chat, askId, ref, question, plain, turns = [], asked, title = '', naming = Promise.resolve(null), at, word = 'chat', within = null, agent = 'bart', choice = null, onProgress = () => {} }) {
    return (async () => {
      let lines = [], meta = null, failed = false, stopped = false;
      try {
        // No project: the whole library, the items the question's words are found in first should its list be cut.
        // An agent named works as it does from a document's line, on the levels a document's does; its flags are in `question`.
        const found = within ? null : await ranked(ctx, keywords(plain)).then((hits) => hits.map(({ hit }) => hit.id)).catch(() => []);
        const out = within
          ? await chat.ask(ctx, within.projectId, { askId, ref, workspaceId: within.workspaceId, text: question, turns, choice: null, agent }, { onProgress })
          : await chat.ask(ctx, null, { askId, ref, workspaceId: null, text: question, turns, choice: choice || null, agent: 'bart', fixedStart: true, found }, { onProgress });
        lines = out.lines || []; meta = out.meta || null;
      } catch (error) {
        if (error && error.kind === 'stopped') stopped = true;
        else { failed = true; lines = failureLines(error && error.message); log(`capture ask: ${error && error.message}`); }
      }
      if (!stopped) {
        const name = await Promise.race([naming, pause(1500)]);
        const named = name && name.named && name.title ? titleLine(name.title, at, word) : '';
        try { await changeDoc(null, ref, (held) => answered(held, { title, asked, lines, named })); } catch (error) { log(`capture answer: ${error && error.message}`); }
      }
      const shown = shownAnswer(lines, meta);
      return { ...shown, names: await sourceNames(ctx, shown.body).catch(() => ({})), failed, stopped };
    })();
  }
  /**
   * A reply typed into the bar under an answer (2026-11-30, Hudson: "i should be able to respond to cmd cmd questions"):
   * the next turn of the conversation the bar started, Chat's (`thread`: { at, ref, noteId, title, turns }, what the bar's
   * first question returned, with the turns it has shown). Its `@chat` line goes right under the conversation's last
   * answer in the note (./thread.cjs), Chat is given the turns before it as the note holds them (and so resumes the
   * session it kept, bart/ask.cjs threadKey), and its answer goes under it. → as ask's, { askId, noteId, done, … }.
   */
  async function followUp({ thread, text, pictures = [], choice = null, onProgress = () => {} } = {}) {
    if (!thread || !thread.ref || !thread.at) throw new Error('That conversation is gone. Ask again.');
    const words = oneLine(agentOf(text).rest), plain = withoutFlags(words);
    if (!words) throw new Error('There is no question to ask.');
    const chat = bart();
    if (!chat) throw new Error('Engelbart is still starting. Ask again in a moment.');
    const ctx = await context(), at = new Date(thread.at);
    const question = [words, ...(await keepPictures(ctx, { projectId: null }, pictures)).map(pictureToken)].join(' ');
    const askId = `capture-${newId()}`, asked = `@chat ${question}`;
    let turns = [];
    await changeDoc(null, thread.ref, (held) => {
      const out = withFollowUp(held, { at: thread.at, asked, title: thread.title, remembered: thread.turns || [] });
      turns = out.turns;
      return out.text;
    });
    const done = answering(ctx, { chat, askId, ref: thread.ref, question, plain, turns, asked, title: thread.title || '', at, choice, onProgress });
    return { askId, name: thread.name || '', noteId: thread.noteId || null, done, agent: 'bart', projectId: null, workspaceId: null, ref: thread.ref, question: words };
  }
  /**
   * The last answer of a conversation the bar started, asked again on another model (2026-12-11, Hudson: "It should also
   * be able to escalate to a harder model, just like a Bart chat"): as Regenerate under an answer in a document, its
   * answer leaves today's note, its question stays where it is and is asked again with `choice` ({ model, effort }), the
   * turns before it given as before. → as ask's, { askId, noteId, done, question, … }.
   */
  async function regenerate({ thread, choice = null, onProgress = () => {} } = {}) {
    if (!thread || !thread.ref || !thread.at) throw new Error('That conversation is gone. Ask again.');
    const chat = bart();
    if (!chat) throw new Error('Engelbart is still starting. Ask again in a moment.');
    const ctx = await context(), at = new Date(thread.at);
    let taken = null;
    await changeDoc(null, thread.ref, (held) => { taken = withoutLastAnswer(held, thread.at); return taken ? taken.text : held; });
    if (!taken) throw new Error('That answer is not in today\'s note any more, or is still coming.');
    const askId = `capture-${newId()}`, question = taken.question, plain = withoutFlags(question);
    const done = answering(ctx, { chat, askId, ref: thread.ref, question, plain, turns: taken.turns, asked: taken.asked, at, choice, onProgress });
    return { askId, name: thread.name || '', noteId: thread.noteId || null, done, agent: 'bart', projectId: null, workspaceId: null, ref: thread.ref, question };
  }
  // Where an agent that works in a project works when it is asked from the bar: the project and the project in it that the
  // window used last shows, else the project edited last and the first in it.
  async function workPlace(ctx) {
    const firstIn = async (projectId) => { try { const top = projects.projectWorkspaces(ctx, projectId)[0]; return top ? top.id : null; } catch { return null; } };
    const here = placeNow();
    if (here && here.projectId) {
      try {
        projects.findProject(ctx, here.projectId);
        let workspaceId = null;
        if (here.workspaceId) { try { workspaceId = projects.findWorkspace(ctx, here.projectId, here.workspaceId).workspace.id; } catch { workspaceId = null; } }
        workspaceId = workspaceId || await firstIn(here.projectId);
        if (workspaceId) return { projectId: here.projectId, workspaceId };
      } catch { /* gone: the one edited last */ }
    }
    for (const project of await projects.listProjects(ctx)) { const workspaceId = await firstIn(project.id); if (workspaceId) return { projectId: project.id, workspaceId }; }
    throw new Error('Discover, Create and Brainstorm work in a project. Open one in Engelbart first.');
  }
  /** Stops a question the bar asked. */
  const stopAsk = (askId) => { const chat = bart(); return !!(chat && chat.stop(String(askId))); };

  /** The library's items `words` are found in, best first → [{ hit, score }] (search's hits). */
  async function ranked(ctx, words) {
    if (!words.length) return [];
    const scored = new Map(); // id → { hit, score }
    const take = (found, weight) => { found.items.forEach((hit, i) => { const held = scored.get(hit.id); const score = weight - i / 1000; if (held) held.score += score; else scored.set(hit.id, { hit, score }); }); };
    // Every word typed, then each word alone: a question's words are seldom all in one thing.
    take(await search.searchLibrary(ctx, words.join(' '), { limit: 12 }), words.length * 2);
    if (scored.size < MAX_HITS && words.length > 1) for (const word of words.slice(0, 4)) take(await search.searchLibrary(ctx, word, { limit: 8 }), 1);
    return [...scored.values()].sort((a, b) => b.score - a.score);
  }

  /** What the library holds on a question's words. → { hits: [{ id, name, type, icon, snippet, words, peek }] } */
  async function find(query) {
    const words = keywords(query);
    if (!words.length) return { hits: [], words };
    const ctx = await context(), rows = new Map((await ctx.libraryDb.list()).map((row) => [row.id, row]));
    const hits = (await ranked(ctx, words)).map(({ hit }) => ({ hit, row: rows.get(hit.id) })).filter(({ row }) => row && row.type !== 'image').slice(0, MAX_HITS)
      .map(({ hit, row }) => ({ id: row.id, name: row.name, ...KIND(row), snippet: plainSnippet(hit.snippet && hit.snippet !== row.name ? hit.snippet : row.summary || row.url || ''), peek: previews(row) }));
    return { hits, words };
  }

  /** A note's or an md's text, for the preview beside its row. → { name, text } | null */
  async function preview(id) {
    const ctx = await context(), row = await ctx.libraryDb.get(String(id));
    if (!row || !previews(row)) return null;
    let text = '';
    try {
      const note = Array.isArray(row.tags) && row.tags.includes('note');
      text = note && (row.project_id || isDaily(row)) ? await projects.readDoc(ctx, row.project_id, { kind: 'note', id: row.id }) : fs.readFileSync(row.path, 'utf8');
    } catch { text = ''; }
    return { name: row.name, text: text.slice(0, MAX_PREVIEW) };
  }

  /** A row opened in Engelbart: a note as a tab, anything else on the Stage. */
  async function open(id) {
    const ctx = await context(), row = await ctx.libraryDb.get(String(id));
    if (!row) throw new Error('That is no longer in the library.');
    const note = Array.isArray(row.tags) && row.tags.includes('note');
    let projectId = row.project_id;
    if (projectId) { try { projects.findProject(ctx, projectId); } catch { projectId = null; } }
    if (!projectId) projectId = await someProject(ctx);
    if (!projectId) throw new Error('Make a project in Engelbart first.');
    reveal({ place: { projectId, ref: note ? { kind: 'note', id: row.id } : { kind: 'mark', rowId: row.id, id: row.id }, quote: '' }, flash: false });
    return { name: row.name };
  }
  /** Today's note, or the project a capture went to, shown in Engelbart (the saved line's "Open in Engelbart"). */
  async function openPlace({ rowId = null, noteId = null, projectId = null, workspaceId = null } = {}) {
    // What ⌘S saved is what "Open in Engelbart" shows, on the Stage (2026-11-22, Hudson: "hitting open in engelbart like
    // for a page should bassically open it in stage if it is a cmd + s thing"); until then it showed the note linking it.
    if (rowId) return open(rowId);
    if (noteId) return open(noteId);
    if (!projectId) return null;
    reveal({ place: { projectId, ref: workspaceId ? { kind: 'workspace', workspaceId } : null }, flash: false });
    return {};
  }

  /**
   * Today's daily note in Engelbart, made if it is not there yet (2026-11-22, Hudson: "There should be a button to go to
   * … today's note … It should just say today's note, maybe with an icon of a note or something, and then it should take
   * me there"): the note the bar's Today writes to, opened as a row found is. → { name }
   */
  async function openToday() {
    const ctx = await context(), { row, made } = await ensureDaily(ctx, now());
    if (made) announce('engelbart:library-changed', {});
    return open(row.id);
  }

  // The library's row at an address a citation or a link gives: a file by its path, a page by its address.
  const rowAt = (rows, address) => {
    const key = isHttp(address) ? addressKey(address) : null;
    return rows.find((row) => row.type !== 'image' && ((row.path && row.path === address) || (key && row.url && addressKey(row.url) === key))) || null;
  };
  /** What the library calls each source `lines` (an answer's) cite or link to → { address: name }. */
  async function sourceNames(ctx, lines) {
    const out = {};
    let rows = null;
    for (const m of (lines || []).join('\n').matchAll(INLINE_LINK_RE)) {
      const address = splitTarget(m[2]).address;
      if (!address || Object.prototype.hasOwnProperty.call(out, address)) continue;
      if (!rows) rows = await ctx.libraryDb.list();
      const row = rowAt(rows, address);
      if (row && row.name) out[address] = row.name;
    }
    return out;
  }
  /**
   * A citation or a link of an answer, opened in Engelbart (2026-11-22, Hudson: "if i click on a citation thing or
   * section, so on and so forth, it should open in styage"): the window on the source's project, else the one used
   * last, is brought forward and told the link, which it opens as it opens the same link in a document
   * (screens/Workspace.jsx openLink). → { name }
   */
  async function openLink(href) {
    const target = splitTarget(String(href || '')), address = String(target.address || '');
    if (!isHttp(address) && !path.isAbsolute(address)) throw new Error('That link cannot be opened.');
    const ctx = await context(), row = rowAt(await ctx.libraryDb.list(), address);
    let projectId = row ? row.project_id : null;
    if (projectId) { try { projects.findProject(ctx, projectId); } catch { projectId = null; } }
    // a project's own document, or a file in a project's folder
    if (!projectId && path.isAbsolute(address)) {
      const held = (await projects.listProjects(ctx)).map((project) => { try { return projects.findProject(ctx, project.id); } catch { return null; } }).find((project) => project && project.dir && address.startsWith(`${project.dir}${path.sep}`));
      if (held) projectId = held.id;
    }
    if (!projectId) projectId = await someProject(ctx);
    if (!projectId) throw new Error('Make a project in Engelbart first.');
    reveal({ place: { projectId, ref: { kind: 'link', href: String(href) } }, flash: false });
    return { name: row ? row.name : '' };
  }

  /**
   * ⌘K: a picture of the whole window in front, for the bar to hold with what is being typed. `front`: describeFront's
   * (its `window`). Nothing is kept until the bar sends. → { name, mime, bytes }
   */
  // `target`: what to take (./shot.cjs shotTarget, for the display the bar is on); without one, the app in front's first window.
  async function shot({ front, target = null } = {}) {
    const take = target || shotTarget(front, null);
    if (!shoot || !front || !take) throw new Error('There is no window in front to take a picture of.');
    const bytes = await shoot(take.rect ? { rect: take.rect } : take.window);
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Error('No picture came back. Allow Engelbart under Screen & System Audio Recording in System Settings, then press ⌘K again.');
    if (bytes.length > MAX_SHOT_BYTES) throw new Error('The picture is larger than 20 MB.');
    // named for the window in front's own title when it is the app in front's window, else for its app, or the screen
    const named = take.rect ? 'the screen' : take.window === front.window || take.own ? front.title || front.app || take.app : take.app || 'a window';
    return { name: bracketed(`Screenshot of ${named || 'a window'}`).slice(0, 120), mime: 'image/png', bytes };
  }

  /**
   * The highlights already made on a pdf, put with its row's ink (`importHighlights`, ./highlights.cjs: the ones saved
   * in the file, and the ones Google Scholar's reader keeps for it). Hudson: "I should be able to save a PDF to
   * Engelbart and it should save, and then any highlights that I do". Each has an id that says where it came from, so
   * saving the same pdf again adds only what is new. → how many were added. Never throws.
   */
  async function takeHighlights(ctx, row) {
    if (!importHighlights || !row || row.type !== 'pdf' || !row.path) return 0;
    try {
      const found = await importHighlights({ bytes: fs.readFileSync(row.path), log });
      const pages = Object.entries((found && found.marks) || {}).filter(([, list]) => Array.isArray(list) && list.length);
      if (!pages.length) return 0;
      const held = (await library.readAnnotations(ctx, row.id)) || {};
      let added = 0;
      for (const [page, list] of pages) {
        const have = Array.isArray(held[page]) ? held[page] : [], ids = new Set(have.map((mark) => mark && mark.id));
        const fresh = list.filter((mark) => mark && mark.id && !ids.has(mark.id));
        if (fresh.length) { held[page] = [...have, ...fresh]; added += fresh.length; }
      }
      if (added) await library.writeAnnotations(ctx, row.id, held);
      return added;
    } catch (error) { log(`capture highlights: ${error && error.message}`); return 0; }
  }

  /** ⌘S: what is in front, saved. `front`: describeFront's; `note`: what is typed in the bar; `pictures`: what it holds. → { name, noun, marks, existed, where } */
  async function savePage({ front, dest = null, note = '', pictures = [] } = {}) {
    if (!front || !front.noun || !(front.url || front.file)) throw new Error('There is no page or PDF in front to save.');
    const ctx = await context(), at = now();
    // Engelbart's own Stage showing a library item: that row, as it is.
    const held = front.stage && front.stage.rowId ? await ctx.libraryDb.get(front.stage.rowId).catch(() => null) : null;
    const { row, existed } = held ? { row: held, existed: true } : await addLink(front.url || front.file);
    // The text selected in a page is a highlight on it, where Engelbart keeps a page's (store/library.cjs addWebMark); a
    // pdf's highlights are drawn from rectangles on its pages, which a selection seen from outside does not have, so
    // there it is kept as the entry's quote alone.
    // (Engelbart's own: only what is selected on the Stage is the item's; a selection in the document stays the entry's.)
    const own = front.kind === 'engelbart';
    let marks = 0;
    // Text selected in the note in front is highlighted there too (2026-12-11; Hudson, 2026-11-28: "Highlights on the middle
    // canvas aren't saved. Fix."): by the window that holds it (`markOwn`, its editor's ⌘⇧H), so the note is saved, and
    // undone, as any edit of it is; never written here underneath an open editor.
    if (front.selection && own && front.selectionIn !== 'stage') {
      try { if (await markOwn()) marks += 1; } catch (error) { log(`capture highlight in the note: ${error && error.message}`); }
    }
    if (front.selection && !(own && front.selectionIn !== 'stage')) {
      marks = 1;
      if (front.url && (row.type === 'website' || row.type === 'html')) {
        try { await library.addWebMark(ctx, front.url, { id: newId(), quote: { exact: front.selection.slice(0, MAX_QUOTE), prefix: '', suffix: '' }, note: null, at: at.toISOString() }); } catch (error) { log(`capture highlight: ${error.message}`); }
      }
    }
    // A pdf comes with the highlights already made on it.
    marks += await takeHighlights(ctx, row);
    const to = await destination(ctx, dest, at), typed = bodyOf(note), shown = await keepPictures(ctx, to, pictures);
    if (to.projectId) await projects.addToProject(ctx, to.projectId, [row.id], { workspaceId: to.workspaceId });
    // Today's note always says what was saved; a project's document only when there is something to say about it.
    if (!to.projectId || typed || front.selection || shown.length) await write(ctx, to, entryLines({ at, withDate: to.withDate, text: typed, front: own ? front : { selection: front.selection }, saved: row, pictures: shown }));
    else announce('engelbart:project-changed', { projectId: to.projectId });
    announce('engelbart:library-changed', {});
    // a web page saved with ⌘S goes to Curius too (2026-12-11, Hudson: "when I do Command+S and save a website, that
    // should also save it to my Curius if it's a website"): whether it goes is Curius's to say (connected, its switch);
    // the save here never waits on it
    if (front.noun !== 'PDF' && /^https?:\/\//i.test(front.url || '')) Promise.resolve().then(() => savedPage(front.url, row.name || front.title || '')).catch((error) => log(`capture curius: ${error && error.message}`));
    return { name: row.name, rowId: row.id, noun: front.noun, marks, existed, noted: !!typed, where: to.daily ? '' : to.name, daily: to.name, noteId: to.daily ? to.daily.id : null, projectId: to.projectId, workspaceId: to.workspaceId };
  }

  /** A link typed into the bar: what its page says of itself, and whether the library has it. → { title, description, host, held } */
  async function link(url) {
    const address = /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`;
    let host = '';
    try { host = new URL(address).hostname.replace(/^www\./, ''); } catch { return null; }
    const ctx = await context();
    const [meta, looked] = await Promise.all([describeLink(address), library.lookupItem(ctx, address).catch(() => ({ row: null }))]);
    return { title: (meta && meta.title) || host, description: (meta && meta.description) || '', host, held: looked && looked.row ? looked.row.name : '' };
  }

  /** The projects a capture can go to, as the sidebar holds them: top-level projects, most recently edited first, and what is in each. */
  async function tree() {
    const ctx = await context();
    const walk = (projectId, nodes) => nodes.map((node) => ({ id: `${projectId}/${node.id}`, projectId, workspaceId: node.id, name: node.name, children: walk(projectId, node.children || []) }));
    const out = [];
    for (const project of await projects.listProjects(ctx)) {
      let inside = [];
      try { inside = walk(project.id, projects.projectWorkspaces(ctx, project.id)); } catch { inside = []; }
      out.push({ id: project.id, projectId: project.id, workspaceId: null, name: project.name, children: inside });
    }
    return out;
  }

  /**
   * What the bar's @ menu offers (2026-11-30, Hudson: "i should be able to @mention and use the same keybindings within
   * the cmd cmd thing"): what the document's @ menu offers in today's note opened in Engelbart (screens/Workspace.jsx
   * mentionItems), so a pick is a live mention there. Today's note opens in the project the window used last, else the
   * one edited last (someProject); that project's own projects are listed (the ones worked in last first, state.json
   * `recent`), and the whole library less the notes that project let go of (shared/project-holds.cjs letGo, which reads
   * its notes' database: that project's alone). The page in front comes first when the library holds it (the document
   * adds a page it does not hold when it is picked; from the bar ⌘S saves one). Its address is not told to the bar.
   * → { library, workspaces: [{ id, name, above }], zotero, page: { title, input } | null, pageRow | null }
   */
  async function mentionData({ front = null } = {}) {
    const ctx = await context(), projectId = await someProject(ctx);
    let workspaces = [], gone = new Set();
    if (projectId) {
      try {
        const loaded = await projects.loadProject(ctx, projectId), flat = [];
        (function walk(nodes, above) { for (const node of nodes || []) { flat.push({ ...node, above }); walk(node.children, [...above, node.name]); } })(loaded.workspaces, []);
        gone = letGo(flat, new Map((loaded.notes || []).map((note) => [note.id, note.workspaceId || null])));
        const order = new Map();
        (projects.readNav(ctx).recent || []).forEach((entry, i) => { if (entry.projectId === projectId && !order.has(entry.workspaceId)) order.set(entry.workspaceId, i); });
        const rank = (workspace) => (order.has(workspace.id) ? order.get(workspace.id) : Infinity);
        workspaces = flat.map((workspace, i) => ({ workspace, i })).sort((a, b) => rank(a.workspace) - rank(b.workspace) || a.i - b.i)
          .map(({ workspace }) => ({ id: workspace.id, name: workspace.name, above: workspace.above }));
      } catch (error) { log(`capture mentions: ${error && error.message}`); }
    }
    const rows = (await ctx.libraryDb.list()).filter((row) => !gone.has(row.id));
    const slim = (row) => ({ id: row.id, name: row.name, type: row.type, tags: Array.isArray(row.tags) ? row.tags : [], url: row.url || null, path: row.path || null, folder_path: row.folder_path || null, summary: typeof row.summary === 'string' ? row.summary.slice(0, 2000) : '', last_edited: row.last_edited || null, created: row.created || null });
    let pageRow = null;
    if (front && front.kind === 'engelbart' && front.stage && front.stage.rowId) pageRow = rows.find((row) => row.id === front.stage.rowId) || null;
    else if (front && front.url && (front.kind === 'page' || front.kind === 'pdf')) { try { pageRow = (await library.lookupItem(ctx, front.url)).row || null; } catch { pageRow = null; } }
    if (pageRow && gone.has(pageRow.id)) pageRow = null;
    const title = pageRow ? oneLine((front.stage && front.stage.title) || front.title || pageRow.name) : '';
    let zoteroOn = false;
    try { zoteroOn = !!(zotero && zotero.on()); } catch { zoteroOn = false; }
    return { library: rows.map(slim), workspaces, zotero: zoteroOn, page: pageRow ? { title, input: '' } : null, pageRow: pageRow ? slim(pageRow) : null };
  }
  /** The search the @ menu's rows are ranked by (store/search.cjs), for what is typed after the @, as the document asks it. */
  async function mentionSearch(query) {
    const ctx = await context();
    return search.searchLibrary(ctx, String(query || '').trim(), { projectId: await someProject(ctx) });
  }
  /** A level of a library folder, or of Zotero, opened in the @ menu (store/folder-files.cjs listFolder, zotero-list). */
  async function listFolder(id, rel = '') {
    if (id === 'zotero') return zotero && zotero.on() ? zotero.list(rel) : { error: 'Zotero is not connected' };
    if (!folders) return { error: 'This folder could not be read' };
    return folders.listFolder(await context(), id, rel);
  }

  return { remember, ask, followUp, regenerate, stopAsk, find, preview, open, openPlace, openToday, openLink, savePage, shot, link, tree, mentionData, mentionSearch, listFolder };
}

module.exports = { createCapture, describeFront, entryLines, appended, answered, shownAnswer, titleLine, fromLine, keywords, MAX_HITS, MAX_PICTURES, PICTURE_TYPES };
