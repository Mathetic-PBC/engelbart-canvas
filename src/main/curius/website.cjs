'use strict';

// A page saved to Curius also listed on the person's own website (2026-12-11; Hudson, Nov 29: "saving a website to my
// curius should also save it to my website", and on Dec 11: "This should be default off, but basically I should be able
// to toggle it on in the stage toggle ... it shouldn't be retroactive"). The website is a static site kept in a git
// repository on this Mac whose pushes publish it (Hudson's: hudsonmp.github.io, Jekyll al-folio on GitHub Pages, its data
// lists in _data/*.yml as its books and podcasts are). Each page goes as one entry of `_data/readings.yml` ({ title, link,
// date }, oldest first); `_pages/readings.md` lists them, newest first, at /readings/, and is written with the first entry
// when the site has no such page.
//
// The person's working copy is never touched, whatever is in it: the entry is committed on top of what the remote's
// branch has now (fetch, a temporary index of that tree with the one file changed, commit-tree) and pushed there. Their
// checkout is then a commit behind, as after a push from anywhere else. A push refused because the branch moved meanwhile
// is made again on top of it. git runs with no terminal to ask on (no password prompt can hang it).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const DATA = '_data/readings.yml';
const PAGE = '_pages/readings.md';
const TRIES = 3;
const PAGE_TEXT = `---
layout: page
title: readings
permalink: /readings/
nav: true
nav_order: 10
---

<ul class="readings" style="list-style: none; padding-left: 0;">
{% assign readings = site.data.readings | reverse %}
{% for r in readings %}
  <li style="margin-bottom: 0.6rem;"><a href="{{ r.link }}" target="_blank" rel="noopener noreferrer">{{ r.title | escape }}</a>{% if r.date %} <span class="text-muted" style="font-size: 0.85em;">· {{ r.date }}</span>{% endif %}</li>
{% endfor %}
</ul>
`;

/** git in `folder` → its output; rejects with git's own words (stderr) as the message. */
function runGit(folder, args, { env = {}, input = null } = {}) {
  return new Promise((resolve, reject) => {
    const base = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }) };
    const child = execFile('git', ['-C', folder, ...args], { env: { ...base, ...env }, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) { reject(Object.assign(new Error(String(stderr || error.message).trim().split('\n').filter((line) => line.trim() && !/^hint:/.test(line)).slice(-3).join(' ') || error.message), { code: error.code })); return; }
      resolve(String(stdout));
    });
    if (input != null) child.stdin.end(input);
  });
}

/** A page's address as it is compared with the list's: no fragment, no trailing slash. */
const sameAddress = (value) => String(value || '').trim().replace(/#.*$/, '').replace(/\/+$/, '');
/** Whether the YAML list `text` has an entry for `url` (its `link:` lines, quoted or not). */
function listed(text, url) {
  const want = sameAddress(url);
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*-?\s*link:\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    let value = m[1];
    if (/^".*"$/.test(value)) { try { value = JSON.parse(value); } catch { /* as it is */ } } else value = value.replace(/^'(.*)'$/, '$1');
    if (sameAddress(value) === want) return true;
  }
  return false;
}
/** `text` (the list as it is, maybe empty) with one entry after it. Strings in double quotes (JSON's are YAML's). */
function withEntry(text, { title, url, date }) {
  const head = String(text || '');
  const body = `- title: ${JSON.stringify(String(title || url).replace(/\s+/g, ' ').trim().slice(0, 300))}\n  link: ${JSON.stringify(String(url))}\n  date: ${JSON.stringify(date)}\n`;
  return head.trim() ? `${head.replace(/\s*$/, '')}\n\n${body}` : body;
}
/** A local day, YYYY-MM-DD. */
const dayOf = (at) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

/**
 * `git(folder, args, { env, input })` runs git (runGit unless a test gives a stand-in); `now()` the time an entry is dated
 * by. → { check(folder), add({ folder, url, title }) }, one add at a time.
 */
function createWebsite({ git = runGit, now = () => new Date(), tmp = os.tmpdir() } = {}) {
  /** A folder that can take readings: a git working copy with a remote `origin`. → { name } (the folder's), or thrown. */
  async function check(folder) {
    if (!folder || !path.isAbsolute(folder)) throw new Error('Choose your website’s folder.');
    try { await git(folder, ['rev-parse', '--is-inside-work-tree']); } catch { throw new Error(`${path.basename(folder)} is not a git repository.`); }
    try { await git(folder, ['remote', 'get-url', 'origin']); } catch { throw new Error(`${path.basename(folder)} has no remote to publish to (origin).`); }
    return { name: path.basename(folder) };
  }

  /** The remote's branch pushes publish: what origin/HEAD names, else main. */
  async function branchOf(folder) {
    try { return (await git(folder, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim().replace(/^origin\//, '') || 'main'; } catch { return 'main'; }
  }

  async function addNow({ folder, url, title }) {
    await check(folder);
    const branch = await branchOf(folder);
    for (let tries = 1; ; tries += 1) {
      await git(folder, ['fetch', '--quiet', 'origin', branch]);
      const base = (await git(folder, ['rev-parse', 'FETCH_HEAD'])).trim();
      let current = '';
      try { current = await git(folder, ['show', `${base}:${DATA}`]); } catch { current = ''; }
      if (listed(current, url)) return { added: false, listed: true };
      const hasPage = await git(folder, ['cat-file', '-e', `${base}:${PAGE}`]).then(() => true, () => false);
      const index = path.join(tmp, `engelbart-readings-${process.pid}-${Date.now()}-${tries}.index`);
      const env = { GIT_INDEX_FILE: index };
      let commit = '';
      try {
        await git(folder, ['read-tree', base], { env });
        const blob = (await git(folder, ['hash-object', '-w', '--stdin'], { input: withEntry(current, { title, url, date: dayOf(now()) }) })).trim();
        await git(folder, ['update-index', '--add', '--cacheinfo', `100644,${blob},${DATA}`], { env });
        if (!hasPage) {
          const page = (await git(folder, ['hash-object', '-w', '--stdin'], { input: PAGE_TEXT })).trim();
          await git(folder, ['update-index', '--add', '--cacheinfo', `100644,${page},${PAGE}`], { env });
        }
        const tree = (await git(folder, ['write-tree'], { env })).trim();
        commit = (await git(folder, ['commit-tree', tree, '-p', base, '-m', `Reading: ${String(title || url).replace(/\s+/g, ' ').trim().slice(0, 120)}\n\nSaved to Curius from Engelbart: ${url}`])).trim();
      } finally {
        fs.rmSync(index, { force: true });
      }
      try {
        await git(folder, ['push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`]);
        return { added: true, commit, branch, page: !hasPage };
      } catch (error) {
        // the branch moved since the fetch: made again on top of it
        if (tries < TRIES && /rejected|non-fast-forward|fetch first|stale info/i.test(error.message)) continue;
        throw error;
      }
    }
  }

  let queue = Promise.resolve();
  function add(entry) {
    const job = queue.then(() => addNow(entry));
    queue = job.catch(() => {});
    return job;
  }
  return { check, add };
}

module.exports = { createWebsite, listed, withEntry, dayOf, runGit, DATA, PAGE, PAGE_TEXT };
