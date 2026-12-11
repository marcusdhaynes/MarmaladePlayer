# Evidence-first subtitle synchronization

## Findings
- FFsubsync: https://ffsubsync.readthedocs.io/en/latest/how_it_works.html — speech occupancy correlation, global shift and frame-rate candidates; not a solution for arbitrary scene edits.
- ALASS: https://github.com/kaegi/alass — regularized interval alignment with splits.
- Silero VAD: https://github.com/snakers4/silero-vad — speech detection, not words; ONNX v5 requires recurrent state and the 64-sample context.
- WhisperX: https://arxiv.org/abs/2303.00747 — sampled ASR/phoneme anchors for ambiguous or mismatched releases; not yet integrated.
- WebRTC video presentation metadata: https://wicg.github.io/video-rvfc/ — receiver frame timing belongs to a separate rendering clock.

## Architecture
1. Exact movie fingerprint and audio track identity. Prefer embedded or verified release subtitle tracks.
2. Keep original cue content and durations immutable. Measure speech or obtain a reference from this exact movie. Separate reference language from display language.
3. Estimate a single offset using independent calibration and holdout speech windows. Reject ambiguous, contradictory or non-improving fits. A confidently demonstrated global correction may exceed a small per-cue adjustment; no speculative offset.
4. Next stage: test frame-rate ratios and regularized piecewise mappings, requiring independent evidence on each side of a cut. Use sampled multilingual ASR and word anchors to resolve ambiguous matches. Do not use lip reading as a primary timing signal.
5. Render against the actually presented frame's movie position. Do not mix transport latency into the cue fit.

## Implementation status
Reference-track correlation and frame-clock mapping are integrated on this draft branch. The experimental speech worker samples audio from a local movie via the existing FFmpeg WASM decoder and runs pinned Silero VAD/ONNX WASM on the device. It is deliberately isolated and not enabled in normal playback until it is validated using actual speech fixtures and bounded-resource tests. No audio is uploaded; no microphone access is requested. It rejects ambiguous multiple audio tracks and short or insufficiently sampled movies. The worker's speech coverage is explicit; missing regions must never be interpreted as silence.

No claim of real-dialogue correctness, production readiness, frame-rate correction, ASR or lip alignment is made before those tests and integrations exist.