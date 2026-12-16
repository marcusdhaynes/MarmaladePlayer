# Sync Party — isolated experimental mode

Checkpoint 005 is the pre-feature source: `d8e8c78d1696d2023b06f450bb309e519e4467aa`.
The production backup release is `marmalade-backup-d8e8c78d1696`. See VERSION_RECOVERY.md for web restoration and non-destructive Git recovery. Native downloads must be checked per platform; the baseline desktop matrix did not fully succeed. Backend data, secrets, OS updates and third-party resources are not reverted by Git.

This draft adds a separate sync-party.html entry point. Existing room, streaming, local file and library-extension code are unchanged. It uses the same PeerJS library/signaling service already used by Marmaladeum; no new database or backend function. Participants independently retrieve authorized media. Only source link, playback clock/control and chat messages are sent to peers. Room invitation is a bearer capability; share with trusted people only.

- YouTube via official IFrame API (embeddable video only); direct public MP4/WebM/Ogg/M4V URLs via HTML media. Existing HLS hosted mode remains intact.
- Invitation, host-only or shared explicit controls, periodic resynchronization and text chat. Guest autoplay may require a click.
- External pages: experimental Chromium MV3 extension in sync-party-extension; load unpacked, navigate to the video, click the toolbar icon, and return to Sync Party. The most recently opened Sync Party tab is registered as the attachment target; keep only one active Sync Party tab per browser. On the party select external source; each guest opens the original page and attaches their own video tab. The extension only accesses the explicitly selected tab via activeTab; it reads ordinary top-document HTML video elements and does not fetch cookies, media bytes, private URLs, tokens or DRM keys. Reload/navigation may require reconnecting. Embedded cross-origin, shadow-DOM, custom/DRM players, advertisements and provider-specific timeline differences may prevent synchronization. No DRM/access bypass, no provider-specific adapter claims, no universal-site guarantee.

Not production-qualified. Test on two actual browsers, late joins, shared controls, clock drift, autoplay, reconnect, chat, external tab selection, ad interruptions and native builds. Premium Teleparty features and per-provider adapters are not implemented. Do not merge or publish until the tests and baseline comparisons pass.
