# Marmaladeum stable Android updater handoff

**Dormant.** The test-only APK identity is not the distribution identity. Neither
recognized GitHub Actions signing configuration was complete when checked.
Do not promote the fixture, use a machine's debug key, rotate/reuse another
app's key, or point installed previews at a feed they cannot install.

## Integration order

1. Verify any available app-owned persistent signer against known approved
   certificate metadata in protected CI. Keep `app.marmaladeplayer.mobile`
   and choose strictly increasing Android version codes. Require a valid
   production signature and record the actual signer SHA-256 at build time.
   Do not make the feed active until two consecutive signed installs pass
   the existing release-pair verifier and real upgrade matrix.
2. Add native code under `mobile/` and generate it into the Capacitor
   Android project from `mobile/scripts/patch-native.mjs`. Use an empty build
   setting by default. Only a production build whose installed certificate
   matches the independently pinned signing identity should request the
   approved feed. The proposed `marmaladeum.com/android/stable/manifest.json`
   path does not currently constitute a deployed feed. Keep the existing
   preview and backup tags forever independent of this feed.
3. Use a persistent Android JobScheduler job for eligible APK builds. Fetch
   only the fixed HTTPS feed and immutable versioned release asset described
   by `release-policy.mjs`; allow only explicit HTTPS GitHub asset redirect
   hosts, reject all other redirects, and bound all requests. Read the
   manifest through a strict bounded parser and compare actual file length,
   SHA-256, package, increased version, target SDK, and exact single APK
   signer against the installed app **and** pinned certificate. Scope
   download/cache/session state to the verified version and cancel stale
   workers. Require the normal Android install-source permission; never
   auto-launch a prompt, bypass policy, or retry a rejected version twice
   without new approval.
4. Use a same-process lifecycle lock. Acquire MainActivity's usage lease
   before `BridgeActivity.onCreate` starts the WebView. Release it only after
   `onDestroy` and complete native/WebView teardown; never on pause/stop.
   System PiP stays leased through the owning Activity. The interactive
   floating overlay needs its own lease from before reparenting through
   complete detach. Do not assume Activity destruction tears down this
   overlay: `MarmaladePictureInPicturePlugin` keeps static
   `floatingFrame` and `floatedWeb` fields. Ghost/stale/unconfirmed activity,
   WebView, live room, WebRTC reconnect, playback, room/subtitle download,
   floating overlay, dialogs, and unknown async state veto installation.
   Use a separate native lease for any component that can outlive that
   Activity. Room/playing controls may supplement the conservative gate;
   do not substitute `document.hidden` or polling against the active WebView.
5. Stage the APK off the main thread. Atomically check idle and the current
   reservation just before `Session.commit` (run and fsync the output
   stream, close it once, then submit). Any new work revokes any unsubmitted
   reservation even if it finishes before commit. Keep launcher entry
   separate from player startup during the already-submitted session:
   launch never force-closes or reloads an existing player, and it must not
   start one until the OS session settles. If there is a durable submitted
   session after process death, recover it through PackageInstaller before
   allowing player startup; never keep a player indefinitely waiting for
   stale state. For a user-action-required result, abandon the session,
   allow player startup, and keep updates dormant until the normal
   permission/approval path. On a terminal callback release only the matching
   reservation; on synchronous commit failure release the matching
   reservation immediately. No forced activity close, application restart,
   or automatic room reconnect is part of the updater.
6. Record Android 14/16 results for two real release APKs, idle scheduling
   and preserved private app state, plus no commit during a backgrounded
   host/guest session, media/file selection, reconnect, floating player or
   native PiP. Exercise active → idle versus staging → room startup races,
   installer cancellation, process death, and resume/install contention.
   See the separate qualification branch for successful fixture evidence.
   `node --test mobile/update-candidate/release-policy.test.mjs` tests the
   reference admission and reservation policy here, not production installation.

## Safe settings transition for existing debug APKs

The signer mismatch prevents in-place migration. Never ask to uninstall the old
APK just to proceed with testing. Verify whether the exact historical signing
identity is accessible; if not, test a separate production installation path and
document which state can actually move before changing the download link.

Existing `account-preferences.js` already syncs a defined settings allowlist
to the Somniel account and applies received settings only outside a watch
session. Test on an isolated account, without touching user data: select
distinct harmless preference values on the old build; leave the room; confirm
**Saved to Somniel Account**; install the new-build fixture independently; sign
into the same test account; verify the settings after its normal idle refresh;
then sign into a different test account and assert no transfer. Repeat with
an offline/dirty-setting fixture: the old build should show local/pending,
not success. Do not export sessions, JWTs, room credentials, local file
handles/video, or arbitrary WebView storage; this path promises only
settings confirmed synced by the existing allowlist (not the full local app).

Local regression: `node --test mobile/update-candidate/settings-transfer.test.mjs`
runs the actual account-preferences module with isolated fixture accounts and
a mock REST store. It proves allowlist filtering, same-account isolation, room
activity deferral and offline dirty-state handling in the fixture; it is not a
live account or physical-install demonstration.

## Native staging qualification

This branch wires the Android-only staging service, default-off. A build must
supply both the exact canonical feed in `MARMALADE_ANDROID_UPDATE_FEED` and an
independently provisioned `MARMALADE_ANDROID_CERT_SHA256`. The job will still
refuse debug or cert-mismatched builds. It holds a conservative native
Activity/overlay reservation during I/O and writes only a verified app-private
candidate. No installer permission or PackageInstaller session is added.

Do not enable installation merely because staging compiles. The pre-launch
interlock described above still needs a safe native entry separation and a
recovery test: a newly opening launcher/deep link could otherwise start a room
while the OS commits an already-submitted update. No production channels or
credentials are configured in this branch's default Android smoke workflow.

## Bounded prelaunch interlock

`PrelaunchInterlock.java` is integrated with the staging worker's actual Android
Activity reservation (attach/detach, generation-based invalidation and overlay
veto). Its separate startup/resume interlock and room-code parser are JVM-tested
on this branch, but no exported entry point is moved yet and no installer is
submitted. The normal APK still has its original launcher, App Links, and
PiP. No install-related permissions are added.

An opt-in native installation variant still needs a broker Activity that
owns the exported launcher and verified room links while making the
Capacitor player Activity non-exported. Do not forward arbitrary actions,
extras, URI permissions, flags or URLs into the private Activity: keep a
bounded queue of canonical room codes only, in memory; build a new explicit
intent and use its process-local single-use lease. Normal opening has no room
code; PiP's existing internal action stays app-private. Unknown HTTPS paths
continue opening in the ordinary web handler; test authentication callbacks
independently rather than routing them as rooms. A lease must cover the entire
broker-to-player startup gap; if Android loses the broker in that interval,
a stale lease must not survive process restart.

Before submitting an OS session, durably record its owned ID and current APK
version in app-private state. Recover the journal before any launcher filter,
worker, or direct native reentry creates a player. Correlate callbacks by
that same session/version; the timeout is a transition to reconciliation,
not permission to ignore a still-live install. After 30 seconds query the
owned session. If missing/terminal clear only the matching journal and replay
the pending validated launcher/room intent once. If live or lookup unavailable,
finish the transient broker with an explicit retry state instead of indefinitely
waiting or opening a watch room; never force-stop the app or abandon other
installers' sessions. Keep OS user-consent policy intact. Validate all of this
on real APKs (two signed versions), including launch from recents and deep link
during staging/submission, process recreation/reboot, user-action-required,
PIP and resumed playback. This verification branch deliberately does not
claim install readiness without that private handoff and durable session wiring.
