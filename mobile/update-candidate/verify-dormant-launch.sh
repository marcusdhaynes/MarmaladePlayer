#!/usr/bin/env bash
set -euo pipefail
package=app.marmaladeplayer.mobile
adb install mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
adb shell am start -W -n "$package/.MainActivity"
sleep 4
foreground="$(adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' || true)"
[[ "$foreground" == *"$package/.MainActivity"* ]]
jobs="$(adb shell dumpsys jobscheduler "$package")"
! grep -Eq 'StableAndroidUpdate|[ /]7418[: ]' <<<"$jobs"
echo 'PASS: dormant APK opened MainActivity and registered no Android update job.'
