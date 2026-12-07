#!/usr/bin/env bash
set -euo pipefail
cd mobile
npm install --no-audit --no-fund
npm run verify
npm run prepare:web
npx cap add android
node scripts/patch-native.mjs
npx cap sync android
classes=android/app/src/main/java/app/marmaladeplayer/mobile
grep -F 'FEED=""; static final String SIGNER=""' "$classes/StableUpdateBuild.java"
grep -F 'StableAndroidUpdate.playerAttached()' "$classes/MainActivity.java"
grep -F 'hasUpdateBlockingOverlay()' "$classes/MarmaladePictureInPicturePlugin.java"
grep -F 'android:name=".StableAndroidUpdate"' android/app/src/main/AndroidManifest.xml
! grep -Eq 'REQUEST_INSTALL_PACKAGES|UPDATE_PACKAGES_WITHOUT_USER_ACTION' android/app/src/main/AndroidManifest.xml
(cd android && bash gradlew --no-daemon assembleDebug)
test -s android/app/build/outputs/apk/debug/app-debug.apk
