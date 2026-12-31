/**
 * The one result format: written and read back for each dimension and
 * strict about what it holds; and the hashes a result carries.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { currentOf } from "../../benchmarks/lib/current.ts";
import { buildHash, metricFiles, partFiles, partHashes } from "../../benchmarks/lib/hashes.ts";
import { loadParts, PARTS_ROOT } from "../../benchmarks/lib/registry.ts";
import {
  appendResults,
  plainNote,
  readResults,
  type FigureLine,
  type QualityLine,
} from "../../benchmarks/lib/result.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { ONE_OF_EACH, partsFolder, SCENARIO } from "./parts-folder.ts";

const makeTemp = tempDirs();
const HASHES = { build: "0".repeat(16), seed: "1".repeat(16), check: "2".repeat(16) };

const QUALITY: QualityLine = {
  dimension: "quality",
  id: "L1",
  part: "result",
  arm: "base",
  host: "stand-in",
  model: "one",
  round: 1,
  sample: "first",
  class: "regression",
  pulse: false,
  verdict: "fail",
  missed: ["rule obeyed"],
  note: "subject: Add a count",
  ...HASHES,
};
const FIGURE: FigureLine = {
  dimension: "cost",
  id: "start-text",
  part: "main-session",
  arm: "base",
  host: "none",
  model: "none",
  round: 1,
  sample: "first",
  value: 8700,
  unit: "characters",
  ...HASHES,
};
const TIME: FigureLine = {
  ...FIGURE,
  dimension: "time",
  id: "hooks",
  part: "16mb/first/median",
  unit: "ms",
  value: 41.5,
};

const file = (): string => join(makeTemp("o2b-benchmark-result-"), "work", "results.jsonl");

/** The refusal of a file that holds `line`. */
function refusal(line: unknown): string {
  const path = join(makeTemp("o2b-benchmark-result-"), "results.jsonl");
  writeFileSync(path, `${JSON.stringify(line)}\n`);
  try {
    readResults(path);
  } catch (error) {
    return (error as Error).message;
  }
  return "accepted";
}

describe("a result line", () => {
  test("of each dimension is written and read back", () => {
    const path = file();
    appendResults(path, [QUALITY, FIGURE]);
    appendResults(path, [TIME]);
    expect(readResults(path)).toEqual([QUALITY, FIGURE, TIME]);
  });

  test("a file that was never written holds none", () => {
    expect(readResults(file())).toEqual([]);
  });

  const { unit: _unit, ...withoutUnit } = FIGURE;
  const faults: ReadonlyArray<readonly [string, unknown, string]> = [
    ["an unknown field", { ...FIGURE, account: "x" }, "line 1: unknown field account"],
    [
      "a field of another dimension",
      { ...FIGURE, verdict: "pass" },
      "line 1: unknown field verdict",
    ],
    ["a missing field", withoutUnit, "line 1: unit is missing"],
    ["another unit", { ...FIGURE, unit: "usd" }, "line 1: unit is not valid"],
    ["another dimension", { ...FIGURE, dimension: "price" }, "line 1: dimension is not one of"],
    ["a figure that is no number", { ...FIGURE, value: "8" }, "line 1: value is not valid"],
    ["a round of zero", { ...FIGURE, round: 0 }, "line 1: round is not valid"],
    ["a path", { ...QUALITY, note: "see /srv/data/x.txt" }, "line 1: note holds an absolute path"],
    ["a home path", { ...QUALITY, note: "in ~/notes" }, "line 1: note holds an absolute path"],
    [
      "a path as an address",
      { ...QUALITY, note: "file:///srv/data" },
      "line 1: note holds an absolute path",
    ],
    ["a drive", { ...QUALITY, missed: ["C:\\data"] }, "line 1: missed holds an absolute path"],
    ["a path as an arm", { ...QUALITY, arm: "/srv/build" }, "line 1: arm holds an absolute path"],
    ["no object", [1], "line 1: not a result"],
  ];
  for (const [name, line, message] of faults) {
    test(`${name} is refused by name`, () => {
      expect(refusal(line)).toStartWith(message);
    });
  }

  test("words with a slash, a command and an address are no path", () => {
    expect(refusal({ ...QUALITY, note: "src/a.ts, /compact, 2/3, http://localhost:1/x" })).toBe(
      "accepted",
    );
  });

  test("a faulty line keeps the lines beside it out of the file", () => {
    const path = file();
    expect(() => appendResults(path, [QUALITY, { ...QUALITY, note: "/srv/data/x" }])).toThrow(
      "L1: note holds an absolute path",
    );
    expect(readResults(path)).toEqual([]);
  });

  test("a note is made fit for it", () => {
    const note = plainNote(`wrote /srv/data/x.txt\nand "~/y" ${"z".repeat(400)}`);
    expect(note).toStartWith('wrote <path> and "<path> zzz');
    expect(note).toHaveLength(300);
    expect(refusal({ ...QUALITY, note })).toBe("accepted");
    expect(plainNote("see file:///home/marie/x.txt here")).toBe("see <path> here");
  });
});

