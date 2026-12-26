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
