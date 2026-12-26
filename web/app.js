import { chooseSong } from "./list.js";
import { offlinePanel } from "./offline-panel.js";
import { $, clockText, fetchBytes, fetchOk, label, log, make, megabytes, onLanguage, saved } from "./page.js";
import { Player, sameBeat } from "./player.js";
import { readList, readSong } from "./song.js";
import { Stage } from "./stage.js";
import { STRINGS } from "./strings.js";
import { stayUpToDate } from "./update.js";

const FULL_VOLUME = 80;
const HIDE_AFTER = 3500;
const loadImage = (address) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => image.decode().then(() => resolve(image), () => resolve(image));
    image.onerror = () => reject(new Error(address));
    image.src = address;
  });

async function main() {
  const address = new URL("songs/index.json", document.baseURI).href;
  const songs = readList(await (await fetchOk(address)).json(), address);
  const asked = new URLSearchParams(location.search);
  if (asked.has("songs")) {
    await chooseSong(songs);
    stayUpToDate(() => false);
    return;
  }
  const wanted = asked.get("song");
  const chosen = songs.find((each) => each.id === wanted) ?? songs[0];
  const song = readSong(await (await fetchOk(chosen.data)).json(), chosen.data);

  const state = { language: saved.read("language", "zh"), speed: "normal", key: "original", lift: 0, wantedLift: 0, imageTrouble: false, trouble: false, saving: false };
  const words = () => STRINGS[state.language];
  const images = {};
  const canvas = $("#stage");
  const context = canvas.getContext("2d");

  const fonts = ["900 40px KaraokeSans", "600 40px KaraokeLatin", "400 40px KaraokeRound"];
  await Promise.all(fonts.map((font) => document.fonts.load(font, "月ǎ")));

  const stage = new Stage({
    timing: song,
    speed: state.speed,
    images,
    words: words(),
    createCanvas: (width, height) => Object.assign(document.createElement("canvas"), { width, height }),
  });

  const variant = () => `${state.speed} ${state.key}`;
  const player = new Player({
    createContext: () => new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100, latencyHint: "playback" }),
    fetchPiece: (name, stem, index, how) => fetchBytes(song.tracks[name][stem][index], how),
    piece: song.piece,
    stems: song.stems,
    onChange: () => refresh(),
    onTrouble: (error, wanted) => {
      log("music failed", error.message);
      Object.assign(state, { trouble: true, wanted });
      refresh();
      if (error.gone) replaced();
    },
  });
  song.stems.forEach((stem) => {
    const row = $(`.fader[data-stem="${stem}"]`);
    player.volumes[stem] = Number(row.querySelector("input").value) / FULL_VOLUME;
  });

  document.documentElement.classList.toggle("no-singer", !song.stems.includes("vocals"));

  const table = () => song.speeds[state.speed];

  const loadMusic = async () => {
    const name = variant();
    const began = performance.now();
    log("loading", name);
    if (await player.load(name, table().seconds)) log("ready", name, "after", Math.round(performance.now() - began), "ms");
  };

  let lookForNewer = () => {};
  const replaced = () => {
    log("the files of this version are gone from the site");
    state.outdated = true;
    lookForNewer();
  };

  const begin = async () => {
    $("#start").hidden = true;
    state.trouble = false;
    const awake = player.wake();
    if (player.variant !== variant()) {
      player.resumeAfterLoad = true;
      loadMusic();
      await awake;
      return;
    }
    await awake;
    await player.play();
  };

  const toggle = () => {
    if (player.playing) player.pause();
    else if (player.loading) {
      player.resumeAfterLoad = !player.resumeAfterLoad;
      refresh();
    } else begin();
  };

  const change = (field, value) => {
    if (state[field] === value) return;
    const before = table();
    if (player.playing) player.offset = player.clockPosition();
    state[field] = value;
    state.trouble = false;
    if (field === "speed") {
      player.offset = sameBeat(before, table(), player.offset);
      stage.setSpeed(value);
    }
    player.seconds = table().seconds;
    if (player.context) loadMusic();
    refresh();
  };

  let wakeLock = null;
  let askingForLock = false;
  const keepAwake = async () => {
    if (!("wakeLock" in navigator) || askingForLock) return;
    if (player.playing && !wakeLock && document.visibilityState === "visible") {
      askingForLock = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        lock.addEventListener("release", () => {
          if (wakeLock === lock) wakeLock = null;
        });
        wakeLock = lock;
      } catch (error) {
        log("screen may sleep", error.message);
      }
      askingForLock = false;
    }
    if (!player.playing && wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      await lock.release();
    }
  };

  let hideTimer;
  let shownAt = 0;
  let wasPlaying = false;
  const showBar = () => {
    if (document.documentElement.classList.contains("quiet")) shownAt = performance.now();
    document.documentElement.classList.remove("quiet");
    clearTimeout(hideTimer);
    if (immersive() && player.playing) hideTimer = setTimeout(hideBar, HIDE_AFTER);
  };
  const hideBar = () => {
    if (immersive() && player.playing) document.documentElement.classList.add("quiet");
  };

  const short = matchMedia("(orientation: landscape) and (max-height: 500px)");
  let chosenFull = false;
  const immersive = () => chosenFull || short.matches || Boolean(document.fullscreenElement ?? document.webkitFullscreenElement);

  const layout = () => {
    document.documentElement.classList.toggle("immersive", immersive());
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const box = canvas.getBoundingClientRect();
    const width = Math.round(box.width * ratio);
    const height = Math.round(box.height * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    $("#full").setAttribute("aria-label", immersive() ? words().leaveFull : words().full);
  };

  const toggleFull = async () => {
    const root = document.documentElement;
    if (chosenFull || document.fullscreenElement || document.webkitFullscreenElement) {
      chosenFull = false;
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
    } else {
      chosenFull = true;
      try {
        if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: "hide" });
        else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
      } catch (error) {
        log("page fills the window instead", error.message);
      }
    }
    layout();
    showBar();
  };

  const wasFull = { value: false };
  const fullChanged = () => {
    const now = Boolean(document.fullscreenElement ?? document.webkitFullscreenElement);
    if (wasFull.value && !now) chosenFull = false;
    wasFull.value = now;
    layout();
    showBar();
  };

  const write = () => {
    label(state.language);
    document.title = `${song.title[state.language]}｜${words().page}`;
    $("#seek").setAttribute("aria-label", words().seek);
    $("#song-credit").textContent = `${song.title[state.language]}　${song.credit[state.language]}`;
    song.stems.forEach((stem) => {
      const row = $(`.fader[data-stem="${stem}"]`);
      row.querySelector(".switch").setAttribute("aria-label", words()[stem]);
      row.querySelector("input").setAttribute("aria-label", `${words()[stem]} ${words().mixer}`);
    });
    const files = $("#downloads .files");
    files.replaceChildren(
      ...song.downloads.map((file) => {
        const size = make("small", { textContent: megabytes(file.bytes) });
        return make("a", { href: file.address, download: file.saveAs }, words()[file.label], size);
      }),
    );
    stage.setWords(words());
    layout();
    refresh();
  };

  function refresh() {
    const { playing, loading } = player;
    const button = $("#play");
    button.dataset.state = playing ? "playing" : loading ? "loading" : "paused";
    button.setAttribute("aria-label", playing ? words().pause : words().play);
    $("#end").textContent = clockText(table().seconds);
    const failed = navigator.onLine === false ? words().noInternet : words().failed;
    const status = state.trouble ? failed : loading ? `${words().loading} ${Math.round(player.progress * 100)}%` : state.imageTrouble ? words().noPictures : "";
    $("#status").hidden = !status;
    $("#status span").textContent = status;
    $("#retry").hidden = !state.trouble;
    song.stems.forEach((stem) => {
      const control = $(`.fader[data-stem="${stem}"] .switch`);
      control.setAttribute("aria-checked", String(!player.muted[stem]));
      const label = document.createElement("span");
      label.textContent = player.muted[stem] ? words().off : words().on;
      control.replaceChildren(label);
    });
    const quick = $("#quick-vocals");
    quick.setAttribute("aria-pressed", String(!player.muted.vocals));
    quick.querySelector("b").textContent = player.muted.vocals ? words().off : words().on;
    if (playing) {
      $("#start").hidden = true;
      state.trouble = false;
    }
    if (playing !== wasPlaying) {
      wasPlaying = playing;
      showBar();
      if (state.outdated && !playing) lookForNewer();
    }
    keepAwake();
  }

  let dragging = false;
  const seek = $("#seek");
  const paint = (input) => input.style.setProperty("--fill", `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
  seek.addEventListener("input", () => {
    dragging = true;
    paint(seek);
    $("#now").textContent = clockText((seek.value / 1000) * table().seconds);
  });
  seek.addEventListener("change", () => {
    dragging = false;
    player.seconds = table().seconds;
    player.seek((seek.value / 1000) * table().seconds);
  });

  document.querySelectorAll(".fader").forEach((row) => {
    const { stem } = row.dataset;
    const slider = row.querySelector("input");
    paint(slider);
    slider.addEventListener("input", () => {
      paint(slider);
      player.setLevel(stem, { volume: Number(slider.value) / FULL_VOLUME, muted: false });
      refresh();
    });
    row.querySelector(".switch").addEventListener("click", () => {
      player.setLevel(stem, { muted: !player.muted[stem] });
      refresh();
    });
  });
  $("#quick-vocals").addEventListener("click", () => {
    player.setLevel("vocals", { muted: !player.muted.vocals });
    refresh();
    showBar();
  });
  for (const input of document.querySelectorAll('input[name="key"]')) input.addEventListener("change", () => change("key", input.value));
  for (const input of document.querySelectorAll('input[name="speed"]')) input.addEventListener("change", () => change("speed", input.value));
  $("#start").addEventListener("click", begin);
  $("#play").addEventListener("click", toggle);
  $("#retry").addEventListener("click", begin);
  $("#full").addEventListener("click", toggleFull);
  canvas.addEventListener("click", () => {
    if (!immersive()) return toggle();
    if (document.documentElement.classList.contains("quiet") || !player.playing) showBar();
    else if (performance.now() - shownAt > 600) hideBar();
  });
  for (const name of ["pointermove", "focusin"]) $("#screen").addEventListener(name, (event) => event.pointerType !== "touch" && showBar());
  document.addEventListener("keydown", (event) => {
    if (event.target.matches("input, summary, a") || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === " " && !event.target.matches("button")) {
      event.preventDefault();
      toggle();
    } else if (event.key === "ArrowLeft") player.seek(player.clockPosition() - 5);
    else if (event.key === "ArrowRight") player.seek(player.clockPosition() + 5);
    else if (event.key === "Escape" && chosenFull && !document.fullscreenElement) toggleFull();
    else return;
    showBar();
  });
  document.addEventListener("visibilitychange", keepAwake);
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (!player.playing) return;
    log("headphones or speaker changed, so the song waits");
    player.pause();
  });
  window.addEventListener("online", () => {
    if (!state.trouble) return;
    if (state.wanted) return begin();
    state.trouble = false;
    loadMusic();
  });
  document.addEventListener("fullscreenchange", fullChanged);
  document.addEventListener("webkitfullscreenchange", fullChanged);
  short.addEventListener("change", () => {
    layout();
    showBar();
  });
  new ResizeObserver(layout).observe(canvas);

  const frame = () => {
    player.tick();
    const time = player.position;
    if (!dragging) {
      seek.value = String(Math.round((time / table().seconds) * 1000));
      paint(seek);
      $("#now").textContent = clockText(time);
    }
    const barUp = immersive() && !document.documentElement.classList.contains("quiet");
    const ratio = canvas.height / Math.max(1, canvas.getBoundingClientRect().height);
    state.wantedLift = barUp ? $("#bar").offsetHeight * ratio : 0;
    const shape = `${canvas.width} ${canvas.height}`;
    state.lift += (state.wantedLift - state.lift) * 0.2;
    if (state.shape !== shape || Math.abs(state.wantedLift - state.lift) < 1) state.lift = state.wantedLift;
    state.shape = shape;
    const poster = !player.playing && player.offset === 0;
    stage.draw(context, canvas.width, canvas.height, poster ? 3.5 : time, { lift: state.lift });
    requestAnimationFrame(frame);
  };

  const showOffline = offlinePanel(song, state, replaced);
  onLanguage(state, () => {
    write();
    showOffline();
  });
  write();
  showOffline();
  const names = [...new Set([...song.speeds.normal.pictures.map((cue) => cue.picture), ...Object.keys(song.pictures)])];
  const pictureOf = (name) => loadImage(song.pictures[name].address);
  images[names[0]] = await pictureOf(names[0]).catch(() => undefined);
  frame();
  window.karaoke = { player, stage, state, song };
  document.documentElement.dataset.ready = "yes";
  lookForNewer = stayUpToDate(
    () => state.saving || player.playing || player.loading || (Boolean(player.context) && !(state.outdated && (state.trouble || player.offset === 0))),
  );
  const missing = [];
  for (const name of names.filter((each) => !images[each])) {
    try {
      images[name] = await pictureOf(name);
    } catch (error) {
      missing.push(error.message);
    }
  }
  if (missing.length) {
    log("pictures missing", missing.join(", "));
    state.imageTrouble = true;
    refresh();
  }
  document.documentElement.dataset.pictures = "loaded";
}

main().catch((error) => {
  log("page failed", error.stack ?? error.message);
  const status = $("#status");
  status.hidden = false;
  $("#status span").textContent = navigator.onLine === false ? STRINGS.zh.noInternet : STRINGS.zh.pageFailed;
  $("#retry").hidden = false;
  $("#retry").addEventListener("click", () => location.reload());
});
