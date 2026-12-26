import { expect, test } from "@playwright/test";
import { open, startPlaying } from "./helpers.mjs";

const SIZES = {
  "phone-portrait": { width: 390, height: 844 },
  "small-phone-portrait": { width: 360, height: 640 },
  "phone-landscape": { width: 844, height: 390 },
  laptop: { width: 1366, height: 768 },
  tv: { width: 1920, height: 1080 },
};
const MOMENTS = { "1-count": 11.4, "2-first": 17.6, "3-moon": 37.2, "4-kiss": 67.6, "5-interlude": 124, "6-umbrellas": 157.5, "7-end": 210 };

const EVIDENCE = { "laptop 2-first": "laptop-singing", "phone-portrait 3-moon": "phone-count-in" };

const painted = (page, number, time) =>
  page.evaluate(
    ([index, at]) => {
      const { stage } = window.karaoke;
      const canvas = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
      const context = canvas.getContext("2d", { willReadFrequently: true });
      stage.draw(context, 1280, 720, at);
      const box = stage.place(context, 1280, 720, { line: stage.lines[index], index });
      return box.cells.map((cell, place) => {
        const { data } = context.getImageData(box.x + box.starts[place], box.y + box.size * 0.45, cell, box.size * 1.05);
        let blue = 0;
        for (let n = 0; n < data.length; n += 4) if (data[n] < 60 && data[n + 1] < 70 && data[n + 2] > 185) blue += 1;
        return blue;
      });
    },
    [number, time],
  );

async function sweepsRight(page, table, numbers) {
  for (const number of numbers) {
    const line = table[number];
    const words = line.syllables.map((s) => s.char).join("");
    const whole = await painted(page, number, line.end - 0.001);
    for (const [index, syllable] of line.syllables.entries()) {
      const middle = (syllable.start + syllable.end) / 2;
      const now = await painted(page, number, middle);
      now.forEach((blue, place) => {
        const part = blue / whole[place];
        const where = `${words} at ${middle.toFixed(2)}, character ${place + 1}`;
        if (place < index) expect(part, where).toBeGreaterThan(0.9);
        else if (place > index) expect(part, where).toBeLessThan(0.1);
        else {
          expect(part, where).toBeGreaterThan(0.12);
          expect(part, where).toBeLessThan(0.88);
        }
      });
    }
  }
}

test("the sweep colours exactly the characters that have been sung", async ({ page }) => {
  await open(page);
  const table = await page.evaluate(() => window.karaoke.song.speeds.normal.lines);
  const held = table.findIndex((line) => line.syllables.at(-1).end - line.syllables.at(-1).start > 2);
  const slurred = table.findIndex((line) => line.syllables.some((s) => s.notes.length > 1));
  expect(held).toBeGreaterThanOrEqual(0);
  expect(slurred).toBeGreaterThanOrEqual(0);
  await sweepsRight(page, table, new Set([0, held, slurred, 13, 30]));
});

for (const id of ["reasons", "westsea"]) {
  test(`the sweep crosses a pause and a slur in ${id}`, async ({ page }) => {
    await open(page, `./?song=${id}`);
    const table = await page.evaluate(() => window.karaoke.song.speeds.normal.lines);
    const paused = table.findIndex((line) => line.syllables.some((s) => s.gap));
    const slurred = table.findIndex((line) => line.syllables.some((s) => s.notes.length > 1));
    const longest = table.reduce((most, line, index) => (line.syllables.length > table[most].syllables.length ? index : most), 0);
    expect(Math.min(paused, slurred)).toBeGreaterThanOrEqual(0);
    await sweepsRight(page, table, new Set([paused, slurred, longest]));
  });
}

test("the screen follows the player", async ({ page }) => {
  await open(page);
  await startPlaying(page);
  await page.evaluate(() => window.karaoke.player.seek(33));
  await page.waitForTimeout(1500);
  await page.locator("#play").click();
  await page.waitForTimeout(200);
  const { shown, position } = await page.evaluate(() => ({ shown: document.querySelector("#now").textContent, position: window.karaoke.player.position }));
  expect(position).toBeGreaterThan(33.8);
  expect(position).toBeLessThan(37);
  expect(shown).toBe(`0:${Math.floor(position)}`);
});

