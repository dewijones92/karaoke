import json
import math

import numpy as np
import pytest

from karaoke import arrange, piano, tracks
from karaoke.chords import bass, chord
from karaoke.chiaki import project
from karaoke.listen import alike, recognised
from karaoke.measure import envelope, faults, likeness, onsets, pitch_track, pitches, understood
from karaoke.plan import jobs, moments, voice_key
from karaoke.score import ROOT, Song, degree_to_midi, lit, load, on_screen, parse_bar, plain, tone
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


def test_a_note_held_over_the_bar_line():
    first = parse_bar("r:3 5:1", 0, "x", 4)
    assert parse_bar("-:2.5 r:1.5", 4, "x", 4, first[-1]) == []
    assert (first[0].beat, first[0].length) == (3, 3.5)
    with pytest.raises(ValueError, match="no note to hold on to"):
        parse_bar("r:1 -:3", 4, "x", 4, first[-1])


def test_three_notes_in_the_time_of_two():
    notes = parse_bar("1:2/3 2:2/3 3:2/3 4:2", 8, "x", 4)
    assert [round(n.beat, 3) for n in notes] == [8, 8.667, 9.333, 10]


def test_a_chord_over_another_bass():
    assert chord("C/E", 2) == chord("C", 2) == [2, 6, 9]
    assert (bass("C/E", 2), bass("CM7/B"), bass("Am7")) == (6, 11, 9)


def test_a_pause_inside_a_line():
    line = load("reasons").timing()["speeds"]["normal"]["lines"][1]
    assert text(line) == "因說話總說錯"
    assert [s.get("gap", False) for s in line["syllables"]] == [False, False, False, True, False, False]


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


@pytest.mark.parametrize("name", songs())
def test_every_count_in_shows_its_dots(name):
    song = load(name)
    counted = [line["syllables"][0]["notes"][0].beat for line, timed in zip(song.lines, song.timing()["speeds"]["normal"]["lines"]) if timed["dots"]]
    for start in song.count_in_beats:
        assert len([beat for beat in counted if 0 <= start - beat < song.beats_per_bar]) == 1


def test_readings():
    assert [plain(p) for p in ("qù", "nǚ", "lüè", "de")] == ["qu", "nv", "lve", "de"]
    assert [tone(p) for p in ("yī", "rú", "wǒ", "ài", "de")] == [1, 2, 3, 4, 5]


def every_key():
    return [(name, key) for name in songs() for key in load(name).data["keys"].values()]


@pytest.mark.parametrize("name, key", every_key())
def test_accompaniment_leaves_the_tune_to_the_singer(name, key):
    song = load(name)
    clock = song.clock("normal")
    sung = [n for n in song.notes if n.sung]
    tonic = song.data["tonic"] + key

    def plays(events, note, octave):
        return any(abs(e[0] - clock(note.beat)) < 0.05 and e[2] == note.pitch + tonic + octave for e in events)

    backing, guide = arrange.backing(song, "normal", key), arrange.guide(song, "normal", key)
    assert sum(plays(backing, n, 0) or plays(backing, n, 12) for n in sung) / len(sung) < 0.05
    assert all(plays(guide, n, 12) for n in sung)


@pytest.mark.parametrize("name, key", every_key())
def test_singer_stays_in_range_and_in_time(name, key):
    song = load(name)
    score = project(song, "normal", key, "singer")
    assert all(48 <= n["tone"] <= 80 for n in score["notes"])
    ends = [n["position"] + n["duration"] for n in score["notes"]]
    assert all(end <= after["position"] for end, after in zip(ends, score["notes"][1:]))
    beat = score["notes"][5]["position"] / 480
    assert math.isclose(beat * 60 / score["bpm"] + 1.0, song.clock("normal")(beat))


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


def test_how_alike_two_syllables_sound():
    assert [alike("li", "li"), alike("li", "ni"), alike("shan", "san"), alike("yin", "ying"), alike("ge", "shou")] == [1, 0.75, 0.75, 0.75, 0]


def heard_as(*pairs):
    return [{"line": n, "want": want, "readings": want.split(), "heardReadings": {"one": got.split()}} for n, (want, got) in enumerate(pairs)]


def test_a_line_must_sound_most_like_its_own_words():
    near = likeness(heard_as(("li you hen duo", "ni you hen duo"), ("bai yue guang", "pai yue guan"), ("xin ye hong", "xin ye hong")))
    assert near["likeOwnWords"] > 0.85 and near["likeOtherLines"] < 0.3 and near["linesMistaken"] == []
    swapped = likeness(heard_as(("li you hen duo", "bai yue guang"), ("bai yue guang", "li you hen duo"), ("xin ye hong", "xin ye hong")))
    assert swapped["linesMistaken"] == [0, 1]


def test_what_stops_the_build():
    good = {"notes": 100, "octaveErrors": 0, "notesWithoutPitch": 0, "wrongNotes": 0, "medianAbsoluteCents": 6, "worstEntryMs": 80, "clippedSamples": 0, "entriesDetail": []}

    def judged(**words):
        return faults({**good, "understood": {"wordsAreFamous": False, "likeOwnWords": 0.8, "shareMistaken": 0.05, "missedByAll": 0.32, "worstLineMissedByAll": 1.0, **words}})

    assert judged() == judged(wordsAreFamous=True, missedByAll=0.03, worstLineMissedByAll=0.4) == []
    assert judged(likeOwnWords=0.69) == ["words that sound too little like the right ones"]
    assert judged(shareMistaken=0.12) == ["more than 10% of lines that sound more like another line"]
    assert len(judged(wordsAreFamous=True)) == 2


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


