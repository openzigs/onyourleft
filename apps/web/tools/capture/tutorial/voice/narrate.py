# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Reads a tutorial's lines aloud into files -- #5009, epic #5008.

    echo '{"model": "<dir>", "out": "<dir>", "lines": ["Hello."]}' | <venv>/bin/python narrate.py

One mono 16-bit 24 kHz WAV a line, `000.wav` on, and on standard output
`{"files": ["000.wav"]}`. Nothing is played. `../narration.ts` runs it, and
`docs/demo-video.md` says how to make the environment it runs in.

The voice is the demo film's: Kokoro v1.0 through kokoro-onnx, British English,
60 % `bf_emma` and 40 % `bf_isabella`. The delivery is the livelier one chosen
for that film, made in two readings of each line:

1. the plain voice, which says how long every sound lasts;
2. the same line, every sound that long, in a voice with some of `af_bella` in
   its colour and most of her in its tune.

So it has the first reading's pace and the second's melody. The second reading
needs the model to take the sounds' lengths rather than work them out, which it
does not offer: the step that works them out is unplugged in a copy in memory.
The model's file is only ever read.
"""

from __future__ import annotations

import hashlib
import importlib.metadata
import json
import sys
import wave
from pathlib import Path

# What the voice was chosen with. Another version may say a line another way,
# so a tutorial made again next year would not sound like the ones beside it.
PACKAGES = {"kokoro-onnx": "0.6.1", "onnxruntime": "1.32.0", "numpy": "2.5.5"}
MODEL = "kokoro-v1.0.onnx"
VOICES = "voices-v1.0.bin"
FILES = {
    MODEL: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    VOICES: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}

RATE = 24_000
SPEED = 0.97
LANGUAGE = "en-gb"
# The output of the model's own length step, and what it is called once unplugged.
LENGTHS = b"/encoder/Clip_output_0"
UNPLUGGED = b"/encoder/Clip_outpuX_0"
# Where a style splits: its first half colours the sound, its second the tune.
TUNE_FROM = 128


def problems(model: Path) -> list[str]:
    """Why this environment is not the voice's, a sentence each."""
    found = []
    for name, wanted in PACKAGES.items():
        try:
            has = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            has = "none"
        if has != wanted:
            found.append(f"{name} is {wanted}, not {has}")
    for name, wanted in FILES.items():
        path = model / name
        if not path.is_file():
            found.append(f"{name} is not in the voice's model directory")
        elif hashlib.sha256(path.read_bytes()).hexdigest() != wanted:
            found.append(f"{name} is not the file the voice was chosen with")
    return found


def number(value: int) -> bytes:
    """A protobuf variable-length number."""
    out = b""
    while True:
        low = value & 0x7F
        value >>= 7
        out += bytes([low | (0x80 if value else 0)])
        if not value:
            return out


def field(key: int, body: bytes) -> bytes:
    """A protobuf field of bytes. Appended to a message, it is merged into it."""
    return bytes([key << 3 | 2]) + number(len(body)) + body


class Voice:
    """The film's voice, over the two copies of the model."""

    def __init__(self, model: Path) -> None:
        import numpy as np
        import onnxruntime
        from kokoro_onnx import Kokoro
        from kokoro_onnx.trim import trim

        self.np = np
        self.trim = trim
        source = (model / MODEL).read_bytes()
        # An ONNX file is a message whose field 7 is the graph, and the graph's
        # fields 11 and 12 its inputs and outputs: the first copy also gives
        # the lengths, the second takes them.
        self.plain = onnxruntime.InferenceSession(
            source + field(7, field(12, field(1, LENGTHS)))
        )
        output = field(2, LENGTHS)
        if source.count(output) != 1:
            raise SystemExit("narrate: the model's length step is not where it was")
        floats = field(1, bytes([1 << 3, 1]))
        self.held = onnxruntime.InferenceSession(
            source.replace(output, field(2, UNPLUGGED))
            + field(7, field(11, field(1, LENGTHS) + field(2, floats)))
        )
        self.kokoro = Kokoro(str(model / MODEL), str(model / VOICES))
        style = self.kokoro.get_voice_style
        bella = style("af_bella")
        self.calm = (0.6 * style("bf_emma") + 0.4 * style("bf_isabella")).astype(np.float32)
        lively = (0.7 * self.calm + 0.3 * bella).astype(np.float32)
        lively[..., TUNE_FROM:] = (0.1 * self.calm + 0.9 * bella)[..., TUNE_FROM:]
        self.lively = lively

    def say(self, line: str):
        """`line`, as samples from -1 to 1."""
        np = self.np
        tokenizer = self.kokoro.tokenizer
        tokens = tokenizer.tokenize(tokenizer.phonemize(line, LANGUAGE))
        if not tokens:
            raise SystemExit(f"narrate: there is nothing to say in {line!r}")

        def style(voice):
            return np.asarray(voice[min(len(tokens), len(voice)) - 1], np.float32).reshape(1, -1)

        asked = {
            "tokens": np.array([[0, *tokens, 0]], np.int64),
            "speed": np.array([SPEED], np.float32),
        }
        calm, lengths = self.plain.run(
            ["audio", LENGTHS.decode()], {**asked, "style": style(self.calm)}
        )
        given = {**asked, "style": style(self.lively), LENGTHS.decode(): lengths.astype(np.float32)}
        takes = {each.name for each in self.held.get_inputs()}
        lively = self.held.run(["audio"], {k: v for k, v in given.items() if k in takes})[0].ravel()
        calm = calm.ravel()
        if len(calm) != len(lively):
            raise SystemExit(f"narrate: the two readings of {line!r} are not one length")
        kept, (start, end) = self.trim(calm)
        lively = lively[start:end]
        # As loud as the plain reading, so no line stands out.
        return lively * np.sqrt((kept**2).mean() / (lively**2).mean())


def main() -> None:
    asked = json.load(sys.stdin)
    model = Path(asked["model"])
    found = problems(model)
    if found:
        raise SystemExit("narrate: " + "; ".join(found))
    out = Path(asked["out"])
    voice = Voice(model)
    files = []
    for index, line in enumerate(asked["lines"]):
        samples = voice.say(line)
        whole = voice.np.clip(voice.np.round(samples * 32767), -32768, 32767).astype("<i2")
        name = f"{index:03d}.wav"
        with wave.open(str(out / name), "wb") as file:
            file.setnchannels(1)
            file.setsampwidth(2)
            file.setframerate(RATE)
            file.writeframes(whole.tobytes())
        files.append(name)
    json.dump({"files": files}, sys.stdout)


if __name__ == "__main__":
    main()
