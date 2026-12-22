#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-android.log) 2>&1
set -ex
sur_annotate(){ python3 - "$1" <<'PYEOF'
import pathlib, sys
t = pathlib.Path(sys.argv[1]).read_text(errors='ignore')
lines = t.splitlines(); out = []
for i, ln in enumerate(lines):
    if ': error:' in ln or ln.startswith('error:'):
        out.extend(lines[i:i+3])
i = t.find('* What went wrong:')
seg = t[i:i+900] if i >= 0 else t[-900:]
msg = ('\n'.join(out[:60]) + '\n' + seg)[:3800]
print('::error::' + msg.replace('%', '%25').replace(chr(13), '').replace(chr(10), '%0A'))
PYEOF
}
on_exit(){ c=$?; sleep 1; if [ $c -ne 0 ]; then sur_annotate /tmp/sur-android.log; fi; }
trap on_exit EXIT
cd "$(dirname "$0")/../.."
[ -n "${JAVA_HOME_17_X64:-}" ] && export JAVA_HOME="$JAVA_HOME_17_X64" && export PATH="$JAVA_HOME/bin:$PATH"
java -version
mkdir -p sur/dist/bundle && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle
mkdir -p sur/android/app/src/main/assets/www && cp -R sur/dist/bundle/interface/. sur/android/app/src/main/assets/www/
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
# Self-provision the SDK (Pheme pattern): never depend on a workflow
# setup-android step. If the runner SDK is missing sdkmanager or is not
# writable, fall back to a private SDK under $HOME and download the
# command-line tools ourselves.
if [ ! -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ] || [ ! -w "$ANDROID_HOME" ]; then
  if [ ! -x "$HOME/Android/Sdk/cmdline-tools/latest/bin/sdkmanager" ]; then
    echo "sdkmanager missing/unwritable under $ANDROID_HOME; self-provisioning SDK in $HOME/Android/Sdk"
    mkdir -p "$HOME/Android/Sdk/cmdline-tools"
    curl -fsSL -o /tmp/cmdline-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
    rm -rf /tmp/cmdline-tools-extract && mkdir -p /tmp/cmdline-tools-extract
    unzip -q /tmp/cmdline-tools.zip -d /tmp/cmdline-tools-extract
    rm -rf "$HOME/Android/Sdk/cmdline-tools/latest"
    mv /tmp/cmdline-tools-extract/cmdline-tools "$HOME/Android/Sdk/cmdline-tools/latest"
  fi
  export ANDROID_HOME="$HOME/Android/Sdk"
fi
export ANDROID_SDK_ROOT="$ANDROID_HOME"
if [ ! -d "$ANDROID_HOME/platforms/android-35" ] || [ ! -d "$ANDROID_HOME/build-tools/35.0.0" ]; then
  yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --licenses >/dev/null || true
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
fi
test -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
test -d "$ANDROID_HOME/platforms/android-35"
if [ ! -x /tmp/gradle-8.9/bin/gradle ]; then
  curl -fsSL -o /tmp/gradle.zip https://services.gradle.org/distributions/gradle-8.9-bin.zip
  unzip -q /tmp/gradle.zip -d /tmp
fi
export PATH="/tmp/gradle-8.9/bin:$PATH"
gradle --version | head -8
ls "$ANDROID_HOME/platforms" || true
printf "sdk.dir=%s\n" "$ANDROID_HOME" > sur/android/local.properties
RID=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['releaseId'])")
BLD=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['buildNumber'])")
# Retry transient dependency-resolution failures (Maven Central flakes:
# "Could not resolve org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.9.20" during
# configuration). Real compile errors are NOT retried: they fail fast with
# the : error: annotation below.
GRADLE_OK=0
for attempt in 1 2 3; do
  if gradle -p sur/android assembleRelease --no-daemon -PsurVersionCode="$(git rev-list --count HEAD)" -PbundledReleaseId="$RID" -PbundledBuild="$BLD" > /tmp/gradle.log 2>&1; then
    GRADLE_OK=1; break
  fi
  if [ "$attempt" -lt 3 ] && grep -Eq 'Could not resolve|Could not GET|Could not download|Could not HEAD|Read timed out|Connection reset|Connection timed out|502 Bad Gateway|503 Service|504 Gateway' /tmp/gradle.log; then
    echo "gradle attempt $attempt hit a transient resolve/download failure; retrying in $((attempt*20))s"
    grep -E 'Could not (resolve|GET|download|HEAD)' /tmp/gradle.log | head -5 || true
    sleep $((attempt*20))
    continue
  fi
  break
