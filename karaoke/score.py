"""A song folder becomes notes, syllables and one timing table that audio, page and video all read."""
import json
import os
import re
import unicodedata
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SONGS = Path(os.environ.get("SONGS", ROOT / "songs"))
DEGREE = {"1": 0, "2": 2, "3": 4, "4": 5, "5": 7, "6": 9, "7": 11}
BREATH_BEATS = 0.22
FORMAT = 1
LONG_REST = 6
LINE_LEAD = 3.4
DOTS_LEAD = 1.2
LINGER = 0.35
GROUP_LINGER = 1.4
VOICE_CREDIT = {"role": "voice", "name": {"zh": "千亞紀 CHiAKi (DiffSinger)", "en": "CHiAKi (DiffSinger)"}}
PIANO_CREDIT = {"role": "piano", "name": {"zh": "Salamander Grand Piano・Alexander Holm", "en": "Salamander Grand Piano, Alexander Holm"}, "licence": "CC BY 3.0"}
GAP = "|"


@dataclass
class Note:
    beat: float
    length: float
    pitch: int
    grace: int | None
    mordent: bool
    sung: bool
    section: str


def degree_to_midi(token):
    match = re.fullmatch(r"([b#]?)([1-7])([,']*)", token)
    if not match:
        raise ValueError(f"not a note: {token}")
    shift = {"b": -1, "#": 1, "": 0}[match[1]]
    octaves = match[3].count("'") - match[3].count(",")
    return 60 + DEGREE[match[2]] + shift + 12 * octaves


def parse_bar(text, start, section, beats, before=None):
    notes, at = [], Fraction(0)
    for token in text.split():
        name, _, length = token.partition(":")
        length = Fraction(length)
        if name == "-":
            held = notes[-1] if notes else before
            if held is None or abs(held.beat + held.length - start - at) > 1e-6:
                raise ValueError(f"no note to hold on to at beat {float(at)} of bar '{text}' in {section}")
            held.length += float(length)
        elif name != "r":
            sung = "*" not in name
            mordent = "~" in name
            name = name.replace("*", "").replace("~", "")
            grace, _, main = name.rpartition("/")
            notes.append(
                Note(float(start + at), float(length), degree_to_midi(main), degree_to_midi(grace) if grace else None, mordent, sung, section)
            )
        at += length
    if at != beats:
        raise ValueError(f"bar '{text}' in {section} lasts {float(at)} beats, not {beats}")
    return notes


class Clock:
    def __init__(self, bpm, ease, lead, step=0.25):
        self.bpm, self.ease, self.lead, self.step = bpm, ease, lead, step
        self.table = [0.0]

    def tempo(self, beat):
        for part in self.ease:
            if part["from"] <= beat < part["to"]:
                done = (beat - part["from"]) / (part["to"] - part["from"])
                return self.bpm * (1 + (part["factor"] - 1) * done)
        return self.bpm if not self.ease or beat < self.ease[-1]["to"] else self.bpm * self.ease[-1]["factor"]

    def __call__(self, beat):
        if beat < 0:
            return self.lead + beat * 60 / self.bpm
        index = int(beat / self.step)
        while len(self.table) <= index + 1:
            self.table.append(self.table[-1] + self.step * 60 / self.tempo((len(self.table) - 1) * self.step))
        part = beat / self.step - index
        return self.lead + self.table[index] + part * (self.table[index + 1] - self.table[index])


def lit(beats, start):
    """When each dot of a count-in is lit. They come on together, a beat and a half early, and go out one a beat, the one next to the words last."""
    if not beats:
        return []
    step = beats[1] - beats[0]
    return [{"from": round(max(0, beats[0] - step * 1.5), 4), "until": round(min(beat + step, start), 4)} for beat in reversed(beats)]


