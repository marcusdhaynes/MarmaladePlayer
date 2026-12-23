#!/usr/bin/env bash
set -euo pipefail
: "${SUR_QA_CANDIDATE:?}" "${SUR_QA_LEGACY:?}" "${SUR_QA_TEST:?}" "${SUR_QA_LEGACY_TEST:?}"
P=app.marmaladeplayer.mobile
TEST="$P.test"
LEGACY_TEST="$P.legacyqa"
RUNNER="$TEST/androidx.test.runner.AndroidJUnitRunner"
TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
EXPECTED=39534dd8bb81dbc5e8cbd445250ab817b65751ea87bea418172a750e0461ef54
cert(){ "$TOOLS/apksigner" verify --print-certs "$1" | sed -n 's/.*certificate SHA-256 digest: //p' | head -1; }
code(){ "$TOOLS/aapt" dump badging "$1" | sed -n "s/^package: name='$P' versionCode='\([0-9]*\)'.*/\1/p" | head -1; }
test "$(cert "$SUR_QA_LEGACY")" = "$EXPECTED"
test "$(cert "$SUR_QA_CANDIDATE")" = "$EXPECTED"
test "$(cert "$SUR_QA_TEST")" = "$EXPECTED"
test "$(cert "$SUR_QA_LEGACY_TEST")" = "$EXPECTED"
test -n "$(code "$SUR_QA_LEGACY")" && test -n "$(code "$SUR_QA_CANDIDATE")"
test "$(code "$SUR_QA_CANDIDATE")" -gt "$(code "$SUR_QA_LEGACY")"
"$TOOLS/zipalign" -c -p 4 "$SUR_QA_CANDIDATE"
"$TOOLS/apksigner" verify --verbose "$SUR_QA_CANDIDATE" | tee "$RUNNER_TEMP/qa-signature.txt"
grep -q 'Verified using v2 scheme .* true' "$RUNNER_TEMP/qa-signature.txt"
grep -q 'Verified using v3 scheme .* true' "$RUNNER_TEMP/qa-signature.txt"
phase="boot"
diagnostics(){
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "::error::Qualification failed at phase=$phase exit=$rc"
    free -m || true
    adb devices -l || true
    timeout 10 adb shell getprop sys.boot_completed || true
    timeout 10 adb logcat -d -t 300 || true
  fi
}
trap diagnostics EXIT
adb wait-for-device
# Only the disposable CI emulator is touched; no personal or existing device.
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb uninstall "$TEST" >/dev/null 2>&1 || true
adb uninstall "$LEGACY_TEST" >/dev/null 2>&1 || true
adb uninstall "$P" >/dev/null 2>&1 || true
group="${1:-all}"
echo "Qualification group: $group"
first_install(){ adb shell dumpsys package "$P" | sed -n 's/^[ ]*firstInstallTime=//p' | head -1 | tr -d '\r'; }
grant(){ adb shell pm grant "$P" "$1"; }
run_case(){
  local case="$1"
  phase="$case"
  echo "Beginning $phase"
  local log="$RUNNER_TEMP/qual-${case##*.}.txt"
  adb shell am force-stop "$P"
  timeout 180 adb shell am instrument -w -r -e class "com.somniel.sur.marmaladeum.$case" "$RUNNER" | tee "$log"
  grep -Eq 'OK \([1-9][0-9]* tests?\)' "$log"
  ! grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|shortMsg=|Process crashed' "$log"
}
run_platform_case(){
  local marker="$1" expected="$2"
  phase="platform-$marker"
  echo "Beginning platform-only $marker"
  adb shell am force-stop "$P"
  timeout 180 adb shell am instrument -w -r -e phase "$marker" "$LEGACY_TEST/com.somniel.sur.legacyqa.LegacySeedInstrumentation" | tee "$RUNNER_TEMP/qual-platform-$marker.txt"
  grep -Fq "$expected" "$RUNNER_TEMP/qual-platform-$marker.txt"
  grep -q 'INSTRUMENTATION_CODE: -1' "$RUNNER_TEMP/qual-platform-$marker.txt"
  ! grep -Eq 'SUR_QA_LEGACY_FAILED|INSTRUMENTATION_FAILED|shortMsg=|Process crashed' "$RUNNER_TEMP/qual-platform-$marker.txt"
}

