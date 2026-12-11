'use strict';

// What the workspace sidebar lists (src/renderer/model/sidebar.js, 2026-10-07): Your sources by kind and Starred, the share
// of the sidebar each section keeps to, the workspaces worked in last with their sub-workspaces, the Inbox and Agents.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/sidebar.js')).href);

const row = (id, name, type, tags = [], more = {}) => ({ id, name, type, tags, ...more });
const rows = [
  row('n1', 'Sidebar requirements', 'md', ['note']),
  row('p1', 'Working spheres', 'pdf', ['paper'], { path: '/Users/h/spheres.pdf' }),
  row('g1', 'Papert-Lab/notes', 'website', ['git'], { url: 'https://github.com/Papert-Lab/notes' }),
  row('g2', 'engelbart-canvas', 'folder', ['git'], { folder_path: '/Users/h/engelbart-canvas' }),
  row('w1', 'Magic Ink', 'website', [], { url: 'https://worrydream.com/MagicInk/' }),
  row('m1', 'README', 'md'),
  row('c1', 'survey.csv', 'csv'),
  row('f1', 'fixtures', 'folder', [], { folder_path: '/Users/h/fixtures' }),
  row('i1', 'Attachment 1', 'image'),
];

test('Your sources: Starred and Notes are the subsections; websites, code and files are mixed in one list after them', async () => {
  const { SOURCE_GROUPS, sourceGroups, sourceKind } = await load();
  assert.deepEqual(SOURCE_GROUPS.map((group) => group.label), ['Starred', 'Notes', 'Sources']);
  assert.deepEqual(SOURCE_GROUPS.map((group) => group.header), [undefined, undefined, false], 'the mixed list has no heading');
  const groups = sourceGroups(rows, [], rows);
  assert.deepEqual(groups.map((group) => [group.key, group.rows.map((r) => r.id)]), [['starred', []], ['notes', ['n1']], ['other', ['p1', 'g1', 'g2', 'w1', 'm1', 'c1', 'f1', 'i1']]], 'in the workspace\'s own order');
  assert.deepEqual(['n1', 'w1', 'g1', 'g2', 'p1'].map((id) => sourceKind(rows.find((r) => r.id === id))), ['notes', 'websites', 'code', 'code', 'files'], 'each keeps its kind, for its icon: a repository is Code as an address or a clone');
  assert.equal(sourceKind(row('m2', 'README', 'md')), 'files', 'a Markdown file that is not a note is a file');
});

test('Starred lists the starred ids in the order they were starred, from the library when they are not in this workspace; a gone row is left out', async () => {
  const { sourceGroups } = await load();
  const elsewhere = row('x1', 'As We May Think', 'website', [], { url: 'https://www.w3.org/History/1945/vbush/' });
  const starred = sourceGroups(rows.slice(0, 2), ['x1', 'gone', 'p1'], [elsewhere, ...rows]).find((group) => group.key === 'starred');
  assert.deepEqual(starred.rows.map((r) => r.id), ['x1', 'p1']);
});

test('a section keeps to its room: a header for Starred and Notes, then at least one row of each, then a few more each, "More" under what is cut', async () => {
  const { fitGroups } = await load();
  const groups = [{ key: 'starred', count: 2 }, { key: 'notes', count: 7 }, { key: 'other', header: false, count: 6 }];
  const fit = fitGroups(groups, 12, { cap: 5 });
  assert.deepEqual(fit.shown, { starred: 2, notes: 3, other: 3 }, 'dealt round: Starred whole, Notes and the mixed list as the room leaves');
  assert.deepEqual(fit.more, { starred: false, notes: true, other: true });
  assert.equal(fit.lines, 12);
  assert.equal(fit.fits, true);
  assert.deepEqual(fitGroups(groups, 40, { cap: 5 }).shown.notes, 5, 'never past "the first few" however much room there is');
  assert.equal(fitGroups(groups, 40, { cap: 5 }).more.notes, true);
});

test('dealt group by group: each group shows a few before any shows many; the last row takes "More"\'s place', async () => {
  const { fitGroups } = await load();
  const open = ['a', 'b', 'c'].map((key) => ({ key, count: 9 }));
  assert.deepEqual(fitGroups(open, 14).shown, { a: 3, b: 3, c: 2 }, '3 headers, a first row and "More" each leave 5 rows, dealt a, b, c, a, b');
  assert.deepEqual(fitGroups(open, 12).shown, { a: 2, b: 2, c: 2 });
  assert.deepEqual(fitGroups([{ key: 'a', count: 2 }], 3).shown, { a: 2 }, 'a header and two rows, no "More"');
  assert.deepEqual(fitGroups([{ key: 'a', count: 3 }], 3), { shown: { a: 1 }, more: { a: true }, lines: 3, fits: true }, 'one row and "More": the second row would need a fourth line and leave one out');
  assert.deepEqual(fitGroups([{ key: 'a', header: false, count: 3 }], 3).shown, { a: 3 }, 'no heading, no line for it');
});

