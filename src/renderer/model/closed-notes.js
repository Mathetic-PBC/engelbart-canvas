// The notes closed in the middle canvas (2026-12-11; Hudson, 2026-12-01: "add cmd t support for middle canvasd so i can
// bring up closed notes"). Each project keeps the last CLOSED_KEEP note tabs closed in it, newest first, for as long as the
// window lives (in memory: no table, nothing written). ⌘T in the middle canvas opens the note menu on them (notepick.js
// closed rows, NotePicker), and a pick opens the note as a tab again.

export const CLOSED_KEEP = 20;

const kept = new Map(); // project id → [{ id, title }], newest first

/** A note tab closed in project `projectId`: first in its list, once (closed again, it moves up), CLOSED_KEEP at most. */
export function noteClosed(projectId, tab) {
  if (!projectId || !tab || !tab.id) return;
  const now = (kept.get(projectId) || []).filter((one) => one.id !== tab.id);
  now.unshift({ id: tab.id, title: tab.title || '' });
  kept.set(projectId, now.slice(0, CLOSED_KEEP));
}

/** The notes closed in project `projectId`, newest first. */
export const closedNotes = (projectId) => [...(kept.get(projectId) || [])];

/** For the tests: forget every project's list. */
export const forgetClosed = () => kept.clear();
