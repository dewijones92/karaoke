import { expect, test } from "@playwright/test";
import { RATE, listen, loudest, open, startPlaying, wav } from "./helpers.mjs";

const SECONDS = 40;

async function mirrored(page) {
  let seed = 7;
  const noise = Array.from({ length: RATE * SECONDS }, () => {
    seed = (seed * 16807) % 2147483647;
    return Math.round((seed / 2147483647 - 0.5) * 0.4 * 32767) / 32767;
  });
  const bodies = { piano: wav(noise), vocals: wav(noise.map((x) => -x)), guide: wav(noise.map(() => 0)) };
  await page.route(/\/audio\/.*\.mp3$/, (route) => {
    const stem = /\.(vocals|piano|guide)\.mp3$/.exec(route.request().url())[1];
    return route.fulfill({ body: bodies[stem], contentType: "audio/wav" });
  });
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

test("every speed and key has three tracks of the promised length", async ({ page }) => {
  await open(page);
  const lengths = await page.evaluate(async () => {
    const { song } = window.karaoke;
    const context = new OfflineAudioContext(1, 1, 44100);
    const rows = [];
    for (const [speed, table] of Object.entries(song.speeds)) {
      for (const shift of Object.values(song.keys)) {
        const row = await Promise.all(
          ["vocals", "piano", "guide"].map(async (stem) => {
            const answer = await fetch(`songs/${song.id}/audio/${speed}${shift >= 0 ? "+" : ""}${shift}.${stem}.mp3`);
            return (await context.decodeAudioData(await answer.arrayBuffer())).length;
          }),
        );
        rows.push({ speed, shift, expected: Math.round(table.seconds * 44100), row });
      }
    }
    return rows;
  });
  console.info("dewidebug decoded lengths", JSON.stringify(lengths));
  expect(lengths).toHaveLength(6);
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
