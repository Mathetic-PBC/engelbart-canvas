'use strict';

// Where the sidebar's next row and ⌘J go (model/nav.js, 2026-09-22).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/model/nav.js')).href);

const P = 'p', Q = 'q';
const place = (workspaceId, at, projectId = P) => ({ projectId, workspaceId, at, name: workspaceId.toUpperCase(), path: workspaceId, projectName: projectId });
const agent = (id, workspaceId, status, finished, projectId = P) => ({ id, kind: 'bart', projectId, workspaceId, status, started: '2026-09-22T10:00:00.000Z', finished, name: workspaceId ? workspaceId.toUpperCase() : '' });
const here = (workspaceId, projectId = P) => ({ projectId, workspaceId });

test('next: with nothing waiting, the recent workspaces take turns; an edit makes the next one where you came from', async () => {
  const { nextPlace } = await load();
  const recent = [place('a', '2026-09-22T12:00:00.000Z'), place('b', '2026-09-22T11:00:00.000Z'), place('c', '2026-09-22T10:00:00.000Z')];
  assert.equal(nextPlace({ here: here('a'), recent }).workspaceId, 'b', 'from the newest, the one before it');
  assert.equal(nextPlace({ here: here('b'), recent }).workspaceId, 'c', 'looking around without writing goes on through all three');
  assert.equal(nextPlace({ here: here('c'), recent }).workspaceId, 'a', 'and round');
  assert.equal(nextPlace({ here: here('z'), recent }).workspaceId, 'a', 'from anywhere else, the one written in last');
  const afterEdit = [place('b', '2026-09-22T12:05:00.000Z'), place('a', '2026-09-22T12:00:00.000Z'), place('c', '2026-09-22T10:00:00.000Z')];
  assert.equal(nextPlace({ here: here('b'), recent: afterEdit }).workspaceId, 'a', 'wrote in b: back to a');
  assert.equal(nextPlace({ here: here('a'), recent: [place('a', '2026-09-22T12:00:00.000Z')] }), null, 'only here: nowhere to go');
  assert.equal(nextPlace({ here: here('a'), recent: [] }), null);
  assert.equal(nextPlace({ here: here('a'), recent }).why, 'recent');
  assert.equal(nextPlace({ here: here('a', Q), recent }).workspaceId, 'a', 'the same workspace id in another project is another place');
});

test('next: turns of ⌘J that keep the order go through every recent workspace and round, however many (2026-11-13)', async () => {
  const { nextPlace } = await load();
  // A turn leaves `recent` as it was (main/store/projects.cjs recordUse `turn`), so only `here` moves.
  const recent = ['a', 'b', 'c', 'd', 'e'].map((id, i) => place(id, `2026-11-13T12:0${5 - i}:00.000Z`));
  const seen = [];
  let at = 'a';
  for (let press = 0; press < 5; press += 1) { at = nextPlace({ here: here(at), recent }).workspaceId; seen.push(at); }
  assert.deepEqual(seen, ['b', 'c', 'd', 'e', 'a']);
  // Gone to by a click, a workspace is at the front: the next turn is where you came from, then on round.
  const clicked = [place('d', '2026-11-13T12:10:00.000Z'), ...recent.filter((entry) => entry.workspaceId !== 'd')];
  assert.equal(nextPlace({ here: here('d'), recent: clicked }).workspaceId, 'a');
});

test('workspaces worked in last: a recent entry counts by when it was written in, not when it was gone to', async () => {
  const { workspaceActivity } = await import(pathToFileURL(path.join(__dirname, '../src/renderer/model/sidebar.js')).href);
  const roots = [{ id: 'a', edited: '2026-11-13T09:00:00.000Z', children: [] }, { id: 'b', edited: '2026-11-13T09:00:00.000Z', children: [] }, { id: 'c', edited: '2026-11-13T09:00:00.000Z', children: [] }];
  const { own } = workspaceActivity(roots, [
    { workspaceId: 'a', at: '2026-11-13T12:00:00.000Z', wrote: null },
    { workspaceId: 'b', at: '2026-11-13T12:00:00.000Z', wrote: '2026-11-13T11:00:00.000Z' },
    { workspaceId: 'c', at: '2026-11-13T10:00:00.000Z' },
  ]);
  assert.deepEqual(['a', 'b', 'c'].map((id) => new Date(own.get(id)).toISOString().slice(11, 16)), ['09:00', '11:00', '10:00']);
});