done
[ "$GRADLE_OK" = 1 ] || { cat /tmp/gradle.log; sur_annotate /tmp/gradle.log; exit 1; }
cat /tmp/gradle.log
ls -l sur/android/app/build/outputs/apk/release/
# --- Artifact verification: green CI must mean the app is IN the APK. ---
APK=$(ls sur/android/app/build/outputs/apk/release/*.apk | head -1)
test -n "$APK"
python3 sur/tools/verify-artifact.py zip "$APK" --require '^AndroidManifest\.xml$' --require '^classes[0-9]*\.dex$' --require '^assets/www/index\.html$' --require '^assets/www/sur-bridge\.js$' --forbid '^assets/www/sw\.js$' --forbid '^assets/www/desktop-native-window\.js$'
# Identity: the APK must upgrade the existing install, so read it out of the
# built APK with aapt when the SDK provides one; only fall back to asserting
# the gradle config that produced it.
AAPT=$(ls "$ANDROID_HOME"/build-tools/*/aapt 2>/dev/null | sort | tail -1 || true)
if [ -n "$AAPT" ] && [ -x "$AAPT" ]; then
  BADGING=$("$AAPT" dump badging "$APK")
  sed -n '1,6p' <<<"$BADGING"
  grep -q "^package: name='app.marmaladeplayer.mobile'" <<<"$BADGING" \
    || { echo "VERIFY FAILED: APK package is not app.marmaladeplayer.mobile"; exit 1; }
else
  echo "aapt not found under $ANDROID_HOME/build-tools; asserting gradle config instead"
  grep -q "applicationId 'app.marmaladeplayer.mobile'" sur/android/app/build.gradle \
    || { echo "VERIFY FAILED: applicationId is not app.marmaladeplayer.mobile"; exit 1; }
fi
if [ -n "${AAPT:-}" ] && [ -x "$AAPT" ]; then
  XMLTREE=$("$AAPT" dump xmltree "$APK" AndroidManifest.xml)
  grep -q "supportsPictureInPicture" <<<"$XMLTREE" || { echo "VERIFY FAILED: PiP not in manifest"; exit 1; }
  grep -q "marmaladeplayer" <<<"$XMLTREE" || { echo "VERIFY FAILED: deep-link scheme not in manifest"; exit 1; }
  echo "VERIFY OK: supportsPictureInPicture + marmaladeplayer:// deep link in APK manifest"
fi
# Preserve the permanent distribution identity: when the workflow provides
# the existing Marmaladeum keystore (same secrets/encrypted keystore as
# .github/workflows/android-apk.yml), sign so this upgrades the installed
# Capacitor app in place. Without secrets the artifact stays unsigned and
# must not be shipped as an update.
if [ -n "${MARMALADE_KEYSTORE:-}" ] && [ -f "${MARMALADE_KEYSTORE:-}" ] && [ -n "${MARMALADE_STORE_PASSWORD:-}" ] && [ -n "${MARMALADE_KEY_ALIAS:-}" ]; then
  TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
  "$TOOLS/zipalign" -f -p 4 "$APK" /tmp/sur-aligned.apk
  "$TOOLS/apksigner" sign --ks "$MARMALADE_KEYSTORE" --ks-key-alias "$MARMALADE_KEY_ALIAS" \
    --ks-pass "pass:$MARMALADE_STORE_PASSWORD" --key-pass "pass:${MARMALADE_KEY_PASSWORD:-$MARMALADE_STORE_PASSWORD}" \
    --out /tmp/sur-signed.apk /tmp/sur-aligned.apk
  "$TOOLS/apksigner" verify --print-certs /tmp/sur-signed.apk | head -4
  cp /tmp/sur-signed.apk "$APK"
  echo "SIGNED with permanent Marmaladeum keystore (identity preserved)"
else
  echo "UNSIGNED CI container (no keystore secrets in env); do not ship as an in-place update"
fi
ls -l "$APK"
echo "VERIFY OK: $APK identity app.marmaladeplayer.mobile"
