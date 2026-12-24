/**
 * The measure of the tests that start a process, on synthetic trees: each
 * rule, the helper walk, the exclusions, the timing shares, the sample and
 * its estimate, the invalid inputs, the command line on isolated trees,
 * and the consistency of the recorded baseline.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  AREAS,
  BASELINE_PATH,
  candidatesOf,
  classify,
  estimateOf,
  formatJson,
  measure,
  type MeasureInput,
  NOT_STARTERS,
  type Report,
  RULES,
  samplePositions,
  shareOf,
  TIMING_PATHS,
  type Verdict,
} from "../../scripts/outer-test-measure.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const ROOT = join(import.meta.dir, "..", "..");
const SCRIPT = join(ROOT, "scripts", "outer-test-measure.ts");
// The command-line cases start the script in a child; see the last block.
setDefaultTimeout(30_000);

const mkTemp = tempDirs();

/** The texts the rules look for, as the synthetic files hold them. */
const SPAWN = "Bun.spawn(";
const SPAWN_WITH_LIMIT = "spawnWithLimit(";
const SUBPROCESS = "subprocess: true";
const RUN_CLI = "runCli(";

/** The two excluded helpers, each with a start token, as a valid tree holds them. */
const EXCLUDED: Record<string, string> = Object.fromEntries(
  Object.keys(NOT_STARTERS).map((path) => [path, `export const x = ${SPAWN}["x"]);\n`]),
);

function timing(files: Record<string, number>): string {
  return JSON.stringify({ version: 1, files });
}

function input(texts: Record<string, string>, extra: Partial<MeasureInput> = {}): MeasureInput {
  return {
    texts: new Map(Object.entries({ ...EXCLUDED, ...texts })),
    timings: { linux: timing({}), windows: timing({}) },
    previous: null,
    date: "2026-01-02",
    ...extra,
  };
}

function report(texts: Record<string, string>, extra: Partial<MeasureInput> = {}): Report {
  const outcome = measure(input(texts, extra));
  if (!outcome.ok) throw new Error(outcome.problems.join("\n"));
  return outcome.report;
}

function problems(texts: Record<string, string>, extra: Partial<MeasureInput> = {}): string[] {
  const outcome = measure(input(texts, extra));
  return outcome.ok ? [] : [...outcome.problems];
}

function rulesOf(texts: Record<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [path, rules] of classify(new Map(Object.entries(texts)))) {
    out[path] = [...rules].toSorted();
  }
  return out;
}