test("changing the speed keeps the place in the song", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.karaoke.player.seek(77.2));
  const word = () =>
    page.evaluate(() => {
      const { player, stage } = window.karaoke;
      const sung = stage.lines.flatMap((line, n) => line.syllables.map((s, i) => ({ start: s.start, name: `${n}.${i}` })));
      return sung.filter((s) => s.start <= player.offset + 0.001).at(-1).name;
    });
  const before = await word();
  await page.locator("#speed label", { has: page.locator('[value="slow"]') }).click();
  expect(await word()).toBe(before);
  expect(await page.evaluate(() => window.karaoke.player.offset)).toBeGreaterThan(90);
});

const faultsOnScreen = () => {
  const { stage } = window.karaoke;
  const canvas = document.querySelector("#stage");
  const context = canvas.getContext("2d");
  const out = [];
  const { width, height } = canvas;
  const immersive = document.documentElement.classList.contains("immersive");
  const bar = immersive ? document.querySelector("#bar").offsetHeight * (height / canvas.getBoundingClientRect().height) : 0;
  if (stage.card(context, width, height).creditWidth > width * 0.95) out.push("the names of the writers are cut off");
  for (const lift of new Set([0, bar])) {
    const side = stage.sideTitle(context, width, height, lift);
    const sideLeft = side.x - side.size * 0.6;
    if (side.x + side.size * 0.6 > width || side.top < 0 || side.bottom > height - lift || side.size < 12) out.push(`title ${JSON.stringify(side)}`);
    const boxes = stage.lines.map((line, index) => ({ line, index, ...stage.place(context, width, height, { line, index }, lift) }));
    for (const box of boxes) {
      const words = box.line.syllables.map((s) => s.char).join("");
      if (box.x < 0 || box.x + box.width > width || box.y < 0 || box.y + box.height > height - lift) out.push(`${words} is cut off`);
      if (box.x + box.width > sideLeft && box.y < side.bottom) out.push(`${words} meets the title`);
      box.line.syllables.forEach((syllable, place) => {
        context.font = `600 ${box.size * 0.37}px KaraokeLatin`;
        if (syllable.pinyin && context.measureText(syllable.pinyin).width > box.cells[place]) out.push(`${syllable.pinyin} is wider than its character`);
      });
    }
    const top = boxes.find((b) => b.line.place === "upper");
    const low = boxes.find((b) => b.line.place === "lower");
    if (top.y + top.height > low.y + 1) out.push("the two lines overlap");
    for (const box of boxes) {
      for (const dot of stage.dots(box, box.line)) {
        const edge = dot.radius * 1.35;
        const other = box.line.place === "upper" ? low : top;
        const words = { top: other.y, bottom: other.y + other.size * 1.55 };
        if (dot.y + edge > words.top && dot.y - edge < words.bottom) out.push(`dots of line ${box.index} cover the other line`);
        if (dot.x - edge < 0 || dot.y - edge < 0) out.push(`dots of line ${box.index} leave the screen`);
      }
    }
  }
  const name = (element) => element.id || element.textContent.trim() || element.getAttribute("aria-label");
  const shown = [...document.querySelectorAll("button, a, .options span, .name, .time, h2, legend, summary")]
    .filter((element) => element.checkVisibility())
    .map((element) => ({ element, box: element.getBoundingClientRect() }));
  for (const { element, box } of shown) {
    if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`${name(element)} leaves the screen`);
    if (element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== "inline") out.push(`${name(element)} has cut-off text`);
  }
  shown.forEach((a, index) => {
    for (const b of shown.slice(index + 1)) {
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      if (Boolean(a.element.closest("#screen")) !== Boolean(b.element.closest("#screen"))) continue;
      const wide = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const high = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (wide > 1 && high > 1) out.push(`${name(a.element)} overlaps ${name(b.element)}`);
    }
  });
  if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
  return out;
};

for (const [name, viewport] of Object.entries(SIZES)) {
  test(`words fit and nothing overlaps: ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const troubles = await open(page);
    await page.screenshot({ path: `test-results/shots/${name}-0-poster.png` });
    expect(await page.evaluate(faultsOnScreen)).toEqual([]);
    await startPlaying(page);
    for (const [moment, time] of Object.entries(MOMENTS)) {
      await page.evaluate((at) => window.karaoke.player.seek(at), time);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/shots/${name}-${moment}.png` });
      const proof = EVIDENCE[`${name} ${moment}`];
      if (proof) await page.screenshot({ path: `evidence/${proof}.jpg`, type: "jpeg", quality: 88 });
    }
    expect(await page.evaluate(faultsOnScreen)).toEqual([]);
    if (name.includes("portrait")) {
      await page.evaluate(() => scrollTo(0, 1e6));
      await page.screenshot({ path: `test-results/shots/${name}-8-controls.png` });
    } else {
      await page.screenshot({ path: `test-results/shots/${name}-8-whole.png`, fullPage: true });
    }
    expect(troubles).toEqual([]);
  });
}

