#!/usr/bin/env bash
set -euo pipefail
P=app.marmaladeplayer.mobile
diag(){ rc=$?; echo "legacy-control exit=$rc"; free -m || true; adb devices -l || true; timeout 10 adb logcat -d -t 400 || true; }
trap diag EXIT
adb wait-for-device
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb install --no-incremental "$RUNNER_TEMP/qa-legacy.apk"
legacy_dump=$(adb shell dumpsys package "$P")
if grep -q android.permission.POST_NOTIFICATIONS <<<"$legacy_dump"; then adb shell pm grant "$P" android.permission.POST_NOTIFICATIONS; fi
component=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$P" | tail -1 | tr -d "\r")
[[ "$component" == "$P/"* ]]
echo "Starting exact legacy activity $component (no instrumentation)"
timeout 45 adb shell am start -W -n "$component"
for i in $(seq 1 12); do
  sleep 5
  echo "control heartbeat $i"
  test "$(adb get-state)" = device
  test -n "$(adb shell pidof "$P")"
done
echo "PASS exact legacy activity survived offline for 60 seconds"
