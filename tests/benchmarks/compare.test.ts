/** The rule of a cut, as design decision D5 fixes it. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { compare, eligibility, type Current } from "../../benchmarks/lib/compare.ts";
import { PARTS_ROOT } from "../../benchmarks/lib/registry.ts";
import { renderComparison } from "../../benchmarks/lib/report.ts";
import type { QualityLine, ResultLine } from "../../benchmarks/lib/result.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { confirmation, figures, HASHES, rounds } from "./result-lines.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const makeTemp = tempDirs();
const statusOf = (lines: readonly ResultLine[]): string | undefined =>
  compare(lines).quality[0]?.status;

/** A first sample in which the candidate failed once, and a confirmation after it. */
const confirmed = (
  base: number,
  candidate: number,
  fields: Partial<QualityLine> = {},
): ResultLine[] => [
  ...rounds("base", 8, 8, fields),
  ...rounds("candidate", 7, 8, fields),
  ...confirmation("base", base, fields),
  ...confirmation("candidate", candidate, fields),
];

test("three dimensions are compared in one call", () => {
  const time = { dimension: "time", id: "hook-times", part: "small/stop", unit: "ms" } as const;
  const report = compare([
    ...rounds("base", 8, 8),
    ...rounds("candidate", 8, 8),
    ...figures("base", [100]),
    ...figures("candidate", [80]),
    ...figures("base", [10, 12, 30], time),
    ...figures("candidate", [9, 11, 12], time),
  ]);
  expect(report.quality.map(({ id, status }) => [id, status])).toEqual([["S1", "passed"]]);
  expect(
    report.figures.map(({ id, dimension, base, candidate, change }) => [
      id,
      dimension,
      base.median,
      candidate.median,
      change,
    ]),
  ).toEqual([
    ["start-text", "cost", 100, 80, -20],
    ["hook-times", "time", 12, 11, -8.3],
  ]);
  // The ranges of three rounds each meet, so the times show no difference.
  expect(report.figures.map(({ apart }) => apart)).toEqual([true, false]);
  expect(report.failed).toBe(false);
});

describe("a scenario outside the pulse", () => {
  test("eight passes of the candidate are enough, whatever the base did", () => {
    expect(statusOf([...rounds("base", 6, 8), ...rounds("candidate", 8, 8)])).toBe("passed");
    expect(statusOf([...rounds("base", 8, 8), ...rounds("candidate", 8, 8)])).toBe("passed");
  });

  test("a failure of the candidate asks for a confirmation", () => {
    const report = compare([...rounds("base", 8, 8), ...rounds("candidate", 7, 8)]);
    expect(report.quality[0]!.status).toBe("confirmation wanted");
    expect(report.failed).toBe(true);
    // Also when the base failed as often.
    expect(statusOf([...rounds("base", 7, 8), ...rounds("candidate", 7, 8)])).toBe(
      "confirmation wanted",
    );
  });

  test("17 of 20 against 20 is an unconfirmed loss and 16 a loss", () => {
    expect(statusOf(confirmed(20, 17))).toBe("unconfirmed loss");
    expect(compare(confirmed(20, 17)).failed).toBe(false);
    expect(statusOf(confirmed(20, 16))).toBe("loss");
    expect(compare(confirmed(20, 16)).failed).toBe(true);
  });

  test("the first sample is not counted once a confirmation ran", () => {
    const lines = [
      ...rounds("base", 8, 8),
      ...rounds("candidate", 0, 8),
      ...confirmation("base", 20),
      ...confirmation("candidate", 20),
    ];
    const [scenario] = compare(lines).quality;
    expect(scenario!.status).toBe("passed");
    expect(scenario!.candidate).toEqual({ passed: 20, rounds: 20 });
  });
});

describe("a scenario of the pulse", () => {
  test("19 of 20 against 20 is a loss and outweighs every gain", () => {
    const pulse = { pulse: true };
    const gain = { id: "S2" };
    const report = compare([
      ...confirmed(20, 19, pulse),
      ...rounds("base", 0, 8, gain),
      ...rounds("candidate", 8, 8, gain),
      ...figures("base", [9000]),
      ...figures("candidate", [1]),
    ]);
    expect(report.quality.map(({ status }) => status)).toEqual(["loss", "passed"]);
    expect(report.verdict).toBe("a loss in the pulse: S1 result");
    expect(report.failed).toBe(true);
    expect(renderComparison(report).split("\n")[0]).toContain("a loss in the pulse: S1 result");
  });

  test("equal passes are no loss", () => {
    expect(statusOf(confirmed(19, 19, { pulse: true }))).toBe("passed");
  });
});

