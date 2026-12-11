'use strict';

// How deep projects nest (2026-11-30, Hudson's capture: "Get rid of the limit of the number of child projects. It's
// silly."). Nothing ever capped how many children a project has; what he met was the depth rule of 2026-10-13 (four
// levels: the top-level project and three under it). That rule is gone. What is left is a safety bound, not a product
// rule: every walk of the tree (main's store, the guide's find, the renderer's index) stops here, so a folder loop or a
// runaway recursion cannot hang the app, and nothing the app makes is ever deeper than its walks read.
//
// Levels as the sidebar counts them: 1 is the top-level project the switcher picks, 2 the roots of Projects, and so on.
// MAX_PROJECT_NESTING counts the projects under the top-level one (store/projects.cjs nestingOf: 1 at its top).
const MAX_PROJECT_NESTING = 64;
const MAX_PROJECT_LEVEL = MAX_PROJECT_NESTING + 1;

// A project is a folder inside its parent's folder, so a deep tree is a long path. macOS refuses a path past 1024 bytes
// (PATH_MAX, ENAMETOOLONG); the store refuses a project whose folder, with room for the files kept in it
// (.archive/<stamp>.md, workspace.md.<pid>.tmp), would pass this many bytes. With names of twenty letters that is about
// forty levels; with names of a hundred, eight.
const MAX_PROJECT_PATH_BYTES = 1000;
const PROJECT_FILE_ROOM = 48;

module.exports = { MAX_PROJECT_NESTING, MAX_PROJECT_LEVEL, MAX_PROJECT_PATH_BYTES, PROJECT_FILE_ROOM };
