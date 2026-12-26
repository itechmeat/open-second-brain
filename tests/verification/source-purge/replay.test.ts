/**
 * Conformance of the folder forget model: every kept trace replays on a device
 * through the preview and the confirmation, state by state. A changed
 * intermediate state fails at that state even when the final state agrees.
 */
import { describe, expect, test } from "bun:test";

import { readTraces, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { MAPPED, replayTrace, UNMAPPED } from "./replay.ts";
import { SCHEDULES } from "./schedules.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);

describe("the kept folder forget traces replay on a device", () => {
  test("every schedule has a kept trace, and every variable of the model is compared or named", () => {
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
    const names = Object.keys(kept.get("forgotten-at-once")!.states[0]!.vars as object);
    expect(names.filter((name) => !name.startsWith("#")).toSorted()).toEqual(
      [...MAPPED, ...UNMAPPED].toSorted(),
    );
  });

  for (const schedule of SCHEDULES) {
    test(
      schedule.name,
      async () => {
        expect(await replayTrace(kept.get(schedule.name)!)).toEqual([]);
      },
      60_000,
    );
  }

  test("a changed intermediate state fails at that state though the final state agrees", async () => {
    const trace = structuredClone(kept.get("forgotten-at-once")!) as Trace;
    (trace.states[3]!.vars as Record<string, Json>)["phase"] = "done";
    expect(await replayTrace(trace)).toEqual([
      'trace forgotten-at-once, state 3 (appendShared): phase expected "done", got "shared"',
    ]);
  }, 60_000);
});
