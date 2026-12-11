'use strict';

// The depth prototype (2026-11-30, Hudson: "Get rid of the limit of the number of child projects. It's silly."): the rule
// of four levels is gone, one safety bound is left (src/shared/project-depth.cjs); a deep tree is drawn as before, every
// level a step in.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const depth = require('../src/shared/project-depth.cjs');

test('one safety bound, shared by main and the sidebar', () => {
  assert.equal(depth.MAX_PROJECT_NESTING, 64);
  assert.equal(depth.MAX_PROJECT_LEVEL, 65, 'the sidebar counts the top-level project as level 1');
  assert.ok(depth.MAX_PROJECT_PATH_BYTES < 1024, 'inside what macOS takes for a path');
  assert.equal(require('../src/main/store/projects.cjs').MAX_NESTING, depth.MAX_PROJECT_NESTING);
});

test('no rule of four levels is left in the code that lists, makes or moves projects', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const file of ['src/main/store/projects.cjs', 'src/renderer/workspace/Rail.jsx', 'src/renderer/model/sidebar.js', 'src/main/store/guide-sections.cjs']) {
    assert.doesNotMatch(read(file).split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n'), /four levels|MAX_NESTING = 3|MAX_DEPTH = 4\b|MAX_DEPTH = 8\b/, file);
  }
});
