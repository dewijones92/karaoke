import { expect, test } from "@playwright/test";
import { RATE, listen, loudest, open, startPlaying, wav } from "./helpers.mjs";

const PIECE = 20;
const OVERLAP = 0.25;

async function instead(page, sampleOf) {
  const made = new Map();
  await page.route(/\/audio\/[^/]+\/(vocals|piano|guide)\.\d+\.mp3$/, (route) => {
    const [, stem, number] = /(vocals|piano|guide)\.(\d+)\.mp3$/.exec(route.request().url());
    const name = `${stem}.${number}`;
    if (!made.has(name)) {
      const from = Math.round(Math.max(0, number * PIECE - OVERLAP) * RATE);
      const until = Math.round((Number(number) + 1) * PIECE * RATE + OVERLAP * RATE);
      made.set(name, wav(Array.from({ length: until - from }, (_, index) => sampleOf(stem, from + index))));
    }
    return route.fulfill({ body: made.get(name), contentType: "audio/wav" });
  });
}

async function mirrored(page) {
  let seed = 7;
  const noise = Array.from({ length: RATE * 40 }, () => {
    seed = (seed * 16807) % 2147483647;
    return Math.round((seed / 2147483647 - 0.5) * 0.4 * 32767) / 32767;
  });
  const sign = { piano: 1, vocals: -1, guide: 0 };
  await instead(page, (stem, index) => sign[stem] * noise[index % noise.length]);
}

const choose = (page, group, value) => page.locator(`#${group} label`, { has: page.locator(`[value="${value}"]`) }).click();

test("tracks stay in step after play, pause, seek, key and speed changes", async ({ page }) => {
  await mirrored(page);
  await open(page);
  await startPlaying(page);
  await listen(page);
  const inStep = async (step) => {
    await page.waitForTimeout(350);
    expect(await loudest(page), step).toBeLessThan(0.0005);
    expect(await page.evaluate(() => window.karaoke.player.playing), step).toBe(true);
  };
  await inStep("after play");
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "paused");
  await page.locator("#play").click();
  await inStep("after pause and play");
  await page.evaluate(() => window.karaoke.player.seek(12.3456));
  await inStep("after a seek");
  await page.evaluate(() => window.karaoke.player.seek(19.4));
  expect(await loudest(page, 1.6), "from one piece to the next").toBeLessThan(0.0005);
  await choose(page, "speed", "slow");
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  await inStep("after a speed change");
  await choose(page, "key", "low");
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  await inStep("after a key change");
  await page.locator('.fader[data-stem="vocals"] .switch').click();
  await page.waitForTimeout(400);
  expect(await loudest(page), "the piano is heard once its mirror is off").toBeGreaterThan(0.05);
});

test("the voice switch silences the voice completely and nothing else", async ({ page }) => {
  await open(page);
  await startPlaying(page);
  await listen(page);
  await page.evaluate(() => {
    window.karaoke.player.setLevel("piano", { muted: true });
    window.karaoke.player.setLevel("guide", { muted: true });
    window.karaoke.player.seek(15);
  });
  await page.waitForTimeout(500);
  expect(await loudest(page, 1.5)).toBeGreaterThan(0.01);
  const vocals = page.locator('.fader[data-stem="vocals"] .switch');
  await vocals.click();
  await expect(vocals).toHaveAttribute("aria-checked", "false");
  await page.waitForTimeout(400);
  expect(await loudest(page, 1.5)).toBe(0);
  await page.evaluate(() => window.karaoke.player.setLevel("piano", { muted: false }));
  await page.waitForTimeout(400);
  expect(await loudest(page, 1.5)).toBeGreaterThan(0.005);
});

test("the seam between two pieces cannot be heard", async ({ page }) => {
  const step = (2 * Math.PI * 440) / RATE;
  await instead(page, (stem, index) => (stem === "piano" ? 0.3 * Math.sin(step * index) : 0));
  await open(page);
  await startPlaying(page);
  const { sharpest, softest } = await page.evaluate(async () => {
    const { player } = window.karaoke;
    const ear = player.context.createAnalyser();
    ear.fftSize = 16384;
    player.master.connect(ear);
    const samples = new Float32Array(ear.fftSize);
    player.seek(18.5);
    await new Promise((done) => setTimeout(done, 700));
    let sharpest = 0;
    let softest = 1;
    while (player.position < 21) {
      await new Promise((done) => setTimeout(done, 60));
      ear.getFloatTimeDomainData(samples);
      for (let index = 2; index < samples.length; index += 1) sharpest = Math.max(sharpest, Math.abs(samples[index] - 2 * samples[index - 1] + samples[index - 2]));
      for (let from = 0; from + 441 <= samples.length; from += 441) softest = Math.min(softest, samples.slice(from, from + 441).reduce((most, value) => Math.max(most, value), 0));
    }
    return { sharpest, softest };
  });
  console.info("dewidebug seam: sharpest bend", sharpest, "softest moment", softest);
  expect(sharpest).toBeLessThan(0.3 * step * step * 1.2);
  expect(softest).toBeGreaterThan(0.27);
});

