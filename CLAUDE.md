# karaoke 🎤

**First read [how we work](https://github.com/dewijones92/semel-scriptum-ubique-valet/blob/main/working-rules.md)**, the rules
all of Dewi's repositories share: building, testing, pull requests, evidence and reviews. To print it:
`gh api -H 'Accept: application/vnd.github.raw' repos/dewijones92/semel-scriptum-ubique-valet/contents/working-rules.md`.

This file holds only what is different or easy to get wrong here. The page is published at
https://dewijones92.github.io/karaoke/. [`README.md`](README.md) says how to add a song, how it is built, and whose work is in it.

## Rules of this repo

- **This repository is public.** No names of people, email addresses, home folder paths, secrets or links to private files,
  in files, commits or pull requests. No scans of sheet music, no recordings and no photos made by somebody else.
- **A song is a folder, not code.** If a new song needs a change in `web/`, `video/` or the workflow, make that change
  work for every song.
- **One timing table.** `karaoke/score.py` makes it, and the voice, the piano, the page and the film read it. Never write a time
  by hand anywhere else.
- **One stage.** `web/stage.js` draws both the page and the film. Do not draw lyrics anywhere else.
- **A new voice needs written permission** from the person who sang it, covering songs shared in public. A famous singer, or a voice
  cut out of a record, never.
- **Other apps read the songs**, so `schemas/` is a promise. `format` goes up only for a change that an old reader would get wrong. A new
  optional field, or a new word in a list such as `kind` or `content`, does not raise it, because readers skip what they do not know.
- **A song keeps its `id` for good** once it is published. Never rename one, and never give an old one to another song.
- **Times are worked out once**, in `karaoke/score.py`. The page and the film only read when a line comes, goes and shows its dots.
- **Never mix two versions.** The sound and pictures of a song are in a folder named after their content, and `sw.js` stores a page
  only when every file has the promised checksum. A new version takes over between songs, never during one.
- **Other apps share the address** `dewijones92.github.io`, and so its storage. Every cache is called `karaoke-…`, every saved setting
  `karaoke.…`, and the service worker is registered for `/karaoke/` only. Never clear what has another name.
- **No donate button, no analytics, no request to another site.** The page stays `noindex`. A test fails on any outside request.
- **Words on the page live in `web/strings.js`**, in Traditional Chinese as used in Taiwan, and in English.

## Working on it

- GitHub Actions builds, tests and lints. The full site is the `site` artifact of a run, frames of the film are in `frames`, and screenshots
  of the page are in `screens-*`. Look at them after any change to how things look.
- The voice and the film are the slow parts and are cached. The voice is sung again when the singer would get other notes, words or
  settings, or when `chiaki.py` changes (`voice_key` in `karaoke/plan.py`). A new picture or chord does not touch it.
- **Versions**: Renovate raises everything in `requirements*.txt`, `package.json` and the workflows. Two are pinned by hand on purpose:
  OpenUtau in `build.yml`, because a new version changes the voice, and `FONTS_COMMIT` in `karaoke/site.py`. After changing OpenUtau,
  listen to every song.
- The build downloads its own files only through `karaoke/download.py`, which tries again when a server is busy and stops at once at a
  missing or a wrong file.
- The whole site must stay under 700 MB (`karaoke/weigh.py`). GitHub Pages takes 1 GB. The films are the heavy part.
- `Gate (lint, unit, singing, film, browser)` is the one check to require. It passes only when every other job of the build
  did, however many songs there are.
- A merge to `main` publishes to GitHub Pages, and then `Look at the published site` tries every song at the real address. That job is
  not part of the gate: when it fails, the page is already public, so look at once.

## Paid for already

- **Words that move over silence** are worse than a pause. The player's clock runs on when a piece of sound is missing, so `tick` stops
  where the sound stopped.
- **`page.route` does not see what a service worker fetches.** Every browser test but `app.spec.mjs` blocks service workers.
- **Browsers differ on the silence at the start of an MP3.** Some cut it off, some keep it. `paddingOf` in `web/player.js` looks at the
  length the browser decoded and skips it only when it is there. All tracks are encoded the same way, so they agree either way.
- **iPhones ignore `audio.volume`.** Every slider is a Web Audio gain, and sound starts from a tap.
- **Pinyin shows dictionary tones.** 不移 is `bù yí`, not `bú yí`, as on printed karaoke.
- **220.5 samples do not fit in 5 ms.** A loudness ruler that rounded this to 220 was a third of a second out after 141 s, and
  reported a singer who was on the beat as late. Work out each edge from the time, never by adding rounded steps.
- **A singer starts a soft consonant before the beat** (`q`, `sh`, up to 0.19 s) and the vowel on it. Judge the vowel.
- **Speech recognisers make up words in silence** and score the same song 11% wrong one time and 21% the next. Give them one
  line at a time, and believe a mistake only when two of them make it.
- **Moving a mouse shows the full-screen controls, and then the click arrives.** A click that toggles would hide them again at once. A click
  within 0.6 s of showing them does nothing more.
- **The speech recognisers know famous songs by heart.** Of `moon` both of them miss 1% to 3% of the syllables. When the same singer sang
  the same tune with the words of `moon` shuffled, both missed 33%. So counting missed syllables says little about words they cannot know, and
  it only stops the build for a famous song (`"listenersKnowIt": true`).
- **What works for every song is how a line sounds next to the other lines.** From 0 to 1, `moon` is 0.98 to 1.00 like its own words, shuffled `moon`
  0.79, and 34 trial takes of `reasons` and `westsea` 0.76 to 0.86. Other lines of the same song score 0.25 to 0.32. A take needs 0.70,
  and at most one line in ten may sound more like another line (the worst trial take had one in twenty).
- **The owner listened to one trial version** of `reasons` (normal, lower key) and of `westsea` (normal, middle key) and was happy. That was a general
  impression, not a check of every word.
- **The singer never sings a song the same way twice**, also with the same seed. The build measures every take by the same limits
  and sings again after a bad one, three takes at most. Do not loosen a limit for a bad take.
- **A retake is luck, not a cure.** In `moon`, 也真 in 我的情也真 and 我的愛也真 is sung unclearly in most versions. The slow, low version failed
  the word check on it three times (once in an earlier build, then takes 1 and 2) and passed on take 3 with 2 of 5 syllables of one line still missed. If a
  song keeps needing retakes, mend the words or notes in its `song.json`.
- **Count-in dots belong to the next line while the last one is still sung.** Above the lower line they covered the upper one. They
  stand to its left on a wide screen, and a phone held upright has a wider gap between the lines for them.
