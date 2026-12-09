'use strict';

// Real agents passing lines to one another (2026-12-05, src/main/bart/handoff.cjs): does an agent asked for another's
// work pass it on, sure, and does one asked for its own work keep it?
//
//   node scripts/probe-handoff.cjs [agent:line …]      (default: the four cases below)
//
// Runs the real CLI on the person's subscription, each line's first step as the models file has it, against a scratch data
// root deleted at the end (a project with one empty workspace). Nothing of the app's own data is read or written.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const models = require('../src/main/bart/models.cjs');
const { createBart } = require('../src/main/bart/ask.cjs');

const CASES = [
  ['discover', 'make me a one-page HTML page that explains what a feedback loop is, with a small diagram', 'create'],
  ['bart', 'make me an SVG diagram of a feedback loop', 'create'],
  ['create', 'what is the difference between a feedback loop and a feedforward loop?', 'bart'],
  ['bart', 'what is a feedback loop?', null],
];

async function main() {
  const cases = process.argv.length > 2 ? process.argv.slice(2).map((arg) => { const [agent, ...rest] = arg.split(':'); return [agent, rest.join(':'), '?']; }) : CASES;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-probe-handoff-'));
  const layout = ensureHome(homeDir);
  const ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  let wrong = 0;
  try {
    const project = await projects.createProject(ctx, { name: 'Probe' });
    const workspace = await projects.createWorkspace(ctx, project.id, { name: 'Scratch' });
    const records = new Map();
    const runLog = { start: (run) => records.set(run.id, { ...run }), event: () => {}, step: () => {}, finish: (id, end) => Object.assign(records.get(id) || {}, end), amend: (id, more) => Object.assign(records.get(id) || {}, more) };
    const bart = createBart({ readModels: () => models.loadModels(ctx.dataRoot), runDirectory: path.join(homeDir, 'runs'), codexHome: path.join(homeDir, 'codex'), runLog });
    for (const [agent, line, expect] of cases) {
      const askId = randomUUID(), started = Date.now(), ref = { kind: 'workspace', workspaceId: workspace.id };
      await projects.writeDoc(ctx, project.id, ref, `@${agent === 'bart' ? 'chat' : agent} ${line}\nbart~> ${askId}\n`);
      const progress = [];
      const out = await bart.ask(ctx, project.id, { askId, ref, workspaceId: workspace.id, text: line, turns: [], choice: null, agent }, { onProgress: (p) => { if (p.agent) progress.push(p.activity); } });
      const first = records.get(askId) || {}, handed = first.handedTo || null;
      const foot = out.lines.filter((l) => /^bart> \*/.test(l)).at(-1) || '';
      const ok = expect === '?' || (expect || null) === handed;
      if (!ok) wrong += 1;
      console.log(`\n===== @${agent} ${line}`);
      console.log(`${ok ? 'AS EXPECTED' : 'NOT AS EXPECTED'}: ${handed ? `passed to ${handed} (${(first.written || [''])[0]})` : 'kept'} · ${((Date.now() - started) / 1000).toFixed(1)} s`);
      if (progress.length) console.log(`  progress: ${progress.join(' | ')}`);
      console.log(`  foot: ${foot}`);
      console.log(out.lines.slice(0, 8).join('\n'));
    }
  } finally {
    await db.closeAll();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
  if (wrong) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
