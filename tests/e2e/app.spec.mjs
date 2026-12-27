import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startPlaying } from "./helpers.mjs";
import { PREFIX, serve } from "./serve.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");

const NEW_MARK = "abcdefabcdef";

function newerVersion(change = () => ({})) {
  const words = readFileSync("dist/strings.js", "utf8").replace('page: "卡拉OK"', 'page: "新版卡拉OK"');
  const worker = readFileSync("dist/sw.js", "utf8");
  const [first] = worker.split("\n", 1);
  const page = JSON.parse(first.slice("const PAGE = ".length, -1));
  page.version = "0123456789ab";
  page.files["strings.js"] = sha(words);
  const more = change(page);
  return { ...more, "strings.js": words, "sw.js": worker.replace(first, () => `const PAGE = ${JSON.stringify(page)};`) };
}

function otherSong(page) {
  const { mark } = JSON.parse(readFileSync("dist/songs/moon/song.json", "utf8"));
  const names = ["songs/index.json", "songs/moon/song.json"];
  const files = Object.fromEntries(names.map((name) => [name, readFileSync(`dist/${name}`, "utf8").replaceAll(mark, NEW_MARK)]));
  page.files = Object.fromEntries(Object.entries(page.files).map(([name, digest]) => [name.replace(mark, NEW_MARK), files[name] ? sha(files[name]) : digest]));
  return { ...files, moved: { from: `songs/moon/${mark}/`, to: `songs/moon/${NEW_MARK}/` } };
}

const site = async (use) => {
  const changed = {};
  const instead = (file) => {
    const { moved } = changed;
    if (moved && file.startsWith(moved.from)) return false;
    if (moved && file.startsWith(moved.to)) return readFileSync(`dist/${file.replace(moved.to, moved.from)}`);
    return changed[file];
  };
  const server = serve("dist", { instead });
  await new Promise((done) => server.listen(0, done));
  const stop = () =>
    new Promise((done) => {
      server.close(done);
      server.closeAllConnections();
    });
  await use({ address: `http://localhost:${server.address().port}${PREFIX}`, publish: (files) => Object.assign(changed, files), stop });
  if (server.listening) await stop();
};

const it = test.extend({ site: async ({ browserName }, use) => site(use, browserName) });

const ready = (page) => expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
const installed = (page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  while (!navigator.serviceWorker.controller) await new Promise((done) => setTimeout(done, 50));
});
const cacheNames = (page) => page.evaluate(() => caches.keys());

it("without internet the list opens, and a song that was not saved says what to do", async ({ page, site: { address, stop } }) => {
  await page.goto(`${address}?songs`);
  await ready(page);
  await installed(page);
  await stop();
  await page.reload();
  await ready(page);
  const cards = page.locator("#list .cards a");
  await expect(cards.first()).toBeVisible();
  await expect.poll(() => cards.first().locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(600);
  await cards.first().click();
  await ready(page);
  await page.locator("#start").click();
  await expect(page.locator("#status span")).toContainText("音樂載入失敗");
  await expect(page.locator("#retry")).toBeVisible();
});

it("a saved song can be sung without internet in every key and speed, and removed again", async ({ page, site: { address, stop } }) => {
  test.setTimeout(180_000);
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await installed(page);
  await page.evaluate(() => caches.open("another-app"));
  const button = page.locator("#offline-save");
  await expect(button).toContainText("MB");
  await button.click();
  await expect(page.locator("#offline progress")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "kept", { timeout: 120_000 });
  const stored = await page.evaluate(async () => {
    const all = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) all.push(request.url);
    return all;
  });
  expect(stored.filter((url) => url.endsWith(".mp4"))).toEqual([]);
  expect(stored.filter((url) => url.endsWith(".mp3")).length).toBeGreaterThan(100);
  await stop();
  await page.goto(`${address}?songs`);
  await expect(page.locator("#list .cards a", { hasText: "月亮代表我的心" }).locator(".kept")).toBeVisible();
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await startPlaying(page);
  for (const [group, value] of [["speed", "slow"], ["key", "high"]]) {
    await page.locator(`#${group} label`, { has: page.locator(`[value="${value}"]`) }).click();
    await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  }
  await page.evaluate(() => window.karaoke.player.seek(200));
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  await button.click();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "none");
  const left = await cacheNames(page);
  expect(left.filter((name) => name.startsWith("karaoke-song-"))).toEqual([]);
  expect(left).toContain("another-app");
});

