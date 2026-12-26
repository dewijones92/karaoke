"""The singer's piano: accompaniment that leaves the tune to the voice, and a separate quiet guide of the tune."""
import math
import random

from karaoke.chords import at_or_above, bass, chord, voicing

GRACE_SECONDS = 0.10


def swell(beat, phrase=16):
    return 1 + 0.10 * math.sin(math.pi * ((beat % phrase) / phrase))


def play_tune(events, notes, clock, shift, loudness, rng):
    for note in notes:
        start, end = clock(note.beat), clock(note.beat + note.length)
        pitch, weight = note.pitch + shift, loudness(note.beat) * (1.05 if note.length >= 1 else 0.93)
        if note.grace is not None:
            events.append((start - GRACE_SECONDS, start + 0.04, note.grace + shift, weight * 0.7))
        if note.mordent:
            events.append((start, start + 0.085, pitch, weight))
            events.append((start + 0.075, start + 0.16, pitch + 2, weight * 0.8))
            events.append((start + 0.15, end, pitch, weight * 0.92))
        else:
            events.append((start + rng.gauss(0, 0.003), end + 0.03, pitch, weight))


def guide(song, speed, key):
    clock, rng = song.clock(speed), random.Random(11)
    events = []
    sung = [n for n in song.notes if n.sung]
    play_tune(events, sung, clock, song.data["tonic"] + key + 12, lambda beat: 70 * swell(beat), rng)
    return events


def tune_at(song, shift):
    """The pitches the accompaniment stays off at each beat: the note being started by the singer, there and an octave up."""
    taken = {}
    for note in song.notes:
        if note.sung:
            taken.setdefault(note.beat, set()).update((note.pitch + shift, note.pitch + shift + 12))
    return taken


def beside(pitch, taken, choices):
    """The nearest other note of the chord when the singer is starting this one."""
    free = [other for other in choices if other not in taken]
    return pitch if pitch not in taken else min(free, key=lambda other: abs(other - pitch), default=None)


def backing(song, speed, key):
    clock, rng = song.clock(speed), random.Random(2)
    shift = song.data["tonic"] + key
    events, previous, tune = [], None, tune_at(song, shift)

    def human():
        return rng.gauss(0, 0.004)

    def loud(beat):
        return song.bars[min(int(beat // song.beats_per_bar), len(song.bars) - 1)]["energy"] * swell(beat)

    solo = [n for n in song.notes if not n.sung] + song.extras
    play_tune(events, solo, clock, shift + 12, lambda beat: loud(beat) * 1.2, rng)
    play_tune(events, [n for n in solo if n.length >= 1 and n.section == "interlude"], clock, shift, lambda beat: loud(beat) * 0.62, rng)

    last = len(song.bars) - 1
    for index, bar in enumerate(song.bars):
        start = index * song.beats_per_bar
        names = bar["chords"]
        halves = [chord(names[0], shift), chord(names[-1], shift)]
        basses = [bass(names[0], shift), bass(names[-1], shift)]
        single = len(names) == 1
        texture = bar["texture"]
        big = texture == "full"
        resting = [n for n in song.notes if n.sung and start <= n.beat < start + song.beats_per_bar and n.length >= 3]
        if index == last:
            root = at_or_above(basses[0], 33)
            tower = [root]
            for step in (2, 0, 1, 2, 0, 1):
                tower.append(at_or_above(halves[0][step], tower[-1] + 2))
            for order, pitch in enumerate(tower):
                events.append((clock(start) + 0.13 * order, clock(start + 4) + 2.4, pitch, 52 - 2 * order))
            continue
        for half, notes in enumerate(halves):
            beat = start + 2 * half
            weight = loud(beat)
            root = at_or_above(basses[half], 33 if big else 36)
            fifth = at_or_above(notes[2], root + 4)
            octave = at_or_above(notes[0], root + 7)
            third = at_or_above(notes[1], octave + 2)
            upper = at_or_above(notes[2], third + 2)
            fresh = half == 0 or not single
            lift = clock(beat + (4 if single and half == 0 else 2)) + 0.05
            if fresh:
                figure = [root, fifth, octave, third]
            else:
                figure = [upper if upper <= 66 else third, third, octave, fifth]
            if texture == "sparse":
                figure = [figure[0], None, figure[2], figure[1] if fresh else figure[3]]
            for step, wanted in enumerate(figure):
                pitch = None if wanted is None else beside(wanted, tune.get(beat + step * 0.5, ()), [fifth, octave, third, upper])
                if pitch is not None:
                    accent = 0.84 if step == 0 and fresh else 0.54
                    events.append((clock(beat + step * 0.5) + human(), lift, pitch, weight * accent * rng.gauss(1, 0.03)))
            if big and fresh and root - 12 >= 25:
                events.append((clock(beat) - 0.008, lift, root - 12, weight * 0.58))
            if index < 2 and song.bars[0]["texture"] == "solo" and song.section_starts.get("intro") == 0:
                continue
            hits = {"sparse": [(1, 0.44)], "flow": [(0, 0.44), (1.5, 0.36)], "full": [(0, 0.52), (1, 0.34), (1.5, 0.42)], "solo": [(1, 0.40)]}[texture]
            taken = set().union(*(tune.get(beat + offset, ()) for offset, _ in hits))
            shape = previous = voicing(notes, 57, 74, 3 if texture != "sparse" else 2, previous, taken)
            for offset, accent in hits:
                for order, pitch in enumerate(shape):
                    events.append((clock(beat + offset) + 0.004 * order + human(), lift, pitch, weight * accent * rng.gauss(1, 0.03)))
        if resting and bar["section"] not in ("coda",):
            answer(events, tune, resting[0], start + song.beats_per_bar, halves[1], clock, loud, rng, rising=index % 8 < 4)
    return events


def answer(events, taken, note, bar_end, notes, clock, loud, rng, rising):
    ladder = [m for m in range(72, 96) if m % 12 in notes[:3]][:5]
    if not rising:
        ladder = ladder[::-1]
    free_from = note.beat + 1
    for step, pitch in enumerate(ladder[:4]):
        at = free_from + step * 0.5
        if at >= min(note.beat + note.length, bar_end):
            break
        pitch = beside(pitch, taken.get(at, ()), ladder)
        events.append((clock(at) + rng.gauss(0, 0.004), clock(note.beat + note.length + 0.4), pitch, loud(at) * (0.50 - 0.03 * step)))
