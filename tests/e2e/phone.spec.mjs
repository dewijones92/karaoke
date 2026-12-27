import { expect, test } from "@playwright/test";
import { faultsOnScreen, open, startPlaying } from "./helpers.mjs";

const turned = ({ width, height }) => ({ width: height, height: width });

const tooSmall = () =>
  [...document.querySelectorAll("button, a, summary, input[type=range], .options label")]
    .filter((element) => element.checkVisibility())
    .map((element) => ({ name: element.id || element.textContent.trim() || element.className, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.height < 44 || box.width < 44 || box.left < -0.5 || box.right > innerWidth + 0.5)
    .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.left)}`);

const drawnAnew = async () => {
  const canvas = document.querySelector("#stage");
  const box = canvas.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio, 2);
  const whole = document.documentElement.classList.contains("immersive") === (innerWidth > innerHeight && innerHeight <= 500);
  if (!whole || canvas.width !== Math.round(box.width * ratio) || canvas.height !== Math.round(box.height * ratio)) return false;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return true;
};

const turnTo = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((width) => innerWidth === width, size.width);
  await expect.poll(() => page.evaluate(drawnAnew)).toBe(true);
};

const sideways = () => document.documentElement.scrollWidth - innerWidth;

test("everything is big enough for a finger and nothing scrolls sideways", async ({ page }, { project }) => {
  await page.goto("./?songs");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
  expect(await page.evaluate(tooSmall)).toEqual([]);
  expect(await page.evaluate(sideways)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `test-results/phone/${project.name}-list.png`, caret: "initial" });
  await open(page, "./?song=reasons");
  for (const size of [page.viewportSize(), turned(page.viewportSize())]) {
    await turnTo(page, size);
    expect(await page.evaluate(tooSmall)).toEqual([]);
    expect(await page.evaluate(sideways)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(faultsOnScreen)).toEqual([]);
    expect(await page.evaluate(() => window.karaoke.state.lift - window.karaoke.state.wantedLift), "the words are at their place at once").toBe(0);
    await page.screenshot({ path: `test-results/phone/${project.name}-${size.width}x${size.height}.png`, caret: "initial" });
  }
});

test("a tap starts the song, and the words follow it upright and sideways", async ({ page }, { project }) => {
  const troubles = await open(page, "./?song=westsea");
  await page.locator("#start").tap();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 60_000 });
  const line = await page.evaluate(() => window.karaoke.song.speeds.normal.lines[1]);
  const upright = page.viewportSize();
  const both = [upright, turned(upright)];
  const singAt = async (size) => {
    await turnTo(page, size);
    await page.evaluate((at) => window.karaoke.player.seek(at), line.start);
    await expect(page.locator("#play")).toHaveAttribute("data-state", "playing");
  };
  for (const size of both) {
    await singAt(size);
    const before = await page.evaluate(() => window.karaoke.player.position);
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => window.karaoke.player.position)).toBeGreaterThan(before + 0.6);
  }
  expect(troubles).toEqual([]);
  for (const size of both) {
    await singAt(size);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `test-results/phone/${project.name}-singing-${size.width}x${size.height}.png`, caret: "initial" });
    if (project.name === "iphone") await page.screenshot({ path: `evidence/iphone-${size.width < size.height ? "upright" : "sideways"}.jpg`, type: "jpeg", quality: 88, caret: "initial" });
  }
});

test("a finger that moves a slider sideways can still scroll the page", async ({ page }) => {
  await open(page);
  const styles = await page.locator('input[type="range"]').evaluateAll((all) => all.map((input) => getComputedStyle(input).touchAction));
  expect(new Set(styles)).toEqual(new Set(["pan-y"]));
});

test("only the first part of one key and speed is needed to start, and little is kept in memory", async ({ page }) => {
  const asked = [];
  page.on("request", (request) => request.url().endsWith(".mp3") && asked.push(new URL(request.url()).pathname));
  await open(page);
  expect(asked).toEqual([]);
  await page.route(/\.(?!0\.)\d+\.mp3$/, () => {});
  await startPlaying(page);
  expect(new Set(asked.map((path) => path.split("/").at(-2)))).toEqual(new Set(["normal+0"]));
  await page.unroute(/\.(?!0\.)\d+\.mp3$/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
  await startPlaying(page);
  for (const time of [30, 90, 150, 60]) {
    await page.evaluate((at) => window.karaoke.player.seek(at), time);
    await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  }
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.karaoke.player.pieces.size)).toBeLessThanOrEqual(4);
});

test("a connection that drops before the song starts says so, and one tap tries again", async ({ page }) => {
  await open(page);
  await page.route(/\.mp3$/, (route) => route.abort());
  await page.locator("#start").tap();
  await expect(page.locator("#retry")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#status span")).toBeVisible();
  await expect(page.locator("#status span")).toContainText("音樂載入失敗");
  await page.unroute(/\.mp3$/);
  await page.locator("#retry").tap();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 60_000 });
  await expect(page.locator("#status")).toBeHidden();
});

test("a phone call leaves the song waiting at the same word", async ({ page }) => {
  await open(page);
  await startPlaying(page);
  await page.evaluate(() => window.karaoke.player.seek(40));
  await page.waitForTimeout(800);
  const { heard, shown } = await page.evaluate(async () => {
    const { player } = window.karaoke;
    await player.context.suspend();
    await new Promise((done) => setTimeout(done, 1500));
    return { heard: player.position, shown: document.querySelector("#play").dataset.state };
  });
  expect(shown).toBe("paused");
  expect(heard).toBeGreaterThan(40);
  expect(heard).toBeLessThan(42.5);
  await page.locator("#play").tap();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  const again = await page.evaluate(() => window.karaoke.player.position);
  expect(again).toBeGreaterThanOrEqual(heard - 0.05);
  expect(again).toBeLessThan(heard + 2);
});
