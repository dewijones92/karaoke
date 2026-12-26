import { canKeep, forget, isKept, keep, olderCopies } from "./offline.js";
import { $, log, megabytes } from "./page.js";
import { STRINGS } from "./strings.js";

export function offlinePanel(song, state) {
  let stage = "none";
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
    const button = $("#offline button");
    const size = megabytes(song.bytes);
    button.textContent = saving ? `${words().stop} (${Math.round(share * 100)}%)` : stage === "kept" ? words().remove : `${words().save} (${size})`;
    document.documentElement.dataset.offline = stage;
  };

  const look = async () => {
    stage = (await isKept(song)) ? "kept" : (await olderCopies(song)).length ? "old" : "none";
    show();
  };

  const save = async () => {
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
      stopper.abort();
    }
    state.saving = false;
    await look();
  };

  $("#offline button").addEventListener("click", async () => {
    if (stage === "saving") return stopper.abort();
    if (stage !== "kept") return save();
    trouble = "";
    await forget(song);
    await look();
  });
  if (canKeep()) look();
  return show;
}