describe("a new behaviour", () => {
  const fresh = { class: "new" };
  test("17 of 20 against none is not reached, 18 is", () => {
    expect(statusOf(confirmed(0, 17, fresh))).toBe("not reached");
    expect(compare(confirmed(0, 17, fresh)).failed).toBe(true);
    expect(statusOf(confirmed(0, 18, fresh))).toBe("passed");
  });

  test("in the pulse 18 is not reached and 19 is", () => {
    const pulse = { ...fresh, pulse: true };
    expect(statusOf(confirmed(0, 18, pulse))).toBe("not reached");
    expect(statusOf(confirmed(0, 19, pulse))).toBe("passed");
  });
});

describe("a missing result", () => {
  const broken = (fields: Partial<QualityLine> = {}): QualityLine[] =>
    rounds("candidate", 0, 1, { round: 8, verdict: "none", missed: ["timed out"], ...fields });

  test("after two repeats the scenario is not measured and the comparison fails", () => {
    const report = compare([
      ...rounds("base", 8, 8),
      ...rounds("candidate", 7, 7),
      ...broken(),
      ...broken(),
      ...broken(),
    ]);
    expect(report.quality[0]!.status).toBe("not measured");
    expect(report.failed).toBe(true);
  });

  test("a repeat that ended counts", () => {
    const repeated = rounds("candidate", 1, 1, { round: 8 });
    const lines = [...rounds("base", 8, 8), ...rounds("candidate", 7, 7), ...broken(), ...repeated];
    expect(statusOf(lines)).toBe("passed");
  });

  test("a round nobody ran is missing as well", () => {
    expect(statusOf([...rounds("base", 8, 8), ...rounds("candidate", 7, 7)])).toBe("not measured");
    expect(statusOf(rounds("base", 8, 8))).toBe("not measured");
  });
});

describe("results that cannot be compared", () => {
  const current = (fields: Partial<Current> = {}): ReadonlyMap<string, Current> =>
    new Map([
      [
        "S1",
        { seed: HASHES.seed, check: HASHES.check, class: "regression", pulse: false, ...fields },
      ],
    ]);
  const lines = [...rounds("base", 8, 8), ...rounds("candidate", 8, 8)];

  test("nothing changed", () => {
    expect(compare(lines, { current: current() }).quality[0]!.status).toBe("passed");
  });

  test.each([
    ["seed", { seed: "00000000000000a2" }],
    ["check", { check: "00000000000000c2" }],
    ["class", { class: "new" }],
    ["pulse", { pulse: true }],
  ])("a changed %s voids them and is named", (field, change) => {
    const report = compare(lines, { current: current(change) });
    expect(report.quality).toEqual([
      expect.objectContaining({
        id: "S1",
        status: "not comparable",
        why: expect.stringContaining(field),
      }),
    ]);
    expect(report.failed).toBe(true);
  });

  test("two arms on another seed or check have no verdict", () => {
    const other = { check: "00000000000000c2" };
    const [scenario] = compare([
      ...rounds("base", 8, 8),
      ...rounds("candidate", 0, 8, other),
    ]).quality;
    expect(scenario!.status).toBe("not comparable");
    const sizes = compare([...figures("base", [1]), ...figures("candidate", [2], other)]);
    expect(sizes.figures[0]!.apart).toBeNull();
    expect(sizes.failed).toBe(true);
  });

  test("an arm that holds two builds has no verdict", () => {
    const mixed = lines.map((line, index) =>
      index === 0 ? { ...line, build: "00000000000000bf" } : line,
    );
    expect(statusOf(mixed)).toBe("not comparable");
  });
});

describe("the arm without the text", () => {
  test("a scenario it passes is listed apart from the guards", () => {
    const without = { id: "S2" };
    const report = compare(
      [
        ...rounds("base", 8, 8),
        ...rounds("control", 0, 8),
        ...rounds("base", 8, 8, without),
        ...rounds("control", 8, 8, without),
      ],
      { candidate: null },
    );
    expect(report.guards).toEqual(["S1 result"]);
    expect(report.passWithoutTheText).toEqual(["S2 result"]);
  });

  test("a scenario the base fails guards nothing", () => {
    const report = compare([...rounds("base", 3, 8), ...rounds("control", 0, 8)], {
      candidate: null,
    });
    expect(report.guards).toEqual([]);
  });
});

