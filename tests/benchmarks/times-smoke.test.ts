/**
 * That a time is taken at all: one hook on the small store. No threshold
 * stands here, because the machine of a test says nothing about waiting.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hooksFor } from "../../benchmarks/lib/hooks.ts";
import { median, percentile, timeFigures } from "../../benchmarks/lib/times.ts";
import { hookCases, prepareTranscript, timeHooks } from "../../benchmarks/lib/hook-cases.ts";
import { synthesiseBrain } from "../../benchmarks/seeds/brain.ts";
import { STORE_BYTES } from "../../benchmarks/seeds/store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const work = mkdtempSync(join(tmpdir(), "o2b-times-"));
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

describe("the times of the free level", () => {
  test("the median and the 95th percentile are taken by rank", () => {
    const samples = Array.from({ length: 20 }, (_, index) => 20 - index);
    expect(median(samples)).toBe(10.5);
    expect(median([3, 1, 2])).toBe(2);
    expect(percentile(samples, 95)).toBe(19);
    expect(percentile([4, 9], 95)).toBe(9);
    expect(() => median([])).toThrow("no samples");
    expect(timeFigures("small/Stop", { first: [5], repeated: [1, 3] })).toEqual([
      { name: "small/Stop/first/median", value: 5 },
      { name: "small/Stop/first/p95", value: 5 },
      { name: "small/Stop/repeated/median", value: 2 },
      { name: "small/Stop/repeated/p95", value: 3 },
    ]);
  });

  test("every event of the build has a payload, and one without stops the measurement", () => {
    const named = new Set(hookCases(REPO_ROOT).map(({ payload }) => payload.hook_event_name));
    expect(named.size).toBeGreaterThan(8);
    expect(() => hookCases(REPO_ROOT, ["SessionStart", "NewEvent"])).toThrow("NewEvent");
  });

  test("each hook the build declares is started by one of the cases", () => {
    const started = new Set(
      hookCases(REPO_ROOT).flatMap(({ payload }) =>
        hooksFor(REPO_ROOT, payload).map(({ name }) => name),
      ),
    );
    const declared = readFileSync(join(REPO_ROOT, "hooks/hooks.json"), "utf8");
    const names = [...declared.matchAll(/\bexec o2b-hook ([a-z-]+)/g)].map(([, name]) => name!);
    expect(names.length).toBeGreaterThan(20);
    expect([...started].toSorted()).toEqual([...new Set(names)].toSorted());
  });

  test.skipIf(process.platform === "win32")("a hook on the small store has a time", async () => {
    const place = await synthesiseBrain(join(work, "brain"), REPO_ROOT, STORE_BYTES.small);
    prepareTranscript(place);
    const { payload, name } = hookCases(REPO_ROOT).find(
      (one) => one.payload.hook_event_name === "SubagentStart",
    )!;
    const counts = { first: 1, repeated: 1 };
    const figures = await timeHooks(place, `small/${name}`, payload, counts);
    expect(figures.map((figure) => figure.name)).toContain(
      "small/subagent-start/subagent-inject/first/median",
    );
    for (const { value } of figures) expect(value).toBeGreaterThan(0);
  });
});
