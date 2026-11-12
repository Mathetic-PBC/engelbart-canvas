'use strict';

// The text of pages the library knows by their address alone (2026-11-11), for search (store/search.cjs): a row of type
// `website` without a file had only its name, address and the description it gave of itself when it was added, so a page
// was never found by what it says (Hudson: "it is not searching the actual content of the pdf or website or anything").
//
// In the background, after web-pdfs.cjs has turned the pages that are pdfs into pdfs (main/index.cjs runs this after it),
// each such page is read once through the Stage's session, as a pdf saved as a link is (a page behind a sign-in answers
// too), and its words are kept in library_text, where Chat already keeps the pages it read (bart/source-text.cjs
// keepPageTexts) and where a pdf's text is: the same row, its words, the time they were read. A page Chat or this read
// before is not read again. The record, <data root>/.migrations/page-texts.json, says per row what came of it at which
// address: `kept`, `none` (not an html page, or no words: not asked again at that address) or `failed` (asked again on
// later passes, at most MAX_ATTEMPTS times). A page that is about to become a pdf (an arXiv abstract, a .pdf address,
// web-pdfs.cjs candidate `sure`) is left to that, unless web-pdfs gave up on it.

const fs = require('node:fs');
const path = require('node:path');
const { htmlText } = require('../connect/gmail.cjs');
const webPdfs = require('../store/web-pdfs.cjs');
const { addressKey } = require('../../shared/address-key.cjs');

const RECORD_VERSION = 1;
const MAX_ATTEMPTS = 3;
const PARALLEL = 2;
const TIMEOUT_MS = 20_000;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;

const recordFile = (ctx) => path.join(ctx.dataRoot, '.migrations', 'page-texts.json');

function readRecord(ctx) {
  try {
    const value = JSON.parse(fs.readFileSync(recordFile(ctx), 'utf8'));
    if (value && value.version === RECORD_VERSION && value.rows && typeof value.rows === 'object') return value;
  } catch { /* none yet, or unreadable: start over */ }
  return { version: RECORD_VERSION, rows: {} };
}

function writeRecord(ctx, record) {
  const file = recordFile(ctx);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 1), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** Whether web-pdfs.cjs is still going to make `row` a pdf: a sure candidate it has not settled as a page or given up on. */
function becomingPdf(row, pdfRecord) {
  const c = webPdfs.candidate(row);
  if (!c || !c.sure) return false;
  const seen = pdfRecord.rows[row.id];
  if (!seen || seen.url !== c.url) return true;
  return seen.state === 'failed' && (seen.attempts || 0) < webPdfs.MAX_ATTEMPTS;
}

/** A page known by its address alone: http(s), no file, no folder, not a repository. */
function isPage(row) {
  if (!row || row.type !== 'website' || row.path || row.folder_path || !row.url) return false;
  if (Array.isArray(row.tags) && row.tags.includes('git')) return false;
  return /^https?:\/\//i.test(row.url);
}

/** The pages still to read: none kept for them yet, and not settled at their address (or failed fewer than MAX_ATTEMPTS times). */
function pending(rows, kept, record, pdfRecord) {
  return rows.filter((row) => isPage(row) && !kept.has(row.id) && !becomingPdf(row, pdfRecord)).filter((row) => {
    const seen = record.rows[row.id];
    if (!seen || seen.url !== row.url) return true;
    return seen.state === 'failed' && (seen.attempts || 0) < MAX_ATTEMPTS;
  });
}

/** The charset an answer says it is in (its header, else a <meta charset> near the top), as TextDecoder names it; utf-8 otherwise. */
function charsetOf(type, bytes) {
  const said = /charset\s*=\s*["']?([\w-]+)/i.exec(type || '');
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(4096, bytes.byteLength)).toString('latin1');
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head);
  for (const label of [said && said[1], meta && meta[1]]) {
    if (!label) continue;
    try { new TextDecoder(label); return label; } catch { /* not one TextDecoder knows */ }
  }
  return 'utf-8';
}

/**
 * A page's html, read with `fetch` (the Stage's session in the app) within TIMEOUT_MS and MAX_PAGE_BYTES; null when the
 * answer is not an html page. Throws on an HTTP error or no answer: the page is asked again on a later pass.
 */
