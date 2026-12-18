'use strict';

// Every Patreon post kept (./posts.cjs) is a row of the person's library (2026-12-18, Hudson: "everything should be
// added to my library ... which has a summary written ... the changes that will auto fetch to catch new things").
//
// A post is a page known by its address (type `website`, `url` its patreon.com address, source web, category web, its
// day, and the creator as its place): it opens on the Stage, whose Patreon sign-in the fetch keeps (./patreon.cjs), with
// its pictures, audio and video. The post's words as they were read are the row's library_text, so search finds it by
// what it says, and the page-texts pass (../context/page-texts.cjs), which would read Patreon's page around it, leaves it
// alone. Its summary is written from those words by the library's own summarizer (../context/summarizer.cjs, the model
// Settings names), one post at a time, newest first; the sweep (../context/sweeper.cjs) summarizes notes and pdfs only.
//
// The record, <data root>/.migrations/patreon-library.json, says per post which row it became, the words last kept (a
// hash) and when, and the words its summary was written from. A post whose row the person took out of the library is
// not added again. A post edited since is kept again and summarized again, with the summary it had. A summary written
// by hand afterwards stays until the post itself changes.

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { addressKey } = require('../../shared/address-key.cjs');
const { readCache, DATE_RE } = require('./posts.cjs');
const { CATEGORY_RULES, TITLE_RULES } = require('../store/library.cjs');

const RECORD_VERSION = 1;
const MAX_TRIES = 3; // a post whose summary failed this many times on the same words is left without one
const recordFile = (ctx) => path.join(ctx.dataRoot, '.migrations', 'patreon-library.json');

function readRecord(ctx) {
  try {
    const value = JSON.parse(fs.readFileSync(recordFile(ctx), 'utf8'));
    if (value && value.version === RECORD_VERSION && value.posts && typeof value.posts === 'object') return value;
  } catch { /* none yet, or unreadable: start over (rows are found again by their address) */ }
  return { version: RECORD_VERSION, posts: {} };
}

function writeRecord(ctx, record) {
  const file = recordFile(ctx);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 1), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

const hashOf = (text) => createHash('sha1').update(text).digest('hex');
/** What a post's row is given as its text: its title and its words; '' for a post this sign-in cannot open, or one with no words. */
const wordsOf = (post) => (post.canView && post.text ? `${post.title}\n\n${post.text}` : '');
/** A post's day, as the library keeps a thing's own date; null when it has none. */
const dayOf = (post) => { const day = String(post.published || '').slice(0, 10); return DATE_RE.test(day) ? day : null; };

/** Who wrote a post and when, put before its words for the summarizer, which otherwise calls its writer "the author". */
const byline = (campaign, post) => [`By ${campaign.name}, on Patreon`, dayOf(post)].filter(Boolean).join(', ');

const running = new Map(); // data root → the pass under way

/**
 * Adds the posts kept in `dir` that the library does not hold, keeps every readable post's words as its row's text, and
 * writes the summaries due with `summarize` ({ name, text, currentSummary, systemPrompt, signal } → { summary }; none:
 * no summaries). `systemPrompt(ctx)`: the summarizer's instructions. `onChange()` after rows or texts change and after
 * each summary. A row is settled as an add settles one (CATEGORY_RULES, TITLE_RULES: named by its title, left so). One
 * pass per library at a time; asked while one runs, that one is answered.
 * → { added, texts, summarized, failed: [{ title, kind, message }], waiting }
 */
