"""The last step of the build: names that change with the content, and a list of what the page needs without internet."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

from karaoke.score import FORMAT, load
from karaoke.site import songs
from karaoke.tracks import RATE, spans_of

KINDS = [("film", "mp4", "video/mp4"), ("sound", "mp3", "audio/mpeg")]
MIXES = [("withSinger", "vocals", "有人聲"), ("withoutSinger", "karaoke", "伴唱")]
STEMS = [("voice", "vocals", 1), ("piano", "piano", 2), ("guide", "guide", 1)]
MP3_SILENCE = 1105
NOT_THE_PAGE = {"sw.js", "version.json", "robots.txt", ".nojekyll"}


def digest(*parts):
    total = hashlib.sha256()
    for part in parts:
        total.update(part)
    return total.hexdigest()


def shrink(pictures):
    for picture in sorted(pictures.glob("*.jpg")):
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(picture), "-c:v", "libwebp", "-quality", "82", "-compression_level", "6", str(picture.with_suffix(".webp"))], check=True)
        picture.unlink()


def finished(folder, timing):
    """The films and mixes there are, for somebody who only wants to play one."""
    out = []
    for kind, ending, media in KINDS:
        for content, stem, words in MIXES:
            file = folder / "download" / f"{timing['id']}-{stem}.{ending}"
            if file.exists():
                out.append({
                    "address": file.relative_to(folder).as_posix(), "bytes": file.stat().st_size, "type": media, "seconds": timing["speeds"]["normal"]["seconds"], "songStartsAt": 0,
                    "kind": kind, "content": content, "speed": "normal", "key": "original", "saveAs": f"{timing['title']['zh']}-{words}.{ending}",
                })
    return out


def tracks(folder, mark, timing):
    """Every part of the sound apart, and where each of its pieces is and what it covers."""
    out = []
    for speed, table in timing["speeds"].items():
        total = round(table["seconds"] * RATE)
        for key, shift in timing["keys"].items():
            for content, stem, channels in STEMS:
                files = sorted((folder / mark / "audio" / f"{speed}{shift:+d}").glob(f"{stem}.*.mp3"), key=lambda f: int(f.stem.split(".")[1]))
                if files:
                    spans = zip(files, spans_of(total), strict=True)
                    pieces = [{"address": f.relative_to(folder).as_posix(), "bytes": f.stat().st_size, "from": start, "samples": end - start} for f, (start, end) in spans]
                    out.append({
                        "content": content, "speed": speed, "key": key, "type": "audio/mpeg", "seconds": table["seconds"], "samples": total, "sampleRate": RATE,
                        "channels": channels, "cutAtStart": MP3_SILENCE, "pieces": pieces,
                    })
    return out


def seal_song(site, song):
    folder = site / "songs" / song.id
    timing = json.loads((folder / "song.json").read_text("utf8"))
    files = sorted(f for name in ("audio", "pictures") for f in (folder / name).rglob("*") if f.is_file())
    mark = digest((folder / "song.json").read_bytes(), *(part for f in files for part in (str(f.relative_to(folder)).encode(), f.read_bytes())))[:12]
    size = sum(f.stat().st_size for f in files)
    (folder / mark).mkdir()
    for name in ("audio", "pictures"):
        shutil.move(folder / name, folder / mark / name)
    for name, picture in timing["pictures"].items():
        picture["address"] = f"{mark}/pictures/{name}.webp"
    timing.update(mark=mark, bytes=size, files=finished(folder, timing), tracks=tracks(folder, mark, timing))
    (folder / "song.json").write_text(json.dumps(timing, ensure_ascii=False, separators=(",", ":")), "utf8")
    normal = timing["speeds"]["normal"]
    cover = timing["pictures"][normal["pictures"][0]["picture"]]["address"]
    return {
        "id": song.id, "title": timing["title"], "credit": timing["credit"], "seconds": normal["seconds"],
        "picture": f"{song.id}/{cover}", "data": f"{song.id}/song.json", "mark": mark, "bytes": size,
    }


def page_files(site, cards):
    outside = [f for f in site.rglob("*") if f.is_file() and f.name not in NOT_THE_PAGE and f.relative_to(site).parts[0] != "songs"]
    listed = [site / "songs" / "index.json", *(site / "songs" / card["id"] / "song.json" for card in cards), *(site / "songs" / card["picture"] for card in cards)]
    return {f.relative_to(site).as_posix(): digest(f.read_bytes()) for f in sorted(outside + listed)}


def seal(site):
    site = Path(site)
    cards = []
    for name in songs():
        shrink(site / "songs" / name / "pictures")
        cards.append(seal_song(site, load(name)))
    (site / "songs" / "index.json").write_text(json.dumps({"format": FORMAT, "songs": cards}, ensure_ascii=False), "utf8")
    files = page_files(site, cards)
    worker = site / "sw.js"
    page = {"version": digest(json.dumps(files, sort_keys=True).encode(), worker.read_bytes())[:12], "files": files}
    worker.write_text(f"const PAGE = {json.dumps(page, ensure_ascii=False)};\n" + worker.read_text("utf8"), "utf8")
    print("dewidebug sealed", page["version"], len(files), "files for the page,", *(f"{card['id']} {card['mark']} {card['bytes'] / 1e6:.0f} MB" for card in cards))


if __name__ == "__main__":
    seal(sys.argv[1])