test('a group never shows "More" alone: with no room for one row each, the section scrolls instead', async () => {
  const { fitGroups } = await load();
  const fit = fitGroups(['a', 'b', 'c'].map((key) => ({ key, count: 4 })), 6);
  assert.equal(fit.fits, false);
  assert.deepEqual(fit.shown, { a: 1, b: 1, c: 1 }, 'one row each, and no more dealt');
  const empty = fitGroups([{ key: 'starred', count: 0 }, { key: 'other', header: false, count: 0 }], 10);
  assert.deepEqual([empty.lines, empty.shown, empty.more], [2, { starred: 0, other: 0 }, { starred: false, other: false }], 'an empty group says so on one line under its header; one with no heading takes none');
});

// A tree like Hudson's: areas at the top, the workspaces worked in under them, one deeper.
const at = (minutes) => new Date(Date.UTC(2026, 9, 7, 12, 0) - minutes * 60000).toISOString();
const ws = (id, name, edited, children = []) => ({ id, name, edited, children });
const tree = () => [
  ws('gs', 'Getting started', at(600)),
  ws('ui', 'User Interface', at(500), [ws('sb', 'Sidebar', at(5), [ws('ic', 'Iconography', at(400))]), ws('mc', 'Middle Canvas', at(50)), ws('fa', 'Focusing attention', at(300))]),
  ws('ag', 'Agents', at(450), [ws('bb', 'Bart build agents', at(30))]),
  ws('lb', 'Library', at(100)),
  ws('ob', 'Onboarding', at(700)),
];

test('Workspaces: the three worked in last at the top level, by what was done in them or anything nested in them; children by the same', async () => {
  const { recentWorkspaces } = await load();
  const listed = recentWorkspaces({ roots: tree(), hereId: 'sb' });
  assert.deepEqual(listed.map((entry) => entry.node.id), ['ui', 'ag', 'lb'], 'Sidebar (5 min) lifts User Interface; Bart build agents (30) lifts Agents');
  assert.deepEqual(listed[0].children.map((child) => child.node.id), ['sb', 'mc', 'fa'], 'its children, worked in last first; Iconography is a grandchild and never listed');
  assert.equal(listed[0].holdsHere, true);
  assert.equal(listed[1].holdsHere, false);
});

test('a note typed in a workspace (state.json `recent`) counts as working in it, as its document saved does', async () => {
  const { recentWorkspaces } = await load();
  const recent = [{ projectId: 'p', workspaceId: 'ob', at: at(1) }];
  assert.deepEqual(recentWorkspaces({ roots: tree(), recent, hereId: 'sb' }).map((entry) => entry.node.id), ['ob', 'ui', 'ag']);
});

test('the workspace open here is always among them: it takes the last place when it was not worked in lately', async () => {
  const { recentWorkspaces } = await load();
  assert.deepEqual(recentWorkspaces({ roots: tree(), hereId: 'gs' }).map((entry) => entry.node.id), ['ui', 'ag', 'gs']);
  assert.deepEqual(recentWorkspaces({ roots: tree(), hereId: 'ic' }).map((entry) => [entry.node.id, entry.holdsHere]), [['ui', true], ['ag', false], ['lb', false]], 'a grandchild is held by its top');
  assert.deepEqual(recentWorkspaces({ roots: [], hereId: null }), []);
});

test('sub-workspaces share the section\'s room, row by row; a folded row takes none', async () => {
  const { fitChildren } = await load();
  assert.deepEqual(fitChildren([{ id: 'ui', open: true, count: 3 }, { id: 'ag', open: true, count: 1 }, { id: 'lb', open: false, count: 4 }], 3), { ui: 2, ag: 1, lb: 0 });
  assert.deepEqual(fitChildren([{ id: 'ui', open: true, count: 5 }], 3), { ui: 3 });
});

