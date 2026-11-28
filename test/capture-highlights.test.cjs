'use strict';

// Highlights brought along when ⌘S saves a pdf (src/main/capture/highlights.cjs). Every fixture is made here: a pdf
// written by hand, and a Chrome folder whose Scholar PDF Reader store is a LevelDB written byte by byte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const v8 = require('node:v8');
const hl = require('../src/main/capture/highlights.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eb-hl-'));
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/* ------------------------------------------------------------------ a pdf written by hand */
// One letter page (612 × 792) with lines of Helvetica 12 starting at x 100, and the annotations given.
function makePdf({ lines = [], annots = [] } = {}) {
  const content = ['BT', '/F1 12 Tf'];
  for (const { x, y, text } of lines) content.push(`1 0 0 1 ${x} ${y} Tm (${text}) Tj`);
  content.push('ET');
  const stream = content.join('\n');
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const annotRefs = annots.map((_, i) => `${6 + i} 0 R`).join(' ');
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R${annots.length ? ` /Annots [${annotRefs}]` : ''} >>`;
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objs[5] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  annots.forEach((a, i) => {
    const q = a.quads;
    const xs = q.filter((_, j) => j % 2 === 0), ys = q.filter((_, j) => j % 2 === 1);
    objs[6 + i] = `<< /Type /Annot /Subtype /Highlight /Rect [${Math.min(...xs)} ${Math.min(...ys)} ${Math.max(...xs)} ${Math.max(...ys)}] /QuadPoints [${q.join(' ')}] /C [${(a.color || [1, 1, 0]).join(' ')}]${a.note ? ` /Contents (${a.note})` : ''} /F 4 /P 3 0 R >>`;
  });
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i += 1) { offsets[i] = Buffer.byteLength(out); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const LINES = [
  { x: 100, y: 700, text: 'Plants turn sunlight into sugar' },
  { x: 100, y: 680, text: 'while roots drink the rain' },
  { x: 100, y: 660, text: 'and leaves breathe out the air we need' },
];

test('embedded: one /Highlight becomes one mark, in fractions of the page width from its top-left', async () => {
  const quads = [100, 712, 190, 712, 100, 697, 190, 697];
  const bytes = makePdf({ lines: LINES, annots: [{ quads, note: 'A note', color: [1, 1, 0] }] });
  const out = await hl.importHighlights({ bytes, chromeRoot: path.join(tmp(), 'none') });
  assert.equal(out.counts.embedded, 1);
  assert.deepEqual(Object.keys(out.marks), ['1']);
  const [m] = out.marks['1'];
  assert.match(m.id, /^pdf-1-[0-9a-f]{12}$/);
  assert.equal(m.rects.length, 1);
  near(m.rects[0].x, 100 / 612); near(m.rects[0].y, 80 / 612); near(m.rects[0].w, 90 / 612); near(m.rects[0].h, 15 / 612);
  near(m.y, 80 / 612);
  assert.equal(m.side, 'left');
  assert.equal(m.note, 'A note');
  assert.equal(m.pos, null);
  assert.match(m.text, /Plants/);
  assert.equal(m.style.highlight, 'yellow');
  assert.deepEqual(Object.keys(m).sort(), ['id', 'note', 'pos', 'rects', 'side', 'style', 'text', 'y']);
  // the same file again: the same id
  const again = await hl.importHighlights({ bytes, chromeRoot: path.join(tmp(), 'none') });
  assert.equal(again.marks['1'][0].id, m.id);
});

test('embedded: a pdf with no annotations, and bytes that are no pdf, give no marks and do not throw', async () => {
  const plain = await hl.importHighlights({ bytes: makePdf({ lines: LINES }), chromeRoot: path.join(tmp(), 'none') });
  assert.deepEqual(plain.marks, {});
  const junk = await hl.importHighlights({ bytes: Buffer.from('not a pdf at all'), chromeRoot: path.join(tmp(), 'none') });
  assert.deepEqual(junk.marks, {});
  assert.ok(junk.notes.length > 0);
  const none = await hl.importHighlights({});
  assert.deepEqual(none.marks, {});
});

/* ------------------------------------------------------------------ snappy and CRC */
test('crc32c: the standard check value', () => {
  assert.equal(hl.crc32c(Buffer.from('123456789')), 0xe3069283);
});

test('snappy: a literal, a 1-byte-offset copy and a 2-byte-offset copy (overlapping)', () => {
  // "abcd" literal, copy 8 from 4 back (overlaps itself), copy 3 from 12 back with a 2-byte offset → 15 bytes
  const block = Buffer.from([15, 0x0c, ...Buffer.from('abcd'), 0x11, 0x04, (3 - 1) << 2 | 2, 12, 0]);
  assert.equal(hl.snappyUncompress(block).toString(), 'abcdabcdabcdabc');
  assert.throws(() => hl.snappyUncompress(Buffer.from([4, 0x01, 0x09])), RangeError); // a copy before any output
});

/* ------------------------------------------------------------------ a LevelDB written by hand */
const vint = (n) => { const out = []; while (n >= 0x80) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); } out.push(n); return Buffer.from(out); };
const u16be = (s) => { const b = Buffer.from(s, 'utf16le'); b.swap16(); return b; };
const idbStringKey = (s) => Buffer.concat([Buffer.from([1]), vint(s.length), u16be(s)]);
const recordKey = (store, key) => Buffer.concat([Buffer.from([0, 1, store, 1]), idbStringKey(key)]);
const nameKey = (store) => Buffer.from([0, 1, 0, 0, 50, store, 0]);
// version 1, Blink's envelope (0xFF 0x15 and a 0xFE trailer of 12 bytes), then V8's own bytes
const blinkValue = (value, v8bytes = v8.serialize(value)) => Buffer.concat([vint(1), Buffer.from([0xff, 0x15, 0xfe]), Buffer.alloc(12), v8bytes]);

function batch(seq, puts) {
  const parts = [Buffer.alloc(12)];
  parts[0].writeBigUInt64LE(BigInt(seq), 0); parts[0].writeUInt32LE(puts.length, 8);
  for (const [k, v] of puts) parts.push(v == null ? Buffer.concat([Buffer.from([0]), vint(k.length), k]) : Buffer.concat([Buffer.from([1]), vint(k.length), k, vint(v.length), v]));
  return Buffer.concat(parts);
}
function logFile(batches) {
  return Buffer.concat(batches.map((data) => {
    const head = Buffer.alloc(7);
    head.writeUInt32LE(hl.maskCrc(hl.crc32c(Buffer.from([1]), data)), 0); head.writeUInt16LE(data.length, 4); head[6] = 1;
    return Buffer.concat([head, data]);
  }));
}
// snappy with literals only, in runs of up to 60 bytes (the one-byte tag form): valid input for any snappy reader
const snappyLiteral = (raw) => {
  const parts = [vint(raw.length)];
  for (let i = 0; i < raw.length; i += 60) { const run = raw.subarray(i, i + 60); parts.push(Buffer.from([(run.length - 1) << 2]), run); }
  return Buffer.concat(parts);
};
function block(entries) {
  const parts = entries.map(([k, v]) => Buffer.concat([vint(0), vint(k.length), vint(v.length), k, v]));
  const restarts = Buffer.alloc(8); restarts.writeUInt32LE(0, 0); restarts.writeUInt32LE(1, 4);
  return Buffer.concat([...parts, restarts]);
}
function withTrailer(raw, type) {
  const t = Buffer.alloc(5); t[0] = type; t.writeUInt32LE(hl.maskCrc(hl.crc32c(raw, Buffer.from([type]))), 1);
  return Buffer.concat([raw, t]);
}
function tableFile(puts, seq) {
  const ikeys = puts.map(([k, v], i) => { const t = Buffer.alloc(8); t.writeBigUInt64LE((BigInt(seq + i) << 8n) | 1n, 0); return [Buffer.concat([k, t]), v]; }).sort((a, b) => Buffer.compare(a[0], b[0]));
  const data = snappyLiteral(block(ikeys));
  const dataPart = withTrailer(data, 1);
  const meta = withTrailer(block([]), 0);
  const index = withTrailer(block([[ikeys[ikeys.length - 1][0], Buffer.concat([vint(0), vint(data.length)])]]), 0);
  const footer = Buffer.alloc(48);
  Buffer.concat([vint(dataPart.length), vint(meta.length - 5), vint(dataPart.length + meta.length), vint(index.length - 5)]).copy(footer, 0);
  footer.writeBigUInt64LE(0xdb4775248b80fb57n, 40);
  return Buffer.concat([dataPart, meta, index, footer]);
}

const NAMES = [[1, 'SyncedToServerTs'], [2, 'CitationIdToPdfIds'], [3, 'PrimaryPdfIdToRemoteUrls'], [4, 'Highlight'], [5, 'PendingUpdates']];
const shortHash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
const record = (serverId, pageIndex, bounds, text, extra = {}) => ({ serverId, colorId: 2, text, comment: '', pageHighlightBoundsList: [{ pageIndex, bounds: bounds.map((b) => ({ angle: 0, ...b })) }], serverTs: 1, ...extra });

/** A Chrome folder with one profile whose Scholar store holds `highlights` for the pdf `bytes`. */
function chromeWith(bytes, highlights, { table = false, extraLog = [] } = {}) {
  const root = tmp();
  const dir = path.join(root, 'Default', hl.SCHOLAR_IDB);
  fs.mkdirSync(dir, { recursive: true });
  const hash = shortHash(bytes), textId = 'f'.repeat(32);
  const meta = NAMES.map(([id, name]) => [nameKey(id), u16be(name)]);
  const citation = [recordKey(2, '7'), blinkValue({ pdfIds: [hash, textId], pdfIdsList: [[hash, textId]] })];
  const hls = highlights.map((h) => [recordKey(4, `${hash}:${h.serverId}`), blinkValue(h)]);
  const other = [recordKey(4, `${'0'.repeat(32)}:1`), blinkValue(record(1, 0, [{ left: 0, top: 0, width: 10, height: 10 }], 'another paper'))];
  if (table) {
    fs.writeFileSync(path.join(dir, '000005.ldb'), tableFile([...meta, citation, ...hls, other], 1));
    fs.writeFileSync(path.join(dir, '000006.log'), logFile(extraLog));
  } else {
    fs.writeFileSync(path.join(dir, '000003.log'), logFile([batch(1, meta), batch(1 + meta.length, [citation, other]), batch(10, hls), ...extraLog]));
  }
  for (const f of ['CURRENT', 'LOCK', 'LOG', 'MANIFEST-000001']) fs.writeFileSync(path.join(dir, f), '');
  return { root, dir, hash };
}

// Line 1's text item is the page's anchor (the first inside the page less 6%), so a box at (0, 0) relative to it is
// line 1, and one 20 points lower is line 2.
const LINE1 = { left: 0, top: 0, width: 150, height: 12 };
const LINE2 = { left: 0, top: 20, width: 130, height: 12 };

test('scholar: a highlight comes back for the pdf whose byte hash it is filed under, and not for another', async () => {
  const bytes = makePdf({ lines: LINES });
  const { root } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar', { comment: 'why sugar?' }), record(42, 0, [LINE2], 'while roots drink the rain', { colorId: 4 })]);
  const tmpRoot = tmp();
  const out = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot });
  assert.equal(out.counts.scholar, 2);
  assert.equal(out.counts.moved, 0);
  assert.equal(out.counts.dropped, 0);
  const [a, b] = out.marks['1'];
  assert.equal(a.id, 'scholar-41');
  assert.equal(a.note, 'why sugar?');
  assert.equal(b.note, null);
  near(a.rects[0].x, 100 / 612, 1e-6);
  assert.ok(a.rects[0].y > 75 / 612 && a.rects[0].y < 92 / 612, `line 1's top ${a.rects[0].y * 612}`);
  near(b.rects[0].y - a.rects[0].y, 20 / 612, 1e-6);
  assert.equal(a.style.highlight, 'green'); // Scholar's colour 2 (#91edd0)
  assert.equal(b.style.highlight, 'pink'); // its colour 4 (#f8bfbf)
  assert.deepEqual(fs.readdirSync(tmpRoot), [], 'the temporary copy is gone');
  // another pdf: nothing of these
  const other = await hl.importHighlights({ bytes: makePdf({ lines: LINES.slice(1) }), chromeRoot: root, tmpRoot });
  assert.equal(other.counts.scholar, 0);
  assert.deepEqual(other.marks, {});
});

