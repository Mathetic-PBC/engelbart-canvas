'use strict';

// node scripts/probe-capture-reader.cjs
// How long quick capture's reader takes to say whether a line is a question (src/main/capture/classify.cjs), on the real
// Claude Code CLI and the default `capture` step (Haiku, medium): a few short runs on the subscription, nothing kept.
// 2026-11-22, for Hudson's "find a way to make it faster".
//
//   warmSync     what classify.warm() holds the main process for (the bar shows only after it, before this round)
//   cold         a line read with no run held ready
//   warm@0       a line sent the moment the run was started (Enter pressed as the bar opens)
//   warm@Ns      a line sent N seconds after the run was started (the time spent typing)
//   ahead+Ns     the bar opened, 1.5 s of typing, the typing rests and the line is read ahead (classify.prefetch), then
//                Enter N seconds later on the same words
//   aheadOther   read ahead, then Enter on other words (the run started for Enter is used)
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createClassifier } = require('../src/main/capture/classify.cjs');
const { DEFAULT_MODELS } = require('../src/main/bart/models.cjs');

const runDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-reader-probe-'));
const classify = createClassifier({ readModels: () => DEFAULT_MODELS, runDirectory, log: () => {} });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();
const LINE = 'explain why spaced retrieval beats rereading';

(async () => {
  const out = { warmSync: [], cold: [], warm: {} };
  try {
    for (let i = 0; i < 3; i++) {
      const a = now(); classify.warm(); out.warmSync.push(Math.round((now() - a) * 10) / 10);
      classify.cool();
      await pause(200);
    }
    for (let i = 0; i < 2; i++) { const r = await classify(LINE); out.cold.push({ ms: r.ms, kind: r.kind, warm: r.warm }); }
    for (const wait of [0, 1500, 4000]) {
      classify.warm();
      await pause(wait);
      const r = await classify(LINE);
      out.warm[`@${wait}ms`] = { ms: r.ms, kind: r.kind, warm: r.warm };
    }
    for (const wait of [300, 1500]) {
      classify.warm();
      await pause(1500);
      classify.prefetch(LINE);
      await pause(wait);
      const r = await classify(LINE);
      out[`ahead+${wait}ms`] = { ms: r.ms, kind: r.kind, ahead: !!r.ahead };
      classify.cool();
    }
    classify.warm();
    await pause(1500);
    classify.prefetch(LINE);
    await pause(1500);
    const other = await classify(`${LINE} and interleaving`);
    out.aheadOther = { ms: other.ms, kind: other.kind, ahead: !!other.ahead, warm: other.warm };
    classify.cool();
    console.log(JSON.stringify({ ok: true, out }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error && error.stack ? error.stack : error), out }, null, 2));
    process.exitCode = 1;
  } finally {
    classify.cool();
    fs.rmSync(runDirectory, { recursive: true, force: true });
  }
})();
