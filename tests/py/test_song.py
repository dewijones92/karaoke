import math

import numpy as np
import pytest

from karaoke import arrange, piano
from karaoke.chiaki import project
from karaoke.measure import distance, onsets, pitches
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


def test_accompaniment_leaves_the_tune_to_the_singer(moon):
    clock = moon.clock("normal")
    backing = arrange.backing(moon, "normal", 0)
    sung = [n for n in moon.notes if n.sung]
    doubled = sum(any(abs(e[0] - clock(n.beat)) < 0.05 and e[2] == n.pitch + 13 for e in backing) for n in sung)
    assert doubled / len(sung) < 0.2
    guide = arrange.guide(moon, "normal", 0)
    assert all(any(abs(e[0] - clock(n.beat)) < 0.05 and e[2] == n.pitch + 13 for e in guide) for n in sung)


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


def test_measuring_notices_wrong_and_late_singing(moon):
    rate, clock = 16000, moon.clock("normal")
    line = moon.lines[0]
    start, end = clock(line["syllables"][0]["notes"][0].beat), clock(line["release"])

    def voice(cents, late):
        audio = np.zeros(int(rate * (end + 1)))
        for index, syllable in enumerate(line["syllables"]):
            note = syllable["notes"][0]
            first, last = int((clock(note.beat) + late) * rate), int(clock(moon.syllable_end(line, index)) * rate)
            time = np.arange(first, last) / rate
            hertz = 440 * 2 ** ((note.pitch + 1 - 69 + cents / 100) / 12)
            audio[first:last] = sum(np.sin(2 * np.pi * hertz * k * time) / k for k in range(1, 6)) * 0.15
        return audio

    window = (start - 1, end + 0.5)
    good = pitches(moon, voice(0, 0), rate, "normal", 0, window)
    assert max(abs(r["cents"]) for r in good) < 8
    octave = pitches(moon, voice(1200, 0), rate, "normal", 0, window)
    assert min(r["cents"] for r in octave) > 1150
    assert abs(onsets(moon, voice(0, 0), rate, "normal", window)[0]["late"]) < 0.02
    assert abs(onsets(moon, voice(0, 0.2), rate, "normal", window)[0]["late"] - 0.2) < 0.02


def test_distance():
    assert distance(list("abcd"), list("abcd")) == 0
    assert distance(list("abcd"), list("axc")) == 2


def test_song_from_folder_only(tmp_path, moon):
    (tmp_path / "song.json").write_text((moon.folder / "song.json").read_text("utf8"), "utf8")
    assert Song(tmp_path).timing() == moon.timing()


def test_the_build_finds_every_song_speed_and_key(moon):
    planned = {(job["song"], job["variant"]) for job in jobs()["tracks"]}
    assert {("moon", v) for v in ("normal-3", "normal+0", "normal+3", "slow-3", "slow+0", "slow+3")} <= planned
    assert {job["song"] for job in jobs()["video"]} == set(songs())
    assert all(0 < at < moon.seconds("normal") for at in moments("moon"))
