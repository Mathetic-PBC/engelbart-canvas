'use strict';

// The Patreon posts kept on this computer (2026-12-18, Hudson: "Make an MCP to Patreon so that you can read Andy
// Matuschak's articles that I pay for and add the ability to bart and create and all the other agents inside engelbart
// to querey his posts as well via the mcp if needed"). ./patreon.cjs fetches a creator's posts with the person's own
// Patreon sign-in and writes them here, one file a creator (<dir>/<campaign id>.json); ./mcp.cjs, the agents' tools, and
// ../bart/cite.cjs, which checks a quoted post, read them. Nothing in this file touches the network or a sign-in.
//
// A post's body comes from Patreon as `content_json_string`, its editor's document (ProseMirror: doc, paragraph, heading,
// blockquote, bulletList, orderedList, listItem, image, hardBreak; marks link, bold, italic; seen 2026-12-18 on the 17
// posts of Andy's that are public, 2019 to 2026, every one of them with it), else as `content` HTML. Both are kept as
// Markdown. A post the sign-in cannot open (no sign-in, or a tier the person does not have) comes without either: its
// title, date and address are kept, its text is not.

const fs = require('node:fs');
const path = require('node:path');

const CACHE_VERSION = 1;

/* ------------------------------------------------------------------ the document as Markdown */

const MARK_ORDER = ['code', 'bold', 'italic', 'strike', 'link'];

/** A text node's text with its marks, as Markdown. */
function markedText(node) {
  let text = String(node.text || '');
  if (!text) return '';
  const marks = [...(Array.isArray(node.marks) ? node.marks : [])].sort((a, b) => MARK_ORDER.indexOf(a && a.type) - MARK_ORDER.indexOf(b && b.type));
  for (const mark of marks) {
    const type = mark && mark.type;
    // Markdown's emphasis may not start or end on a space: the spaces stay outside the marks.
    const lead = text.match(/^\s*/)[0], trail = text.slice(lead.length).match(/\s*$/)[0], core = text.slice(lead.length, text.length - trail.length);
    if (!core) continue;
    if (type === 'code') text = `${lead}\`${core}\`${trail}`;
    else if (type === 'bold' || type === 'strong') text = `${lead}**${core}**${trail}`;
    else if (type === 'italic' || type === 'em') text = `${lead}*${core}*${trail}`;
    else if (type === 'strike') text = `${lead}~~${core}~~${trail}`;
    else if (type === 'link' && mark.attrs && /^https?:\/\//i.test(String(mark.attrs.href || ''))) text = `${lead}[${core}](${mark.attrs.href})${trail}`;
  }
  return text;
}

/** The inline content of a block, as one Markdown string. */
function inlineText(nodes) {
  let out = '';
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'text') out += markedText(node);
    else if (node.type === 'hardBreak') out += '\n';
    else if (node.type === 'image') out += imageText(node);
    else out += inlineText(node.content);
  }
  return out;
}

// A picture's address is Patreon's signed one, which expires (its token-time): the picture is named, not linked.
function imageText(node) {
  const attrs = node.attrs || {};
  const said = String(attrs.caption || attrs.alt || '').replace(/\s+/g, ' ').trim();
  return said ? `[Image: ${said}]` : '[Image]';
}

/** Lines `text` with `first` before its first line and `rest` before the others. */
function prefixed(text, first, rest) {
  return String(text).split('\n').map((line, n) => (n === 0 ? first : (line ? rest : rest.trimEnd())) + line).join('\n');
}

/** One block node as Markdown ('' for one with nothing to say). */
function blockText(node) {
  if (!node || typeof node !== 'object') return '';
  const kids = Array.isArray(node.content) ? node.content : [];
  switch (node.type) {
    case 'doc': return blocksText(kids);
    case 'paragraph': return inlineText(kids).trim();
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs && node.attrs.level) || 2));
      const text = inlineText(kids).replace(/\s*\n\s*/g, ' ').trim();
      return text ? `${'#'.repeat(level)} ${text}` : '';
    }
    case 'blockquote': {
      const inner = blocksText(kids);
      return inner ? prefixed(inner, '> ', '> ') : '';
    }
    case 'bulletList':
      return kids.map((item) => prefixed(blocksText(item && item.content, '\n'), '- ', '  ')).filter((line) => line.trim() !== '-').join('\n');
    case 'orderedList': {
      const start = Number(node.attrs && (node.attrs.order ?? node.attrs.start)) || 1;
      return kids.map((item, n) => { const mark = `${start + n}. `; return prefixed(blocksText(item && item.content, '\n'), mark, ' '.repeat(mark.length)); }).join('\n');
    }
    case 'listItem': return blocksText(kids, '\n');
    case 'codeBlock': return `\`\`\`\n${kids.map((kid) => String(kid.text || '')).join('')}\n\`\`\``;
    case 'horizontalRule': return '* * *';
    case 'image': return imageText(node);
    case 'text': return markedText(node).trim();
    case 'hardBreak': return '';
    default: return kids.length ? blocksText(kids) : String(node.text || '').trim();
  }
}

