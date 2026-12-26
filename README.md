# 卡拉 OK 🎤🌙

A karaoke page for the browser that looks like a classic Taiwanese karaoke video. The voice, the piano and a quiet guide of
the tune are separate tracks, mixed live, so anyone can turn the singer down and sing instead.

**The page:** https://dewijones92.github.io/karaoke/

- 🎚️ Sliders for the voice, the piano and the guide, and one button that turns the singer on or off
- 🎹 Three keys and two speeds, each one played and sung afresh, never stretched
- 🔴 Dots that count you in, pinyin over every character, and a colour sweep that follows every note
- 🎶 A list of songs with a big picture, the title and the length of each one
- ⬇️ The song as MP4 and MP3, with and without the singer
- 📲 Goes on the home screen like an app, and a saved song can be sung without internet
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
| `listenersKnowIt` | `false` for words that the speech recognisers cannot know from memory. Every line must still sound most like its own words, but the count of missed syllables no longer stops the build. See `CLAUDE.md`. |
| `tonic` | Where "1" is, in semitones above C. |
| `tempo.speeds` | Beats per minute for each speed. `ease` slows the ending down, after the last sung note: the singer keeps one tempo. |
| `keys` | Semitones up or down for each key button. |
| `sections[].bars` | The tune in number notation, one string per bar, `note:beats`. `5,` is an octave down, `1'` an octave up, `b6` flat, `r` a rest. |
| `-:2` | Hold the note before it, also over a bar line. |
| `1:2/3` | A length can be a fraction, for three notes in the time of two. |
| `*3:1` | A note for the piano only, nobody sings it. |
| `5,/1:1.5` and `~6:.5` | A grace note and a mordent. The guide plays them, the singer does not. |
| `sections[].chords` | One or two chords for each bar, written as if in C. `C/E` is C with E at the bottom. |
| `voice` | How the singer sounds. Leave it out for a song with piano and moving words only. |
| `sections[].texture`, `energy` | How busy (`sparse`, `flow`, `full`, `solo`) and how loud the piano is. |
| `sections[].id` | A name. In a section called `interlude` the piano doubles the tune an octave lower. |
| `sections[].countIn` | Dots before the singer comes in, also when the first words come up to a bar early. |
| `credits` | Who wrote the `words` and the `music`, apart, for other apps. `credit` is the same as one line to show. |
| `lines[].text`, `pinyin` | The words, a space between characters. A `~` after a character gives it one more note. A `\|` between two characters is a pause: it leaves a gap on the screen and takes no note and no pinyin. A song in words instead of characters has no `pinyin`, and `-` joins the syllables of a word: `twin- kle lit- tle star`. The singer needs pinyin, so such a song has no `voice`. |
| `pictures`, `lines[].picture` | The pictures, the point each one keeps in view, and which one a line shows. |

The build stops with a clear message when a bar has the wrong length, when notes and words do not match up, or when the
tempo eases while somebody still sings.

`?songs` after the address is the list of songs, and `?song=<id>` opens one directly. The address alone opens the oldest song.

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
| Pieces | `karaoke/tracks.py` cuts every track into 20-second files that overlap by a quarter of a second. `web/player.js` puts them on one clock, so a phone starts after the first one and holds at most four |
| Without internet | `web/sw.js` keeps the page, `web/offline.js` keeps a whole song when somebody taps the button |
| Lasting names | `karaoke/seal.py`, the last step: every song's sound and pictures go into a folder named after their content |
| Data for other apps | `schemas/` describes `songs/index.json` and `song.json`. `karaoke/contract.py` stops the build when a song breaks a promise in them |
| Video | `video/render.mjs` draws with the page's own `web/stage.js`, so the film and the page cannot drift apart |

### Read the songs from another app

Start at `https://dewijones92.github.io/karaoke/songs/index.json`, the only fixed address, and follow the addresses in it. The published
`schemas/index.schema.json` and `schemas/song.schema.json` say what every field means. To test a reader, `sample/index.json` lists one made-up
song with spaces, no pinyin and no singer, and `sample/sample/expected.json` says what should be on screen at every quarter of a second.