test('pathTo, countWorkspaces, workspaceActivity', async () => {
  const { pathTo, countWorkspaces, workspaceActivity } = await load();
  assert.deepEqual(pathTo(tree(), 'ic').map((node) => node.id), ['ui', 'sb', 'ic']);
  assert.deepEqual(pathTo(tree(), 'nope'), []);
  assert.equal(countWorkspaces(tree()), 10);
  const { own, within } = workspaceActivity(tree());
  assert.ok(within.get('ui') > own.get('ui'), 'what was done in Sidebar counts for User Interface');
  assert.equal(within.get('ui'), own.get('sb'));
});

test('Inbox: this project\'s agents that finished and wait, newest first, each saying what it did', async () => {
  const { inboxEntries } = await load();
  const agents = [
    { id: 'a1', kind: 'bart', projectId: 'p', workspaceId: 'ag', status: 'waiting', name: 'Agents', finished: at(10) },
    { id: 'a2', kind: 'build', projectId: 'p', workspaceId: 'sb', status: 'waiting', name: 'Sidebar', finished: at(2) },
    { id: 'a3', kind: 'bart', projectId: 'p', workspaceId: 'mc', status: 'running', started: at(1) },
    { id: 'a4', kind: 'discover', projectId: 'other', workspaceId: 'x', status: 'waiting', finished: at(1) },
    { id: 'a5', kind: 'build', projectId: 'p', workspaceId: null, status: 'waiting', finished: at(1) },
  ];
  assert.deepEqual(inboxEntries(agents, 'p').map((entry) => [entry.id, entry.did]), [['a2', 'Build finished a turn'], ['a1', 'Bart answered']], 'a post-it\'s quick task, in no workspace, is its card\'s to show');
});

test('Agents: inline questions still running, and the Builds by where they stand; a Build\'s own turns are its record\'s', async () => {
  const { agentGroups } = await load();
  const agents = [
    { id: 'q1', kind: 'discover', projectId: 'p', workspaceId: 'lb', status: 'running', started: at(3) },
    { id: 'q2', kind: 'build', projectId: 'p', workspaceId: 'sb', status: 'running', started: at(4) },
    { id: 'q3', kind: 'bart', projectId: 'p', workspaceId: 'sb', status: 'waiting', finished: at(4) },
  ];
  const builds = [
    { id: 'b1', kind: 'build', projectId: 'p', workspaceId: 'sb', title: 'New sidebar', status: 'running', updated: at(1) },
    { id: 'b2', kind: 'build', projectId: 'p', workspaceId: 'mc', title: 'Copy button', status: 'needs-you', updated: at(20) },
    { id: 'b3', kind: 'quick', projectId: 'p', workspaceId: null, title: 'Fix the tabs', status: 'accepted', updated: at(90) },
    { id: 'b4', kind: 'build', projectId: 'other', workspaceId: 'x', title: 'Elsewhere', status: 'running', updated: at(1) },
  ];
  const groups = agentGroups({ agents, builds, projectId: 'p' });
  assert.deepEqual(groups.running.map((entry) => [entry.id, entry.title, entry.state]), [['build:b1', 'New sidebar', 'Working'], ['agent:q1', 'Discover', 'Working']]);
  assert.deepEqual(groups.waiting.map((entry) => [entry.id, entry.state]), [['build:b2', 'Needs you']]);
  assert.deepEqual(groups.done.map((entry) => [entry.id, entry.kind, entry.state]), [['build:b3', 'quick', 'Accepted']]);
});

test('archived versions of every workspace, newest first; sinceWords', async () => {
  const { archivedVersions, sinceWords } = await load();
  const roots = [{ id: 'a', name: 'A', archives: [{ file: '1.md', title: 'First', clearedAt: at(300) }], children: [{ id: 'b', name: 'B', archives: [{ file: '2.md', title: '', clearedAt: at(10) }], children: [] }] }];
  assert.deepEqual(archivedVersions(roots).map((v) => [v.workspaceId, v.file, v.title]), [['b', '2.md', 'Untitled'], ['a', '1.md', 'First']]);
  const now = Date.parse(at(0));
  assert.deepEqual([sinceWords(at(0), now), sinceWords(at(4), now), sinceWords(at(130), now), sinceWords(at(3000), now), sinceWords(null, now)], ['just now', '4 min ago', '2 h ago', '2 d ago', '']);
});

