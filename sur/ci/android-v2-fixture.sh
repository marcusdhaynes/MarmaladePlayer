#!/usr/bin/env bash
set -euo pipefail
P=app.marmaladeplayer.mobile
RUNNER="$P.test/androidx.test.runner.AndroidJUnitRunner"
adb wait-for-device
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb install --no-incremental "$RUNNER_TEMP/v2-candidate.apk"
adb install --no-incremental -t "$RUNNER_TEMP/v2-test.apk"
adb shell pm grant "$P" android.permission.POST_NOTIFICATIONS
adb shell pm grant "$P" android.permission.CAMERA
adb shell pm grant "$P" android.permission.RECORD_AUDIO
run_case(){
  local label="$1" class="$2" count="$3"
  adb shell am force-stop "$P"
  timeout 180 adb shell am instrument -w -r -e class "$class" "$RUNNER" | tee "$RUNNER_TEMP/$label.log"
  grep -Fq "OK ($count test" "$RUNNER_TEMP/$label.log"
  ! grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|shortMsg=|Process crashed' "$RUNNER_TEMP/$label.log"
}
run_case 'v2-passive' 'com.somniel.sur.marmaladeum.V2PassiveContentQualification' 4
run_case 'prior-content' 'com.somniel.sur.marmaladeum.ContentUpdateQualification' 7
run_case 'prior-idle' 'com.somniel.sur.marmaladeum.ExactUpgradeQualification#verifyUpdaterIdleGuard' 1
echo 'PASS 12 Android fixture tests; disposable signer only, not release qualification'