test("English labels fit too", async ({ page }) => {
  await page.setViewportSize(SIZES["phone-portrait"]);
  await open(page);
  await page.locator("#app .language").click();
  await expect(page.locator("#start")).toHaveText("🎤 Start singing");
  expect(await page.evaluate(faultsOnScreen)).toEqual([]);
  await page.evaluate(() => scrollTo(0, 1e6));
  await page.screenshot({ path: "test-results/shots/english.png" });
});

test("full screen hides the controls while the song plays, and a tap brings them back", async ({ page }) => {
  await page.setViewportSize(SIZES.tv);
  await open(page);
  await startPlaying(page);
  await page.locator("#full").click();
  await expect(page.locator("html")).toHaveClass(/immersive/);
  await expect(page.locator("html")).toHaveClass(/quiet/, { timeout: 10_000 });
  await page.evaluate(() => window.karaoke.player.seek(94));
  await page.waitForTimeout(700);
  await expect(page.locator("html")).toHaveClass(/quiet/, { timeout: 15_000 });
  await page.screenshot({ path: "test-results/shots/tv-full-screen.png" });
  await page.locator("#stage").click();
  await expect(page.locator("html")).not.toHaveClass(/quiet/);
  await page.waitForTimeout(700);
  await page.locator("#stage").click();
  await expect(page.locator("html")).toHaveClass(/quiet/);
  await page.mouse.move(400, 300);
  await expect(page.locator("html")).not.toHaveClass(/quiet/);
  await page.locator("#full").click();
  await expect(page.locator("html")).not.toHaveClass(/immersive/);
});

test("the full-screen controls also hide when the song starts and when the phone is turned", async ({ page }) => {
  const html = page.locator("html");
  await page.setViewportSize(SIZES["phone-landscape"]);
  await open(page);
  await startPlaying(page);
  await expect(html).toHaveClass(/quiet/, { timeout: 10_000 });
  await page.keyboard.press("Space");
  await expect(html).not.toHaveClass(/quiet/);
  await page.keyboard.press("Space");
  await expect(html).toHaveClass(/quiet/, { timeout: 10_000 });
  await page.setViewportSize(SIZES["phone-portrait"]);
  await expect(html).not.toHaveClass(/immersive/);
  await expect(html).not.toHaveClass(/quiet/);
  await page.setViewportSize(SIZES["phone-landscape"]);
  await expect(html).toHaveClass(/immersive/);
  await expect(html).toHaveClass(/quiet/, { timeout: 10_000 });
});

test("the screen is kept on only while the song plays", async ({ page }) => {
  await page.addInitScript(() => {
    window.locks = { asked: 0, held: 0 };
    const request = async () => {
      window.locks.asked += 1;
      await new Promise((done) => setTimeout(done, 100));
      window.locks.held += 1;
      const lock = new EventTarget();
      lock.release = async () => {
        window.locks.held -= 1;
        lock.dispatchEvent(new Event("release"));
      };
      return lock;
    };
    Object.defineProperty(navigator, "wakeLock", { value: { request } });
  });
  const held = () => page.evaluate(() => window.locks.held);
  await open(page);
  await startPlaying(page);
  await page.waitForTimeout(500);
  expect(await held()).toBe(1);
  await page.locator("#play").click();
  await page.waitForTimeout(300);
  expect(await held()).toBe(0);
  await page.evaluate(async () => {
    const { player } = window.karaoke;
    await player.play();
    player.pause();
  });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.locks.asked)).toBeGreaterThanOrEqual(2);
  expect(await held()).toBe(0);
});

test("the address without a song still opens the moon", async ({ page }) => {
  await open(page, "./");
  expect(await page.evaluate(() => window.karaoke.song.id)).toBe("moon");
  await expect(page.locator("#home")).toBeVisible();
});

