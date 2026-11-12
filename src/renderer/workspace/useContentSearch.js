import React from 'react';
import { api } from '../api.js';
import { hitMaps } from '../model/rail.js';

// What a search finds by what things say (2026-11-11, main's store/search.cjs): the whole library, by name, what is known
// about each thing, the person's notes on it and its text, with typos. It replaces the texts of the open project's pdfs
// and notes that were sent here whole when a search opened (MATH-29), which left out every other project's rows, pages
// and highlights. Only ids and short snippets cross now, for one query at a time.

const WAIT_MS = 90; // typing on: asked once the keys pause

/**
 * The main process's answer for `query` (model/rail.js hitMaps: { query, items, workspaces }), asked a moment after it
 * last changed, while `open`; null before the first answer and while nothing is typed. The answer for an earlier query
 * stays until the next one comes: model/rail.js uses it only for that query or one that goes on from it (hitsFor).
 * `projectId`: that project's workspaces are searched by their documents too; `all` asks with no project (the
 * all-projects screen).
 */
export function useContentSearch(projectId, query, { open = true, all = false } = {}) {
  const typed = String(query || '').trim();
  const [answer, setAnswer] = React.useState(null);
  const ready = open && !!typed && (!!projectId || all);
  React.useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      api.searchLibrary(all ? null : projectId, typed).then((reply) => { if (live) setAnswer(hitMaps(reply)); }).catch(() => {});
    }, WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [ready, projectId, typed, all]);
  React.useEffect(() => { if (!open) setAnswer(null); }, [open]);
  return ready ? answer : null;
}

/**
 * The same for a list that is drawn from a function of what is typed (the @ menu's mentionItems, "Add from library"'s
 * rowsFor), where the query is not known here: → [answer, ask], `ask(query)` called from inside that function. The
 * query is taken after the render that asked, never during it.
 */
export function useAskedSearch(projectId, open, options = {}) {
  const [query, setQuery] = React.useState('');
  const asked = React.useRef('');
  const ask = React.useCallback((value) => {
    const next = String(value || '').trim();
    if (next === asked.current) return;
    asked.current = next;
    Promise.resolve().then(() => setQuery(next));
  }, []);
  React.useEffect(() => { if (!open) { asked.current = ''; setQuery(''); } }, [open]);
  return [useContentSearch(projectId, query, { ...options, open }), ask];
}
