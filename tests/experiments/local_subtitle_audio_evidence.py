"""Synthetic host-local negative-control experiment; never used by the player.

Run python3 tests/experiments/local_subtitle_audio_evidence.py with an FFmpeg
build providing flite and silencedetect. No files, network, actual media, or ASR.
This tests what a timing-only detector can infer, not the vendored browser WASM.
"""
import re
import subprocess
import time

RATE = 16000
POSITIONS = [2.25, 4.35, 7.75]
CUE_STARTS = [1.00, 3.05, 6.35]


def ffmpeg(*args, audio=None):
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", *args],
        input=audio, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        check=True, timeout=10,
    )


def synth(source):
    return ffmpeg(
        "-v", "error", "-f", "lavfi", "-i", source, "-t", "0.70",
        "-ar", str(RATE), "-ac", "1", "-f", "s16le", "pipe:1",
    ).stdout


def detect(clips):
    audio = bytearray(10 * RATE * 2)
    for position, clip in zip(POSITIONS, clips):
        start = round(position * RATE) * 2
        audio[start:start + len(clip)] = clip
    output = ffmpeg(
        "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0",
        "-af", "silencedetect=noise=-38dB:d=0.22", "-f", "null", "-",
        audio=audio,
    ).stderr
    return [float(x) for x in re.findall(rb"silence_end: ([\d.]+)", output)
            if float(x) < 9]


def suggest(cues, activity):
    # Deliberately plausible timing-only acceptance, NOT suitable for use.
    offsets = [actual - cue for actual, cue in zip(activity, cues)]
    return len(activity) == len(cues) and max(offsets)-min(offsets) < 0.20


def main():
    start = time.monotonic()
    right = detect([synth(f"flite=text={word}:voice=slt")
                    for word in ("purple", "silver", "seven")])
    wrong = detect([synth(f"flite=text={word}:voice=slt")
                    for word in ("person", "sister", "heaven")])
    # Same pause schedule, but no speech; a pure tone is intentional so this
    # control proves the detector reports energy rather than speaking.
    tone = detect([synth("sine=f=440:r=16000:d=0.60")] * 3)
    for label, events in (("correct dialogue", right), ("wrong dialogue", wrong),
                          ("non-speech tones", tone)):
        print(f"{label}: {events}; accepted by timing-only: "
              f"{suggest(CUE_STARTS, events)}")
    assert all(suggest(CUE_STARTS, events) for events in (right, wrong, tone))
    assert max(abs(a-b) for a, b in zip(right, wrong)) < 0.050
    print(f"Signal insufficient: leave original cues unchanged. "
          f"All synthetic probes: {time.monotonic()-start:.3f}s.")


if __name__ == "__main__":
    main()
