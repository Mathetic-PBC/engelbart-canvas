'use strict';

// Reminders (board card `reminders`, 2026-12-11): the reader's third answer in the ⌘⌘ bar, the times a line gives, the
// file under the data root and its scheduling across restarts, and Chat's REMIND line. Hudson: without a time the bar
// shows a time pill, "it shouldn't default to the next day at 9 AM, that's stupid". The bar's own flow is
// scripts/smoke-capture-remind.cjs; this is everything under it, with stand-in clocks and timers.
process.env.TZ = 'America/Los_Angeles';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readWhen, remindsOutright, quickChoices, whenLabel } = require('../src/shared/capture-when.cjs');
const { createReminders, MAX_DELAY_MS } = require('../src/main/reminders.cjs');
const { takeReminders, reminderRules, fakeReminderLine } = require('../src/main/bart/remind.cjs');
const { parseKind, createFakeClassifier, CLASSIFY_PROMPT } = require('../src/main/capture/classify.cjs');

const NOW = new Date(2026, 11, 11, 14, 3); // Friday 11 December 2026, 2:03 PM

test('a line that asks to be reminded, and the time it gives', () => {
  for (const line of ['remind me to call Sam at 4pm', 'Remind me tomorrow', 'reminder: dentist friday 3pm', "don't let me forget the rent", 'ping me in 10 min', 'set a reminder for 5']) assert.equal(remindsOutright(line), true, line);
  for (const line of ['remind me what I decided about the venue', 'call Sam at 4pm', 'reminders app is broken', 'how do reminders work?']) assert.equal(remindsOutright(line), false, line);
  const cases = [
    ['remind me to call Sam at 4pm', 'Today, 4:00 PM', 'call Sam'],
    ['remind me to call Sam at 4', 'Today, 4:00 PM', 'call Sam'],
    ['remind me in 20 minutes to check the oven', 'Today, 2:23 PM', 'check the oven'],
    ['remind me in half an hour to stand up', 'Today, 2:33 PM', 'stand up'],
    ['reminder: dentist friday 3pm', 'Fri 18 Dec, 3:00 PM', 'dentist'],
    ['remind me about the grant on dec 14 at 10am', 'Mon 14 Dec, 10:00 AM', 'the grant'],
    ['remind me to stretch at 9', 'Tomorrow, 9:00 AM', 'stretch'],
    ['remind me to water the plants tonight', 'Today, 8:00 PM', 'water the plants'],
    ['remind me on 12/20 9:30am to pay rent', 'Sun 20 Dec, 9:30 AM', 'pay rent'],
    ['remind me next monday morning to review', 'Mon 14 Dec, 9:00 AM', 'review'],
    ['remind me tomorrow at 4 to leave', 'Tomorrow, 4:00 PM', 'leave'],
  ];
  for (const [line, when, text] of cases) {
    const read = readWhen(line, NOW);
    assert.ok(read.at, `${line}: a time`);
    assert.deepEqual([whenLabel(read.at, NOW), read.text], [when, text], line);
  }
  // no time: none made up. A day without a clock time is a day, not a time.
  const none = readWhen('remind me to buy oat milk', NOW);
  assert.deepEqual([none.at, none.day, none.text], [null, null, 'buy oat milk']);
  const day = readWhen('remind me tomorrow to send the deck', NOW);
  assert.deepEqual([day.at, day.day.toDateString(), day.text], [null, 'Sat Dec 12 2026', 'send the deck']);
});

test('the time pill: quick choices, none of them picked, and on the day the line named', () => {
  const plain = quickChoices(NOW);
  assert.deepEqual(plain.map((c) => c.label), ['In 1 hour', 'In 3 hours', 'This evening, 6 PM', 'Tomorrow, 9 AM']);
  assert.ok(plain.every((c) => c.at > NOW));
  assert.equal(plain.some((c) => c.picked), false);
  assert.deepEqual(quickChoices(new Date(2026, 11, 11, 17, 0)).map((c) => c.label), ['In 1 hour', 'In 3 hours', 'Tomorrow, 9 AM'], 'no evening once it is near');
  const onDay = quickChoices(NOW, new Date(2026, 11, 12));
  assert.deepEqual(onDay.map((c) => whenLabel(c.at, NOW)), ['Tomorrow, 9:00 AM', 'Tomorrow, 2:00 PM', 'Tomorrow, 6:00 PM']);
  assert.deepEqual(quickChoices(NOW, new Date(2026, 11, 11)).map((c) => c.label), ['Evening, 6 PM'], 'what is left of today');
});

// A clock and timers moved by hand.
function standIns(start) {
  let t = start.getTime(), seq = 0;
  const due = new Map();
  return {
    now: () => new Date(t),
    timers: { set: (fn, ms) => { const id = ++seq; due.set(id, { at: t + ms, fn }); return id; }, clear: (id) => { due.delete(id); } },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, d]) => d.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); t = next[1].at; next[1].fn();
      }
      t = end;
    },
    waiting: () => due.size,
  };
}

