"""Measures a sung track, because nobody on the building side can hear it."""
import argparse
import json
from pathlib import Path

import numpy as np
import soundfile

from karaoke.listen import closeness, listen, recognised, syllables
from karaoke.score import load, plain, variant

STEP = 0.005
TONE_FRAMES = 4


def inside(window, start, end):
    return not window or (window[0] <= start and end <= window[1])


def pitch_track(audio, rate):
    import parselmouth

    sound = parselmouth.Sound(audio.astype("float64"), rate)
    track = sound.to_pitch_ac(time_step=STEP, pitch_floor=110, pitch_ceiling=900, voicing_threshold=0.4)
    return track.xs(), track.selected_array["frequency"]


def pitches(song, track, speed, key, window=None):
    times, hertz = track
    clock, rows = song.clock(speed), []
    for number, line in enumerate(song.lines):
        for index, syllable in enumerate(line["syllables"]):
            for note in syllable["notes"]:
                start, end = clock(note.beat), clock(min(note.beat + note.length, song.syllable_end(line, index)))
                if not inside(window, start, end):
                    continue
                steady = (times > start + min(0.12, (end - start) * 0.35)) & (times < end - 0.05)
                voiced = hertz[steady & (hertz > 0)]
                want = note.pitch + song.data["voice"]["tonic"] + key
                share = len(voiced) / max(1, steady.sum())
                cents = float(np.median(1200 * np.log2(voiced / 440) + 6900 - want * 100)) if len(voiced) > 3 else None
                rows.append({"line": number, "char": syllable["char"], "at": round(start, 2), "want": want, "cents": None if cents is None else round(cents), "voiced": round(share, 2)})
    return rows


def envelope(audio, rate):
    """Loudness of every STEP seconds. The edges are rounded one by one, so that nothing drifts over a long song."""
    edges = np.round(np.arange(int(len(audio) / rate / STEP) + 1) * STEP * rate).astype(int)
    total = np.concatenate([[0.0], np.cumsum(audio.astype("float64") ** 2)])[edges]
    return 20 * np.log10(np.sqrt(np.maximum(np.diff(total), 0) / np.diff(edges)) + 1e-7)


def onsets(song, audio, rate, track, speed, window=None):
    """Where the tone of each line begins after the breath before it, against the beat it should land on.

    A soft consonant such as q or sh comes before the beat and has no tone, so it is not counted."""
    loud, (times, hertz), clock, out = envelope(audio, rate), track, song.clock(speed), []
    if not (loud > -60).any():
        return out
    floor = np.percentile(loud[loud > -60], 90) - 18
    for number, line in enumerate(song.lines):
        start = clock(line["syllables"][0]["notes"][0].beat)
        if not inside(window, start, clock(line["release"])):
            continue
        low, high = max(0, round((start - 0.4) / STEP)), round((start + 0.5) / STEP)
        breath = low + int(np.argmin(loud[low : round((start + 0.15) / STEP)]))
        toned = np.interp(np.arange(breath, high) * STEP, times, hertz > 0) > 0.5
        size = min(len(toned), len(loud) - breath)
        sung = (loud[breath : breath + size] > floor) & toned[:size]
        stopped = int(np.argmin(toned[:size]))
        steady = np.convolve(sung, np.ones(TONE_FRAMES), "valid") == TONE_FRAMES
        begun = stopped + np.nonzero(steady[stopped:])[0]
        out.append({"line": number, "at": round(start, 2), "late": round(float((breath + begun[0]) * STEP - start), 3) if len(begun) else None, "breathDb": round(float(loud[breath]), 1)})
    return out


LEAST_LIKENESS = 0.70
MOST_LINES_MISTAKEN = 0.10


def words(song, audio, rate, speed):
    clock, rows, windows = song.clock(speed), [], []
    for number, line in enumerate(song.lines):
        start = clock(line["syllables"][0]["notes"][0].beat)
        rows.append({"line": number, "want": "".join(s["char"] for s in line["syllables"]), "readings": [plain(s["pinyin"]) for s in line["syllables"]]})
        windows.append((start - 0.2, clock(line["release"]) + 0.05))
    written = listen(audio, rate, windows)
    for index, row in enumerate(rows):
        row["heard"] = {name: texts[index] for name, texts in written.items()}
        row["heardReadings"] = {name: syllables(text) for name, text in row["heard"].items()}
        row["right"] = {name: recognised(row["readings"], got) for name, got in row["heardReadings"].items()}
    return rows


