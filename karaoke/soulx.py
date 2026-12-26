"""Sings lines with SoulX-Singer in score mode on a CPU, from a CHiAKi-sung sample as the voice."""
import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import soundfile

from karaoke.score import load, plain, tone

RATE = 24000
PAD = 0.5


def reading(syllable):
    return f"zh_{plain(syllable['pinyin']).replace('v', 'u:')}{tone(syllable['pinyin'])}"


def items(song, lines, speed, shift, start):
    clock, out, at = song.clock(speed), [], start
    for line in lines:
        for index, syllable in enumerate(line["syllables"]):
            end = song.syllable_end(line, index)
            for order, note in enumerate(syllable["notes"]):
                begins, ends = clock(note.beat), clock(min(note.beat + note.length, end))
                if begins - at > 0.02:
                    out.append(("<SP>", "<SP>", begins - at, 0, 1))
                out.append((syllable["char"], reading(syllable), ends - begins, note.pitch + shift, 3 if order else 2))
                at = ends
    return out, at


def metadata(song, lines, speed, key, name):
    clock = song.clock(speed)
    start = clock(lines[0]["syllables"][0]["notes"][0].beat) - PAD
    rows, at = items(song, lines, speed, song.data["voice"]["tonic"] + key, start)
    rows.append(("<SP>", "<SP>", PAD, 0, 1))
    seconds = at + PAD - start
    return start, {
        "index": name,
        "language": "Mandarin",
        "time": [0, round(seconds * 1000)],
        "duration": " ".join(f"{r[2]:.4f}" for r in rows),
        "text": " ".join(r[0] for r in rows),
        "phoneme": " ".join(r[1] for r in rows),
        "note_pitch": " ".join(str(r[3]) for r in rows),
        "note_type": " ".join(str(r[4]) for r in rows),
    }


def sing(arguments):
    import torch
    from soulxsinger.models.soulxsinger import SoulXSinger
    from soulxsinger.utils.data_processor import DataProcessor
    from soulxsinger.utils.file_utils import load_config

    song = load(arguments.song)
    out = Path(arguments.out)
    out.mkdir(parents=True, exist_ok=True)
    source = Path(arguments.source)
    config = load_config(str(source / "soulxsinger/config/soulxsinger.yaml"))
    torch.manual_seed(arguments.seed)

    first, last = map(int, arguments.voice_lines.split("-"))
    voice_start, voice_meta = metadata(song, song.lines[first:last], "normal", 0, "voice")
    dry, rate = soundfile.read(arguments.voice, dtype="float32")
    from scipy.signal import resample_poly

    cut = dry[round(voice_start * rate) : round((voice_start + voice_meta["time"][1] / 1000) * rate)]
    sample = resample_poly(cut, RATE // 300, rate // 300).astype("float32")
    soundfile.write(out / "voice.wav", sample / np.abs(sample).max() * 0.7, RATE)

    began = time.time()
    model = SoulXSinger(config)
    model.load_state_dict(torch.load(arguments.weights, weights_only=True, map_location="cpu")["state_dict"], strict=True)
    model.eval()
    print(f"weights loaded in {time.time() - began:.0f} s, {torch.get_num_threads()} threads", flush=True)
    processor = DataProcessor(config.audio.hop_size, RATE, str(source / "soulxsinger/utils/phoneme/phone_set.json"), "cpu")
    voice = processor.process(voice_meta, str(out / "voice.wav"))

    report = []
    for group in arguments.lines.split(","):
        first, last = map(int, group.split("-"))
        start, meta = metadata(song, song.lines[first:last], arguments.speed, arguments.key, group)
        seconds, began = meta["time"][1] / 1000, time.time()
        target = processor.process(meta, None)
        with torch.no_grad():
            audio = model.infer({"prompt": voice, "target": target}, n_steps=arguments.steps, cfg=config.infer.cfg, control="score")
        name = f"{arguments.speed}{arguments.key:+d}.{group}.s{arguments.seed}"
        soundfile.write(out / f"{name}.wav", audio.squeeze().numpy(), RATE)
        took = time.time() - began
        report.append({"file": f"{name}.wav", "start": start, "seconds": seconds, "took": took, "lines": [first, last], "speed": arguments.speed, "key": arguments.key})
        print(f"lines {group}: {seconds:.1f} s of singing took {took:.0f} s", flush=True)
        (out / f"{arguments.speed}{arguments.key:+d}.{arguments.lines.replace(',', '_')}.json").write_text(json.dumps(report), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--song", default="moon")
    parser.add_argument("--source", required=True)
    parser.add_argument("--weights", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--voice-lines", default="5-7")
    parser.add_argument("--lines", required=True)
    parser.add_argument("--speed", default="normal")
    parser.add_argument("--key", type=int, default=0)
    parser.add_argument("--steps", type=int, default=32)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--out", required=True)
    options = parser.parse_args()
    sys.path.insert(0, options.source)
    sing(options)
