const SANS = "KaraokeSans";
const LATIN = "KaraokeLatin";
const ROUND = "KaraokeRound";
const FADE_BEFORE = 1.1;
const FADE_AFTER = 0.3;
const CARD = { from: 0.4, to: 7.6 };
const LINE_LEAD = 3.4;
const LINE_LINGER = 0.35;
const GAP = 6;
const DAYLIGHT = 0.34;
const PAUSE_IN_LINE = 0.55;

const SPACES = { " ": 0.28, "・": 0.8 };

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = (value) => {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
};

export function sweepAt(line, time) {
  const { syllables } = line;
  for (let index = 0; index < syllables.length; index += 1) {
    const { start, end } = syllables[index];
    if (time < start) return index;
    if (time < end) return index + (time - start) / (end - start);
  }
  return syllables.length;
}

export function linesOnScreen(lines, time) {
  const shown = [];
  lines.forEach((line, index) => {
    const slot = line.slot;
    const before = lines.slice(0, index).findLast((other) => other.slot === slot && other.group === line.group);
    const opens = before ? before.end + LINE_LINGER : line.groupStart - LINE_LEAD - (line.dots.length ? 1.2 : 0);
    const after = lines.slice(index + 1).find((other) => other.slot === slot && other.group === line.group);
    const closes = after ? line.end + LINE_LINGER : line.groupEnd + 1.4;
    if (time < opens || time >= closes) return;
    shown.push({ line, index, opacity: Math.min(ease((time - opens) / 0.3), ease((closes - time) / 0.25)) });
  });
  return shown;
}

export function arrangeLines(lines) {
  let group = -1;
  let slot = 0;
  const arranged = lines.map((line, index) => {
    if (index === 0 || line.start - lines[index - 1].end > GAP) {
      group += 1;
      slot = 0;
    }
    const placed = { ...line, group, slot };
    slot = 1 - slot;
    return placed;
  });
  return arranged.map((line) => {
    const mates = arranged.filter((other) => other.group === line.group);
    return { ...line, groupStart: mates[0].start, groupEnd: mates[mates.length - 1].end };
  });
}

export function pictureAt(cues, time) {
  let index = 0;
  while (index + 1 < cues.length && time >= cues[index + 1].at - FADE_BEFORE) index += 1;
  const mix = index === 0 ? 1 : ease((time - (cues[index].at - FADE_BEFORE)) / (FADE_BEFORE + FADE_AFTER));
  return { index, mix };
}

export function dotsAt(line, time) {
  if (!line.dots.length) return 0;
  const step = line.dots.length > 1 ? line.dots[1] - line.dots[0] : 0.8;
  if (time < line.dots[0] - step * 1.5 || time >= line.start) return 0;
  return line.dots.length - line.dots.filter((dot) => time >= dot + step).length;
}

