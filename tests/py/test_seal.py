import json

import numpy as np

from karaoke import seal, tracks


def test_pieces_overlap_and_cover_the_whole_song(tmp_path, monkeypatch):
    made = {}
    monkeypatch.setattr(tracks, "mp3", lambda audio, path, rate: made.update({path.name: audio}))
    song = np.arange(45 * tracks.RATE, dtype="float32")
    tracks.pieces(np.stack([song, song]), tmp_path, "piano", "160k")
    assert [made[f"piano.{n}.mp3"].shape[1] / tracks.RATE for n in range(3)] == [20.25, 20.5, 5.25]
    assert made["piano.1.mp3"][0, 0] == 19.75 * tracks.RATE
    assert made["piano.2.mp3"][0, -1] == song[-1]


def test_the_name_of_a_song_folder_changes_with_its_content(tmp_path, monkeypatch):
    monkeypatch.setattr(seal, "shrink", lambda folder: None)
    monkeypatch.setattr(seal, "songs", lambda: ["moon"])

    def site(name, sound, worker="worker"):
        root = tmp_path / name
        for path, content in {
            "sw.js": worker, "index.html": "page", "version.json": "{}", "songs/moon/download/moon.mp4": "film",
            "songs/moon/audio/normal+0/piano.0.mp3": sound, **{f"songs/moon/audio/normal+0/guide.{n}.mp3": str(n) for n in range(12)}, "songs/moon/pictures/lake.webp": "lake",
            "songs/moon/song.json": json.dumps({"title": {"zh": "x"}, "pictures": {"lake": {}}, "downloads": [{"file": "moon.mp4"}], "speeds": {"normal": {"seconds": 3, "pictures": [{"picture": "lake"}]}}}),
        }.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_text(content, "utf8")
        seal.seal(root)
        return root, json.loads((root / "songs/moon/song.json").read_text("utf8"))

    root, one = site("one", "a")
    same, other = site("same", "a")[1], site("other", "b")[1]
    assert one["mark"] == same["mark"] != other["mark"]
    assert [(root / address).read_text("utf8") for address in one["tracks"]["normal+0"]["guide"]] == [str(n) for n in range(12)]
    assert (root / one["tracks"]["normal+0"]["piano"][0]).read_text("utf8") == "a"
    assert (root / one["downloads"][0]["address"]).read_text("utf8") == "film"
    [card] = json.loads((root / "songs/index.json").read_text("utf8"))["songs"]
    assert card["data"] == "songs/moon/song.json"
    def page_of(root):
        return json.loads((root / "sw.js").read_text("utf8").splitlines()[0].removeprefix("const PAGE = ").removesuffix(";"))

    page = page_of(root)
    assert page["version"] == page_of(tmp_path / "same")["version"] != page_of(site("another", "a", "other worker")[0])["version"]
    assert set(page["files"]) == {"index.html", "songs/index.json", "songs/moon/song.json", one["pictures"]["lake"]["address"]}