async function readPage(url, { fetch }) {
  const response = await fetch(url, { redirect: 'follow', headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) { if (response.body) response.body.cancel().catch(() => {}); throw new Error(`The address answered ${response.status}`); }
  const type = response.headers.get('content-type') || '';
  if (!/html|xml/i.test(type)) { if (response.body) response.body.cancel().catch(() => {}); return null; }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_PAGE_BYTES - total;
    chunks.push(Buffer.from(value.buffer, value.byteOffset, Math.min(value.byteLength, room)));
    total += Math.min(value.byteLength, room);
    if (total >= MAX_PAGE_BYTES) { await reader.cancel().catch(() => {}); break; } // the start of a very long page is kept
  }
  const bytes = new Uint8Array(Buffer.concat(chunks, total));
  return new TextDecoder(charsetOf(type, bytes)).decode(bytes);
}

/** One page: read it, keep its words. → the record's entry. */
async function readOne(ctx, row, { fetch }) {
  const html = await readPage(row.url, { fetch });
  const text = html ? htmlText(html) : '';
  if (!text.trim()) return { state: 'none', url: row.url };
  await ctx.libraryDb.setText(row.id, text, Date.now());
  return { state: 'kept', url: row.url };
}

const running = new Map(); // data root → the pass under way

/**
 * The pass: reads the record and the library, and reads the pages still pending, PARALLEL at a time. `onChange()` after
 * each page whose words were kept (search builds that row's document again). One pass at a time per library; asked
 * while one runs, that one is answered. → { pending, kept, none, failed }
 */
function readPageTexts(ctx, { fetch, log = () => {}, onChange = () => {} } = {}) {
  if (typeof fetch !== 'function') return Promise.resolve({ pending: 0, kept: 0, none: 0, failed: 0 });
  if (running.has(ctx.dataRoot)) return running.get(ctx.dataRoot);
  const run = (async () => {
    const record = readRecord(ctx);
    const todo = pending(await ctx.libraryDb.list(), await ctx.libraryDb.textStamps(), record, webPdfs.readRecord(ctx));
    const result = { pending: todo.length, kept: 0, none: 0, failed: 0 };
    const queue = [...todo];
    const worker = async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const before = record.rows[row.id];
        let entry;
        try {
          entry = await readOne(ctx, row, { fetch });
        } catch (error) {
          entry = { state: 'failed', url: row.url, attempts: (before && before.url === row.url && before.attempts ? before.attempts : 0) + 1, error: String((error && error.message) || error).slice(0, 300) };
          log(`page text ${row.url}: ${entry.error}`);
        }
        record.rows[row.id] = { ...entry, at: new Date().toISOString() };
        try { writeRecord(ctx, record); } catch { /* asked again next time */ }
        result[entry.state] += 1;
        if (entry.state === 'kept') { try { onChange(row.id); } catch { /* search finds it at its next pass */ } }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
    return result;
  })().finally(() => running.delete(ctx.dataRoot));
  running.set(ctx.dataRoot, run);
  return run;
}

const MAX_RENDERED_CHARS = 2_000_000;

/**
 * The words of a page as the Stage drew it (`text`, its document's innerText), for the library's row at that address:
 * a page that builds itself with scripts or needs a sign-in reads as nothing to a plain fetch. Kept when the row has no
 * words kept yet or only what a fetch read, never over a pdf's. For the Stage to call once a tab has loaded (not wired
 * yet: src/main/browser is not this change's). → the row's id when they were kept, else null.
 */
/** Whether the library holds the page at `url` by its address alone: what keepRenderedText would write for. */
async function knowsPage(ctx, url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
  const key = addressKey(url);
  return (await ctx.libraryDb.list()).some((one) => isPage(one) && addressKey(one.url) === key);
}

async function keepRenderedText(ctx, url, text) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || typeof text !== 'string' || !text.trim()) return null;
  const key = addressKey(url);
  const row = (await ctx.libraryDb.list()).find((one) => isPage(one) && addressKey(one.url) === key);
  if (!row) return null;
  const words = text.slice(0, MAX_RENDERED_CHARS);
  const before = (await ctx.libraryDb.textsFor([row.id], MAX_RENDERED_CHARS)).get(row.id) || '';
  if (before.length >= words.length) return null; // what is kept says as much already
  await ctx.libraryDb.setText(row.id, words, Date.now());
  return row.id;
}

module.exports = { readPageTexts, readPage, keepRenderedText, knowsPage, pending, isPage, recordFile, readRecord, MAX_ATTEMPTS, MAX_PAGE_BYTES };