for (const size of ["small-phone-portrait", "phone-portrait", "phone-landscape", "laptop"]) {
  test(`the song list shows every song on a card: ${size}`, async ({ page }) => {
    await page.setViewportSize(SIZES[size]);
    await page.goto("./?songs");
    await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
    const { songs } = await page.evaluate(async () => (await fetch("songs/index.json")).json());
    const cards = page.locator("#list .cards a");
    await expect(cards).toHaveCount(songs.length);
    await expect(page.locator("#app")).toBeHidden();
    for (const [index, song] of songs.entries()) {
      const card = cards.nth(index);
      await expect(card.locator("strong")).toHaveText(song.title.zh);
      await expect(card.locator(".length")).toHaveText(/^⏱️ \d:\d\d$/);
      await card.scrollIntoViewIfNeeded();
      await expect.poll(() => card.locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(600);
    }
    const faults = await page.evaluate(() => {
      const wide = [...document.querySelectorAll("#list *")].filter((element) => element.getBoundingClientRect().right > innerWidth + 0.5 || element.scrollWidth > element.clientWidth + 1);
      return wide.filter((element) => getComputedStyle(element).display !== "inline").map((element) => element.outerHTML.slice(0, 80));
    });
    expect(faults).toEqual([]);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `test-results/shots/list-${size}.png`, fullPage: true });
    if (size === "phone-portrait") await page.screenshot({ path: "evidence/song-list.jpg", type: "jpeg", quality: 88 });
  });
}

test("a card opens its song, and the way back is always there", async ({ page }) => {
  await page.setViewportSize(SIZES["phone-portrait"]);
  await page.goto("./?songs");
  const length = (await page.locator("#list .length").nth(1).textContent()).replace("⏱️ ", "");
  await page.locator("#list .cards a").nth(1).click();
  await expect(page).toHaveURL(/\?song=reasons$/);
  await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
  await startPlaying(page);
  await expect(page.locator("#end")).toHaveText(length);
  await page.locator("#home").click();
  await expect(page.locator("#list .cards a").first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\?song=reasons$/);
  await page.locator("#home").click();
  await page.locator("#list .language").click();
  await expect(page.locator("#list h1")).toHaveText("🎶 Choose a song");
  await expect(page.locator("#list strong").nth(1)).toHaveText("I Have Many Reasons to Sing");
});

test("every song opens, plays and fits", async ({ page }) => {
  await open(page, "./");
  const { songs } = await page.evaluate(async () => (await fetch("songs/index.json")).json());
  test.setTimeout(60_000 * (1 + songs.length));
  for (const { id } of songs) {
    for (const size of ["small-phone-portrait", "phone-portrait", "laptop"]) {
      await page.setViewportSize(SIZES[size]);
      await open(page, `./?song=${id}`);
      expect(await page.evaluate(() => window.karaoke.song.id)).toBe(id);
      expect(await page.evaluate(faultsOnScreen), `${id} on a ${size}`).toEqual([]);
      await page.screenshot({ path: `test-results/shots/${id}-${size}-0-poster.png` });
      await page.locator("#start").evaluate((button) => (button.hidden = true));
      const lines = await page.evaluate(() => window.karaoke.song.speeds.normal.lines.map((line) => (line.start + line.end) / 2));
      for (let number = 2; number < lines.length; number += 9) {
        await page.evaluate((at) => window.karaoke.player.seek(at), lines[number]);
        await page.waitForTimeout(150);
        await page.screenshot({ path: `test-results/shots/${id}-${size}-line-${number + 1}.png` });
        if (size === "laptop" && number === 11) await page.screenshot({ path: `evidence/${id}-singing.jpg`, type: "jpeg", quality: 88 });
      }
    }
    await open(page, `./?song=${id}`);
    await startPlaying(page);
  }
});

test("a song without a singer plays with the piano and the moving words", async ({ page }) => {
  const asked = [];
  page.on("request", (request) => request.url().endsWith(".mp3") && asked.push(request.url()));
  await page.route("**/songs/moon/song.json", async (route) => {
    const song = await (await route.fetch()).json();
    song.tracks = song.tracks.filter((track) => track.content !== "voice");
    song.files = song.files.filter((file) => file.content === "withoutSinger");
    song.credits = song.credits.filter((credit) => credit.role !== "voice");
    await route.fulfill({ json: song });
  });
  await page.setViewportSize(SIZES["phone-portrait"]);
  const troubles = await open(page);
  await startPlaying(page);
  await expect(page.locator('.fader[data-stem="vocals"]')).toBeHidden();
  await expect(page.locator("#quick-vocals")).toBeHidden();
  await expect(page.locator("#downloads a")).toHaveCount(2);
  await page.evaluate(() => window.karaoke.player.seek(33));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: "test-results/shots/no-singer.png" });
  expect(await page.evaluate(() => window.karaoke.player.position)).toBeGreaterThan(33.5);
  expect(await page.evaluate(faultsOnScreen)).toEqual([]);
  expect(asked.filter((address) => address.includes("vocals"))).toEqual([]);
  expect(troubles).toEqual([]);
});

