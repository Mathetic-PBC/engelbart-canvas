'use strict';

// Reminders from the ⌘⌘ bar (board card `reminders`, 2026-12-11). Hudson: the reader gets a third answer besides ask
// and remember, remind, "the text, and a time when the line gives one"; without one the bar shows a time pill, "it
// shouldn't default to the next day at 9 AM, that's stupid". This is the part both sides read: whether a line asks
// outright to be reminded (no model needed, as a question that asks outright is asked at once), the time it gives, and
// the quick choices the time pill offers. All of it in the computer's own time zone, as a person says "at 4".
//
// A time is read only when the line says one plainly: a clock time ("at 4pm", "at 16:30", "noon"), a span from now
// ("in 20 minutes", "in 2 hours", "in 3 days"), or a day with a clock time ("tomorrow at 9", "friday 3pm", "dec 14 at
// 10am", "12/14 9:30am"). A day with no clock time ("tomorrow", "on friday") is no time: the pill is shown, its choices
// on that day. Nothing is guessed: what this does not read, the person picks.

// Asking outright to be reminded: these words at the start. "Remind me what I decided" asks a question, not this.
const REMIND_RE = /^(?:hey\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?(?:remind\s+me\b(?!\s+(?:what|who|whom|whose|how|why|when|where|which|whether|if)\b)|set\s+(?:a\s+)?reminder\b|reminder\s*[:\-—]|reminder\b(?=\s+(?:to|about|for|at|in|on|tomorrow|today|tonight))|don'?t\s+let\s+me\s+forget\b|ping\s+me\b|nudge\s+me\b)/i;
/** Whether the line asks outright to be reminded. */
const remindsOutright = (text) => REMIND_RE.test(String(text || '').trim());

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|sday|urday|rsday)?';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const UNIT_MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };
const WORD_NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45, half: 0.5 };

const dayIndex = (word) => DAYS.findIndex((day) => day.startsWith(String(word).toLowerCase().slice(0, 3)));
const at = (base, h, m) => { const d = new Date(base); d.setHours(h, m, 0, 0); return d; };
const dayOnly = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// A clock time: "4pm", "4 pm", "4:30pm", "16:30", "noon", "midnight", "9" (after "at"). → { h, m } | null
function clockOf(hour, minute, half, word) {
  if (word) return word.toLowerCase() === 'noon' ? { h: 12, m: 0 } : { h: 0, m: 0 };
  let h = Number(hour), m = minute ? Number(minute) : 0;
  if (!Number.isFinite(h) || h > 23 || m > 59) return null;
  const mer = half ? half.toLowerCase().replace(/\./g, '') : '';
  if (mer) { if (h < 1 || h > 12) return null; if (mer.startsWith('p') && h < 12) h += 12; if (mer.startsWith('a') && h === 12) h = 0; }
  return { h, m };
}

