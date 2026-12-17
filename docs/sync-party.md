# Sync Party — expanded isolated mode

Checkpoint 005 remains the pre-feature source, `d8e8c78d1696d2023b06f450bb309e519e4467aa`. Existing host streaming is separate; the sole main screen change is a footer link. No database or authentication migration.

Automatic links recognize major international and regional services (see providers in sync-party-core.mjs). YouTube uses the official embed API, direct URLs use HTML media, and other HTTPS video pages use the combined Marmaladeum Chromium extension. The provider registry is routing, not a claim of confirmed service support. Every participant must obtain authorized access independently. No video capture, credentials, keys, DRM bypass, ad skipping, or media retransmission. Embedded players need explicit per-origin user approval; only the selected document in the selected tab is controlled. Use the popup to select the main page or the correct iframe. Reattach after navigation. An open shadow root is supported; closed roots and custom players may not be. Unknown sites use the same generic mechanism.

Features: invitations, host-only/shared controls, host lock changes, guest native playback intent detection (best effort), timestamp and playback rate reconciliation, buffer/ad suspension for detectable markers, stale-state guard, duration mismatch guard, names, text chat, emoji reactions, optional peer voice/video calls with explicit microphone/camera permission, disconnect control, and combined packaging with the existing media library. Native web assets are included in the desktop/mobile staging lists; provider browser extensions do not run inside ordinary mobile webviews.

Tests: provider routes, URL safety, room validation, 20 named playback scenarios, 20 deterministic simulated drift-recovery iterations, native intent tests, syntax checks and an extension ZIP artifact. These are not live subscription-provider tests. Must still qualify actual two-browser room playback, provider ads and timeline behavior, device calls, reconnect, native installs and extension distribution. Do not advertise universal playback or complete premium parity.

A two-page Chromium integration fixture also uses actual HTML media and 20 alternating host/guest seeks, play/pause, chat, reactions, control lock and disconnect. It mocks signaling to make the test reproducible; it does not verify external providers or production network traversal.

Local mirroring is optional and explicitly user initiated. It uses Chromium tabCapture or the browser's tab-selection API; only local rendering, no video is added to the party transport. Capture is released on stop/leave. Protected content may fail or show black and must use original-site playback. Firefox/Safari packages remain library-only. See extension/README.md.

## Current integration
Internet Sync now uses existing Marmaladeum rooms via a new mediaKind on their existing state messages. The old separate room page redirects to the main app; its experimental room codes are not compatible. Existing host streaming remains untouched except guards preventing Internet Sync from entering that encoder. Source changes reuse an active host room. Guest permissions and DRM restrictions still apply. The old standalone tests no longer represent the production UI; the new existing-room fixture exercises 20 source changes.


Production isolation: existing file-streaming encoder, adaptive bitrate and rolling-buffer code remain exactly as at Checkpoint 005. Internet Sync uses its own local media surface. The native bridge and real decoded-media fixture must qualify independently. Release gates retain the existing HEVC playback checks. Protected or inaccessible media remain on their original site.