test('versionsOf: one workspace\'s own archived versions, newest first, none of its sub-workspaces\'', async () => {
  const { versionsOf } = await load();
  const node = { id: 'a', name: 'A', archives: [{ file: '1.md', title: 'Old', clearedAt: at(300) }, { file: '2.md', title: '', clearedAt: at(10) }], children: [{ id: 'b', name: 'B', archives: [{ file: '3.md', title: 'Child', clearedAt: at(1) }], children: [] }] };
  assert.deepEqual(versionsOf(node).map((v) => [v.workspaceId, v.file, v.title]), [['a', '2.md', 'Untitled'], ['a', '1.md', 'Old']]);
  assert.deepEqual(versionsOf({ id: 'c', name: 'C', children: [] }), []);
});

// 2026-10-16 (Hudson's "User Interface" notes): no "Earlier" in Agents; a row goes three days after it last changed or a
// day after it was clicked, its × puts it away until it changes again; repositories' builds are rows; a project's folder
// lists what was opened last first.
test('keptAgents drops old, clicked-a-day-ago and dismissed rows; a clicked row is viewed until it changes', async () => {
  const { keptAgents, markAgent, summarize } = await load();
  const now = Date.parse('2026-10-16T12:00:00Z');
  const ago = (hours) => new Date(now - hours * 3600000).toISOString();
  const entries = [
    { id: 'fresh', state: 'failed', at: ago(2) },
    { id: 'old', state: 'needs', at: ago(80) },
    { id: 'oldrun', state: 'running', at: ago(200) },
    { id: 'clicked', state: 'unseen', at: ago(30) },
    { id: 'clickedlong', state: 'done', at: ago(50) },
    { id: 'gone', state: 'failed', at: ago(1) },
    { id: 'again', state: 'failed', at: ago(1) },
    { id: 'ranthen', state: 'unseen', at: ago(1) },
  ];
  const marks = { clicked: { clicked: ago(3) }, clickedlong: { clicked: ago(25) }, gone: { dismissed: ago(0.5) }, again: { dismissed: ago(5) }, ranthen: { clicked: ago(4) } };
  const kept = keptAgents(entries, marks, now);
  assert.deepEqual(kept.map((entry) => entry.id), ['fresh', 'oldrun', 'clicked', 'again', 'ranthen']);
  assert.equal(kept.find((entry) => entry.id === 'clicked').viewed, true);
  assert.equal(kept.find((entry) => entry.id === 'ranthen').viewed, undefined); // clicked while it ran; it finished since
  assert.deepEqual(summarize(kept), { total: 4, running: 1, ready: 3 });
  const next = markAgent({ stale: { clicked: ago(24 * 9) }, kept: { dismissed: ago(1) } }, 'new', 'clicked', ago(0));
  assert.deepEqual(Object.keys(next).sort(), ['kept', 'new']);
  assert.equal(next.new.clicked, ago(0));
});

test('a Build in progress stays in Agents and its count whatever its marks say, from start until it leaves running', async () => {
  const { agentEntries, keptAgents, markAgent, summarize, AGENT_KEPT_MS } = await load();
  const now = Date.parse('2026-10-17T12:00:00Z');
  const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
  // `updated` is stamped when a turn starts and when it ends, not in between: a mark made during the turn is newer than it.
  const task = (id, status, kind = 'build', updated = ago(40)) => ({ id, kind, projectId: 'p1', workspaceId: kind === 'quick' ? null : 'w1', title: `Build ${id}`, status, created: ago(60), updated });
  const builds = [task('b1', 'setting-up'), task('b2', 'queued'), task('b3', 'running'), task('b4', 'accepting'), task('q1', 'running', 'quick'), task('d1', 'accepted'), task('f1', 'failed'), task('n1', 'needs-you')];
  let marks = {};
  for (const id of ['b1', 'b2', 'b3', 'b4', 'q1', 'd1', 'f1', 'n1']) marks = markAgent(marks, `build:${id}`, 'dismissed', ago(10)); // its × pressed mid-turn
  marks = markAgent(marks, 'build:b3', 'clicked', ago(5));
  const entries = agentEntries({ builds, projectId: 'p1' });
  const kept = keptAgents(entries, marks, now);
  assert.deepEqual(kept.map((entry) => [entry.id, entry.state, entry.title]).sort(), [
    ['build:b1', 'running', 'Build b1'], ['build:b2', 'running', 'Build b2'], ['build:b3', 'running', 'Build b3'],
    ['build:b4', 'running', 'Build b4'], ['build:q1', 'running', 'Build q1'],
  ]);
  assert.deepEqual(summarize(kept), { total: 5, running: 5, ready: 0 });
  // Finished, failed and needs-you rows put away stay away; once a running one finishes (a newer `updated`), it is back.
  const after = keptAgents(agentEntries({ builds: [task('b3', 'review', 'build', ago(1)), task('d1', 'accepted')], projectId: 'p1' }), marks, now);
  assert.deepEqual(after.map((entry) => [entry.id, entry.state]), [['build:b3', 'needs']]);
  // Other agents still go with their ×, and three days still apply to what is not running.
  const others = keptAgents([{ id: 'agent:a1', kind: 'bart', state: 'running', at: ago(40) }, { id: 'repo:r1', kind: 'repo', state: 'running', at: ago(40) }, { id: 'build:old', kind: 'build', state: 'done', at: new Date(now - AGENT_KEPT_MS - 60000).toISOString() }], { 'agent:a1': { dismissed: ago(10) }, 'repo:r1': { dismissed: ago(10) } }, now);
  assert.deepEqual(others, []);
});

