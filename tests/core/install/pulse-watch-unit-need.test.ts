/**
 * When the machine needs the watch service's unit (design D10.1; spec
 * `pulse-watch` "The installer keeps a service while the machine needs
 * one", scenarios "A machine that only serves the web page", "The role
 * leaves", "The role leaves, the web page stays", "The role arrives"): on
 * the brain store, while it serves the web page or writes the Markdown
 * page; neither, or no store, and the unit goes. Then the step keeps or
 * removes the unit by that answer, into the test's own folders.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { keepPulseWatchUnit, pulseWatchNeedOf } from "../../../src/cli/install/pulse-watch-unit.ts";
import { pulseWatchUnitInstalled } from "../../../src/core/pages/pulse/watch-unit.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { enterMachine, watchedMachine } from "../pulse/fixtures/watch.ts";
import { machineDirs, RecordingRunner, unitInput } from "./fixtures/pulse-watch-unit.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const leaves: Array<() => void> = [];
afterEach(() => {
  for (const leave of leaves.splice(0)) leave();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

function machine(options: Parameters<typeof watchedMachine>[3]) {
  const w = watchedMachine(stores, mkTemp, "dev-a", options);
  leaves.push(enterMachine(w));
  return w;
}

describe("whether the machine needs the watch service", () => {
  test("a machine that only serves the web page needs it", async () => {
    const w = machine({});
    expect((await pulseWatchNeedOf(w.config)).need).toBe("yes");
  });

  test("the writer machine with the web page off needs it", async () => {
    const w = machine({ writer: true, keys: { pulse_web: "off" } });
    expect(await pulseWatchNeedOf(w.config)).toEqual({
      need: "yes",
      reason: "this machine writes the Markdown page",
    });
  });

  test("neither reason: not needed, and the unit goes", async () => {
    const w = machine({ keys: { pulse_web: "off" } });
    const need = await pulseWatchNeedOf(w.config);
    expect(need.need).toBe("no");
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    expect(pulseWatchUnitInstalled(dirs)).toBe(true);
    expect(keepPulseWatchUnit(unitInput(dirs, new RecordingRunner(), { need })).action).toBe(
      "removed",
    );
    expect(pulseWatchUnitInstalled(dirs)).toBe(false);
  });

  test("a machine off the brain store does not need it", async () => {
    const config = `${mkTemp("o2b-pulse-unit-nostore-")}/config.yaml`;
    const saved = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = `${mkTemp("o2b-pulse-unit-root-")}/none`;
    leaves.push(() => {
      if (saved === undefined) delete process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
      else process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = saved;
    });
    expect(await pulseWatchNeedOf(config)).toEqual({
      need: "no",
      reason: "this machine is not on the brain store",
    });
  });
});
