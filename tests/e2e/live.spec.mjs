import { expect, test } from "@playwright/test";
import { listen, loudest, open, startPlaying } from "./helpers.mjs";

const { LIVE_URL, GITHUB_SHA } = process.env;

test.beforeAll(async ({ request }) => {
  if (!LIVE_URL) return;
  test.setTimeout(660_000);
  const published = async () => {
    const answer = await request.get(`version.json?${Date.now()}`);
    return answer.ok() ? (await answer.json()).commit : answer.status();
  };
  await expect.poll(published, { message: "the published site is this commit", timeout: 600_000, intervals: [10_000] }).toBe(GITHUB_SHA);
  console.info("dewidebug", LIVE_URL, "serves", GITHUB_SHA);
});

test("every song starts, can be sung without the singer and can be downloaded", async ({ page, request }) => {
  const { songs } = await (await request.get("songs/index.json")).json();
  expect(songs.length).toBeGreaterThan(0);
  test.setTimeout(120_000 * songs.length);
  for (const { id } of songs) {
    const troubles = await open(page, `./?song=${id}`);
    await startPlaying(page);
    await listen(page);
    const singer = await page.evaluate(() => window.karaoke.song.stems.includes("vocals"));
    const line = await page.evaluate(() => window.karaoke.song.speeds.normal.lines[0]);
    const singing = async () => {
      await page.evaluate((at) => window.karaoke.player.seek(at), line.start);
      await page.waitForTimeout(400);
      return loudest(page, 1.2);
    };
    const turn = (stem) => page.locator(`.fader[data-stem="${stem}"] .switch`).click();
    await turn("piano");
    await turn("guide");
    if (singer) {
      expect(await singing(), `${id}: the singer alone`).toBeGreaterThan(0.01);
      await turn("vocals");
    }
    expect(await singing(), `${id}: nobody`).toBe(0);
    await turn("piano");
    expect(await singing(), `${id}: the piano alone`).toBeGreaterThan(0.003);
    await page.screenshot({ path: `test-results/live/${id}.png` });
    const downloads = await page.evaluate(() => window.karaoke.song.downloads);
    const links = await page.locator("#downloads a").evaluateAll((all) => all.map((link) => link.href));
    expect(links).toHaveLength(singer ? 4 : 2);
    for (const [index, address] of links.entries()) {
      const answer = await request.head(address, { headers: { "accept-encoding": "identity" } });
      expect(answer.status(), address).toBe(200);
      expect(Number(answer.headers()["content-length"]), address).toBe(downloads[index].bytes);
    }
    expect(troubles, id).toEqual([]);
    console.info("dewidebug", id, "starts, sings, goes quiet and downloads");
  }
});