test('scholar: read from a snappy-compressed table, with a later log entry overriding a key', async () => {
  const bytes = makePdf({ lines: LINES });
  const hash = shortHash(bytes);
  const newer = batch(100, [[recordKey(4, `${hash}:42`), blinkValue(record(42, 0, [LINE2], 'while roots drink the rain', { comment: 'edited' }))]]);
  const { root } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar'), record(42, 0, [LINE2], 'while roots drink the rain')], { table: true, extraLog: [newer] });
  const out = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot: tmp() });
  assert.equal(out.counts.scholar, 2);
  assert.equal(out.marks['1'].find((m) => m.id === 'scholar-42').note, 'edited');
});

test('scholar: boxes that miss their text move to where the text is; text that is nowhere is dropped', async () => {
  const bytes = makePdf({ lines: LINES });
  const { root } = chromeWith(bytes, [
    record(51, 0, [{ left: 0, top: 400, width: 100, height: 12 }], 'and leaves breathe out the air we need'),
    record(52, 0, [LINE1], 'words that this page never prints anywhere'),
  ]);
  const out = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot: tmp() });
  assert.equal(out.counts.scholar, 1);
  assert.equal(out.counts.moved, 1);
  assert.equal(out.counts.dropped, 1);
  const m = out.marks['1'].find((x) => x.id === 'scholar-51');
  assert.ok(m.rects[0].y > 92 / 612 && m.rects[0].y < 132 / 612, `line 3's top ${m.rects[0].y * 612}`);
  near(m.rects[0].x, 100 / 612, 0.002);
});

