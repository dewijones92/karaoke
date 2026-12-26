"""One-off: does the closeness of sounds tell the right line from a wrong one, however famous the song?"""
import json
import statistics
from pypinyin import Style, lazy_pinyin

LIKE = [set("nl"), {"z", "zh"}, {"c", "ch"}, {"s", "sh"}, {"b", "p"}, {"d", "t"}, {"g", "k"}, {"j", "q", "x"}, {"f", "h"}]


def sounds(text):
    text = "".join(c for c in text if "\u4e00" <= c <= "\u9fff")
    return list(zip(lazy_pinyin(text, style=Style.INITIALS, strict=False), lazy_pinyin(text, style=Style.FINALS, strict=False)))


def alike(a, b):
    first = 0.5 if a[0] == b[0] else 0.25 if any(a[0] in s and b[0] in s for s in LIKE) else 0
    last = 0.5 if a[1] == b[1] else 0.25 if a[1] and b[1] and (a[1].rstrip("ng") == b[1].rstrip("ng") or a[1][-2:] == b[1][-2:]) else 0
    return first + last


def closeness(want, got):
    best = [[0.0] * (len(got) + 1) for _ in range(len(want) + 1)]
    for i, a in enumerate(want, 1):
        for j, b in enumerate(got, 1):
            best[i][j] = max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + alike(a, b))
    return 2 * best[-1][-1] / max(1, len(want) + len(got))


for name, takes in sorted(json.load(open("heard.json")).items()):
    for take in takes:
        wanted = {row[0]: sounds(row[0]) for row in take}
        right, wrong, first, lost = [], [], 0, []
        for want, *texts in take:
            heard = [sounds(t) for t in texts]
            score = {w: max(closeness(s, h) for h in heard) for w, s in wanted.items()}
            others = [v for w, v in score.items() if w != want]
            right.append(score[want]); wrong.append(statistics.mean(others))
            if score[want] >= max(others): first += 1
            else: lost.append(want)
        print(f"RESULT {name}: right line {statistics.mean(right):.2f} (lowest {min(right):.2f}), other lines {statistics.mean(wrong):.2f}, picked right {first}/{len(take)} lost {' '.join(lost)}")
