'use strict';
// Whether the app is dark (2026-11-17, Hudson: "add dark mode to engelbart and allow me to toggle it in the settings").
// One small file of its own, <data root>/appearance.json: { "dark": true }. None, or one that cannot be read: light.
// Read at launch before any window is made, and written when Settings › Appearance is switched (main/index.cjs).

const fs = require('node:fs');
const path = require('node:path');

const fileOf = (dataRoot) => path.join(dataRoot, 'appearance.json');

/** → { dark } */
function read(dataRoot) {
  try { const held = JSON.parse(fs.readFileSync(fileOf(dataRoot), 'utf8')); return { dark: !!(held && held.dark === true) }; } catch { return { dark: false }; }
}

/** Keeps `dark`. → { dark } */
function write(dataRoot, dark) {
  const file = fileOf(dataRoot), value = { dark: dark === true };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
  return value;
}

module.exports = { read, write, fileOf };
