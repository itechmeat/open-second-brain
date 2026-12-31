/** The summary a release keeps: known names and numbers, and nothing that belongs to a machine. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compare, type Wanted } from "../../benchmarks/lib/compare.ts";
import { loadParts, PARTS_ROOT } from "../../benchmarks/lib/registry.ts";
import type { ResultLine } from "../../benchmarks/lib/result.ts";
import { readSummary, summarise, summaryOf, type Known } from "../../benchmarks/lib/summary.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CANDIDATE_BUILD, figures, HASHES, rounds } from "./result-lines.ts";

const makeTemp = tempDirs();
const known: Known = {
  scenarios: new Map([["S1", ["result"]]]),
  metrics: ["start-text"],
  hosts: ["stand-in"],
  models: ["one"],
  machine: ["quayside-7", "marie"],
};
const LINES = [
  ...rounds("base", 8, 8),
  ...rounds("control", 0, 8),
  ...figures("base", [6560]),
  ...figures("control", [120]),
];
const summary = (): Record<string, any> =>
  JSON.parse(JSON.stringify(summarise(LINES, "2.7.1", known))) as Record<string, any>;
const refusal = (change: (value: Record<string, any>) => void): string => {
  const value = summary();
  change(value);
  try {
    readSummary(value, known);
  } catch (error) {
    return (error as Error).message;
  }
  return "accepted";
};

describe("the summary of a release", () => {
  const size = {
    dimension: "cost",
    id: "start-text",
    part: "main/startup",
    host: "none",
    model: "none",
    unit: "characters",
    ...HASHES,
    rounds: 1,
  };
  test("it holds the counts and figures of each arm, and what they were taken with", () => {
    expect(readSummary(summary(), known)).toEqual({
      format: 1,
      release: "2.7.1",
      quality: [
        {
          id: "S1",
          part: "result",
          class: "regression",
          pulse: false,
          host: "stand-in",
          model: "one",
          ...HASHES,
          base: { passed: 8, rounds: 8 },
          control: { passed: 0, rounds: 8 },
          guard: true,
        },
      ],
      figures: [
        { ...size, arm: "base", low: 6560, median: 6560, high: 6560 },
        { ...size, arm: "control", low: 120, median: 120, high: 120 },
      ],
    } as never);
  });

  test.each([
    ["a path", "quality[0].part", (s: any) => (s.quality[0].part = "/srv/runs/one")],
    ["a path in a figure", "figures[0].part", (s: any) => (s.figures[0].part = "/srv/runs/one")],
    ["an unknown field", "quality[0].note", (s: any) => (s.quality[0].note = "fine")],
    ["an unknown field at the top", "machine", (s: any) => (s.machine = "one")],
    ["an amount of money", "figures[0].cost_usd", (s: any) => (s.figures[0].cost_usd = 1.2)],
    ["a unit of money", "figures[0].unit", (s: any) => (s.figures[0].unit = "usd")],
    ["money as a text", "release", (s: any) => (s.release = "$12")],
    ["the machine as a host", "quality[0].host", (s: any) => (s.quality[0].host = "quayside-7")],
    [
      "the machine in a part",
      "figures[0].part",
      (s: any) => (s.figures[0].part = "small/quayside-7"),
    ],
    [
      "the machine in a word",
      "figures[0].part",
      (s: any) => (s.figures[0].part = "Quayside-7.local/a"),
    ],
    ["the person", "figures[0].part", (s: any) => (s.figures[0].part = "marie/startup")],
    ["a hash that is none", "quality[0].seed", (s: any) => (s.quality[0].seed = "marie")],
    ["an unknown arm", "figures[0].arm", (s: any) => (s.figures[0].arm = "candidate")],
    ["a missing field", "figures[0].median", (s: any) => delete s.figures[0].median],
  ])("it refuses %s and names the field", (_what, field, change) => {
    expect(refusal(change)).toContain(field);
  });

  test("a round given twice is counted once", () => {
    const [check] = summarise([...LINES, ...LINES], "2.7.1", known).quality;
    expect(check!.base).toEqual({ passed: 8, rounds: 8 });
  });

  test("results of another check or seed than today's make no summary", () => {
    const { seed, check } = HASHES;
    const current = new Map([
      ["S1", { seed, check, class: "regression", pulse: false }],
      ["start-text", { seed, check }],
    ]);
    const other = { check: "00000000000000bf" };
    const of = (lines: readonly ResultLine[]) => () =>
      summarise(lines, "2.7.1", known, { current });
    expect(of(LINES)).not.toThrow();
    expect(of([...rounds("base", 8, 8), ...figures("base", [6560], other)])).toThrow(
      "start-text: the check changed",
    );
    expect(of([...rounds("base", 8, 8), ...rounds("control", 0, 8, other)])).toThrow(
      "S1: the check changed",
    );
  });

  test("a scenario or a metric without a result makes no summary", () => {
    const S2 = { id: "S2", part: "result", class: "regression", pulse: false };
    const of = (checks: readonly Wanted[], metrics: readonly string[]) => () =>
      summarise(LINES, "2.7.1", known, { expected: { checks, metrics } });
    expect(of([], ["start-text"])).not.toThrow();
    expect(of([S2], [])).toThrow("S2 result: not measured");
    expect(of([], ["start-text", "tool-times"])).toThrow("tool-times: not measured");
  });

  test("a scenario one of two models lacks is named with that model", () => {
    const S2 = { id: "S2" };
    const both = [...rounds("base", 8, 8), ...rounds("base", 8, 8, { model: "two" })];
    const checks = ["S1", "S2"].map((id) => ({
      id,
      part: "result",
      class: "regression",
      pulse: false,
    }));
    expect(() =>
      summarise([...both, ...rounds("base", 8, 8, S2)], "2.7.1", known, {
        expected: { checks, metrics: [] },
      }),
    ).toThrow("S2 result (two on stand-in): not measured");
  });

  test("a metric the control alone has makes no summary", () => {
    const lines = [...rounds("base", 8, 8), ...figures("control", [120])];
    const expected = { checks: [], metrics: ["start-text"] };
    expect(() => summarise(lines, "2.7.1", known, { expected })).toThrow(
      "start-text: not measured",
    );
  });

  test("a scenario run for its time that did not do its task makes no summary", () => {
    const of = (passed: number) => () =>
      summarise(rounds("base", passed, 8, { class: "timing" }), "2.7.1", known);
    expect(of(7)).not.toThrow();
    expect(of(6)).toThrow("S1 result: not measured");
  });

  test("a guard is one of a model", () => {
    const second = { model: "two" };
    const lines = [...LINES, ...rounds("base", 8, 8, second), ...rounds("control", 8, 8, second)];
    const { quality } = summarise(lines, "2.7.1", { ...known, models: ["one", "two"] });
    expect(quality.map(({ model, guard }) => [model, guard])).toEqual([
      ["one", true],
      ["two", false],
    ]);
  });

  test("a control arm of another build makes no summary", () => {
    const other = { build: "00000000000000bf" };
    const lines = [...rounds("base", 8, 8), ...rounds("control", 0, 8, other)];
    expect(() => summarise(lines, "2.7.1", known)).toThrow(/control .* another build/);
  });

  test("a scenario that was not measured makes no summary", () => {
    expect(() => summarise(rounds("base", 0, 1, { verdict: "none" }), "2.7.1", known)).toThrow(
      "S1",
    );
  });

  test("the arm that is named is summarised, and stands in it as the base", () => {
    const ofCandidate = [...rounds("candidate", 7, 8), ...figures("candidate", [3280])];
    const { quality, figures: sizes } = summarise(
      [...LINES, ...ofCandidate],
      "2.8.0",
      known,
      {},
      "candidate",
    );
    const build = CANDIDATE_BUILD;
    expect(quality).toEqual([
      expect.objectContaining({ build, base: { passed: 7, rounds: 8 }, control: null }),
    ]);
    expect(sizes).toEqual([expect.objectContaining({ arm: "base", build, median: 3280 })]);
    const report = compare(figures("candidate", [1640]), { released: sizes });
    expect(report.figures).toEqual([expect.objectContaining({ change: -50, apart: true })]);
  });

  test("the control arm counts only beside the build it is the control of", () => {
    const own = rounds("control", 0, 8, { build: CANDIDATE_BUILD });
    const [check] = summarise(
      [...rounds("candidate", 8, 8), ...own],
      "2.8.0",
      known,
      {},
      "candidate",
    ).quality;
    expect(check).toMatchObject({ control: { passed: 0, rounds: 8 }, guard: true });
  });

  const candidate = (lines = rounds("candidate", 8, 8)) =>
    summarise(lines, "2.8.0", known, {}, "candidate", [
      summarise(LINES, "2.7.0", known),
      summarise(LINES, "2.7.1", known),
    ]).quality;

  test("a check without its control names the release whose summary shows it", () => {
    expect(candidate()).toEqual([expect.objectContaining({ control: null, control_in: "2.7.1" })]);
    // Nothing is said of a check that was changed since, or that no release showed.
    for (const lines of [
      rounds("candidate", 8, 8, { check: "00000000000000bf" }),
      rounds("candidate", 8, 8, { seed: "00000000000000bf" }),
    ]) {
      expect(candidate(lines)).toEqual([
        expect.objectContaining({ control: null, control_in: null }),
      ]);
    }
    expect(summary()["quality"][0]).not.toHaveProperty("control_in");
  });

  test("a summary says of each check either the control or where it was shown", () => {
    const [entry] = candidate();
    const of = (change: object) => ({ ...summary(), quality: [{ ...entry, ...change }] });
    expect(readSummary(of({}), known).quality).toEqual([entry!]);
    const read = (change: object) => () => readSummary(of(change), known);
    expect(read({ control_in: undefined })).toThrow("quality[0].control_in: missing");
    expect(read({ control_in: "the last one" })).toThrow("quality[0].control_in");
    expect(read({ control: { passed: 0, rounds: 8 } })).toThrow("quality[0].control_in");
  });

  test("two builds under the arm that is named make no summary", () => {
    const other = figures("candidate", [120], { build: HASHES.build, part: "main/compact" });
    const lines = [...figures("candidate", [3280]), ...other];
    expect(() => summarise(lines, "2.8.0", known, {}, "candidate")).toThrow(
      /the arm candidate ran another build/,
    );
  });

  test.each([
    ["base", rounds("candidate", 8, 8)],
    ["base", rounds("control", 0, 8)],
    ["base", []],
    ["candidate", LINES],
  ])("results that hold nothing of the arm %s make no summary", (arm, lines) => {
    expect(() => summarise(lines, "2.8.0", known, {}, arm)).toThrow(
      `the results hold nothing of the arm ${arm}`,
    );
  });

  test("it is the base of the release after it", () => {
    const folder = makeTemp("o2b-benchmark-releases-");
    writeFileSync(join(folder, "2.7.1.json"), JSON.stringify(summary()));
    const { figures: released } = summaryOf("2.7.1", known, folder);
    const report = compare(figures("candidate", [3280]), { released });
    expect(report.figures).toEqual([
      expect.objectContaining({ part: "main/startup", change: -50, apart: true }),
    ]);
    expect(() => summaryOf("2.6.0", known, folder)).toThrow("no summary of a release 2.6.0");
  });

  test("every summary the repository keeps is sound", async () => {
    const folder = join(PARTS_ROOT, "releases");
    expect(existsSync(folder)).toBe(true);
    const { knownOf } = await import("../../benchmarks/lib/summary.ts");
    const names = knownOf(await loadParts(PARTS_ROOT));
    for (const name of readdirSync(folder).filter((file) => file.endsWith(".json"))) {
      const value = readSummary(JSON.parse(readFileSync(join(folder, name), "utf8")), names);
      expect(`${value.release}.json`).toBe(name);
    }
  });
});

describe("the command that writes it", () => {
  /** A release nobody makes, so that a file it should not write is no file of the repository. */
  const RELEASE = "0.0.0";
  const written = join(PARTS_ROOT, "releases", `${RELEASE}.json`);
  afterEach(() => rmSync(written, { force: true }));

  function run(arms: readonly string[], ...options: string[]) {
    const results = join(makeTemp("o2b-benchmark-results-"), "results.jsonl");
    const lines = arms.flatMap((arm) => rounds(arm, 8, 8));
    writeFileSync(results, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    const { exitCode, stderr } = Bun.spawnSync({
      cmd: [
        process.execPath,
        join(PARTS_ROOT, "summary.ts"),
        "--release",
        RELEASE,
        ...options,
        results,
      ],
      stdout: "ignore",
      stderr: "pipe",
    });
    return { exitCode, error: stderr.toString(), wrote: existsSync(written) };
  }

  test.each([
    [["candidate"], [], "base"],
    [["base", "control"], ["--arm", "candidate"], "candidate"],
  ])("results of %j with the options %j exit 1 and write no file", (arms, options, missing) => {
    expect(run(arms, ...options)).toEqual({
      exitCode: 1,
      error: `no summary: the results hold nothing of the arm ${missing}\n`,
      wrote: false,
    });
  });

  test("a file that is not there exits 1 and writes no file", () => {
    const absent = join(makeTemp("o2b-benchmark-results-"), "typo.jsonl");
    const { exitCode, error, wrote } = run(["base"], absent);
    expect({ exitCode, wrote }).toEqual({ exitCode: 1, wrote: false });
    expect(error).toContain("there is no file");
  });

  test("an arm that is no build is refused before the results are read", () => {
    const { exitCode, error, wrote } = run(["control"], "--arm", "control");
    expect({ exitCode, wrote }).toEqual({ exitCode: 2, wrote: false });
    expect(error).toContain("--arm");
  });
});
