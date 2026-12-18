#!/usr/bin/env bash
set -euo pipefail
pkg=app.marmaladeplayer.mobile.stable
activity="$pkg/app.marmaladeplayer.mobile.stable.MainActivity"
verify_launch() {
 adb shell am start -W -n "$activity"
 adb shell pidof "$pkg"
 adb shell dumpsys package "$pkg" | grep -F "versionCode=$1 "
}
adb install candidate/baseline.apk
verify_launch 1
adb shell run-as "$pkg" sh -c "'mkdir -p files && printf retained-synthetic > files/update-proof'"
adb logcat -c
adb install -r candidate/update.apk
verify_launch 2
[[ "$(adb shell run-as "$pkg" cat files/update-proof | tr -d '\r')" = retained-synthetic ]]
! adb logcat -d -s AndroidRuntime | grep -q 'FATAL EXCEPTION'
echo 'PASS: Android 16 conventional same-key version 1→2 retained app sandbox marker; not zero-touch proof.'