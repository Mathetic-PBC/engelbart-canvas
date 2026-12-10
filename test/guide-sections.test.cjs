'use strict';

// A source's suggested sections from every @discover guide the person has (2026-11-11, src/main/store/guide-sections.cjs):
// read from the projects' documents (workspaces, their archived versions, notes), the current project's first; a source
// matched however its address is spelled, a library row by its address and its file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const guide = require('../src/main/store/guide-sections.cjs');

const enc = encodeURIComponent;
const read = (address, label, find, to = '') => `bart> **Read:** [${label}](${address}#find=${enc(find)}${to ? `&to=${enc(to)}` : ''})`;

function dataRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eb-guide-sections-'));
  const project = (slug, id) => { const dir = path.join(root, slug); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ id, name: slug })); return dir; };
  const workspace = (dir, name, text) => { const ws = path.join(dir, name); fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(ws, 'meta.json'), JSON.stringify({ id: `${name}-id`, status: 'open' })); fs.writeFileSync(path.join(ws, 'workspace.md'), text); return ws; };
  return { root, project, workspace };
}

const ROW_ID = '11111111-1111-4111-8111-111111111111';

test('documentLinks: a Discover reply\'s passage links, by who answered; citations, title links, code and other agents\' replies are none', () => {
  const text = [
    'bart# [discover 2026-10-12T21:41:00Z] Papers on skimming',
    '@discover skimming',
    'bart> ## This paper',
    'bart> **[Scim](/Users/h/Scim.pdf)** · Fok · 2023',
    read('/Users/h/Scim.pdf', '3.2 Design Goals', 'We introduce seven design goals', 'a tool that supports'),
    'bart> `[not a link](/Users/h/Scim.pdf#find=code)`',
    'bart> ```',
    `bart> [fenced](/Users/h/Scim.pdf#find=${enc('in a block')})`,
    'bart> ```',
    'bart> *Discover · Claude Opus*',
    '',
    '@chat what does it say?',
    `bart> It says so [1](/Users/h/Scim.pdf#find=${enc('highlights only present')}&cite=source).`,
    `bart> And [here](/Users/h/Scim.pdf#find=${enc('a chat passage')}).`,
    'bart> *Chat · Claude*',
    '',
    'bart#+ [discover 2026-10-01T10:00:00Z] Routed',
    '@bart papers on reading',
    read('https://www.arxiv.org/pdf/2312.10893v2', '4 Results', 'Readers skimmed'),
    '',
    '@discover older, before closing lines',
    `bart+> **Read:** [5 Evaluation](/Users/h/My%20Paper.pdf#find=${enc('We ran a study')})`,
  ].join('\n');
  const links = guide.documentLinks(text, '/Users/h');
  assert.deepEqual(links.map((l) => [l.key, l.label, l.find, l.to]), [
    [`path:${path.normalize('/Users/h/Scim.pdf')}`, '3.2 Design Goals', 'We introduce seven design goals', 'a tool that supports'],
    ['arxiv:2312.10893', '4 Results', 'Readers skimmed', ''],
    [`path:${path.normalize('/Users/h/My Paper.pdf')}`, '5 Evaluation', 'We ran a study', ''],
  ]);
});

test('sourceKey: one paper however its address is spelled', () => {
  const k = (v) => guide.sourceKey(v, '/Users/h');
  for (const spelled of ['https://arxiv.org/abs/2312.10893', 'https://www.arxiv.org/abs/2312.10893/', 'http://arxiv.org/pdf/2312.10893v3', 'https://arxiv.org/pdf/2312.10893.pdf', 'https://arxiv.org/html/2312.10893v1', 'arXiv:2312.10893']) assert.equal(k(spelled), 'arxiv:2312.10893', spelled);
  assert.equal(k('https://doi.org/10.1145/3544548.3581258'), k('doi:10.1145/3544548.3581258'));
  assert.equal(k('https://www.example.org/a/?utm_source=x'), k('http://example.org/a'));
  const paper = path.resolve('/Users/h/My Paper.pdf'); // C:\Users\h\My Paper.pdf on Windows (2026-12-09)
  assert.equal(k(pathToFileURL(paper).href), k(paper));
  assert.ok(k(paper).startsWith('path:'), 'a path of this computer is a source');
  assert.equal(k('~/My Paper.pdf'), `path:${path.normalize('/Users/h/My Paper.pdf')}`);
  assert.equal(guide.sourceKey('C:\\Users\\h\\My Paper.pdf', '/Users/h').startsWith('path:'), true, 'a Windows path is one on any computer');
  assert.equal(k('http://localhost:3000/a'), '', 'a preview is no source');
  assert.equal(k('about:blank'), '');
  assert.equal(k('some words'), '');
});

