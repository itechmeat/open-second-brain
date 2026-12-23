/**
 * Every kept trace of the dream owner model, replayed on three devices
 * through the door of `core/dream`: after each step the devices say what the
 * state of the trace says. The three witnesses of the deferred property are
 * histories the protocol allows, so they are replayed with the rest.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readTraces } from "../rule-lifecycle/trace-tool.ts";
import { replayTrace } from "./replay.ts";
import { SCHEDULES, type DreamRow } from "./schedules.ts";
import { KEPT_DIR } from "./traces.ts";

setDefaultTimeout(120_000);

const ROWS: ReadonlyArray<DreamRow> = ["convergence", "arrival", "gate", "quiescence", "handover"];
const DOOR = "../../../src/core/dream/index.ts";
const kept = readTraces(KEPT_DIR);

describe("dream owner conformance replay", () => {
  for (const row of ROWS) {
    test(`replay ${row}`, () => {
      const traces = [...kept.values()].filter((trace) => trace.row === row);
      expect(traces.length).toBeGreaterThan(0);
      for (const trace of traces) {
        const checks = replayTrace(trace);
        for (const { trace: name, step, action, actual, expected } of checks) {
          expect(actual, `trace ${name}, step ${step} (${action})`).toEqual(expected);
        }
        // At least one comparison for each state, in order, so that no step is passed over.
        expect([trace.schedule, [...new Set(checks.map((check) => check.step))]]).toEqual([
          trace.schedule,
          trace.states.map((_, index) => index),
        ]);
      }
    });
  }

  test("every schedule has its kept trace", () => {
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
  });

  test("the replay reaches the module through its door only", () => {
    for (const file of ["adapter.ts", "replay.ts", "model-fold.ts"]) {
      const text = readFileSync(join(import.meta.dir, file), "utf8");
      const imports = [...text.matchAll(/["']([^"']*core\/dream\/[^"']*)["']/g)].map((m) => m[1]);
      expect([file, imports]).toEqual([file, file === "adapter.ts" ? [DOOR] : []]);
    }
  });
});
