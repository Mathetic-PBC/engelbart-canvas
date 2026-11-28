'use strict';
// A file of the person's own, moved or deleted (src/main/store/file-follow.cjs, 2026-11-22): real files in a folder of
// the test's own; the library is a list held here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { followFiles, fateOf, idOf, inTrash, IDS_FILE, RECORD_FILE } = require('../src/main/store/file-follow.cjs');

const mac = process.platform === 'darwin';
function library(rows) {
  const calls = [];
  return {
    rows, calls,
    db: {
      list: async () => rows.map((row) => ({ ...row })),
      updatePath: async (id, file) => { calls.push(['updatePath', id, file]); const row = rows.find((r) => r.id === id); if (row) row.path = file; },
      // as db.cjs's: `path` alone (2026-11-28: this fake once rewrote folder_path too, which the real one never did, and a
      // folder row that moved was found moved again every pass, three seconds apart, for as long as the app ran)
      rewritePathPrefix: async (from, to) => { calls.push(['rewritePathPrefix', from, to]); for (const row of rows) if (row.path && row.path.startsWith(from)) row.path = to + row.path.slice(from.length); },
      updateFolderPath: async (id, folder) => { calls.push(['updateFolderPath', id, folder]); const row = rows.find((r) => r.id === id); if (row && row.folder_path) row.folder_path = folder; return row ? { ...row } : null; },
      remove: async (id) => { calls.push(['remove', id]); const at = rows.findIndex((r) => r.id === id); if (at >= 0) rows.splice(at, 1); },
    },
  };
}

test('what a path and an identity say', () => {
  assert.equal(inTrash('/Users/x/.Trash/a.pdf'), true);
  assert.equal(inTrash('/Volumes/Disk/.Trashes/501/a.pdf'), true);
  assert.equal(inTrash('/Users/x/Trash talk/a.pdf'), false);
  assert.equal(idOf('/nowhere/at/all'), null);
});

test('fateOf: no identity or no volume is unknown; gone from a mounted volume is gone; found is moved, or trashed in a Trash', async () => {
  assert.deepEqual(await fateOf(null), { state: 'unknown' });
  const had = { dev: 7, ino: 99 };
  assert.deepEqual(await fateOf(had, { exists: () => false, resolve: async () => '/x' }), { state: 'unknown' }, 'its volume is not mounted');
  assert.deepEqual(await fateOf(had, { exists: (p) => p === '/.vol/7/2', resolve: async () => '/x' }), { state: 'gone' });
  assert.deepEqual(await fateOf(had, { exists: () => true, resolve: async () => '/Users/x/new/a.pdf' }), { state: 'moved', path: '/Users/x/new/a.pdf' });
  assert.deepEqual(await fateOf(had, { exists: () => true, resolve: async () => '/Users/x/.Trash/a.pdf' }), { state: 'trashed', path: '/Users/x/.Trash/a.pdf' });
  assert.deepEqual(await fateOf(had, { exists: () => true, resolve: async () => '' }), { state: 'unknown' }, 'there, but where cannot be said');
});

