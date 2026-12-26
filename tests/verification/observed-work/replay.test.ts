/**
 * Conformance of the observed work model: every kept trace replays against
 * the real rule, the real board and the real device record, state by state. A
 * changed state in the middle fails there though the last state agrees.
 */
import { afterAll, describe, expect, test } from "bun:test";

import { readTraces, type Json } from "../rule-lifecycle/trace-tool.ts";
import { endWorkers } from "./conformance.ts";
import { ENVIRONMENT, MAPPED, replayTrace, UNMAPPED } from "./replay.ts";
import { KEPT_DIR } from "./traces.ts";

const kept = readTraces(KEPT_DIR);
afterAll(endWorkers);

describe("the kept observed work traces replay against the code", () => {
  for (const [name, trace] of kept) {
    test(
      name,
      async () => {
        expect(await replayTrace(trace)).toEqual([]);
      },
      60_000,
    );
  }

  test("every variable of the model is compared, set by the adapter or named as its own", () => {
    const vars = Object.keys(kept.get("question")!.states[0]!.vars as Record<string, Json>);
    expect(vars.filter((name) => !name.startsWith("#")).toSorted()).toEqual(
      [...MAPPED, ...ENVIRONMENT, ...UNMAPPED].toSorted(),
    );
  });

  test("a changed state in the middle fails there", async () => {
    const trace = structuredClone(kept.get("one-of-two-files")!);
    const middle = trace.states[7]!.vars as { cards: Record<string, { col: string }> };
    middle.cards["1"]!.col = "doing";
    expect(await replayTrace(trace)).toEqual([
      'trace one-of-two-files, state 7 (settle): .cards[0].col expected "doing", got "todo"',
    ]);
  }, 60_000);
});
