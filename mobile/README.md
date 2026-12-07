# MarmaladePlayer — Android & iOS
Both native apps embed the **same** web player shipped by GitHub Pages.

## Android APK (installable unsigned-store preview)
CI: GitHub Actions → **MarmaladePlayer Android APK** → latest successful run → `MarmaladePlayer-Android-APK` artifact.
It contains `app-debug.apk`, which Android can install after enabling installation from the chosen file manager. The APK is debug-signed, **not Google Play production signed**; separate CI runs may use different debug keys and require reinstalling.

## Local Android build
```sh
cd mobile
npm install
npm run verify
npm run prepare:web
npx cap add android
node scripts/patch-native.mjs
npx cap sync android
cd android
./gradlew assembleDebug
```
The APK is at `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

## iOS
On macOS with Xcode installed:
```sh
cd mobile
npm install
npm run prepare:web
npx cap add ios
node scripts/patch-native.mjs
npx cap sync ios
npx cap open ios
```
Choose an Apple development team in Xcode for signing before deployment to a device. App Store distribution requires Apple's signing and review process.

## Limits
- Android/iOS use their system WebView implementations. WebRTC, playback capture, browser file decoding, and screen sharing support differ by OS; host-capture features need real-device tests.
- Room signaling, metadata and external scripts still need internet access.
- The WebView native permission prompts require explicit user consent.
- The standalone app shares public room invitations using the GitHub Pages URL. Device-specific `marmaladeplayer://join/CODE` routes are supported when a native app opens that URI.
- Do **not** claim perfect streaming, zero-latency synchronization, or compatibility with every video codec without hardware/network validation.

## Requirements for silent Android updates (not yet enabled)

The downloadable Android previews and APKs attached to historical backups are
the same `assembleDebug` output. Do not wire either as an automatic update
source. For example, published previews `a9d63ff778`, `bc393b8482` and
`d4393a3942` all declare `app.marmaladeplayer.mobile`, `versionCode=1` and
target API 36, but carry three distinct Android Debug certificates. Those
previews cannot upgrade one another in place.

1. Use an approved, persistent production release signer provisioned through
   protected CI credentials. Keep the package name and assign strictly
   increasing Android version codes. Do not generate an ad hoc signing key in
   CI, publish a debug build as production, or replace an existing production
   signing identity. For a legacy preview whose original private key is
   unavailable, there is no supported in-place signer migration: document
   safe data export/recovery before asking that user to replace the preview.
2. Publish immutable, commit-stamped Android release assets, separate from
   mixed-platform backups and previews. Verify a signed baseline and a newer
   signed candidate before promoting a feed; configure the approved
   certificate SHA-256 separately from the APKs being tested:

   ```sh
   python3 mobile/scripts/verify-android-upgrade.py \
     --apksigner "$ANDROID_BUILD_TOOLS/apksigner" --aapt2 "$ANDROID_BUILD_TOOLS/aapt2" \
     --cert-sha256 "$APPROVED_MARMALADE_ANDROID_CERT_SHA256" previous.apk candidate.apk
   ```

3. Verify HTTPS origin, expected package/signature, strictly newer code,
   bounded download size and digest before invoking Android PackageInstaller.
   Honor install-source and device-policy controls; if Android requests
   consent, report it instead of bypassing it. Never commit a package update
   while hosting/joined, media is loaded for an ongoing session, or system or
   floating picture-in-picture is active. A backgrounded activity alone does
   not prove it is safe to restart this app.
4. Qualify two real signed releases on supported Android versions. Verify
   Android scheduling installs the newer app with no taps and preserved state
   after normal permission setup, and does not kill a background watch party
   or picture-in-picture. Do not manually install the target APK in the
   zero-tap test.

The public web build is served primarily at https://marmaladeum.com/ with
https://marcusdhaynes.github.io/MarmaladePlayer/ as its Pages mirror. Compare
`build-info.json` at both origins against the GitHub source before rollout.
The web app already stages a new shell without auto-reloading open rooms;
subsequent visits can use the updated shell.