test('a file moved is followed; one deleted or put in a Trash leaves the library, unless it carries ink; the rest is left', { skip: !mac }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-follow-')));
  const dataRoot = path.join(root, 'data'), mine = path.join(root, 'mine');
  for (const dir of [dataRoot, path.join(dataRoot, 'assets'), mine, path.join(mine, 'moved to'), path.join(mine, '.Trash'), path.join(mine, 'folder')]) fs.mkdirSync(dir, { recursive: true });
  const file = (name) => { const f = path.join(mine, name); fs.writeFileSync(f, name); return f; };
  fs.writeFileSync(path.join(dataRoot, 'assets', 'copy.pdf'), 'copy');
  fs.writeFileSync(path.join(mine, 'folder', 'inside.md'), 'inside');
  const lib = library([
    { id: 'moved', name: 'Moved', type: 'pdf', tags: [], path: file('moved.pdf') },
    { id: 'deleted', name: 'Deleted', type: 'pdf', tags: [], path: file('deleted.pdf') },
    { id: 'trashed', name: 'Trashed', type: 'md', tags: [], path: file('trashed.md') },
    { id: 'inked', name: 'Inked', type: 'pdf', tags: [], path: file('inked.pdf') },
    { id: 'stays', name: 'Stays', type: 'md', tags: [], path: file('stays.md') },
    { id: 'never-seen', name: 'Never seen', type: 'pdf', tags: [], path: path.join(mine, 'was-missing-already.pdf') },
    { id: 'copy', name: 'Copy', type: 'pdf', tags: [], path: path.join(dataRoot, 'assets', 'copy.pdf'), url: 'https://example.org/copy.pdf' },
    { id: 'link', name: 'Link', type: 'website', tags: [], path: null, url: 'https://example.org/' },
    { id: 'folder', name: 'Folder', type: 'folder', tags: [], path: null, folder_path: path.join(mine, 'folder') },
    { id: 'in-folder', name: 'In folder', type: 'md', tags: [], path: path.join(mine, 'folder', 'inside.md') },
  ]);
  const ctx = { dataRoot, libraryDb: lib.db };
  let told = 0;
  const pass = () => followFiles(ctx, { hasInk: (row) => row.id === 'inked', onChange: () => { told += 1; }, now: () => '2026-11-22T12:00:00.000Z' });

  // first pass: every file that is there is written down; nothing changes
  assert.deepEqual(await pass(), { known: 7, moved: 0, removed: 0, kept: 0, unknown: 1 });
  assert.deepEqual(lib.calls, []);
  assert.equal(told, 0);
  const ids = JSON.parse(fs.readFileSync(path.join(dataRoot, IDS_FILE), 'utf8'));
  assert.deepEqual(Object.keys(ids).sort(), ['deleted', 'folder', 'in-folder', 'inked', 'moved', 'stays', 'trashed']);

  // the person moves, renames, deletes
  fs.renameSync(path.join(mine, 'moved.pdf'), path.join(mine, 'moved to', 'renamed too.pdf'));
  fs.unlinkSync(path.join(mine, 'deleted.pdf'));
  fs.renameSync(path.join(mine, 'trashed.md'), path.join(mine, '.Trash', 'trashed.md'));
  fs.unlinkSync(path.join(mine, 'inked.pdf'));
  fs.renameSync(path.join(mine, 'folder'), path.join(mine, 'folder renamed'));

  const second = await pass();
  assert.deepEqual(second, { known: 1, moved: 3, removed: 2, kept: 1, unknown: 1 }, 'stays; moved, the folder and what is in it; deleted and trashed; inked; never seen');
  const row = (id) => lib.rows.find((r) => r.id === id);
  assert.equal(row('moved').path, path.join(mine, 'moved to', 'renamed too.pdf'), 'the row has the new path');
  assert.equal(row('folder').folder_path, path.join(mine, 'folder renamed'));
  assert.equal(row('in-folder').path, path.join(mine, 'folder renamed', 'inside.md'), 'a file in a folder that moved goes with it');
  assert.equal(row('deleted'), undefined, 'deleted: out of the library');
  assert.equal(row('trashed'), undefined, 'in a Trash: out of the library');
  assert.ok(row('inked'), 'its file is gone, its ink is the person\'s: the row stays');
  assert.ok(row('never-seen') && row('copy') && row('link') && row('stays'), 'what cannot be told, the library\'s own copy and a link are left');
  assert.equal(told, 1, 'the library is said to have changed, once');
  const record = JSON.parse(fs.readFileSync(path.join(dataRoot, RECORD_FILE), 'utf8'));
  assert.deepEqual(record.removed.map((r) => [r.id, r.name, r.was, r.path === path.join(mine, r.id === 'deleted' ? 'deleted.pdf' : 'trashed.md')]), [['deleted', 'Deleted', 'gone', true], ['trashed', 'Trashed', 'trashed', true]], 'what each row was is written down');

  // again: nothing more to do, and the library is not said to have changed (a folder followed once stays followed)
  lib.calls.length = 0;
  assert.deepEqual(await pass(), { known: 4, moved: 0, removed: 0, kept: 1, unknown: 1 });
  assert.deepEqual(lib.calls, []);
  assert.equal(told, 1, 'no change, no announcement: the pass that follows an announcement does not announce again');
  fs.rmSync(root, { recursive: true, force: true });
});

test('off the Mac nothing is done', async () => {
  const lib = library([{ id: 'a', name: 'A', type: 'pdf', tags: [], path: '/nowhere/a.pdf' }]);
  assert.deepEqual(await followFiles({ dataRoot: os.tmpdir(), libraryDb: lib.db }, { platform: 'linux' }), { known: 0, moved: 0, removed: 0, kept: 0, unknown: 0 });
  assert.deepEqual(lib.calls, []);
});
