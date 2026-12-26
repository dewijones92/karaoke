"""Two Mandarin speech recognisers write down what they hear, one line of the song at a time."""
import hashlib
import re
import tarfile
import urllib.request
from difflib import SequenceMatcher
from pathlib import Path

RATE = 16000
NEAR = [{"n", "l"}, {"z", "zh"}, {"c", "ch"}, {"s", "sh"}, {"b", "p"}, {"d", "t"}, {"g", "k"}, {"j", "q", "x"}, {"f", "h"}]
MODELS = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
FOLDER = Path.home() / ".cache" / "karaoke-listeners"
LISTENERS = {
    "FireRedASR2": ("sherpa-onnx-fire-red-asr2-zh_en-int8-2026-02-26", "43015b3f1643a5688b4821e8ed323473d38b798c4ec291471fe00df1bcfc4f1c"),
    "SenseVoice": ("sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09", "7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63"),
}


def fetch(name, digest):
    folder = FOLDER / name
    if not folder.exists():
        FOLDER.mkdir(parents=True, exist_ok=True)
        packed = FOLDER / f"{name}.tar.bz2"
        urllib.request.urlretrieve(f"{MODELS}{name}.tar.bz2", packed)
        with packed.open("rb") as file:
            found = hashlib.file_digest(file, "sha256").hexdigest()
        if found != digest:
            raise RuntimeError(f"{name} is not the file we expect: {found}")
        with tarfile.open(packed) as archive:
            archive.extractall(FOLDER, filter="data")
        packed.unlink()
    return folder


def listener(name):
    import sherpa_onnx

    folder = fetch(*LISTENERS[name])
    tokens = str(folder / "tokens.txt")
    if name == "SenseVoice":
        return sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(folder / "model.int8.onnx"), tokens=tokens, num_threads=4, language="zh")
    return sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
        encoder=str(folder / "encoder.int8.onnx"), decoder=str(folder / "decoder.int8.onnx"), tokens=tokens, num_threads=4
    )


def syllables(text):
    from pypinyin import lazy_pinyin

    return lazy_pinyin("".join(c for c in text if "\u4e00" <= c <= "\u9fff"), v_to_u=False)


def split(reading):
    first = re.match(r"[zcs]h|[bpmfdtnlgkhjqxrzcsyw]?", reading)[0]
    return first, reading[len(first) :]


def alike(one, other):
    """From 0 to 1: half for the start of the syllable, half for the rest, and half of each for a near miss."""
    (first, rest), (first2, rest2) = split(one), split(other)
    start = 0.5 if first == first2 else 0.25 if any(first in near and first2 in near for near in NEAR) else 0
    same_shape = rest and rest2 and (rest.rstrip("ng") == rest2.rstrip("ng") or rest[-2:] == rest2[-2:])
    return start + (0.5 if rest == rest2 else 0.25 if same_shape else 0)


def closeness(want, got):
    """From 0 to 1, how much two rows of syllables sound the same when they are laid beside each other as well as possible."""
    best = [[0.0] * (len(got) + 1) for _ in range(len(want) + 1)]
    for i, one in enumerate(want, 1):
        for j, other in enumerate(got, 1):
            best[i][j] = max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + alike(one, other))
    return 2 * best[-1][-1] / max(1, len(want) + len(got))


def recognised(want, got):
    """For every wanted syllable, whether it is among the heard ones, in order."""
    flags = [False] * len(want)
    for block in SequenceMatcher(None, want, got, autojunk=False).get_matching_blocks():
        for index in range(block.a, block.a + block.size):
            flags[index] = True
    return flags


def listen(audio, rate, windows):
    """What each listener writes for each window of (start, end) seconds."""
    from scipy.signal import resample_poly

    written = {}
    for name in LISTENERS:
        ear, written[name] = listener(name), []
        for start, end in windows:
            cut = audio[max(0, round(start * rate)) : round(end * rate)]
            sound = resample_poly(cut, RATE // 100, rate // 100).astype("float32")
            stream = ear.create_stream()
            stream.accept_waveform(RATE, sound)
            ear.decode_stream(stream)
            written[name].append(stream.result.text)
    return written
