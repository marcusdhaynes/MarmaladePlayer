#!/usr/bin/env bash
set -euo pipefail
pkg=app.marmaladeplayer.mobile.qualification
version() { adb shell dumpsys package "$pkg" | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -1; }
installed_at() { adb shell dumpsys package "$pkg" | grep -m1 firstInstallTime; }
adb install rehearsal/1.apk
[[ "$(version)" == 1 ]]
first="$(installed_at)"
[[ -n "$first" ]]
adb shell "echo retained-state | run-as $pkg tee .migration-marker"
adb install -r rehearsal/2.apk
[[ "$(version)" == 2 ]]
[[ "$(installed_at)" == "$first" ]]
[[ "$(adb shell run-as "$pkg" cat .migration-marker)" == retained-state ]]
echo 'PASS: same-signer isolated Marmaladeum 1 -> 2 kept private app data and original install time.'
echo 'ADB was used for both installs: this is not a test of automatic/silent updating.'