function blocksText(nodes, between = '\n\n') {
  return (Array.isArray(nodes) ? nodes : []).map(blockText).filter((text) => text && text.trim()).join(between);
}

/** Patreon's editor document (an object or its JSON) as Markdown; '' when it is not one. */
function docText(doc) {
  let node = doc;
  if (typeof node === 'string') { try { node = JSON.parse(node); } catch { return ''; } }
  if (!node || typeof node !== 'object') return '';
  return blockText(node).replace(/\n{3,}/g, '\n\n').trim();
}

/** Post HTML as plain text: paragraphs and line breaks kept, tags and entities gone. */
function htmlText(html) {
  return String(html || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, inner) => `[${inner.replace(/<[^>]+>/g, '')}](${href})`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|ul|ol)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ------------------------------------------------------------------ a post */

/** A post's id from its address (…/posts/some-title-123456 or …/posts/123456), or ''. */
function postIdOf(address) {
  const text = String(address || '').trim();
  if (/^\d+$/.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { return ''; }
  if (!/(?:^|\.)patreon\.com$/i.test(url.hostname)) return '';
  const m = url.pathname.match(/\/posts\/(?:[^/]*?-)?(\d+)\/?$/);
  return m ? m[1] : '';
}

/** One post as Patreon's JSON:API gives it → the record kept. */
function postRecord(item) {
  const a = (item && item.attributes) || {};
  const json = typeof a.content_json_string === 'string' && a.content_json_string ? docText(a.content_json_string) : '';
  const text = json || (typeof a.content === 'string' && a.content ? htmlText(a.content) : '');
  const embed = a.embed && typeof a.embed === 'object' && a.embed.url ? { url: String(a.embed.url), subject: String(a.embed.subject || '').trim() } : null;
  return {
    id: String(item && item.id || ''),
    title: String(a.title || '').trim(),
    published: a.published_at ? String(a.published_at) : '',
    edited: a.edited_at ? String(a.edited_at) : '',
    url: typeof a.url === 'string' && /^https?:\/\//.test(a.url) ? a.url : (item && item.id ? `https://www.patreon.com/posts/${item.id}` : ''),
    type: String(a.post_type || ''),
    canView: a.current_user_can_view === true,
    text,
    ...(embed ? { embed } : {}),
  };
}

/* ------------------------------------------------------------------ the cache */

const CACHE_FILE_RE = /^\d+\.json$/;

/** Every creator kept in `dir` → [{ campaign, syncedAt, posts }], newest post first, creators by name. */
function readCache(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((name) => CACHE_FILE_RE.test(name)); } catch { return []; }
  const out = [];
  for (const name of names) {
    try {
      const kept = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (!kept || kept.version !== CACHE_VERSION || !kept.campaign || !Array.isArray(kept.posts)) continue;
      kept.posts.sort((a, b) => String(b.published).localeCompare(String(a.published)));
      out.push(kept);
    } catch { /* a file being written, or not ours */ }
  }
  return out.sort((a, b) => String(a.campaign.name || '').localeCompare(String(b.campaign.name || '')));
}

