#!/bin/sh
# This checkout on your REAL data, in place of the installed app: quits /Applications/Engelbart.app, then runs `electron .`
# on ~/.engelbart with a watch build (edit a renderer file, ⌘R). Run it from a terminal OUTSIDE Engelbart (Terminal.app):
# quitting the app closes every terminal inside it. When you quit the dev window, open Engelbart from Applications again.
# Two copies cannot share ~/.engelbart (one database, one single-instance lock), so this replaces the installed app while it runs.
set -eu
cd "$(dirname "$0")/.."
if ps -o command= -p $$ >/dev/null && [ -n "$(pgrep -f '/Applications/Engelbart.app/Contents/MacOS/Engelbart$' || true)" ]; then
  osascript -e 'tell application "Engelbart" to quit' >/dev/null 2>&1 || true
  i=0; while pgrep -f '/Applications/Engelbart.app/Contents/MacOS/Engelbart$' >/dev/null; do i=$((i+1)); [ $i -ge 60 ] && { echo "Engelbart did not quit; quit it by hand and run again" >&2; exit 1; }; sleep 0.5; done
fi
unset ENGELBART_HOME_DIR ENGELBART_ROOT_DIR CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID CLAUDE_CODE_EXECPATH CLAUDE_PID
node scripts/build.mjs
node scripts/build.mjs --watch >"$HOME/Library/Logs/Engelbart-dev-watch.log" 2>&1 & WATCH=$!
trap 'kill $WATCH 2>/dev/null' EXIT INT TERM
# every window comes back full screen, each in a Space of its own (the installed app's state.json does not say which were)
ENGELBART_FULLSCREEN_WINDOWS=1 ./node_modules/.bin/electron .
