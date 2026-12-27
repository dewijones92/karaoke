import { $, log, saved } from "./page.js";

const DISMISSED = "installHint";
let offer = null;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  offer = event;
  hint();
});

const onHomeScreen = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iphone = () => navigator.standalone !== undefined && /iPhone|iPad|Macintosh/.test(navigator.userAgent);

export function hint() {
  const box = $("#install");
  const kind = offer ? "button" : iphone() ? "share" : null;
  box.hidden = !kind || onHomeScreen() || saved.read(DISMISSED, "") === "no" || $("#list").hidden;
  $("#install-share").hidden = kind !== "share";
  $("#install-offer").hidden = kind !== "button";
  $("#install-now").hidden = kind !== "button";
}

$("#install-no").addEventListener("click", () => {
  saved.write(DISMISSED, "no");
  hint();
});

$("#install-now").addEventListener("click", async () => {
  const asked = offer;
  offer = null;
  await asked.prompt();
  const { outcome } = await asked.userChoice;
  log("home screen", outcome);
  saved.write(DISMISSED, "no");
  hint();
});