describe("the rules", () => {
  test("each rule counts its file, and a file with none does not start a process", () => {
    const tree = {
      "tests/core/direct.test.ts": `const p = ${SPAWN}["x"]);\n`,
      "tests/core/sub.test.ts": `await ${RUN_CLI}["x"], { ${SUBPROCESS} });\n`,
      "tests/core/stdin.test.ts": `await ${RUN_CLI}["x"], { stdin: "" });\n`,
      "tests/core/helper.test.ts": `import { go } from "../helpers/go.ts";\n`,
      "tests/helpers/go.ts": `export const go = () => ${SPAWN}["x"]);\n`,
      "tests/core/none.test.ts": `import { x } from "../helpers/plain.ts";\n`,
      "tests/helpers/plain.ts": "export const x = 1;\n",
    };
    expect(rulesOf(tree)).toEqual({
      "tests/core/direct.test.ts": ["direct"],
      "tests/core/sub.test.ts": ["subprocess"],
      "tests/core/stdin.test.ts": ["stdin"],
      "tests/core/helper.test.ts": ["helper"],
      "tests/core/none.test.ts": [],
    });
    const r = report(tree);
    expect(r.files.by_rule).toEqual({ direct: 1, subprocess: 1, stdin: 1, helper: 1 });
    expect(r.files.starting).toBe(4);
    expect(r.files.tests).toBe(5);
  });

  test("a helper that imports a starting helper makes its test file count", () => {
    expect(
      rulesOf({
        "tests/cli/a.test.ts": `import { one } from '../helpers/one.ts';\n`,
        "tests/helpers/one.ts": `export { two as one } from "./nested/two.ts";\n`,
        "tests/helpers/nested/two.ts": `export const two = () => ${SPAWN}["x"]);\n`,
      }),
    ).toEqual({ "tests/cli/a.test.ts": ["helper"] });
  });

  test("a dynamic import is followed like a static one", () => {
    expect(
      rulesOf({
        "tests/cli/a.test.ts": `const m = await import("../helpers/two.ts");\n`,
        "tests/helpers/two.ts": `export const two = () => ${SPAWN}["x"]);\n`,
      }),
    ).toEqual({ "tests/cli/a.test.ts": ["helper"] });
  });

  test("an excluded helper is neither counted nor followed", () => {
    const tree = {
      "tests/core/a.test.ts": `import { runCli } from "../helpers/run-cli.ts";\n`,
      "tests/helpers/run-cli.ts": `import { s } from "./starts.ts";\nexport const r = ${SPAWN}["x"]);\n`,
      "tests/helpers/starts.ts": `export const s = ${SPAWN}["x"]);\n`,
    };
    expect(rulesOf(tree)).toEqual({ "tests/core/a.test.ts": [] });
  });

  test("a token is a whole identifier", () => {
    expect(rulesOf({ "tests/core/a.test.ts": "respawn(x); transform(y); prefork(z);\n" })).toEqual({
      "tests/core/a.test.ts": [],
    });
  });

  test("a direct call of the bounded child start counts under direct", () => {
    expect(rulesOf({ "tests/core/a.test.ts": `await ${SPAWN_WITH_LIMIT}["x"], o);\n` })).toEqual({
      "tests/core/a.test.ts": ["direct"],
    });
  });

  test("a helper that calls the bounded child start counts under helper", () => {
    expect(
      rulesOf({
        "tests/core/a.test.ts": `import { go } from "../helpers/go.ts";\n`,
        "tests/helpers/go.ts": `export const go = () => ${SPAWN_WITH_LIMIT}["x"], o);\n`,
      }),
    ).toEqual({ "tests/core/a.test.ts": ["helper"] });
  });

  test("helpers that import each other end the walk and count nothing", () => {
    expect(
      rulesOf({
        "tests/core/a.test.ts": `import { p } from "../helpers/p.ts";\n`,
        "tests/helpers/p.ts": `import { q } from "./q.ts";\nexport const p = 1;\n`,
        "tests/helpers/q.ts": `import { p } from "./p.ts";\nexport const q = 2;\n`,
      }),
    ).toEqual({ "tests/core/a.test.ts": [] });
  });

  test("stdin alone and stdin with subprocess", () => {
    const r = report({
      "tests/cli/only.test.ts": `await ${RUN_CLI}["x"], { stdin: "" });\n`,
      "tests/cli/both.test.ts": `await ${RUN_CLI}["x"], { stdin: "", ${SUBPROCESS} });\n`,
    });
    expect(r.files.by_rule.stdin).toBe(2);
    expect(r.files.by_rule.subprocess).toBe(1);
    expect(r.files.stdin_only).toBe(1);
  });

  test("the areas", () => {
    const r = report({
      "tests/cli/a.test.ts": `${SPAWN}["x"]);\n`,
      "tests/mcp/a.test.ts": "",
      "tests/hooks/a.test.ts": `${SPAWN}["x"]);\n`,
      "tests/core/deep/a.test.ts": "",
      "tests/scripts/a.test.ts": `${SPAWN}["x"]);\n`,
      "tests/top.test.ts": "",
    });
    expect(Object.keys(r.files.by_area)).toEqual([...AREAS]);
    expect(r.files.by_area).toEqual({
      cli: { tests: 1, starting: 1 },
      mcp: { tests: 1, starting: 0 },
      hooks: { tests: 1, starting: 1 },
      core: { tests: 1, starting: 0 },
      other: { tests: 2, starting: 1 },
    });
    expect(r.files.share).toBe(shareOf(3, 6));
  });

  test("backslashes and carriage returns give the same report", () => {
    const tree: Record<string, string> = {
      "tests/cli/a.test.ts": `import { go } from "../helpers/go.ts";\nconst x = 1;\n`,
      "tests/helpers/go.ts": `export const go = () =>\n  ${SPAWN}["x"]);\n`,
      "tests/core/a.test.ts": `await ${RUN_CLI}["x"], {\n  stdin: "",\n});\n`,
    };
    const windows = Object.fromEntries(
      Object.entries({ ...EXCLUDED, ...tree }).map(([path, text]) => [
        path.replaceAll("/", "\\"),
        text.replaceAll("\n", "\r\n"),
      ]),
    );
    const timings = {
      linux: timing({ "tests/cli/a.test.ts": 10, "tests/core/a.test.ts": 5 }),
      windows: timing({ "tests/cli/a.test.ts": 12 }),
    };
    const linuxReport = measure({ ...input(tree), timings });
    const windowsReport = measure({
      texts: new Map(Object.entries(windows)),
      timings: {
        linux: timings.linux.replaceAll("\n", "\r\n"),
        windows: timings.windows.replaceAll("\n", "\r\n"),
      },
      previous: null,
      date: "2026-01-02",
    });
    expect(linuxReport.ok).toBe(true);
    expect(windowsReport).toEqual(linuxReport);
  });
});