// The patterns, each → a match that says what it read. Order matters: the longer forms first.
const CLOCK = '(?:(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?|(noon|midnight))';
const SPAN_RE = new RegExp(`\\bin\\s+(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty-five|half)\\s+(?:an?\\s+)?(min(?:ute)?s?|hours?|hrs?|days?|weeks?)\\b`, 'i');
const HALF_HOUR_RE = /\bin\s+(?:a\s+)?half\s+(?:an\s+)?hour\b/i;
// "at 4pm", "at 16:30", "at noon"; a bare "4pm" / "4:30 pm" / "noon"; "16:30" alone.
const AT_CLOCK_RE = new RegExp(`\\b(?:at|by|@)\\s*${CLOCK}(?![\\d:/])`, 'i');
const BARE_CLOCK_RE = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?=\W|$)|\b(noon|midnight)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/i;
const PART_RE = /\b(this\s+morning|this\s+afternoon|this\s+evening|tonight|tomorrow\s+morning|tomorrow\s+afternoon|tomorrow\s+evening|tomorrow\s+night)\b/i;
const BARE_PART_RE = /\b(?:in\s+the\s+)?(morning|afternoon|evening|night)\b/i;
const TOMORROW_RE = /\b(tomorrow|tmrw|tmr)\b/i;
const TODAY_RE = /\b(today|later today)\b/i;
const WEEKDAY_RE = new RegExp(`\\b(?:on\\s+|this\\s+|next\\s+)?(${DAY_RE})\\b`, 'i');
const MONTH_DAY_RE = new RegExp(`\\b(?:on\\s+)?(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b|\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\b`, 'i');
const SLASH_DATE_RE = /\b(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
// The part of the day named, as the hour it means. Said by the person, so not a default.
const PART_HOUR = { morning: 9, afternoon: 14, evening: 18, tonight: 20, night: 20 };

/**
 * What a line says of when: → { at: Date | null (a time it plainly gives), day: Date | null (a day without a clock time,
 * midnight of it), text: the line without the words that said when nor those asking to be reminded }. `now`: a Date.
 */
function readWhen(line, now = new Date()) {
  let rest = String(line || '').trim();
  const cut = (m) => { rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; };
  let when = null, day = null, clock = null, part = null;

  const half = HALF_HOUR_RE.exec(rest);
  const span = half ? null : SPAN_RE.exec(rest);
  if (half) { when = new Date(now.getTime() + 30 * 60_000); cut(half); }
  else if (span) {
    const n = WORD_NUMBERS[span[1].toLowerCase()] ?? Number(span[1]);
    const unit = /^min/i.test(span[2]) ? 'minute' : /^h/i.test(span[2]) ? 'hour' : /^d/i.test(span[2]) ? 'day' : 'week';
    if (n > 0) { when = new Date(now.getTime() + n * UNIT_MS[unit]); cut(span); }
  }
  if (!when) {
    const p = PART_RE.exec(rest);
    if (p) {
      const words = p[1].toLowerCase().split(/\s+/), name = words[words.length - 1];
      part = PART_HOUR[name] ?? null;
      if (words[0] === 'tomorrow') { day = dayOnly(now); day.setDate(day.getDate() + 1); } else day = dayOnly(now);
      cut(p);
    }
    const md = MONTH_DAY_RE.exec(rest), sd = md ? null : SLASH_DATE_RE.exec(rest);
    if (!day && md) {
      const month = MONTHS.indexOf((md[1] || md[4]).toLowerCase().slice(0, 3)), date = Number(md[2] || md[3]);
      if (month >= 0 && date >= 1 && date <= 31) {
        day = new Date(now.getFullYear(), month, date);
        if (day < dayOnly(now)) day.setFullYear(day.getFullYear() + 1);
        cut(md);
      }
    } else if (!day && sd) {
      const month = Number(sd[1]) - 1, date = Number(sd[2]), year = sd[3] ? Number(sd[3].length === 2 ? `20${sd[3]}` : sd[3]) : now.getFullYear();
      if (month >= 0 && month < 12 && date >= 1 && date <= 31) {
        day = new Date(year, month, date);
        if (!sd[3] && day < dayOnly(now)) day.setFullYear(day.getFullYear() + 1);
        cut(sd);
      }
    }
    if (!day) {
      const t = TOMORROW_RE.exec(rest), td = t ? null : TODAY_RE.exec(rest), w = t || td ? null : WEEKDAY_RE.exec(rest);
      if (t) { day = dayOnly(now); day.setDate(day.getDate() + 1); cut(t); }
      else if (td) { day = dayOnly(now); cut(td); }
      else if (w) {
        const want = dayIndex(w[1]);
        if (want >= 0) {
          day = dayOnly(now);
          let ahead = (want - day.getDay() + 7) % 7;
          if (ahead === 0 || /^next\s/i.test(w[0])) ahead = ahead === 0 ? 7 : ahead;
          day.setDate(day.getDate() + ahead);
          cut(w);
        }
      }
    }
    // a part of the day after a day named ("monday morning", "on the 14th in the evening")
    const bp = day && part == null ? BARE_PART_RE.exec(rest) : null;
    if (bp) { part = PART_HOUR[bp[1].toLowerCase()]; cut(bp); }
    const a = AT_CLOCK_RE.exec(rest), b = a ? null : BARE_CLOCK_RE.exec(rest);
    if (a) { clock = clockOf(a[1], a[2], a[3], a[4]); if (clock) cut(a); }
    else if (b) { clock = b[5] ? clockOf(b[5], b[6], '', '') : clockOf(b[1], b[2], b[3], b[4]); if (clock) cut(b); }
    if (clock && !a?.[3] && a && !a[4] && clock.h >= 1 && clock.h <= 7 && part == null) clock = { h: clock.h + 12, m: clock.m }; // "at 4" is the afternoon's
    if (clock && part != null && clock.h < 12 && part >= 14) clock = { h: clock.h + 12, m: clock.m }; // "tonight at 8"
    if (clock || part != null) {
      const c = clock || { h: part, m: 0 };
      if (day) when = at(day, c.h, c.m);
      else {
        when = at(now, c.h, c.m);
        if (when <= now) when.setDate(when.getDate() + 1); // "at 9" said at 10 pm: tomorrow's
      }
      day = null;
    }
  }
  const text = rest.trim().replace(/^(?:hey\s+)?(?:can|could|would|will)\s+you\s+(?:please\s+)?/i, '').replace(REMIND_RE, '').replace(/^\s*(?:to|about|that|of|for)\b\s*/i, '').replace(/\s+([,.;!?])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s,;:—-]+|[\s,;:?—-]+$/g, '').trim();
  return { at: when, day, text };
}

/** "Today, 4:00 PM", "Tomorrow, 9:00 AM", "Fri 19 Dec, 9:00 AM" (and the year when it is not this one). */
function whenLabel(date, now = new Date()) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((dayOnly(d) - dayOnly(now)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  const date_ = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return `${date_.replace(',', '')}, ${time}`;
}

/**
 * The time pill's quick choices: → [{ label, at: Date }]. On `day` (a day the line named without a clock time): its
 * morning, afternoon and evening still ahead. Otherwise: in an hour, in three hours, this evening while it is ahead,
 * tomorrow morning. None is picked for the person; the pill's picker takes any other time.
 */
function quickChoices(now = new Date(), day = null) {
  const out = [];
  if (day) {
    for (const [label, h] of [['Morning', 9], ['Afternoon', 14], ['Evening', 18]]) { const t = at(day, h, 0); if (t > now) out.push({ label: `${label}, ${t.toLocaleTimeString('en-US', { hour: 'numeric' })}`, at: t }); }
    return out;
  }
  const round = (ms) => { const t = new Date(now.getTime() + ms); t.setSeconds(0, 0); t.setMinutes(Math.ceil(t.getMinutes() / 5) * 5); return t; };
  out.push({ label: 'In 1 hour', at: round(UNIT_MS.hour) });
  out.push({ label: 'In 3 hours', at: round(3 * UNIT_MS.hour) });
  const evening = at(now, 18, 0);
  if (now.getHours() < 16) out.push({ label: 'This evening, 6 PM', at: evening });
  const morning = at(now, 9, 0); morning.setDate(morning.getDate() + 1);
  out.push({ label: 'Tomorrow, 9 AM', at: morning });
  return out;
}

/** A Date as an <input type="datetime-local"> value, in local time. */
const localInput = (date) => { const d = new Date(date), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

module.exports = { REMIND_RE, remindsOutright, readWhen, whenLabel, quickChoices, localInput };
