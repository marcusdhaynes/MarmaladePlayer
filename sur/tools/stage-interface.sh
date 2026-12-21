#!/usr/bin/env bash
# usage: stage-interface.sh <clean-interface-dir> <dest>
set -euo pipefail; SRC="$1"; DST="$2"; rm -rf "$DST"; mkdir -p "$DST"
cp -R "$SRC"/. "$DST"/
rm -f "$DST/sw.js" "$DST/service-worker.js" "$DST/server.cjs"
find "$DST" -name '*.map' -delete
test -s "$DST/index.html"
