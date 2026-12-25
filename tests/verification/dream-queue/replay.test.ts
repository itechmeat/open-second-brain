/**
 * Conformance of the late answer model: every kept trace replays on a device
 * through the door of `core/dream`, state by state. A changed intermediate
 * state fails at that state even when the final state agrees.
 */
import { describe, expect, test } from "bun:test";

import { readTraces, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { MAPPED, replayTrace, UNMAPPED } from "./replay.ts";
import { SCHEDULES } from "./schedules.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);

describe("the kept late answer traces replay through the door", () => {
  test("every schedule has a kept trace, and every variable of the model is compared or named", () => {
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
    const names = Object.keys(kept.get("applied-once")!.states[0]!.vars as object);
    expect(names.filter((name) => !name.startsWith("#")).toSorted()).toEqual(
      [...MAPPED, ...UNMAPPED].toSorted(),
    );
  });

  for (const schedule of SCHEDULES) {
    test(
      schedule.name,
      () => {
        expect(replayTrace(kept.get(schedule.name)!)).toEqual([]);
      },
      60_000,
    );
  }

  test("a changed intermediate state fails at that state though the final state agrees", () => {
    const trace = structuredClone(kept.get("applied-once")!) as Trace;
    (trace.states[2]!.vars as Record<string, Json>)["work"] = "finished";
    expect(replayTrace(trace)).toEqual([
      'trace applied-once, state 2 (beginApply): work expected "finished", got "accepted"',
    ]);
  }, 60_000);
});
