import { STRINGS } from "./strings.js";

export const $ = (selector) => document.querySelector(selector);
export const log = (...words) => console.info("dewidebug", ...words);
export const clockText = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const megabytes = (bytes) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
export const make = (tag, properties, ...inside) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...inside);
  return element;
};

export const saved = {
  read(name, otherwise) {
    try {
      return localStorage.getItem(`karaoke.${name}`) ?? otherwise;
    } catch {
      return otherwise;
    }
  },
  write(name, value) {
    try {
      localStorage.setItem(`karaoke.${name}`, value);
    } catch {
      log("nothing saved, storage is closed", name);
    }
  },
};

export const fetchOk = async (address, options) => {
  const answer = await fetch(address, options);
  if (!answer.ok) throw Object.assign(new Error(`${address}: ${answer.status}`), { gone: answer.status === 404 });
  return answer;
};

export const fetchBytes = async (address, { signal, alive }) => {
  const reader = (await fetchOk(address, { signal })).body.getReader();
  const parts = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    alive();
    parts.push(part.value);
  }
  return new Blob(parts).arrayBuffer();
};

export const label = (language) => {
  const words = STRINGS[language];
  document.documentElement.lang = language === "zh" ? "zh-Hant-TW" : "en";
  for (const element of document.querySelectorAll("[data-text]")) element.textContent = words[element.dataset.text];
  for (const button of document.querySelectorAll(".language")) {
    button.textContent = words.other;
    button.setAttribute("aria-label", words.otherLabel);
  }
};

export const onLanguage = (state, write) => {
  for (const button of document.querySelectorAll(".language")) {
    button.addEventListener("click", () => {
      state.language = state.language === "zh" ? "en" : "zh";
      saved.write("language", state.language);
      write();
    });
  }
};