test('scholar: a value V8 here cannot read is skipped and said, never thrown', async () => {
  const bytes = makePdf({ lines: LINES });
  const hash = shortHash(bytes);
  const future = batch(200, [[recordKey(4, `${hash}:61`), blinkValue(null, Buffer.from([0xff, 0x7f, 0x6f, 0x7b, 0x00]))]]);
  const { root } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar')], { extraLog: [future] });
  const out = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot: tmp() });
  assert.equal(out.counts.scholar, 1);
  assert.ok(out.notes.some((n) => /could not be read/.test(n)), out.notes.join(' | '));
});

test('embedded and Scholar together: embedded first, both kept', async () => {
  const bytes = makePdf({ lines: LINES, annots: [{ quads: [100, 692, 250, 692, 100, 677, 250, 677], color: [0, 0, 1] }] });
  const { root } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar')]);
  const out = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot: tmp(), style: { font: 'serif', ink: 'auto', highlight: 'yellow', highlightStyle: 'flat' } });
  assert.deepEqual(out.marks['1'].map((m) => m.id.split('-')[0]), ['pdf', 'scholar']);
  assert.equal(out.marks['1'][0].style.highlight, 'blue');
  assert.equal(out.marks['1'][0].style.font, 'serif'); // the paper's style, its colour from the source
});

