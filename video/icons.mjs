import { mkdir, writeFile } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";

const [folder = "dist/icons"] = process.argv.slice(2);
const ICONS = [
  { file: "any-192", size: 192, content: 0.92, corner: 0.23 },
  { file: "any-512", size: 512, content: 0.92, corner: 0.23 },
  { file: "maskable-192", size: 192, content: 0.72, corner: 0 },
  { file: "maskable-512", size: 512, content: 0.72, corner: 0 },
  { file: "apple-180", size: 180, content: 0.86, corner: 0 },
];

function night(ctx, corner) {
  ctx.beginPath();
  ctx.roundRect(0, 0, 100, 100, corner * 100);
  ctx.clip();
  const sky = ctx.createLinearGradient(0, 0, 0, 100);
  sky.addColorStop(0, "#1c2768");
  sky.addColorStop(1, "#070a1c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 100, 100);
}

function moon(ctx) {
  const halo = ctx.createRadialGradient(50, 40, 20, 50, 40, 52);
  halo.addColorStop(0, "rgba(255, 217, 138, 0.55)");
  halo.addColorStop(1, "rgba(255, 217, 138, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(-20, -20, 140, 140);
  const face = ctx.createLinearGradient(0, 8, 0, 72);
  face.addColorStop(0, "#fff3d2");
  face.addColorStop(1, "#f2b14a");
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(50, 40, 31, 0, Math.PI * 2);
  ctx.fill();
}

function microphone(ctx) {
  ctx.lineCap = "round";
  ctx.strokeStyle = "#131a4a";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(50, 47, 18, 0, Math.PI);
  ctx.moveTo(50, 65);
  ctx.lineTo(50, 76);
  ctx.moveTo(39, 77);
  ctx.lineTo(61, 77);
  ctx.stroke();
  ctx.fillStyle = "#131a4a";
  ctx.beginPath();
  ctx.roundRect(39.5, 19, 21, 38, 10.5);
  ctx.fill();
  ctx.strokeStyle = "#ffd98a";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (const y of [30, 37, 44]) {
    ctx.moveTo(45, y);
    ctx.lineTo(55, y);
  }
  ctx.stroke();
}

function waves(ctx) {
  ctx.lineCap = "round";
  ctx.strokeStyle = "#ffd98a";
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(18, 90);
  for (const x of [34, 50, 66, 82]) ctx.quadraticCurveTo(x - 8, x % 32 === 2 ? 84 : 96, x, 90);
  ctx.stroke();
}

await mkdir(folder, { recursive: true });
for (const { file, size, content, corner } of ICONS) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.scale(size / 100, size / 100);
  night(ctx, corner);
  ctx.translate(50, 50);
  ctx.scale(content, content);
  ctx.translate(-50, -49);
  moon(ctx);
  microphone(ctx);
  waves(ctx);
  await writeFile(`${folder}/${file}.png`, await canvas.encode("png"));
}
