"""Measures a sung track, because nobody on the building side can hear it."""
import argparse
import json
from pathlib import Path

import numpy as np
import soundfile

from karaoke.score import load, plain, variant


def pitch_track(audio, rate):
    import parselmouth

    sound = parselmouth.Sound(audio.astype("float64"), rate)
    track = sound.to_pitch_ac(time_step=0.005, pitch_floor=110, pitch_ceiling=900, voicing_threshold=0.4)
    return track.xs(), track.selected_array["frequency"]


def pitches(song, audio, rate, speed, key, window):
    times, hertz = pitch_track(audio, rate)
    clock, rows = song.clock(speed), []
    for number, line in enumerate(song.lines):
        for index, syllable in enumerate(line["syllables"]):
            for note in syllable["notes"]:
                start, end = clock(note.beat), clock(min(note.beat + note.length, song.syllable_end(line, index)))
                if window and not (window[0] <= start and end <= window[1]):
                    continue
                inside = (times > start + min(0.12, (end - start) * 0.35)) & (times < end - 0.05)
                voiced = hertz[inside & (hertz > 0)]
                want = note.pitch + song.data["voice"]["tonic"] + key
                share = len(voiced) / max(1, inside.sum())
                cents = float(np.median(1200 * np.log2(voiced / 440) + 6900 - want * 100)) if len(voiced) > 3 else None
                rows.append({"line": number, "char": syllable["char"], "at": round(start, 2), "want": want, "cents": None if cents is None else round(cents), "voiced": round(share, 2)})
    return rows


def envelope(audio, rate, step=0.005):
    size = int(rate * step)
    frames = audio[: len(audio) // size * size].reshape(-1, size)
    return 20 * np.log10(np.sqrt((frames**2).mean(axis=1)) + 1e-7)


def onsets(song, audio, rate, speed, window):
    """Where the voice comes in after a breath, against the beat it should land on."""
    loud, clock, out, previous = envelope(audio, rate), song.clock(speed), [], -9
    peak = np.percentile(loud[loud > -60], 90) if (loud > -60).any() else 0
    for number, line in enumerate(song.lines):
        start = clock(line["syllables"][0]["notes"][0].beat)
        if start - previous > 0.1 and (not window or window[0] <= start <= window[1]):
            low, high = int((start - 0.35) / 0.005), int((start + 0.45) / 0.005)
            above = np.nonzero(loud[max(0, low) : high] > peak - 18)[0]
            out.append({"line": number, "at": round(start, 2), "late": None if not len(above) else round(max(0, low) * 0.005 + above[0] * 0.005 - start, 3)})
        previous = clock(line["release"])
    return out


def words(audio, rate, model_name):
    from faster_whisper import WhisperModel
    from scipy.signal import resample_poly

    mono = resample_poly(audio, 160, rate // 100).astype("float32")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(mono, language="zh", beam_size=5, condition_on_previous_text=False, vad_filter=False)
    return [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text} for s in segments]


def distance(want, got):
    row = list(range(len(got) + 1))
    for i, a in enumerate(want, 1):
        before, row[0] = row[0], i
        for j, b in enumerate(got, 1):
            before, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, before + (a != b))
    return row[-1]


def syllables(text):
    from pypinyin import lazy_pinyin

    return [p for p in lazy_pinyin("".join(c for c in text if "\u4e00" <= c <= "\u9fff"), v_to_u=False)]