test('broken stores: garbage files, a missing Chrome folder and a cut log give no marks and do not throw', async () => {
  const bytes = makePdf({ lines: LINES });
  const garbage = tmp();
  const gdir = path.join(garbage, 'Default', hl.SCHOLAR_IDB);
  fs.mkdirSync(gdir, { recursive: true });
  fs.writeFileSync(path.join(gdir, '000003.log'), crypto.randomBytes(5000));
  fs.writeFileSync(path.join(gdir, '000004.ldb'), crypto.randomBytes(3000));
  const g = await hl.importHighlights({ bytes, chromeRoot: garbage, tmpRoot: tmp() });
  assert.deepEqual(g.marks, {});
  const missing = await hl.importHighlights({ bytes, chromeRoot: path.join(garbage, 'nope'), tmpRoot: tmp() });
  assert.deepEqual(missing.marks, {});
  const { root, dir } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar')]);
  const log = path.join(dir, '000003.log');
  fs.writeFileSync(log, fs.readFileSync(log).subarray(0, fs.statSync(log).size - 9)); // the highlights' batch cut short
  const cut = await hl.importHighlights({ bytes, chromeRoot: root, tmpRoot: tmp() });
  assert.deepEqual(cut.marks, {});
  // a flipped byte: the record fails its CRC and is skipped
  const { root: root2, dir: dir2 } = chromeWith(bytes, [record(41, 0, [LINE1], 'Plants turn sunlight into sugar')]);
  const log2 = path.join(dir2, '000003.log');
  const b2 = fs.readFileSync(log2); b2[b2.length - 3] ^= 0xff; fs.writeFileSync(log2, b2);
  const flipped = await hl.importHighlights({ bytes, chromeRoot: root2, tmpRoot: tmp() });
  assert.deepEqual(flipped.marks, {});
  assert.ok(flipped.notes.some((n) => /damaged/.test(n)));
});
