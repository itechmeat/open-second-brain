/**
 * A place comes to rest only when every process it left behind has ended:
 * one that writes later than anybody waited would bring back a folder that
 * was removed, or run into the next sample.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runMetrics } from "../../benchmarks/lib/free.ts";
import { makeFolders, plainPlace, type Place } from "../../benchmarks/lib/place.ts";
import { loadParts } from "../../benchmarks/lib/registry.ts";
import { leftBehind, settle } from "../../benchmarks/lib/rest.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { partsFolder } from "./parts-folder.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const work = mkdtempSync(join(tmpdir(), "o2b-rest-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function emptyPlace(name: string): Place {
  const outside = join(work, name);
  makeFolders(outside);
  return plainPlace(outside, REPO_ROOT);
}

/** Silent for longer than the quiet that is waited for, then a write. */
const lateWrite = (file: string): string => `(sleep 0.5; echo late > "${file}") >/dev/null 2>&1 &`;

// Only Linux shows the environment by which such a process is found.
describe.skipIf(process.platform !== "linux")("what a place left behind", () => {
  test("is waited for, however long it is silent", async () => {
    const place = emptyPlace("late");
    const other = emptyPlace("late-2");
    const written = join(place.outside, "late");
    await place.run(["/bin/sh", "-c", lateWrite(written)]);
    expect(leftBehind(place)).not.toEqual([]);
    expect(leftBehind(other)).toEqual([]);
    await settle(place);
    expect({ written: existsSync(written), left: leftBehind(place) }).toEqual({
      written: true,
      left: [],
    });
  });

  test("is not a process the caller still holds", async () => {
    const place = emptyPlace("held");
    const held = place.start(["/bin/sh", "-c", "read line"]);
    try {
      expect(leftBehind(place)).toEqual([]);
    } finally {
      held.kill();
      await held.exited;
    }
  });

  test("has ended before a run removes the brains of a metric", async () => {
    const run = join(work, "run");
    mkdirSync(run);
    const done = join(run, "done");
    const metric = `export default {
  dimension: "cost", title: "One that leaves a process behind", unit: "characters", stores: ["small"],
  async measure({ brain }) {
    const place = await brain("small");
    const late = \`(sleep 0.5; mkdir -p "$HOME/tmp"; echo late > "$HOME/tmp/late"; echo > "${done}") >/dev/null 2>&1 &\`;
    await place.run(["/bin/sh", "-c", late]);
    return [{ name: "all", value: 1 }];
  },
};
`;
    const parts = await loadParts(partsFolder(join(run, "parts"), { "metrics/late.ts": metric }));
    await runMetrics(parts, {
      work: run,
      metrics: ["late"],
      arm: "base",
      build: REPO_ROOT,
      repeats: 1,
    });
    expect({ ended: existsSync(done), left: readdirSync(join(run, "brains")) }).toEqual({
      ended: true,
      left: [],
    });
  });
});
