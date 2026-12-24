#!/usr/bin/env bash
set -euo pipefail
adb(){ timeout 30 "$(command -v adb)" "$@"; }
trap 'rc=$?; if ((rc)); then adb logcat -d -t 700 -s AndroidRuntime ActivityManager chromium libc DEBUG || true; fi' EXIT
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
pkg=app.marmaladeplayer.mobile
runner=app.marmaladeplayer.fixture/.Acceptance
d="$RUNNER_TEMP/marmalade-acceptance"
prior="$RUNNER_TEMP/official-prior.apk"
candidate=mobile/android/app/build/outputs/apk/release/app-release.apk
tool=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
code(){ "$tool/aapt" dump badging "$1" | sed -n "s/^package: name='app.marmaladeplayer.mobile' versionCode='\([0-9]*\)'.*/\1/p"; }
old=$(code "$prior"); new=$(code "$candidate")
test "$old" -gt 0 && test "$new" -gt "$old"
echo "5c642670bf86b2609ed9c746d0e007d06526e0183d676eb806bcf3f7dad32b66  $prior"|sha256sum -c -
sha256sum -c "$RUNNER_TEMP/held-apk.sha256"
for f in "$prior" "$candidate" "$d/fixture.apk"; do "$tool/apksigner" verify --print-certs "$f"|grep -qi "certificate SHA-256 digest: $EXPECTED_CERT"; done
# No real room, account, remote media, or network. Keep exact app's permissions.
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
for n in $(seq 1 30); do grep -qi 'Active default network: none' <<<"$(adb shell dumpsys connectivity)" && break; sleep 2; done
grep -qi 'Active default network: none' <<<"$(adb shell dumpsys connectivity)"
adb uninstall "$pkg" >/dev/null 2>&1 || true
adb uninstall app.marmaladeplayer.fixture >/dev/null 2>&1 || true
timeout 90 adb install --no-incremental "$prior"
timeout 90 adb install --no-incremental "$d/fixture.apk"
first=$(adb shell dumpsys package "$pkg"|sed -n 's/^[[:space:]]*firstInstallTime=//p'|head -1|tr -d '\r')
test -n "$first"
probe(){
 adb shell am force-stop --user 0 "$pkg"
 adb shell am force-stop --user 0 app.marmaladeplayer.fixture
 echo "Starting test phase $1 with exact code $2"
 timeout 240 adb shell am instrument --user 0 -w -r -e mode "$1" -e code "$2" "$runner"|tee "$d/$1.log"
 grep -Fq "PASS MARMALADE NATIVE $1 code=$2" "$d/$1.log"
 grep -Fq 'INSTRUMENTATION_CODE: -1' "$d/$1.log"
 ! grep -Fq 'FAIL MARMALADE NATIVE' "$d/$1.log"
}
probe seed "$old"
adb shell am force-stop --user 0 "$pkg"
timeout 90 adb install --no-incremental -r "$candidate"
test "$(adb shell dumpsys package "$pkg"|sed -n 's/^[[:space:]]*firstInstallTime=//p'|head -1|tr -d '\r')" = "$first"
probe upgrade "$new"
probe reopen "$new"
test "$(adb shell dumpsys package "$pkg"|sed -n 's/^[[:space:]]*firstInstallTime=//p'|head -1|tr -d '\r')" = "$first"
adb shell am force-stop --user 0 "$pkg"
sleep 10
! adb shell pidof "$pkg"|grep -Eq '[0-9]'
echo "PASS exact permanent-signer Marmaladeum native app $old -> $new; existing data, offline synthetic video and Android PiP retained; force-stopped process absent. Not a real room or international transport test."
