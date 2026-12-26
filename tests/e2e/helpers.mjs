import { expect } from "@playwright/test";

export const RATE = 44100;

export async function open(page, address = "./?song=moon") {
  const troubles = [];
  page.on("pageerror", (error) => troubles.push(error.message));
  page.on("console", (message) => message.type() === "error" && troubles.push(message.text()));
  await page.goto(address);
  await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
  await expect(page.locator("html")).toHaveAttribute("data-pictures", "loaded");
  return troubles;
}

export async function startPlaying(page) {
  await page.locator("#start").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing", { timeout: 60_000 });
}

export function wav(samples) {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (const [index, sample] of samples.entries()) bytes.writeInt16LE(Math.round(sample * 32767), 44 + index * 2);
  return bytes;
}

export async function listen(page) {
  await page.evaluate(() => {
    const { player } = window.karaoke;
    const ear = player.context.createAnalyser();
    ear.fftSize = 8192;
    player.master.connect(ear);
    window.loudness = () => {
      const data = new Float32Array(ear.fftSize);
      ear.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
    };
  });
}

export const loudest = (page, seconds = 0.8) =>
  page.evaluate(async (time) => {
    let most = 0;
    const until = performance.now() + time * 1000;
    while (performance.now() < until) {
      most = Math.max(most, window.loudness());
      await new Promise((done) => setTimeout(done, 40));
    }
    return most;
  }, seconds);

export const faultsOnScreen = () => {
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
  const place = canvas.getBoundingClientRect();
  const scale = place.height / height;
  const card = stage.card(context, width, height - bar);
  context.font = `400 ${card.size}px KaraokeRound`;
  const middle = (height - bar) * 0.54;
  const centred = (words, y, wide, size) => ({ words, left: (width - wide) / 2, right: (width + wide) / 2, top: y - size / 2, bottom: y + size / 2 });
  const side = stage.sideTitle(context, width, height, bar);
  const drawn = [
    centred("the title", middle, context.measureText(stage.timing.title.zh).width, card.size),
    centred("the writers", middle + card.size * 0.96, card.creditWidth, card.small),
    { words: "the title at the side", left: side.x - side.size / 2, right: side.x + side.size / 2, top: side.top, bottom: side.bottom },
    ...stage.lines.map((line, index) => {
      const box = stage.place(context, width, height, { line, index }, bar);
      return { words: line.syllables.map((s) => s.char).join(""), left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height, sung: true };
    }),
  ];
  for (const button of ["#home", "#start"].map((id) => document.querySelector(id)).filter((element) => element.checkVisibility())) {
    const box = button.getBoundingClientRect();
    for (const { words, left, right, top, bottom, sung } of drawn) {
      if (sung && button.id === "start") continue;
      const wide = Math.min(box.right, place.left + right * scale) - Math.max(box.left, place.left + left * scale);
      const high = Math.min(box.bottom, place.top + bottom * scale) - Math.max(box.top, place.top + top * scale);
      if (wide > 1 && high > 1) out.push(`${button.id} covers ${words}`);
    }
  }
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