describe("the inputs", () => {
  test("each invalid exclusion is one problem naming its key", () => {
    const found = problems(
      {
        "tests/helpers/quiet.ts": "export const x = 1;\n",
        "tests/helpers/loud.ts": `export const x = ${SPAWN}["x"]);\n`,
      },
      {
        notStarters: {
          "tests/helpers/missing.ts": "a reason long enough to pass the check",
          "tests/helpers/quiet.ts": "a reason long enough to pass the check",
          "tests/helpers/loud.ts": "too short",
        },
      },
    );
    expect(found).toHaveLength(3);
    expect(found.filter((p) => p.includes("tests/helpers/missing.ts"))).toHaveLength(1);
    expect(found.filter((p) => p.includes("tests/helpers/quiet.ts"))).toHaveLength(1);
    expect(found.filter((p) => p.includes("tests/helpers/loud.ts"))).toHaveLength(1);
  });

  test("the recorded exclusions are exactly the two, with their reasons", () => {
    expect(NOT_STARTERS).toEqual({
      "tests/helpers/run-cli.ts":
        "Its callers start a child through the options the rules subprocess and stdin count, or through spawnWithLimit, a start token.",
      "tests/helpers/windows-process-probe.ts":
        "Windows diagnostics for a stalled child. Tests reach the probe through tests/helpers/cli-timeout.ts for a timeout constant.",
    });
  });

  test("each malformed timing file is one problem naming it", () => {
    const tree = { "tests/core/a.test.ts": "" };
    const cases: Array<[string, string]> = [
      ["version 2", JSON.stringify({ version: 2, files: {} })],
      ["no files", JSON.stringify({ version: 1 })],
      ["a text as a value", JSON.stringify({ version: 1, files: { "tests/core/a.test.ts": "9" } })],
      ["files as a list", JSON.stringify({ version: 1, files: [] })],
      ["files as null", JSON.stringify({ version: 1, files: null })],
      ["a negative value", JSON.stringify({ version: 1, files: { "tests/core/a.test.ts": -1 } })],
      ["not JSON", "{"],
    ];
    for (const [name, text] of cases) {
      const found = problems(tree, { timings: { linux: timing({}), windows: text } });
      expect(`${name}: ${found.length}`).toBe(`${name}: 1`);
      expect(found[0]).toContain(TIMING_PATHS.windows);
    }
  });

  test("the timing shares come from the listed test files of the tree", () => {
    const r = report(
      {
        "tests/core/a.test.ts": `${SPAWN}["x"]);\n`,
        "tests/core/b.test.ts": "",
        "tests/core/c.test.ts": "",
        "tests/core/d.test.ts": `${SPAWN}["x"]);\n`,
      },
      {
        timings: {
          linux: timing({
            "tests/core/a.test.ts": 30,
            "tests/core/b.test.ts": 50,
            "tests/core/c.test.ts": 20,
            "tests/core/gone.test.ts": 1000,
          }),
          windows: timing({}),
        },
      },
    );
    expect(r.time.linux).toEqual({
      listed: 3,
      unlisted: 1,
      total_ms: 100,
      starting_ms: 30,
      share: 0.3,
    });
    expect(r.time.windows).toEqual({
      listed: 0,
      unlisted: 4,
      total_ms: 0,
      starting_ms: 0,
      share: 0,
    });
  });
});

