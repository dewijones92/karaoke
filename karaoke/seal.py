"""The last step of the build: names that change with the content, and a list of what the page needs without internet."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

from karaoke.score import load
from karaoke.site import songs
from karaoke.tracks import PIECE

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


def tracks(site, base):
    """Where every piece is: {"normal+0": {"vocals": [first, second, ...]}}, so that no reader has to build a name."""
    found = {}
    for piece in sorted((site / base / "audio").glob("*/*.mp3"), key=lambda f: int(f.stem.split(".")[1])):
        found.setdefault(piece.parent.name, {}).setdefault(piece.stem.split(".")[0], []).append(piece.relative_to(site).as_posix())
    return found


def seal_song(site, song):
    folder = site / "songs" / song.id
    timing = json.loads((folder / "song.json").read_text("utf8"))
    files = sorted(f for name in ("audio", "pictures") for f in (folder / name).rglob("*") if f.is_file())
    mark = digest((folder / "song.json").read_bytes(), *(part for f in files for part in (str(f.relative_to(folder)).encode(), f.read_bytes())))[:12]
    size = sum(f.stat().st_size for f in files)
    (folder / mark).mkdir()
    for name in ("audio", "pictures"):
        shutil.move(folder / name, folder / mark / name)
    base = f"songs/{song.id}/{mark}"
    timing.update(mark=mark, bytes=size, piece=PIECE, tracks=tracks(site, base))
    for name, picture in timing["pictures"].items():
        picture["address"] = f"{base}/pictures/{name}.webp"
    for download in timing["downloads"]:
        download["address"] = f"songs/{song.id}/download/{download['file']}"
    (folder / "song.json").write_text(json.dumps(timing, ensure_ascii=False, separators=(",", ":")), "utf8")
    first = timing["speeds"]["normal"]["pictures"][0]["picture"]
    return {"id": song.id, "data": f"songs/{song.id}/song.json", "title": timing["title"], "seconds": timing["speeds"]["normal"]["seconds"], "picture": f"{base}/pictures/{first}.webp", "mark": mark, "bytes": size}


def page_files(site, cards):
    outside = [f for f in site.rglob("*") if f.is_file() and f.name not in NOT_THE_PAGE and f.relative_to(site).parts[0] != "songs"]
    listed = [site / "songs" / "index.json", *(site / "songs" / card["id"] / "song.json" for card in cards), *(site / card["picture"] for card in cards)]
    return {f.relative_to(site).as_posix(): digest(f.read_bytes()) for f in sorted(outside + listed)}


def seal(site):
    site = Path(site)
    cards = []
    for name in songs():
        shrink(site / "songs" / name / "pictures")
        cards.append(seal_song(site, load(name)))
    (site / "songs" / "index.json").write_text(json.dumps({"songs": cards}, ensure_ascii=False), "utf8")
    files = page_files(site, cards)
    worker = site / "sw.js"
    page = {"version": digest(json.dumps(files, sort_keys=True).encode(), worker.read_bytes())[:12], "files": files}
    worker.write_text(f"const PAGE = {json.dumps(page, ensure_ascii=False)};\n" + worker.read_text("utf8"), "utf8")
    print("dewidebug sealed", page["version"], len(files), "files for the page,", *(f"{card['id']} {card['mark']} {card['bytes'] / 1e6:.0f} MB" for card in cards))


if __name__ == "__main__":
    seal(sys.argv[1])
