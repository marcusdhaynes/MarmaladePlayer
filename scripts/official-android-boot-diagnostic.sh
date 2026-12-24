#!/usr/bin/env bash
set -euxo pipefail
timeout 20 adb shell getprop sys.boot_completed | grep -q '^1'
timeout 20 adb shell getprop ro.kernel.qemu | grep -q '^1'
echo "PASS emulator boot"
timeout 15 adb shell cmd connectivity airplane-mode enable
timeout 15 adb shell svc wifi disable
timeout 15 adb shell svc data disable
for n in $(seq 1 15); do if timeout 20 adb shell dumpsys connectivity | grep -i 'Active default network: none'; then break; fi; sleep 2; done
timeout 20 adb shell dumpsys connectivity | grep -i 'Active default network: none'
timeout 90 adb install --no-incremental "$RUNNER_TEMP/prior.apk"
timeout 60 adb shell am start -W -n app.marmaladeplayer.mobile/.MainActivity | tee "$RUNNER_TEMP/launch.txt"
grep -F 'Status: ok' "$RUNNER_TEMP/launch.txt"
sleep 15
timeout 20 adb shell pidof app.marmaladeplayer.mobile | grep -E '[0-9]'
timeout 20 adb shell dumpsys activity activities | grep -E '(mResumedActivity|topResumedActivity).*app[.]marmaladeplayer[.]mobile'
timeout 15 adb exec-out screencap -p > "$RUNNER_TEMP/official-launch.png"
timeout 20 adb logcat -d -s AndroidRuntime:E > "$RUNNER_TEMP/runtime.txt"
if grep -A5 'FATAL EXCEPTION' "$RUNNER_TEMP/runtime.txt" | grep -F 'Process: app.marmaladeplayer.mobile'; then exit 1; fi
timeout 20 adb shell am force-stop --user 0 app.marmaladeplayer.mobile
echo "PASS exact public native APK offline launch; no signer, update, room or media test"
