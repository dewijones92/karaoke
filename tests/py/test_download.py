import hashlib
import socket
import threading
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from karaoke import download as downloads
from karaoke.download import WAITS, download

SOUND = b"a whole file"
SHORT = "short"


@pytest.fixture
def waited(monkeypatch):
    waits = []
    monkeypatch.setattr(downloads.time, "sleep", waits.append)
    return waits


@pytest.fixture
def server():
    answers, asked = [], []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            answer = answers.pop(0)
            self.send_response(200 if answer == SHORT else answer)
            self.send_header("Content-Length", str(len(SOUND)))
            self.end_headers()
            self.wfile.write(SOUND[:4] if answer == SHORT else SOUND)

        def log_message(self, *_):
            pass

    running = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=running.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{running.server_port}/font.ttf", answers, asked
    running.shutdown()
    running.server_close()


def test_a_busy_server_or_a_lost_connection_is_tried_again(server, waited, tmp_path):
    address, answers, asked = server
    answers += [503, 429, SHORT, 200]
    download(address, tmp_path / "font.ttf", hashlib.sha256(SOUND).hexdigest())
    assert (tmp_path / "font.ttf").read_bytes() == SOUND
    assert len(asked) == 4
    assert waited == list(WAITS[:3]) == sorted(set(waited))
    assert [file.name for file in tmp_path.iterdir()] == ["font.ttf"]


def test_a_missing_file_stops_the_build_at_once(server, waited, tmp_path):
    address, answers, asked = server
    answers += [404, 200]
    with pytest.raises(urllib.error.HTTPError):
        download(address, tmp_path / "font.ttf")
    assert (len(asked), waited, list(tmp_path.iterdir())) == (1, [], [])


def test_a_wrong_file_stops_the_build_at_once(server, waited, tmp_path):
    address, answers, asked = server
    answers += [200, 200]
    with pytest.raises(RuntimeError, match="not the file we expect"):
        download(address, tmp_path / "font.ttf", "0" * 64)
    assert (len(asked), waited, list(tmp_path.iterdir())) == (1, [], [])


def test_a_server_that_stays_away_stops_the_build_in_the_end(waited, tmp_path):
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        with pytest.raises(urllib.error.URLError):
            download(f"http://127.0.0.1:{taken.getsockname()[1]}/font.ttf", tmp_path / "font.ttf")
    assert waited == list(WAITS)
