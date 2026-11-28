#!/bin/sh
# A dev window of this checkout beside the running Engelbart, on a COPY of ~/.engelbart (the real root is only read).
#   npm run dev:copy      # copy, rebuild on save, open the windows state.json holds; quit the dev window and the copy is deleted
# Edit a renderer file, then ⌘R in the dev window; main-process files need a restart (quit it, run again).
# The copy has its own database and Electron profile, so the single-instance lock and PGlite never meet the real app's.
# Library rows keep the real files' absolute paths: PDFs open from the real files, annotations/search/settings live in the copy.
# Do not edit notes in this window: a note's path is the real file's.
set -eu
cd "$(dirname "$0")/.."
# ENGELBART_COPY_NAME: the copy's folder under ~/.engelbart/test, so two checkouts' copies do not share one
BASE="$HOME/.engelbart/test/${ENGELBART_COPY_NAME:-max-experimentation}"
ROOT="$BASE/root"; PROFILE="$BASE/electron"
case "$BASE" in "$HOME/.engelbart/test/"*) ;; *) echo "refusing: $BASE is outside ~/.engelbart/test" >&2; exit 1 ;; esac
rm -rf "$BASE"; mkdir -p "$ROOT" "$PROFILE"
rsync -a --exclude test --exclude worktrees --exclude .backups --exclude '.DS_Store' "$HOME/.engelbart/" "$ROOT/"
node scripts/build.mjs
node scripts/build.mjs --watch >"$BASE/watch.log" 2>&1 & WATCH=$!
trap 'kill $WATCH 2>/dev/null; rm -rf "$BASE"' EXIT INT TERM
unset ENGELBART_HOME_DIR CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID CLAUDE_CODE_EXECPATH CLAUDE_PID 2>/dev/null || true
# ENGELBART_DATA_COPY=1: the window's pill reads "Test · copy" in place of the test-mode switch
ENGELBART_ROOT_DIR="$ROOT" ENGELBART_CONNECT_OFFER=off ENGELBART_DATA_COPY=1 ./node_modules/.bin/electron . --user-data-dir="$PROFILE"