/** A creator's posts written to `dir` (replacing the file whole, so a reader never sees half of it). */
function writeCreator(dir, { campaign, posts, syncedAt }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${campaign.id}.json`), temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const body = { version: CACHE_VERSION, campaign, syncedAt, posts };
  fs.writeFileSync(temp, JSON.stringify(body), { mode: 0o600 });
  fs.renameSync(temp, file);
  return file;
}

/** Whether any creator's posts are kept in `dir` (the agents are given the tools only then). */
function anyKept(dir) {
  if (!dir) return false;
  try { return fs.readdirSync(dir).some((name) => CACHE_FILE_RE.test(name)); } catch { return false; }
}

/** When the oldest creator in `dir` was last fetched (ms), or 0 when none is kept. */
function oldestSync(dir) {
  const kept = readCache(dir);
  if (!kept.length) return 0;
  return Math.min(...kept.map((creator) => Date.parse(creator.syncedAt) || 0));
}

/* ------------------------------------------------------------------ finding posts */

const STOP = new Set('a an and are as at be but by for from has have he her his i in into is it its of on or our she that the their them they this to was we were what when where which who why will with you your about how'.split(' '));
const wordsOf = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];

/** The creators `which` names (a name, the page's name in its address, or the campaign id; any part of a name). */
function creatorsMatching(cache, which) {
  const want = String(which || '').trim().toLowerCase();
  if (!want) return cache;
  return cache.filter(({ campaign }) => [campaign.name, campaign.vanity, campaign.id, campaign.url].some((value) => value && String(value).toLowerCase().includes(want)));
}

const day = (iso) => String(iso || '').slice(0, 10);
const inRange = (post, since, until) => (!since || day(post.published) >= since) && (!until || day(post.published) <= until);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A window of `text` around offset `at`, about `width` characters, cut at words, on one line. */
function snippetAt(text, at, width = 320) {
  const start = Math.max(0, at - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  let piece = text.slice(start, end);
  if (start > 0) piece = piece.replace(/^\S*\s/, '');
  if (end < text.length) piece = piece.replace(/\s\S*$/, '');
  return `${start > 0 ? '…' : ''}${piece.replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

/**
 * Posts ranked for `query` (BM25 over each post's words, its title counted three times; the whole query as written
 * counts extra) → [{ creator, post, score, snippet }]. `creator`, `since`, `until` (YYYY-MM-DD) narrow it. A post the
 * sign-in cannot open is found by its title alone.
 */
function searchPosts(cache, query, { creator = '', since = '', until = '', limit = 8 } = {}) {
  const all = wordsOf(query);
  const terms = [...new Set(all.filter((word) => !STOP.has(word)))];
  const asked = terms.length ? terms : [...new Set(all)];
  if (!asked.length) return [];
  const docs = [];
  for (const kept of creatorsMatching(cache, creator)) {
    for (const post of kept.posts) {
      if (!inRange(post, since, until)) continue;
      const title = wordsOf(post.title), body = wordsOf(post.text);
      const counts = new Map();
      for (const word of [...title, ...title, ...title, ...body]) counts.set(word, (counts.get(word) || 0) + 1);
      docs.push({ campaign: kept.campaign, post, counts, length: title.length * 3 + body.length });
    }
  }
  if (!docs.length) return [];
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const df = new Map(asked.map((term) => [term, docs.filter((doc) => doc.counts.has(term)).length]));
  const phrase = all.join(' ');
  const k1 = 1.2, b = 0.75;
  const scored = [];
  for (const doc of docs) {
    let score = 0;
    for (const term of asked) {
      const tf = doc.counts.get(term) || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (docs.length - df.get(term) + 0.5) / (df.get(term) + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / average)));
    }
    if (!score) continue;
    const flat = wordsOf(`${doc.post.title} ${doc.post.text}`).join(' ');
    if (all.length > 1 && flat.includes(phrase)) score *= 1.5;
    scored.push({ ...doc, score });
  }
  scored.sort((x, y) => y.score - x.score || String(y.post.published).localeCompare(String(x.post.published)));
  return scored.slice(0, Math.max(1, Math.min(25, Number(limit) || 8))).map(({ campaign, post, score }) => ({ creator: campaign, post, score, snippet: snippetOf(post, asked, all) }));
}

