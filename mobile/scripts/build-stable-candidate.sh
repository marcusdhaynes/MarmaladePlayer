#!/usr/bin/env bash
set -euo pipefail
[[ ${1:?version} =~ ^[1-9][0-9]{0,8}$ ]]; v=$1
kind=${2:?build type}; [[ $kind == Debug || $kind == Release ]]
out=$(realpath -m "${3:?output file}")
mkdir -p "$(dirname "$out")"
cd "$(dirname "$0")/../android"
python3 - "$v" <<'PY'
import sys,re
from pathlib import Path
p=Path('app/build.gradle')
raw=p.read_text()
assert 'applicationId "app.marmaladeplayer.mobile.stable"' in raw
raw,count=re.subn(r'(?m)^(\s*versionCode\s+)\d+\s*$',lambda m:m[1]+sys.argv[1],raw)
assert count==1
p.write_text(raw + '\nandroid.buildTypes.debug.signingConfig = null\n' if 'android.buildTypes.debug.signingConfig = null' not in raw else raw)
PY
chmod +x gradlew
for attempt in 1 2 3; do
  if ./gradlew --no-daemon assemble"$kind" 2>&1 | tee "$RUNNER_TEMP/marmalade-stable-gradle.log"; then break; fi
  if ! grep -Eiq 'Received status code (429|502|503|504)|Read timed out|Connection reset|Connect timed out' "$RUNNER_TEMP/marmalade-stable-gradle.log" || [ "$attempt" = 3 ]; then exit 1; fi
  sleep "$((attempt*20))"
done
case "$kind" in
 Debug) cp app/build/outputs/apk/debug/app-debug-unsigned.apk "$out" ;;
 Release) cp app/build/outputs/apk/release/app-release-unsigned.apk "$out" ;;
esac
