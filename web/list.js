import { hint } from "./install.js";
import { isKept } from "./offline.js";
import { $, clockText, label, log, make, onLanguage, saved } from "./page.js";
import { STRINGS } from "./strings.js";

const card = (song, language, kept) => {
  const facts = [make("small", { className: "length", textContent: `⏱️ ${clockText(Math.round(song.seconds))}` })];
  if (kept) facts.push(make("small", { className: "kept", textContent: STRINGS[language].kept }));
  return make(
    "a",
    { href: `?song=${encodeURIComponent(song.id)}` },
    make("img", { src: song.picture, alt: "", width: 1344, height: 756 }),
    make("span", {}, make("strong", { textContent: song.title[language] }), ...facts),
  );
};

export async function chooseSong(songs) {
  const state = { language: saved.read("language", "zh") };
  const kept = await Promise.all(songs.map(isKept));
  const write = () => {
    label(state.language);
    document.title = STRINGS[state.language].page;
    $("#list .cards").replaceChildren(...songs.map((song, index) => card(song, state.language, kept[index])));
  };
  $("#app").hidden = true;
  $("#list").hidden = false;
  onLanguage(state, write);
  write();
  hint();
  document.documentElement.dataset.ready = "yes";
  log("song list", songs.length);
}
