# Marmaladeum iOS/iPadOS SUR container
Bundle id `app.marmaladeplayer.mobile` (same identity as the Capacitor app).
WKWebView serving the bundled uniform interface at sur://localhost; SUR
contentOnly=true (Apple 2.5.2 — no downloaded interface/logic code until a
review strategy is approved). Unsigned CI build only; TestFlight/App Store
need Apple $99/yr + signing.
Bridges: WebKit Picture-in-Picture (allowsPictureInPictureMediaPlayback +
bridge webkitSetPresentationMode/requestPictureInPicture), background audio
(UIBackgroundModes audio + AVAudioSession playback), Now Playing + remote
commands (MPNowPlayingInfoCenter/MPRemoteCommandCenter from bridge playback
reports), marmaladeplayer://join/CODE URL scheme -> ?room=CODE, share sheet,
camera/mic/photo usage strings from the Capacitor shell.
Gaps: verified universal links need associated-domains entitlement + AASA on
marmaladeum.com (web untouched here); persistent local-library folders are
not bridged (extension/Minternet add-on); host-capture WebRTC in WKWebView
needs a real-device test.
