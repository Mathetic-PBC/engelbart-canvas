'use strict';
// A source's suggested sections, from every @discover guide the person has (Hudson, 2026-11-11: "discover needs to not
// be ephemeral in that note but should also link to the pdf. and this needs to apply retroactively for past discover
// chats, too"). Until now a paper's sections came only with a click on a guide's link (renderer/model/stage.js
// guideSections, the reply that link was in) and went with the tab. Here they are read from where the guides are kept,
// so a paper opened any way — from the library, a link, a tab given back — has them, and a guide written last month about
// `https://arxiv.org/abs/XXXX` lights up the saved pdf row today.
//
// Where a guide is: an @discover reply's lines (`bart> …`, folded `bart+> …`, the old draft `bart?> …`) in a document of
// a project (main/store/projects.cjs): a workspace's workspace.md (nested to any depth), its archived versions
// (.archive/<t>.md, what Clear put away: still past chats), the project's notes (<project>/<Note>.md) and its page
// (.project.md). Which replies are Discover's is read as the editor reads it (renderer/model/doc.js threads): the turn's
// closing line (`*Discover · …*`), else its question line (`@discover …`), else, for an `@bart` line, the title line
// above its conversation (`bart# [discover …] …`). A section is a link with a passage (`#find=`) in such a reply; a
// citation (`&cite=`, Chat's, 2026-10-21) is not one, nor is a title link (no passage).
//
// Which links are the source's: each address is reduced to one key (sourceKey) — an arXiv paper by its id however it is
// spelled (abs, pdf, html, a version, .pdf, www.), a DOI by its id, a file by its path (a path or a file: address), any
// other page as addressKey spells it — and a source answers for every key of its own: its library row's address and file
// (as library.cjs inkAddresses has a row answer for its addresses), the address the tab holds, and, for an address the
// library holds, that row's too.
//
// Order: the current project's documents first, then the person's other projects (one library is shared by all), each
// in document order; each passage once (`find` + `to`). Each file is read once per call and its links kept by its mtime
// and size, so a call over an unchanged data root reads nothing but directories; a file without `#find=` is skipped.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { addressKey, isPreviewAddress } = require('../../shared/address-key.cjs');
const { splitTarget } = require('../../shared/passage-link.cjs');

// The data root's folders that are no project, and a project's that hold no documents (projects.cjs RESERVED,
// PROJECT_RESERVED, ROOT_RESERVED).
const ROOT_SKIP = new Set(['annotations', 'seed', 'test', 'worktrees']);
const PROJECT_SKIP = new Set(['assets', 'builds']);
const MAX_DEPTH = 8; // workspaces nest three deep (projects.cjs MAX_NESTING); a little room past that
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ------------------------------------------------------------------------------------------- addresses */

