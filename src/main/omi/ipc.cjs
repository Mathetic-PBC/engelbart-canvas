'use strict';

// The Recordings panel's channels (2026-12-11, ./recordings.cjs). A folder is named by its library row's id, a day by its
// folder's name, a conversation by its note's file name in that day: main finds each again, so nothing the window sends
// reaches past the day folders (never the importer's own .omi-import).
//   recordings()                       → [{ id, name, dir, days: [{ day, conversations, audio, untranscribed }] }]
//   recordingsDay(folderId, day)       → { day, sessions, audio, untranscribed }
//   recordingsPage(folderId, day, names) → the readable page's path, for the Stage to open
//   openRecorder()                     → { opened } (Engelbart Recorder, the importer)

const os = require('node:os');
const recordings = require('./recordings.cjs');
const { openRecorder } = require('./recorder.cjs');

function registerRecordings({ handle, withCtx, str }) {
  const rowsOf = async (ctx) => ({ rows: await ctx.libraryDb.list(), home: ctx.homeDir || os.homedir() });
  handle('recordings', withCtx(async (ctx) => { const { rows, home } = await rowsOf(ctx); return recordings.folders(rows, home); }));
  handle('recordings-day', withCtx(async (ctx, folderId, day) => {
    const { rows, home } = await rowsOf(ctx);
    return recordings.readDay(recordings.folderById(rows, home, str(folderId, 'folder id', 64)), str(day, 'day', 10));
  }));
  handle('recordings-page', withCtx(async (ctx, folderId, day, names) => {
    const { rows, home } = await rowsOf(ctx);
    const folder = recordings.folderById(rows, home, str(folderId, 'folder id', 64));
    if (!Array.isArray(names)) throw new TypeError('Name the conversations to open');
    return recordings.writePage({ dataRoot: ctx.dataRoot, folder, day: str(day, 'day', 10), names: names.map((name) => str(name, 'conversation', 255)) });
  }));
  handle('open-recorder', () => openRecorder());
}

module.exports = { registerRecordings };
