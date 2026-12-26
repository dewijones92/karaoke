import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { Stage } from "../web/stage.js";
import { STRINGS } from "../web/strings.js";

const { values } = parseArgs({
  options: {
    song: { type: "string", default: "moon" },
    site: { type: "string", default: "dist" },
    fonts: { type: "string", default: "build/fonts/plain" },
    out: { type: "string" },
    part: { type: "string", default: "0/1" },
    stills: { type: "string" },
  },
});
const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

for (const [file, family] of [["sans", "KaraokeSans"], ["latin", "KaraokeLatin"], ["round", "KaraokeRound"]]) {
  if (!GlobalFonts.registerFromPath(`${values.fonts}/${file}.ttf`, family)) throw new Error(`cannot use font ${file}`);
}
const base = `${values.site}/songs/${values.song}`;
const timing = JSON.parse(await readFile(`${base}/song.json`, "utf8"));
const images = {};
for (const file of await readdir(`${base}/pictures`)) images[file.replace(".jpg", "")] = await loadImage(`${base}/pictures/${file}`);
const stage = new Stage({ timing, speed: "normal", images, words: STRINGS.zh, createCanvas });
const canvas = createCanvas(WIDTH, HEIGHT);
const context = canvas.getContext("2d");

if (values.stills) {
  await mkdir(values.out, { recursive: true });
  for (const time of values.stills.split(",").map(Number)) {
    stage.draw(context, WIDTH, HEIGHT, time);
    await writeFile(`${values.out}/still-${String(time).padStart(5, "0")}.jpg`, await canvas.encode("jpeg", 88));
  }
} else {
  const total = Math.round(timing.speeds.normal.seconds * FPS);
  const [part, parts] = values.part.split("/").map(Number);
  const from = Math.floor((total * part) / parts);
  const until = Math.floor((total * (part + 1)) / parts);
  const encoder = spawn(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${WIDTH}x${HEIGHT}`, "-r", String(FPS), "-i", "-",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "25", "-maxrate", "2.4M", "-bufsize", "9.6M", "-g", String(FPS * 2),
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", values.out],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const closed = once(encoder, "close");
  const began = Date.now();
  for (let frame = from; frame < until; frame += 1) {
    stage.draw(context, WIDTH, HEIGHT, frame / FPS);
    if (!encoder.stdin.write(Buffer.from(canvas.data()))) await once(encoder.stdin, "drain");
    if ((frame - from) % 300 === 299) console.info(`dewidebug part ${values.part}: frame ${frame - from + 1} of ${until - from}, ${Math.round((Date.now() - began) / (frame - from + 1))} ms each`);
  }
  encoder.stdin.end();
  const [code] = await closed;
  if (code !== 0) throw new Error(`ffmpeg ended with ${code}`);
}
