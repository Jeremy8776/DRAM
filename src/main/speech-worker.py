"""Turns speech into words and stays loaded, so that only the first sentence waits for the model.

One line of JSON in, one line out: {"id", "model", "wav"?, "draft"?} gives {"id", "text"} or {"id", "error"}.
Without "wav" it only loads the model. "wav" is base64 of 16 kHz mono 16 bit. The end of stdin ends the process.
"""
import sys

# `python -c` looks in the current folder first, where a file called whisper.py could be anybody's.
sys.path[:] = [folder for folder in sys.path if folder]

import base64
import io
import json
import re
import wave

answers = sys.stdout
sys.stdout = sys.stderr  # Whisper prints, and a stray line would break the answers.

RATE = 16000
# Above this, Whisper itself thinks that nobody spoke. Its words for a click or for silence are made up.
NOBODY = 0.6


def samples_of(data):
    import numpy
    with wave.open(io.BytesIO(data)) as sound:
        if (sound.getframerate(), sound.getnchannels(), sound.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("The recording is not 16 kHz mono.")
        return numpy.frombuffer(sound.readframes(sound.getnframes()), numpy.int16).astype(numpy.float32) / 32768


def words_of(model, samples, draft):
    heard = model.transcribe(
        samples, fp16=model.device.type == "cuda", condition_on_previous_text=False, verbose=None,
        # A draft is only looked at, so one quick guess is enough.
        **({"temperature": 0} if draft else {"beam_size": 5, "best_of": 5}))
    text = "".join(part["text"] for part in heard["segments"] if part["no_speech_prob"] <= NOBODY).strip()
    return text if re.search(r"\w", text) else ""


def main():
    import numpy
    import whisper
    name, model = None, None
    for line in sys.stdin:
        asked = json.loads(line)
        answer = {"id": asked["id"]}
        try:
            if asked["model"] != name:
                name, model = None, None
                model = whisper.load_model(asked["model"])
                # The first sentence through a fresh model is several times slower than the next.
                words_of(model, numpy.zeros(RATE, numpy.float32), True)
                name = asked["model"]
            answer["text"] = words_of(model, samples_of(base64.b64decode(asked["wav"])), asked.get("draft")) if asked.get("wav") else ""
        except Exception as error:
            answer["error"] = f"{type(error).__name__}: {error}"
        answers.write(json.dumps(answer) + "\n")
        answers.flush()


main()
