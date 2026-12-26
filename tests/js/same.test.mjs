import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import * as before from "../../old/web/stage.js";
import * as after from "../../web/stage.js";

const timing = (cwd, id) => JSON.parse(execFileSync("python3", ["-c", `import json; from karaoke.score import load; print(json.dumps(load("${id}").timing()))`], { cwd, maxBuffer: 1e9 }));

for (const id of ["moon", "reasons", "westsea"]) {
  test(`one-off: ${id} is drawn at the same moments as before`, () => {
    const old = timing("old", id);
    const now = timing("new", id);
    let checked = 0;
    for (const speed of ["normal", "slow"]) {
      const lines = before.arrangeLines(old.speeds[speed].lines);
      for (let time = 0; time < old.speeds[speed].seconds; time += 1 / 30) {
        const was = before.linesOnScreen(lines, time).map(({ line, index, opacity }) => [index, line.slot, opacity, before.sweepAt(line, time), before.dotsAt(line, time)]);
        const is = after.linesOnScreen(now.speeds[speed].lines, time).map(({ line, index, opacity }) => [index, line.place === "upper" ? 0 : 1, opacity, after.sweepAt(line, time), after.dotsAt(line, time)]);
        assert.equal(is.length, was.length, `${speed} ${time}`);
        for (const [n, value] of is.flat().entries()) assert.ok(Math.abs(value - was.flat()[n]) < 1e-3, `${speed} ${time} ${is} ${was}`);
        checked += is.length;
      }
    }
    console.info("dewidebug same for", id, checked, "lines on frames");
  });
}
