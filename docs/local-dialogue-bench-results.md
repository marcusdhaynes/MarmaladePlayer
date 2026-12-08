# Offline dialogue identity and timing bench (experimental)

This is a calibrated synthetic investigation, not an updater or deployable
subtitle feature. It does not change player runtime, PR #41, or production.
It has not measured real-room performance or field false positives.

## Exact run inputs

- Upstream whisper.cpp v1.9.6 annotated tag
  `00c1630c14fc8fc187aa4c5ae3975d81ac2e6517`, commit
  `96ec4d9823e9d0211944172da35f9f29134af990`, [upstream release](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6).
  Recheck source archive SHA-256
  `4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7`;
  CPU-only `whisper-cli`, CMake release build, `GGML_OPENMP=OFF`.
- [Upstream model repository](https://huggingface.co/ggerganov/whisper.cpp)
  fixed revision `5359861c739e955e79d9a303bcbc70fb988958b1`,
  `ggml-tiny.en-q5_1.bin`, 32,166,155 bytes, official LFS SHA-256
  `c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b`.
  No model or fixture binaries are checked in. English only.
- See local-subtitle-audio-experiment.md for both published Marmaladeum
  WASM/loader SHA-256. The pinned assets are the only decoder used to
  extract the three 8 s mono windows from each generated AAC/MKV file.
  Native FFmpeg FLite makes the word and pure/generated tone/chord fixtures.
  No trained/recorded external samples, user media or raw-audio uploads.

Isolate assets to temporary scratch. Place the pinned runner at
`build/bin/whisper-cli`, model at `ggml-tiny.en-q5_1.bin` and pinned decoder
assets at `ffmpeg-core.loader` and `ffmpeg-core.wasm` under that directory.

```sh
node tests/experiments/generate-synthetic-subtitle-audio.mjs "$scratch"
python3 tests/experiments/verify-local-dialogue-anchors.py "$scratch"
```

## Results

Each 3-window group took 1.24–1.73 s including per-window process/model load,
native cloud CPU with four threads; max child RSS 115,772 KiB (~113 MiB).
These figures exclude obtaining the model/core, setup, and browser render or
stream contention. The earlier single process per group loaded models once
and took ~1.16–1.33 s, with ~115 MiB peak RSS. Not a mobile latency promise.

| Cohort | Identity-plus-onset candidates |
| --- | ---: |
| 3 clean, independently recognized full English phrases | 3/3 |
| Same insertion times, different actual dialogue | 0/3 |
| Non-speech tones | 0/3 |
| Correct isolated short words | 0/3 |
| Wrong isolated short words | 0/3 |
| Early, later and truncated end-boundary cases | 0/3 |
| Matched dialogue over generated louder chord bed | 0/3 |
| Matched dialogue over generated quiet chord bed | 0/3 |
| Correct dialogue preceded by separate confounding tones | 0/3 |

On clean windows the injected packet starts were 0.72, 1.83 and 3.20 s.
Known audible onsets, independently labeled by first sample at roughly
–40 dBFS in the original fixture before AAC/WASM, were 0.936, 2.057 and
3.374 s. Our experimental filter returned 1.00, 2.12 and 3.44 s:
+64, +63 and +66 ms error (median absolute 64 ms, max 66 ms; n=3). Relative
to the file insertion offset these were +280/+290/+240 ms, because synthetic
speech carries leading silence and onset detection requires sustained evidence.
Do not interchange those reference clocks.

Independent ASR segment timestamps were –56 ms, –2.057 s and –3.374 s
relative to audible onsets. A split-on-word `-sow -ml 1 -dtw tiny.en`
display probe on the first set still gave first-word starts at zero; that
does not establish actual DTW token timings and no such timing was used.
Recognized line three sometimes used “7” for “seven”; single-digit English
normalization was bounded and otherwise exact matching applied. The correct
short “purple” was rendered “Virtual”; all short windows abstained.

Identity alone is not onset proof. A naive sustained-energy onset paired with
a correctly recognized sentence picked an earlier prelude tone ~1.5 s early.
The conservative pre-roll/separate-event checks then made that tested cohort
abstain rather than switch to another possible event. Final gate abstained on
24/27 windows, not an estimate of reliability. Thresholds were tightened
after observing those negatives; this suite is calibration evidence, not a
held-out generalization test.

## Before any user-facing preview

Use holdout tests with different natural voices, dialects and permitted
media; music continuous through speech, adjacent beeps, overlaps, repeated
lines, alternate dubbing and cuts; place held-out speech onsets near both
edges and measure against separately annotated audible frames. Exclude
nondistinct script by comparing alternate candidate matches, bar attempts
where content does not confirm the literal words, and require clean anchors
on both sides of any allowed timing boundary. Do not treat VAD, syllable
cadence, or a language/model confidence flag as text provenance or media timing.
Keep no-CDN/no-recognizer requests by default, host local opt-in only, bounded
worker cancellation, no raw audio/transcript ever leaving the worker. Season/
episode/dub identity and guest presentation clocks still need independent
verification. No production timing changes are warranted from this bench.
