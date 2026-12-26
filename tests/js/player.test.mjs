import assert from "node:assert/strict";
import test from "node:test";
import { Player, STEMS } from "../../web/player.js";

const piece = { seconds: 20, overlap: 0.25 };
const settle = () => new Promise((done) => setTimeout(done, 5));

const node = (more = {}) => ({ connect: (next) => next, disconnect() {}, ...more });
const knob = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });

function room() {
  const started = [];
  const context = {
    currentTime: 0,
    sampleRate: 44100,
    state: "running",
    destination: {},
    resume: async () => {},
    addEventListener() {},
    createGain: () => node({ gain: knob() }),
    createBufferSource() {
      const source = node({ stop() {}, start: (when, from, length) => started.push({ when, from, length, piece: source.buffer.piece, stem: source.buffer.stem }) });
      return source;
    },
    decodeAudioData: async (bytes) => JSON.parse(new TextDecoder().decode(bytes)),
  };
  return { context, started };
}

function setUp({ seconds = 50, fail = () => false, retries = [] } = {}) {
  const { context, started } = room();
  const asked = [];
  const troubles = [];
  const player = new Player({
    createContext: () => context,
    piece,
    retries,
    onTrouble: (error) => troubles.push(error.message),
    fetchPiece: async (variant, stem, index) => {
      asked.push(`${variant} ${stem} ${index}`);
      if (fail(index)) throw new Error("no connection");
      return new TextEncoder().encode(JSON.stringify({ duration: player.span(index).length, piece: index, stem })).buffer;
    },
  });
  return { player, context, started, asked, troubles, seconds };
}

test("the pieces follow each other on one clock", async () => {
  const { player, started, seconds } = setUp();
  await player.wake();
  await player.load("normal+0", seconds);
  await player.play();
  await settle();
  assert.equal(started.length, 9);
  for (const { when, from, piece: index } of started) assert.ok(Math.abs(when - player.startedAt - (player.span(index).from + from)) < 1e-9, `piece ${index}`);
  for (const stem of STEMS) {
    const mine = started.filter((each) => each.stem === stem).sort((a, b) => a.piece - b.piece);
    for (const [order, each] of mine.entries()) {
      if (order) assert.ok(Math.abs(mine[order - 1].when + mine[order - 1].length - each.when - 0.01) < 1e-9, "they cross for 10 ms");
    }
    assert.ok(Math.abs(mine.at(-1).when + mine.at(-1).length - player.startedAt - seconds) < 1e-9);
  }
});

test("a long song never has more than four pieces ready", async () => {
  const { player, context, seconds } = setUp({ seconds: 330 });
  await player.wake();
  await player.load("normal+0", seconds);
  await player.play();
  for (let time = 0; time < 300; time += 2) {
    context.currentTime = time;
    player.tick();
    await settle();
    assert.ok(player.pieces.size <= 4);
    assert.ok(player.playing, `at ${time}`);
  }
});

test("the words stop where the sound stops, and go on when it is back", async () => {
  let down = true;
  const { player, context, troubles, seconds } = setUp({ fail: (index) => down && index === 1 });
  await player.wake();
  await player.load("normal+0", seconds);
  await player.play();
  await settle();
  context.currentTime = 31;
  player.tick();
  await settle();
  assert.equal(player.playing, false);
  assert.equal(player.position, 20);
  assert.deepEqual(troubles, ["no connection"]);
  down = false;
  await player.play();
  await settle();
  assert.equal(player.playing, true);
  assert.ok(Math.abs(player.offset - 20) < 1e-9);
});

test("a short break in the connection is tried again without a word", async () => {
  let left = 2;
  const { player, troubles, seconds } = setUp({ retries: [1, 1], fail: (index) => index === 0 && left-- > 0 });
  await player.wake();
  assert.equal(await player.load("normal+0", seconds), true);
  assert.deepEqual(troubles, []);
});

test("another key replaces a load that is still going on", async () => {
  const { player, asked, seconds } = setUp();
  await player.wake();
  const first = player.load("normal-3", seconds);
  const second = player.load("normal+3", seconds);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(player.progress, 1);
  await settle();
  assert.equal(asked.filter((each) => each.startsWith("normal+3")).length, 9);
  assert.equal(asked.filter((each) => each.startsWith("normal-3")).length, 3);
});