Everything runs in GitHub Actions (`.github/workflows/build.yml`). A merge to `main` publishes the page.

## How it is checked

- **Singing** (`karaoke/measure.py`): pitch of every note, octave slips, when each line starts, silence where nobody
  sings, clipping, and what two Mandarin speech recognisers (`karaoke/listen.py`) hear in each line. After a bad result
  the song is sung again, up to three takes, and then the build stops. These numbers cannot say whether it is moving or
  pleasant. Only a listener can.
- **Page** (`tests/e2e/`): a real browser checks that the tracks stay together after play, pause, a jump and a change of
  speed, that the singer can be silenced alone, that the colour is where the voice is, that every download plays, and
  that nothing overlaps on a phone, a laptop or a TV.

- **Phones** (`tests/e2e/phone.spec.mjs`): two Android sizes in Chrome, and two iPhones and an iPad in WebKit, with touch, upright and sideways.
  WebKit on a build machine is not a real iPhone. Real sound, the lock screen and a phone call can only be tried on one.
- **Without internet** (`tests/e2e/app.spec.mjs`): the build switches the server off and opens the page and a saved song. It also publishes
  a newer version in the middle of a visit and of a song.
- **The published page** (`tests/e2e/live.spec.mjs`): the browser job runs this against the new site, and after a merge it runs again
  against the real address: every song starts, the singer can be switched off, and the four downloads answer with the right size.
  Its pictures are in the `live` artifact.

## Credits and licences

**The songs** belong to their owners. Nothing in this repository gives you any right to them, and the code licence does not cover
them. The arrangements and the recordings here were made from scratch.

| Song | Words | Music |
|---|---|---|
| 〈月亮代表我的心〉 | 孫儀 (Sun Yi) | 翁清溪 (Weng Ching-hsi) |
| 〈我歌唱的理由有很多〉 | 金承志 (Jin Chengzhi) | 金承志 |
| 〈西海情歌〉 | 靈妙天尊 and 濟公活佛 慈訓, devotional words sung to this tune | 刀郎 (Dao Lang) |

### Where the words and notes come from

- **〈我歌唱的理由有很多〉**: the tune follows the choir score, one voice at a time. Where the tenors carry the tune it is sung an octave
  higher, in the range of this singer. The words were compared with the choir's own article on
  [Sina](https://k.sina.cn/article_2609084213_v9b83773501900xxse.html) and [The Paper](https://www.thepaper.cn/newsDetail_forward_10422644).
  The piano part, the opening bars and the interlude are new, and the last note is shorter than in the score.
- **〈西海情歌〉**: the words are exactly those on [this page of teachings](https://taolibrary.com/audio/a200150.htm), character by
  character, 靈妙天尊's first and 濟公活佛's second. The tune was compared in two number-notation sheets
  ([one](https://www.jianpujia.com/jianpu/384344.html), [two](https://www.jianpujia.com/jianpu/317600.html)). 歸期莫要拖延 has six characters
  for seven notes, so 拖 is sung on two. The piano part is new.

| What | From | Licence |
|---|---|---|
| Code | this repository | [MIT](LICENSE), the code only |
| Voice | **Vocal: CHiAKi (DiffSinger)**, 千亞紀, a synthetic voice its creator built from their own voice, with recordings by their team | [CHiAKi's terms](https://chiaki.ch/en/character/chiaki). Songs made with it may be published, with this credit. Pretending to be the singer, and passing on the voicebank by itself, are not allowed. The voicebank is not in this repository. |
| Singing program | [OpenUtau-chiaki](https://github.com/chiakich/OpenUtau-chiaki) | used in the build, not included |
| Piano | [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander) by Alexander Holm, shortened and re-encoded | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| Letters | [Noto Sans TC and Noto Sans](https://fonts.google.com/noto), [Huninn 粉圓](https://github.com/justfont/Huninn) | [SIL Open Font License](https://openfontlicense.org) |
| Pictures | made with Google's image model for this page. They show no real people. | |
