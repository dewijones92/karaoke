"""Holds a finished site against schemas/ and against what the schemas promise about the sound and the films."""
import hashlib
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from scipy.signal import correlate

from karaoke.score import ROOT

SCHEMAS = ROOT / "schemas"
LEAST_OVERLAP = 0.1
SLOW_RATE = 8000


def shape_faults(name, data):
    schemas = {file.name: json.loads(file.read_text("utf8")) for file in SCHEMAS.glob("*.schema.json")}
    registry = Registry().with_resources([(schema["$id"], Resource.from_contents(schema)) for schema in schemas.values()])
    validator = Draft202012Validator(schemas[f"{name}.schema.json"], registry=registry)
    return [f"{'/'.join(map(str, error.absolute_path)) or 'the file'}: {error.message[:200]}" for error in validator.iter_errors(data)]


def track_faults(track, seconds):
    """What the numbers alone can show: the pieces cover the track, overlap enough and end where it ends."""
    faults, pieces, rate = [], track["pieces"], track["sampleRate"]
    if pieces[0]["from"] != 0:
        faults.append("the first piece does not start at 0")
    if pieces[-1]["from"] + pieces[-1]["samples"] != track["samples"]:
        faults.append("the last piece does not end where the track ends")
    if abs(track["samples"] / rate - seconds) > 1 / rate:
        faults.append(f"{track['samples']} samples are not {seconds} s")
    for before, after in zip(pieces, pieces[1:]):
        if before["from"] + before["samples"] - after["from"] < LEAST_OVERLAP * rate:
            faults.append(f"too little overlap before {after['address']}")
    return faults


def sound(path, rate, channels=1, raw=False):
    """Decoded samples. `raw` leaves in the silence that an MP3 encoder puts first."""
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", *(["-flags2", "+skip_manual"] if raw else []), "-i", str(path), "-map", "0:a", "-ac", str(channels), "-ar", str(rate), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(command, check=True, capture_output=True).stdout, dtype="<f4").reshape(-1, channels)


def differs(one, other):
    """A different sound, not only the small loss of MP3."""
    return np.sqrt(np.mean((one - other) ** 2)) > 0.3 * np.sqrt(np.mean(one**2)) + 0.002


def heard_faults(folder, track):
    faults, before = [], None
    for piece in track["pieces"]:
        path, cut, length = folder / piece["address"], track["cutAtStart"], piece["samples"]
        audio, raw = (sound(path, track["sampleRate"], track["channels"], raw=each) for each in (False, True))
        if len(audio) != length:
            faults.append(f"{piece['address']}: {len(audio)} samples, promised {length}")
        elif len(raw) < cut + length or differs(audio, raw[cut : cut + length]):
            faults.append(f"{piece['address']}: cutting {cut} samples does not give the promised sound")
        elif before is not None:
            shared = before[0] + len(before[1]) - piece["from"]
            middle = slice(shared // 4, -(shared // 4))
            if differs(before[1][-shared:][middle], audio[:shared][middle]):
                faults.append(f"{piece['address']}: not the same sound as the piece before in the overlap")
        before = (piece["from"], audio)
    return faults


def lag(one, other):
    """By how many seconds the second sound is late."""
    size = min(len(one), len(other), 25 * SLOW_RATE)
    match = correlate(other[:size, 0], one[:size, 0], method="fft")
    return (int(np.argmax(match)) - size + 1) / SLOW_RATE


def file_faults(folder, song):
    faults, films, sounds = [], {}, {}
    for file in song["files"]:
        path, name, seconds = folder / file["address"], f"{file['kind']} {file['content']}", file["seconds"]
        table = song["speeds"][file["speed"]]
        sounds[name] = sound(path, SLOW_RATE)
        if abs(seconds - table["seconds"]) > 1e-6 or file["songStartsAt"] != 0:
            faults.append(f"{name}: not on the clock of the words")
        if abs(len(sounds[name]) / SLOW_RATE - seconds) > 0.05:
            faults.append(f"{name}: {len(sounds[name]) / SLOW_RATE} s of sound, promised {seconds}")
        if file["kind"] == "film":
            asked = ["ffprobe", "-v", "error", "-show_entries", "stream=start_time,duration", "-of", "json", str(path)]
            streams = json.loads(subprocess.run(asked, check=True, capture_output=True).stdout)["streams"]
            if any(abs(float(stream["start_time"])) > 0.001 or abs(float(stream["duration"]) - seconds) > 0.05 for stream in streams):
                faults.append(f"{name}: {streams}")
            copied = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path), "-map", "0:v", "-c", "copy", "-f", "h264", "-"]
            films[name] = hashlib.sha256(subprocess.run(copied, check=True, capture_output=True).stdout).hexdigest()
    if len(set(films.values())) > 1:
        faults.append("the films do not have the same pictures")
    piano = next(track for track in song["tracks"] if (track["content"], track["speed"], track["key"]) == ("piano", "normal", "original"))
    first = sound(folder / piano["pieces"][0]["address"], SLOW_RATE)
    late = {name: lag(first, audio) for name, audio in sounds.items()}
    print("dewidebug", song["id"], "seconds late against the piano track", late)
    faults += [f"{name}: starts {by} s apart from the piano track" for name, by in late.items() if abs(by) > 0.002]
    return faults


def described(folder, song):
    """Every address leads to a file of the promised size."""
    named = [*song["files"], *(piece for track in song["tracks"] for piece in track["pieces"])]
    wrong = [each["address"] for each in named if not (folder / each["address"]).is_file() or (folder / each["address"]).stat().st_size != each["bytes"]]
    return wrong + [each["address"] for each in song["pictures"].values() if not (folder / each["address"]).is_file()]


def check(site):
    listed = Path(site) / "songs" / "index.json"
    index = json.loads(listed.read_text("utf8"))
    faults = [f"index.json: {fault}" for fault in shape_faults("index", index)]
    for card in index["songs"]:
        path = listed.parent / card["data"]
        song = json.loads(path.read_text("utf8"))
        shape = shape_faults("song", song)
        found = shape or [f"{address}: missing, or another size" for address in described(path.parent, song)]
        if not found:
            found = file_faults(path.parent, song)
            with ThreadPoolExecutor(4) as pool:
                for track, heard in zip(song["tracks"], pool.map(lambda each: heard_faults(path.parent, each), song["tracks"])):
                    name = f"{track['content']} {track['speed']} {track['key']}"
                    found += [f"{name}: {fault}" for fault in track_faults(track, song["speeds"][track["speed"]]["seconds"]) + heard]
        print("dewidebug", card["id"], len(song.get("tracks", [])), "tracks and", len(song.get("files", [])), "files held against the contract,", len(found), "faults")
        faults += [f"{card['id']}: {fault}" for fault in found]
    return faults


if __name__ == "__main__":
    wrong = check(sys.argv[1])
    print("\n".join(wrong))
    sys.exit(1 if wrong else 0)