describe("a scenario that was selected", () => {
  const wanted = [
    { id: "S1", part: "result", class: "regression", pulse: false },
    { id: "S2", part: "start", class: "new", pulse: true },
  ];
  const lines = [...rounds("base", 8, 8), ...rounds("candidate", 8, 8)];

  test("and never ran is not measured, and the comparison fails", () => {
    const report = compare(lines, { wanted });
    expect(report.quality.map(({ id, part, status }) => [id, part, status])).toEqual([
      ["S1", "result", "passed"],
      ["S2", "start", "not measured"],
    ]);
    expect(report.verdict).toBe("not measured: S2 start");
    expect(report.failed).toBe(true);
    expect(eligibility(rounds("base", 8, 8), { wanted }).map(({ status }) => status)).toEqual([
      "eligible",
      "not measured",
    ]);
  });

  test("is judged by the checks that were selected and no other", () => {
    const later = { id: "S2", part: "servers", class: "new" };
    const report = compare(
      [...lines, ...rounds("base", 0, 8, later), ...rounds("candidate", 0, 8, later)],
      { wanted: wanted.slice(0, 1) },
    );
    expect(report.quality.map(({ id }) => id)).toEqual(["S1"]);
    expect(report.failed).toBe(false);
  });
});

test("rounds beyond the ones the rule asks for do not count", () => {
  const more = { sample: "confirmation" } as const;
  const lines = [
    ...rounds("base", 8, 8),
    ...rounds("candidate", 7, 8),
    ...rounds("base", 24, 24, more),
    ...rounds("candidate", 20, 20, more),
  ];
  expect(compare(lines).quality[0]).toMatchObject({
    status: "passed",
    base: { passed: 20, rounds: 20 },
  });
});

describe("the figures of a release before", () => {
  const released = [
    {
      ...figures("base", [100])[0]!,
      rounds: 3,
      low: 90,
      median: 100,
      high: 110,
    },
  ];

  test("are the base where the run measured none", () => {
    const [figure] = compare(figures("candidate", [80]), { released }).figures;
    expect(figure).toMatchObject({ base: { rounds: 3, median: 100 }, change: -20, apart: true });
  });

  test("give way to a base the run measured itself", () => {
    const lines = [...figures("base", [50]), ...figures("candidate", [80])];
    expect(compare(lines, { released }).figures[0]).toMatchObject({ change: 60 });
  });

  test("are not comparable with another seed or check", () => {
    const lines = figures("candidate", [80], { seed: "00000000000000a2" });
    const report = compare(lines, { released });
    expect(report.figures[0]!.apart).toBeNull();
    expect(report.failed).toBe(true);
  });
});

describe("the words of a comparison", () => {
  test("without a candidate no verdict is given", () => {
    const words = renderComparison(compare(rounds("base", 8, 8), { candidate: null }));
    expect(words).not.toContain("no loss");
    expect(words).not.toContain("Verdict");
  });

  test("a median is written without the tail of a binary fraction", () => {
    const words = renderComparison(
      compare([...figures("base", [20.758499999999998]), ...figures("candidate", [0.0004])]),
    );
    expect(words).toContain("20.758 to 0.0004 characters");
  });

  test("eight of eight exclude a collapse and not a loss of a quarter", () => {
    const words = renderComparison(
      compare([...rounds("base", 8, 8), ...rounds("candidate", 8, 8)]),
    );
    expect(words).toContain("a collapse is excluded");
    expect(words).toContain("a loss of a quarter is not");
  });

  test("a figure that got worse is listed apart, also one that was nothing before", () => {
    const words = renderComparison(
      compare([
        ...figures("base", [100]),
        ...figures("candidate", [80]),
        ...figures("base", [0], { part: "subagent/compact" }),
        ...figures("candidate", [40], { part: "subagent/compact" }),
      ]),
    );
    const [, worse = ""] = words.split("Worse in cost or time");
    expect(worse.split("\n\n")[0]).toContain("subagent/compact: 0 to 40 characters");
    expect(worse.split("\n\n")[0]).not.toContain("main/startup");
    expect(words).toContain("main/startup: 100 to 80 characters, -20 %");
  });
});