test('repoEntries makes the bell\'s repository builds rows of Agents', async () => {
  const { repoEntries } = await load();
  const rows = [
    { id: 'n1', libraryId: 'r1', runId: 'a', at: '2026-10-16T10:00:00Z', read: false, status: 'starting' },
    { id: 'n2', libraryId: 'r2', runId: 'b', at: '2026-10-16T09:00:00Z', read: true, status: 'ready' },
    { id: 'n3', libraryId: 'r3', runId: 'c', at: '2026-10-16T08:00:00Z', read: false, status: 'failed' },
    { id: 'n4', libraryId: 'gone', runId: 'd', at: '2026-10-16T08:00:00Z', read: false },
  ];
  const items = { r1: { run: { status: 'starting' } }, r2: { run: { status: 'ready' }, sandbox: 'asleep' }, r3: { run: { status: 'failed' } } };
  const out = repoEntries(rows, items, [{ id: 'r1', name: 'mqo00/rope' }]);
  assert.deepEqual(out.map((entry) => [entry.id, entry.title, entry.state, !!entry.viewed]), [['repo:n1', 'mqo00/rope', 'running', false], ['repo:n2', 'Repository', 'unseen', true], ['repo:n3', 'Repository', 'failed', false]]);
  assert.equal(out[1].sandbox, 'asleep');
});

