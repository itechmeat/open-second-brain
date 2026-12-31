/**
 * A part of the benchmark is one file in the folder of its kind: found by
 * reading the folder, checked before anything starts, used by a run that
 * selects it.
 */
import { describe, expect, test } from "bun:test";

import { runMetrics } from "../../benchmarks/lib/free.ts";
import { loadParts, selectChecks } from "../../benchmarks/lib/registry.ts";
import { runSessions } from "../../benchmarks/lib/sessions.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  HOST,
  METRIC,
  MODEL,
  ONE_OF_EACH,
  partsFolder,
  SCENARIO,
  withCheck,
} from "./parts-folder.ts";
import { planFor } from "./paid-run.ts";

const makeTemp = tempDirs();
const folder = (files: Readonly<Record<string, string>>): string =>
  partsFolder(makeTemp("o2b-benchmark-parts-"), files);

const without = (text: string, part: RegExp, by = ""): string => {
  const changed = text.replace(part, by);
  if (changed === text) throw new Error(`the sample holds no ${part.source}`);
  return changed;
};

describe("one file of each kind", () => {
  test("is found by its name", async () => {
    const parts = await loadParts(folder(ONE_OF_EACH));
    expect([...parts.scenarios.keys()]).toEqual(["S1"]);
    expect([...parts.metrics.keys()]).toEqual(["nothing"]);
    expect([...parts.hosts.keys()]).toEqual(["stand-in"]);
    expect([...parts.models.keys()]).toEqual(["one"]);
    expect(parts.scenarios.get("S1")?.path).toBe("scenarios/S1.ts");
  });

  test("a scenario, a host and a model are used by a run that selects them", async () => {
    const parts = await loadParts(folder(ONE_OF_EACH));
    const arm = { name: "base", build: folder({ "package.json": "{}" }), env: {} };
    const plan = planFor(parts, makeTemp("o2b-benchmark-work-"), arm.build);
    const { lines } = await runSessions(parts, { ...plan, arms: [arm], rounds: 2 }, { env: {} });
    expect(
      lines.flatMap((line) =>
        line.dimension === "quality"
          ? [[line.id, line.part, line.arm, line.host, line.model, line.round, line.verdict]]
          : [],
      ),
    ).toEqual([
      ["S1", "result", "base", "stand-in", "one", 1, "pass"],
      ["S1", "result", "base", "stand-in", "one", 2, "pass"],
    ]);
  });

  test("a metric is used by a run that selects it", async () => {
    const parts = await loadParts(folder(ONE_OF_EACH));
    const lines = await runMetrics(parts, {
      work: makeTemp("o2b-benchmark-work-"),
      metrics: ["nothing"],
      arm: "base",
      build: folder({ "package.json": "{}" }),
      repeats: 1,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      dimension: "cost",
      id: "nothing",
      part: "all",
      model: "none",
      value: 7,
      unit: "characters",
    });
  });

  test("a second scenario is found beside the first with nothing else changed", async () => {
    const parts = await loadParts(folder({ ...ONE_OF_EACH, "scenarios/S2.ts": SCENARIO }));
    expect([...parts.scenarios.keys()]).toEqual(["S1", "S2"]);
  });
});

