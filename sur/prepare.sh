#!/usr/bin/env bash
# ONE uniform bundle for Android + desktop + iOS. Neutral prepare (NOT the
# desktop-stamped desktop/scripts/prepare-web.mjs): see
# sur/tools/prepare-interface.mjs. Web source untouched.
set -euo pipefail; cd "$(dirname "$0")/.."
node sur/tools/prepare-interface.mjs
DST="$PWD/sur/dist/interface"
test -f "$DST/index.html"; test -f "$DST/sur-bridge.js"
test ! -e "$DST/sw.js"; test ! -e "$DST/desktop-native-window.js"; test ! -e "$DST/native-entry.js"
grep -q 'marmalade-native-shell" content="sur"' "$DST/index.html"
echo "interface files: $(find "$DST" -type f | wc -l) bytes: $(du -sb "$DST" | cut -f1)"
