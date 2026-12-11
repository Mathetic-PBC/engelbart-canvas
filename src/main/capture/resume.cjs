'use strict';

// The bar's Resume (2026-12-11, Hudson: "add an always there pill that says resume, and it should basically just open the
// last command thing. We'll only show it if it was a Bart chat … because sometimes I'll accidentally close it"): the
// last conversation with Chat the bar had, while the last thing done in the bar was asking Chat. Something else done in
// the bar (a line kept, a page saved, another agent asked) lets it go. Held while the app runs; after a restart the
// conversation is in today's note.
//
// `held` is the conversation as ./index.cjs keeps it: { noteId, name, turns: [{ question, answer, id, body, names, foot,
// step }], live: { id, asked, step, lines, activity } | null } (`live`: the turn still being answered, as the bar was
// last told it).

// A mention as the bar showed it (`@Name`), not as it was sent (`@[Name](lib:id)`).
const shownAsked = (asked) => String(asked || '').replace(/@\[([^\]\n]+)\]\([^)\s]*\)/g, '@$1');

function createResume() {
  let last = null; // { key, held }
  return {
    /** Chat was asked from the bar: `held` is its conversation, under the bar's key `key`. */
    chat(key, held) { last = key && held ? { key, held } : null; },
    /** Something else was done in the bar. */
    other() { last = null; },
    /** Whether the pill shows: a conversation with a turn answered, or one being answered. */
    available() { const held = last && last.held; return !!(held && ((held.turns && held.turns.length) || held.live)); },
    /** The conversation, as the bar draws it again → { thread, noteId, name, turns, live } or null. */
    snapshot() {
      if (!this.available()) return null;
      const { key, held } = last;
      const turns = held.turns.map((turn, n) => ({
        id: String(turn.id || `${key}-${n}`),
        asked: shownAsked(turn.question),
        lines: Array.isArray(turn.body) ? turn.body : String(turn.answer || '').split('\n'),
        names: turn.names && typeof turn.names === 'object' ? turn.names : {},
        foot: turn.foot || '',
        step: turn.step || '',
      }));
      const live = held.live ? { id: String(held.live.id), asked: shownAsked(held.live.asked), lines: Array.isArray(held.live.lines) ? held.live.lines : [], step: held.live.step || '', activity: held.live.activity || '' } : null;
      return { thread: key, noteId: held.noteId || null, name: held.name || '', turns, live };
    },
  };
}

module.exports = { createResume, shownAsked };