/** `n` outer test files under `tests/cli`, each with a core pair. */
function pairedTree(n: number): Record<string, string> {
  const tree: Record<string, string> = {};
  for (let i = 0; i < n; i++) {
    const key = `k${String(i).padStart(3, "0")}`;
    tree[`tests/cli/${key}.test.ts`] = "";
    tree[`tests/core/${key}.test.ts`] = "";
  }
  return tree;
}

function judgedPrevious(entries: ReadonlyArray<[string, string, Verdict, string]>): string {
  return JSON.stringify({
    repeat: {
      sample: entries.map(([outer, core, verdict, reason]) => ({ outer, core, verdict, reason })),
    },
  });
}

describe("the repetition estimate", () => {
  test("45 candidates give 20 at the fixed positions, 7 give all 7", () => {
    expect(samplePositions(45)).toEqual(
      Array.from({ length: 20 }, (_, i) => Math.floor((i * 45) / 20)),
    );
    const many = report(pairedTree(45));
    expect(many.repeat.candidates).toHaveLength(45);
    expect(many.repeat.sample.map((e) => e.outer)).toEqual(
      samplePositions(45).map((i) => many.repeat.candidates[i]?.[0] ?? ""),
    );
    const few = report(pairedTree(7));
    expect(few.repeat.sample).toHaveLength(7);
  });

  test("the name key pairs a surface test with the first core file in path order", () => {
    const tests = [
      "tests/cli/brain-x-cli.test.ts",
      "tests/core/a/x.test.ts",
      "tests/core/b/x.test.ts",
      "tests/mcp/y-tools.test.ts",
      "tests/mcp/z.test.ts",
      "tests/core/y.test.ts",
    ].toSorted();
    expect(candidatesOf(tests)).toEqual([
      ["tests/cli/brain-x-cli.test.ts", "tests/core/a/x.test.ts"],
      ["tests/mcp/y-tools.test.ts", "tests/core/y.test.ts"],
    ]);
  });

  test("a judged pair keeps its verdict, a new one is unjudged and gives no estimate", () => {
    const r = report(pairedTree(3), {
      previous: judgedPrevious([
        [
          "tests/cli/k001.test.ts",
          "tests/core/k001.test.ts",
          "surface",
          "asserts exit codes only.",
        ],
      ]),
    });
    expect(r.repeat.sample).toEqual([
      {
        outer: "tests/cli/k000.test.ts",
        core: "tests/core/k000.test.ts",
        verdict: "unjudged",
        reason: "",
      },
      {
        outer: "tests/cli/k001.test.ts",
        core: "tests/core/k001.test.ts",
        verdict: "surface",
        reason: "asserts exit codes only.",
      },
      {
        outer: "tests/cli/k002.test.ts",
        core: "tests/core/k002.test.ts",
        verdict: "unjudged",
        reason: "",
      },
    ]);
    expect(r.repeat.judged).toEqual({ repeats: 0, mixed: 0, surface: 1 });
    expect(r.repeat.estimate).toBeNull();
  });

  test("a judged outer file with another core pair is judged again", () => {
    const r = report(pairedTree(1), {
      previous: judgedPrevious([
        [
          "tests/cli/k000.test.ts",
          "tests/core/old/k000.test.ts",
          "repeats",
          "a verdict for the old pair.",
        ],
      ]),
    });
    expect(r.repeat.sample).toEqual([
      {
        outer: "tests/cli/k000.test.ts",
        core: "tests/core/k000.test.ts",
        verdict: "unjudged",
        reason: "",
      },
    ]);
    expect(r.repeat.estimate).toBeNull();
  });

  test("5 repeats and 5 mixed of 20 over 40 candidates estimate 10 to 20", () => {
    const verdicts: Verdict[] = [
      ...Array<Verdict>(5).fill("repeats"),
      ...Array<Verdict>(5).fill("mixed"),
      ...Array<Verdict>(10).fill("surface"),
    ];
    expect(
      estimateOf(
        40,
        verdicts.map((verdict) => ({ verdict })),
      ),
    ).toEqual({ low: 10, high: 20 });
    const tree = pairedTree(40);
    const candidates = candidatesOf(Object.keys(tree).toSorted());
    const previous = judgedPrevious(
      samplePositions(40).map((pos, i) => {
        const [outer, core] = candidates[pos] as readonly [string, string];
        return [outer, core, verdicts[i] as Verdict, "a reason written after reading both."];
      }),
    );
    const r = report(tree, { previous });
    expect(r.repeat.judged).toEqual({ repeats: 5, mixed: 5, surface: 10 });
    expect(r.repeat.estimate).toEqual({ low: 10, high: 20 });
  });

  test("no candidate gives an empty sample and a zero estimate", () => {
    const r = report({ "tests/cli/alone.test.ts": "", "tests/core/other.test.ts": "" });
    expect(r.repeat.outer).toBe(1);
    expect(r.repeat.candidates).toEqual([]);
    expect(r.repeat.sample).toEqual([]);
    expect(r.repeat.judged).toEqual({ repeats: 0, mixed: 0, surface: 0 });
    expect(r.repeat.estimate).toEqual({ low: 0, high: 0 });
  });
});

