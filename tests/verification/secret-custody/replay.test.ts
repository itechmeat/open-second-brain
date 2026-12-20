/**
 * Conformance of the secret custody model: every kept trace replays against
 * the real module through its door, state by state, except the model-only
 * traces `replay.ts` names, each of which must differ from the code where its
 * reason says, so the exclusion is earned. A changed intermediate state fails
 * at that state even when the final state agrees.
 */
import { describe, expect, test } from "bun:test";

import { readTraces, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { MODEL_ONLY, replayTrace } from "./replay.ts";
import { SCHEDULES } from "./schedules.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);

describe("the kept secret custody traces replay through the door", () => {
  test("every schedule has a kept trace, and every model-only name is a schedule", () => {
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
    for (const name of Object.keys(MODEL_ONLY)) expect(kept.has(name)).toBe(true);
  });

  for (const schedule of SCHEDULES) {
    if (schedule.name in MODEL_ONLY) continue;
    test(
      schedule.name,
      async () => {
        expect(await replayTrace(kept.get(schedule.name)!)).toEqual([]);
      },
      60_000,
    );
  }

  test("a model-only trace differs from the code at its half-written state", async () => {
    for (const name of Object.keys(MODEL_ONLY)) {
      const problems = await replayTrace(kept.get(name)!);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("(crash): .hasPrev.v1");
    }
  }, 60_000);

  test("a changed intermediate state fails at that state though the final state agrees", async () => {
    const trace = structuredClone(kept.get("invocation-locked")!) as Trace;
    const middle = trace.states[3]!.vars as Record<string, Json>;
    middle["held"] = { c1: [], c2: [] };
    const problems = await replayTrace(trace);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("state 3 (unlock): .held.c1[0]");
  }, 60_000);
});
