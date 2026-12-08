# Personal subtitle automation qualification

Isolation branch based on upstream c5e0eadbcfa351bec2756c752d66c60b139cad42. No changes to peer signaling,
broadcast, media decoding, or production hosting. This initial pass:

- Selects bounded native text or supported local Matroska tracks for guests,
  ranked by remembered local language, existing portable Somniel preference,
  then ordered browser locales. Forced tracks are excluded. An explicit Off
  or selected subtitle is personal and stored separately from playback state.
  A guest can return to auto with Auto Language. No geo service is called.
- Matches unique dialogue strings from a same-language trusted native text
  reference. Fits robust bounded local segments, omits unsupported edit gaps
  only when the overall fit is credible, and leaves the source unchanged under
  ambiguity. User timing takes priority when a saved manual adjustment exists.
  Reference cue reads are cached per native track/media, never transmitted.
- Resolves the content mapping once per parsed/picked subtitle, not every frame.
  Locally decoded frames use their presented media timestamp when the browser
  exposes it. Live remote streams keep the existing playback correction;
  browser frame mediaTime alone does not prove a projected host-media epoch.
- Existing explicit upload/search paths and saved local selections remain.
  Automatic external discovery, network geolocation, distinct-language
  semantic alignment, source-audio or video analysis, and an exact shared
  live RTP frame-to-host content timebase are not claimed in this pass.

Run `node --test tests/subtitle-intelligence.test.mjs`. The branch-only
qualification additionally opens one real host and two separate guest
browser contexts, joins through isolated PeerJS/WebRTC, checks two locale
choices and host independence, retimes an uploaded fixture against trusted
synthetic media text cues, and checks explicit Off after a rejoin.

Refinement: Matroska's forced/default subtitle flags are read from the
[container spec](https://www.matroska.org/technical/elements.html). A
same-language native/MKV reference selected once for the media can be reused
by a later text upload, even if Chromium did not list the embedded track.
Browser qualification also checks a paused authoritative host seek and the
real archive upload path.

The not-wired cue-envelope experiment and negative fixtures measure whether
irregular timing alone might propose a cross-language match. Dialogue with
an identical/similar envelope is not identifiable from timing alone. The
automatic path deliberately never uses this method and will not overwrite
unmatched dialogue. The current WebAudio analyser is optional output RMS
normalization, not a safe speech/VAD detector; do not claim ASR or audio
matching from it or call an external provider.
