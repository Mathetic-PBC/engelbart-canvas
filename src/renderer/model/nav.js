// Where the sidebar's next row and ⌘J go (2026-09-22). Pure: state.json's `recent` and `agents` come in (main/store/
// projects.cjs readNav), one place goes out.

const same = (a, b) => !!a && !!b && a.projectId === b.projectId && a.workspaceId === b.workspaceId;

/**
 * An agent waiting for you comes first, the one that has waited longest (its workspace, once however many wait there);
 * the workspace you are in never counts. With nothing waiting, the workspaces used last take turns: the one after where
 * you are in `recent`, or its first when you are somewhere else. Working in a workspace (writing in it, renaming it)
 * moves it to the front; going to one leaves the order as it was (2026-11-22, main/store/projects.cjs recordUse), so
 * press after press goes through all of them and round.
 * → { projectId, workspaceId, name, path, projectName, why: 'agent' | 'recent', at, waiting } | null
 */
export function nextPlace({ here, recent = [], agents = [] }) {
  const waiting = agents
    .filter((agent) => agent.status === 'waiting' && agent.workspaceId && !same(agent, here))
    .sort((a, b) => String(a.finished || '').localeCompare(String(b.finished || '')));
  if (waiting.length) {
    const first = waiting[0];
    const places = new Set(waiting.map((agent) => `${agent.projectId}/${agent.workspaceId}`));
    return { projectId: first.projectId, workspaceId: first.workspaceId, name: first.name, path: first.path, projectName: first.projectName, why: 'agent', kind: first.kind || 'bart', at: first.finished, waiting: places.size };
  }
  const at = recent.findIndex((entry) => same(entry, here));
  for (let step = 1; step <= recent.length; step += 1) {
    const entry = recent[at < 0 ? step - 1 : (at + step) % recent.length];
    if (entry && !same(entry, here)) return { projectId: entry.projectId, workspaceId: entry.workspaceId, name: entry.name, path: entry.path, projectName: entry.projectName, why: 'recent', at: entry.at, waiting: 0 };
  }
  return null;
}

/**
 * Every place the next row could take you, for its hover list (2026-09-23): the workspaces with an agent waiting (the
 * longest waiting first, once each), then the ones used, in their order; never where you are, never twice. The
 * one ⌘J goes to is marked `next`.
 * → [{ projectId, workspaceId, name, path, projectName, why: 'agent' | 'recent', at, next }]
 */
export function placesToGo({ here, recent = [], agents = [] }) {
  const target = nextPlace({ here, recent, agents });
  const out = [];
  const add = (entry, why, at) => {
    if (!entry.workspaceId || same(entry, here) || out.some((held) => same(held, entry))) return;
    out.push({ projectId: entry.projectId, workspaceId: entry.workspaceId, name: entry.name, path: entry.path, projectName: entry.projectName, why, ...(why === 'agent' ? { kind: entry.kind || 'bart' } : {}), at, next: same(entry, target) });
  };
  agents
    .filter((agent) => agent.status === 'waiting')
    .sort((a, b) => String(a.finished || '').localeCompare(String(b.finished || '')))
    .forEach((agent) => add(agent, 'agent', agent.finished));
  recent.forEach((entry) => add(entry, 'recent', entry.at));
  return out;
}

// "Today", for ⌘J (2026-12-11): the last 24 hours, not since midnight, so a night's work past twelve keeps the evening's
// places, and the morning after still has the night's.
export const DAY = 24 * 60 * 60 * 1000;

/**
 * The places ⌘J goes through (2026-12-11; Hudson, 2026-11-30: "i had more than one project today and like even
 * subprojects more than three and more than an hour and cmd j didnt save it"): every workspace worked in during the last
 * day (`span`), of every project and at any depth, however many; on a day with fewer than `keep`, the `keep` worked in
 * last, however long ago ("They should persist even for weeks", 2026-11-22). `recent`: main's list (readNav), the one
 * worked in last first.
 */
export function dayPlaces(recent = [], { now = Date.now(), keep = 3, span = DAY } = {}) {
  const when = (entry) => Date.parse((entry && (entry.wrote || entry.at)) || '') || 0;
  const list = [...recent].sort((a, b) => when(b) - when(a));
  const today = list.filter((entry) => now - when(entry) <= span).length;
  return list.slice(0, Math.max(keep, today));
}

/**
 * ⌘J's places are never fewer than `keep` while the project has that many (2026-11-22, Hudson: "There should always be at
 * least three"): the ones worked in (`recent`: dayPlaces, of every project since 2026-12-11), then, when those are fewer
 * (only ever when fewer than three were worked in at all), this project's others by when each last changed on disk
 * (`places`: flatWorkspaces, with `edited`), newest first.
 */
export function atLeast(recent = [], places = [], { projectId, projectName = '', keep = 3 } = {}) {
  if (recent.length >= keep) return recent;
  const when = (iso) => Date.parse(iso || '') || 0;
  const held = new Set(recent.filter((entry) => entry.projectId === projectId).map((entry) => entry.workspaceId));
  const more = places
    .filter((place) => place && place.id && !held.has(place.id))
    .map((place, i) => ({ place, i }))
    .sort((a, b) => when(b.place.edited) - when(a.place.edited) || a.i - b.i)
    .slice(0, keep - recent.length)
    .map(({ place }) => ({ projectId, workspaceId: place.id, name: place.name, path: [...(place.above || []), place.name].join('/'), projectName, at: place.edited || null, wrote: place.edited || null }));
  return [...recent, ...more];
}

/** How long ago, the short way: "now", "4 min", "2 h", "3 d". */
export function ago(iso, now = Date.now()) {
  const then = Date.parse(iso || '');
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor(Math.max(0, now - then) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (60 * 24))} d`;
}

/** Every workspace of a project's tree, flat, with the names of the workspaces above it. */
export function flatWorkspaces(roots) {
  const out = [];
  const walk = (list, above) => {
    for (const node of list || []) {
      out.push({ id: node.id, name: node.name, above, edited: node.edited || null });
      walk(node.children, [...above, node.name]);
    }
  };
  walk(roots, []);
  return out;
}

/** The workspace switcher's search: every workspace whose name holds the words typed, in any order; names that start with them first. */
export function findWorkspaces(all, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = all.filter((workspace) => { const name = workspace.name.toLowerCase(); return words.every((word) => name.includes(word)); });
  const starts = (workspace) => (workspace.name.toLowerCase().startsWith(words[0]) ? 0 : 1);
  return hits.map((workspace, i) => ({ workspace, i })).sort((a, b) => starts(a.workspace) - starts(b.workspace) || a.i - b.i).map(({ workspace }) => workspace);
}