/**
 * The problems of a recorded baseline that the measure cannot produce:
 * sums, bounds and shares that disagree, a sample that is not the one of
 * its candidates, an entry not judged, a short reason, counts that do not
 * match the verdicts.
 */
function baselineProblems(r: Report): string[] {
  const found: string[] = [];
  const areas = Object.values(r.files.by_area);
  const sum = (key: "tests" | "starting") => areas.reduce((n, a) => n + a[key], 0);
  if (Object.keys(r.files.by_area).join() !== AREAS.join()) found.push("the areas");
  if (sum("tests") !== r.files.tests) found.push("the area tests do not add up");
  if (sum("starting") !== r.files.starting) found.push("the area starting files do not add up");
  if (r.files.starting > r.files.tests) found.push("more starting files than tests");
  for (const rule of RULES) {
    if (r.files.by_rule[rule] > r.files.starting) found.push(`rule ${rule} exceeds starting`);
  }
  if (r.files.stdin_only > r.files.by_rule.stdin) found.push("stdin_only exceeds stdin");
  if (r.files.share !== shareOf(r.files.starting, r.files.tests)) found.push("the file share");
  for (const [name, t] of Object.entries(r.time)) {
    if (t.listed + t.unlisted !== r.files.tests) found.push(`${name}: listed and unlisted`);
    if (t.starting_ms > t.total_ms) found.push(`${name}: starting time exceeds total`);
    if (t.share !== shareOf(t.starting_ms, t.total_ms)) found.push(`${name}: the share`);
  }
  const { candidates, sample, judged, estimate } = r.repeat;
  if (candidates.length > r.repeat.outer) found.push("more candidates than outer files");
  const expected = samplePositions(candidates.length).map((i) => candidates[i]);
  if (JSON.stringify(sample.map((e) => [e.outer, e.core])) !== JSON.stringify(expected)) {
    found.push("the sample is not the one of the candidates");
  }
  for (const entry of sample) {
    if (entry.verdict === "unjudged") found.push(`${entry.outer} is not judged`);
    if (entry.reason.length < 20) found.push(`${entry.outer} has a short reason`);
  }
  const count = (v: Verdict) => sample.filter((e) => e.verdict === v).length;
  if (
    judged.repeats !== count("repeats") ||
    judged.mixed !== count("mixed") ||
    judged.surface !== count("surface")
  ) {
    found.push("the judged counts");
  }
  if (JSON.stringify(estimate) !== JSON.stringify(estimateOf(candidates.length, sample))) {
    found.push("the estimate");
  }
  return found;
}

