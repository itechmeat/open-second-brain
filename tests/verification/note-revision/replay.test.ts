/**
 * Conformance of the note revision model: every kept trace replays with two
 * writer processes, state by state. A changed intermediate state fails at that
 * state even when the final state agrees.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { readTraces, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { Machine } from "./driver.ts";
import { MAPPED, MAPPED_FIELDS, replayTrace, UNMAPPED, UNMAPPED_FIELDS } from "./replay.ts";
import { SCHEDULES } from "./schedules.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);
type Vars = Record<string, Json>;

let machine: Machine;
beforeAll(async () => {
  machine = new Machine();
  await machine.ready();
}, 60_000);
afterAll(() => machine.close());

describe("the kept note revision traces replay with two writers", () => {
  test("every schedule has a kept trace, and every variable of the model is compared or named", () => {
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
    const vars = kept.get("applied")!.states[0]!.vars as Vars;
    const names = Object.keys(vars).filter((name) => !name.startsWith("#"));
    expect(names.toSorted()).toEqual([...MAPPED, ...UNMAPPED].toSorted());
    const writer = (vars["writers"] as Vars)["1"] as Vars;
    expect(Object.keys(writer).toSorted()).toEqual(
      [...MAPPED_FIELDS, ...UNMAPPED_FIELDS].toSorted(),
    );
  });

  for (const schedule of SCHEDULES) {
    test(
      schedule.name,
      async () => {
        expect(await replayTrace(machine, kept.get(schedule.name)!)).toEqual([]);
      },
      60_000,
    );
  }

  test("a changed intermediate state fails at that state though the final state agrees", async () => {
    const trace = structuredClone(kept.get("applied")!) as Trace;
    (trace.states[3]!.vars as Vars)["holder"] = 0;
    expect(await replayTrace(machine, trace)).toEqual([
      "trace applied, state 3 (takeLock): holder expected 0, got 1",
    ]);
  }, 60_000);
});
