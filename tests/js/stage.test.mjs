import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { paddingOf, sameBeat } from "../../web/player.js";
import { readList, readSong } from "../../web/song.js";
import { Stage, dotsAt, linesOnScreen, pictureAt, sweepAt } from "../../web/stage.js";
import { STRINGS } from "../../web/strings.js";

const line = (start, count = 2, dots = []) => ({
  start,
  end: start + count,
  dots,
  syllables: Array.from({ length: count }, (_, i) => ({ char: "月", pinyin: "yuè", start: start + i, end: start + i + 1, notes: [] })),
});

test("the sweep is in the middle of a character in the middle of its note", () => {
  assert.equal(sweepAt(line(10), 9), 0);
  assert.equal(sweepAt(line(10), 10.5), 0.5);
  assert.equal(sweepAt(line(10), 11.25), 1.25);
  assert.equal(sweepAt(line(10), 13), 2);
});

test("a line comes and goes at its own times", () => {
  const lines = [{ ...line(10), appears: 6, leaves: 13 }, { ...line(13), appears: 13, leaves: 16 }];
  const shown = (time) => linesOnScreen(lines, time).map(({ index, opacity }) => [index, opacity]);
  assert.deepEqual([5.9, 6.4, 13, 16].map(shown), [[], [[0, 1]], [[1, 0]], []]);
});

test("the page puts the colour, the dots and the lines where the build says, for every song", () => {
  for (const songs of [undefined, "tests/songs"]) {
    const told = execFileSync("python3", ["-m", "karaoke.expected"], { env: { ...process.env, ...(songs && { SONGS: songs }) }, maxBuffer: 1e9 });
    for (const { timing, expected } of JSON.parse(told)) {
      for (const [speed, moments] of Object.entries(expected.speeds)) {
        const { lines } = timing.speeds[speed];
        assert.ok(moments.some((moment) => moment.lines.some((shown) => shown.dots === 4)) && moments.some((moment) => moment.lines.length === 2));
        for (const { time, lines: promised } of moments) {
          const found = linesOnScreen(lines, time).map((shown) => ({ line: shown.index, place: shown.line.place, sweep: sweepAt(shown.line, time), dots: dotsAt(shown.line, time) }));
          assert.deepEqual(found.map(({ sweep, ...rest }) => rest), promised.map(({ sweep, ...rest }) => rest), `${timing.id} ${speed} at ${time}`);
          for (const [index, { sweep }] of found.entries()) assert.ok(Math.abs(sweep - promised[index].sweep) < 1e-3, `${timing.id} ${speed} at ${time}`);
        }
      }
    }
  }
});

test("words without pinyin are as wide as their letters, with room only between words", () => {
  const words = { ...line(10, 3), syllables: [{ char: "ba", space: false }, { char: "lo", space: true }, { char: "mi" }] };
  const stage = new Stage({ timing: { speeds: { normal: { lines: [words] } } }, speed: "normal" });
  const { starts, cells } = stage.measure({ measureText: () => ({ width: 50 }) }, 1280, 720).shapes[0];
  assert.ok(Math.abs(cells[0] - cells[2]) < 1e-9 && cells[1] > cells[0] * 1.2);
  assert.ok(Math.abs(starts[1] - cells[0]) < 1e-9);
});

test("a pause inside a line leaves room before the next word", () => {
  const paused = line(10, 3);
  paused.syllables[2].gap = true;
  const stage = new Stage({ timing: { speeds: { normal: { lines: [paused] } } }, speed: "normal" });
  const { starts, cells, width } = stage.measure({ measureText: () => ({ width: 10 }) }, 1280, 720).shapes[0];
  assert.ok(Math.abs(starts[1] - cells[0]) < 1e-9);
  assert.ok(starts[2] > cells[0] + cells[1] + cells[0] * 0.4);
  assert.ok(Math.abs(width - starts[2] - cells[2]) < 1e-9);
});

test("count-in dots go out one a beat", () => {
  const counted = line(10, 2, [10, 9, 8, 7].map((until) => ({ from: 4.5, until })));
  assert.deepEqual([4, 5, 6.5, 7.5, 8.5, 9.5, 10].map((t) => dotsAt(counted, t)), [0, 4, 4, 3, 2, 1, 0]);
});

test("a picture is fully in when its line starts", () => {
  const cues = [{ at: 0, picture: "a" }, { at: 10, picture: "b" }];
  assert.deepEqual(pictureAt(cues, 5), { index: 0, mix: 1 });
  assert.equal(pictureAt(cues, 10.3).mix, 1);
  assert.equal(pictureAt(cues, 10).index, 1);
});

test("the same beat at another speed", () => {
  const quick = { beats: [1, 2, 3], seconds: 5 };
  const slow = { beats: [1, 3, 5], seconds: 7 };
  assert.equal(sameBeat(quick, slow, 1.5), 2);
  assert.equal(sameBeat(quick, slow, 4), 6);
  assert.equal(sameBeat(slow, quick, 0.5), 0.5);
});

test("an encoder's leading silence is skipped only when the decoder left it in", () => {
  assert.equal(paddingOf(217.57, 217.57), 0);
  assert.ok(Math.abs(paddingOf(217.62, 217.57) - 0.02506) < 0.001);
});

test("both languages have every label", () => {
  assert.deepEqual(Object.keys(STRINGS.zh), Object.keys(STRINGS.en));
});

test("readSong skips unknown track speeds, keys, contents and types, and unknown download types, speeds and keys", () => {
  const baseTrack = { content: "piano", speed: "normal", key: "original", type: "audio/mpeg", sampleRate: 44100, pieces: [{ address: "a/piano.0.mp3", samples: 44100, from: 0 }] };
  const baseFile = { kind: "film", content: "withSinger", type: "video/mp4", speed: "normal", key: "original", address: "download/a.mp4", bytes: 100 };
  const song = readSong(
    {
      format: 1,
      pictures: { sky: { address: "a/sky.webp" } },
      tracks: [
        baseTrack,
        { ...baseTrack, speed: "fast" },
        { ...baseTrack, key: "higher" },
        { ...baseTrack, content: "violin" },
        { ...baseTrack, type: "audio/opus" },
      ],
      files: [
        baseFile,
        { ...baseFile, type: "video/webm", address: "download/a.webm" },
        { ...baseFile, speed: "slow", address: "download/slow.mp4" },
        { ...baseFile, key: "low", address: "download/low.mp4" },
        { ...baseFile, kind: "sound", content: "withoutSinger", type: "audio/mpeg", address: "download/a.mp3" },
        { ...baseFile, kind: "sound", content: "withoutSinger", type: "audio/flac", address: "download/a.flac" },
      ],
    },
    "https://example.com/karaoke/songs/sample/song.json",
  );
  assert.deepEqual(Object.keys(song.tracks), ["normal original"]);
  assert.deepEqual(
    song.downloads.map((file) => file.address),
    ["https://example.com/karaoke/songs/sample/download/a.mp4", "https://example.com/karaoke/songs/sample/download/a.mp3"],
  );
  assert.throws(() => readList({ format: 2, songs: [] }, "https://example.com/karaoke/songs/index.json"));
});

test("the labels in the page before any script runs are the Chinese ones", () => {
  const page = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  const labels = [...page.matchAll(/data-text="(\w+)">([^<]*)</g)];
  assert.ok(labels.length > 10);
  for (const [, name, text] of labels) assert.equal(text, STRINGS.zh[name], name);
});
