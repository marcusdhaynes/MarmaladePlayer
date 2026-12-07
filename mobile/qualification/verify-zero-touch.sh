#!/usr/bin/env bash
set -euo pipefail
pkg=app.marmaladeplayer.mobile.qualification
version() { adb shell dumpsys package "$pkg" | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -1; }
installed_at() { adb shell dumpsys package "$pkg" | grep -m1 firstInstallTime; }
foreground() { adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' || true; }
server=''
diagnose() {
    adb logcat -d -s MarmaladeUpdateFixture:I '*:S' || true
    adb shell dumpsys jobscheduler "$pkg" | tail -120 || true
    if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; fi
}
trap diagnose EXIT
python3 -m http.server 8785 --bind 127.0.0.1 --directory rehearsal &
server=$!
adb reverse tcp:8785 tcp:8785
adb install rehearsal/1.apk
[[ "$(version)" == 1 ]]
first="$(installed_at)"
[[ -n "$first" ]]
adb shell "echo retained-state | run-as $pkg tee .migration-marker"
adb shell appops set --uid "$pkg" REQUEST_INSTALL_PACKAGES allow
expected="$(sha256sum rehearsal/2.apk | cut -d' ' -f1)"
adb logcat -c
adb shell am start -W -n "$pkg/app.marmaladeplayer.mobile.UpdateFixture" --es expected_sha256 "$expected"
for _ in {1..8}; do
    if [[ "$(foreground)" == *launcher* ]]; then break; fi
    sleep 1
done
if [[ "$(foreground)" != *launcher* || "$(version)" != 1 ]]; then
    echo 'Fixture did not return to the launcher before installation'; exit 1
fi
for _ in {1..60}; do
    focus="$(foreground)"
    current="$(version)"
    [[ "$focus" == *launcher* ]] || { echo "Unexpected foreground: $focus"; exit 1; }
    if [[ "$current" == 2 ]]; then
        [[ "$(installed_at)" == "$first" ]]
        [[ "$(adb shell run-as "$pkg" cat .migration-marker)" == retained-state ]]
        adb logcat -d -s MarmaladeUpdateFixture:I '*:S' | grep -F 'Committing fixture upgrade 1 -> 2'
        echo 'PASS: scheduled fixture app installed 2 without installer interaction while launcher stayed open and private state persisted.'
        exit 0
    fi
    [[ "$current" == 1 ]]
    sleep 2
done
echo 'No fixture self-update observed'; exit 1
