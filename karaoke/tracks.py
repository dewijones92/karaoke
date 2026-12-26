"""Turns one speed and key of a song into voice, piano and guide tracks of exactly the same length."""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import pyloudnorm
import soundfile

from karaoke import arrange, piano
from karaoke.chiaki import finish, sing
from karaoke.score import load, variant

RATE = 44100
LOUDNESS = {"vocals": -18.0, "piano": -20.5, "guide": -21.0}
GUIDE_SHARE = 0.5
CEILING = 10 ** (-2 / 20)
PIECE = {"seconds": 20, "overlap": 0.25}


def level(audio, target):
    loudness = pyloudnorm.Meter(RATE).integrated_loudness(audio.T)
    return audio * 10 ** ((target - loudness) / 20)


def together(tracks):
    parts = {name: level(audio, LOUDNESS[name]) for name, audio in tracks.items()}
    voice = parts.get("vocals", np.zeros_like(parts["piano"]))
    loudest = max(
        np.abs(voice + parts["piano"] + GUIDE_SHARE * parts["guide"]).max(),
        np.abs(voice.mean(axis=0) + parts["piano"] + GUIDE_SHARE * parts["guide"].mean(axis=0)).max(),
    )
    trim = min(1.0, CEILING / loudest)
    return {name: (audio * trim).astype("float32") for name, audio in parts.items()}, trim


def mp3(audio, path, rate, title=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    channels = 1 if audio.ndim == 1 else 2
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", str(channels), "-i", "-"]
    if title:
        command += ["-metadata", f"title={title}", "-metadata", "artist=千亞紀 CHiAKi (DiffSinger)・Piano", "-id3v2_version", "3"]
    subprocess.run([*command, "-c:a", "libmp3lame", "-b:a", rate, str(path)], input=audio.T.astype("<f4").tobytes(), check=True)


def spans_of(total):
    """The first and last sample of every piece."""
    step, lap = PIECE["seconds"] * RATE, round(PIECE["overlap"] * RATE)
    return [(max(0, index * step - lap), min(total, (index + 1) * step + lap)) for index in range(-(-total // step))]


def pieces(audio, folder, stem, rate):
    """Short files that overlap a little, so that a phone starts after the first one and never holds the whole song."""
    for index, (start, end) in enumerate(spans_of(audio.shape[-1])):
        mp3(audio[..., start:end], Path(folder) / f"{stem}.{index}.mp3", rate)


def sung(song, name, home, voice, seed):
    speed, key = variant(name)
    dry = Path(voice) / f"{name}.dry.wav"
    if not dry.exists():
        sing(song, speed, key, home, voice, seed)
    wet = Path(voice) / f"{name}.wet.wav"
    if not wet.exists():
        finish(dry, home, wet, song.samples(speed, RATE))
    return soundfile.read(wet, dtype="float32", always_2d=True)[0].T


def make(song, name, home, voice, out, seed=1):
    speed, key = variant(name)
    total = song.samples(speed, RATE)
    tracks = {
        **({"vocals": sung(song, name, home, voice, seed)} if "vocals" in song.stems else {}),
        "piano": piano.render(arrange.backing(song, speed, key), total),
        "guide": piano.render(arrange.guide(song, speed, key), total, wet=0.12),
    }
    lengths = {track: audio.shape[1] for track, audio in tracks.items()}
    if set(lengths.values()) != {total}:
        raise RuntimeError(f"{name}: tracks differ in length: {lengths}, expected {total}")
    tracks, trim = together(tracks)
    out = Path(out)
    folder = out / "audio" / name
    if "vocals" in tracks:
        pieces(tracks["vocals"].mean(axis=0), folder, "vocals", "96k")
    pieces(tracks["piano"], folder, "piano", "160k")
    pieces(tracks["guide"].mean(axis=0), folder, "guide", "80k")
    facts = {"samples": total, "trimDb": round(20 * np.log10(trim), 2), "peaks": {track: round(float(np.abs(audio).max()), 3) for track, audio in tracks.items()}}
    if (speed, key) == ("normal", 0):
        title = song.data["title"]["zh"]
        mixes = {"karaoke": tracks["piano"] + GUIDE_SHARE * tracks["guide"]}
        if "vocals" in tracks:
            mixes["vocals"] = tracks["vocals"] + tracks["piano"]
        for mix, audio in mixes.items():
            loud = level(audio, -15.0)
            loud *= min(1.0, 10 ** (-1 / 20) / np.abs(loud).max())
            facts[f"{mix}MixPeak"] = round(float(np.abs(loud).max()), 3)
            mp3(loud, out / "download" / f"{song.id}-{mix}.mp3", "192k", f"{title}（{'有人聲' if mix == 'vocals' else '伴唱'}）")
            soundfile.write(out / f"{mix}.flac", loud.T, RATE, subtype="PCM_16")
    (out / f"{name}.facts.json").write_text(json.dumps(facts, indent=1), "utf8")
    print(name, json.dumps(facts), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--song", default="moon")
    parser.add_argument("--variant", required=True)
    parser.add_argument("--home", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=1, help="another number is another take of the same song")
    options = parser.parse_args()
    make(load(options.song), options.variant, options.home, options.voice, options.out, options.seed)