test('byOpened puts what was opened last first, else by when it came in', async () => {
  const { byOpened, noteOpened } = await load();
  const list = [{ id: 'a', created: '2026-10-01T00:00:00Z' }, { id: 'b', created: '2026-10-02T00:00:00Z' }, { id: 'c' }, { id: 'd' }];
  assert.deepEqual(byOpened(list, { a: '2026-10-15T00:00:00Z' }).map((row) => row.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(byOpened(list, { d: '2026-10-15T00:00:00Z', c: '2026-10-14T00:00:00Z' }).map((row) => row.id), ['d', 'c', 'b', 'a']);
  const many = noteOpened({ x: '2026-10-01T00:00:00Z', y: '2026-10-03T00:00:00Z' }, 'z', '2026-10-05T00:00:00Z', 2);
  assert.deepEqual(Object.keys(many).sort(), ['y', 'z']);
});

test('the Agents panel lists what runs first, so a Build in progress is not under three days of what finished, and gives it no ×', () => {
  const panels = require('node:fs').readFileSync(path.join(__dirname, '../src/renderer/workspace/SidebarPanels.jsx'), 'utf8');
  assert.match(panels, /export const AGENT_GROUPS = \[\['Running', \['running'\]\], \['Failed', \['failed'\]\], \['Needs you', \['needs'\]\], \['Finished', \['unseen', 'done'\]\]\];/);
  assert.match(panels, /\{onDismiss && !buildInProgress\(entry\) && <RowAction/);
});

// 2026-11-17 (Hudson, "option B"): notes in the tree under the project each was made in, and a section as long as the
// sidebar has room for.
const node = (id, children = [], more = {}) => ({ id, name: id, children, ...more });
const madeIn = (id, workspaceId, day) => ({ id, name: id, workspaceId, created: `2026-11-${String(day).padStart(2, '0')}T00:00:00Z` });

test('notes by project: the one made last first; a note thrown away from its project, or made in none, is left out', async () => {
  const { indexTree, notesByProject, heldBy } = await load();
  const index = indexTree([node('a', [node('a1')], { removed: ['gone'] }), node('b')]);
  const by = notesByProject(index, [madeIn('old', 'a', 1), madeIn('new', 'a', 9), madeIn('gone', 'a', 5), madeIn('loose', null, 3), madeIn('lost', 'zz', 3), madeIn('deep', 'a1', 2)]);
  assert.deepEqual([...by.keys()].sort(), ['a', 'a1']);
  assert.deepEqual(by.get('a').map((note) => note.id), ['new', 'old']);
  assert.deepEqual(heldBy(index, by, 'a').map((entry) => `${entry.kind}:${entry.id}`), ['project:a1', 'note:new', 'note:old'], 'its projects, then its notes');
  assert.deepEqual(heldBy(index, by, 'b'), []);
});

test('a project that holds only notes opens and folds as one that holds projects does', async () => {
  const { indexTree, notesByProject, openPath, toggleOpen } = await load();
  const index = indexTree([node('a', [node('a1'), node('a2')]), node('b')]);
  const by = notesByProject(index, [madeIn('n', 'a1', 1)]);
  assert.deepEqual([...openPath(index, 'a1')].sort(), ['a'], 'without its notes it holds nothing');
  assert.deepEqual([...openPath(index, 'a1', by)].sort(), ['a', 'a1']);
  assert.deepEqual([...openPath(index, 'a2', by)].sort(), ['a']);
  assert.deepEqual([...toggleOpen(index, new Set(['a', 'a1']), 'a1', by)].sort(), ['a'], 'its chevron folds it');
});

test('the tree\'s rows at the top-level project: lines dealt a turn at a time, the deepest open level first; projects and notes alternately', async () => {
  const { indexTree, notesByProject, treePlan } = await load();
  const roots = [node('a', [node('a1', [node('x')]), node('a2'), node('a3')]), node('b'), node('c'), node('d')];
  const index = indexTree(roots);
  const by = notesByProject(index, [madeIn('n1', 'a1', 9), madeIn('n2', 'a1', 8), madeIn('n3', 'a1', 7), madeIn('m1', 'a', 6)]);
  const keys = (list) => list.map((entry) => entry.id);
  // At the top-level project (no project you are in), a and a1 opened by their chevrons.
  const plan = (rows, more = {}) => treePlan({ index, notesBy: by, slots: ['a', 'b', 'c'], expanded: new Set(['a', 'a1']), hereId: null, rows, ...more });

  const all = plan(40);
  assert.deepEqual(all.order, ['a', 'b', 'c', 'd'], 'with room, every level-2 project');
  assert.deepEqual(all.hidden, []);
  assert.deepEqual(keys(all.groups.get('a').shown), ['a1', 'a2', 'a3', 'm1'], 'a level is drawn projects first, then notes');
  assert.deepEqual(keys(all.groups.get('a1').shown), ['x', 'n1', 'n2', 'n3']);
  assert.deepEqual([all.groups.get('a').mixed, all.groups.get('a1').mixed], [true, true]);
  assert.equal(all.rows, 12);
  assert.equal(all.guide, 'a1');

  // Ten lines: a, b, c and More (4), a1 open (5) and its level's More (6). Then turn by turn: a1's level takes x
  // and its More (8); a's takes its first note, m1, a project being shown already (9); d takes the section's More's line.
  // Next turn: a1's level takes n1 (10); nothing else fits.
  const ten = plan(10);
  assert.deepEqual(ten.order, ['a', 'b', 'c', 'd']);
  assert.deepEqual(ten.hidden, []);
  assert.deepEqual(keys(ten.groups.get('a').shown), ['a1', 'm1'], 'a project and a note, not two of a kind');
  assert.deepEqual(keys(ten.groups.get('a').hidden), ['a2', 'a3']);
  assert.deepEqual(keys(ten.groups.get('a1').shown), ['x', 'n1']);
  assert.deepEqual(keys(ten.groups.get('a1').hidden), ['n2', 'n3']);
  assert.equal(ten.rows, 10);

  // No room at all: what must show still shows (the shortlist, what is open), and the deepest open level shows nothing.
  const none = plan(3);
  assert.deepEqual(none.order, ['a', 'b', 'c']);
  assert.deepEqual(keys(none.groups.get('a').shown), ['a1']);
  assert.deepEqual(keys(none.groups.get('a1').shown), []);
  assert.deepEqual([...none.opened], ['a']);

  // The level-2 projects left out come back the one worked in last first.
  const recent = treePlan({ index, notesBy: new Map(), slots: ['a'], recency: new Map([['d', 9], ['c', 5], ['b', 1]]), expanded: new Set(), hereId: null, rows: 3 });
  assert.deepEqual(recent.order, ['a', 'd'], 'a, d and More');
  assert.deepEqual(recent.hidden, ['b', 'c']);
});

// Hudson's own tree (~/.engelbart/exploration, read 2026-11-30): Cosmos Institute > Human Flourishing Grant > Why I
// Created Engelbart, Learning Embedded within devices, Specification is the bottleneck; The Philosopher-Builder is a note
// of Cosmos Institute, the grant essay and the outline notes of Human Flourishing Grant.
test('in a project, the tree is the way down to it and what it holds: no notes or other projects of the ones above; the level-2 shortlist stays (Hudson, 2026-11-30)', async () => {
  const { indexTree, notesByProject, openPath, treePlan } = await load();
  const roots = [
    node('cosmos', [node('hfg', [node('why', [node('deeper')]), node('learning'), node('spec')])]),
    node('reading', [node('bay')]),
    node('small'),
  ];
  const index = indexTree(roots);
  const by = notesByProject(index, [madeIn('philosopher', 'cosmos', 21), madeIn('essay', 'hfg', 29), madeIn('outline', 'hfg', 28), madeIn('why-note', 'why', 29), madeIn('bay-note', 'reading', 1)]);
  const keys = (list) => list.map((entry) => entry.id);
  const at = (hereId, rows = 40, expanded = openPath(index, hereId, by)) => treePlan({ index, notesBy: by, slots: ['cosmos', 'reading', 'small'], expanded, hereId, rows });

  // "These notes should be hidden because I'm on the Why I Created Engelbart": the grant's notes and its other projects go.
  const why = at('why');
  assert.deepEqual(why.order, ['cosmos', 'reading', 'small'], 'the level-2 shortlist stays, the others folded');
  assert.deepEqual(why.hidden, []);
  assert.deepEqual([...why.groups.keys()].sort(), ['cosmos', 'hfg', 'why'], 'nothing open in the other level-2 projects');
  assert.deepEqual(keys(why.groups.get('cosmos').shown), ['hfg'], 'not The Philosopher-Builder');
  assert.deepEqual(keys(why.groups.get('cosmos').hidden), [], 'and no More for it');
  assert.deepEqual(keys(why.groups.get('hfg').shown), ['why'], 'not Learning Embedded, Specification, the essay or the outline');
  assert.deepEqual(keys(why.groups.get('hfg').hidden), []);
  assert.deepEqual(keys(why.groups.get('why').shown), ['deeper', 'why-note'], 'what Why I Created Engelbart holds');
  assert.deepEqual([why.groups.get('cosmos').mixed, why.groups.get('hfg').mixed, why.groups.get('why').mixed], [false, false, true]);
  assert.equal(why.rows, 7, 'the three level-2, hfg, why, and its two: no line given to anything hidden');
  assert.equal(why.guide, 'why');

  // "they should show when I'm on the Human Flourishing": its projects and notes; "Just like the Philosopher Builder
  // shouldn't show when I'm on Human Flourishing".
  const hfg = at('hfg');
  assert.deepEqual(hfg.order, ['cosmos', 'reading', 'small']);
  assert.deepEqual(keys(hfg.groups.get('cosmos').shown), ['hfg']);
  assert.deepEqual(keys(hfg.groups.get('hfg').shown), ['why', 'learning', 'spec', 'essay', 'outline']);
  assert.equal(hfg.groups.get('hfg').mixed, true);
  assert.equal(hfg.rows, 9);

  // At a level-2 project: what it holds, The Philosopher-Builder included; the shortlist as before.
  const cosmos = at('cosmos');
  assert.deepEqual(cosmos.order, ['cosmos', 'reading', 'small']);
  assert.deepEqual(cosmos.hidden, []);
  assert.deepEqual(keys(cosmos.groups.get('cosmos').shown), ['hfg', 'philosopher']);

  // At the top-level project, the shortlist as before; a level-2 project opened by its chevron shows all it holds.
  const top = at(null, 40, new Set(['cosmos']));
  assert.deepEqual(top.order, ['cosmos', 'reading', 'small']);
  assert.deepEqual(keys(top.groups.get('cosmos').shown), ['hfg', 'philosopher']);

  // Short of room, the way down still shows; only the project you are in gives up rows (to its More).
  const tight = at('hfg', 6);
  assert.deepEqual(tight.order, ['cosmos', 'reading', 'small']);
  assert.deepEqual(keys(tight.groups.get('cosmos').shown), ['hfg']);
  assert.deepEqual(keys(tight.groups.get('hfg').shown), ['why']);
  assert.deepEqual(keys(tight.groups.get('hfg').hidden), ['learning', 'spec', 'essay', 'outline']);
  assert.equal(tight.rows, 6);

  // The last hidden row takes its More's line: hfg's five in eight lines are three and More; in nine, all five.
  assert.deepEqual(keys(at('hfg', 8).groups.get('hfg').shown), ['why', 'learning', 'essay']);
  assert.equal(at('hfg', 9).groups.get('hfg').hidden.length, 0);

  // A project above you that you folded draws nothing under it; what you open under where you are shows what it holds.
  const folded = at('why', 40, new Set(['cosmos']));
  assert.deepEqual([...folded.opened], ['cosmos'], 'the grant folded: cosmos shows it, and nothing under it');
  assert.equal(folded.groups.has('hfg'), false);
  assert.equal(folded.rows, 4);
  const opened = at('hfg', 40, new Set(['cosmos', 'hfg', 'why']));
  assert.deepEqual(keys(opened.groups.get('why').shown), ['deeper', 'why-note']);
  assert.deepEqual(keys(opened.groups.get('cosmos').shown), ['hfg']);
});

test('a question the capture bar left answering in today\'s note is a row of every project\'s Agents', async () => {
  const { agentEntries, summarize } = await load();
  const at = '2026-11-24T10:00:00.000Z';
  const agents = [
    { id: 'capture-1', kind: 'bart', projectId: null, workspaceId: null, doc: { kind: 'note', id: 'n1' }, status: 'running', started: at, finished: null },
    { id: 'capture-2', kind: 'discover', projectId: 'p1', workspaceId: 'w1', doc: { kind: 'note', id: 'n1' }, status: 'waiting', started: at, finished: at },
    { id: 'other', kind: 'bart', projectId: 'p2', workspaceId: 'w9', doc: null, status: 'waiting', started: at, finished: at },
  ];
  const here = agentEntries({ agents, projectId: 'p1' });
  assert.deepEqual(here.map((entry) => [entry.id, entry.title, entry.node, entry.did || '', entry.state, entry.doc && entry.doc.id]).sort(), [
    ['agent:capture-1', 'Bart', null, 'Quick capture', 'running', 'n1'],
    ['agent:capture-2', 'Discover', 'w1', '', 'unseen', 'n1'],
  ]);
  assert.deepEqual(summarize(here), { total: 2, running: 1, ready: 1 });
  // another project's list has the one of no project, and its own
  assert.deepEqual(agentEntries({ agents, projectId: 'p2' }).map((entry) => entry.id).sort(), ['agent:capture-1', 'agent:other']);
});

test('where a dragged project can be dropped: not into itself or its own, not where it is; past the fourth level since 2026-11-30', async () => {
  const { dropInto, indexTree, MAX_DEPTH } = await load();
  const node = (id, children = []) => ({ id, name: id, children });
  const index = indexTree([node('a', [node('a1', [node('a2')])]), node('b', [node('b1', [node('b2')])]), node('c')]);
  // what was 'deep' under the rule of four levels is taken now
  assert.deepEqual([['c', 'a'], ['c', 'a1'], ['c', 'a2'], ['a1', 'c'], ['a1', null], ['a2', null]].map(([id, to]) => dropInto(index, id, to)), ['', '', '', '', '', '']);
  assert.deepEqual([['a', 'a'], ['a', 'a1'], ['a', 'a2'], ['a1', 'a'], ['a', null], ['a', 'b'], ['a1', 'b1'], ['a', 'gone'], ['gone', 'a']].map(([id, to]) => dropInto(index, id, to)),
    ['inside', 'inside', 'inside', 'there', 'there', '', '', 'gone', 'gone']);
  // only the safety bound is left: level MAX_DEPTH (65) is the deepest a project goes
  assert.equal(MAX_DEPTH, 65);
  let chain = node('x63');
  for (let n = 62; n >= 0; n -= 1) chain = node(`x${n}`, [chain]); // x0 at level 2 … x63 at level 65
  const deep = indexTree([chain, node('leaf'), node('pair', [node('pair1')])]);
  assert.equal(deep.get('x63').level, 65);
  assert.deepEqual([dropInto(deep, 'leaf', 'x62'), dropInto(deep, 'leaf', 'x63'), dropInto(deep, 'pair', 'x61'), dropInto(deep, 'pair', 'x62')], ['', 'deep', '', 'deep']);
});