test('gather: retroactive — an old guide in another project linking the arXiv abstract lights up the saved pdf row; this project\'s first; each passage once', async () => {
  const { root, project, workspace } = dataRoot();
  const saved = path.join(root, 'library', '2312.10893.pdf');
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, '%PDF');
  const row = { id: ROW_ID, type: 'pdf', name: 'Skim', path: saved, url: 'https://arxiv.org/pdf/2312.10893v1' };
  const libraryDb = { get: async (id) => (id === ROW_ID ? row : null), list: async () => [row, { id: 'x', type: 'website', url: 'https://example.org' }] };
  const ctx = { dataRoot: root, homeDir: '/Users/h', libraryDb };

  const here = project('here', 'p-here');
  workspace(here, 'Reading', ['@discover skim', read('https://arxiv.org/pdf/2312.10893', '2 Method', 'We trained', 'Results'), 'bart> *Discover · Codex*'].join('\n'));
  const old = project('older', 'p-old');
  const ws = workspace(old, 'Last month', ['@discover skim', read('https://arxiv.org/abs/2312.10893', '5 Evaluation', 'We ran a study'), read('https://arxiv.org/abs/2312.10893', '2 Method, again', 'We trained', 'Results'), 'bart> *Discover · Claude*'].join('\n'));
  fs.mkdirSync(path.join(ws, '.archive'));
  fs.writeFileSync(path.join(ws, '.archive', '2026-10-01T10-00-00Z.md'), ['@discover cleared', read('arxiv:2312.10893', '8 Limits', 'Our study is small'), 'bart> *Discover · Claude*'].join('\n'));
  fs.writeFileSync(path.join(old, 'A note.md'), ['bart# [discover 2026-10-02T10:00:00Z] t', '@bart skim', read(saved, '1 Intro', 'Reading is hard')].join('\n'));
  workspace(old, 'Other paper', ['@discover x', read('https://arxiv.org/abs/2401.00001', 'Elsewhere', 'Not this one'), 'bart> *Discover · Claude*'].join('\n'));
  fs.mkdirSync(path.join(root, 'annotations'), { recursive: true }); // not a project

  const found = await guide.gather(ctx, 'p-here', { rowId: ROW_ID, url: pathToFileURL(saved).href });
  assert.deepEqual(found.map((s) => s.label), ['2 Method', '1 Intro', '5 Evaluation', '8 Limits'], 'this project\'s first; the other\'s note, workspace and its archived version; the repeat once');
  assert.deepEqual(found[0], { label: '2 Method', find: 'We trained', to: 'Results' });
  assert.deepEqual((await guide.gather(ctx, 'p-old', { url: 'https://www.arxiv.org/abs/2312.10893/' })).map((s) => s.label), ['1 Intro', '5 Evaluation', '2 Method, again', '8 Limits'], 'by its address alone, the row it is found too (its file\'s guide)');
  assert.deepEqual(await guide.gather(ctx, 'p-here', { url: 'https://example.org/nothing' }), []);
  assert.deepEqual(await guide.gather(ctx, 'p-here', {}), [], 'no source');

  // a guide edited since: read again (its mtime and size changed); one unchanged is not
  const file = path.join(here, 'Reading', 'workspace.md');
  fs.writeFileSync(file, ['@discover skim', read('https://arxiv.org/pdf/2312.10893', '3 Design', 'We designed'), 'bart> *Discover · Codex*'].join('\n'));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.deepEqual((await guide.gather(ctx, 'p-here', { rowId: ROW_ID })).map((s) => s.label)[0], '3 Design');
  fs.rmSync(root, { recursive: true, force: true });
});

test('projectFiles: notes and the page, then each workspace\'s document, its archived versions and its children; not assets or builds', () => {
  const { root, project, workspace } = dataRoot();
  const dir = project('p', 'p1');
  fs.writeFileSync(path.join(dir, '.project.md'), '');
  fs.writeFileSync(path.join(dir, 'Note.md'), '');
  const parent = workspace(dir, 'Parent', '');
  workspace(parent, 'Child', '');
  fs.mkdirSync(path.join(parent, '.archive'));
  fs.writeFileSync(path.join(parent, '.archive', 'x.md'), '');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'a.md'), '');
  const files = guide.projectFiles(dir).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
  assert.deepEqual(files, ['.project.md', 'Note.md', 'Parent/.archive/x.md', 'Parent/Child/workspace.md', 'Parent/workspace.md']);
  fs.rmSync(root, { recursive: true, force: true });
});
