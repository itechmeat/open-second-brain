/**
 * The kept traces of the observed work model are the ones the current model
 * derives, and together they take every action, reach every column and hold
 * the last hand of both kinds.
 */
import { describe, expect, test } from "bun:test";

import { readTraces, type Json } from "../rule-lifecycle/trace-tool.ts";
import { CHOICES, SCHEDULES } from "./schedules.ts";
import { KEPT_DIR, runTraces } from "./traces.ts";

const kept = readTraces(KEPT_DIR);

describe("the kept observed work traces", () => {
  test("are what the current model derives", async () => {
    const { code, lines } = await runTraces(["--check"]);
    expect([code, lines]).toEqual([0, [expect.stringContaining("traces agree")]]);
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
  }, 300_000);

  test("take every action and show every column and both hands", () => {
    const states = [...kept.values()].flatMap((trace) => trace.states);
    expect(new Set(states.map(({ action }) => action))).toEqual(
      new Set(["init", ...Object.keys(CHOICES)]),
    );
    const cards = states
      .flatMap(({ vars }) => Object.values((vars as Record<string, Json>)["cards"] as object))
      .filter(({ turn }) => turn !== 0) as Array<{ col: string; last: string }>;
    expect(new Set(cards.map(({ col }) => col))).toEqual(
      new Set(["doing", "todo", "done", "gone"]),
    );
    expect(new Set(cards.map(({ last }) => last))).toEqual(new Set(["rule", "hand"]));
  });
});
