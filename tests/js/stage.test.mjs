import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Player, paddingOf, sameBeat } from "../../web/player.js";
import { Stage, arrangeLines, dotsAt, linesOnScreen, pictureAt, sweepAt } from "../../web/stage.js";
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

test("lines take turns above and below, and start above again after a long rest", () => {
  const placed = arrangeLines([line(10), line(12.2), line(14.4), line(40)]);
  assert.deepEqual(placed.map((l) => [l.group, l.slot]), [[0, 0], [0, 1], [0, 0], [1, 0]]);
});

test("the next line is on screen before it is sung, and never two in one place", () => {
  const lines = arrangeLines([line(10), line(12.2), line(14.4), line(16.6), line(40)]);
  for (let time = 0; time < 45; time += 0.05) {
    const slots = linesOnScreen(lines, time).map(({ line: l }) => l.slot);
    assert.equal(new Set(slots).size, slots.length, `at ${time}`);
  }
  for (const l of lines) assert.ok(linesOnScreen(lines, l.start - 0.7).some((s) => s.line === l));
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
  const counted = line(10, 2, [6, 7, 8, 9]);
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

test("a load that was replaced adds nothing to the progress of the next one", async () => {
  const decoding = [];
  const player = new Player({ fetchStem: async () => new ArrayBuffer(8) });
  player.context = { decodeAudioData: () => new Promise((done) => decoding.push(done)) };
  const settle = () => new Promise((done) => setImmediate(done));
  const first = player.load("normal-3", 10);
  await settle();
  const second = player.load("normal+3", 10);
  await settle();
  assert.equal(decoding.length, 6);
  for (const done of decoding.slice(0, 3)) done({ duration: 10 });
  assert.equal(await first, false);
  assert.equal(player.progress, 0);
  for (const done of decoding.slice(3)) done({ duration: 10 });
  assert.equal(await second, true);
  assert.ok(Math.abs(player.progress - 1) < 1e-9);
});

test("both languages have every label", () => {
  assert.deepEqual(Object.keys(STRINGS.zh), Object.keys(STRINGS.en));
});

test("the labels in the page before any script runs are the Chinese ones", () => {
  const page = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  const labels = [...page.matchAll(/data-text="(\w+)">([^<]*)</g)];
  assert.ok(labels.length > 10);
  for (const [, name, text] of labels) assert.equal(text, STRINGS.zh[name], name);
});