test('reminders in a JSON file under the data root: scheduled, shown when due, kept across a restart, late when missed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-reminders-'));
  const file = path.join(root, 'reminders.json');
  const clock = standIns(NOW), shown = [];
  const one = createReminders({ file, notify: (r) => shown.push(r), now: clock.now, timers: clock.timers });
  one.start();
  const soon = one.add({ text: 'call Sam', at: new Date(NOW.getTime() + 20 * 60_000), from: 'bar' });
  const later = one.add({ text: 'pay rent', at: new Date(NOW.getTime() + 3 * 86_400_000), from: 'bart' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.reminders.map((r) => [r.text, r.from, r.fired]), [['call Sam', 'bar', null], ['pay rent', 'bart', null]]);
  assert.throws(() => one.add({ text: 'x', at: new Date(NOW.getTime() - 3_600_000) }), /passed/);
  assert.throws(() => one.add({ text: '', at: new Date(NOW.getTime() + 60_000) }), /words/);
  assert.throws(() => one.add({ text: 'x', at: 'whenever' }), /not a time/);

  clock.advance(19 * 60_000);
  assert.equal(shown.length, 0, 'not before its time');
  clock.advance(60_000);
  assert.deepEqual(shown.map((r) => [r.text, r.late]), [['call Sam', false]], 'shown on time');
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).reminders.find((r) => r.id === soon.id).fired, 'marked shown in the file');

  // The app quits; the second reminder's time passes while it is closed; at launch it is shown, late.
  one.stop();
  clock.advance(4 * 86_400_000);
  const shown2 = [];
  const two = createReminders({ file, notify: (r) => shown2.push(r), now: clock.now, timers: clock.timers });
  two.start();
  assert.deepEqual(shown2.map((r) => [r.text, r.late]), [['pay rent', true]]);
  assert.equal(two.list().find((r) => r.id === later.id).late, true);
  assert.equal(shown2.length, 1, 'one already shown is not shown again');

  // One still ahead at launch is scheduled again, not shown.
  const ahead = two.add({ text: 'stretch', at: new Date(clock.now().getTime() + 3_600_000) });
  two.stop();
  const shown3 = [];
  const three = createReminders({ file, notify: (r) => shown3.push(r), now: clock.now, timers: clock.timers });
  three.start();
  assert.equal(shown3.length, 0);
  clock.advance(3_600_000);
  assert.deepEqual(shown3.map((r) => [r.id, r.late]), [[ahead.id, false]]);
  // taken back before its time: never shown
  const gone = three.add({ text: 'nothing', at: new Date(clock.now().getTime() + 60_000) });
  assert.equal(three.remove(gone.id), true);
  clock.advance(120_000);
  assert.equal(shown3.length, 1);
  three.stop();
});

test('a wait longer than a timer can hold is taken in parts; a file that cannot be read is moved aside, not lost', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engelbart-reminders-'));
  const file = path.join(root, 'reminders.json');
  const clock = standIns(NOW), shown = [];
  const r = createReminders({ file, notify: (x) => shown.push(x), now: clock.now, timers: clock.timers });
  r.start();
  r.add({ text: 'renew passport', at: new Date(NOW.getTime() + 60 * 86_400_000) });
  clock.advance(MAX_DELAY_MS);
  assert.equal(shown.length, 0, 'not shown when the first part of the wait ends');
  clock.advance(60 * 86_400_000 - MAX_DELAY_MS);
  assert.deepEqual(shown.map((x) => x.text), ['renew passport']);
  r.stop();

  fs.writeFileSync(file, '{ not json');
  const logged = [];
  const again = createReminders({ file, now: clock.now, timers: clock.timers, log: (line) => logged.push(line) });
  again.start();
  const aside = fs.readdirSync(root).filter((name) => name.startsWith('reminders.json.unreadable-'));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(root, aside[0]), 'utf8'), '{ not json');
  again.add({ text: 'new', at: new Date(clock.now().getTime() + 60_000) });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).reminders.length, 1);
  assert.match(logged[0], /could not be read/);
  again.stop();
});

test("Chat's REMIND line: set through the sink, taken out of the answer, said in its place", () => {
  const kept = [];
  const add = (input) => { if (input.at.getTime() < Date.now() - 60_000) throw new Error('That time has passed.'); kept.push(input); return { ...input, at: input.at.toISOString() }; };
  const out = takeReminders('I will.\n\nREMIND: in 2 hours | call Sam about the deck', { add });
  assert.equal(out.includes('REMIND:'), false);
  assert.match(out, /^I will\.\n\n\*Reminder set for [A-Z][a-z]+day \d+ [A-Z][a-z]+, \d+:\d\d [AP]M: call Sam about the deck\*$/);
  assert.deepEqual(kept.map((r) => [r.text, r.from]), [['call Sam about the deck', 'bart']]);
  assert.match(takeReminders('Ok.\nREMIND: whenever | x', { add }), /Reminder not set: "whenever" is not a time I can read/);
  assert.match(takeReminders('Ok.\nREMIND: 2001-01-01T09:00 | x', { add }), /Reminder not set \(That time has passed\): x/);
  assert.equal(takeReminders('No marker here.', { add }), 'No marker here.');
  assert.equal(takeReminders('REMIND: in 2 hours | x', { add: null }), 'REMIND: in 2 hours | x', 'no sink: as it came');
  // its instructions are the same on every run (no time in them), and say not to choose a time
  assert.equal(reminderRules(), reminderRules());
  assert.match(reminderRules(), /gave no time, ask them when; do not choose one/);
  assert.equal(fakeReminderLine('remind me to stretch in 2 minutes'), '\n\nREMIND: in 2 minutes | stretch');
  assert.equal(fakeReminderLine('what is a trail?'), '');
});

test("the reader's third answer", async () => {
  assert.equal(parseKind('{"kind":"remind"}'), 'remind');
  assert.equal(parseKind('remind'), 'remind');
  assert.match(CLASSIFY_PROMPT, /\{"kind":"remind"\}/);
  assert.equal(/"remember"[^\n]*remind me to/.test(CLASSIFY_PROMPT), false, '"remind me to…" is no longer kept as a note');
  const fake = createFakeClassifier({ readModels: () => null, delayMs: 1 });
  assert.equal((await fake('can you ping me about the rent')).kind, 'remind');
  assert.equal((await fake('what is a trail')).kind, 'question');
  assert.equal((await fake('buy oat milk')).kind, 'remember');
});
