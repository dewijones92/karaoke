"""Sings a song with CHiAKi, the DiffSinger voicebank, through OpenUtau-Chiaki's own command line."""
import json
import subprocess
from pathlib import Path

import numpy as np
import soundfile

from karaoke.score import plain

TICKS = 480
RATE = 44100
PHONEMIZER = "OpenUtau.Core.DiffSinger.DiffSingerChinesePhonemizer"
STEPS = ["--steps", "20", "--steps-variance", "40", "--steps-pitch", "10"]


def project(song, speed, key, singer):
    shift = song.data["voice"]["tonic"] + key
    notes = []
    for line in song.lines:
        for index, syllable in enumerate(line["syllables"]):
            end = song.syllable_end(line, index)
            for order, note in enumerate(syllable["notes"]):
                length = min(note.beat + note.length, end) - note.beat
                entry = {
                    "lyric": "+" if order else plain(syllable["pinyin"]),
                    "tone": note.pitch + shift,
                    "position": round(note.beat * TICKS),
                    "duration": round(length * TICKS),
                }
                if length >= 2.5 and not order:
                    entry["vibrato"] = 1.2
                notes.append(entry)
    tension = song.data["voice"]["tension"]
    curve = []
    for index, bar in enumerate(song.bars):
        curve.append([index * song.beats_per_bar * TICKS, tension[bar["texture"]]])
        curve.append([(index + 1) * song.beats_per_bar * TICKS - 10, tension[bar["texture"]]])
    return {
        "name": f"{song.id}-{speed}-{key}",
        "bpm": song.data["tempo"]["speeds"][speed],
        "time_signature": [song.beats_per_bar, 4],
        "start": notes[0]["position"],
        "singer": str(singer),
        "phonemizer": PHONEMIZER,
        "notes": notes,
        "curves": {"tenc": curve},
    }


def run(tool, *arguments):
    done = subprocess.run([str(tool), *map(str, arguments)], capture_output=True, text=True)
    reply = json.loads(done.stdout) if done.stdout.strip().startswith("{") else {}
    if done.returncode or not reply.get("ok"):
        raise RuntimeError(f"{arguments[0]} failed: {done.stdout[-3000:]} {done.stderr[-3000:]}")
    return reply


def sing(song, speed, key, home, out, seed=1):
    home, out = Path(home).resolve(), Path(out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    tool, singer = home / "OpenUtau.Cli", home / "Singers" / "Chiaki"
    name = f"{speed}{key:+d}"
    score, ustx, raw = out / f"{name}.score.json", out / f"{name}.ustx", out / f"{name}.raw.wav"
    score.write_text(json.dumps(project(song, speed, key, singer), ensure_ascii=False, indent=1), "utf8")
    run(tool, "ustx", score, "--out", ustx)
    reply = run(tool, "render", ustx, "--singer", singer, "--mixdown", "--load-pitch", "untuned", *STEPS, "--seed", seed, "--out", raw)
    if reply["errors"]:
        raise RuntimeError(f"cannot sing: {reply['errors']}")
    audio, rate = soundfile.read(raw, dtype="float32", always_2d=True)
    if rate != RATE:
        raise RuntimeError(f"expected {RATE} samples a second, got {rate}")
    mono, total = audio.mean(axis=1), song.samples(speed, RATE)
    lead = round(song.data["tempo"]["leadSeconds"] * RATE)
    placed = np.zeros(total, "float32")
    size = min(len(mono), total - lead)
    placed[lead : lead + size] = mono[:size]
    soundfile.write(out / f"{name}.dry.wav", placed, RATE, subtype="PCM_24")
    raw.unlink()
    lead_ms = song.data["tempo"]["leadSeconds"] * 1000
    phonemes = [
        {"phoneme": p["phoneme"], "note": p["note"], "start": (p["ms"] + lead_ms) / 1000, "end": (p["end_ms"] + lead_ms) / 1000}
        for part in reply["parts"]
        for p in part["phonemes"]
    ]
    (out / f"{name}.phonemes.json").write_text(json.dumps(phonemes), "utf8")
    print(name, "sung,", len(phonemes), "phonemes, warnings:", reply.get("warnings"), flush=True)
    return out / f"{name}.dry.wav"


def finish(dry, home, out, total):
    wet = Path(out).with_suffix(".mix.wav")
    reply = run(Path(home).resolve() / "OpenUtau.Cli", "mix", Path(dry).resolve(), "--space", "hall", "--preset", "warm", "--out", wet.resolve())
    audio, _ = soundfile.read(wet, dtype="float32", always_2d=True)
    placed = np.zeros((total, 2), "float32")
    size = min(total, len(audio))
    placed[:size] = audio[:size]
    fade = int(0.5 * RATE)
    placed[-fade:] *= np.linspace(1, 0, fade, dtype="float32")[:, None]
    soundfile.write(out, placed, RATE, subtype="PCM_24")
    wet.unlink()
    print("finished", out, reply["summary"], flush=True)
