import json
import math

import numpy as np
import pytest

from karaoke import arrange, piano
from karaoke.chiaki import project
from karaoke.listen import recognised
from karaoke.measure import envelope, onsets, pitch_track, pitches, understood
from karaoke.plan import jobs, moments
from karaoke.score import Song, degree_to_midi, load, parse_bar, plain, tone
from karaoke.site import songs


@pytest.fixture(scope="module")
def moon():
    return load("moon")


def text(line):
    return "".join(s["char"] for s in line["syllables"])


def test_number_notation():
    assert [degree_to_midi(t) for t in ("1", "5,", "1'", "b6,")] == [60, 55, 72, 56]
    notes = parse_bar("*1:2 5,/~3:2", 4, "x", 4)
    assert [(n.beat, n.pitch, n.grace, n.mordent, n.sung) for n in notes] == [(4, 60, None, False, False), (6, 64, 55, True, True)]
    with pytest.raises(ValueError):
        parse_bar("1:3", 0, "x", 4)


@pytest.mark.parametrize("name", songs())
def test_every_sung_note_has_a_word_and_every_picture_exists(name):
    song = load(name)
    assert sum(len(s["notes"]) for line in song.lines for s in line["syllables"]) == sum(n.sung for n in song.notes)
    for line in song.lines:
        assert (song.folder / "pictures" / f"{line['picture']}.jpg").exists()
        assert line["picture"] in song.data["pictures"]


def test_the_form_of_the_sheet(moon):
    assert len(moon.bars) == 66
    assert len(moon.lines) == 31
    assert [text(line) for line in moon.lines[:5]] == ["你問我愛你有多深", "我愛你有幾分", "我的情也真", "我的愛也真", "月亮代表我的心"]
    assert text(moon.lines[-1]) == "月亮代表我的心"
    slurred = {(text(line), s["char"]) for line in moon.lines for s in line["syllables"] if len(s["notes"]) > 1}
    assert slurred == {("月亮代表我的心", "的"), ("輕輕的一個吻", "輕"), ("叫我思念到如今", "如")}


@pytest.mark.parametrize("speed", ["normal", "slow"])
def test_timing_runs_forward(moon, speed):
    table = moon.timing()["speeds"][speed]
    before = 0
    for line in table["lines"]:
        for syllable in line["syllables"]:
            assert before <= syllable["start"] < syllable["end"]
            assert syllable["notes"][0][0] == syllable["start"]
            assert syllable["notes"][-1][1] == syllable["end"]
            before = syllable["end"]
    assert before < table["seconds"]
    assert [len(line["dots"]) for line in table["lines"] if line["dots"]] == [4, 3, 3, 3, 4, 3]


def test_readings():
    assert [plain(p) for p in ("qù", "nǚ", "lüè", "de")] == ["qu", "nv", "lve", "de"]
    assert [tone(p) for p in ("yī", "rú", "wǒ", "ài", "de")] == [1, 2, 3, 4, 5]


@pytest.mark.parametrize("key", [-3, 0, 3])
def test_accompaniment_leaves_the_tune_to_the_singer(moon, key):
    clock = moon.clock("normal")
    sung = [n for n in moon.notes if n.sung]
    tonic = moon.data["tonic"] + key

    def plays(events, note, octave):
        return any(abs(e[0] - clock(note.beat)) < 0.05 and e[2] == note.pitch + tonic + octave for e in events)

    backing, guide = arrange.backing(moon, "normal", key), arrange.guide(moon, "normal", key)
    assert sum(plays(backing, n, 0) or plays(backing, n, 12) for n in sung) / len(sung) < 0.05
    assert all(plays(guide, n, 12) for n in sung)


@pytest.mark.parametrize("key", [-3, 0, 3])
def test_singer_stays_in_range_and_in_time(moon, key):
    score = project(moon, "normal", key, "singer")
    assert all(48 <= n["tone"] <= 79 for n in score["notes"])
    ends = [n["position"] + n["duration"] for n in score["notes"]]
    assert all(end <= after["position"] for end, after in zip(ends, score["notes"][1:]))
    beat = score["notes"][5]["position"] / 480
    assert math.isclose(beat * 60 / score["bpm"] + 1.0, moon.clock("normal")(beat))


def test_piano_fills_exactly_the_asked_length():
    audio = piano.render([(0.1, 0.5, 60, 70), (0.6, 5.0, 64, 70)], 44100 * 2)
    assert audio.shape == (2, 88200)
    assert np.isfinite(audio).all()
    assert np.abs(audio).max() > 0.01


RATE = 16000