test("the sample song has words with spaces, no pinyin and no singer", async ({ page }) => {
  for (const size of ["small-phone-portrait", "phone-portrait", "laptop"]) {
    await page.setViewportSize(SIZES[size]);
    const troubles = await open(page, "http://localhost:4174/karaoke/");
    expect(await page.evaluate(() => [window.karaoke.song.id, window.karaoke.song.stems])).toEqual(["sample", ["piano", "guide"]]);
    expect(await page.evaluate(faultsOnScreen), size).toEqual([]);
    await startPlaying(page);
    const lines = await page.evaluate(() => window.karaoke.song.speeds.normal.lines.map((line) => (line.start + line.end) / 2));
    for (const [number, middle] of lines.entries()) {
      await page.evaluate((at) => window.karaoke.player.seek(at), middle);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/shots/sample-${size}-line-${number + 1}.png` });
    }
    expect(troubles).toEqual([]);
  }
});

test("a reader skips what it does not know, and says so when the format is too new", async ({ page }) => {
  await page.route("**/songs/moon/song.json", async (route) => {
    const song = await (await route.fetch()).json();
    song.tracks.push({ ...song.tracks[0], content: "violin" }, { ...song.tracks[0], type: "audio/opus" });
    song.files.push({ ...song.files[0], kind: "score" }, { ...song.files[0], content: "violinOnly" });
    song.somethingNew = true;
    await route.fulfill({ json: song });
  });
  await open(page);
  await expect(page.locator("#downloads a")).toHaveCount(4);
  await startPlaying(page);
  await page.route("**/songs/index.json", async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), format: 2 } }));
  await page.reload();
  await expect(page.locator("#status")).toBeVisible();
});

test("a failed track says so, and one press tries again", async ({ page }) => {
  await open(page);
  await page.route(/piano\.0\.mp3$/, (route) => route.abort());
  await page.locator("#start").click();
  await expect(page.locator("#status")).toContainText("音樂載入失敗");
  await page.unroute(/piano\.0\.mp3$/);
  await page.locator("#retry").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 60_000 });
  await expect(page.locator("#status")).toBeHidden();
});

test("every download is there and plays", async ({ page }) => {
  await open(page);
  const seconds = await page.evaluate(() => window.karaoke.song.speeds.normal.seconds);
  const links = await page.locator("#downloads a").evaluateAll((all) => all.map((a) => ({ address: a.href, saveAs: a.download })));
  expect(links.map((link) => link.saveAs)).toEqual(["月亮代表我的心-有人聲.mp4", "月亮代表我的心-伴唱.mp4", "月亮代表我的心-有人聲.mp3", "月亮代表我的心-伴唱.mp3"]);
  for (const { address } of links) {
    const played = await page.evaluate(async (source) => {
      const media = document.createElement(source.endsWith(".mp4") ? "video" : "audio");
      media.muted = true;
      media.src = source;
      await new Promise((good, bad) => {
        media.onloadedmetadata = good;
        media.onerror = () => bad(new Error(media.error?.message));
      });
      media.currentTime = 60;
      await media.play();
      await new Promise((done) => setTimeout(done, 1200));
      return { at: media.currentTime, length: media.duration, width: media.videoWidth ?? 0 };
    }, address);
    expect(played.at, address).toBeGreaterThan(60.5);
    expect(Math.abs(played.length - seconds), address).toBeLessThan(0.2);
    if (address.endsWith(".mp4")) expect(played.width).toBe(1920);
  }
});

test("the page asks nobody else for anything and stays out of search engines", async ({ page }) => {
  const elsewhere = [];
  page.on("request", (request) => {
    const address = request.url();
    if (!address.startsWith("http://localhost:4173/karaoke/") && !address.startsWith("data:")) elsewhere.push(address);
  });
  await open(page);
  await startPlaying(page);
  expect(elsewhere).toEqual([]);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});
