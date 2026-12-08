# Host-local dialogue evidence experiment (not shipped)

This work does not change the player, PR #41, CI, or production. It investigates
timing without a subtitle reference, for permissioned finite files on the host.

## Evidence

- Run `python3 tests/experiments/local_subtitle_audio_evidence.py` for the
  synthetic no-network experiment. Correct dialogue and wrong dialogue were
  within 23 ms on all activity starts, and isolated non-speech tones also
  satisfied the same 200 ms consistency gate. Energy/pause agreement cannot
  authorize retiming. A speech classifier could reject tones, but still would
  not identify the words. Forced subtitle-text alignment alone can also be
  deceptively confident when it is not compared against independently decoded
  dialogue or distractors.
- The live site serves a 32,232,419-byte FFmpeg core (WASM SHA-256
  `9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7`,
  JS SHA-256 `67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3`).
  Running this core in cloud Node with locally generated samples listed
  silencedetect and astats, but no speech recognition/whisper or VAD filter.
  Its AAC silence probe found the expected delayed speech boundary. In another
  run, three 2-second windows taken from two synthetic AAC tracks in MKV
  (stream 0 at 0 s, stream 1 at 0 s and 3 s) each produced exactly 64,000 bytes
  of private 16-bit 16 kHz mono PCM. Core init ~82 ms; all three short decodes
  ~31 ms, excluding network and inference. A later call in that same instance
  did not log the silence events; do not infer safe reuse from exit code zero.
  No real-time room, browser heap, playback contention, large-file seek, or
  mobile budget is qualified by that local probe.
- Current `makeRemuxer` is used for ordinary media compatibility, exposing
  encoded fragments/metadata to the app. `mkv-transcode-worker.js` supplies a
  usable `WORKERFS` local File pattern and calls the FFmpeg core directly;
  its released protocol exposes encoded audio/video clips, not audio samples.
  Do not change it or use the playing audio graph for speculative scanning.

## Scoped next candidate

1. Use an isolated opt-in worker for finite host-selected local File only.
   Mount the File without reading it wholesale; check file and exact chosen
   audio stream generation, use liveness abort and seek with baseline PTS
   offset. Select 3 separate 8 s windows (24 s total) of distinct phrases;
   never scan the whole film. Separate cache key per file/media version,
   chosen audio stream, and model build; cache anonymous timing anchors in
   memory only. Stale or failed work leaves original timing. No cast/remote
   URL, microphone, stream transport, account identifiers, or guest analysis.
2. Decode only PCM under strict window/cap checks. Limit a trial to 24 s at
   16 kHz mono (~768 KiB PCM) and run a single background job. Discard buffers
   on completion/cancellation; no persistent samples or transcripts. Enforce
   an outer worker watchdog and terminate on switch, low memory, slow device,
   stream load change or user cancel. No startup/guest/model requests. Use
   explicit, checksum-pinned and provenance-reviewed opt-in assets; don't
   request them on metered/unknown constrained connections. Only inspect timing
   and confidence outside the worker. No claim that local execution avoids
   IP visibility when fetching optional static assets.
3. Independently transcribe each window before looking at subtitle candidate
   words. A scoped trial can use same-language `whisper.cpp` only, with
   backend assets nested under an opt-in capability; upstream quotes 75 MiB
   unquantized tiny weights and ~273 MB runtime memory, so it is not a
   universal browser or low-memory/mobile solution. Pin actual binary and
   model revision, full SHA-256 and license in a release manifest before any
   download integration. Quantization is not assumed to meet accuracy or
   budgets. Measure actual first load, warmed CPU/memory and frame drops on
   target host devices; skip active-room use unless a separate integrated
   host/guest test proves no impact. Source:
   https://github.com/ggml-org/whisper.cpp/blob/master/README.md
4. Match same-language independently recognized text against target cues
   using #41's existing vetted monotonic anchor gate. Require distributed
   unambiguous phrases, also test runners-up and explicit negative windows;
   reject repeated lines, noisy/music-only clips, hallucinations, different
   dialogue with matching cadence, conflicting dub, drift, mismatched edition
   and one-window coincidences. Fit across a discontinuity only when there
   is independent evidence on either side; otherwise keep original cues in
   unobserved spans. First present a local manual preview, not automatic
   replacement. Only timeline offsets and aggregate scores can leave the
   worker, and nothing new needs to be sent to guests or backend.
5. Qualify a distinct experimental build with synthetic and licensed
   same/different voices, noise/music, audio tracks and cuts, multi-language
   and deliberate repeated-phrase negatives, an actual separate host and two
   guests, pause/seek/abort and visual sync regressions. Promote nothing until
   both word identity and budget gates are established. Translation, phonetic
   alignment and lip reading are not supported by this investigation.
