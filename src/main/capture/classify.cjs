'use strict';

// Quick capture's reader (2026-11-18): the small model that says whether what was typed into the bar is a question to
// answer or a thing to keep. Hudson (the workspace "Quick capture of thoughts", Agent architecture): "When I put
// something in, a Haiku medium or Luna medium agent, depending on their model provider … should classify one of the
// following options: 1. Question 2. Remember", and (2026-11-18, of the first build, which read only the last
// character) "add this".
//
// One short run with no tools and no session, as a conversation's title is asked for (../bart/name-chat.cjs
// createQuickRun): the default provider's step in the models file (`capture`: Haiku medium on Claude Code, Luna medium
// on Codex; Settings › Models changes it), CLASSIFY_TIMEOUT_MS at most. It is asked only when the person did not say
// which it is: `/ask`, `/remember`, ⌘↵, the Ask Bart row and a project picked to save into all decide without it
// (./index.cjs kindOf).
//
// Claude Code takes four to six seconds to answer one line, nearly all of it starting up (measured 2026-11-18: 4.6 to
// 5.9 s for six lines on Haiku medium). So a run is started when the bar opens and held waiting for its input
// (createWarmRun: `--input-format stream-json`), and what is typed is sent to it when Enter is pressed: 1.6 to 1.7 s
// then. A bar closed without sending drops the run, which has asked the model nothing. Codex has no such mode here and
// is asked from cold.
//
// What goes wrong goes to "remember" (no CLI, signed out, offline, a reply that is neither, too slow): what was typed is
// then in today's note, where it can still be asked; a question answered that was meant as a note costs a run and
// nothing can take it back. The model is told the same: unsure is "remember".

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: spawnChild } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createQuickRun } = require('../bart/name-chat.cjs');
const { resolveShell, sanitizeEnvironment, loginShellArgs } = require('../terminal/launch.cjs');
const { scrubAgentSession } = require('../shell-rc.cjs');
const { NOT_THE_SUBSCRIPTION } = require('../context/summarizer.cjs');

const CLASSIFY_TIMEOUT_MS = 12_000;
// A run held ready answers in under two seconds; one that has not by then is given up for a run from cold.
const WARM_TIMEOUT_MS = 6000;
// A bar left open: the run held for it is dropped after this, and the next send starts from cold.
const WARM_IDLE_MS = 120_000;
// Lines read ahead of Enter for each time the bar opens (classify.prefetch): each is a run on the model.
const PREFETCH_MOST = 4;
const MAX_TYPED = 4000;

// Who the line is addressed to, not how it is phrased (2026-11-30, Hudson: "we need a less primitive way of questions
// than the literal presence of a question mark"): scored against the instructions of 2026-11-18 on his own November
// captures (prototype/PROTOTYPE.md on overnight-11-30/barreply), it found the questions he typed without a "?" that those let through as notes, and
// keeps his own tasks ("look into…", "fix…") and wishes for the app as notes.
// A third answer (2026-12-11, board card `reminders`): "remind", a line asking to be reminded at a time; what it says of
// the time is read by ../../shared/capture-when.cjs, not the model, and a line that opens by asking to be reminded
// ("remind me…") never reaches the model (./index.cjs saidKind).
const CLASSIFY_PROMPT = [
  'You sort one line a person typed into a quick-capture bar on their computer. The bar keeps notes in their daily note; it can also ask their assistant, which answers at once, and set a reminder that pops up on their computer. Reply with one JSON object and nothing else: {"kind":"question"}, {"kind":"remember"} or {"kind":"remind"}.',
  '',
  'Ask who the line is addressed to, not whether it ends in a question mark.',
  '"question": it is addressed to the assistant and wants an answer now. A question about anything, including their own notes and history ("did I…", "what was my…", "when did I…"). Or a request only an assistant could carry out on the spot: find, search, look up, check whether, see if anyone has, explain, define, teach me, compare, summarize, recommend, translate, compute. Question mark or not, capitals or not, typos and all.',
  '"remind": it asks for the computer to remind them of something, at a time or not: "remind me to…", "don\'t let me forget…", "ping me at 5 to…", "reminder: dentist friday 3pm", "nudge me tomorrow about the grant". Only when it asks to be reminded; a task with no such ask is "remember".',
  '"remember": it is addressed to themselves, kept for later. A task they will do themselves, even in the imperative or with a time ("fix the export", "send Sam the deck", "follow up with Ana", "look into standing desks", "figure out why the sync lags", "call mom at 6"). A wish or bug report about their software ("I should be able to…", "allow me to…", "add support for…", "X doesn\'t work"). An idea, plan, decision, log of what they did, feeling, quote, name, number, link or path. A question they are posing to themselves or to someone else later ("ask Ana whether…", "open question: …", "should I switch to X? revisit").',
  '',
  'Examples: "remind me in 20 min to take the bread out" → remind. "don\'t let me forget the rent on the 1st" → remind. "how long does sourdough proof in a cold fridge" → question. "find me papers on spaced repetition for adults" → question. "is there a mac app that records my screen locally?" → question. "what did I decide about the venue last week" → question. "buy oat milk" → remember. "the export button does nothing on big files, fix" → remember. "would people pay for this? think about it tomorrow" → remember. "look into a cheaper phone plan" → remember.',
  '',
  'When unsure, "remember". Never answer the line.',
].join('\n');

