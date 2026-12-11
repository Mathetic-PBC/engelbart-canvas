// What the + beside the document's tabs lists (2026-09-25): "the plus button on middle canvas should allow me to search
// for a note to open (it does not necessarily have to be linked to current workspace) or to create a new note — it should
// not automatically create a new note." Pure: the library comes in, the rows go out; the screen opens or makes the note.

import { isNote } from './kind.js';

export const NOTE_PICK_RECENT = 8; // notes shown before anything is typed

const when = (row) => Date.parse(row.last_edited || row.created || '') || 0;

/**
 * Rows: { kind: 'new', key, name } makes a note (named `name`, or the next Untitled one when it is empty); { kind: 'note',
 * key, row, name, tag } opens one. Empty, New note comes first and then the notes written in last. Typed, every note of
 * the whole library whose name holds all the words, the ones that start with what was typed first, then New note named
 * what was typed. `tag` is 'open' for a note already in a tab, 'here' for one in this workspace, else ''.
 * `closed` ([{ id, title }], newest first): the notes closed in the middle canvas, which ⌘T lists first.
 */
export function notePickRows({ query, library, openIds = [], inRail = () => false, closed = null }) {
  const typed = String(query || '').trim();
  // Opened by ⌘T (2026-12-11, closed-notes.js): before anything is typed, the notes closed in this project, newest first,
  // the one closed last picked by Enter, and New note after them. A note since deleted, or open again, is left out; with
  // none left the menu is the +'s.
  if (closed && !typed) {
    const byId = new Map(library.filter(isNote).map((row) => [row.id, row])), open = new Set(openIds);
    const rows = closed.filter((one) => byId.has(one.id) && !open.has(one.id)).map((one) => ({ kind: 'note', key: one.id, row: byId.get(one.id), name: byId.get(one.id).name, tag: 'closed' }));
    if (rows.length) return [...rows, { kind: 'new', key: 'new', name: '' }];
  }
  const needle = typed.toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  const notes = library.filter(isNote);
  const hits = words.length ? notes.filter((row) => words.every((word) => String(row.name).toLowerCase().includes(word))) : notes;
  const starts = (row) => (words.length && String(row.name).toLowerCase().startsWith(needle) ? 0 : 1);
  const sorted = [...hits].sort((a, b) => starts(a) - starts(b) || when(b) - when(a));
  const open = new Set(openIds);
  const found = (words.length ? sorted : sorted.slice(0, NOTE_PICK_RECENT))
    .map((row) => ({ kind: 'note', key: row.id, row, name: row.name, tag: open.has(row.id) ? 'open' : inRail(row.id) ? 'here' : '' }));
  const make = { kind: 'new', key: 'new', name: typed };
  return words.length ? [...found, make] : [make, ...found];
}
