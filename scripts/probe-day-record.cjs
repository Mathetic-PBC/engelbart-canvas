'use strict';

// A real Chat run against the person's own quick notes and voice recordings (2026-12-05, src/main/bart/day-record.cjs):
// does it search them unprompted, does it stay out of the importer's .omi-import, and do its citations hold?
//
//   node scripts/probe-day-record.cjs "what books was I picking up at the library today?" ["another question" …]
//
// Runs the real CLI on the person's subscription (Sonnet high, as the quick capture bar asks). The data root is a scratch
// one, deleted at the end: a project with one empty workspace, a copy of the real quick notes as its daily notes, and the
// real recordings' folder as a library folder (read where it is, never written). The app's own data root is only read
// (assets/daily), so the probe runs beside the app.
//
// ENGELBART_PROBE_NOTES and ENGELBART_PROBE_VOICE name other folders; ENGELBART_PROBE_AGENT=bar asks from no project.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const db = require('../src/main/store/db.cjs');
const { ensureHome } = require('../src/main/store/home.cjs');
const projects = require('../src/main/store/projects.cjs');
const daily = require('../src/main/store/daily.cjs');
const models = require('../src/main/bart/models.cjs');
const { createBart } = require('../src/main/bart/ask.cjs');
const { toolCallsOf } = require('../src/main/bart/runlog.cjs');
const { HELD } = require('../src/main/bart/day-record.cjs');

const NOTES = process.env.ENGELBART_PROBE_NOTES || path.join(os.homedir(), '.engelbart', 'assets', 'daily');
const VOICE = process.env.ENGELBART_PROBE_VOICE || path.join(os.homedir(), 'personal', 'Omi');
const BAR = process.env.ENGELBART_PROBE_AGENT === 'bar';

async function main() {
  const questions = process.argv.slice(2);
  if (!questions.length) { console.error('Give at least one question.'); process.exitCode = 2; return; }
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-probe-days-'));
  const layout = ensureHome(homeDir);
  const ctx = { homeDir, root: layout.root, dataRoot: layout.root, libraryDb: await db.openLibraryDb(layout.root) };
  try {
    const project = await projects.createProject(ctx, { name: 'Probe' });
    const workspace = await projects.createWorkspace(ctx, project.id, { name: 'Scratch' });
    const into = path.join(ctx.dataRoot, daily.DAILY_DIR);
    fs.mkdirSync(into, { recursive: true });
    let copied = 0;
    for (const name of fs.readdirSync(NOTES).filter((file) => /^\d{2}-\d{2}-\d{4}\.md$/.test(file))) {
      const file = path.join(into, name);
      fs.copyFileSync(path.join(NOTES, name), file);
      await ctx.libraryDb.insert({ id: randomUUID(), name: name.slice(0, -3), type: 'md', tags: ['note', daily.DAILY_TAG], path: file, folder_path: null, project_id: null });
      copied += 1;
    }
    await ctx.libraryDb.insert({ id: randomUUID(), name: path.basename(VOICE), type: 'folder', tags: [], path: null, folder_path: VOICE, project_id: null });
    console.log(`scratch root ${ctx.dataRoot}; ${copied} quick notes copied; recordings read at ${VOICE}`);

    const events = [], amended = [];
    const runLog = { start: () => {}, event: (id, event) => events.push(event), finish: () => {}, amend: (id, more) => amended.push(more) };
    const bart = createBart({ readModels: () => models.loadModels(ctx.dataRoot), runDirectory: path.join(homeDir, 'runs'), codexHome: path.join(homeDir, 'codex'), runLog });
    for (const question of questions) {
      events.length = 0; amended.length = 0;
      const askId = randomUUID(), started = Date.now();
      let ref, out;
      if (BAR) {
        const today = (await daily.ensureDaily(ctx)).row;
        ref = { kind: 'note', id: today.id };
        const before = fs.existsSync(today.path) ? fs.readFileSync(today.path, 'utf8') : '';
        await projects.writeDoc(ctx, null, ref, `${before}\n## probe\n@chat ${question}\n`);
        out = await bart.ask(ctx, null, { askId, ref, workspaceId: null, text: question, turns: [], choice: null, agent: 'bart', fixedStart: true, found: [] });
      } else {
        ref = { kind: 'workspace', workspaceId: workspace.id };
        await projects.writeDoc(ctx, project.id, ref, `@bart ${question}\nbart~> ${askId}\n`);
        out = await bart.ask(ctx, project.id, { askId, ref, workspaceId: workspace.id, text: question, turns: [], choice: null, agent: 'bart', fixedStart: true });
      }
      const calls = events.flatMap(toolCallsOf);
      const asked = calls.filter((call) => call.name && call.input);
      const results = calls.filter((call) => call.done).map((call) => JSON.stringify(call.result || ''));
      console.log(`\n===== ${question}`);
      console.log(`${((Date.now() - started) / 1000).toFixed(1)} s · ${out.meta.level.name} ${out.meta.level.effort} · ${asked.length} tool calls`);
      for (const call of asked) console.log(`  ${call.name} ${JSON.stringify(call.input).slice(0, 260)}`);
      const held = asked.filter((call) => JSON.stringify(call.input).includes(HELD)).length, seen = results.filter((text) => text.includes(HELD)).length;
      console.log(`  ${HELD}: named in ${held} calls, shown in ${seen} of ${results.length} results`);
      for (const more of amended) if (more.citations) console.log(`  citations kept ${more.citations.kept.length} ${JSON.stringify(more.citations.kept.map((kept) => [kept.label, path.basename(kept.address || ''), kept.cite]))}; dropped ${JSON.stringify(more.citations.dropped.map((dropped) => [dropped.reason, path.basename(dropped.address || '')]))}`);
      console.log(out.lines.join('\n'));
    }
  } finally {
    await db.closeAll();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
