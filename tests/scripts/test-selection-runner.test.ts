/**
 * Task 2.2 of the affected-tests change: one slice runs with the pinned
 * runner on exact paths, in bounded batches, every batch run after a
 * failure, and what the batches observed and measured is exactly the
 * assignment. A runner that exits zero on an empty shard proves nothing.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  argumentCost,
  batchFiles,
  junitFiles,
  runSlice,
} from "../../scripts/test-selection/runner.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);

const mint = tempDirs();

const PASSING =
  'import { expect, test } from "bun:test";\ntest("passes", () => expect(1).toBe(1));\n';
const FAILING =
  'import { expect, test } from "bun:test";\ntest("fails on purpose", () => expect(1).toBe(2));\n';

/** Similar names, a space and composed letters beyond ASCII, as in "une étude rapide". */
const FILES: Record<string, string> = {
  "tests/a.test.ts": FAILING,
  "tests/xa.test.ts": PASSING,
  "tests/a/b.test.ts": PASSING,
  "tests/with space.test.ts": PASSING,
  "tests/une étude rapide.test.ts": PASSING,
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`tests/many/file-${i}.test.ts`, PASSING]),
  ),
};

let root: string;

beforeAll(() => {
  root = mint("o2b-runner-");
  for (const [path, text] of Object.entries(FILES)) {
    const full = join(root, ...path.split("/"));
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, text);
  }
  writeFileSync(join(root, "package.json"), '{ "name": "runner-fixture", "private": true }\n');
});

function run(files: string[], budget: number) {
  const junitDir = mint("o2b-runner-junit-");
  const timingsOut = join(junitDir, "out.json");
  const result = runSlice({
    files,
    junitDir,
    timingsIn: null,
    timingsOut,
    extra: [],
    budget,
    platform: process.platform,
    bun: process.execPath,
    cwd: root,
  });
  const timings = JSON.parse(readFileSync(timingsOut, "utf8")) as { files: Record<string, number> };
  return {
    result,
    timings: Object.keys(timings.files)
      .map((key) => key.replaceAll("\\", "/"))
      .toSorted(),
  };
}

describe("batches", () => {
  test("a long slice splits into bounded invocations that cover it exactly once", () => {
    const fixed = ["bun", "test", "--reporter=junit"];
    const files = Object.keys(FILES).toSorted();
    const budget = fixed.reduce((sum, arg) => sum + argumentCost(arg, process.platform), 0) + 120;
    const batches = batchFiles(fixed, files, budget, process.platform);
    expect(batches.length).toBeGreaterThan(2);
    expect(batches.flat()).toEqual(files);
    for (const batch of batches) {
      const used = [...fixed, ...batch.map((f) => `./${f}`)].reduce(
        (sum, arg) => sum + argumentCost(arg, process.platform),
        0,
      );
      expect(used).toBeLessThanOrEqual(budget);
    }
  });

  test("a file that cannot fit one command line is refused, not truncated", () => {
    expect(() => batchFiles(["bun"], ["tests/x.test.ts"], 10, process.platform)).toThrow();
  });

  test("Windows counts UTF-16 units with quoting, POSIX counts bytes", () => {
    expect(argumentCost("é", "win32")).toBe(4);
    expect(argumentCost("é", "linux")).toBe(3);
  });
});

describe("execution with the pinned runner", () => {
  test("exact paths: a name that contains another runs only itself", () => {
    const { result, timings } = run(["tests/xa.test.ts"], 1_000_000);
    expect(result.exitCode).toBe(0);
    expect(result.observed).toEqual(["tests/xa.test.ts"]);
    expect(timings).toEqual(["tests/xa.test.ts"]);
  });

  test("a failed first batch fails the slice while every later batch still runs", () => {
    const files = Object.keys(FILES).toSorted();
    const { result, timings } = run(files, 400);
    expect(result.batches).toBeGreaterThan(1);
    expect(result.failedBatches[0]).toBe(1);
    expect(result.exitCode).not.toBe(0);
    expect(result.observed).toEqual(files);
    expect(timings).toEqual(files);
  });

  test("the JUnit reports name the failing file", () => {
    const junitDir = mint("o2b-runner-junit-");
    runSlice({
      files: ["tests/a.test.ts"],
      junitDir,
      timingsIn: null,
      timingsOut: join(junitDir, "out.json"),
      extra: [],
      budget: 1_000_000,
      platform: process.platform,
      bun: process.execPath,
      cwd: root,
    });
    const xml = readFileSync(join(junitDir, "batch-1.xml"), "utf8");
    expect(junitFiles(xml)).toEqual(["tests/a.test.ts"]);
    expect(xml).toContain("fails on purpose");
    expect(xml).toMatch(/<failure/);
  });

  test("spaces and letters beyond ASCII survive without quoting loss", () => {
    const files = ["tests/une étude rapide.test.ts", "tests/with space.test.ts"];
    const { result, timings } = run(files, 1_000_000);
    expect(result.exitCode).toBe(0);
    expect(result.observed).toEqual(files.toSorted());
    expect(timings).toEqual(files.toSorted());
  });
});

describe("an empty shard", () => {
  test("the runner exits zero on a shard with no file, so an exit code alone proves nothing", () => {
    const junitDir = mint("o2b-runner-empty-");
    const proc = Bun.spawnSync(
      [
        process.execPath,
        "test",
        "--shard=2/2",
        "--reporter=junit",
        `--reporter-outfile=${join(junitDir, "x.xml")}`,
        "./tests/xa.test.ts",
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(proc.exitCode).toBe(0);
    let observed: string[] = [];
    try {
      observed = junitFiles(readFileSync(join(junitDir, "x.xml"), "utf8"));
    } catch {
      observed = [];
    }
    expect(observed).toEqual([]);
  });

  test.skipIf(process.platform === "win32")(
    "coverage rejects an upload with no executed file",
    () => {
      const dir = mint("o2b-runner-cover-");
      mkdirSync(join(dir, "linux-timings-1"));
      writeFileSync(
        join(dir, "linux-timings-1", "linux-timings.json"),
        '{"version":1,"files":{}}\n',
      );
      const script = join(import.meta.dir, "..", "..", ".github", "scripts", "shard-coverage.sh");
      const proc = Bun.spawnSync(["bash", script, dir, "--platform", "linux", "--shards", "1"], {
        cwd: join(import.meta.dir, "..", ".."),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(proc.exitCode).not.toBe(0);
    },
  );
});