test('next: an agent waiting for you comes first, the one that has waited longest; running ones and the one you are in never count', async () => {
  const { nextPlace } = await load();
  const recent = [place('a', '2026-09-22T12:00:00.000Z'), place('b', '2026-09-22T11:00:00.000Z')];
  const agents = [
    agent('1', 'c', 'waiting', '2026-09-22T12:10:00.000Z'),
    agent('2', 'd', 'waiting', '2026-09-22T12:02:00.000Z'),
    agent('3', 'e', 'running', null),
    agent('4', 'a', 'waiting', '2026-09-22T12:00:00.000Z'),
    agent('5', 'd', 'waiting', '2026-09-22T12:05:00.000Z'),
    agent('6', null, 'waiting', '2026-09-22T11:00:00.000Z'),
  ];
  const next = nextPlace({ here: here('a'), recent, agents });
  assert.deepEqual([next.workspaceId, next.why, next.waiting, next.at], ['d', 'agent', 2, '2026-09-22T12:02:00.000Z'], 'd waited longest; two workspaces wait; a is here; an agent of no workspace is not a place');
  assert.equal(nextPlace({ here: here('a'), recent, agents: agents.filter((a) => a.workspaceId !== 'd' && a.workspaceId !== 'c') }).why, 'recent', 'nothing waiting elsewhere: back to the recent ones');
});

test('ago, and the workspace switcher\'s search over every workspace of the tree', async () => {
  const { ago, flatWorkspaces, findWorkspaces } = await load();
  const now = Date.parse('2026-09-22T12:00:00.000Z');
  assert.deepEqual(['2026-09-22T11:59:40.000Z', '2026-09-22T11:56:00.000Z', '2026-09-22T09:00:00.000Z', '2026-09-19T12:00:00.000Z', 'nope'].map((iso) => ago(iso, now)), ['now', '4 min', '3 h', '3 d', '']);
  const tree = [
    { id: '1', name: 'User Interface', status: 'open', children: [{ id: '2', name: 'Improving workspace navigation', status: 'progress', children: [] }, { id: '3', name: 'Focusing the attention of the user', status: 'open', children: [] }] },
    { id: '4', name: 'Library', status: 'done', children: [{ id: '5', name: 'Library context', status: 'open', children: [{ id: '6', name: 'Navigation of papers', status: 'open', children: [] }] }] },
  ];
  const all = flatWorkspaces(tree);
  assert.deepEqual(all.map((w) => [w.id, w.above.join(' / ')]), [['1', ''], ['2', 'User Interface'], ['3', 'User Interface'], ['4', ''], ['5', 'Library'], ['6', 'Library / Library context']]);
  assert.deepEqual(findWorkspaces(all, 'navigation').map((w) => w.id), ['6', '2'], 'at any depth; a name that starts with the words comes first');
  assert.deepEqual(findWorkspaces(all, 'lib').map((w) => w.id), ['4', '5'], 'titles only: "Navigation of papers" is under Library but not named so');
  assert.deepEqual(findWorkspaces(all, 'user attention').map((w) => w.id), ['3'], 'every word, in any order');
  assert.deepEqual(findWorkspaces(all, '  '), []);
});

test('places to go: waiting agents first (longest waiting, once each), then the recent ones newest first; never here; ⌘J\'s one marked', async () => {
  const { placesToGo, nextPlace } = await load();
  const recent = [place('a', '2026-09-22T12:00:00.000Z'), place('b', '2026-09-22T11:00:00.000Z'), place('c', '2026-09-22T10:00:00.000Z')];
  const agents = [agent('1', 'd', 'waiting', '2026-09-22T12:10:00.000Z'), agent('2', 'c', 'waiting', '2026-09-22T12:02:00.000Z'), agent('3', 'e', 'running', null), agent('4', 'd', 'waiting', '2026-09-22T12:20:00.000Z')];
  const list = placesToGo({ here: here('a'), recent, agents });
  assert.deepEqual(list.map((entry) => entry.workspaceId), ['c', 'd', 'b']);
  assert.deepEqual(list.map((entry) => entry.why), ['agent', 'agent', 'recent']);
  assert.deepEqual(list.filter((entry) => entry.next).map((entry) => entry.workspaceId), [nextPlace({ here: here('a'), recent, agents }).workspaceId]);
  const quiet = placesToGo({ here: here('b'), recent });
  assert.deepEqual(quiet.map((entry) => entry.workspaceId), ['a', 'c'], 'newest first, not in ⌘J\'s turn order');
  assert.deepEqual(quiet.filter((entry) => entry.next).map((entry) => entry.workspaceId), ['c'], '⌘J from b goes on to c');
  assert.deepEqual(placesToGo({ here: here('a'), recent: [place('a', '2026-09-22T12:00:00.000Z')] }), [], 'only here: nothing');
  assert.equal(placesToGo({ here: here('a', Q), recent }).length, 3, 'another project\'s a is another place');
});

