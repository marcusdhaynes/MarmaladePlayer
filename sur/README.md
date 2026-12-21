# Marmaladeum SUR uniform container (additive sur/**, web untouched)

Live marmaladeum.com is not modified; Marcus tests web in Minternet. This
branch adds only `sur/**`. Workflow is staged at `sur/ci/sur-matrix.yml`
(GitHub App 403 on `.github/workflows/**`); copy it to
`.github/workflows/sur-matrix.yml` on `sur-containers` to run CI.

## One uniform bundle (desktop-stamp fixed)
`sur/prepare.sh` -> `sur/tools/prepare-interface.mjs` builds ONE neutral
interface from the shared web app (union of mobile+desktop asset lists,
vendor/libav-wasm whole, no sw.js, no desktop-native-window.js, no
native-entry.js), stamps `marmalade-native-shell=sur`, and injects
`sur/bridge/sur-bridge.js`. The old desktop-stamped bundle caveat is gone.
Schema-2, pin somniel-sur-2026-1, manifest proposed
https://marcusdhaynes.github.io/MarmaladePlayer/sur/stable.json (not live).
WASM change >25MB delta = SUR refuses silent install (on-demand pack
decision still open). Secret scan runs on the exact interface in CI
(`sur/tools/secret-scan.py` + builder refusal).

## Bridges (bridge JS + native shell per platform)
- Android (`app.marmaladeplayer.mobile`, same identity as Capacitor):
  system PiP (auto-enter while playing, video aspect, play/pause
  RemoteAction), interactive floating overlay, deep links
  `marmaladeplayer://join/CODE` + https app links (marmaladeum.com,
  marcusdhaynes.github.io/Marmaladeum/) -> `?room=CODE`, MediaSession +
  foreground media-playback notification, share/orientation/immersive +
  HTML5 fullscreen, multi file chooser, camera/mic on web request.
  Signed with the permanent Marmaladeum keystore in CI when the existing
  secrets are present (same mechanism as android-apk.yml), so it upgrades
  the installed app in place; unsigned otherwise and labeled as such.
  versionCode = commit count (verify > installed before shipping).
- Desktop Tauri (`app.marmaladeplayer.desktop`): deep-link scheme +
  single-instance routing, PiP always-on-top mini window, fullscreen,
  provisional health/rollback. Unsigned portable zips in CI.
- iOS (`app.marmaladeplayer.mobile`): WebKit PiP, background audio,
  Now Playing + remote commands, `marmaladeplayer://join/CODE` scheme,
  share sheet. Unsigned IPA in CI; contentOnly (Apple 2.5.2).
- All: synchronized playback / host-guest / subtitles / media are the
  shared web app itself, unchanged; bridge adds web MediaSession,
  native playback reporting, and playback-state save/restore across a
  SUR update reload (room, position, paused, rate; 12h expiry).

## Honest gaps — do not claim solved
- **Local library persistent folders: NOT solved by this container.**
  That needs the Marmalade Library extension / Minternet Local Media
  Library native add-on (MEDIA_LIBRARY.md). Containers only have the
  WebView file-picker fallback; catalog/handles do not persist like the
  extension/Minternet route. No native filesystem bridge is included.
- Verified https app/universal links need assetlinks.json (Android) /
  associated-domains + AASA (iOS) hosted on marmaladeum.com with the
  permanent cert — web change, not done here. Scheme links work now;
  https links open via chooser until verified.
- Host-capture WebRTC, MKV/libav decode, and PiP behavior need real-device
  tests per platform. Placeholder icon. Desktop/iOS unsigned.
- Blob: downloads not bridged (inherited gate).
