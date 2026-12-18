/**
 * Replay of every kept store migration trace against the exported entry
 * points of the migration code (`mapping.md`). A wrong intermediate field
 * fails at its own step even when the final state agrees.
 */
import { describe, expect, test } from "bun:test";

import { scenarioFor } from "./adapter.ts";
import { replayTrace } from "./replay.ts";
import { SCHEDULES } from "./schedules.ts";
import { KEPT_DIR, readTraces, type Trace } from "./trace-files.ts";

describe("the kept store migration traces replay", () => {
  const kept = readTraces(KEPT_DIR);

  for (const schedule of SCHEDULES) {
    test(
      schedule.name,
      () => {
        const trace = kept.get(schedule.name);
        if (trace === undefined) throw new Error(`no kept trace ${schedule.name}`);
        const scenario = scenarioFor(trace);
        try {
          expect(replayTrace(trace, scenario)).toEqual([]);
        } finally {
          scenario.cleanup();
        }
      },
      120_000,
    );
  }

  test("a wrong intermediate step fails at that step though the final state agrees", () => {
    const original = kept.get("importOnce");
    if (original === undefined) throw new Error("no kept importOnce trace");
    const states = original.states.map((state, index) => {
      if (index !== 1) return state;
      return {
        ...state,
        vars: {
          ...state.vars,
          state: {
            ...(state.vars["state"] as Record<string, unknown>),
            recordsA: 2,
          },
        },
      };
    });
    const changed: Trace = { ...original, states };
    const scenario = scenarioFor(original);
    try {
      const problems = replayTrace(changed, scenario);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems[0]).toContain("trace importOnce, state 1 (attempt runCrashA)");
    } finally {
      scenario.cleanup();
    }
  });

  test("a removal trace with a wrong archive after the interrupted move fails at state 2", () => {
    const original = kept.get("nothingLeavesUnkept");
    if (original === undefined) throw new Error("no kept nothingLeavesUnkept trace");
    const states = original.states.map((state, index) => {
      if (index !== 2) return state;
      return {
        ...state,
        vars: {
          ...state.vars,
          state: {
            ...(state.vars["state"] as Record<string, unknown>),
            archiveRoots: [],
          },
        },
      };
    });
    const changed: Trace = { ...original, states };
    const scenario = scenarioFor(original);
    try {
      const problems = replayTrace(changed, scenario);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems[0]).toContain("trace nothingLeavesUnkept, state 2 (attempt remove)");
    } finally {
      scenario.cleanup();
    }
  });

  test("a rollback trace with a wrong journal after the crashed replay fails at state 1", () => {
    const original = kept.get("rollbackRestoresWhole");
    if (original === undefined) throw new Error("no kept rollbackRestoresWhole trace");
    const states = original.states.map((state, index) => {
      if (index !== 1) return state;
      return {
        ...state,
        vars: {
          ...state.vars,
          state: {
            ...(state.vars["state"] as Record<string, unknown>),
            journalDone: false,
          },
        },
      };
    });
    const changed: Trace = { ...original, states };
    const scenario = scenarioFor(original);
    try {
      const problems = replayTrace(changed, scenario);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems[0]).toContain(
        "trace rollbackRestoresWhole, state 1 (attempt rollbackCrashAfterReplay)",
      );
    } finally {
      scenario.cleanup();
    }
  });
});
