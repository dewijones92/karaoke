export const STEMS = ["vocals", "piano", "guide"];
const START_DELAY = 0.06;
const FADE = 0.03;

export class Player {
  constructor({ createContext, fetchStem, stems = STEMS, onChange = () => {} }) {
    this.stems = stems;
    this.createContext = createContext;
    this.fetchStem = fetchStem;
    this.onChange = onChange;
    this.volumes = { vocals: 1, piano: 1, guide: 0.5 };
    this.muted = { vocals: false, piano: false, guide: false };
    this.offset = 0;
    this.playing = false;
    this.loading = false;
    this.buffers = null;
    this.sources = [];
    this.token = 0;
  }

  wake() {
    if (!this.context) {
      if (globalThis.navigator?.audioSession) navigator.audioSession.type = "playback";
      this.context = this.createContext();
      this.master = this.context.createGain();
      this.master.connect(this.context.destination);
      this.gains = Object.fromEntries(
        this.stems.map((stem) => {
          const gain = this.context.createGain();
          gain.gain.value = this.level(stem);
          gain.connect(this.master);
          return [stem, gain];
        }),
      );
      this.context.addEventListener("statechange", () => {
        if (this.playing && this.context.state !== "running") this.pause();
      });
    }
    return this.context.resume();
  }

  level(stem) {
    return this.muted[stem] ? 0 : this.volumes[stem];
  }

  setLevel(stem, { volume = this.volumes[stem], muted = this.muted[stem] }) {
    this.volumes[stem] = volume;
    this.muted[stem] = muted;
    if (!this.gains) return;
    const { gain } = this.gains[stem];
    const now = this.context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(this.level(stem), now + FADE);
  }

  async load(variant, seconds) {
    this.token += 1;
    const mine = this.token;
    const again = this.playing || this.resumeAfterLoad;
    this.stopSources();
    this.playing = false;
    this.resumeAfterLoad = again;
    this.loading = true;
    this.buffers = null;
    this.progress = 0;
    this.onChange();
    try {
      const buffers = {};
      await Promise.all(
        this.stems.map(async (stem) => {
          const bytes = await this.fetchStem(variant, stem);
          if (mine !== this.token) return;
          buffers[stem] = await this.context.decodeAudioData(bytes);
          if (mine !== this.token) return;
          this.progress += 1 / this.stems.length;
          this.onChange();
        }),
      );
      if (mine !== this.token) return false;
      this.buffers = buffers;
      this.seconds = seconds;
      this.skip = Object.fromEntries(this.stems.map((stem) => [stem, paddingOf(buffers[stem].duration, seconds)]));
      this.offset = Math.min(this.offset, seconds);
      this.loading = false;
      if (this.resumeAfterLoad) this.start();
      this.resumeAfterLoad = false;
      this.onChange();
      return true;
    } catch (error) {
      if (mine !== this.token) return false;
      this.loading = false;
      this.resumeAfterLoad = false;
      this.onChange();
      throw error;
    }
  }

  start() {
    if (this.offset >= this.seconds - 0.05) this.offset = 0;
    const at = this.context.currentTime + START_DELAY;
    this.sources = this.stems.map((stem) => {
      const source = this.context.createBufferSource();
      source.buffer = this.buffers[stem];
      source.connect(this.gains[stem]);
      source.start(at, this.offset + this.skip[stem]);
      return source;
    });
    this.startedAt = at;
    this.playing = true;
    this.onChange();
  }

  stopSources() {
    this.sources.forEach((source) => {
      source.stop();
      source.disconnect();
    });
    this.sources = [];
  }

  async play() {
    await this.wake();
    if (this.playing) return;
    if (!this.buffers) {
      this.resumeAfterLoad = true;
      return;
    }
    this.start();
  }

  pause() {
    this.resumeAfterLoad = false;
    if (!this.playing) return;
    this.offset = this.clockPosition();
    this.stopSources();
    this.playing = false;
    this.onChange();
  }

  seek(time) {
    const target = Math.min(Math.max(0, time), this.seconds ?? time);
    const again = this.playing;
    if (again) this.stopSources();
    this.playing = false;
    this.offset = target;
    if (again) this.start();
    else this.onChange();
  }

  clockPosition() {
    if (!this.playing) return this.offset;
    return Math.min(this.seconds, this.offset + Math.max(0, this.context.currentTime - this.startedAt));
  }

  get position() {
    if (!this.playing) return this.offset;
    const late = this.context.outputLatency || 0;
    return Math.max(this.offset, Math.min(this.seconds, this.offset + this.context.currentTime - this.startedAt - late));
  }

  tick() {
    if (this.playing && this.clockPosition() >= this.seconds) {
      this.stopSources();
      this.playing = false;
      this.offset = 0;
      this.ended = true;
      this.onChange();
    }
  }
}

export function paddingOf(decoded, expected) {
  const extra = decoded - expected;
  const encoderDelay = 1105 / 44100;
  return extra >= encoderDelay ? encoderDelay : 0;
}

export function sameBeat(from, to, time) {
  const last = from.beats.length - 1;
  if (time <= from.beats[0]) return Math.min(time, to.beats[0]);
  if (time >= from.beats[last]) return Math.min(to.seconds, to.beats[last] + time - from.beats[last]);
  let index = 0;
  while (from.beats[index + 1] <= time) index += 1;
  const part = (time - from.beats[index]) / (from.beats[index + 1] - from.beats[index]);
  return to.beats[index] + part * (to.beats[index + 1] - to.beats[index]);
}