def on_screen(lines):
    """Lines without a long rest between them take turns above and below. Each one comes up when the one before it in its place has gone."""
    groups = []
    for index, line in enumerate(lines):
        if index == 0 or line["start"] - lines[index - 1]["end"] > LONG_REST:
            groups.append([])
        groups[-1].append(line)
    out = []
    for group in groups:
        for index, line in enumerate(group):
            appears = group[index - 2]["end"] + LINGER if index >= 2 else group[0]["start"] - LINE_LEAD - (DOTS_LEAD if line["dots"] else 0)
            leaves = line["end"] + LINGER if index + 2 < len(group) else group[-1]["end"] + GROUP_LINGER
            out.append({"picture": line["picture"], "place": ("upper", "lower")[index % 2], "appears": round(max(0, appears), 4), "leaves": round(leaves, 4), **line})
    return out


class Song:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.data = json.loads((self.folder / "song.json").read_text("utf8"))
        self.id = self.data["id"]
        self.beats_per_bar = self.data["beatsPerBar"]
        self.stems = [*(["vocals"] if self.data.get("voice") else []), "piano", "guide"]
        self.bars, self.notes, self.extras, self.section_starts, self.count_in_beats = [], [], [], {}, []
        for section in self.data["sections"]:
            if len(section["bars"]) != len(section["chords"]):
                raise ValueError(f"{section['id']}: {len(section['bars'])} bars but {len(section['chords'])} chords")
            self.section_starts[section["id"]] = len(self.bars)
            if section.get("countIn"):
                self.count_in_beats.append(len(self.bars) * self.beats_per_bar)
            first = len(self.bars)
            for index, (bar, chords) in enumerate(zip(section["bars"], section["chords"])):
                start = len(self.bars) * self.beats_per_bar
                self.notes += parse_bar(bar, start, section["id"], self.beats_per_bar, self.notes[-1] if self.notes else None)
                self.bars.append({"section": section["id"], "index": index, "chords": chords.split(), "energy": section["energy"], "texture": section["texture"]})
            for extra in section.get("extra", []):
                self.extras += parse_bar(extra["notes"], (first + extra["bar"]) * self.beats_per_bar, section["id"], self.beats_per_bar)
        self.end_beat = len(self.bars) * self.beats_per_bar
        self.lines = self.align()
        self.keep_tempo_while_sung()

    def syllables_of(self, line):
        """The words of a line. With pinyin every character stands alone; without it, `hap- py` is one word and everything else ends with a space."""
        tokens = line["text"].split()
        gaps = {index - order for order, index in enumerate(i for i, token in enumerate(tokens) if token == GAP)}
        tokens = [token for token in tokens if token != GAP]
        if "pinyin" not in line:
            if "vocals" in self.stems:
                raise ValueError(f"{line['text']}: the singer needs pinyin")
            last = len(tokens) - 1
            out = []
            for i, token in enumerate(tokens):
                clean = token.replace("~", "")
                out.append(({"char": clean.removesuffix("-"), "space": i < last and not clean.endswith("-"), "gap": i in gaps}, 1 + token.count("~")))
            return out
        readings = line["pinyin"].split()
        if len(tokens) != len(readings):
            raise ValueError(f"{line['text']}: {len(tokens)} characters but {len(readings)} readings")
        return [
            ({"char": token.replace("~", ""), "pinyin": unicodedata.normalize("NFC", reading), "gap": i in gaps}, 1 + token.count("~"))
            for i, (token, reading) in enumerate(zip(tokens, readings))
        ]

    def align(self):
        sung = [note for note in self.notes if note.sung]
        lines, at = [], 0
        for line in self.data["lines"]:
            syllables = []
            for words, count in self.syllables_of(line):
                if at + count > len(sung):
                    raise ValueError(f"no note left for {words['char']} in {line['text']}")
                syllables.append({**words, "notes": sung[at : at + count]})
                at += count
            lines.append({"picture": line["picture"], "syllables": syllables})
        if at != len(sung):
            raise ValueError(f"{len(sung) - at} sung notes have no words")
        for index, line in enumerate(lines):
            last = line["syllables"][-1]["notes"][-1]
            next_beat = lines[index + 1]["syllables"][0]["notes"][0].beat if index + 1 < len(lines) else self.end_beat
            line["release"] = min(last.beat + last.length, max(next_beat - BREATH_BEATS, last.beat + last.length / 2))
        return lines

    def keep_tempo_while_sung(self):
        last = self.lines[-1]["release"]
        for part in self.data["tempo"]["ease"]:
            if part["from"] < last - 1e-9:
                raise ValueError(f"the tempo eases from beat {part['from']}, but the singer keeps one tempo and sings until beat {last}")

    def clock(self, speed):
        tempo = self.data["tempo"]
        return Clock(tempo["speeds"][speed], tempo["ease"], tempo["leadSeconds"])

    def seconds(self, speed):
        return round(self.clock(speed)(self.end_beat) + self.data["tempo"]["tailSeconds"], 3)

    def samples(self, speed, rate):
        return round(self.seconds(speed) * rate)

    def syllable_end(self, line, index):
        last = line["syllables"][index]["notes"][-1]
        return line["release"] if index == len(line["syllables"]) - 1 else last.beat + last.length

    def count_in(self, first_beat, previous_release):
        if first_beat - previous_release >= 4:
            return 4
        opens_section = any(0 <= start - first_beat < self.beats_per_bar for start in self.count_in_beats)
        return 3 if opens_section else 0

    def timing(self):
        speeds = {}
        for speed in self.data["tempo"]["speeds"]:
            clock = self.clock(speed)

            def at(beat, clock=clock):
                return round(clock(beat), 4)

            lines, previous = [], -100.0
            for line in self.lines:
                first = line["syllables"][0]["notes"][0].beat
                dots = self.count_in(first, previous)
                lines.append({
                    "picture": line["picture"],
                    "start": at(first),
                    "end": at(line["release"]),
                    "dots": lit([at(first - k) for k in range(dots, 0, -1)], at(first)),
                    "syllables": [
                        {
                            "char": s["char"],
                            **{name: s[name] for name in ("pinyin", "space", "gap") if s.get(name)},
                            "start": at(s["notes"][0].beat),
                            "end": at(self.syllable_end(line, i)),
                            "notes": [[at(n.beat), at(min(n.beat + n.length, self.syllable_end(line, i))), n.pitch] for n in s["notes"]],
                        }
                        for i, s in enumerate(line["syllables"])
                    ],
                })
                previous = line["release"]
            speeds[speed] = {
                "seconds": self.seconds(speed),
                "lines": on_screen(lines),
                "pictures": self.picture_cues(clock),
                "sections": [{"id": name, "at": at(bar * self.beats_per_bar)} for name, bar in self.section_starts.items()],
                "beats": [at(b) for b in range(self.end_beat + 1)],
            }
        return {
            "format": FORMAT,
            "id": self.id,
            "title": self.data["title"],
            "credit": self.data["credit"],
            "credits": self.credits(),
            "tonic": self.data["tonic"],
            "keys": self.data["keys"],
            "pictures": self.data["pictures"],
            "speeds": speeds,
        }

    def credits(self):
        """Who made what. The recordings of the singer and the piano are the same for every song."""
        singer = [VOICE_CREDIT] if "vocals" in self.stems else []
        return [{"role": role, "name": name} for role, name in self.data["credits"].items()] + singer + [PIANO_CREDIT]

    def picture_cues(self, clock):
        cues = [(cue["bar"] * self.beats_per_bar, cue["picture"]) for cue in self.data["instrumentalPictures"]]
        cues += [(line["syllables"][0]["notes"][0].beat, line["picture"]) for line in self.lines]
        out = []
        for beat, picture in sorted(cues):
            if not out or out[-1]["picture"] != picture:
                out.append({"at": 0.0 if beat == 0 else round(clock(beat), 4), "picture": picture})
        return out


def load(song_id):
    return Song(SONGS / song_id)


def plain(reading):
    decomposed = unicodedata.normalize("NFD", reading)
    kept = "".join(c for c in decomposed if not unicodedata.combining(c) or c == "\u0308")
    return unicodedata.normalize("NFC", kept).replace("ü", "v")


def tone(reading):
    marks = {"\u0304": 1, "\u0301": 2, "\u030c": 3, "\u0300": 4}
    return next((marks[c] for c in unicodedata.normalize("NFD", reading) if c in marks), 5)


def variant(name):
    match = re.fullmatch(r"([a-z]+)([+-]\d+)", name)
    if not match:
        raise ValueError(f"not a variant: {name}")
    return match[1], int(match[2])
