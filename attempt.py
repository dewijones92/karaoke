"""One-off experiment: what makes the words clear, and how much do the listeners rely on knowing a song?"""
import json, random, sys
from pathlib import Path
import soundfile
from karaoke import chiaki, measure
from karaoke.score import Song, load

song_id, variant, what = sys.argv[1:4]
speed, key = ("normal", 0) if variant == "0" else ("normal", int(variant))
data = json.loads((load(song_id).folder / "song.json").read_text("utf8"))
steps = {}
if what.startswith("tension"):
    data["voice"]["tension"] = {name: int(what[7:]) for name in data["voice"]["tension"]}
if what == "shuffled":
    sung = [(c, p) for l in data["lines"] for c, p in zip(l["text"].replace("~", "").split(), l["pinyin"].split())]
    random.Random(5).shuffle(sung)
    for l in data["lines"]:
        slurs = [t.count("~") for t in l["text"].split()]
        mine = [sung.pop() for _ in slurs]
        l["text"] = " ".join(c + "~" * s for (c, _), s in zip(mine, slurs))
        l["pinyin"] = " ".join(p for _, p in mine)
if what == "up":
    data["tonic"] += 3; data["voice"]["tonic"] += 3
folder = Path("attempt"); folder.mkdir(exist_ok=True)
(folder / "song.json").write_text(json.dumps(data, ensure_ascii=False), "utf8")
song = Song(folder)
if what == "crisp":
    plain_project = chiaki.project
    def project(*a):
        out = plain_project(*a)
        for note, after in zip(out["notes"], out["notes"][1:]):
            if after["lyric"] != "+" and note["position"] + note["duration"] == after["position"]:
                note["duration"] -= min(48, note["duration"] // 5)
        return out
    chiaki.project = project
if what == "fine":
    chiaki.STEPS[:] = ["--steps", "50", "--steps-variance", "100", "--steps-pitch", "50"]
dry = chiaki.sing(song, speed, key, "openutau", "attempt/out", 1)
audio, rate = soundfile.read(dry, dtype="float32", always_2d=True)
r = measure.summary(song, audio.mean(axis=1), rate, speed, key, hear=True)
u = r["understood"]
print(f"RESULT {song_id} {variant} {what}: median {r['medianAbsoluteCents']:.1f} entry {r['worstEntryMs']:.0f} missed {list(u['missedBy'].values())} both {u['missedByAll']} worst {u['worstLineMissedByAll']}")
for row in r["words"]: print("LINE", row["line"], row["want"], *row["heard"].values(), sep=" | ")
