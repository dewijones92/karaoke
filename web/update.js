import { log } from "./page.js";

export function stayUpToDate(busy) {
  if (!("serviceWorker" in navigator)) return () => {};
  const { serviceWorker } = navigator;
  let had = Boolean(serviceWorker.controller);
  let outdated = false;
  let registration;
  const take = () => {
    if (busy()) return;
    if (outdated) location.reload();
    else registration?.waiting?.postMessage("take over");
  };
  const watch = () => registration.installing?.addEventListener("statechange", take);
  serviceWorker.addEventListener("controllerchange", () => {
    log(had ? "a newer version took over" : "this page now also opens without internet", busy() ? "while singing" : "");
    outdated = had;
    had = true;
    take();
  });
  const register = async () => {
    registration = await serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" });
    registration.addEventListener("updatefound", watch);
    watch();
    take();
  };
  register().catch((error) => log("no copy for offline use", error.message));
  return () => {
    registration?.update().catch((error) => log("no newer version found", error.message));
    take();
  };
}
