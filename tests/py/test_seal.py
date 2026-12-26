import json

import numpy as np
import pytest

from karaoke import seal, tracks
from karaoke.contract import described, shape_faults, track_faults
from karaoke.score import load


def test_pieces_overlap_and_cover_the_whole_song(tmp_path, monkeypatch):
    made = {}
    monkeypatch.setattr(tracks, "mp3", lambda audio, path, rate: made.update({path.name: audio}))
    song = np.arange(45 * tracks.RATE, dtype="float32")
    tracks.pieces(np.stack([song, song]), tmp_path, "piano", "160k")
    assert [made[f"piano.{n}.mp3"].shape[1] / tracks.RATE for n in range(3)] == [20.25, 20.5, 5.25]
    assert made["piano.1.mp3"][0, 0] == 19.75 * tracks.RATE
    assert made["piano.2.mp3"][0, -1] == song[-1]


@pytest.fixture
def site(tmp_path, monkeypatch):
    """A site with empty files of the right names, sealed."""
    monkeypatch.setattr(seal, "shrink", lambda folder: None)
    monkeypatch.setattr(seal, "songs", lambda: ["moon"])
    timing = load("moon").timing()

    def build(name, sound="piano", worker="worker"):
        root = tmp_path / name
        files = {"sw.js": worker, "index.html": "page", "version.json": "{}", "songs/moon/song.json": json.dumps(timing)}
        files |= {f"songs/moon/download/moon-{end}": "film" for end in ("vocals.mp4", "karaoke.mp4", "vocals.mp3", "karaoke.mp3")}
        files |= {f"songs/moon/pictures/{picture}.webp": picture for picture in timing["pictures"]}
        for speed, table in timing["speeds"].items():
            for shift in timing["keys"].values():
                for stem in ("vocals", "piano", "guide"):
                    for n in range(len(tracks.spans_of(round(table["seconds"] * tracks.RATE)))):
                        files[f"songs/moon/audio/{speed}{shift:+d}/{stem}.{n}.mp3"] = f"{sound} {stem} {n}"
        for path, content in files.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_text(content, "utf8")
        seal.seal(root)
        return root, json.loads((root / "songs/moon/song.json").read_text("utf8"))

    return build


def test_the_name_of_a_song_folder_changes_with_its_content(site):
    root, one = site("one")
    assert one["mark"] == site("same")[1]["mark"] != site("other", "organ")[1]["mark"]
    index = json.loads((root / "songs/index.json").read_text("utf8"))
    [card] = index["songs"]
    assert (card["data"], card["picture"]) == ("moon/song.json", f"moon/{one['mark']}/pictures/lake.webp")
    page, same, other = (json.loads((each / "sw.js").read_text("utf8").splitlines()[0].removeprefix("const PAGE = ").removesuffix(";")) for each in (root, root.with_name("same"), site("another", worker="other worker")[0]))
    assert page["version"] == same["version"] != other["version"]
    assert set(page["files"]) == {"index.html", "songs/index.json", "songs/moon/song.json", f"songs/{card['picture']}"}


def test_a_sealed_song_keeps_the_contract(site):
    root, song = site("one")
    folder = root / "songs/moon"
    assert shape_faults("index", json.loads((root / "songs/index.json").read_text("utf8"))) == shape_faults("song", song) == described(folder, song) == []
    assert [(f["kind"], f["content"]) for f in song["files"]] == [("film", "withSinger"), ("film", "withoutSinger"), ("sound", "withSinger"), ("sound", "withoutSinger")]
    assert {(t["content"], t["speed"], t["key"]) for t in song["tracks"]} == {(c, s, k) for c in ("voice", "piano", "guide") for s in ("normal", "slow") for k in ("low", "original", "high")}
    for track in song["tracks"]:
        assert track_faults(track, song["speeds"][track["speed"]]["seconds"]) == []
        assert [(folder / piece["address"]).read_text("utf8").split()[-1] for piece in track["pieces"]] == [str(n) for n in range(len(track["pieces"]))]


def test_a_broken_promise_is_found(site):
    root, song = site("one")
    track = song["tracks"][0]
    track["pieces"][1]["from"] += round(0.45 * track["sampleRate"])
    track["pieces"][-1]["samples"] -= 1
    found = track_faults(track, song["speeds"]["normal"]["seconds"])
    assert len(found) == 2 and "too little overlap" in found[1]
    del song["speeds"]["normal"]["lines"][3]["place"]
    song["files"][0]["address"] = "https://elsewhere/film.mp4"
    assert sorted(fault.split(":")[0] for fault in shape_faults("song", song)) == ["files/0/address", "speeds/normal/lines/3"]
    assert "https://elsewhere/film.mp4" in described(root / "songs/moon", song)
