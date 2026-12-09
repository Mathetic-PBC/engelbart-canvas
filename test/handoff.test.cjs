'use strict';

// Agents passing a line to one another (2026-12-05, src/main/bart/handoff.cjs), and an answer kept whole however long.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readHandoff, handoffRules, handedBlock, askWithHandoffs, HANDOFF_SURE } = require('../src/main/bart/handoff.cjs');
const { climb, firstMessage } = require('../src/main/bart/ask.cjs');
const { replyLines, answerText } = require('../src/main/bart/reply.cjs');

const STEPS = [{ name: 'Sonnet', effort: 'medium', model: 's' }, { name: 'Opus', effort: 'high', model: 'o' }];
const scripted = (replies) => {
  const sent = [];
  return { sent, turn: async ({ message }) => { sent.push(message); return { session: 's1', text: replies.shift() }; } };
};

test('a pass is read: the agent by any of its names, how sure, and why', () => {
  assert.deepEqual(readHandoff('HANDOFF: create 0.95 they asked for a page, which only Create makes'), { to: 'create', sure: 0.95, why: 'they asked for a page, which only Create makes' });
  assert.deepEqual(readHandoff('HANDOFF: @chat 1 — a question, not a thing to make'), { to: 'bart', sure: 1, why: 'a question, not a thing to make' });
  assert.deepEqual(readHandoff('handoff: Discover .9: the literature'), { to: 'discover', sure: 0.9, why: 'the literature' });
  assert.equal(readHandoff('HANDOFF: create').sure, 0, 'no number: not sure at all');
  assert.equal(readHandoff('I cannot do that, HANDOFF: create 0.95 x'), null, 'only a reply that is the pass');
  assert.equal(readHandoff('HANDOFF: build 0.99 x'), null, 'Build is no agent to pass to');
  assert.equal(HANDOFF_SURE, 0.9);
});

test('climb: a pass sure enough, where passes are allowed, ends the run there', async () => {
  const { sent, turn } = scripted(['HANDOFF: create 0.96 a page is Create\'s']);
  const out = await climb({ steps: STEPS, pinned: false, first: (level) => `${level} q`, turn, hand: { from: 'discover', allowed: true } });
  assert.deepEqual(out.handoff, { to: 'create', sure: 0.96, why: 'a page is Create\'s' });
  assert.equal(sent.length, 1, 'nothing more is asked of it');
});

test('climb: a pass not sure enough, or where it may not, is refused once; the agent then does it', async () => {
  for (const [hand, reply, said] of [
    [{ from: 'discover', allowed: true }, 'HANDOFF: create 0.7 maybe', /less than 0\.9 sure/],
    [{ from: 'bart', allowed: false }, 'HANDOFF: create 0.99 a page', /cannot be handed off here/],
    [{ from: 'create', allowed: true }, 'HANDOFF: create 0.99 me', /cannot be handed off here/],
    [null, 'HANDOFF: create 0.99 a page', /cannot be handed off here/],
  ]) {
    const { sent, turn } = scripted([reply, 'The answer itself.']);
    const out = await climb({ steps: STEPS, pinned: false, first: (level) => `${level} q`, turn, hand });
    assert.equal(out.handoff, undefined);
    assert.equal(out.text, 'The answer itself.');
    assert.equal(out.level.name, 'Sonnet', 'not moved up');
    assert.match(sent[1], said);
    assert.match(sent[1], /Do it yourself now, as well as you can, and do not reply with HANDOFF again\./);
  }
  const { turn } = scripted(['HANDOFF: create 0.5 a page', 'HANDOFF: create 0.5 a page, really']);
  const out = await climb({ steps: STEPS, pinned: false, first: (level) => `${level} q`, turn, hand: { from: 'bart', allowed: true } });
  assert.equal(out.text, 'This is Create\'s to do: a page, really', 'passed twice: said, not a raw HANDOFF line');
});

test('climb: moving up still works beside it', async () => {
  const { turn } = scripted(['ESCALATE: too hard', 'Done at Opus.']);
  const out = await climb({ steps: STEPS, pinned: false, first: (level) => `${level} q`, turn, hand: { from: 'bart', allowed: true } });
  assert.equal(out.text, 'Done at Opus.');
  assert.equal(out.level.name, 'Opus');
});

test('the wrapper asks the agent it was passed to, the same line, told who passed it; that agent cannot pass it on', async () => {
  const calls = [], progress = [];
  const askOne = async (ctx, projectId, input) => {
    calls.push(input);
    return input.agent === 'discover' ? { handoff: { to: 'create', sure: 0.95, why: 'a page' } } : { lines: ['bart> Done.'], ranAs: `${input.askId}-${input.agent}` };
  };
  const out = await askWithHandoffs(askOne, {}, 'p1', { askId: 'a1', agent: 'discover', text: 'make me a page of these papers', turns: [], choice: { name: 'Opus' } }, { onProgress: (p) => progress.push(p) });
  assert.deepEqual(out, { lines: ['bart> Done.'], ranAs: 'a1-create' });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { askId: 'a1', agent: 'create', text: 'make me a page of these papers', turns: [], choice: null, handed: { from: 'discover', why: 'a page' } });
  assert.equal(progress[0].agent, 'create', 'the pending row names the agent now working');
  assert.equal(progress[0].activity, 'Discover handed this to Create');
});

test('what each agent is told, and what a handed line carries', () => {
  for (const agent of ['bart', 'brainstorm', 'discover', 'create']) {
    const rules = handoffRules(agent);
    assert.match(rules, /^# Handing off\n/);
    assert.match(rules, /at least 0\.9 sure/);
    assert.match(rules, /never hand it on/);
  }
  assert.match(handoffRules('discover'), /HANDOFF: <chat\|brainstorm\|create>/, 'never to itself');
  assert.match(handoffRules('bart'), /You are Chat\./);
  assert.equal(handoffRules('welcome'), '');
  assert.equal(handedBlock({ from: 'discover', why: 'a page' }), '<handed from="Discover">Discover read this request and passed it to you: a page. It is yours: do it, and do not hand it on.</handed>');
  const message = firstMessage({ context: { head: '<engelbart>\n</engelbart>', contextJson: '', mentionedFiles: '', documents: '' }, prior: [], question: 'make a page', resumed: false, handed: { from: 'discover', why: 'a page' }, agent: 'create' })('<level>x</level>');
  assert.ok(message.indexOf('<handed from="Discover">') < message.indexOf('<question>'));
});

test('the foot says who passed the line on', () => {
  const lines = replyLines('Made it.', { level: { name: 'Sonnet', effort: 'high' }, trail: [], ms: 41000, handed: { from: 'discover' } }, { agent: 'create' });
  assert.equal(lines.at(-1), 'bart> *Create · Sonnet · high · 41 s · handed over by Discover*');
});

test('an answer is kept whole however long (2026-12-05: it was cut at 12,000 characters)', () => {
  const long = Array.from({ length: 900 }, (_, n) => `Line ${n} of a long answer, written out in full.`).join('\n');
  assert.ok(long.length > 40000);
  assert.equal(answerText(long), long);
  assert.equal(replyLines(long, null).length, 900);
});