def summary(song, audio, rate, speed, key, window=None, recogniser=None):
    rows = pitches(song, audio, rate, speed, key, window)
    known = np.array([r["cents"] for r in rows if r["cents"] is not None])
    close = known[np.abs(known) < 600]
    starts = onsets(song, audio, rate, speed, window)
    late = np.array([s["late"] for s in starts if s["late"] is not None])
    clock, loud = song.clock(speed), envelope(audio, rate)
    result = {
        "notes": len(rows),
        "notesWithoutPitch": sum(r["cents"] is None for r in rows),
        "medianAbsoluteCents": float(np.median(np.abs(known))) if len(known) else None,
        "p90AbsoluteCents": float(np.percentile(np.abs(known), 90)) if len(known) else None,
        "within50Cents": float(np.mean(np.abs(known) <= 50)) if len(known) else None,
        "octaveErrors": int(np.sum(np.abs(np.abs(known) - 1200) < 150)),
        "wrongNotes": int(np.sum(np.abs(known) > 80)),
        "bias": float(np.median(close)) if len(close) else None,
        "entries": len(starts),
        "medianEntryMs": float(np.median(late) * 1000) if len(late) else None,
        "worstEntryMs": float(late[np.argmax(np.abs(late))] * 1000) if len(late) else None,
        "peak": float(np.abs(audio).max()),
        "clippedSamples": int(np.sum(np.abs(audio) >= 0.999)),
        "worst": sorted((r for r in rows if r["cents"] is None or abs(r["cents"]) > 60), key=lambda r: -abs(r["cents"] or 9999))[:25],
        "entriesDetail": starts,
    }
    if not window:
        gaps, previous = [], 0.0
        for line in song.lines:
            start = clock(line["syllables"][0]["notes"][0].beat)
            if start - previous > 3:
                gaps.append((previous + 1.0, start - 0.5))
            previous = clock(line["release"])
        gaps.append((previous + 1.0, song.seconds(speed) - 0.1))
        result["silentBars"] = [{"from": round(a, 1), "to": round(b, 1), "loudestDb": round(float(loud[int(a / 0.005) : int(b / 0.005)].max()), 1)} for a, b in gaps]
    if recogniser:
        heard = words(audio, rate, recogniser)
        text = "".join(h["text"] for h in heard)
        lines = [l for l in song.lines if not window or window[0] <= clock(l["syllables"][0]["notes"][0].beat) <= window[1]]
        want = [plain(s["pinyin"]) for l in lines for s in l["syllables"]]
        got = syllables(text)
        result["recogniser"] = recogniser
        result["heard"] = heard
        result["syllableErrorRate"] = distance(want, got) / len(want)
    return result


def faults(result):
    """What would make a line be sung again. The limits are wide enough for vibrato and a natural scoop."""
    notes = result["notes"]
    checks = {
        "octave errors": result["octaveErrors"] > 0,
        "more than 3% of notes without a clear pitch": result["notesWithoutPitch"] > 0.03 * notes,
        "more than 5% of notes over 80 cents off": result["wrongNotes"] > 0.05 * notes,
        "median pitch error over 20 cents": (result["medianAbsoluteCents"] or 999) > 20,
        "a line starting more than 150 ms from its beat": abs(result["worstEntryMs"] or 0) > 150,
        "clipping": result["clippedSamples"] > 0,
        "sound where the singer should be silent": any(gap["loudestDb"] > -45 for gap in result.get("silentBars", [])),
        "more than 15% of syllables misheard": result.get("syllableErrorRate", 0) > 0.15,
    }
    return [name for name, bad in checks.items() if bad]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--song", default="moon")
    parser.add_argument("--variant", default="normal+0")
    parser.add_argument("--start", type=float, default=0, help="where in the song this file starts")
    parser.add_argument("--recogniser")
    parser.add_argument("--gate", action="store_true", help="fail when the singing is not good enough")
    parser.add_argument("--out", required=True)
    options = parser.parse_args()
    song, (speed, key) = load(options.song), variant(options.variant)
    audio, rate = soundfile.read(options.audio, dtype="float32", always_2d=True)
    audio, window = audio.mean(axis=1), None
    if options.start:
        window = (options.start, options.start + len(audio) / rate)
        audio = np.concatenate([np.zeros(round(options.start * rate), "float32"), audio])
    result = summary(song, audio, rate, speed, key, window, options.recogniser)
    result["faults"] = faults(result)
    Path(options.out).write_text(json.dumps(result, ensure_ascii=False, indent=1), "utf8")
    shown = {k: v for k, v in result.items() if k not in ("worst", "entriesDetail", "heard")}
    print(Path(options.audio).name, json.dumps(shown, ensure_ascii=False, indent=1))
    print("heard:", "".join(h["text"] for h in result.get("heard", [])))
    if options.gate and result["faults"]:
        raise SystemExit(f"sung badly: {result['faults']}")