def hum(song, lines, cents=0, late=0):
    """A plain buzzing voice that sings some lines, for checking the ruler itself."""
    clock = song.clock("normal")
    audio = np.zeros(int(RATE * (clock(song.lines[lines[-1]]["release"]) + 1)))
    for line in (song.lines[number] for number in lines):
        for index, syllable in enumerate(line["syllables"]):
            note = syllable["notes"][0]
            first, last = int((clock(note.beat) + late) * RATE), int(clock(song.syllable_end(line, index)) * RATE)
            time = np.arange(first, last) / RATE
            hertz = 440 * 2 ** ((note.pitch + 1 - 69 + cents / 100) / 12)
            audio[first:last] = sum(np.sin(2 * np.pi * hertz * k * time) / k for k in range(1, 6)) * 0.15
    return audio


def entries(song, audio):
    return [row["late"] for row in onsets(song, audio, RATE, pitch_track(audio, RATE), "normal", (0, len(audio) / RATE))]


def test_measuring_notices_wrong_and_late_singing(moon):
    window = (0, moon.clock("normal")(moon.lines[0]["release"]) + 0.5)
    good = pitches(moon, pitch_track(hum(moon, [0]), RATE), "normal", 0, window)
    assert max(abs(r["cents"]) for r in good) < 8
    octave = pitches(moon, pitch_track(hum(moon, [0], cents=1200), RATE), "normal", 0, window)
    assert min(r["cents"] for r in octave) > 1150
    assert abs(entries(moon, hum(moon, [0]))[0]) < 0.03
    assert abs(entries(moon, hum(moon, [0], late=0.2))[0] - 0.2) < 0.03


def test_the_end_of_one_line_is_not_the_start_of_the_next(moon):
    assert all(abs(late) < 0.03 for late in entries(moon, hum(moon, [0, 1, 2])))


def test_a_fading_tone_under_a_soft_consonant_is_not_the_next_line(moon):
    audio = hum(moon, [0, 1])
    clock = moon.clock("normal")
    ends, starts = (round(clock(beat) * RATE) for beat in (moon.lines[0]["release"], moon.lines[1]["syllables"][0]["notes"][0].beat))
    fading = np.arange(ends, ends + 800)
    audio[fading] = 0.3 * np.sin(2 * np.pi * 220 * fading / RATE) * np.linspace(1, 0, 800)
    audio[ends + 800 : starts] = np.random.default_rng(1).normal(0, 0.05, starts - ends - 800)
    assert abs(entries(moon, audio)[1]) < 0.03


def test_loudness_does_not_drift_over_a_long_song():
    rate, at = 44100, 141.0
    audio = np.zeros(rate * 150, "float32")
    audio[round(at * rate) :] = 0.5
    assert abs(np.nonzero(envelope(audio, rate) > -20)[0][0] * 0.005 - at) < 0.006


def test_comparing_what_was_heard():
    want = ["yue", "liang", "dai", "biao"]
    assert recognised(want, want) == [True] * 4
    assert recognised(want, ["ye", "liang", "biao"]) == [False, True, False, True]
    row = {"line": 0, "want": "月亮代表", "readings": want, "right": {"one": [False, True, False, True], "two": [False, False, True, True]}}
    assert understood([row])["missedSyllables"] == ["0:月 yue"]
    assert understood([row])["missedByAll"] == 0.25


def test_song_from_folder_only(tmp_path, moon):
    (tmp_path / "song.json").write_text((moon.folder / "song.json").read_text("utf8"), "utf8")
    assert Song(tmp_path).timing() == moon.timing()


def test_the_tempo_may_ease_only_after_the_last_word(tmp_path, moon):
    data = json.loads((moon.folder / "song.json").read_text("utf8"))
    data["tempo"]["ease"][0]["from"] = moon.lines[-1]["release"] - 1
    (tmp_path / "song.json").write_text(json.dumps(data), "utf8")
    with pytest.raises(ValueError, match="the singer keeps one tempo"):
        Song(tmp_path)


def test_a_new_song_does_not_take_the_first_place(tmp_path):
    for name, added in (("moon", "2026-12-26"), ("apple", "2027-01-03"), ("zebra", "2026-12-26")):
        (tmp_path / name).mkdir()
        (tmp_path / name / "song.json").write_text(json.dumps({"added": added}), "utf8")
    assert songs(tmp_path) == ["moon", "zebra", "apple"]


def test_the_build_finds_every_song_speed_and_key(moon):
    planned = {(job["song"], job["variant"]) for job in jobs()["tracks"]}
    assert {("moon", v) for v in ("normal-3", "normal+0", "normal+3", "slow-3", "slow+0", "slow+3")} <= planned
    assert {job["song"] for job in jobs()["video"]} == set(songs())
    assert all(0 < at < moon.seconds("normal") for at in moments("moon"))