const ARXIV_RE = /^(?:arxiv:\s*|https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?(?:[?#].*)?$/i;
const BARE_ARXIV_RE = /^(\d{4}\.\d{4,5})(?:v\d+)?$/;
const DOI_RE = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/\S+?)\/?$/i;

/**
 * One key for an address however it is spelled: 'arxiv:<id>', 'doi:<id>', 'path:<absolute path>', 'url:<addressKey>',
 * or '' for nothing a source can be (about:, a preview, words). `home` expands a `~/` path.
 */
function sourceKey(value, home = os.homedir()) {
  const where = String(value == null ? '' : value).trim();
  if (!where || /^about:/i.test(where)) return '';
  let m;
  if ((m = where.match(ARXIV_RE)) || (m = where.match(BARE_ARXIV_RE))) return `arxiv:${m[1]}`;
  if ((m = where.match(DOI_RE))) return `doi:${m[1].toLowerCase()}`;
  if (/^file:\/\//i.test(where)) { try { return `path:${path.normalize(fileURLToPath(where.replace(/#.*$/, '')))}`; } catch { return ''; } }
  if (where.startsWith('/')) return `path:${path.normalize(where)}`;
  // Windows (2026-12-09): C:\… and \\server\share\… are paths too (until then every saved pdf there had no key)
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(where)) return `path:${path.normalize(where)}`;
  if (where.startsWith('~/') || where.startsWith('~\\')) return `path:${path.normalize(path.join(home, where.slice(2)))}`;
  if (/^https?:\/\//i.test(where)) return isPreviewAddress(where) ? '' : `url:${addressKey(where)}`;
  return '';
}

/** The keys a library row answers for: its address and its file (with `real`, its real path too, as ink is filed by it). */
function rowKeys(row, home, real = true) {
  const out = [];
  if (!row || typeof row !== 'object') return out;
  if (typeof row.url === 'string') out.push(sourceKey(row.url, home));
  if (typeof row.path === 'string') {
    out.push(sourceKey(row.path, home));
    if (real) { try { out.push(sourceKey(fs.realpathSync(row.path), home)); } catch { /* not there now */ } }
  }
  return out.filter(Boolean);
}

/**
 * Every key `where` ({ rowId } and / or { url }, as the Stage knows its tab) answers for. A row's own; the tab's address;
 * and the row of any address the library holds (a web pdf open by its address, the library keeping its copy by a path).
 */
async function keysFor(ctx, where) {
  const home = ctx.homeDir || os.homedir();
  const keys = new Set();
  const rowId = where && typeof where.rowId === 'string' && UUID_RE.test(where.rowId) ? where.rowId : null;
  const url = where && typeof where.url === 'string' ? where.url : '';
  const db = ctx.libraryDb;
  if (rowId && db && typeof db.get === 'function') {
    let row = null;
    try { row = await db.get(rowId); } catch { row = null; }
    for (const key of rowKeys(row, home)) keys.add(key);
  }
  const own = sourceKey(url, home);
  if (own) keys.add(own);
  if (keys.size && db && typeof db.list === 'function') {
    let rows = [];
    try { rows = await db.list(); } catch { rows = []; }
    for (const row of rows || []) {
      const theirs = rowKeys(row, home, false); // (no realpath for every row of the library on every call)
      if (theirs.some((key) => keys.has(key))) for (const key of theirs) keys.add(key);
    }
  }
  return keys;
}

/* --------------------------------------------------------------------------------------- a document's links */

// The line kinds a guide's turn is made of (renderer/model/doc.js BART_RE, PENDING_RE, REPLY_RE, DRAFT_RE, TITLE_RE).
const BART_RE = /^@(bart|chat|brainstorm|orient|discover|create)(?:\s(.*))?$/i;
const REPLY_RE = /^bart[+?]?> ?(.*)$/;
const PENDING_RE = /^bart~> ?([\w-]*)$/;
const TITLE_RE = /^bart#\+? ?\[(chat|brainstorm|discover|create)(?: build)?(?: [^\]]*)?\]/;
const FOOT_RE = /^\*(Chat|Brainstorm|Discover|Create|Build)(?: · [^*]*)?\*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
// A link in a reply line as the editor draws one (renderer/model/stage.js GUIDE_LINK_RE).
const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

const isTurnLine = (line) => BART_RE.test(line) || REPLY_RE.test(line) || PENDING_RE.test(line);

/** Who answered the run of reply lines `from..to` under question line `q`: 'discover', another agent, or null. */
function runAgent(lines, q, from, to) {
  const last = (lines[to].match(REPLY_RE) || [])[1] || '';
  const foot = last.trim().match(FOOT_RE);
  if (foot) return foot[1].toLowerCase();
  const asked = q >= 0 ? lines[q].match(BART_RE) : null;
  if (!asked) return null;
  const token = asked[1].toLowerCase();
  if (token !== 'bart') return token === 'orient' ? 'brainstorm' : token;
  // An `@bart` line (the router): what its conversation's title line says Bart picked.
  let start = q;
  while (start > 0 && isTurnLine(lines[start - 1])) start -= 1;
  const title = start > 0 ? lines[start - 1].match(TITLE_RE) : null;
  return title ? title[1].toLowerCase() : null;
}

/**
 * The sections in a document's @discover replies, in order → [{ key (sourceKey of its address), label, find, to }]. A
 * citation and a link with no passage are none; inline code and a reply's code blocks hold no links.
 */
function documentLinks(text, home = os.homedir()) {
  const lines = String(text || '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!REPLY_RE.test(lines[i])) continue;
    let j = i;
    while (j + 1 < lines.length && REPLY_RE.test(lines[j + 1])) j += 1;
    if (runAgent(lines, i - 1, i, j) === 'discover') {
      let fenced = false;
      for (let k = i; k <= j; k += 1) {
        const body = (lines[k].match(REPLY_RE) || [])[1] || '';
        if (FENCE_RE.test(body)) { fenced = !fenced; continue; }
        if (fenced || !body.includes('#')) continue;
        for (const m of body.replace(/`[^`\n]+`/g, '').matchAll(LINK_RE)) {
          const target = splitTarget(m[2]);
          if (!target.find || 'cite' in target) continue;
          const key = sourceKey(target.address, home);
          if (key) out.push({ key, label: m[1].replace(/\s+/g, ' ').trim(), find: target.find, to: target.to || '' });
        }
      }
    }
    i = j;
  }
  return out;
}

/* ------------------------------------------------------------------------------------------- the documents */

const dirents = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** A workspace folder's documents and its children's: workspace.md, then its archived versions, then each child. */
function workspaceFiles(dir, depth, out) {
  if (depth > MAX_DEPTH) return out;
  out.push(path.join(dir, 'workspace.md'));
  for (const entry of dirents(path.join(dir, '.archive'))) if (entry.isFile() && entry.name.endsWith('.md')) out.push(path.join(dir, '.archive', entry.name));
  for (const entry of dirents(dir)) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.endsWith('.pglite')) continue;
    const child = path.join(dir, entry.name);
    if (fs.existsSync(path.join(child, 'meta.json'))) workspaceFiles(child, depth + 1, out);
  }
  return out;
}

/** A project's documents: its page and notes (the .md files at its top), then its workspaces'. */
function projectFiles(dir) {
  const out = [];
  const entries = dirents(dir);
  for (const entry of entries) if (entry.isFile() && entry.name.endsWith('.md')) out.push(path.join(dir, entry.name));
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.endsWith('.pglite') || PROJECT_SKIP.has(entry.name)) continue;
    const child = path.join(dir, entry.name);
    if (fs.existsSync(path.join(child, 'meta.json'))) workspaceFiles(child, 1, out);
  }
  return out;
}

/** The data root's projects, `projectId`'s first: [{ id, dir }]. */
function projectsOf(dataRoot, projectId) {
  const out = [];
  for (const entry of dirents(dataRoot)) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.endsWith('.pglite') || ROOT_SKIP.has(entry.name)) continue;
    const dir = path.join(dataRoot, entry.name);
    const meta = readJson(path.join(dir, 'project.json'));
    if (meta && typeof meta.id === 'string') out.push({ id: meta.id, dir });
  }
  return [...out.filter((p) => p.id === projectId), ...out.filter((p) => p.id !== projectId)];
}

// file → { mtimeMs, size, links }: a file read once is read again only when it changed.
const cache = new Map();
const MAX_CACHED = 5000;

function linksOf(file, home) {
  let stat;
  try { stat = fs.statSync(file); } catch { cache.delete(file); return []; }
  if (!stat.isFile()) return [];
  const held = cache.get(file);
  if (held && held.mtimeMs === stat.mtimeMs && held.size === stat.size && held.home === home) return held.links;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
  const links = text.includes('#find=') ? documentLinks(text, home) : [];
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value);
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, home, links });
  return links;
}

/**
 * The suggested sections of the source `where` ({ rowId } and / or { url }) from every @discover guide under the data
 * root, the project `projectId`'s first → [{ label, find, to }], each passage once. [] for a source that is none.
 */
async function gather(ctx, projectId, where) {
  const home = ctx.homeDir || os.homedir();
  const keys = await keysFor(ctx, where);
  if (!keys.size) return [];
  const out = [], seen = new Set();
  for (const project of projectsOf(ctx.dataRoot, projectId)) {
    for (const file of projectFiles(project.dir)) {
      for (const link of linksOf(file, home)) {
        if (!keys.has(link.key)) continue;
        const id = `${link.find}\n${link.to}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ label: link.label, find: link.find, to: link.to });
      }
    }
  }
  return out;
}

module.exports = { gather, sourceKey, documentLinks, keysFor, projectFiles, _cache: cache };
