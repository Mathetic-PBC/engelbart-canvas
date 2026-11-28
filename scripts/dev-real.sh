#!/bin/sh
# This checkout on your REAL data, in place of the installed app: quits /Applications/Engelbart.app, then runs `electron .`
# on ~/.engelbart with a watch build (edit a renderer file, ⌘R). Run it from a terminal OUTSIDE Engelbart (Terminal.app):
# quitting the app closes every terminal inside it. When you quit the dev window, open Engelbart from Applications again.
# Two copies cannot share ~/.engelbart (one database, one single-instance lock), so this replaces the installed app while it runs.
#
# Its terminals come back (2026-11-11): before quitting the app it reads which terminals it has open, where each is, and
# which Claude Code or Codex conversation runs in each (scripts/snapshot-terminals.cjs, from outside: the installed app
# records none of its own), and the new window reopens them and resumes those conversations. A dev window of this
# checkout still open is read and quit the same way: run this from another Terminal tab while it is open (stopping it
# with Ctrl-C first ends its terminals before they can be read; a dev window of this checkout records its own at quit).
#   sh scripts/dev-real.sh --snapshot-only <file>   reads the running app's terminals into <file>, prints them, quits nothing
set -eu
cd "$(dirname "$0")/.."
if [ "${1:-}" = "--snapshot-only" ]; then
  exec node scripts/snapshot-terminals.cjs --out "${2:?usage: dev-real.sh --snapshot-only <absolute file>}" --report --data-root "$HOME/.engelbart"
fi
SNAPSHOT="${TMPDIR:-/tmp}/engelbart-terminals.$$.json"
snapshot() { node scripts/snapshot-terminals.cjs "$@" --out "$SNAPSHOT" >/dev/null 2>&1 || { rm -f "$SNAPSHOT"; echo "(its terminals could not be read; they will not come back)" >&2; }; }
if ps -o command= -p $$ >/dev/null && [ -n "$(pgrep -f '/Applications/Engelbart.app/Contents/MacOS/Engelbart$' || true)" ]; then
  snapshot --app installed
  osascript -e 'tell application "Engelbart" to quit' >/dev/null 2>&1 || true
  i=0; while pgrep -f '/Applications/Engelbart.app/Contents/MacOS/Engelbart$' >/dev/null; do i=$((i+1)); [ $i -ge 60 ] && { echo "Engelbart did not quit; quit it by hand and run again" >&2; exit 1; }; sleep 0.5; done
fi
# A dev window of this checkout: SIGTERM quits Electron as Quit does (it asks first while terminals run).
# (by ps: pgrep never matches its own ancestors, so from a terminal inside that window it finds nothing)
# node_modules by where it really is (2026-11-18): a checkout whose node_modules is a link to another's runs that other's
# Electron, and so does a dev window of that other checkout. Either is found here and quit, its terminals read.
DEV_PID="$(ps -Aww -o pid=,command= | awk -v bin="$(cd node_modules && pwd -P)/electron/dist/Electron.app/Contents/MacOS/Electron" '{ pid = $1; $1 = ""; sub(/^ /, ""); if ($0 == bin " .") { print pid; exit } }')"
if [ -n "$DEV_PID" ]; then
  # run from one of its own terminals, quitting it would end this script with it
  p=$$; while [ -n "$p" ] && [ "$p" -gt 1 ]; do [ "$p" = "$DEV_PID" ] && { echo "Run this from a terminal outside Engelbart (Terminal.app): this one goes when the dev window quits" >&2; exit 1; }; p="$(ps -o ppid= -p "$p" | tr -d ' ')"; done
  snapshot --pid "$DEV_PID"
  # this file tells the window not to ask before it quits (index.cjs requestQuit): its terminals are read and come back.
  # A window from before that still asks: it is waited for, five minutes, and says so.
  : > "${TMPDIR:-/tmp}/engelbart-quit-$DEV_PID" 2>/dev/null || true
  kill -TERM "$DEV_PID" 2>/dev/null || true
  i=0; while kill -0 "$DEV_PID" 2>/dev/null; do
    i=$((i+1))
    [ $i -eq 6 ] && echo "Waiting for the Engelbart window to quit. If it asks, press “Quit and End Sessions”: its terminals have been read and come back."
    [ $i -ge 600 ] && { rm -f "${TMPDIR:-/tmp}/engelbart-quit-$DEV_PID"; echo "The dev window did not quit; quit it by hand and run again" >&2; exit 1; }
    sleep 0.5
  done
  rm -f "${TMPDIR:-/tmp}/engelbart-quit-$DEV_PID"
fi
unset ENGELBART_HOME_DIR ENGELBART_ROOT_DIR CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID CLAUDE_CODE_EXECPATH CLAUDE_PID
node scripts/build.mjs
node scripts/build.mjs --watch >"$HOME/Library/Logs/Engelbart-dev-watch.log" 2>&1 & WATCH=$!
trap 'kill $WATCH 2>/dev/null; rm -f "$SNAPSHOT"' EXIT INT TERM
RESTORE=''; [ -f "$SNAPSHOT" ] && RESTORE="$SNAPSHOT"
# every window comes back full screen, each in a Space of its own (the installed app's state.json does not say which were);
# the app restores the snapshot's terminals once (or its own record, when that is newer) and deletes the file
# ENGELBART_OWN_COOKIES=1: once, the installed app's Stage sign-ins are brought into this checkout's (own-cookies.cjs;
# macOS asks to allow "Engelbart Safe Storage" the first time)
# ⌘R in the window restarts it when the main process's code changed (2026-11-22, index.cjs reloadOrRestart): it leaves
# $RESTART and quits, and Electron is started again here, the watch build still running. Its windows, tabs and terminals
# come back from its own record (the snapshot above is for the first start only). Without that file a quit is a quit.
RESTART="${TMPDIR:-/tmp}/engelbart-restart.$$"
trap 'kill $WATCH 2>/dev/null; rm -f "$SNAPSHOT" "$RESTART"' EXIT INT TERM
while :; do
  rm -f "$RESTART"
  ENGELBART_FULLSCREEN_WINDOWS=1 ENGELBART_OWN_COOKIES=1 ENGELBART_RESTORE_TERMINALS="$RESTORE" ENGELBART_RESTART_FILE="$RESTART" ./node_modules/.bin/electron . || true
  [ -f "$RESTART" ] || break
  RESTORE=''
done