describe("a scenario that is run for its time", () => {
  const timing = { class: "timing" };
  const seconds = {
    dimension: "time",
    id: "S1",
    part: "session/seconds",
    host: "stand-in",
    model: "one",
    unit: "s",
  } as const;
  const wanted = [{ id: "S1", part: "result", class: "timing", pulse: false }];
  const timed = (base: number, candidate: number): ResultLine[] => [
    ...rounds("base", base, 8, timing),
    ...rounds("candidate", candidate, 8, timing),
    ...figures("base", [60, 60, 60, 60, 60, 60, 60, 60], seconds),
    ...figures("candidate", [50, 50, 50, 50, 50, 50, 50, 5], seconds),
  ];

  test("gets no verdict on quality", () => {
    const report = compare(timed(8, 8));
    expect(report.quality).toEqual([]);
    expect(report.failed).toBe(false);
  });

  test("a round that did not do the task says nothing of the time", () => {
    const report = compare(timed(8, 7));
    expect(report.quality).toEqual([]);
    expect(report.figures[0]!.candidate).toMatchObject({ rounds: 7, low: 50 });
  });

  test("an arm that did not do the task is not measured", () => {
    const report = compare(timed(8, 0));
    expect(report.quality.map(({ status }) => status)).toEqual(["not measured"]);
    expect(report.figures).toEqual([]);
    expect(report.failed).toBe(true);
    expect(eligibility(timed(0, 8)).map(({ status }) => status)).toEqual(["repair it"]);
  });

  test("one that was selected and has no result is not measured", () => {
    const report = compare([], { wanted });
    expect(report.verdict).toBe("not measured: S1 result");
    expect(report.failed).toBe(true);
  });
});

describe("what one arm lacks", () => {
  const missing = { checks: [], metrics: ["start-text", "tool-times"] };

  test("no result at all is no pass", () => {
    const report = compare([]);
    expect(report.verdict).toBe("nothing was compared");
    expect(report.failed).toBe(true);
  });

  test("a metric only one arm has is not measured", () => {
    for (const [own, other] of [
      ["base", "candidate"],
      ["candidate", "base"],
    ] as const) {
      const report = compare(figures(own, [100]));
      expect(report.verdict).toBe(`not measured: start-text of ${other}`);
      expect(report.failed).toBe(true);
    }
  });

  test("a metric that has to be there and is in neither arm is not measured", () => {
    const lines = [...figures("base", [100]), ...figures("candidate", [80])];
    expect(compare(lines).failed).toBe(false);
    const report = compare(lines, { expected: missing });
    expect(report.verdict).toBe("not measured: tool-times of base, tool-times of candidate");
    expect(report.failed).toBe(true);
  });

  test("a figure of one arm in a measured metric is named and is no loss", () => {
    const hook = { part: "hook/new" };
    const gone = { part: "hook/old" };
    const report = compare([
      ...figures("base", [100]),
      ...figures("candidate", [80]),
      ...figures("candidate", [900], hook),
      ...figures("base", [70], gone),
    ]);
    expect(report.failed).toBe(false);
    const words = renderComparison(report);
    expect(words).toContain("start-text hook/new: 900 characters");
    expect(words).toContain("start-text hook/old: 70 characters");
  });

  test("a scenario that has to be there and never ran is not measured", () => {
    const S2 = { id: "S2", part: "start", class: "regression", pulse: false };
    const report = compare([...rounds("base", 8, 8), ...rounds("candidate", 8, 8)], {
      expected: { checks: [S2], metrics: [] },
    });
    expect(report.quality.map(({ id, status }) => [id, status])).toEqual([
      ["S1", "passed"],
      ["S2", "not measured"],
    ]);
    expect(report.failed).toBe(true);
  });
});

describe("a check the base fails", () => {
  test("shows nothing when the candidate fails it as well", () => {
    const report = compare([
      ...rounds("base", 0, 8),
      ...rounds("candidate", 0, 8),
      ...confirmation("base", 0),
      ...confirmation("candidate", 0),
    ]);
    expect(report.quality[0]!.status).toBe("base fails");
    expect(report.verdict).toContain("S1 result");
    expect(report.failed).toBe(true);
  });

  test("shows nothing either when it failed in the fresh rounds alone", () => {
    expect(statusOf(confirmed(9, 9))).toBe("base fails");
    expect(statusOf(confirmed(10, 10))).toBe("passed");
    expect(statusOf(confirmed(9, 0))).toBe("loss");
  });
});

test("rounds that broke off and were repeated are counted for the reader", () => {
  const broken = rounds("candidate", 0, 6, { verdict: "none", missed: ["timed out"] });
  const report = compare([
    ...rounds("base", 8, 8),
    ...broken,
    ...broken,
    ...rounds("candidate", 8, 8),
  ]);
  expect(report.quality[0]!.status).toBe("passed");
  expect(renderComparison(report)).toContain("rounds that broke off: base 0, candidate 12");
});

test("two verdicts of one round cannot stand side by side", () => {
  const lines = [...rounds("base", 8, 8), ...rounds("candidate", 8, 8)];
  expect(statusOf([...lines, ...rounds("candidate", 0, 1)])).toBe("not comparable");
  expect(statusOf([...lines, ...lines])).toBe("passed");
});