test('wsLabel: a workspace tab shows its own name, no longer than "Workspace" (MATH-20)', async () => {
  const { wsLabel } = await import(pathToFileURL(path.join(__dirname, '../src/renderer/model/names.js')).href);
  assert.equal(wsLabel('Thesis'), 'Thesis');
  assert.equal(wsLabel('Literature'), 'Literatu\u2026');
  assert.equal(wsLabel('Exactly 9'), 'Exactly 9');
  assert.equal(wsLabel('Big new plan'), 'Big new\u2026', 'no space before the ellipsis');
  assert.equal(wsLabel(''), 'Workspace');
});

test('⌘J has three places while the project has three: the ones worked in, then its others by when each last changed (2026-11-22)', async () => {
  const { atLeast, flatWorkspaces, nextPlace } = await load();
  const roots = [
    { id: 'a', name: 'Alpha', edited: '2026-11-01T10:00:00.000Z', children: [{ id: 'c', name: 'Gamma', edited: '2026-11-20T10:00:00.000Z', children: [] }] },
    { id: 'b', name: 'Beta', edited: '2026-11-10T10:00:00.000Z', children: [] },
    { id: 'd', name: 'Delta', edited: null, children: [] },
  ];
  const places = flatWorkspaces(roots);
  assert.deepEqual(places.map((p) => [p.id, p.edited]), [['a', '2026-11-01T10:00:00.000Z'], ['c', '2026-11-20T10:00:00.000Z'], ['b', '2026-11-10T10:00:00.000Z'], ['d', null]]);
  const about = { projectId: P, projectName: 'Proj' };
  const none = atLeast([], places, about);
  assert.deepEqual(none.map((e) => e.workspaceId), ['c', 'b', 'a'], 'none worked in: the three changed last');
  assert.deepEqual([none[0].projectId, none[0].name, none[0].path, none[0].projectName, none[0].at], [P, 'Gamma', 'Alpha/Gamma', 'Proj', '2026-11-20T10:00:00.000Z']);
  const one = atLeast([place('d', '2026-11-22T09:00:00.000Z')], places, about);
  assert.deepEqual(one.map((e) => e.workspaceId), ['d', 'c', 'b'], 'the one worked in first, then two more');
  const three = [place('a', '3'), place('b', '2'), place('d', '1')];
  assert.equal(atLeast(three, places, about), three, 'three worked in: as they are');
  assert.deepEqual(atLeast([], places.slice(0, 2), about).map((e) => e.workspaceId), ['c', 'a'], 'a project with two has two');
  // ⌘J goes round them from a place that is not one of them
  const seen = []; let at = 'd';
  for (let press = 0; press < 4; press += 1) { at = nextPlace({ here: here(at), recent: none }).workspaceId; seen.push(at); }
  assert.deepEqual(seen, ['c', 'b', 'a', 'c']);
});

test('⌘J\'s places: every one worked in during the last day, of every project, however many; at least three, however old (2026-12-11)', async () => {
  const { dayPlaces, nextPlace, DAY } = await load();
  const now = Date.parse('2026-11-30T23:30:00.000Z');
  const ago = (hours) => new Date(now - hours * 3600000).toISOString();
  const worked = (workspaceId, hours, projectId = P) => ({ ...place(workspaceId, ago(hours), projectId), wrote: ago(hours) });
  // Hudson's 2026-11-30: two projects, sub-projects, more than three places, more than an hour apart
  const day = [worked('a', 0.1), worked('a1', 1.5), worked('x', 3, Q), worked('a2', 5), worked('y', 9, Q), worked('b', 23.5)];
  const old = [worked('c', 30), worked('d', 24 * 21)];
  const list = dayPlaces([...old, ...day], { now });
  assert.deepEqual(list.map((e) => e.workspaceId), ['a', 'a1', 'x', 'a2', 'y', 'b'], 'all six of the last day, newest first, both projects; none older');
  assert.equal(DAY, 24 * 3600000, 'a day is the last 24 hours, not since midnight');
  // round and round through all of them, across projects
  const seen = []; let at = here('a');
  for (let press = 0; press < 7; press += 1) { const to = nextPlace({ here: at, recent: list }); seen.push(to.workspaceId); at = here(to.workspaceId, to.projectId); }
  assert.deepEqual(seen, ['a1', 'x', 'a2', 'y', 'b', 'a', 'a1']);
  // a quiet day: the three worked in last, weeks ago too
  assert.deepEqual(dayPlaces([worked('c', 30), worked('a', 2), worked('d', 24 * 21), worked('e', 24 * 40)], { now }).map((e) => e.workspaceId), ['a', 'c', 'd']);
  assert.deepEqual(dayPlaces([worked('d', 24 * 21)], { now }).map((e) => e.workspaceId), ['d'], 'one ever: one (atLeast fills from disk)');
  // an entry kept with only `at` (before 2026-11-13) counts by it
  assert.deepEqual(dayPlaces([place('z', ago(2))], { now }).map((e) => e.workspaceId), ['z']);
});