upgrade_lane(){
phase="install-legacy"
adb install --no-incremental "$SUR_QA_LEGACY"
adb install --no-incremental -t "$SUR_QA_LEGACY_TEST"
# The legacy might not declare notifications. Grant only when declared.
legacy_dump=$(adb shell dumpsys package "$P")
if grep -q android.permission.POST_NOTIFICATIONS <<<"$legacy_dump"; then grant android.permission.POST_NOTIFICATIONS; fi
  orig="$(first_install)"; test -n "$orig"
run_platform_case seed 'SUR_QA_LEGACY_SEEDED'
# Establish persisted data in a fresh legacy process before any upgrade.
run_platform_case legacy-verify 'SUR_QA_STORAGE_VERIFIED legacy-verify'
phase="upgrade"
adb install --no-incremental -r "$SUR_QA_CANDIDATE"
test "$orig" = "$(first_install)"
# Reuse the same signed platform instrumentation across both app versions.
grant android.permission.POST_NOTIFICATIONS
run_platform_case candidate-verify 'SUR_QA_STORAGE_VERIFIED candidate-verify'
adb uninstall "$LEGACY_TEST"
adb install --no-incremental "$SUR_QA_TEST"
grant android.permission.POST_NOTIFICATIONS
grant android.permission.CAMERA
grant android.permission.RECORD_AUDIO
run_case 'ExactUpgradeQualification#verifyExactCandidateUpgrade'
run_case 'ExactUpgradeQualification#verifiesNativePermissionAllowlist'
  echo "PASS exact legacy persistence, signed upgrade, storage readback and permission allowlist"
}
fresh_install(){
  phase="fresh-install"
  adb uninstall "$TEST" >/dev/null 2>&1 || true
  adb uninstall "$P" >/dev/null 2>&1 || true
  adb install --no-incremental "$SUR_QA_CANDIDATE"
  adb install --no-incremental "$SUR_QA_TEST"
  grant android.permission.POST_NOTIFICATIONS
  grant android.permission.CAMERA
  grant android.permission.RECORD_AUDIO
}
pip_lane(){ fresh_install; run_case 'ExactUpgradeQualification#verifiesNativePictureInPicture'; }
link_lane(){ fresh_install; run_case 'ExactUpgradeQualification#verifiesNativeDeepLink'; }
content_lane(){ fresh_install; run_case 'ContentUpdateQualification'; run_case 'ExactUpgradeQualification#verifyUpdaterIdleGuard'; }
media_lane(){
  fresh_install
  run_case 'ExactUpgradeQualification#verifyFreshCandidateBoot'
# Real SAF / WebView file selection from a tiny generated, harmless local movie.
phase=synthetic-media-fixture
command -v ffmpeg >/dev/null
ffmpeg -loglevel error -y -f lavfi -i color=c=blue:s=160x90:d=1 -c:v libx264 -pix_fmt yuv420p "$RUNNER_TEMP/SUR-QA-local-movie.mp4"
adb shell mkdir -p /sdcard/Download
adb push "$RUNNER_TEMP/SUR-QA-local-movie.mp4" /sdcard/Download/SUR-QA-local-movie.mp4
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/SUR-QA-local-movie.mp4
run_case 'ExactUpgradeQualification#permittedSyntheticMediaPicker'
}
case "$group" in
  upgrade) upgrade_lane ;;
  pip) pip_lane ;;
  link) link_lane ;;
  content) content_lane ;;
  media) media_lane ;;
  all) upgrade_lane; pip_lane; link_lane; content_lane; media_lane ;;
  *) echo "Unknown qualification group: $group"; exit 2 ;;
esac
echo "PASS complete qualification group $group"
