# 卡拉 OK 🎤🌙

A karaoke page for the browser that looks like a classic Taiwanese karaoke video. The voice, the piano and a quiet guide of
the tune are separate tracks, mixed live, so anyone can turn the singer down and sing instead.

**The page:** https://dewijones92.github.io/karaoke/

- 🎚️ Sliders for the voice, the piano and the guide, and one button that turns the singer on or off
- 🎹 Three keys and two speeds, each one played and sung afresh, never stretched
- 🔴 Dots that count you in, pinyin over every character, and a colour sweep that follows every note
- ⬇️ The song as MP4 and MP3, with and without the singer
- 📺 Works on a phone, a laptop and a TV, with no accounts, no tracking and nothing loaded from anywhere else

## Add a song

A song is a folder. The code and the workflow find it by themselves.

1. Make `songs/<id>/song.json`. Copy `songs/moon/song.json` and change it.
2. Put its pictures in `songs/<id>/pictures/<name>.jpg`, 16:9, about 1344×756.
3. Open a pull request. The build sings, plays, draws, films and checks it, and leaves the finished site as the `site`
   artifact.

| In `song.json` | What it means |
|---|---|
| `added` | The day it was added, `2026-12-26`. The page opens with the oldest song. |
| `tonic` | Where "1" is, in semitones above C. |
| `tempo.speeds` | Beats per minute for each speed. `ease` slows the ending down, after the last sung note: the singer keeps one tempo. |
| `keys` | Semitones up or down for each key button. |
| `sections[].bars` | The tune in number notation, one string per bar, `note:beats`. `5,` is an octave down, `1'` an octave up, `b6` flat, `r` a rest. |
| `*3:1` | A note for the piano only, nobody sings it. |
| `5,/1:1.5` and `~6:.5` | A grace note and a mordent. The guide plays them, the singer does not. |
| `sections[].chords` | The chords of each bar, written as if in C. |
| `sections[].texture`, `energy` | How busy (`sparse`, `flow`, `full`, `solo`) and how loud the piano is. |
| `sections[].id` | A name. In a section called `interlude` the piano doubles the tune an octave lower. |
| `sections[].countIn` | Dots before the singer comes in. |
| `lines[].text`, `pinyin` | The words, a space between characters. A `~` after a character gives it one more note. |
| `pictures`, `lines[].picture` | The pictures, the point each one keeps in view, and which one a line shows. |

The build stops with a clear message when a bar has the wrong length, when notes and words do not match up, or when the
tempo eases while somebody still sings.

With two songs or more the page shows a list to choose from. `?song=<id>` after the address opens one directly.

## How it is built

```
songs/<id>/song.json ── karaoke/score.py ──► one timing table ──► the page, the singer, the piano and the video
```

| Part | Made by |
|---|---|
| Voice | `karaoke/chiaki.py`: the CHiAKi voicebank in OpenUtau, run without a screen |
| Piano and guide | `karaoke/arrange.py` writes the notes from the chords, `karaoke/piano.py` plays them on recorded piano strings |
| Levels, MP3 | `karaoke/tracks.py`: every track of one speed and key has the same number of samples |
| Page | `web/`: plain HTML, CSS and JavaScript, no framework |
| Video | `video/render.mjs` draws with the page's own `web/stage.js`, so the film and the page cannot drift apart |

Everything runs in GitHub Actions (`.github/workflows/build.yml`). A merge to `main` publishes the page.

## How it is checked

- **Singing** (`karaoke/measure.py`): pitch of every note, octave slips, when each line starts, silence where nobody
  sings, clipping, and what two Mandarin speech recognisers (`karaoke/listen.py`) hear in each line. After a bad result
  the song is sung again, up to three takes, and then the build stops. These numbers cannot say whether it is moving or
  pleasant. Only a listener can.
- **Page** (`tests/e2e/`): a real browser checks that the tracks stay together after play, pause, a jump and a change of
  speed, that the singer can be silenced alone, that the colour is where the voice is, that every download plays, and
  that nothing overlaps on a phone, a laptop or a TV.

## Credits and licences

**The song** 〈月亮代表我的心〉: words by 孫儀 (Sun Yi), music by 翁清溪 (Weng Ching-hsi). It belongs to its owners. Nothing in
this repository gives you any right to it, and the code licence does not cover it. The arrangement and the
recording here were made from scratch.

| What | From | Licence |
|---|---|---|
| Code | this repository | [MIT](LICENSE), the code only |
| Voice | **Vocal: CHiAKi (DiffSinger)**, 千亞紀, a synthetic voice its creator built from their own voice, with recordings by their team | [CHiAKi's terms](https://chiaki.ch/en/character/chiaki). Songs made with it may be published, with this credit. Pretending to be the singer, and passing on the voicebank by itself, are not allowed. The voicebank is not in this repository. |
| Singing program | [OpenUtau-chiaki](https://github.com/chiakich/OpenUtau-chiaki) | used in the build, not included |
| Piano | [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander) by Alexander Holm, shortened and re-encoded | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| Letters | [Noto Sans TC and Noto Sans](https://fonts.google.com/noto), [Huninn 粉圓](https://github.com/justfont/Huninn) | [SIL Open Font License](https://openfontlicense.org) |
| Pictures | made with Google's image model for this page. They show no real people. | |
