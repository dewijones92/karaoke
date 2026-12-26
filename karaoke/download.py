"""Fetches a file for the build. A busy server or a lost connection is tried again, a missing or a wrong file is not."""
import hashlib
import http.client
import shutil
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

WAITS = (2, 8, 30, 60)
TIMEOUT = 60
BUSY = {408, 429}


def passing(error):
    return not isinstance(error, urllib.error.HTTPError) or error.code >= 500 or error.code in BUSY


def fetch(address, file):
    with urllib.request.urlopen(address, timeout=TIMEOUT) as answer, file.open("wb") as out:
        shutil.copyfileobj(answer, out)
        promised = int(answer.headers.get("Content-Length") or 0)
    if file.stat().st_size < promised:
        raise ConnectionError(f"only {file.stat().st_size} of {promised} bytes came")


def download(address, to, digest=None, waits=WAITS):
    """Puts the whole file at `to`, or nothing."""
    part = Path(f"{to}.part")
    for wait in (*waits, None):
        try:
            fetch(address, part)
            break
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError, ssl.SSLError) as error:
            part.unlink(missing_ok=True)
            if wait is None or not passing(error):
                raise
            print(f"dewidebug {address}: {error}, trying again in {wait} s", flush=True)
            time.sleep(wait)
    if digest:
        with part.open("rb") as file:
            found = hashlib.file_digest(file, "sha256").hexdigest()
        if found != digest:
            part.unlink()
            raise RuntimeError(f"{address} is not the file we expect: {found}")
    part.replace(to)


if __name__ == "__main__":
    download(*sys.argv[1:4])
