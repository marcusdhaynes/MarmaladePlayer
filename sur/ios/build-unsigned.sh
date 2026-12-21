#!/usr/bin/env bash

# SUR CI diagnostics: capture output, re-emit redacted tail as annotation on failure (logs 403 unauthenticated)
if [ -z "${SUR_CI_WRAPPED:-}" ]; then
  export SUR_CI_WRAPPED=1; LOG=$(mktemp); set +e; bash "$0" "$@" >"$LOG" 2>&1; rc=$?; cat "$LOG"
  if [ $rc -ne 0 ]; then K=error; else K=notice; fi
  python3 sur/tools/ci-annotate.py "$LOG" $K 2>/dev/null || python sur/tools/ci-annotate.py "$LOG" $K 2>/dev/null || true
  exit $rc
fi
set -euo pipefail
cd "$(dirname "$0")/../.."
# Stage the interface FIRST: project.yml references sur/ios/www as a folder
# reference and xcodegen fails if it is absent (deliberately not optional).
# Run #9 shipped a 9,709-byte IPA with no interface in it at all.
mkdir -p sur/dist && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist
rm -rf sur/ios/www
bash sur/tools/stage-interface.sh sur/dist/interface sur/ios/www
test -s sur/ios/www/index.html
test ! -e sur/ios/www/sw.js
find sur/ios/www -type f | sort
command -v xcodegen >/dev/null || brew install xcodegen
cd sur/ios && xcodegen generate
xcodebuild -project Marmaladeum.xcodeproj -scheme Marmaladeum -sdk iphoneos -destination 'generic/platform=iOS' -configuration Release -derivedDataPath Derived CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
APP=$(find Derived/Build/Products -maxdepth 2 -name '*.app' | head -1); echo "app=$APP"; test -n "$APP"
test -s "$APP/www/index.html" || { echo "www/ did not make it into $APP (XcodeGen folder reference)"; find "$APP" | sort; exit 1; }
rm -rf build/Payload build/Marmaladeum-ios-unsigned.ipa
mkdir -p build/Payload && cp -R "$APP" build/Payload/
(cd build && zip -qr Marmaladeum-ios-unsigned.ipa Payload && rm -rf Payload)
cd ../..
ls -l sur/ios/build/
python3 sur/tools/verify-artifact.py zip sur/ios/build/Marmaladeum-ios-unsigned.ipa \
  --require '^Payload/[^/]+\.app/Marmaladeum$' \
  --require '^Payload/[^/]+\.app/Info\.plist$' \
  --require '^Payload/[^/]+\.app/www/index\.html$' \
  --require '^Payload/[^/]+\.app/www/.+\.js$' \
  --forbid 'server\.cjs$' \
  --forbid '/www/sw\.js$'
