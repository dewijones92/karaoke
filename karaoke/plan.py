"""Tells the build which songs there are, so that adding a song never means editing the workflow."""
import argparse
import json

from karaoke.score import load
from karaoke.site import songs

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


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--moments", metavar="SONG")
    parser.add_argument("--title", metavar="SONG")
    options = parser.parse_args()
    if options.moments:
        print(*moments(options.moments))
    elif options.title:
        print(load(options.title).data["title"]["zh"])
    else:
        for name, value in jobs().items():
            print(f"{name}={json.dumps(value)}")
