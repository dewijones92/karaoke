export const STEMS = ["vocals", "piano", "guide"];
const START_DELAY = 0.06;
const FADE = 0.03;
const CROSS = 0.005;
const AHEAD = 2;
const NEAR_END = 2;
const RETRIES = [400, 1500];
const LONGEST_SILENCE = 10_000;

const wait = (time) => new Promise((done) => setTimeout(done, time));

export class Player {
  constructor({ createContext, fetchPiece, piece, stems = STEMS, onChange = () => {}, onTrouble = () => {}, retries = RETRIES, patience = LONGEST_SILENCE }) {
    Object.assign(this, { createContext, fetchPiece, piece, stems, onChange, onTrouble, retries, patience });
    this.volumes = { vocals: 1, piano: 1, guide: 0.5 };
    this.muted = { vocals: false, piano: false, guide: false };
    this.offset = 0;
    this.playing = false;
    this.loading = false;
    this.resumeAfterLoad = false;
    this.pieces = new Map();
    this.stock = new Map();
    this.sources = new Map();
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

  pieceAt(time) {
    return Math.min(this.lastPiece, Math.max(0, Math.floor(time / this.piece.seconds + 1e-9)));
  }

  get lastPiece() {
    return Math.ceil(this.seconds / this.piece.seconds - 1e-9) - 1;
  }

  needed(time) {
    const first = this.pieceAt(time);
    const close = (first + 1) * this.piece.seconds - time < NEAR_END && first < this.lastPiece;
    return close ? [first, first + 1] : [first];
  }

  span(index) {
    const { seconds, overlap } = this.piece;
    const from = Math.max(0, index * seconds - overlap);
    const until = Math.min(this.seconds, (index + 1) * seconds + overlap);
    return { from, length: until - from };
  }

  has(index) {
    return Boolean(this.pieces.get(index)?.tracks);
  }

  get ready() {
    return this.needed(this.offset).every((index) => this.has(index));
  }

  async fetchOnce(variant, stem, index) {
    const stopper = new AbortController();
    let timer;
    let giveUp;
    const silence = new Promise((_, fail) => {
      giveUp = () => {
        stopper.abort();
        fail(new Error(`nothing came for ${this.patience} ms`));
      };
    });
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, this.patience);
    };
    alive();
    try {
      return await Promise.race([this.fetchPiece(variant, stem, index, { signal: stopper.signal, alive }), silence]);
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchAgain(variant, stem, index, still) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.fetchOnce(variant, stem, index);
      } catch (error) {
        if (!still() || attempt >= this.retries.length) throw error;
        await wait(this.retries[attempt]);
      }
    }
  }

  bytesOf(stem, index) {
    const { stock, variant } = this;
    const name = `${index}.${stem}`;
    if (!stock.has(name)) {
      const asked = this.fetchAgain(variant, stem, index, () => this.stock === stock);
      stock.set(name, asked);
      asked.catch(() => stock.delete(name));
    }
    return stock.get(name);
  }

  async stockUp() {
    const { stock } = this;
    if (stock.filling) return;
    stock.filling = true;
    const first = this.pieceAt(this.offset);
    const order = Array.from({ length: this.lastPiece + 1 }, (_, step) => (first + step) % (this.lastPiece + 1));
    try {
      for (const index of order) {
        if (this.stock !== stock) return;
        await Promise.all(this.stems.map((stem) => this.bytesOf(stem, index)));
      }
    } catch {
      stock.filling = false;
    }
  }

  fetchTracks(index) {
    const known = this.pieces.get(index);
    if (known) return known.promise;
    const { pieces } = this;
    const still = () => this.pieces === pieces && pieces.has(index);
    const entry = { done: 0 };
    const one = async (stem) => {
      const bytes = await this.bytesOf(stem, index);
      if (!still()) return null;
      const buffer = await this.context.decodeAudioData(bytes.slice(0));
      entry.done += 1;
      if (still()) this.onChange();
      return [stem, { buffer, skip: paddingOf(buffer.duration, this.span(index).length) }];
    };
    entry.promise = Promise.all(this.stems.map(one)).then(
      (tracks) => {
        if (still()) entry.tracks = Object.fromEntries(tracks);
      },
      (error) => {
        if (still()) pieces.delete(index);
        throw error;
      },
    );
    pieces.set(index, entry);
    return entry.promise;
  }

  get progress() {
    const wanted = this.needed(this.offset);
    const done = wanted.reduce((sum, index) => sum + (this.pieces.get(index)?.done ?? 0), 0);
    return done / (wanted.length * this.stems.length);
  }

  async load(variant, seconds) {
    const again = this.playing || this.resumeAfterLoad;
    this.halt();
    Object.assign(this, { variant, seconds, pieces: new Map(), stock: new Map(), offset: Math.min(this.offset, seconds) });
    return this.prepare(again);
  }

  async prepare(again) {
    this.token += 1;
    const mine = this.token;
    this.resumeAfterLoad = again;
    this.loading = true;
    this.onChange();
    try {
      await Promise.all(this.needed(this.offset).map((index) => this.fetchTracks(index)));
      if (mine !== this.token) return false;
      this.loading = false;
      if (this.resumeAfterLoad) this.start();
      this.resumeAfterLoad = false;
      this.onChange();
      this.fill();
      this.stockUp();
      return true;
    } catch (error) {
      if (mine !== this.token) return false;
      const wanted = this.resumeAfterLoad;
      this.loading = false;
      this.resumeAfterLoad = false;
      this.onChange();
      this.onTrouble(error, wanted);
      return false;
    }
  }

  fill() {
    const now = this.pieceAt(this.clockPosition());
    for (const index of this.pieces.keys()) if (index < now - 1 || index > now + AHEAD) this.pieces.delete(index);
    const { pieces } = this;
    for (let index = now; index <= Math.min(now + AHEAD, this.lastPiece); index += 1) {
      if (!pieces.has(index)) this.fetchTracks(index).then(() => this.pieces === pieces && this.fill(), () => {});
      if (this.playing && this.has(index) && !this.sources.has(index)) this.schedule(index);
    }
  }

  schedule(index) {
    const { tracks } = this.pieces.get(index);
    const { from } = this.span(index);
    const opens = index * this.piece.seconds;
    const closes = Math.min(this.seconds, opens + this.piece.seconds);
    const begin = Math.max(this.offset, index === 0 ? 0 : opens - CROSS);
    const end = index === this.lastPiece ? this.seconds : closes + CROSS;
    const when = this.startedAt + begin - this.offset;
    if (when < this.context.currentTime) return;
    const nodes = this.stems.map((stem) => {
      const source = this.context.createBufferSource();
      const edge = this.context.createGain();
      source.buffer = tracks[stem].buffer;
      source.connect(edge).connect(this.gains[stem]);
      edge.gain.setValueAtTime(begin === 0 ? 1 : 0, when);
      if (begin > 0) edge.gain.linearRampToValueAtTime(1, when + 2 * CROSS);
      if (index < this.lastPiece) {
        edge.gain.setValueAtTime(1, this.startedAt + closes - CROSS - this.offset);
        edge.gain.linearRampToValueAtTime(0, this.startedAt + end - this.offset);
      }
      source.start(when, begin - from + tracks[stem].skip, end - begin);
      return { source, edge };
    });
    nodes[0].source.onended = () => this.pieceEnded(index);
    this.sources.set(index, nodes);
  }

  pieceEnded(index) {
    if (!this.playing) return;
    for (const { source, edge } of this.sources.get(index)) {
      source.disconnect();
      edge.disconnect();
    }
    this.sources.set(index, []);
    this.fill();
  }

  start() {
    if (this.offset >= this.seconds - 0.05) this.offset = 0;
    if (!this.ready) return this.prepare(true);
    const { sampleRate, currentTime } = this.context;
    this.offset = Math.round(this.offset * sampleRate) / sampleRate;
    this.startedAt = currentTime + START_DELAY;
    this.playing = true;
    this.fill();
    this.onChange();
  }

  halt() {
    this.token += 1;
    for (const nodes of this.sources.values()) {
      for (const { source, edge } of nodes) {
        source.onended = null;
        source.stop();
        source.disconnect();
        edge.disconnect();
      }
    }
    this.sources.clear();
    this.playing = false;
    this.loading = false;
  }

  async play() {
    await this.wake();
    if (this.playing) return;
    if (this.loading) this.resumeAfterLoad = true;
    else this.start();
  }

  pause() {
    this.resumeAfterLoad = false;
    if (!this.playing) return;
    this.offset = this.clockPosition();
    this.halt();
    this.onChange();
  }

  seek(time) {
    const target = Math.min(Math.max(0, time), this.seconds ?? time);
    const again = this.playing || (this.loading && this.resumeAfterLoad);
    this.halt();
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

  soundUntil() {
    let next = this.pieceAt(this.offset);
    while (this.sources.has(next)) next += 1;
    return next * this.piece.seconds;
  }

  tick() {
    if (!this.playing) return;
    const now = this.clockPosition();
    const heard = this.soundUntil();
    if (now >= this.seconds && heard >= this.seconds) {
      this.halt();
      this.offset = 0;
      this.ended = true;
      this.onChange();
    } else if (!this.sources.has(this.pieceAt(now))) {
      this.halt();
      this.offset = Math.min(now, heard);
      this.start();
    } else if (!this.sources.has(Math.min(this.lastPiece, this.pieceAt(now) + 1))) this.fill();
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
