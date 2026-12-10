'use strict';

// An absolute path as Claude Code's permission rules write one (Read(…), Edit(…), Write(…)): `//` and the path from the
// filesystem's root (a single `/` is the settings file's own folder). On Windows Claude Code matches paths in their POSIX
// form with the drive a lowercase folder (C:\Users\a is /c/Users/a), so a rule there reads //c/Users/a. Until 2026-12-09
// Windows got /C:\Users\a, which matches nothing: @create could write nowhere, Build's deny rules held nothing.
const path = require('node:path');

function rulePath(target, platform = process.platform) {
  if (platform !== 'win32') return `/${path.posix.resolve(String(target))}`;
  const full = path.win32.resolve(String(target));
  const drive = /^([A-Za-z]):\\?(.*)$/.exec(full);
  const rest = drive ? `${drive[1].toLowerCase()}/${drive[2]}` : full.replace(/^\\\\/, ''); // \\server\share: //server/share
  return `//${rest.replace(/\\/g, '/').replace(/\/+$/, '')}`;
}

module.exports = { rulePath };
