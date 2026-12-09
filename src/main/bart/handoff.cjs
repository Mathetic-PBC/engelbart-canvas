'use strict';

// Agents handing a line to one another (2026-12-05, Hudson: "sometimes itll say i cant do that im research u need create,
// make it so the different types of agents can pass it off to one another if they feel it is necessary with very high
// confidence"). Bart, the router (./route.cjs), picks an agent before anything runs; this is the agent itself, once it has
// read the request, finding it is another's. Instead of answering "I can't, ask @create", it replies with one line,
//   HANDOFF: create 0.95 they asked for a page, which only Create makes
// and Engelbart asks that agent the same line, with the same documents and conversation, under the same pending answer:
// the person sees the second agent's answer, its foot saying who passed it on. A pass needs the agent to be at least
// HANDOFF_SURE sure; less, it is told to do what it can itself. An agent that was handed a line cannot pass it on, so a
// line is handed at most once. Not where an answer has a fixed place or form (a highlight's box, the quick capture bar,
// the Welcome walkthrough, a research box's search, a Build prompt Bart asked for): there it is told to answer itself.

const HANDOFF_SURE = 0.9;
// The agents by the names they are handed by, as the app calls them ('bart' is Chat).
const BY_TOKEN = { chat: 'bart', bart: 'bart', brainstorm: 'brainstorm', discover: 'discover', create: 'create' };
const NAMES = { bart: 'Chat', brainstorm: 'Brainstorm', discover: 'Discover', create: 'Create' };
const TOKEN_OF = { bart: 'chat', brainstorm: 'brainstorm', discover: 'discover', create: 'create' };
const HANDOFF_RE = /^HANDOFF:\s*@?(chat|bart|brainstorm|discover|create)\b\s*(\d*\.?\d+)?\s*[-—–:,]?\s*([\s\S]{0,400})$/i;
const HANDING = new Set(Object.keys(NAMES));

/** A reply that is a pass: → { to (the app's name), sure (0–1; 0 when it gave none), why } | null. */
function readHandoff(text) {
  const m = String(text || '').trim().match(HANDOFF_RE);
  if (!m) return null;
  const sure = Number(m[2]);
  return { to: BY_TOKEN[m[1].toLowerCase()], sure: Number.isFinite(sure) ? Math.min(1, Math.max(0, sure)) : 0, why: m[3].replace(/\s+/g, ' ').trim() };
}

const WHAT = {
  bart: 'answers questions, explains, evaluates choices, recommends, and finds things in the person\'s project, library, notes and days; writes a spec, a plan or a Build prompt when asked. It makes no files and changes nothing.',
  brainstorm: 'thinks a problem through with the person, as a conversation that asks questions back, for when they want to explore an idea rather than be given an answer.',
  discover: 'finds published research: searches the literature (Semantic Scholar and the web) and gives a reading guide to the papers.',
  create: 'makes one new thing as files, kept in the person\'s library: a document, a self-contained HTML page, a dataset, an SVG picture or chart, a small script. It changes nothing that exists.',
};

/** The section each agent's instructions end with: who the others are, and how and when to pass a line on. */
function handoffRules(agent) {
  if (!HANDING.has(agent)) return '';
  const others = Object.keys(NAMES).filter((id) => id !== agent).map((id) => `- ${NAMES[id]} (\`${TOKEN_OF[id]}\`) ${WHAT[id]}`);
  return `# Handing off

Engelbart has four agents. You are ${NAMES[agent]}. The others:
${others.join('\n')}

When the request is plainly another agent's work and not yours, the work it asks for being something only that agent does (where you would otherwise reply that you cannot do it, or that they should ask another agent), do not say so: hand it over. Reply with exactly one line, and nothing else:
HANDOFF: <${Object.values(TOKEN_OF).filter((token) => token !== TOKEN_OF[agent]).join('|')}> <how sure you are, from 0 to 1> <why, in one sentence>
Engelbart asks that agent the same request, with the same documents and conversation, and the person sees its answer. Hand off only when you are at least ${HANDOFF_SURE} sure that agent is the one the request needs. Anything less, do what you can yourself. Never hand off a request you can do, only because another agent might do it a little better. Decide this before you start working, and before moving up. A request that a <handed> block says another agent passed to you is yours: do it, and never hand it on.`;
}

/** The block a handed line carries before <question>: which agent passed it on, and why. '' for a line that was not. */
function handedBlock(handed) {
  if (!handed || !NAMES[handed.from]) return '';
  return `<handed from="${NAMES[handed.from]}">${NAMES[handed.from]} read this request and passed it to you${handed.why ? `: ${handed.why}` : ''}. It is yours: do it, and do not hand it on.</handed>`;
}

/** What an agent that tried to pass a line it may not (or is not sure enough of) is told next. */
function keepMessage(pass, allowed) {
  const reason = !allowed ? 'It cannot be handed off here.' : pass.sure < HANDOFF_SURE ? `You are less than ${HANDOFF_SURE} sure, so it is not handed off.` : 'It cannot be handed off here.';
  return `${reason} Do it yourself now, as well as you can, and do not reply with HANDOFF again.`;
}

/**
 * `askOne` with passes followed: when it answers { handoff: { to, why } }, the same line is asked of `to`, told who
 * passed it on (`handed`), its progress first saying so. `askOne(ctx, projectId, input, options)` is a Bart's own ask.
 */
async function askWithHandoffs(askOne, ctx, projectId, input, options = {}) {
  const out = await askOne(ctx, projectId, input, options);
  if (!out || !out.handoff) return out;
  const from = input.agent || 'bart', { to, why } = out.handoff;
  if (options.onProgress) options.onProgress({ agent: to, activity: `${NAMES[from]} handed this to ${NAMES[to]}`, log: true, name: '', effort: '', lines: [], trace: null, making: '' });
  return askOne(ctx, projectId, { ...input, agent: to, choice: null, handed: { from, why } }, options);
}

module.exports = { HANDOFF_SURE, HANDOFF_RE, NAMES, readHandoff, handoffRules, handedBlock, keepMessage, askWithHandoffs };
