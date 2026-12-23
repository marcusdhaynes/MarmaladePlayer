# Marmaladeum Android-only SUR v2 passive-content migration (qualification branch)

**Not a production release. No content key provisioned. No web, streaming,
main, Pages, DreamHost, legacy feed or APK signing configuration change.**
The Android fixture APK in qualification is deliberately signed with a disposable
APK signer; no production APK key is accessed by this workflow. Existing
production package identity app.marmaladeplayer.mobile and permanent APK signer
are unchanged; real replacement must use the existing verified certificate and
fresh end-to-end same-artifact upgrade/permissions/media/PiP checks.

## App-scoped v2 channel
- App ID marmaladeum; repo marcusdhaynes/MarmaladePlayer.
- Key id marmaladeum-sur-2026-1. Public P-256 SPKI is a build input only,
  Gradle surV2PublicKey / SUR_V2_PUBLIC_KEY_SPKI. Missing/invalid key or factory
  inventory disables all v2 network attempts, factory app still works. No
  production content key in source, CI fixtures, app index, or legacy release.
- v2 manifest https://marcusdhaynes.github.io/MarmaladePlayer/sur-v2/stable.json;
  exact v2 object prefix https://marcusdhaynes.github.io/MarmaladePlayer/sur-v2/objects/.
  Android redirects disallowed, old key ID/wrong object origin rejected even
  with valid fixture signature. v1 /sur/ URLs, keys, history and cache untouched.
- v2 cache, slots, prefs namespaced by exact new pin and packaged factory
  inventory digest; unprovisioned separate. APK factory change/pin change
  cannot reuse prior v2 slot. Existing Capacitor https://localhost WebView
  origin/localStorage/IndexedDB/private files preserved.
- Existing 6-hour attempt, ETag, metered >2MiB, unmetered+charging >25MiB,
  foreground idle/no playback/no room, cancellation and bounded partial
  cleanup policy retained.

## Native privileged code is always APK-only

The ordinary web app and the native shell are not identical: approved
sur/tools/prepare-interface.mjs injects native build/meta/bridge and removes
service worker registration only in its generated native copy. Native bridge
has PiP/media/deep link/permission and chooser operations; ordinary live web
JS must never gain those operations just by entering a downloaded slot.

Exact packaged asset inventory generated from APK's actual assets/www, outside
the WebView origin as assets/sur-v2-factory.json. Every complete signed v2
manifest must have exactly the same file inventory; all code, HTML, CSS, JS,
WASM, JSON, SVG, fonts and unknown formats must have identical size/hash to
the factory. New/deleted paths or any executable change reject before blob
fetch, status native-apk-required. Only existing PNG/JPEG/WebP paths may
change, and decoded header/dimensions/mime are checked, bounded per-file.
No remote executable/interface blob is downloaded or served; APK assets
always serve code, only exact signed changed raster paths for this boot
serve from v2 slot with nosniff. Stage changes atomically next boot, verify
signed manifest/hash/image bytes before activation, retain rollback and
tamper fallback to factory. No media logic, native bridge methods,
notifications, origin, file picker/grants or streaming code edited.

**Consequently arbitrary web/streaming feature changes are NOT silent web
bundle updates in Android.** They must ship via same-certificate verified
native APK upgrade, preserving user data. This tradeoff is intentional rather
than enabling privileged remote JS. Passive image refresh only is currently
allowed through this SUR v2 channel. No guarantee of real-device unattended
APK replacement or physical streaming improvement is made.

## Proposed central pull production contract (not activated)

Use central Somniel-SUR-Signer pull after approved protected main and exact
ordinary deploy success. Current MarmaladePlayer pages.yml uses a single deploy
job with actual codec/room checks and verified build-info/asset byte check; it
does not yet provide distinct same-run native-qualified artifact and publisher
request job. App-specific central adapter must be separately reviewed; current
MeTABolic central signer denies Marmaladeum. Require:

1. Exact approved main source SHA and workflow digest; successful normal Pages
   deployment by that SHA and readback of actual marmaladeum.com and official
   Pages source stamps/assets. Independent immutable normal artifact API
   ID/digest/run/attempt, exact normal deployed source/live byte parity; no
   arbitrary URLs or caller assertions. No web main/streaming infrastructure
   edits in this branch.
2. Exact approved APK factory inventory fingerprint anchored to a particular
   verified same-certificate native APK artifact SHA/build/version/source and
   native key pin. Reproduce approved native prepare transformation from exact
   verified source/ordinary bytes in isolated keyless qualifier, not arbitrary
   app source execution inside signing job. Explicitly account for native
   build stamp, immutable bridge injection and SW guard; do not ignore
   executable differences or treat ordinary HTML as native HTML.
3. Independently recompute whole native-compatible manifest with immutable
   factory code hashes and only exact live source raster bytes that map to
   existing approved passive paths. If any functional code change/path
   mismatch or uncertain provenance, do not sign or publish; require native
   replacement and verified new factory inventory instead. Verify separate
   original signed legacy history and v2 app pin/high-water before signing;
   v2 history branch proposed sur-content-history-v2, no pending journal,
   immutable old feed/objects preserved. First v2 genesis explicit only.
4. Same-run immutable request ZIP sole request.json, artifact name
   sur-sign-request-<run_attempt>, after normal deploy gates and while exact
   publisher/overall run remain in progress. Proposed shared descriptor
   fields request_id UUIDv4, repository, app_id, source_sha, run_id,
   run_attempt, artifact_id, artifact_digest, created_at, descriptor_sha256
   (canonical unsigned manifest SHA256). Marmalade-specific additional
   approved factory_inventory_sha256, native_apk_sha256, native_version_code,
   native_source_sha and normal artifact ID/digest bind passive policy to
   exact native code baseline; central must verify independently. Do not
   force this into the MeTABolic-only validated contract or give app jobs
   the signing key. Central signer returns only immutable raw signed
   manifest at its own state route results/marmaladeum/<source>-<run>-<attempt>-<descriptor>.json,
   verified app-scoped key/hashes/current source, no caller write token.
5. Consumer app publisher rechecks live source/factory/pinned signature and
   exact descriptor, writes new v2 immutable objects first and v2 stable
   manifest last, leaves original stable feed and app site unchanged on
   failure. This requires a separately approved, tested ordinary deployment
   overlay path and current protected v2 history. No central key or live
   feed exists/activated by this qualification.

This fixture tests app-side pin/cache boundaries and passive update behavior.
It does not qualify central provenance adapter, actual v2 feed, physical
phone, real network 304 budget, API34 stability, or native upgrade on this
new artifact. Do not promote before those exact relevant gates.