function addPosts(ctx, dir, { summarize = null, systemPrompt = () => '', onChange = () => {}, log = () => {}, signal = null } = {}) {
  if (running.has(ctx.dataRoot)) return running.get(ctx.dataRoot);
  const run = (async () => {
    const report = { added: 0, texts: 0, summarized: 0, failed: [], waiting: 0 };
    const caches = readCache(dir);
    if (!caches.length) return report;
    const record = readRecord(ctx);
    const rows = await ctx.libraryDb.list();
    const byId = new Map(rows.map((row) => [row.id, row]));
    const byAddress = new Map(rows.filter((row) => row.url && !row.path && !row.folder_path).map((row) => [addressKey(row.url), row]));
    const stamps = await ctx.libraryDb.textStamps();
    const due = [];
    let changed = false;
    for (const cache of caches) {
      // oldest first, so a library listed by when things were added has the newest post last, as Patreon has it first
      for (const post of [...cache.posts].reverse()) {
        if (!post.id || !post.url || !post.title) continue;
        const entry = record.posts[post.id] || null;
        let row = (entry && byId.get(entry.row)) || byAddress.get(addressKey(post.url)) || null;
        if (!row && entry) continue; // its row was taken out of the library: left out
        if (!row) {
          row = await ctx.libraryDb.insert({
            id: randomUUID(), name: post.title, type: 'website', tags: [], path: null, url: post.url, folder_path: null, project_id: null, github_id: null,
            categorized: CATEGORY_RULES, titled: TITLE_RULES,
            source: 'web', category: 'web', item_date: dayOf(post), place: `${cache.campaign.name} on Patreon`,
          });
          report.added += 1;
          changed = true;
        }
        const words = wordsOf(post);
        const hash = words ? hashOf(words) : '';
        const same = entry && entry.row === row.id ? entry : {};
        const next = { row: row.id, text: same.text || '', at: same.at ?? null, summary: same.summary || '', ...(same.failedOn ? { failedOn: same.failedOn, tries: same.tries || 0 } : {}) };
        // kept again when the words changed, or when what is kept is not what this kept (a page read put Patreon's page there)
        if (words && (next.text !== hash || stamps.get(row.id) !== next.at)) {
          const at = Date.now();
          await ctx.libraryDb.setText(row.id, words, at);
          Object.assign(next, { text: hash, at });
          report.texts += 1;
          changed = true;
        }
        record.posts[post.id] = next;
        if (words && summarize && next.summary !== hash && (next.failedOn === hash ? next.tries : 0) < MAX_TRIES) due.push({ post, row, words: `${byline(cache.campaign, post)}\n\n${words}`, hash, published: post.published || '' });
      }
    }
    writeRecord(ctx, record);
    if (changed) onChange();
    due.sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0));
    report.waiting = due.length;
    for (const item of due) {
      if (signal && signal.aborted) break;
      const entry = record.posts[item.post.id];
      try {
        // a summary written from older words of this post is the one to bring up to date; one Patreon's own page gave is not
        const before = entry.summary ? item.row.summary || null : null;
        const { summary } = await summarize({ name: item.row.name, text: item.words, currentSummary: before, systemPrompt: systemPrompt(ctx), signal });
        await ctx.libraryDb.setSummary(item.row.id, summary, new Date());
        entry.summary = item.hash;
        delete entry.failedOn;
        delete entry.tries;
        report.summarized += 1;
        report.waiting -= 1;
        writeRecord(ctx, record);
        onChange();
      } catch (error) {
        const kind = (error && error.kind) || 'failed';
        report.failed.push({ title: item.post.title, kind, message: String((error && error.message) || error).slice(0, 300) });
        log(`summary of “${item.post.title}”: ${kind}: ${String((error && error.message) || error).slice(0, 200)}`);
        if (kind === 'unavailable' || kind === 'stopped' || (signal && signal.aborted)) break; // the model, not the post: next fetch
        Object.assign(entry, { tries: (entry.failedOn === item.hash ? entry.tries || 0 : 0) + 1, failedOn: item.hash });
        writeRecord(ctx, record);
      }
    }
    return report;
  })().finally(() => running.delete(ctx.dataRoot));
  running.set(ctx.dataRoot, run);
  return run;
}

module.exports = { addPosts, readRecord, recordFile, wordsOf, MAX_TRIES };
