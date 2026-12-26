/**
 * Conformance by replay: every committed trace of the rule lifecycle
 * protocol is replayed through the module's door onto temporary store-only
 * vaults and compared with the model state after every step.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { replayTrace } from "./replay.ts";
import { KEPT_DIR } from "./traces.ts";
import { readTraces } from "./trace-tool.ts";

setDefaultTimeout(120_000);

function canon(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canon);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .toSorted()
        .map((key) => [key, canon((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

const TRACES = readTraces(KEPT_DIR);
const ROWS = [
  "retireKeeps",
  "retiredStays",
  "ownerWins",
  "mergeOnce",
  "chainTip",
  "stateOnly",
  "strikeGate",
  "stateAsOne",
  "restoreMatches",
] as const;

describe("rule lifecycle conformance replay", () => {
  for (const row of ROWS) {
    test(`replay ${row}`, () => {
      const traces = [...TRACES.values()].filter((trace) => trace.row === row);
      expect(traces.length).toBeGreaterThan(0);
      for (const trace of traces) {
        const checks = replayTrace(trace);
        expect(new Set(checks.map((check) => check.step)).size).toBe(trace.steps.length + 1);
        for (const check of checks) {
          expect(
            canon({
              trace: check.trace,
              step: check.step,
              record: check.record,
              value: check.actual,
            }),
          ).toEqual(
            canon({
              trace: check.trace,
              step: check.step,
              record: check.record,
              value: check.expected,
            }),
          );
        }
      }
    });
  }
});
