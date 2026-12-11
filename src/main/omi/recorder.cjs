'use strict';

// "Open Engelbart Recorder" in the Recordings panel (2026-12-11, the board's "omi" card: "Omi Import stays the importer
// and is launched from Engelbart, not rewritten"). Hudson's importer (~/omi-macbook-import) installs itself as
// /Applications/Engelbart Recorder.app (it was OmiImport.app before 2026-11-30); its bundle identifier kept the old
// name, so it is opened by that, wherever it is: `open -b com.mathetic.OmiImport`. It runs in the menu bar
// (LSUIElement), and opening it again brings up its window.

const { execFile } = require('node:child_process');

const BUNDLE_ID = 'com.mathetic.OmiImport';
const NAME = 'Engelbart Recorder';

const defaultRun = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 15000 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr: String(stderr || '') })) : resolve()));
});

/** Opens the importer. → { opened: true }, or an error that says why in the person's words. */
async function openRecorder({ platform = process.platform, run = defaultRun } = {}) {
  if (platform !== 'darwin') throw new Error(`${NAME} is a Mac app`);
  try {
    await run('/usr/bin/open', ['-b', BUNDLE_ID]);
  } catch (error) {
    // open's own words for an identifier no app has: "Unable to find application with bundle identifier …"
    if (/unable to find application/i.test(`${error.stderr || ''} ${error.message || ''}`)) throw new Error(`${NAME} is not installed on this Mac`);
    throw new Error(`${NAME} did not open`);
  }
  return { opened: true };
}

module.exports = { openRecorder, BUNDLE_ID, NAME };
