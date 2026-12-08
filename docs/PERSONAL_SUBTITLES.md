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

## Opt-in provider and cross-browser qualification

The additional `Auto Search Online` guest setting defaults off, is stored per
current Somniel account scope or anonymous device, and never initiates a
startup/provider request by itself. With a video active, after native or
local matches fail and the already identified public IMDb identity, year and
episode are available, it queries only the longstanding configured SubDL
proxy with public ID, language, year, type and episode numbers. No local
filename/title, subtitle text, raw media, user/room ID, cookies, referrer,
or IP/geolocation field is sent. As with ordinary network requests, the
provider necessarily sees the connection's source address. No new IP lookup
or automatic use of a secondary provider was added.

This path verifies the provider response's public ID and title/year before
loading any result. When the existing proxy strips result identity metadata
it safely abstains; manual search still works. Real provider auto-selection
under that deployed proxy has not been demonstrated. Browser fixture routes
instead check default-off/one opt-in request, safe query fields, omitted
referrer and a known synthetic response.

JVM-free Node benchmark times a cached-input, 3,200-cue mapping five times
and logs median CPU time (about 23 ms locally before CI). A 2-second ceiling
catches runaway work in a busy CI runner, not a mobile performance promise.
The automatic path still never uses timing-only cross-language candidates.

Provider consent is recognized for a signed-in namespace only after the
existing session account has been verified, and never reused during account
transition. Consent and remembered auto language are viewer-scoped. An
automatic online result can be superseded by a later usable local/native
track; an explicit selection or Off cannot. Explicit retry resets the
attempt budget for the current viewer, and pending network results are
aborted or rejected after an Off, source, or identity change.
