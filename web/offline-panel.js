import { canKeep, copiesOf, forget, isKept, keep, nameOf } from "./offline.js";
import { $, log, megabytes } from "./page.js";
import { STRINGS } from "./strings.js";

export function offlinePanel(song, state, replaced) {
  let stage = "none";
  let copies = [];
  let trouble = "";
  let share = 0;
  let stopper = null;
  const words = () => STRINGS[state.language];

  const show = () => {
    $("#offline").hidden = !canKeep();
    const saving = stage === "saving";
    const story = { none: words().saveWhy, old: words().saveNew, kept: words().saved, saving: words().saving };
    $("#offline p").textContent = trouble && !saving ? words()[trouble] : story[stage];
    const meter = $("#offline progress");
    meter.hidden = !saving;
    meter.value = share;
    meter.setAttribute("aria-label", words().saving);
    const button = $("#offline-save");
    const size = megabytes(song.bytes);
    button.textContent = saving ? `${words().stop} (${Math.round(share * 100)}%)` : stage === "kept" ? words().remove : `${words().save} (${size})`;
    $("#offline-remove").hidden = saving || stage === "kept" || !copies.length;
    document.documentElement.dataset.offline = stage;
  };

  const look = async () => {
    copies = await copiesOf(song);
    stage = (await isKept(song)) ? "kept" : copies.some((name) => name !== nameOf(song)) ? "old" : "none";
    show();
  };

  const save = async () => {
    let outdated = false;
    stopper = new AbortController();
    Object.assign(state, { saving: true });
    stage = "saving";
    trouble = "";
    show();
    try {
      await keep(song, {
        signal: stopper.signal,
        onProgress: (part) => {
          share = part;
          show();
        },
      });
    } catch (error) {
      if (!stopper.signal.aborted) trouble = error.full ? "noRoom" : "saveFailed";
      log("not saved", error.message);
      outdated = Boolean(error.gone);
      stopper.abort();
    }
    state.saving = false;
    await look();
    if (outdated) replaced();
  };

  const remove = async () => {
    trouble = "";
    await forget(song);
    await look();
  };

  $("#offline-remove").addEventListener("click", remove);
  $("#offline-save").addEventListener("click", () => {
    if (stage === "saving") return stopper.abort();
    return stage === "kept" ? remove() : save();
  });
  if (canKeep()) look();
  return show;
}
