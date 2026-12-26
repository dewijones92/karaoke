import { log } from "./page.js";

export async function stayUpToDate(busy) {
  if (!("serviceWorker" in navigator)) return;
  const { serviceWorker } = navigator;
  let had = Boolean(serviceWorker.controller);
  serviceWorker.addEventListener("controllerchange", () => {
    log(had ? "a newer version took over" : "this page now also opens without internet", busy() ? "while singing" : "");
    if (had && !busy()) location.reload();
    had = true;
  });
  try {
    const registration = await serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" });
    const take = () => {
      if (registration.waiting && !busy()) registration.waiting.postMessage("take over");
    };
    registration.addEventListener("updatefound", () => registration.installing?.addEventListener("statechange", take));
    take();
  } catch (error) {
    log("no copy for offline use", error.message);
  }
}