def test_a_voice_is_kept_until_the_singer_gets_something_else_to_sing(tmp_path, moon):
    def changed(change):
        data = json.loads((moon.folder / "song.json").read_text("utf8"))
        change(data)
        (tmp_path / "song.json").write_text(json.dumps(data), "utf8")
        return voice_key(Song(tmp_path), "slow-3")

    same = voice_key(moon, "slow-3")
    assert changed(lambda data: data["pictures"]["lake"].update(focus=[0.1, 0.1])) == same
    assert changed(lambda data: data["lines"][0].update(pinyin="nǐ wèn wǒ ài nǐ yǒu duō shén")) == same
    assert changed(lambda data: data["lines"][0].update(pinyin="nǐ wèn wǒ ài nǐ yǒu duō shēng")) != same
    assert changed(lambda data: data["tempo"].update(tailSeconds=5.0)) != same
    assert voice_key(moon, "slow+3") != same


def test_a_song_may_have_no_singer(tmp_path, moon):
    data = json.loads((moon.folder / "song.json").read_text("utf8"))
    del data["voice"]
    (tmp_path / "song.json").write_text(json.dumps(data), "utf8")
    alone = Song(tmp_path)
    assert (moon.stems, alone.stems) == (["vocals", "piano", "guide"], ["piano", "guide"])
    assert voice_key(alone, "slow-3") == "nobody"
    hum = np.random.default_rng(3).normal(0, 0.1, (2, tracks.RATE * 2)).astype("float32")
    levelled, _ = tracks.together({"piano": hum, "guide": hum})
    assert list(levelled) == ["piano", "guide"]


def test_the_build_finds_every_song_speed_and_key(moon):
    planned = {(job["song"], job["variant"]) for job in jobs()["tracks"]}
    assert {("moon", v) for v in ("normal-3", "normal+0", "normal+3", "slow-3", "slow+0", "slow+3")} <= planned
    assert {job["song"] for job in jobs()["video"]} == set(songs())
    assert all(0 < at < moon.seconds("normal") for at in moments("moon"))


def test_a_song_in_words_instead_of_characters():
    sample = Song(ROOT / "tests" / "songs" / "sample")
    first, second = sample.timing()["speeds"]["normal"]["lines"][:2]
    assert [(s["char"], s.get("space", False)) for s in first["syllables"]] == [("ba", False), ("lo", True), ("mi", False), ("ra", True), ("tei", False)]
    assert not any("pinyin" in s for s in first["syllables"])
    assert [s.get("gap", False) for s in second["syllables"]] == [False, True, False]
    assert sample.stems == ["piano", "guide"]
    assert [credit["role"] for credit in sample.credits()] == ["words", "music", "piano"]


def test_a_hyphenated_syllable_with_a_slur_keeps_the_word_together(tmp_path):
    data = json.loads((ROOT / "tests" / "songs" / "sample" / "song.json").read_text("utf8"))
    data["lines"][2]["text"] = "da ri-~ mo fen"
    (tmp_path / "song.json").write_text(json.dumps(data), "utf8")
    third = Song(tmp_path).timing()["speeds"]["normal"]["lines"][2]
    assert [(s["char"], s.get("space", False), len(s["notes"])) for s in third["syllables"]] == [
        ("da", True, 1),
        ("ri", False, 2),
        ("mo", True, 1),
        ("fen", False, 1),
    ]


def test_a_singer_needs_pinyin(tmp_path):
    data = json.loads((ROOT / "tests" / "songs" / "sample" / "song.json").read_text("utf8"))
    data["voice"] = {"tonic": 0}
    (tmp_path / "song.json").write_text(json.dumps(data), "utf8")
    with pytest.raises(ValueError, match="needs pinyin"):
        Song(tmp_path)


def simple(start, dots=()):
    return {"picture": "x", "start": start, "end": start + 2, "dots": list(dots), "syllables": []}


def test_lines_take_turns_and_start_above_again_after_a_long_rest():
    lines = on_screen([simple(10, [{}]), simple(12.2), simple(14.4), simple(40)])
    assert [line["place"] for line in lines] == ["upper", "lower", "upper", "upper"]
    assert [line["appears"] for line in lines] == [5.4, 6.6, 12.35, 36.6]
    assert [line["leaves"] for line in lines] == [12.35, 17.8, 17.8, 43.4]


def test_the_dots_come_together_and_go_out_one_a_beat():
    assert [(dot["from"], dot["until"]) for dot in lit([6, 7, 8, 9], 10)] == [(4.5, 10), (4.5, 9), (4.5, 8), (4.5, 7)]
    assert lit([], 10) == []


@pytest.mark.parametrize("name", songs())
@pytest.mark.parametrize("speed", ["normal", "slow"])
def test_a_line_is_up_before_it_is_sung_and_never_two_in_one_place(name, speed):
    lines = load(name).timing()["speeds"][speed]["lines"]
    for line in lines:
        assert line["appears"] <= line["start"] - 0.7 and line["leaves"] > line["end"]
    for place in ("upper", "lower"):
        here = [line for line in lines if line["place"] == place]
        assert all(before["leaves"] <= after["appears"] for before, after in zip(here, here[1:]))