describe("two models in one comparison", () => {
  const second = { model: "two" };
  const lines = [
    ...rounds("base", 8, 8),
    ...rounds("candidate", 8, 8),
    ...rounds("control", 0, 8),
    ...rounds("base", 8, 8, second),
    ...rounds("candidate", 7, 8, second),
    ...rounds("control", 8, 8, second),
  ];
  test("are named wherever a check is", () => {
    const report = compare(lines);
    expect(report.verdict).toBe("a confirmation is wanted: S1 result (two on stand-in)");
    expect(report.guards).toEqual(["S1 result (one on stand-in)"]);
    expect(report.passWithoutTheText).toEqual(["S1 result (two on stand-in)"]);
    expect(renderComparison(report)).toContain("S1 result (one on stand-in): passed");
  });

  test("are both asked for every scenario", () => {
    const S2 = { id: "S2" };
    const checks = ["S1", "S2"].map((id) => ({
      id,
      part: "result",
      class: "regression",
      pulse: false,
    }));
    const passed = [
      ...rounds("base", 8, 8),
      ...rounds("candidate", 8, 8),
      ...rounds("base", 8, 8, second),
      ...rounds("candidate", 8, 8, second),
      ...rounds("base", 8, 8, S2),
      ...rounds("candidate", 8, 8, S2),
    ];
    const report = compare(passed, { expected: { checks, metrics: [] } });
    expect(report.verdict).toBe("not measured: S2 result (two on stand-in)");
    expect(report.failed).toBe(true);
  });
});

test("a rise too small for the shown percent is still listed as worse", () => {
  const words = renderComparison(
    compare([...figures("base", [100_000]), ...figures("candidate", [100_010])]),
  );
  expect(words).toContain("Worse in cost or time");
});

test("an unconfirmed loss stands in the first line", () => {
  expect(compare(confirmed(20, 17)).verdict).toBe("no loss, an unconfirmed one: S1 result");
});

test("a scenario that is named limits the figures as well", () => {
  const seconds = { dimension: "time", id: "S1", part: "session/seconds", unit: "s" } as const;
  const report = compare(
    [
      ...rounds("base", 8, 8),
      ...rounds("candidate", 8, 8),
      ...figures("base", [5], seconds),
      ...figures("candidate", [5], seconds),
      ...figures("base", [100]),
    ],
    { wanted: [{ id: "S1", part: "result", class: "regression", pulse: false }] },
  );
  expect(report.figures.map(({ id }) => id)).toEqual(["S1"]);
  expect(report.failed).toBe(false);
});

describe("the command", () => {
  function run(...args: string[]) {
    const { exitCode, stdout, stderr } = Bun.spawnSync({
      cmd: [process.execPath, join(PARTS_ROOT, "compare.ts"), ...args],
      stdout: "pipe",
      stderr: "pipe",
    });
    return { exitCode, said: stdout.toString(), error: stderr.toString() };
  }
  const written = (lines: readonly ResultLine[]): string => {
    const file = join(makeTemp("o2b-benchmark-compare-"), "results.jsonl");
    writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    return file;
  };

  test("refuses a file that is not there and one that is empty", () => {
    const absent = join(makeTemp("o2b-benchmark-compare-"), "results.jsonl");
    for (const [file, why] of [
      [absent, "there is no file"],
      [written([]), "holds no result"],
    ] as const) {
      const { exitCode, said, error } = run(file);
      expect({ exitCode, said }).toEqual({ exitCode: 1, said: "" });
      expect(error).toContain(why);
      expect(error).not.toContain("    at ");
    }
  });

  test("asks for every metric once the results hold one", () => {
    const { exitCode, said } = run(
      written([...figures("base", [100]), ...figures("candidate", [80])]),
    );
    expect(exitCode).toBe(1);
    expect(said).toContain("tool-times of candidate");
  });
});

test("what the base must show before a scenario judges a cut", () => {
  const verdicts = (passed: number, fields: Partial<QualityLine> = {}): string[] =>
    eligibility(rounds("base", passed, 8, fields)).map(({ status }) => status);
  expect(verdicts(7)).toEqual(["eligible"]);
  expect(verdicts(6)).toEqual(["repair it"]);
  expect(verdicts(1, { class: "new" })).toEqual(["eligible"]);
  expect(verdicts(2, { class: "new" })).toEqual(["exists already"]);
  expect(eligibility(rounds("base", 7, 7))[0]!.status).toBe("not measured");
});
