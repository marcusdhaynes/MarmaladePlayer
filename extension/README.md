# Marmaladeum Extension v0.3.0

The existing library is retained. Chromium packages add Sync Party and optional local tab mirroring; Firefox and Safari retain library-only support. **No Minternet native module, .mext media server, local HTTP server or native file bridge is required.**

## What is retained

- Marmaladeum library names, folders, videos, titles, years and metadata are automatically backed up to extension storage, independently of marmaladeum.com site storage.
- The site restores missing library metadata from the extension when installed. Existing local entries are preserved, never replaced by empty extension data.
- The extension page can independently index a folder, add selected videos, rescan/relink, and export/import a JSON catalog backup.
- Video contents are neither copied into extension storage nor uploaded. Local playback uses browser-authorized original files.
- A Chromium-specific Remember Folder option can store an authorized directory handle. Browser or OS revocation still requires reauthorization.

## Installation

**Chrome, Edge, Brave, Opera, Vivaldi:** Download your browser ZIP from [Marmalade Library releases](https://github.com/marcusdhaynes/MarmaladePlayer/releases). Extract it, enable Extensions > Developer Mode, then Load unpacked using the extracted folder.

**Minternet:** Download the separate Minternet ZIP (same pure WebExtension functionality as Chromium), then in Minternet use Extensions > Chrome > Import ZIP if its WebView2 extension runtime accepts the package. This does not use a .mext or any Minternet-native media service. Browser file-access support must still be verified on the installed Minternet build.

**Firefox:** Download the Firefox ZIP; temporarily test through about:debugging > This Firefox > Load Temporary Add-on. Permanent installation requires Mozilla add-on signing. The provided development XPI is **unsigned** and is not a permanently installable release.

**Safari (macOS, iOS/iPadOS):** The Safari ZIP is source only, not a signed installable app. Run Apple's current Safari Web Extension Packager on a Mac with Xcode:

    xcrun safari-web-extension-packager --copy-resources --app-name "Marmalade Library" /path/to/extracted/safari

Then sign and build in Xcode, or use the App Store Connect web packager. CI may provide an unsigned Xcode project artifact. Apple Developer distribution requirements apply.

## File access is a separate capability

| Browser | Catalog retention | Original file access across restarts |
|---|---|---|
| Chromium family | Browser extension storage | Remembered handles where supported, subject to permission renewal |
| Firefox | Browser extension storage | Reselect the original folder/files after restarting |
| Safari | Signed browser extension storage | Reselect the original folder/files after restarting |

No browser extension can silently bypass a system-files protection warning or permanently override revoked filesystem permissions. Use + Folder or + Videos for media in a protected directory, rather than attempting to authorize the drive root with Remember Folder. Backups include metadata, **not video bytes**. Uninstalling the extension can remove its data; export a catalog backup before uninstalling.

## Per-package files

Chromium packages contain the existing five library runtime files plus popup.html, popup.js, sync-background.js and sync-bridge.js. Firefox and Safari keep the five-file library package. Existing catalog storage keys, extension origin, folder handles and file access code are unchanged. The catalog and IndexedDB source modules are bundled into library.js during the build, so all browser packages share the same tested implementation without extra runtime files.

The GitHub Actions workflow in .github/workflows/media-library-extensions.yml builds the ZIP packages and uploads them to a dedicated prerelease after verification.

## Sync Party and local mirroring
Open a Sync Party using the Marmaladeum toolbar menu, then open the original video page, select the video frame in the same extension, and optionally check Watch inside Marmaladeum. If automatic capture is unavailable, Marmaladeum displays a status message instead of opening a new tab or asking for another capture. Each host and guest must independently authorize their own local capture. The selected tab stays open; video/audio is only rendered locally and never passed to party connections. A protected or unsupported video may be black or unavailable; return to the original site without attempting to bypass protection. Hold Play/Pause, disconnect or leave to end capture. Browser picker requires a user gesture and supports only browser-tab surfaces. Firefox/Safari library functionality is unchanged; sync and mirroring are not certified on those browsers or Minternet. To preserve data in Chromium, replace the installed extension's existing directory in place and reload, do not uninstall or change the extension ID. Store-signed distributions require the original signing identity.

## Existing room integration (0.3.1)
Open Marmaladeum normally. Use the globe button to choose a video, or open an authorized video page and select the Marmaladeum toolbar extension's video player. The app uses its ordinary host room and invitation. A guest uses the existing invitation, then opens and connects the original video tab when browser permission requires it. No separate Sync Party registration or invitation. The old experimental page redirects to the main app. Automatic local capture may still require explicit selection. The local capture never enters the host encoder.

The popup defaults to Watch inside Marmaladeum (the user can uncheck it), and switches back to the existing app tab after an explicit video selection. This does not guarantee capture of protected media. If the connection fails, the app displays its status without a second capture button.

## Minternet toolbar package (0.3.2)
Import Marmaladeum-Minternet.mext from Extensions > Minternet > Import. The updated Minternet browser shows the Marmaladeum icon immediately left of Downloads for an enabled Marmaladeum or legacy Marmalade Library package. Chrome-style actions aren't rendered by older Minternet releases. The native toolbar provides Open Marmaladeum, Media Library, and Watch Together (source handoff with explicit confirmation). WebView2 does not necessarily expose Chromium capture/scripting APIs; the library remains available even if those APIs are missing. Native synchronization and mirroring need independent Windows qualification. Do not remove the old package until its library data has been backed up; Minternet hashes archives into separate installation IDs.

Minternet native toolbar selection now associates the original regular video tab with an existing Marmaladeum tab using a restricted local native bridge. Standard HTML playback state and controls are supported when accessible; cross-origin frames and protected media may be inaccessible. Local display capture still requires the browser's user-controlled picker or supported extension tab capture. No video is retransmitted by this bridge. Updated website and updated Minternet EXE are both required.

Minternet's native toolbar can now use a guarded local HTML media connection when Chromium tab capture is unavailable. Both the Minternet executable and room runtime must be updated. The captured stream is local to the selected device; no room-peer media retransmission, protected-media workaround, or cross-origin permission bypass is attempted. Unsupported sources show a specific error. Original audio is restored when the mirror closes.
