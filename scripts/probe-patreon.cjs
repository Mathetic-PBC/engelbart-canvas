'use strict';

// A real agent run with the Patreon tools (2026-12-18, src/main/patreon/): does it reach for them when a question is
// about what a creator the person pays for wrote, and do its quotes of the posts hold?
//
//   ENGELBART_PATREON_DIR=<a folder the app or the tools fetched into> node scripts/probe-patreon.cjs "question" […]
//
// Runs the real CLI on the person's subscription (Chat's first step, as the app does). The data root is a scratch one,
// deleted at the end; the posts are only read. ENGELBART_PROBE_AGENT=brainstorm|create|discover asks that agent instead.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const models = require('../src/main/bart/models.cjs');
const { createBart } = require('../src/main/bart/ask.cjs');
const { toolCallsOf } = require('../src/main/bart/runlog.cjs');
const { defaultDir } = require('../src/main/patreon/mcp.cjs');

const POSTS = process.env.ENGELBART_PATREON_DIR || defaultDir();
const AGENT = process.env.ENGELBART_PROBE_AGENT || 'bart';

async function main() {
  const questions = process.argv.slice(2);
  if (!questions.length) { console.error('Give at least one question.'); process.exitCode = 2; return; }
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-probe-patreon-'));
  const layout = ensureHome(homeDir);
  const ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  try {
    const project = await projects.createProject(ctx, { name: 'Probe' });
    const workspace = await projects.createWorkspace(ctx, project.id, { name: 'Scratch' });
    console.log(`scratch root ${ctx.dataRoot}; posts read at ${POSTS}`);
    const events = [], amended = [];
    const runLog = { start: () => {}, event: (id, event) => events.push(event), finish: () => {}, amend: (id, more) => amended.push(more) };
    const bart = createBart({ readModels: () => models.loadModels(ctx.dataRoot), runDirectory: path.join(homeDir, 'runs'), codexHome: path.join(homeDir, 'codex'), runLog, patreonDir: POSTS });
    for (const question of questions) {
      events.length = 0; amended.length = 0;
      const askId = randomUUID(), started = Date.now();
      const ref = { kind: 'workspace', workspaceId: workspace.id };
      await projects.writeDoc(ctx, project.id, ref, `@${AGENT === 'bart' ? 'bart' : AGENT} ${question}\nbart~> ${askId}\n`);
      const out = await bart.ask(ctx, project.id, { askId, ref, workspaceId: workspace.id, text: question, turns: [], choice: null, agent: AGENT, fixedStart: true });
      const asked = events.flatMap(toolCallsOf).filter((call) => call.name && call.input);
      console.log(`\n===== ${question}`);
      console.log(`${((Date.now() - started) / 1000).toFixed(1)} s · ${out.meta.level.name} ${out.meta.level.effort} · ${asked.length} tool calls`);
      for (const call of asked) console.log(`  ${call.name} ${JSON.stringify(call.input).slice(0, 200)}`);
      for (const more of amended) if (more.citations) console.log(`  citations kept ${more.citations.kept.length} ${JSON.stringify(more.citations.kept.map((kept) => [kept.label, kept.address]))}; dropped ${JSON.stringify(more.citations.dropped.map((dropped) => [dropped.reason, dropped.address]))}`);
      console.log(out.lines.join('\n'));
    }
  } finally {
    await db.closeAll();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