const hashes = (files: Readonly<Record<string, string>>): { seed: string; check: string } => {
  const root = partsFolder(makeTemp("o2b-benchmark-hash-"), { ...ONE_OF_EACH, ...files });
  return partHashes(join(root, "scenarios/S1.ts"), root);
};

describe("the hashes of a part", () => {
  const linked = {
    "scenarios/S1.ts": `import { a } from "../seeds/a.ts";\nimport { b } from "../lib/b.ts";\n${SCENARIO}\nvoid [a, b];`,
    "seeds/a.ts": "export const a = 1;",
    "lib/b.ts": "export const b = 1;",
  };

  test("are the same for the same files", () => {
    expect(hashes(linked)).toEqual(hashes(linked));
  });

  test("a changed seed changes the seed alone, a changed helper the check alone", () => {
    const before = hashes(linked);
    const seed = hashes({ ...linked, "seeds/a.ts": "export const a = 2;" });
    const helper = hashes({ ...linked, "lib/b.ts": "export const b = 2;" });
    expect([seed.seed === before.seed, seed.check === before.check]).toEqual([false, true]);
    expect([helper.seed === before.seed, helper.check === before.check]).toEqual([true, false]);
  });

  test("what reads and judges every session is part of a scenario's check, and of no metric's", () => {
    const root = partsFolder(makeTemp("o2b-benchmark-hash-"), ONE_OF_EACH);
    const scenario = partFiles(join(root, "scenarios/S1.ts"), root).check.map(([name]) => name);
    expect(scenario).toContain("scenarios/S1.ts");
    expect(scenario).toContain("lib/judge.ts");
    expect(scenario).toContain("lib/evidence.ts");
    const metric = partFiles(join(root, "metrics/nothing.ts"), root).check.map(([name]) => name);
    expect(metric).toEqual(["metrics/nothing.ts"]);
  });

  test("a changed file the part does not need changes neither", () => {
    expect(hashes({ ...linked, "lib/c.ts": "export {};" })).toEqual(hashes(linked));
  });

  test("a metric that is taken on a brain carries the files that brain is made of", async () => {
    const { metrics } = await loadParts(PARTS_ROOT);
    const current = currentOf(await loadParts(PARTS_ROOT));
    const nothing = partHashes(join(PARTS_ROOT, "metrics/tool-times.ts"), PARTS_ROOT).seed;
    for (const [id, { part }] of metrics) {
      expect([id, current.get(id)!.seed === nothing]).toEqual([id, part.stores.length === 0]);
    }
    const { seed } = metricFiles(metrics.get("start-text")!, PARTS_ROOT);
    expect(seed.map(([name]) => name)).toEqual(
      expect.arrayContaining(["seeds/brain.ts", "seeds/store.ts"]),
    );
  });
});

describe("the hash of a build", () => {
  const files = { ".gitignore": "/.index/\n", "src/a.ts": "a", "tests/a.ts": "a" };
  const git = (build: string, ...args: string[]): void => {
    const { exitCode, stderr } = Bun.spawnSync(["git", "-C", build, ...args], {
      // Without the settings of the machine: those of Git for Windows warn about line ends.
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      stderr: "pipe",
    });
    expect([exitCode, stderr.toString()]).toEqual([0, ""]);
  };

  test("of a checkout leaves out what git ignores and takes what is not yet added", () => {
    const build = partsFolder(makeTemp("o2b-benchmark-build-"), files);
    git(build, "init", "-q");
    git(build, "add", "-A");
    const before = buildHash(build);
    partsFolder(build, { ".index/state": "1", "tests/b.ts": "b" });
    expect(buildHash(build)).toBe(before);
    partsFolder(build, { "src/b.ts": "b" });
    expect(buildHash(build)).not.toBe(before);
  });

  test("is one whatever repository the variables of git name", () => {
    const build = partsFolder(makeTemp("o2b-benchmark-build-"), files);
    git(build, "init", "-q");
    const before = buildHash(build);
    const other = partsFolder(makeTemp("o2b-benchmark-build-"), { "src/other.ts": "b" });
    process.env["GIT_WORK_TREE"] = other;
    try {
      expect(buildHash(build)).toBe(before);
    } finally {
      delete process.env["GIT_WORK_TREE"];
    }
  });

  test("is one for a checkout and for a plain copy of its files", () => {
    const plain = partsFolder(makeTemp("o2b-benchmark-build-"), files);
    const before = buildHash(plain);
    git(plain, "init", "-q");
    expect(buildHash(plain)).toBe(before);
  });
});
