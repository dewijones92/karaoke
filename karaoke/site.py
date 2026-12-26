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
from karaoke.score import ROOT, SONGS, load

FONTS_COMMIT = "d50d12f162efc7bde4ce60f64b03949c56c9f317"
FONTS = {
    "sans": ("ofl/notosanstc/NotoSansTC[wght].ttf", {"wght": 900}),
    "latin": ("ofl/notosans/NotoSans[wdth,wght].ttf", {"wght": 600, "wdth": 100}),
    "round": ("ofl/huninn/Huninn-Regular.ttf", None),
}
PINYIN = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿ"


def songs(root=SONGS):
    """Oldest first, so a new song never takes the place of the one the page opens with."""
    added = {p.parent.name: json.loads(p.read_text("utf8"))["added"] for p in Path(root).glob("*/song.json")}
    return sorted(added, key=lambda name: (added[name], name))


def letters():
    text = {chr(c) for c in range(32, 127)} | set(PINYIN) | set("，。、：；！？（）「」・／—…♪｜　↔")
    for name in songs():
        text |= set((SONGS / name / "song.json").read_text("utf8"))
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
    (out / "version.json").write_text(json.dumps({"commit": os.environ.get("GITHUB_SHA", "")}), "utf8")
    (out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", "utf8")
    (out / ".nojekyll").write_text("", "utf8")
    for name in songs():
        song, folder = load(name), out / "songs" / name
        (folder / "pictures").mkdir(parents=True, exist_ok=True)
        for picture in song.data["pictures"]:
            shutil.copy(song.folder / "pictures" / f"{picture}.jpg", folder / "pictures")
        (folder / "song.json").write_text(json.dumps(song.timing(), ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="dist")
    parser.add_argument("--fonts", default="build/fonts")
    options = parser.parse_args()
    assemble(options.out, options.fonts)