test("a connection that drops in the middle of a song is not noticed", async ({ page }) => {
  await open(page);
  await startPlaying(page);
  await listen(page);
  await expect.poll(() => page.evaluate(() => window.karaoke.player.stock.size), { timeout: 60_000 }).toBeGreaterThanOrEqual(33);
  await page.waitForTimeout(1000);
  await page.route(/\.mp3$/, (route) => route.abort());
  for (const time of [70, 139.5, 200]) {
    await page.evaluate((at) => window.karaoke.player.seek(at), time);
    await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 20_000 });
    await page.waitForTimeout(400);
    expect(await loudest(page, 1), `at ${time}`).toBeGreaterThan(0.005);
  }
});

test("the words wait when the sound is not there yet", async ({ page }) => {
  await page.route(/\.1\.mp3$/, () => {});
  await open(page);
  await startPlaying(page);
  await page.evaluate(() => window.karaoke.player.seek(17));
  await expect(page.locator("#play")).toHaveAttribute("data-state", "loading", { timeout: 20_000 });
  const stopped = await page.evaluate(() => window.karaoke.player.position);
  expect(stopped).toBeGreaterThan(17);
  expect(stopped).toBeLessThanOrEqual(20.05);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.karaoke.player.position)).toBe(stopped);
});

test("every speed and key has three tracks of the promised length", async ({ page }) => {
  await open(page);
  test.setTimeout(180_000);
  const lengths = await page.evaluate(async () => {
    const { song } = window.karaoke;
    const context = new OfflineAudioContext(1, 1, 44100);
    const rows = [];
    for (const [speed, table] of Object.entries(song.speeds)) {
      for (const shift of Object.values(song.keys)) {
        const { seconds, overlap } = song.piece;
        for (let index = 0; index * seconds < table.seconds; index += 1) {
          const row = await Promise.all(
            ["vocals", "piano", "guide"].map(async (stem) => {
              const answer = await fetch(song.tracks[`${speed}${shift >= 0 ? "+" : ""}${shift}`][stem][index]);
              return (await context.decodeAudioData(await answer.arrayBuffer())).length;
            }),
          );
          const until = Math.min(table.seconds, (index + 1) * seconds + overlap);
          rows.push({ speed, shift: `${shift} piece ${index}`, expected: Math.round((until - Math.max(0, index * seconds - overlap)) * 44100), row });
        }
      }
    }
    return rows;
  });
  console.info("dewidebug decoded lengths", JSON.stringify(lengths));
  expect(new Set(lengths.map(({ speed, shift }) => `${speed} ${shift.split(" ")[0]}`)).size).toBe(6);
  for (const { expected, row, speed, shift } of lengths) {
    expect(new Set(row).size, `${speed} ${shift}: ${row}`).toBe(1);
    expect(Math.abs(row[0] - expected), `${speed} ${shift}: ${row} against ${expected}`).toBeLessThan(2400);
  }
});

test("the words follow the sound that is being heard", async ({ page }) => {
  await open(page);
  await startPlaying(page);
  const { heard, promised } = await page.evaluate(async () => {
    const { player, song } = window.karaoke;
    const promised = song.speeds.normal.lines[0].start;
    player.setLevel("vocals", { muted: true });
    player.setLevel("piano", { muted: true });
    const ear = player.context.createAnalyser();
    ear.fftSize = 32768;
    player.master.connect(ear);
    player.seek(promised - 2);
    await new Promise((done) => setTimeout(done, 1000));
    const samples = new Float32Array(ear.fftSize);
    const until = performance.now() + 6000;
    while (performance.now() < until) {
      await new Promise((done) => setTimeout(done, 20));
      ear.getFloatTimeDomainData(samples);
      const now = player.position + (player.context.outputLatency || 0);
      const loudest = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
      if (loudest < 0.02) continue;
      const first = samples.findIndex((value) => Math.abs(value) > loudest / 10);
      return { heard: now - (samples.length - first) / player.context.sampleRate, promised };
    }
    return { heard: null, promised };
  });
  console.info("dewidebug first guide note heard at", heard, "written at", promised);
  expect(heard).not.toBeNull();
  expect(Math.abs(heard - promised)).toBeLessThan(0.08);
});
