"""Sings every wanted speed and key of a song with CHiAKi: normal+0 is the normal speed in the original key."""
import argparse
import re

from karaoke.chiaki import sing
from karaoke.score import load


def variant(name):
    match = re.fullmatch(r"([a-z]+)([+-]\d+)", name)
    if not match:
        raise ValueError(f"not a variant: {name}")
    return match[1], int(match[2])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--song", default="moon")
    parser.add_argument("--home", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--variants", nargs="+", required=True)
    options = parser.parse_args()
    song = load(options.song)
    for name in options.variants:
        sing(song, *variant(name), options.home, options.out)