const hash = (seed) => {
  const x = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

export class Stage {
  constructor({ timing, speed, images, createCanvas, words, moreRoom = 0 }) {
    this.timing = timing;
    this.images = images;
    this.createCanvas = createCanvas;
    this.words = words;
    this.moreRoom = moreRoom;
    this.cache = new Map();
    this.setSpeed(speed);
  }

  setSpeed(speed) {
    this.table = this.timing.speeds[speed];
    this.lines = arrangeLines(this.table.lines);
    this.cache.clear();
  }

  setWords(words) {
    this.words = words;
  }

  measure(ctx, width, height) {
    const key = `${width}x${height}`;
    if (this.layout?.key === key) return this.layout;
    const tall = width < height * 1.2;
    const unit = 100;
    const shape = (line) => {
      ctx.font = `600 ${unit * 0.37}px ${LATIN}`;
      const cells = line.syllables.map((s) => Math.max(unit * 1.07, ctx.measureText(s.pinyin).width + unit * 0.13));
      let width = 0;
      const starts = line.syllables.map((s, index) => {
        const start = width + (s.gap ? unit * PAUSE_IN_LINE : 0);
        width = start + cells[index];
        return start;
      });
      return { cells, starts, width };
    };
    const shapes = this.lines.map(shape);
    const widest = Math.max(...shapes.map((s) => s.width)) / unit;
    const size = Math.floor(Math.min(height * 0.137, (width * (tall ? 0.93 : 0.74)) / widest));
    const scale = size / unit;
    this.cache.clear();
    this.layout = {
      key,
      tall,
      size,
      shapes: shapes.map((s) => ({ cells: s.cells.map((c) => c * scale), starts: s.starts.map((c) => c * scale), width: s.width * scale })),
      left: width * (tall ? 0.035 : 0.075),
      right: width * (tall ? 0.965 : 0.875),
      row: size * (tall ? 1.9 : 1.62),
      bottom: height * (tall ? 0.05 : 0.055),
    };
    return this.layout;
  }

  place(ctx, width, height, item, lift = 0) {
    const layout = this.measure(ctx, width, height);
    const shape = layout.shapes[item.index];
    const x = item.line.slot === 0 ? layout.left : layout.right - shape.width;
    const y = height - lift - layout.bottom - layout.row * (item.line.slot === 0 ? 2 : 1);
    return { x, y, width: shape.width, height: layout.row, cells: shape.cells, starts: shape.starts, size: layout.size };
  }

  dots(box, line) {
    const { size, x, y } = box;
    const { tall } = this.layout;
    const count = line.dots.length;
    const radius = size * (tall ? 0.1 : 0.13);
    const beside = x - size * 0.3 - radius - (count - 1) * radius * 3;
    const left = line.slot === 1 && !tall && beside > radius * 2;
    return Array.from({ length: count }, (_, n) =>
      left
        ? { x: x - size * 0.3 - radius - n * radius * 3, y: y + size * 0.98, radius }
        : { x: x + radius * 1.4 + n * radius * 3, y: y - (tall ? size * 0.17 : radius * 1.5), radius },
    );
  }

  sprite(item, box) {
    const known = this.cache.get(item.index);
    if (known) return known;
    if (this.cache.size > 10) this.cache.clear();
    const pad = Math.ceil(box.size * 0.2);
    const layers = ["wait", "sung"].map((state) => {
      const canvas = this.createCanvas(Math.ceil(box.width + pad * 2), Math.ceil(box.height + pad * 2));
      const ctx = canvas.getContext("2d");
      ctx.lineJoin = "round";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const fill = state === "wait" ? "#ffffff" : "#1726d8";
      const edge = state === "wait" ? "#07070f" : "#ffffff";
      item.line.syllables.forEach((syllable, index) => {
        const middle = pad + box.starts[index] + box.cells[index] / 2;
        const draw = (font, text, y, thick) => {
          ctx.font = font;
          if (state === "sung") {
            ctx.strokeStyle = "rgba(5, 6, 30, 0.75)";
            ctx.lineWidth = thick * 1.45;
            ctx.strokeText(text, middle, y);
          }
          ctx.strokeStyle = edge;
          ctx.lineWidth = thick;
          ctx.strokeText(text, middle, y);
          ctx.fillStyle = fill;
          ctx.fillText(text, middle, y);
        };
        draw(`600 ${box.size * 0.37}px ${LATIN}`, syllable.pinyin, pad + box.size * 0.36, box.size * 0.075);
        draw(`900 ${box.size}px ${SANS}`, syllable.char, pad + box.size * 1.36, box.size * 0.125);
      });
      return canvas;
    });
    const made = { pad, wait: layers[0], sung: layers[1] };
    this.cache.set(item.index, made);
    return made;
  }

  draw(ctx, width, height, time, { lift = 0, card = true } = {}) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#04060f";
    ctx.fillRect(0, 0, width, height);
    this.drawPictures(ctx, width, height, time);
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = `rgba(255, 238, 210, ${DAYLIGHT})`;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    this.drawLights(ctx, width, height, time);
    this.drawShade(ctx, width, height);
    const first = this.lines[0].start;
    const cardEnd = Math.min(CARD.to, first - LINE_LEAD - 1.8);
    if (card) this.drawCard(ctx, width, height - lift, time, cardEnd);
    this.drawSideTitle(ctx, width, height, time, card ? ease((time - cardEnd) / 1.2) : 1, lift);
    const shown = linesOnScreen(this.lines, time);
    for (const item of shown) this.drawLine(ctx, width, height, time, item, lift);
    if (!shown.length) this.drawBetween(ctx, width, height, time, lift);
    ctx.restore();
  }

  drawPictures(ctx, width, height, time) {
    const cues = this.table.pictures;
    const { index, mix } = pictureAt(cues, time);
    if (mix < 1) this.drawPicture(ctx, width, height, time, index - 1, 1);
    this.drawPicture(ctx, width, height, time, index, mix);
  }

  drawPicture(ctx, width, height, time, index, opacity) {
    const cues = this.table.pictures;
    const cue = cues[index];
    const image = this.images[cue.picture];
    if (!image) return;
    const [focusX, focusY] = this.timing.pictures[cue.picture].focus;
    const from = index === 0 ? 0 : cue.at - FADE_BEFORE;
    const until = (index + 1 < cues.length ? cues[index + 1].at : this.table.seconds) + FADE_AFTER;
    const progress = clamp((time - from) / (until - from));
    const inward = index % 2 === 0;
    const zoom = 1.04 + 0.1 * (inward ? progress : 1 - progress);
    const scale = Math.max(width / image.width, height / image.height) * zoom;
    const wide = width / scale;
    const high = height / scale;
    const drift = (index % 4 < 2 ? 1 : -1) * 0.012 * (progress - 0.5);
    const x = clamp(image.width * (focusX + drift) - wide / 2, 0, image.width - wide);
    const y = clamp(image.height * focusY - high * 0.42, 0, image.height - high);
    ctx.globalAlpha = opacity;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, x, y, wide, high, 0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  drawLights(ctx, width, height, time) {
    const small = Math.min(width, height);
    ctx.globalCompositeOperation = "lighter";
    for (let n = 0; n < 26; n += 1) {
      const life = 9 + hash(n) * 9;
      const turn = time / life + hash(n + 40);
      const phase = turn - Math.floor(turn);
      const lap = Math.floor(turn);
      const x = (hash(n * 3 + lap * 17) + 0.03 * Math.sin(time * 0.5 + n)) * width;
      const y = (0.95 - phase * 0.55 - hash(n * 5 + lap) * 0.35) * height;
      const glow = Math.sin(phase * Math.PI) * (0.35 + 0.35 * Math.sin(time * (1 + hash(n)) + n * 2));
      if (glow <= 0.02) continue;
      const radius = small * (0.006 + 0.01 * hash(n + 7));
      const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
      halo.addColorStop(0, `rgba(255, 224, 150, ${0.8 * glow})`);
      halo.addColorStop(0.25, `rgba(255, 196, 96, ${0.35 * glow})`);
      halo.addColorStop(1, "rgba(255, 180, 80, 0)");
      ctx.fillStyle = halo;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  drawShade(ctx, width, height) {
    const low = ctx.createLinearGradient(0, height * 0.42, 0, height);
    low.addColorStop(0, "rgba(3, 5, 18, 0)");
    low.addColorStop(1, "rgba(3, 5, 18, 0.4)");
    ctx.fillStyle = low;
    ctx.fillRect(0, height * 0.42, width, height * 0.58);
    const side = ctx.createLinearGradient(width * 0.84, 0, width, 0);
    side.addColorStop(0, "rgba(3, 5, 18, 0)");
    side.addColorStop(1, "rgba(3, 5, 18, 0.38)");
    ctx.fillStyle = side;
    ctx.fillRect(width * 0.84, 0, width * 0.16, height);
  }

  outlined(ctx, text, x, y, thick, fill = "#ffffff", edge = "rgba(6, 8, 24, 0.92)") {
    ctx.lineJoin = "round";
    ctx.strokeStyle = edge;
    ctx.lineWidth = thick;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  card(ctx, width, height) {
    const size = Math.min(height * 0.17, (width * 0.86) / [...this.timing.title.zh].length);
    ctx.font = `400 100px ${ROUND}`;
    const small = Math.min(size * 0.32, (width * 92) / ctx.measureText(this.timing.credit.zh).width);
    ctx.font = `400 ${small}px ${ROUND}`;
    return { size, small, creditWidth: ctx.measureText(this.timing.credit.zh).width };
  }

  drawCard(ctx, width, height, time, end) {
    const opacity = Math.min(ease((time - CARD.from) / 1.2), ease((end - time) / 0.9));
    if (opacity <= 0) return;
    const { size, small } = this.card(ctx, width, height);
    ctx.globalAlpha = opacity;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const y = height * 0.54 - 10 * (1 - opacity);
    ctx.font = `400 ${size}px ${ROUND}`;
    ctx.shadowColor = "rgba(255, 206, 120, 0.55)";
    ctx.shadowBlur = size * 0.35;
    this.outlined(ctx, this.timing.title.zh, width / 2, y, size * 0.09, "#fff6dc");
    ctx.shadowBlur = 0;
    ctx.font = `400 ${small}px ${ROUND}`;
    this.outlined(ctx, this.timing.credit.zh, width / 2, y + size * 0.96, size * 0.05, "#ffe2a6");
    ctx.globalAlpha = 1;
  }

  sideTitle(ctx, width, height, lift) {
    const layout = this.measure(ctx, width, height);
    const text = [...(layout.tall ? this.timing.title.zh : `${this.timing.title.zh}／${this.timing.credit.zh}`)];
    const top = height * 0.05;
    const until = layout.tall ? height - lift - layout.bottom - layout.row * 2 - height * 0.03 : height * 0.95 - lift;
    const units = text.reduce((sum, c) => sum + (SPACES[c] ?? 1.08), 0);
    const size = Math.min(height * 0.052, width * 0.06, (until - top) / units);
    return { text, top, size, x: width - Math.max(size * 0.95, width * (layout.tall ? 0.055 : 0.045)), bottom: top + units * size };
  }

  drawSideTitle(ctx, width, height, time, opacity, lift) {
    const ending = ease((this.table.seconds - time) / 1.2);
    if (opacity * ending <= 0) return;
    const { text, top, size, x } = this.sideTitle(ctx, width, height, lift);
    ctx.globalAlpha = opacity * ending;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `400 ${size}px ${ROUND}`;
    let y = top + size / 2;
    text.forEach((char) => {
      if (char in SPACES) {
        y += size * SPACES[char];
        return;
      }
      this.outlined(ctx, char, x, y, size * 0.14);
      y += size * 1.08;
    });
    ctx.globalAlpha = 1;
  }

  drawLine(ctx, width, height, time, item, lift) {
    const box = this.place(ctx, width, height, item, lift);
    const sprite = this.sprite(item, box);
    const sweep = sweepAt(item.line, time);
    const whole = Math.floor(sweep);
    const x = box.x - sprite.pad;
    const y = box.y - sprite.pad;
    const edge = sweep === 0 ? 0 : sweep >= box.cells.length ? sprite.wait.width : sprite.pad + box.starts[whole] + (sweep - whole) * box.cells[whole];
    ctx.globalAlpha = item.opacity;
    if (edge < sprite.wait.width) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + edge, y, sprite.wait.width - edge, sprite.wait.height);
      ctx.clip();
      ctx.drawImage(sprite.wait, x, y);
      ctx.restore();
    }
    if (edge > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, edge, sprite.sung.height);
      ctx.clip();
      ctx.drawImage(sprite.sung, x, y);
      ctx.restore();
    }
    for (const dot of this.dots(box, item.line).slice(0, dotsAt(item.line, time))) {
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, dot.radius, 0, Math.PI * 2);
      ctx.fillStyle = "#ffd36b";
      ctx.strokeStyle = "#07070f";
      ctx.lineWidth = dot.radius * 0.7;
      ctx.stroke();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawBetween(ctx, width, height, time, lift) {
    const first = this.lines[0].start;
    const last = this.lines[this.lines.length - 1].end;
    if (time < first) return;
    const over = time > last;
    const { size, bottom, left } = this.measure(ctx, width, height);
    const next = this.lines.find((line) => line.start > time);
    const from = over ? last + 1.6 : this.lines.findLast((line) => line.end < time).end + 1.6;
    const to = over ? this.table.seconds - 0.4 : next.start - LINE_LEAD - 1.4;
    const opacity = Math.min(ease((time - from) / 0.8), ease((to - time) / 0.6));
    if (opacity <= 0) return;
    ctx.globalAlpha = opacity;
    ctx.textBaseline = "alphabetic";
    if (over) {
      ctx.textAlign = "center";
      ctx.font = `400 ${size * 1.05}px ${ROUND}`;
      ctx.shadowColor = "rgba(255, 206, 120, 0.55)";
      ctx.shadowBlur = size * 0.35;
      const floor = height - lift - bottom;
      this.outlined(ctx, this.words.thanks, width / 2, floor - size * 1.65, size * 0.1, "#fff6dc");
      ctx.shadowBlur = 0;
      ctx.font = `400 ${size * 0.27}px ${ROUND}`;
      const credits = this.timing.stems.includes("vocals") ? [this.words.endVoice, this.words.endPiano] : [this.words.endPiano];
      credits.forEach((credit, index) => {
        this.outlined(ctx, credit, width / 2, floor - size * (0.75 - index * 0.42), size * 0.05, "#ffe2a6");
      });
    } else {
      ctx.textAlign = "left";
      ctx.font = `400 ${size * 0.62}px ${ROUND}`;
      this.outlined(ctx, this.words.interlude, left, height - lift - bottom - size * 0.4, size * 0.08, "#ffe2a6");
    }
    ctx.globalAlpha = 1;
  }
}
