"""Puts the page, the fonts, the timing table and the pictures into one static folder."""
import argparse
import hashlib
import json
import os
import re
import shutil
import urllib.parse
from pathlib import Path

from karaoke.download import download
from karaoke.score import ROOT, load

FONTS_COMMIT = "d50d12f162efc7bde4ce60f64b03949c56c9f317"
FONTS = {
    "sans": ("ofl/notosanstc/NotoSansTC[wght].ttf", {"wght": 900}),
    "latin": ("ofl/notosans/NotoSans[wdth,wght].ttf", {"wght": 600, "wdth": 100}),
    "round": ("ofl/huninn/Huninn-Regular.ttf", None),
}
PINYIN = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿ"
FILES = [
    ("vocals.mp4", "videoVocals", "有人聲.mp4"),
    ("karaoke.mp4", "videoKaraoke", "伴唱.mp4"),
    ("vocals.mp3", "musicVocals", "有人聲.mp3"),
    ("karaoke.mp3", "musicKaraoke", "伴唱.mp3"),
]


def songs(root=ROOT / "songs"):
    """Oldest first, so a new song never takes the place of the one the page opens with."""
    added = {p.parent.name: json.loads(p.read_text("utf8"))["added"] for p in Path(root).glob("*/song.json")}
    return sorted(added, key=lambda name: (added[name], name))


def letters():
    text = {chr(c) for c in range(32, 127)} | set(PINYIN) | set("，。、：；！？（）「」・／—…♪｜　↔")
    for name in songs():
        text |= set((ROOT / "songs" / name / "song.json").read_text("utf8"))
    text |= set((ROOT / "web" / "strings.js").read_text("utf8"))
    return "".join(sorted(c for c in text if ord(c) >= 32 and ord(c) < 0x1F000))


def fonts_key():
    """Changes only when other font files are wanted."""
    return hashlib.sha256(json.dumps([FONTS_COMMIT, sorted(path for path, _ in FONTS.values())]).encode()).hexdigest()[:16]


def fonts(source, web, plain):
    from fontTools import subset
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer

    text = letters()
    for folder in (source, web, plain):
        folder.mkdir(parents=True, exist_ok=True)
    for name, (path, axes) in FONTS.items():
        original = source / f"{name}-{FONTS_COMMIT[:8]}.ttf"
        if not original.exists():
            download(f"https://raw.githubusercontent.com/google/fonts/{FONTS_COMMIT}/{urllib.parse.quote(path)}", original)
        font = TTFont(original)
        if axes:
            font = instancer.instantiateVariableFont(font, axes)
        options = subset.Options(layout_features=["*"], notdef_outline=True)
        cutter = subset.Subsetter(options)
        cutter.populate(text=text)
        missing = [c for c in cut_needed(name, text) if ord(c) not in font.getBestCmap()]
        if missing:
            raise RuntimeError(f"{name} has no glyph for {''.join(missing)}")
        cutter.subset(font)
        font.save(plain / f"{name}.ttf")
        font.flavor = "woff2"
        font.save(web / f"{name}.woff2")
        print(name, (web / f"{name}.woff2").stat().st_size, "bytes", flush=True)


def cut_needed(name, text):
    if name == "latin":
        return PINYIN[:24]
    return [c for c in text if re.match(r"[\u4e00-\u9fff]", c)]


def assemble(out, source):
    out = Path(out)
    for item in (ROOT / "web").iterdir():
        shutil.copy(item, out / item.name) if item.is_file() else None
    fonts(Path(source), out / "fonts", Path(source) / "plain")
    (out / "songs").mkdir(exist_ok=True)
    (out / "songs" / "index.json").write_text(json.dumps({"songs": [on_the_list(load(name)) for name in songs()]}, ensure_ascii=False), "utf8")
    (out / "version.json").write_text(json.dumps({"commit": os.environ.get("GITHUB_SHA", "")}), "utf8")
    (out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", "utf8")
    (out / ".nojekyll").write_text("", "utf8")
    for name in songs():
        song, folder = load(name), out / "songs" / name
        (folder / "pictures").mkdir(parents=True, exist_ok=True)
        for picture in song.data["pictures"]:
            shutil.copy(song.folder / "pictures" / f"{picture}.jpg", folder / "pictures")
        describe(song, folder)


def on_the_list(song):
    first = song.timing()["speeds"]["normal"]["pictures"][0]["picture"]
    return {"id": song.id, "title": song.data["title"], "seconds": song.seconds("normal"), "picture": f"songs/{song.id}/pictures/{first}.jpg"}


def describe(song, folder):
    timing = song.timing()
    timing["downloads"] = []
    for file, label, ending in FILES:
        path = folder / "download" / f"{song.id}-{file}"
        if path.exists():
            timing["downloads"].append({"file": path.name, "label": label, "saveAs": f"{song.data['title']['zh']}-{ending}", "bytes": path.stat().st_size})
    (folder / "song.json").write_text(json.dumps(timing, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="dist")
    parser.add_argument("--fonts", default="build/fonts")
    parser.add_argument("--describe-only", action="store_true")
    options = parser.parse_args()
    if options.describe_only:
        for name in songs():
            describe(load(name), Path(options.out) / "songs" / name)
    else:
        assemble(options.out, options.fonts)