describe("the recorded baseline", () => {
  const recorded = JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), "utf8")) as Report;

  test("is a state the measure can produce, fully judged", () => {
    expect(recorded.version).toBe(1);
    expect(recorded.measured).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(baselineProblems(recorded)).toEqual([]);
  });

  test("is in the layout of the repository formatter", () => {
    expect(readFileSync(join(ROOT, BASELINE_PATH), "utf8").replaceAll("\r\n", "\n")).toBe(
      formatJson(recorded),
    );
  });

  test("a copy with one area count changed is refused", () => {
    const copy = structuredClone(recorded) as Report & {
      files: { by_area: Record<string, { tests: number; starting: number }> };
    };
    copy.files.by_area["cli"] = {
      tests: (copy.files.by_area["cli"]?.tests ?? 0) + 1,
      starting: copy.files.by_area["cli"]?.starting ?? 0,
    };
    expect(baselineProblems(copy)).toContain("the area tests do not add up");
  });
});

/** An isolated tree the command line can measure, with valid inputs. */
function cliTree(overrides: Record<string, string | null> = {}): string {
  const root = mkTemp("o2b-outer-measure-");
  const files: Record<string, string | null> = {
    ...EXCLUDED,
    "tests/cli/a.test.ts": `${SPAWN}["x"]);\n`,
    "tests/core/a.test.ts": "",
    [TIMING_PATHS.linux]: timing({ "tests/cli/a.test.ts": 3, "tests/core/a.test.ts": 1 }),
    [TIMING_PATHS.windows]: timing({ "tests/cli/a.test.ts": 4 }),
    ...overrides,
  };
  for (const [path, text] of Object.entries(files)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function runScript(cwd: string, args: ReadonlyArray<string> = []) {
  const proc = Bun.spawnSync([process.execPath, SCRIPT, ...args], {
    cwd,
    env: { ...process.env },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe("the command line", () => {
  test("prints one report, and --write records the same report and prints none", () => {
    const root = cliTree();
    const printed = runScript(root);
    expect(printed.stderr).toBe("");
    expect(printed.code).toBe(0);
    const parsed = JSON.parse(printed.stdout) as Report;
    expect(parsed.files.tests).toBe(2);
    expect(parsed.files.starting).toBe(1);
    expect(existsSync(join(root, BASELINE_PATH))).toBe(false);
    const written = runScript(root, ["--write"]);
    expect(written.code).toBe(0);
    expect(written.stdout).toBe("");
    expect(readFileSync(join(root, BASELINE_PATH), "utf8")).toBe(printed.stdout);
  });

  const invalid: Array<[string, Record<string, string | null>, string]> = [
    [
      "a timing file of version 2",
      { [TIMING_PATHS.linux]: JSON.stringify({ version: 2, files: {} }) },
      TIMING_PATHS.linux,
    ],
    [
      "a timing file without files",
      { [TIMING_PATHS.windows]: JSON.stringify({ version: 1 }) },
      TIMING_PATHS.windows,
    ],
    [
      "a timing file with a text for milliseconds",
      {
        [TIMING_PATHS.linux]: JSON.stringify({
          version: 1,
          files: { "tests/core/a.test.ts": "1" },
        }),
      },
      TIMING_PATHS.linux,
    ],
    [
      "a missing excluded helper",
      { "tests/helpers/windows-process-probe.ts": null },
      "windows-process-probe.ts",
    ],
  ];
  for (const [name, overrides, named] of invalid) {
    test(`${name} exits 1, names it, prints nothing and writes no baseline`, () => {
      const absent = cliTree(overrides);
      for (const args of [[], ["--write"]]) {
        const res = runScript(absent, args);
        expect(res.code).toBe(1);
        expect(res.stdout).toBe("");
        expect(res.stderr).toContain(named);
        expect(existsSync(join(absent, BASELINE_PATH))).toBe(false);
      }
      const recorded = '{ "repeat": { "sample": [] } }\n';
      const present = cliTree({ ...overrides, [BASELINE_PATH]: recorded });
      const res = runScript(present, ["--write"]);
      expect(res.code).toBe(1);
      expect(res.stdout).toBe("");
      expect(readFileSync(join(present, BASELINE_PATH), "utf8")).toBe(recorded);
    });
  }
});
