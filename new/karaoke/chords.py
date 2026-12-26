"""Chord names, and hand shapes that move as little as possible from one chord to the next."""
from itertools import combinations

ROOTS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
QUALITIES = {
    "": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "m7": (0, 3, 7, 10), "M7": (0, 4, 7, 11),
    "m6": (0, 3, 7, 9), "sus": (0, 5, 7), "7sus": (0, 5, 7, 10), "dim": (0, 3, 6), "6": (0, 4, 7, 9),
}


def chord(name, shift=0):
    name = name.partition("/")[0]
    size = 2 if name[1:2] in ("#", "b") else 1
    root = ROOTS[name[0]] + {"#": 1, "b": -1}.get(name[1:2], 0)
    return [(root + shift + step) % 12 for step in QUALITIES[name[size:]]]


def bass(name, shift=0):
    """The lowest note: the one after the stroke in C/E, or else the root."""
    return chord(name.partition("/")[2] or name, shift)[0]


def at_or_above(pitch_class, floor):
    return floor + (pitch_class - floor) % 12


def voicing(pitch_classes, low, high, count, previous=None, taken=()):
    choices = [m for m in range(low, high + 1) if m % 12 in pitch_classes and m not in taken]
    centre = sum(previous) / len(previous) if previous else (low + high) / 2
    best = None
    for shape in combinations(choices, min(count, len(choices))):
        if shape[-1] - shape[0] > 14 or any(b - a in (1, 13) for a, b in combinations(shape, 2)):
            continue
        sounded = {m % 12 for m in shape}
        cost = 6 * (count - len(sounded)) + (0 if pitch_classes[1] in sounded else 8) + 1.2 * abs(sum(shape) / len(shape) - centre)
        if best is None or cost < best[0]:
            best = (cost, shape)
    return list(best[1]) if best else choices[-count:]
