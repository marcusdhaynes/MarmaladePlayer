#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-android.log) 2>&1
set -ex
on_exit(){ c=$?; sleep 1; if [ $c -ne 0 ]; then python3 -c "import pathlib; t=pathlib.Path('/tmp/sur-android.log').read_text(errors='ignore'); i=t.find('* What went wrong:'); seg=t[i:i+1800] if i>=0 else t[-1800:]; print('::error::'+seg.replace('%','%25').replace(chr(13),'').replace(chr(10),'%0A'))"; fi; }
trap on_exit EXIT
cd "$(dirname "$0")/../.."
[ -n "${JAVA_HOME_17_X64:-}" ] && export JAVA_HOME="$JAVA_HOME_17_X64" && export PATH="$JAVA_HOME/bin:$PATH"
java -version
mkdir -p sur/dist/bundle && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle
rm -rf sur/android/app/src/main/assets/www
mkdir -p sur/android/app/src/main/assets/www && cp -R sur/dist/bundle/interface/. sur/android/app/src/main/assets/www/
node sur/tools/android-v2-factory-inventory.mjs sur/android/app/src/main/assets/www sur/android/app/src/main/assets/sur-v2-factory.json
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}" ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [ ! -d "$ANDROID_HOME/platforms/android-35" ]; then
  yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
fi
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
gradle -p sur/android assembleRelease --no-daemon -PsurVersionCode="$((200000 + $(git rev-list --count HEAD)))" -PbundledReleaseId="$RID" -PbundledBuild="$BLD" -PsurV2PublicKey="${SUR_V2_PUBLIC_KEY_SPKI:-}" > /tmp/gradle.log 2>&1 || { cat /tmp/gradle.log; python3 -c "import pathlib; t=pathlib.Path('/tmp/gradle.log').read_text(errors='ignore'); i=t.find('* What went wrong:'); seg=t[i:i+1800] if i>=0 else t[-1800:]; print('::error::'+seg.replace('%','%25').replace(chr(13),'').replace(chr(10),'%0A'))"; exit 1; }
cat /tmp/gradle.log
ls -l sur/android/app/build/outputs/apk/release/
# --- Artifact verification: green CI must mean the app is IN the APK. ---
APK=$(ls sur/android/app/build/outputs/apk/release/*.apk | head -1)
test -n "$APK"
python3 sur/tools/verify-artifact.py zip "$APK" --require '^AndroidManifest\.xml$' --require '^classes[0-9]*\.dex$' --require '^assets/www/index\.html$' --require '^assets/www/sur-bridge\.js$' --forbid '^assets/www/sw\.js$' --forbid '^assets/www/desktop-native-window\.js$' --require '^assets/sur-v2-factory\.json$'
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

# --- Mandatory permanent-keystore signing: an unsigned APK does not install
# at all on Android (fresh install included), so CI FAILS if signing secrets
# are absent instead of publishing an uninstallable artifact. The workflow
# decodes the app's existing permanent keystore (same secrets/encrypted
# keystore as the app's existing Android release workflow) into
# $SUR_KEYSTORE and passes SUR_STORE_PASSWORD/SUR_KEY_PASSWORD/SUR_KEY_ALIAS
# (+ SUR_CERT_SHA256 from the repo variable). Never rotate this key.
: "${SUR_KEYSTORE:?FAIL: SUR_KEYSTORE unset - workflow must decode the permanent keystore}"
: "${SUR_STORE_PASSWORD:?FAIL: SUR_STORE_PASSWORD unset}"
: "${SUR_KEY_ALIAS:?FAIL: SUR_KEY_ALIAS unset}"
test -s "$SUR_KEYSTORE" || { echo "FAIL: keystore file missing/empty: $SUR_KEYSTORE"; exit 1; }
TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
test -x "$TOOLS/apksigner" && test -x "$TOOLS/zipalign" && test -x "$TOOLS/aapt" \
  || { echo "FAIL: apksigner/zipalign/aapt not in $TOOLS"; exit 1; }
"$TOOLS/zipalign" -f -p 4 "$APK" /tmp/sur-aligned.apk
# v1+v2+v3 explicitly: v2/v3 are what modern Android verifies; v1 keeps
# minSdk 26-era tooling honest. No v4 (no .idsig sidecar for direct install).
"$TOOLS/apksigner" sign --ks "$SUR_KEYSTORE" --ks-key-alias "$SUR_KEY_ALIAS" \
  --ks-pass "pass:$SUR_STORE_PASSWORD" --key-pass "pass:${SUR_KEY_PASSWORD:-$SUR_STORE_PASSWORD}" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --v4-signing-enabled false \
  --out /tmp/sur-signed.apk /tmp/sur-aligned.apk
VERIFY_OUT=$("$TOOLS/apksigner" verify --verbose --print-certs /tmp/sur-signed.apk)
echo "$VERIFY_OUT"
grep -q "Verified using v2 scheme (APK Signature Scheme v2): true" <<<"$VERIFY_OUT" \
  || { echo "FAIL: APK Signature Scheme v2 not verified"; exit 1; }
grep -q "Verified using v3 scheme (APK Signature Scheme v3): true" <<<"$VERIFY_OUT" \
  || { echo "FAIL: APK Signature Scheme v3 not verified"; exit 1; }
if [ -n "${SUR_CERT_SHA256:-}" ]; then
  grep -qi "certificate SHA-256 digest: $SUR_CERT_SHA256" <<<"$VERIFY_OUT" \
    || { echo "FAIL: signer cert SHA-256 != expected permanent cert"; exit 1; }
  echo "Signer cert matches permanent keystore cert"
fi
SIGNED_APK="$(dirname "$APK")/app-release.apk"
cp /tmp/sur-signed.apk "$SIGNED_APK"
[ "$APK" != "$SIGNED_APK" ] && rm -f "$APK"
APK="$SIGNED_APK"
BADGING=$("$TOOLS/aapt" dump badging "$APK")
echo "$BADGING" | sed -n '1,8p'
grep -q "^package: name='app.marmaladeplayer.mobile'" <<<"$BADGING" || { echo "FAIL: wrong package"; exit 1; }
grep -q "^sdkVersion:'26'" <<<"$BADGING" || { echo "FAIL: minSdk is not 26"; exit 1; }
grep -q "^targetSdkVersion:'35'" <<<"$BADGING" || { echo "FAIL: targetSdk is not 35"; exit 1; }
# No ABI splits: this APK must be universal. Native libs, if any ever appear,
# must cover arm64-v8a; today there are none (pure Java/Kotlin + web assets).
if grep -q "^native-code:" <<<"$BADGING"; then
  grep -q "arm64-v8a" <<<"$BADGING" || { echo "FAIL: native-code without arm64-v8a"; exit 1; }
fi
ls -l "$APK"
echo "SIGNED installable APK (v1+v2+v3 verified): $APK identity app.marmaladeplayer.mobile"
