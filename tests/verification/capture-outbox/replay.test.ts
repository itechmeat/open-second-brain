/**
 * Conformance of the capture outbox model: every kept trace replays against
 * the real outbox and the real look into the lifecycle log, state by state. A
 * changed state in the middle fails there though the last state agrees.
 */
import { describe, expect, test } from "bun:test";

import { readTraces, type Json } from "../rule-lifecycle/trace-tool.ts";
import { MAPPED, replayTrace, UNMAPPED } from "./replay.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);

describe("the kept capture outbox traces replay against the code", () => {
  for (const [name, trace] of kept) {
    test(
      name,
      async () => {
        expect(await replayTrace(trace)).toEqual([]);
      },
      60_000,
    );
  }

  test("every variable of the model is compared or named as its own", () => {
    const vars = Object.keys(kept.get("stored")!.states[0]!.vars as Record<string, Json>);
    expect(vars.filter((name) => !name.startsWith("#")).toSorted()).toEqual(
      [...MAPPED, ...UNMAPPED].toSorted(),
    );
  });

  test("a changed state in the middle fails there", async () => {
    const trace = structuredClone(kept.get("stored")!);
    const middle = trace.states[3]!.vars as Record<string, Record<string, Json>>;
    middle["facts"]!["resume"] = false;
    expect(await replayTrace(trace)).toEqual([
      "trace stored, state 3 (fact): .facts.resume expected false, got true",
    ]);
  }, 60_000);
});
