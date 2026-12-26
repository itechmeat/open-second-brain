/**
 * Seeded fault proof for the capture outbox invariant runningSessionKept: a clean staged copy
 * passes the invariant's property, and a copy with each of its patches reports
 * the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { FAULT_CHILD_TIMEOUT_MS, faultsOf, patchOf, proveFault } from "./fault-runner.ts";
import { WRONG_RESULTS } from "./properties.ts";

describe("the seeded capture outbox faults for runningSessionKept", () => {
  test(
    "a clean staged copy passes",
    async () => {
      const { ok, message } = await proveFault("runningSessionKept", null);
      expect([ok, message]).toEqual([true, undefined]);
    },
    2 * FAULT_CHILD_TIMEOUT_MS,
  );

  for (const name of faultsOf("runningSessionKept")) {
    test(
      `${name} reports its wrong result`,
      async () => {
        const { ok, message, wrongResult } = await proveFault("runningSessionKept", patchOf(name));
        expect(message ?? "").toContain(WRONG_RESULTS.runningSessionKept);
        expect([ok, wrongResult]).toEqual([false, WRONG_RESULTS.runningSessionKept]);
      },
      2 * FAULT_CHILD_TIMEOUT_MS,
    );
  }
});