it("saving stops when asked and goes on from there", async ({ page, site: { address } }) => {
  test.setTimeout(180_000);
  await page.goto(`${address}?song=moon`);
  await ready(page);
  const button = page.locator("#offline-save");
  const files = () =>
    page.evaluate(async () => {
      const name = (await caches.keys()).find((each) => each.startsWith("karaoke-song-moon"));
      return name ? (await (await caches.open(name)).keys()).length : 0;
    });
  await button.click();
  await expect.poll(files).toBeGreaterThan(5);
  await button.click();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "none");
  const before = await files();
  expect(before).toBeGreaterThan(5);
  const again = [];
  page.on("request", (request) => request.url().endsWith(".mp3") && again.push(request.url()));
  await button.click();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "kept", { timeout: 120_000 });
  expect(again.length + before).toBeLessThan((await files()) + 10);
});

it("a full device gets a kind message and no half song", async ({ page, site: { address } }) => {
  await page.addInitScript(() => {
    navigator.storage.estimate = async () => ({ quota: window.quota ?? 1e6, usage: 0 });
  });
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await page.locator("#offline-save").click();
  await expect(page.locator("#offline p")).toContainText("空間不夠");
  await page.evaluate(() => {
    window.quota = 1e12;
    const { put } = Cache.prototype;
    let count = 0;
    Cache.prototype.put = function (...parts) {
      count += 1;
      if (count > 12) throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, parts);
    };
  });
  await page.locator("#offline-save").click();
  await expect(page.locator("#offline p")).toContainText("空間不夠");
  await expect.poll(async () => (await cacheNames(page)).filter((name) => name.startsWith("karaoke-song-"))).toEqual([]);
  await startPlaying(page);
});

it("a new version arrives on the next visit, whole", async ({ page, site: { address, publish } }) => {
  await page.goto(`${address}?songs`);
  await ready(page);
  await installed(page);
  const [old] = await cacheNames(page);
  const newer = newerVersion();
  publish({ "sw.js": newer["sw.js"] });
  await page.goto(`${address}?songs`);
  await ready(page);
  await page.waitForTimeout(3000);
  await expect(page).toHaveTitle("卡拉OK");
  expect(await cacheNames(page), "a half-published site is not taken").toEqual([old]);
  publish(newer);
  await page.goto(`${address}?songs`);
  await expect(page).toHaveTitle("新版卡拉OK", { timeout: 20_000 });
  await expect.poll(() => cacheNames(page)).toEqual(["karaoke-page-0123456789ab"]);
});

it("a new version never interrupts a song", async ({ page, site: { address, publish } }) => {
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await installed(page);
  await startPlaying(page);
  publish(newerVersion());
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    while (!registration.waiting) await new Promise((done) => setTimeout(done, 50));
  });
  await page.waitForTimeout(2000);
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing");
  await expect(page).toHaveTitle("月亮代表我的心｜卡拉OK");
  await page.locator("#home").click();
  await expect(page).toHaveTitle("新版卡拉OK", { timeout: 20_000 });
});

it("a song that was replaced while the page was open comes by itself, and can be sung", async ({ page, site: { address, publish } }) => {
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await installed(page);
  publish(newerVersion(otherSong));
  await page.locator("#start").click();
  await expect(page).toHaveTitle("月亮代表我的心｜新版卡拉OK", { timeout: 30_000 });
  await ready(page);
  expect(await page.evaluate(() => window.karaoke.song.mark)).toBe(NEW_MARK);
  await startPlaying(page);
});