/** The step it runs on: the default provider's `capture` step, else that provider's first model at its lowest effort. */
function classifyStep(models) {
  if (!models || !models.providers) return null;
  const provider = models.providers[models.provider] ? models.provider : Object.keys(models.providers)[0];
  const entry = models.providers[provider];
  if (!entry || !entry.models) return null;
  const held = models.capture && models.capture.providers ? models.capture.providers[provider] : null;
  const key = held && entry.models[held.model] ? held.model : Object.keys(entry.models)[0];
  const efforts = Array.isArray(entry.efforts) ? entry.efforts : [];
  const effort = held && efforts.includes(held.effort) ? held.effort : efforts[0] || 'medium';
  return { provider, key, model: entry.models[key].id, name: entry.models[key].name || key, effort };
}

const KINDS = new Set(['question', 'remember', 'remind']);
/** 'question' | 'remember' | 'remind' from what the model said, or '' when it said none of them. */
function parseKind(raw) {
  const text = String(raw || '');
  for (const candidate of text.match(/\{[^{}]*\}/g) || []) {
    try {
      const kind = String(JSON.parse(candidate).kind || '').toLowerCase();
      if (KINDS.has(kind)) return kind;
    } catch { /* not that one */ }
  }
  const word = text.trim().toLowerCase().replace(/[^a-z]/g, '');
  return KINDS.has(word) ? word : '';
}

const typedInput = (text) => `<typed>\n${String(text || '').trim().slice(0, MAX_TYPED)}\n</typed>\n\nDo not answer it. Reply with the JSON object alone: {"kind":"question"}, {"kind":"remember"} or {"kind":"remind"}.`;

/**
 * A Claude Code run started ahead of what it will be asked, as createQuickRun's is (no tools, no session, the
 * subscription's sign-in) but reading its one message from stdin when it comes. → start(step) → { step, alive(),
 * ask(input) → what the model said ('' when nothing usable), drop() } | null (Codex, or a run that could not start).
 * What is typed goes down the pipe and is never on disk; the instructions' file is removed when the run ends.
 */
