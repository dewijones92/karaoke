"""Refuses a site that GitHub Pages would refuse."""
import sys
from pathlib import Path

LIMIT = 1_000_000_000

if __name__ == "__main__":
    files = [f for f in Path(sys.argv[1]).rglob("*") if f.is_file()]
    total = sum(f.stat().st_size for f in files)
    for file in sorted(files, key=lambda f: -f.stat().st_size)[:8]:
        print(f"{file.stat().st_size / 1e6:8.1f} MB  {file}")
    print(f"{total / 1e6:8.1f} MB in {len(files)} files, the limit is {LIMIT / 1e6:.0f} MB")
    if total > LIMIT:
        sys.exit("too big for GitHub Pages")
