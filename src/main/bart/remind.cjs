'use strict';

// Chat setting a reminder (board card `reminders`, 2026-12-11): from a note's @bart or a Bart chat, with no tools and no
// MCP. As a pass to another agent is one line (./handoff.cjs), a reminder is one line at the end of Chat's answer,
//   REMIND: tomorrow at 4pm | call Sam about the deck
// which main takes out of the answer (takeReminders, from ./ask.cjs climb) and hands to the reminders kept under the data
// root (../reminders.cjs, set as the sink by ../index.cjs). In its place the answer says what was set, or why not. Only
// Chat is told of it (reminderRules, from ./ask.cjs loadSystemPrompt), and only for a reminder the person asked for with
// a time: without one Chat asks when, as the bar's time pill does; nothing is set on a time Chat made up.
//
// The time is written as the person would say it and read by the bar's own reader of times (../../shared/capture-when.cjs
// readWhen), in this computer's time zone: Chat need not know the time now, its instructions stay the same from run to
// run, and a line typed into the bar and one Chat writes mean the same time. A full local time (2026-12-12T16:00) is read
// too. A time that reader cannot read is not set, and the answer says so.

const { readWhen } = require('../../shared/capture-when.cjs');

const REMIND_LINE_RE = /^[ \t>*_`]*REMIND:[ \t]*([^|\n]+?)[ \t]*\|[ \t]*([^\n]+?)[*_`]*[ \t]*$/gim;
const ISO_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/i;
const MOST = 5;

let sink = null;
/** Where a reminder Chat sets goes: `add({ text, at, from: 'bart' })` → the reminder kept (throws when it cannot be). */
function setReminderSink(add) { sink = typeof add === 'function' ? add : null; }

/** The section Chat's instructions end with. */
function reminderRules() {
  return `# Reminders

You can set a reminder for the person: Engelbart shows it on their computer at the time. Set one only when they ask to be reminded of something (or to be nudged, pinged, not to let them forget), and only at a time they gave or that plainly follows from what they said. If they asked for a reminder but gave no time, ask them when; do not choose one. To set it, end your answer with one line of its own:
REMIND: <when, as the person would say it: "in 20 minutes", "at 4pm", "tomorrow at 9am", "friday 3pm", "dec 14 at 10am"> | <what to remind them of, in a few words>
Engelbart reads the time in the person's own time zone, takes the line out, and says in its place that the reminder is set. Never write that line for any other reason.`;
}

/** "Saturday 12 December, 4:00 PM". */
const spoken = (date) => `${date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;

/** When a REMIND line says, as a Date, or null. */
function whenOf(said, now = new Date()) {
  const words = String(said || '').trim().replace(/^["'“]|["'”]$/g, '');
  if (ISO_RE.test(words)) { const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(words) ? words : words.replace(' ', 'T')); return Number.isNaN(d.getTime()) ? null : d; }
  return readWhen(words, now).at;
}

/**
 * `text` with each REMIND line set (through the sink) and replaced by what was done. → the text as the person reads it.
 * With no sink (a run outside the app, a test), the text is returned as it came.
 */
function takeReminders(text, { add = sink, now = () => new Date() } = {}) {
  const body = String(text || '');
  if (!add || !/REMIND:/i.test(body)) return body;
  let n = 0;
  return body.replace(REMIND_LINE_RE, (whole, when, words) => {
    n += 1;
    if (n > MOST) return '';
    const what = words.trim(), at = whenOf(when, now());
    if (!at) return `*Reminder not set: "${when.trim()}" is not a time I can read. ${what}*`;
    try {
      const kept = add({ text: what, at, from: 'bart' });
      return `*Reminder set for ${spoken(new Date(kept.at))}: ${kept.text}*`;
    } catch (error) {
      return `*Reminder not set (${String((error && error.message) || error).replace(/\.$/, '')}): ${what}*`;
    }
  }).replace(/\n{3,}/g, '\n\n').trim();
}

/** Scripted Chat (ENGELBART_BART_FAKE=1): a question asking to be reminded "in N minutes" ends with the line. */
function fakeReminderLine(question) {
  const m = /\bremind me\b.*?\b(in\s+\d+\s+min\w*)/i.exec(String(question || ''));
  if (!m) return '';
  const what = String(question).replace(/^.*?\bremind me\b\s*(?:to\s+)?/i, '').replace(/\s*\bin\s+\d+\s+min\w*/i, '').replace(/[?.]\s*$/, '').trim() || 'the thing';
  return `\n\nREMIND: ${m[1]} | ${what}`;
}

module.exports = { REMIND_LINE_RE, setReminderSink, reminderRules, takeReminders, fakeReminderLine, whenOf };
