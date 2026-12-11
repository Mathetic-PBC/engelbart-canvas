// What the Recordings panel (workspace/RecordingsPanel.jsx, 2026-12-11) says about a day, a session and a conversation of
// the voice recordings. Main reads the folder (main/omi/recordings.cjs); these only word it.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n) => String(n).padStart(2, '0');
const localDay = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** "2026-12-09" → "Today", "Yesterday", "Wednesday 9 December", or with the year when it is not this year's. */
export function dayLabel(day, now = new Date()) {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (day === localDay(now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === localDay(yesterday)) return 'Yesterday';
  return `${WEEKDAYS[date.getDay()]} ${d} ${MONTHS[m - 1]}${y === now.getFullYear() ? '' : ` ${y}`}`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A day's line under its name: how many conversations it has, and how much of its audio has no transcript in the folder
 * (not transcribed yet, or kept out of Engelbart in Engelbart Recorder): "3 conversations · 29 recordings without one".
 */
export function dayMeta({ conversations, audio, untranscribed }) {
  if (!conversations) return audio ? `No transcripts yet · ${plural(audio, 'recording')}` : 'Nothing here';
  const parts = [plural(conversations, 'conversation')];
  if (untranscribed) parts.push(`${plural(untranscribed, 'recording')} without a transcript`);
  return parts.join(' · ');
}

/** 1505 → "25 min", 45 → "45 s", 3720 → "1 h 2 min". */
export function lengthLabel(seconds) {
  const total = Math.round(seconds || 0);
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600), m = Math.round((total % 3600) / 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** What a conversation is called: Omi's cloud's title, else its first words, else that nothing was said. */
export const conversationTitle = (c) => c.title || c.preview || 'No speech';

/** Who spoke, the first three and how many more. */
export function speakersLabel(speakers) {
  const list = speakers || [];
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} +${list.length - 3}` : list.join(', ');
}

/** A session's row: its times and what it was about, then its length, who spoke and how many conversations it joins. */
export function sessionRow(session) {
  const people = [...new Set(session.conversations.flatMap((c) => c.speakers || []))];
  const meta = [lengthLabel(session.seconds), speakersLabel(people)];
  if (session.conversations.length > 1) meta.push(plural(session.conversations.length, 'conversation'));
  return { title: `${session.clock}  ${conversationTitle(session.conversations[0])}`, meta: meta.filter(Boolean).join(' · ') };
}