/** Where in a post its search matched best: the whole query as written, else its rarest word that is there. */
function snippetOf(post, terms, all) {
  const text = String(post.text || '');
  if (!text) return '';
  const lower = text.toLowerCase();
  if (all.length > 1) {
    const words = all.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const m = lower.match(new RegExp(words.join('[^\\p{L}\\p{N}]+'), 'u'));
    if (m) return snippetAt(text, m.index);
  }
  let best = -1, rarest = Infinity;
  for (const term of terms) {
    const m = lower.match(new RegExp(`(?:^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
    if (!m) continue;
    const count = lower.split(term).length - 1;
    if (count < rarest) { rarest = count; best = m.index; }
  }
  return snippetAt(text, best < 0 ? 0 : best);
}

/** A post by its id, its address or (failing those) its title → { creator, post } or null. */
function findPost(cache, ref) {
  const id = postIdOf(ref);
  for (const kept of cache) {
    for (const post of kept.posts) if (id && post.id === id) return { creator: kept.campaign, post };
  }
  const title = String(ref || '').trim().toLowerCase();
  if (!title || id) return null;
  for (const kept of cache) for (const post of kept.posts) if (post.title.toLowerCase() === title) return { creator: kept.campaign, post };
  for (const kept of cache) for (const post of kept.posts) if (title.length >= 6 && post.title.toLowerCase().includes(title)) return { creator: kept.campaign, post };
  return null;
}

/** Posts newest first → [{ creator, post }], `offset` of them skipped, at most `limit`. */
function listPosts(cache, { creator = '', since = '', until = '', limit = 30, offset = 0 } = {}) {
  const all = [];
  for (const kept of creatorsMatching(cache, creator)) for (const post of kept.posts) if (inRange(post, since, until)) all.push({ creator: kept.campaign, post });
  all.sort((a, b) => String(b.post.published).localeCompare(String(a.post.published)));
  const from = Math.max(0, Number(offset) || 0);
  return { total: all.length, items: all.slice(from, from + Math.max(1, Math.min(200, Number(limit) || 30))) };
}

/** The text of a post the sign-in opened, by its address, for a citation's check (../bart/cite.cjs), or null. */
function postTextAt(dir, address) {
  const id = postIdOf(address);
  if (!id) return null;
  const found = findPost(readCache(dir), id);
  return found && found.post.canView && found.post.text ? `${found.post.title}\n\n${found.post.text}` : null;
}

/* ------------------------------------------------------------------ as the tools answer */

const KINDS = { text_only: 'text', podcast: 'audio', video_embed: 'video', video_external_file: 'video', audio_file: 'audio', audio_embed: 'audio', image_file: 'images', link: 'link', poll: 'poll' };
const kindOf = (post) => KINDS[post.type] || post.type || 'post';

/** One creator's line: how many posts, how many open with this sign-in, when they were fetched. */
function creatorLine(kept) {
  const open = kept.posts.filter((post) => post.canView).length;
  const dates = kept.posts.map((post) => day(post.published)).filter(Boolean).sort();
  const span = dates.length ? `, ${dates[0]} to ${dates[dates.length - 1]}` : '';
  return `${kept.campaign.name} (patreon.com/${kept.campaign.vanity}): ${kept.posts.length} posts${span}, ${open} readable with this sign-in; fetched ${String(kept.syncedAt || '').replace('T', ' ').slice(0, 16)} UTC`;
}

function postHeading(creator, post) {
  return `${post.title || '(untitled)'} · ${creator.name} · ${day(post.published)} · ${kindOf(post)}${post.canView ? '' : ' · not readable with this sign-in'}`;
}

const PAGE_CHARS = 30000;

/** A post as `read` answers it: what it is, where it is, then its text from `offset` (a page at a time). */
function postAnswer(found, offset = 0) {
  const { creator, post } = found;
  const lines = [`# ${post.title || '(untitled)'}`, '', `${creator.name} on Patreon · ${day(post.published)}${post.edited && day(post.edited) !== day(post.published) ? ` (edited ${day(post.edited)})` : ''} · ${kindOf(post)}`, `Address: ${post.url}`];
  if (post.embed) lines.push(`Embedded: ${post.embed.subject ? `${post.embed.subject} ` : ''}${post.embed.url}`);
  if (/audio|video/.test(kindOf(post))) lines.push('Only the post\'s written text is here; its audio or video is not transcribed.');
  if (!post.canView) {
    lines.push('', 'This post\'s text is not readable with the Patreon sign-in Engelbart has (signed out, or a tier this account does not have). Only its title, date and address are known.');
    return lines.join('\n');
  }
  const from = Math.max(0, Math.min(post.text.length, Number(offset) || 0));
  const piece = post.text.slice(from, from + PAGE_CHARS);
  lines.push('');
  if (!post.text) { lines.push('(This post has no written text.)'); return lines.join('\n'); }
  if (from > 0) lines.push(`(from character ${from} of ${post.text.length})`, '');
  lines.push(piece);
  if (from + PAGE_CHARS < post.text.length) lines.push('', `(continues: read again with offset ${from + PAGE_CHARS} of ${post.text.length})`);
  return lines.join('\n');
}

module.exports = {
  CACHE_VERSION, docText, htmlText, postIdOf, postRecord, readCache, writeCreator, oldestSync, anyKept,
  searchPosts, findPost, listPosts, postTextAt, creatorsMatching, creatorLine, postHeading, postAnswer, kindOf, snippetAt, DATE_RE, PAGE_CHARS,
};