def likeness(rows):
    """How much each line sounds like its own words, and how much like the other lines of the song. This works for words nobody knows."""
    lines = {row["want"]: row["readings"] for row in rows}
    own, others, mistaken = [], [], []
    for row in rows:
        score = {want: max(closeness(readings, got) for got in row["heardReadings"].values()) for want, readings in lines.items()}
        rest = [value for want, value in score.items() if want != row["want"]]
        own.append(score[row["want"]])
        others.append(sum(rest) / len(rest))
        if own[-1] < max(rest):
            mistaken.append(row["line"])
    return {
        "likeOwnWords": round(sum(own) / len(own), 3),
        "likeOtherLines": round(sum(others) / len(others), 3),
        "linesMistaken": mistaken,
        "shareMistaken": round(len(mistaken) / len(rows), 3),
    }


def understood(rows):
    total = sum(len(row["readings"]) for row in rows)
    missed = {name: sum(not ok for row in rows for ok in row["right"][name]) / total for name in rows[0]["right"]}
    by_all = [[not any(marks) for marks in zip(*row["right"].values())] for row in rows]
    return {
        "missedBy": {name: round(share, 3) for name, share in missed.items()},
        "missedByAll": round(sum(map(sum, by_all)) / total, 3),
        "worstLineMissedByAll": round(max(sum(line) / len(line) for line in by_all), 3),
        "missedSyllables": [f"{row['line']}:{row['want'][i]} {row['readings'][i]}" for row, line in zip(rows, by_all) for i, bad in enumerate(line) if bad],
    }


def summary(song, audio, rate, speed, key, hear=False):
    track = pitch_track(audio, rate)
    rows = pitches(song, track, speed, key)
    known = np.array([r["cents"] for r in rows if r["cents"] is not None])
    close = known[np.abs(known) < 600]
    starts = onsets(song, audio, rate, track, speed)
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
    gaps, previous = [], 0.0
    for line in song.lines:
        start = clock(line["syllables"][0]["notes"][0].beat)
        if start - previous > 3:
            gaps.append((previous + 1.0, start - 0.5))
        previous = clock(line["release"])
    gaps.append((previous + 1.0, song.seconds(speed) - 0.1))
    result["silentBars"] = [{"from": round(a, 1), "to": round(b, 1), "loudestDb": round(float(loud[int(a / STEP) : int(b / STEP)].max()), 1)} for a, b in gaps]
    if hear:
        result["words"] = words(song, audio, rate, speed)
        result["understood"] = {**understood(result["words"]), **likeness(result["words"]), "wordsAreFamous": song.data.get("listenersKnowIt", True)}
    return result


def faults(result):
    """What would make a line be sung again. The limits are wide enough for vibrato and a natural scoop."""
    notes, understood = result["notes"], result.get("understood", {})
    famous = understood.get("wordsAreFamous", True)
    checks = {
        "octave errors": result["octaveErrors"] > 0,
        "more than 3% of notes without a clear pitch": result["notesWithoutPitch"] > 0.03 * notes,
        "more than 5% of notes over 80 cents off": result["wrongNotes"] > 0.05 * notes,
        "median pitch error over 20 cents": (result["medianAbsoluteCents"] or 999) > 20,
        "a line that never starts": any(entry["late"] is None for entry in result["entriesDetail"]),
        "a line starting more than 150 ms from its beat": abs(result["worstEntryMs"] or 0) > 150,
        "clipping": result["clippedSamples"] > 0,
        "sound where the singer should be silent": any(gap["loudestDb"] > -45 for gap in result.get("silentBars", [])),
        "words that sound too little like the right ones": understood.get("likeOwnWords", 1) < LEAST_LIKENESS,
        "more than 10% of lines that sound more like another line": understood.get("shareMistaken", 0) > MOST_LINES_MISTAKEN,
        "more than 10% of syllables of a famous song misheard by every listener": famous and understood.get("missedByAll", 0) > 0.10,
        "a line of a famous song with half of its syllables misheard by every listener": famous and understood.get("worstLineMissedByAll", 0) >= 0.5,
    }
    return [name for name, bad in checks.items() if bad]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--song", default="moon")
    parser.add_argument("--variant", default="normal+0")
    parser.add_argument("--hear", action="store_true", help="ask the speech recognisers what they hear")
    parser.add_argument("--gate", action="store_true", help="fail when the singing is not good enough")
    parser.add_argument("--out", required=True)
    options = parser.parse_args()
    song, (speed, key) = load(options.song), variant(options.variant)
    audio, rate = soundfile.read(options.audio, dtype="float32", always_2d=True)
    result = summary(song, audio.mean(axis=1), rate, speed, key, hear=options.hear)
    result["faults"] = faults(result)
    Path(options.out).write_text(json.dumps(result, ensure_ascii=False, indent=1), "utf8")
    shown = {k: v for k, v in result.items() if k not in ("worst", "entriesDetail", "words")}
    print(Path(options.audio).name, json.dumps(shown, ensure_ascii=False, indent=1))
    for row in result.get("words", []):
        print(row["line"], row["want"], *row["heard"].values(), sep=" | ")
    if options.gate and result["faults"]:
        raise SystemExit(f"sung badly: {result['faults']}")