function createWarmRun({ environment = process.env, runDirectory, tools = null, spawn = spawnChild, timeoutMs = WARM_TIMEOUT_MS, idleMs = WARM_IDLE_MS, prompt = CLASSIFY_PROMPT } = {}) {
  return function start(step) {
    if (!step || step.provider !== 'anthropic') return null;
    let child = null, promptFile = null, over = false, buffer = '', settle = null, idle = null, limit = null;
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(idle); clearTimeout(limit);
      // Its stdin closed first (2026-12-10): Claude Code reading stream-json ends at EOF, whoever its parent is. The kill
      // reaches only the login shell, and a shell whose rc file wraps `claude` in a function (Hudson's ~/.zshrc) runs the
      // function instead of exec'ing, so the run lived on under it on a pipe never closed: 54 runs, 4.9 GB, in a day and a half.
      try { if (child && child.stdin) child.stdin.destroy(); } catch { /* gone */ }
      try { if (child) child.kill(); } catch { /* gone */ }
      try { if (promptFile) fs.unlinkSync(promptFile); } catch { /* none */ }
      if (settle) { const done = settle; settle = null; done(''); }
    };
    try {
      fs.mkdirSync(runDirectory, { recursive: true, mode: 0o700 });
      promptFile = path.join(runDirectory, `capture-warm-${randomUUID()}.system.md`);
      fs.writeFileSync(promptFile, prompt, { mode: 0o600 });
      const shell = resolveShell(environment), bin = tools && tools.binaryFor('claude');
      const base = sanitizeEnvironment(scrubAgentSession(environment));
      for (const key of NOT_THE_SUBSCRIPTION) delete base[key];
      const env = { ...base, ...(tools && tools.environment ? tools.environment() : {}), ...(bin ? { ENGELBART_CLAUDE_BIN: bin } : {}), ENGELBART_CAPTURE_MODEL: step.model, ENGELBART_CAPTURE_PROMPT: promptFile };
      // Every flag is a literal and every value arrives through the environment, as for a title (name-chat.cjs).
      const command = `exec ${bin ? '"$ENGELBART_CLAUDE_BIN"' : 'claude'} -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence --setting-sources "" --strict-mcp-config --tools "" --model "$ENGELBART_CAPTURE_MODEL" --effort ${/^[a-z]+$/.test(step.effort) ? step.effort : 'medium'} --system-prompt-file "$ENGELBART_CAPTURE_PROMPT"`;
      child = spawn(shell, loginShellArgs(shell, command, env), { cwd: runDirectory, env, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch { end(); return null; }
    child.on('error', end);
    child.on('close', end);
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
        let event = null;
        try { event = JSON.parse(line); } catch { continue; }
        if (!event || event.type !== 'result') continue;
        const said = !event.is_error && typeof event.result === 'string' ? event.result : '';
        if (settle) { const done = settle; settle = null; done(said); }
        end();
      }
    });
    idle = setTimeout(end, idleMs); if (idle.unref) idle.unref();
    return {
      step,
      alive: () => !over,
      ask(input) {
        if (over) return Promise.resolve('');
        clearTimeout(idle);
        return new Promise((resolve) => {
          settle = resolve;
          limit = setTimeout(end, timeoutMs);
          try { child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: String(input) } })}\n`); } catch { end(); }
        });
      },
      drop: end,
    };
  };
}

/**
 * → classify(text) → { kind: 'question' | 'remember' | 'remind', by: 'model' | 'fallback', model: { name, effort } | null, ms }.
 * `readModels()`: the list in force for quick capture (../index.cjs readModels('capture')). Never throws.
 */
function createClassifier({ readModels, environment = process.env, runDirectory = path.join(os.tmpdir(), 'engelbart-capture-runs'), codexHome = path.join(os.tmpdir(), 'engelbart-codex-home-capture'), codexAuthFile, run, spawn, tools = null, timeoutMs = CLASSIFY_TIMEOUT_MS, warmTimeoutMs = WARM_TIMEOUT_MS, now = Date.now, log = () => {} } = {}) {
  const quickRun = createQuickRun({ environment, runDirectory, codexHome, codexAuthFile, ...(run ? { run } : {}), tools, timeoutMs, prefix: 'capture' });
  const startWarm = createWarmRun({ environment, runDirectory, tools, ...(spawn ? { spawn } : {}), timeoutMs: warmTimeoutMs });
  const stepNow = () => { try { return classifyStep(readModels()); } catch { return null; } };
  let warmed = null;
  // A line read ahead (2026-11-22, Hudson: "find a way to make it faster"): the bar sends what is typed once the typing
  // rests, and it is read then, on the run held ready, while another run is started for Enter. Enter on the same words
  // takes what was said (often already back); on other words, the new run. One read ahead at a time, the latest words
  // kept for when it is back, and at most PREFETCH_MOST for each time the bar opens (each is a run on the model).
  let ahead = null, next = '', aheadCount = 0;
  // `text` read: the run started when the bar opened, when it is still there and on the step in force; else, or when it
  // says nothing usable, one from cold. What is held is taken before the first await, so a run can be started after it.
  async function read(text) {
    const step = stepNow();
    const model = step ? { name: step.name, effort: step.effort } : null;
    const held = warmed; warmed = null;
    if (!step) { if (held) held.drop(); return { kind: 'remember', by: 'fallback', model, warm: false }; }
    let kind = '', warm = false;
    if (held && held.alive() && held.step.model === step.model && held.step.effort === step.effort) { kind = parseKind(await held.ask(typedInput(text))); warm = !!kind; } else if (held) held.drop();
    if (!kind) kind = parseKind(await quickRun(step, CLASSIFY_PROMPT, typedInput(text)));
    return { kind: kind || 'remember', by: kind ? 'model' : 'fallback', model, warm, step };
  }
  async function classify(text) {
    const started = now();
    const typed = String(text || '').trim();
    if (next === typed) next = '';
    let out = null;
    if (typed && ahead && ahead.text === typed) {
      const held = ahead; ahead = null;
      out = await held.promise;
      if (out.by === 'model') out = { ...out, ahead: true }; else out = null; // read ahead but nothing usable: read again
    }
    if (!out && !typed) { const step = stepNow(); if (warmed) { warmed.drop(); warmed = null; } return { kind: 'remember', by: 'fallback', model: step ? { name: step.name, effort: step.effort } : null, ms: now() - started }; }
    if (!out) out = await read(typed);
    const { step, ...said } = out;
    const result = { ...said, ms: now() - started };
    log(`capture read as ${result.kind} (${result.by}${result.ahead ? ', read ahead' : result.warm ? ', held ready' : ''}${step ? `, ${step.name} ${step.effort}` : ''}, ${result.ms} ms)`);
    return result;
  }
  /** The bar opened: a run is started for what it may send. */
  classify.warm = () => { if (warmed && warmed.alive()) return; const step = stepNow(); warmed = step ? startWarm(step) : null; };
  /** What is typed so far, read ahead of Enter (the bar's typing rested on it). */
  classify.prefetch = (text) => {
    const typed = String(text || '').trim();
    if (!typed || (ahead && ahead.text === typed)) return false;
    if (ahead && !ahead.settled) { next = typed; return false; }
    if (aheadCount >= PREFETCH_MOST) return false;
    aheadCount += 1;
    const entry = { text: typed, settled: false, promise: null };
    entry.promise = read(typed).then((out) => {
      entry.settled = true;
      if (next && next !== typed) { const later = next; next = ''; classify.prefetch(later); }
      return out;
    });
    ahead = entry;
    classify.warm(); // a run ready for Enter on other words
    return true;
  };
  /** The bar closed with nothing for it to read. */
  classify.cool = () => { if (warmed) { warmed.drop(); warmed = null; } ahead = null; next = ''; aheadCount = 0; };
  return classify;
}

// What the scripted reader takes for a question (ENGELBART_BART_FAKE=1): a word that asks or requests at the start.
const FAKE_ASKS = /^(?:what|why|how|who|whom|whose|when|where|which|is|are|was|were|do|does|did|can|could|should|would|will|explain|define|summarize|summarise|compare|find|list|tell me|show me|look up)\b/i;
/** Scripted runs only: no model. */
function createFakeClassifier({ readModels, delayMs = 60 } = {}) {
  const read = async (text) => {
    let step = null;
    try { step = classifyStep(readModels()); } catch { step = null; }
    await new Promise((resolve) => { setTimeout(resolve, delayMs); });
    const typed = String(text || '').trim();
    const question = FAKE_ASKS.test(typed) && !/\b(?:revisit|todo|later)\b/i.test(typed);
    const remind = /\b(?:remind me|don'?t let me forget|ping me|nudge me)\b/i.test(typed);
    return { kind: remind ? 'remind' : question ? 'question' : 'remember', by: 'model', model: step ? { name: step.name, effort: step.effort } : null, ms: delayMs };
  };
  // Read ahead as the real one is (the latest line only), so a scripted run shows Enter taking what was read.
  let ahead = null;
  const classify = async (text) => {
    const typed = String(text || '').trim();
    if (ahead && ahead.text === typed) { const held = ahead; ahead = null; const started = Date.now(); return { ...(await held.promise), ahead: true, ms: Date.now() - started }; }
    return read(typed);
  };
  classify.prefetch = (text) => { const typed = String(text || '').trim(); if (!typed || (ahead && ahead.text === typed)) return false; ahead = { text: typed, promise: read(typed) }; return true; };
  classify.prefetched = () => (ahead ? ahead.text : '');
  classify.cool = () => { ahead = null; };
  return classify;
}

module.exports = { CLASSIFY_PROMPT, CLASSIFY_TIMEOUT_MS, WARM_TIMEOUT_MS, PREFETCH_MOST, classifyStep, parseKind, typedInput, createWarmRun, createClassifier, createFakeClassifier };