describe("a file that lacks a part stops the run with its path", () => {
  const cases: ReadonlyArray<readonly [string, string, string, string]> = [
    [
      "a scenario without a class",
      "scenarios/S1.ts",
      without(SCENARIO, /class: "regression",/),
      "scenarios/S1.ts: no class",
    ],
    [
      "a scenario without a bad result",
      "scenarios/S1.ts",
      without(SCENARIO, /bad: \[.*\],/, "bad: [],"),
      'scenarios/S1.ts: no bad result that misses "written" of check "result"',
    ],
    [
      "a scenario with two required outcomes and a bad result for one",
      "scenarios/S1.ts",
      without(SCENARIO, /outcomes: \["written"\]/, 'outcomes: ["written", "dated"]'),
      'scenarios/S1.ts: no bad result that misses "dated" of check "result"',
    ],
    [
      "a check whose id no result can carry",
      "scenarios/S1.ts",
      SCENARIO.replaceAll('"result"', '"the result"'),
      'scenarios/S1.ts: the id of check "the result" does not fit a result',
    ],
    [
      "a scenario with a time limit that is no number",
      "scenarios/S1.ts",
      without(SCENARIO, /checks:/, 'turnSeconds: "300",\n  checks:'),
      "scenarios/S1.ts: turnSeconds is no number above 0",
    ],
    [
      "a scenario without a good result",
      "scenarios/S1.ts",
      without(SCENARIO, /good: \[.*\],/, "good: [],"),
      "scenarios/S1.ts: no good result",
    ],
    [
      "a scenario that switches a hook off without a reason",
      "scenarios/S1.ts",
      without(SCENARIO, /checks:/, 'off: [{ what: "hooks" }],\n  checks:'),
      "scenarios/S1.ts: no reason for what it switches off (hooks)",
    ],
    [
      "a scenario that hides a switch among its variables",
      "scenarios/S1.ts",
      without(SCENARIO, /checks:/, 'env: { OPEN_SECOND_BRAIN_X_ENABLED: "0" },\n  checks:'),
      "scenarios/S1.ts: env switches OPEN_SECOND_BRAIN_X_ENABLED off; name it under off with a reason",
    ],
    [
      "a metric without a unit",
      "metrics/nothing.ts",
      without(METRIC, /unit: "characters",/),
      "metrics/nothing.ts: no unit",
    ],
    [
      "a host without isolation",
      "hosts/stand-in.ts",
      without(HOST, /isolation: \{.*\},/),
      "hosts/stand-in.ts: no isolation",
    ],
    [
      "a host without a ceiling per session",
      "hosts/stand-in.ts",
      without(HOST, /ceiling: .*,/),
      "hosts/stand-in.ts: no ceiling per session",
    ],
    [
      "a host whose ceiling is no argument",
      "hosts/stand-in.ts",
      without(HOST, /ceiling: .*,/, "ceiling: () => [],"),
      "hosts/stand-in.ts: no ceiling per session",
    ],
    [
      "a model without a host",
      "models/one.json",
      without(MODEL, /"host": "stand-in", /),
      "models/one.json: no host",
    ],
    [
      "a model whose host has no file",
      "models/one.json",
      without(MODEL, /"stand-in",/, '"absent",'),
      "models/one.json: no host file hosts/absent.ts",
    ],
    ["a file that is no part", "metrics/nothing.ts", "export {};", "metrics/nothing.ts: no part"],
  ];
  for (const [name, path, text, message] of cases) {
    test(name, async () => {
      const root = folder({ ...ONE_OF_EACH, [path]: text });
      const failure = await loadParts(root).then(
        () => null,
        (error: unknown) => error as Error,
      );
      expect(failure?.message.split("\n")).toEqual([message]);
    });
  }

  test("every fault of a folder is told at once", async () => {
    const root = folder({
      ...ONE_OF_EACH,
      "scenarios/S1.ts": without(SCENARIO, /title: .*,/),
      "metrics/nothing.ts": without(METRIC, /unit: "characters",/),
    });
    await expect(loadParts(root)).rejects.toThrow(
      "scenarios/S1.ts: no title\nmetrics/nothing.ts: no unit",
    );
  });
});

describe("the choice of scenarios", () => {
  test("a scenario stands for all its checks, and one with a slash for a single check", async () => {
    const files = { ...ONE_OF_EACH, "scenarios/S2.ts": withCheck("early") };
    const parts = await loadParts(folder(files));
    const chosen = (names: string[]): unknown =>
      selectChecks(parts, names).map(({ scenario, checks: own }) => [
        scenario.id,
        own.map((check) => check.id),
      ]);
    expect(chosen(["S2", "S1"])).toEqual([
      ["S2", ["early", "result"]],
      ["S1", ["result"]],
    ]);
    expect(chosen(["S2/result"])).toEqual([["S2", ["result"]]]);
    expect(chosen(["S2/result", "S2/early"])).toEqual([["S2", ["early", "result"]]]);
    expect(() => chosen(["S2/late"])).toThrow('no check "late" of S2; there is early, result');
    expect(() => chosen(["S9"])).toThrow('no scenario "S9"');
  });
});