it("a failed save of a replaced song does not lose the place when paused", async ({ page, site: { address, publish } }) => {
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await installed(page);
  await startPlaying(page);
  await page.evaluate(() => window.karaoke.player.seek(40));
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  publish(newerVersion(otherSong));
  await page.locator("#offline-save").click();
  await expect(page.locator("#offline p")).toContainText("沒有存完", { timeout: 30_000 });
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    while (!registration.waiting) await new Promise((done) => setTimeout(done, 50));
  });
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "paused");
  await page.waitForTimeout(1500);
  await expect(page).toHaveTitle("月亮代表我的心｜卡拉OK");
  const paused = await page.evaluate(() => window.karaoke.player.position);
  expect(paused).toBeGreaterThanOrEqual(40);
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
  expect(await page.evaluate(() => window.karaoke.player.position)).toBeGreaterThanOrEqual(paused - 0.05);
});

it("half a song and an old copy can be removed", async ({ page, site: { address } }) => {
  const songs = async () => (await cacheNames(page)).filter((name) => name.startsWith("karaoke-song-"));
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await expect(page.locator("#offline-remove")).toBeHidden();
  await page.locator("#offline-save").click();
  await expect.poll(async () => (await songs()).length).toBe(1);
  await page.locator("#offline-save").click();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "none");
  await page.locator("#offline-remove").click();
  await expect(page.locator("#offline-remove")).toBeHidden();
  expect(await songs()).toEqual([]);
  await page.evaluate(async () => {
    for (const name of ["karaoke-song-moon-0123456789ab", "karaoke-song-moon-river-0123456789ab"]) await (await caches.open(name)).put("saved-completely", new Response("yes"));
  });
  await page.reload();
  await ready(page);
  await expect(page.locator("html")).toHaveAttribute("data-offline", "old");
  await page.locator("#offline-remove").click();
  await expect(page.locator("html")).toHaveAttribute("data-offline", "none");
  expect(await songs()).toEqual(["karaoke-song-moon-river-0123456789ab"]);
});

it("the app can be installed, opens on the list and keeps to its own folder", async ({ page, context, site: { address } }) => {
  await page.goto(`${address}?song=moon`);
  await ready(page);
  await installed(page);
  const facts = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(link)).json();
    const sizes = [];
    for (const icon of [...manifest.icons, { src: document.querySelector('link[rel="apple-touch-icon"]').getAttribute("href"), sizes: "180x180" }]) {
      const image = Object.assign(new Image(), { src: new URL(icon.src, link).href });
      await image.decode();
      sizes.push([icon.sizes, `${image.naturalWidth}x${image.naturalHeight}`]);
    }
    const { scope } = await navigator.serviceWorker.getRegistration();
    return { manifest, sizes, scope, start: new URL(manifest.start_url, link).href, id: new URL(manifest.id, new URL(manifest.start_url, link).origin).href };
  });
  for (const [promised, real] of facts.sizes) expect(real).toBe(promised);
  expect(facts.scope).toBe(address);
  expect(facts.start).toBe(`${address}?songs`);
  expect(facts.id).toBe(address);
  expect(facts.manifest.name).toBe("卡拉OK");
  const session = await context.newCDPSession(page);
  const { installabilityErrors } = await session.send("Page.getInstallabilityErrors");
  expect(installabilityErrors.filter(({ errorId }) => errorId !== "in-incognito")).toEqual([]);
});

it("the tip about the home screen shows once and stays away", async ({ page, site: { address } }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: false, configurable: true });
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
  });
  await page.goto(`${address}?songs`);
  await ready(page);
  await expect(page.locator("#install-share")).toBeVisible();
  await expect(page.locator("#install-now")).toBeHidden();
  await page.locator("#install-no").click();
  await expect(page.locator("#install")).toBeHidden();
  await page.reload();
  await ready(page);
  await expect(page.locator("#install")).toBeHidden();
});

it("Android gets a button that opens the real question", async ({ page, site: { address } }) => {
  await page.goto(`${address}?songs`);
  await ready(page);
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    window.asked = 0;
    event.prompt = async () => {
      window.asked += 1;
    };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
  });
  await page.locator("#install-now").click();
  await expect(page.locator("#install")).toBeHidden();
  expect(await page.evaluate(() => window.asked)).toBe(1);
});
