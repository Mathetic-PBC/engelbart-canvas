'use strict';
// A Curius save listed on the person's website (src/main/curius/website.cjs, 2026-12-11) against real git repositories
// made here: a bare one standing in for GitHub, and a working copy standing in for ~/hudsonmp.github.io, with edits of
// the person's own in it that must not be touched. Nothing leaves this machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createWebsite, listed, withEntry, DATA, PAGE } = require('../src/main/curius/website.cjs');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
const who = (dir) => { git(dir, 'config', 'user.name', 'Site Owner'); git(dir, 'config', 'user.email', 'owner@example.invalid'); git(dir, 'config', 'commit.gpgsign', 'false'); };

function site({ readings = null } = {}) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-site-'));
  const remote = path.join(top, 'remote.git'), work = path.join(top, 'site');
  git(top, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  git(top, 'clone', '--quiet', remote, work);
  who(work);
  fs.mkdirSync(path.join(work, '_data'), { recursive: true });
  fs.writeFileSync(path.join(work, '_config.yml'), 'title: blank\n');
  fs.writeFileSync(path.join(work, '_data', 'podcasts.yml'), '- title: "A show"\n');
  if (readings != null) fs.writeFileSync(path.join(work, DATA), readings);
  git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', 'start'); git(work, 'push', '--quiet', 'origin', 'main');
  git(work, 'remote', 'set-head', 'origin', 'main');
  // the person's own work in progress: an edit and a new file, neither committed
  fs.writeFileSync(path.join(work, '_config.yml'), 'title: blank\n# mine, not committed\n');
  fs.writeFileSync(path.join(work, 'draft.md'), 'a draft\n');
  return { top, remote, work };
}
const at = new Date(2026, 11, 11, 15, 30);
const remoteFile = (remote, file) => git(remote, 'show', `main:${file}`);

test('the first reading: the list and the page that shows it, one commit on the remote; the person\'s working copy untouched', async () => {
  const { remote, work } = site();
  const statusBefore = git(work, 'status', '--porcelain');
  const headBefore = git(work, 'rev-parse', 'HEAD');
  const website = createWebsite({ now: () => at });
  assert.deepEqual(await website.check(work), { name: 'site' });
  const done = await website.add({ folder: work, url: 'https://www.theintrinsicperspective.com/p/why-we-stopped-making-einsteins', title: 'Why we stopped making Einsteins' });
  assert.equal(done.added, true);
  assert.equal(done.page, true);
  assert.equal(done.branch, 'main');
  assert.equal(remoteFile(remote, DATA), '- title: "Why we stopped making Einsteins"\n  link: "https://www.theintrinsicperspective.com/p/why-we-stopped-making-einsteins"\n  date: "2026-12-11"\n');
  assert.match(remoteFile(remote, PAGE), /permalink: \/readings\//);
  assert.match(remoteFile(remote, PAGE), /site\.data\.readings \| reverse/);
  assert.equal(remoteFile(remote, '_data/podcasts.yml'), '- title: "A show"\n', 'the rest of the site as it was');
  assert.equal(git(remote, 'rev-list', '--count', 'main').trim(), '2');
  assert.match(git(remote, 'log', '-1', '--format=%s%n%an', 'main'), /^Reading: Why we stopped making Einsteins\nSite Owner/);
  assert.equal(git(work, 'status', '--porcelain'), statusBefore, 'the working copy as it was: its edit and its draft');
  assert.equal(git(work, 'rev-parse', 'HEAD'), headBefore, 'its branch not moved');
  assert.equal(fs.existsSync(path.join(work, DATA)), false, 'nothing written into it');
});

test('more readings: added after the ones there (hand-written ones kept), the page not written again; one listed already is not added', async () => {
  const { remote, work } = site({ readings: '# my readings\n- title: Old one\n  link: https://example.com/old/\n  date: 2026-01-01\n' });
  fs.mkdirSync(path.join(work, '_pages'), { recursive: true });
  const website = createWebsite({ now: () => at });
  const first = await website.add({ folder: work, url: 'https://example.com/new', title: 'New "quoted" one: with a colon' });
  assert.equal(first.added, true);
  assert.equal(first.page, true);
  const second = await website.add({ folder: work, url: 'https://example.com/second', title: 'Second' });
  assert.equal(second.page, false, 'the page is there now');
  assert.deepEqual(await website.add({ folder: work, url: 'https://example.com/old#part', title: 'Old again' }), { added: false, listed: true });
  assert.deepEqual(await website.add({ folder: work, url: 'https://example.com/new', title: 'New again' }), { added: false, listed: true });
  const list = remoteFile(remote, DATA);
  assert.ok(list.startsWith('# my readings\n- title: Old one\n'));
  assert.match(list, /- title: "New \\"quoted\\" one: with a colon"\n  link: "https:\/\/example.com\/new"\n/);
  assert.ok(list.indexOf('example.com/new') < list.indexOf('example.com/second'), 'oldest first; the page shows newest first');
  assert.equal(git(remote, 'rev-list', '--count', 'main').trim(), '3');
});

test('the branch moved since it was fetched (pushed from elsewhere): made again on top, nothing of the other push lost', async () => {
  const { top, remote, work } = site();
  const other = path.join(top, 'elsewhere');
  git(top, 'clone', '--quiet', remote, other); who(other);
  let pushedElsewhere = false;
  const real = require('../src/main/curius/website.cjs').runGit;
  const gitWithRace = async (folder, args, options) => {
    if (args[0] === 'push' && !pushedElsewhere) {
      pushedElsewhere = true;
      fs.writeFileSync(path.join(other, 'news.md'), 'news\n');
      git(other, 'add', '-A'); git(other, 'commit', '--quiet', '-m', 'news'); git(other, 'push', '--quiet', 'origin', 'main');
    }
    return real(folder, args, options);
  };
  const done = await createWebsite({ git: gitWithRace, now: () => at }).add({ folder: work, url: 'https://example.com/a', title: 'A' });
  assert.equal(done.added, true);
  assert.equal(remoteFile(remote, 'news.md'), 'news\n', 'the other push kept');
  assert.match(remoteFile(remote, DATA), /example\.com\/a/);
});

test('a folder that cannot take them says why; the list read loosely', async () => {
  const website = createWebsite({ now: () => at });
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-notgit-'));
  await assert.rejects(website.check(plain), /is not a git repository/);
  const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'curius-noremote-'));
  git(lone, 'init', '--quiet');
  await assert.rejects(website.check(lone), /no remote to publish to/);
  await assert.rejects(website.check('relative/path'), /Choose your website/);
  assert.equal(listed("- title: x\n  link: 'https://a.example/p/'\n", 'https://a.example/p'), true);
  assert.equal(listed('- link: https://a.example/p\n', 'https://a.example/q'), false);
  assert.equal(withEntry('', { title: '  Two\n lines ', url: 'https://x.example', date: '2026-12-11' }), '- title: "Two lines"\n  link: "https://x.example"\n  date: "2026-12-11"\n');
});
