"""Plays timed notes with the Salamander piano samples (Alexander Holm, CC BY 3.0) into an exact number of samples."""
import re
from functools import lru_cache

import numpy as np
import soundfile
from scipy.signal import fftconvolve, resample_poly

from karaoke.score import ROOT

RATE = 44100
SAMPLES = ROOT / "assets" / "piano"
LAYERS = ("p", "mf", "f")


@lru_cache(maxsize=None)
def recorded_pitches():
    return sorted({int(re.match(r"\d+", f.name)[0]) for f in SAMPLES.glob("*-mf.ogg")})


@lru_cache(maxsize=None)
def recording(pitch, layer):
    audio, rate = soundfile.read(SAMPLES / f"{pitch}-{layer}.ogg", dtype="float32", always_2d=True)
    if rate != RATE:
        audio = resample_poly(audio, RATE, rate, axis=0).astype("float32")
    if audio.shape[1] == 1:
        audio = np.repeat(audio, 2, axis=1)
    return audio.T


@lru_cache(maxsize=None)
def string(pitch, layer):
    nearest = min(recorded_pitches(), key=lambda p: abs(p - pitch))
    audio = recording(nearest, layer)
    at = np.arange(0, audio.shape[1] - 1, 2 ** ((pitch - nearest) / 12))
    grid = np.arange(audio.shape[1])
    return np.stack([np.interp(at, grid, side) for side in audio]).astype("float32")


@lru_cache(maxsize=None)
def level(pitch, layer):
    return 10 * np.log10(np.mean(string(pitch, layer)[:, : RATE // 2] ** 2) + 1e-12)


@lru_cache(maxsize=None)
def target_level(pitch):
    return float(np.mean([level(p, "mf") for p in range(max(21, pitch - 4), min(108, pitch + 4) + 1)]))


def tidy(events):
    out = []
    for event in sorted(([*e] for e in events), key=lambda e: (e[2], e[0])):
        if out and out[-1][2] == event[2]:
            before = out[-1]
            if event[0] - before[0] < 0.045:
                before[1], before[3] = max(before[1], event[1]), max(before[3], event[3])
                continue
            if before[1] > event[0] - 0.01:
                event[1] = max(event[1], min(before[1], event[0] + 3))
                before[1] = event[0] + 0.02
        out.append(event)
    return sorted(out)


def room(seed):
    rng, size = np.random.default_rng(seed), int(2.2 * RATE)
    time, frequency = np.arange(size) / RATE, np.fft.rfftfreq(size, 1 / RATE)
    noise = np.fft.rfft(rng.normal(size=size))
    low = np.fft.irfft(noise * ((frequency > 120) & (frequency < 1800)), size) * np.exp(-time / 0.6)
    high = np.fft.irfft(noise * ((frequency >= 1800) & (frequency < 6500)), size) * np.exp(-time / 0.24) * 0.6
    tail = low + high
    tail[: int(0.018 * RATE)] = 0
    return tail / np.sqrt(np.sum(tail**2))


def render(events, total, wet=0.2):
    out = np.zeros((2, total), "float32")
    for start, end, pitch, velocity in tidy(events):
        if not 21 <= pitch <= 108:
            raise ValueError(f"no piano key {pitch}")
        velocity = float(np.clip(velocity if velocity <= 85 else 85 + (velocity - 85) * 0.5, 14, 120))
        layer = LAYERS[0] if velocity < 56 else LAYERS[1] if velocity < 96 else LAYERS[2]
        sound, first = string(pitch, layer), max(0, int(start * RATE))
        release = 0.5 if end - start > 0.4 else 0.28
        size = min(sound.shape[1], int((end - start + release) * RATE), total - first)
        if size <= 0:
            continue
        envelope = np.full(size, 10 ** ((target_level(pitch) - level(pitch, layer)) / 20) * (velocity / 80) ** 1.7, "float32")
        fade = min(size, int(release * RATE))
        envelope[size - fade :] *= np.linspace(1, 0, fade, dtype="float32") ** 2
        pan = float(np.clip((pitch - 60) / 60, -0.35, 0.35))
        out[0, first : first + size] += sound[0, :size] * envelope * (1 - pan * 0.5)
        out[1, first : first + size] += sound[1, :size] * envelope * (1 + pan * 0.5)
    for side, seed in enumerate((5, 6)):
        out[side] += wet * fftconvolve(out[side], room(seed))[:total].astype("float32")
    closing = int(1.2 * RATE)
    out[:, -closing:] *= np.linspace(1, 0, closing, dtype="float32") ** 2
    return out
