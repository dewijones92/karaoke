"""Tells the build which songs there are, so that adding a song never means editing the workflow."""
import argparse
import hashlib
import json

from karaoke.score import ROOT, load, variant
from karaoke.site import fonts_key, songs

VIDEO_PARTS = 4


def variants(song):
    return [f"{speed}{key:+d}" for speed in song.data["tempo"]["speeds"] for key in song.data["keys"].values()]


def jobs():
    return {
        "tracks": [{"song": name, "variant": each} for name in songs() for each in variants(load(name))],
        "video": [{"song": name, "part": part, "of": VIDEO_PARTS} for name in songs() for part in range(VIDEO_PARTS)],
    }


def moments(name):
    """One second to look at in every section: a little after its first note."""
    return [round(section["at"] + 4, 1) for section in load(name).timing()["speeds"]["normal"]["sections"]]


def voice_key(song, each):
    """Changes only when the singer would be given something else to sing, or be asked in another way."""
    from karaoke.chiaki import project

    if "vocals" not in song.stems:
        return "nobody"
    speed, key = variant(each)
    score = json.dumps([project(song, speed, key, "singer"), song.seconds(speed), song.data["tempo"]["leadSeconds"]], sort_keys=True)
    return hashlib.sha256(score.encode() + (ROOT / "karaoke" / "chiaki.py").read_bytes()).hexdigest()[:16]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--moments", metavar="SONG")
    parser.add_argument("--title", metavar="SONG")
    parser.add_argument("--voice-key", nargs=2, metavar=("SONG", "VARIANT"))
    options = parser.parse_args()
    if options.moments:
        print(*moments(options.moments))
    elif options.voice_key:
        print(voice_key(load(options.voice_key[0]), options.voice_key[1]))
    elif options.title:
        print(load(options.title).data["title"]["zh"])
    else:
        for name, value in jobs().items():
            print(f"{name}={json.dumps(value)}")
        print(f"fonts={fonts_key()}")
