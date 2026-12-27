"""Where the colour, the dots and the lines should be at many moments, worked out apart from the page. A reader can test itself with it."""
import argparse
import json

from karaoke.score import load
from karaoke.site import songs


def sweep(line, time):
    """Whole syllables done, plus the part of the one being sung. It waits at the end of a syllable until the next one starts."""
    done = 0.0
    for number, syllable in enumerate(line["syllables"]):
        if time >= syllable["start"]:
            done = number + min(1.0, (time - syllable["start"]) / (syllable["end"] - syllable["start"]))
    return round(done, 4)


def moment(table, time):
    shown = [
        {"line": number, "place": line["place"], "sweep": sweep(line, time), "dots": sum(dot["from"] <= time < dot["until"] for dot in line["dots"])}
        for number, line in enumerate(table["lines"])
        if line["appears"] <= time < line["leaves"]
    ]
    return {"time": time, "lines": shown}


def expected(timing, step):
    return {
        "id": timing["id"],
        "about": "What is on screen at these seconds of the sound. `sweep` counts the coloured syllables of a line: 2.5 is the middle of the third one.",
        "speeds": {speed: [moment(table, round(at * step, 4)) for at in range(int(table["seconds"] / step) + 1)] for speed, table in timing["speeds"].items()},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--step", type=float, default=0.25)
    parser.add_argument("--only", choices=["expected"], help="leave out the times themselves")
    options = parser.parse_args()
    timings = [load(name).timing() for name in songs()]
    moments = [expected(timing, options.step) for timing in timings]
    print(json.dumps(moments if options.only else [{"timing": timing, "expected": each} for timing, each in zip(timings, moments)], ensure_ascii=False))
