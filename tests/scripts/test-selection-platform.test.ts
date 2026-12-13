/**
 * Task 3.5 of the affected-tests change: identical inputs give
 * byte-identical canonical plans on Linux and Windows.
 *
 * The fixtures are git repositories with fixed metadata, so their commit
 * ids are the same on every platform. Each mode's plan is written to
 * `O2B_SELECTION_PLAN_DIR` when it is set: CI uploads that directory from
 * a Linux and a Windows run and compares the two with `cmp`.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { buildPlan } from "../../scripts/test-selection/build.ts";
import { canonicalPlan, parsePlan, type Plan } from "../../scripts/test-selection/plan.ts";
import { assignSlices, weights } from "../../scripts/test-selection/slices.ts";
import { stageTimings } from "../../scripts/test-timings.ts";
import {
  BASE_FILES,
  type FixtureRepo,
  fixtureRepo,
  testFile,
} from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mint = tempDirs();
const DATE = "2026-01-01T00:00:00+00:00";
const ENV = {
  GIT_AUTHOR_NAME: "fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  GIT_AUTHOR_DATE: DATE,
  GIT_COMMITTER_DATE: DATE,
};

const TREE: Record<string, string> = {
  ...BASE_FILES,
  "src/core/a.ts": "export const a = 1;\n",
  "src/core/b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n',
  "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
  "tests/core/b.test.ts": testFile("../../src/core/b.ts"),
  "tests/core/c.test.ts": testFile(),
  "tests/core/d.test.ts": testFile(),
  "tests/une étude/e.test.ts": testFile("../../src/core/a.ts"),
  ".github/linux-test-timings.json": `${JSON.stringify({ version: 1, files: { "tests/core/a.test.ts": 900, "tests\\core\\b.test.ts": 15 } })}\n`,
  ".github/windows-test-timings.json": `${JSON.stringify({ version: 1, files: { "tests/core/a.test.ts": 30, "tests/une étude/e.test.ts": 4000 } })}\n`,
  "docs/guide.md": "# Guide\n",
};

let root: string;
let base: string;

function git(args: string[]): string {
  const proc = Bun.spawnSync(
    ["git", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, env: { ...process.env, ...ENV }, stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return proc.stdout.toString().trim();
}

function commit(files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, ...path.split("/"))), { recursive: true });
    writeFileSync(join(root, ...path.split("/")), text);
  }
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "fixture"]);
  return git(["rev-parse", "HEAD"]);
}

const plans = new Map<string, string>();

beforeAll(() => {
  root = mint("o2b-platform-");
  git(["init", "-q", "-b", "main"]);
  base = commit(TREE);
});

describe("canonical plans of fixed inputs", () => {
  test("the fixture's commit is the same on every platform", () => {
    expect(base).toBe(git(["rev-parse", "HEAD"]));
    expect(git(["cat-file", "-p", `${base}^{tree}`])).toContain("100644 blob");
  });

  test.each([
    ["none", { "docs/guide.md": "# Guide, revised\n" }, [] as string[]],
    ["affected", { "src/core/a.ts": "export const a = 2;\n" }, [] as string[]],
    ["full", { "tests/core/c.test.ts": `${testFile()}// forced\n` }, ["label"]],
  ])("%s", (mode, change, forced) => {
    git(["checkout", "-q", "-B", `case-${mode}`, base]);
    const head = commit(change);
    const { plan } = buildPlan({ root, head, base, forced });
    const bytes = canonicalPlan(plan);
    expect(plan.mode).toBe(mode as typeof plan.mode);
    expect(parsePlan(bytes)).toEqual(plan);
    expect(bytes).not.toContain("\\\\");
    expect(bytes.endsWith("}\n")).toBe(true);
    plans.set(mode, bytes);
    const dir = process.env["O2B_SELECTION_PLAN_DIR"];
    if (dir !== undefined && dir !== "") {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${mode}.json`), bytes);
    }
  });

  test("the affected plan carries both platforms' slices from their own timings", () => {
    const plan = parsePlan(plans.get("affected")!);
    expect(plan.selected).toEqual([
      "tests/core/a.test.ts",
      "tests/core/b.test.ts",
      "tests/une étude/e.test.ts",
    ]);
    expect(plan.slices?.linux.flat().toSorted()).toEqual([...plan.selected]);
    expect(plan.slices?.windows.flat().toSorted()).toEqual([...plan.selected]);
  });

  test("a changed path or slice in one artifact fails a byte comparison", () => {
    const original = plans.get("affected")!;
    const plan = parsePlan(original);
    const movedSlice = canonicalPlan({
      ...plan,
      slices: { linux: [plan.slices!.linux.flat()], windows: plan.slices!.windows },
    });
    const otherPath = original.replace("tests/core/b.test.ts", "tests/core/B.test.ts");
    for (const variant of [movedSlice, otherPath]) {
      expect(Buffer.compare(Buffer.from(variant), Buffer.from(original))).not.toBe(0);
    }
    expect(Buffer.compare(Buffer.from(canonicalPlan(plan)), Buffer.from(original))).toBe(0);
  });

  test("written artifacts read back byte for byte", () => {
    const dir = process.env["O2B_SELECTION_PLAN_DIR"];
    if (dir === undefined || dir === "") return;
    for (const [mode, bytes] of plans)
      expect(readFileSync(join(dir, `${mode}.json`), "utf8")).toBe(bytes);
  });
});

const map = (files: Record<string, number>): string =>
  `${JSON.stringify({ version: 1, files }, null, 2)}\n`;

describe("an affected plan is cut by the staged weights of each platform", () => {
  const AFFECTED = ["t1", "t2", "t3", "t4", "t5", "t6"].map((n) => `tests/cut/${n}.test.ts`);
  const FRESH = "tests/cut/fresh.test.ts";
  const OTHER = "tests/cut/untouched.test.ts";
  const linuxBase = {
    [AFFECTED[0]!]: 100,
    [AFFECTED[1]!]: 90,
    [AFFECTED[2]!]: 80,
    [AFFECTED[3]!]: 70,
    [AFFECTED[4]!]: 60,
    [AFFECTED[5]!]: 50,
    [OTHER]: 450,
  };
  const windowsBase = Object.fromEntries([...AFFECTED.map((p) => [p, 10]), [OTHER, 60]]);
  let repo: FixtureRepo;
  let plan: Plan;
  let inventory: string[];

  beforeAll(() => {
    const files: Record<string, string> = {
      "src/core/cut.ts": "export const cut = 1;\n",
      [OTHER]: testFile(),
      [FRESH]: testFile("../../src/core/cut.ts"),
      ".github/linux-test-timings.json": map(linuxBase),
      ".github/windows-test-timings.json": map(windowsBase),
      // Run 5 makes the lightest Linux file the heaviest; run 12 then the heaviest light.
      ".github/test-timings/linux/12.json": map({ [AFFECTED[0]!]: 1 }),
      ".github/test-timings/linux/5.json": map({ [AFFECTED[5]!]: 1000 }),
      ".github/test-timings/windows/3.json": map({ [AFFECTED[1]!]: 500, [AFFECTED[2]!]: 300 }),
    };
    for (const path of AFFECTED) files[path] = testFile("../../src/core/cut.ts");
    repo = fixtureRepo(mint("o2b-staged-cut-"), files);
    repo.commit({ "src/core/cut.ts": "export const cut = 2;\n" });
    plan = repo.plan().plan;
    inventory = [...AFFECTED, FRESH, OTHER, "tests/setup.ts"]
      .filter((path) => path.endsWith(".test.ts"))
      .toSorted();
  });

  test("the import graph selects the subset and every selected file lands in one slice", () => {
    expect(plan.mode).toBe("affected");
    expect(plan.selected).toEqual([...AFFECTED, FRESH].toSorted());
    for (const platform of ["linux", "windows"] as const)
      expect(plan.slices![platform].flat().toSorted()).toEqual([...plan.selected]);
  });

  test("the selector consumes the same bytes a shard stages before its run", () => {
    const out = join(mint("o2b-staged-shard-"), "staged.json");
    for (const platform of ["linux", "windows"] as const) {
      const shard = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "../../scripts/test-timings.ts"),
          "stage",
          "--root",
          repo.root,
          "--platform",
          platform,
          "--out",
          out,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(shard.exitCode).toBe(0);
      const bytes = readFileSync(out, "utf8");
      expect(bytes).toBe(stageTimings(repo.root, platform));
      expect(plan.slices![platform]).toEqual(
        assignSlices(platform, plan.selected, weights(inventory, bytes)),
      );
    }
  });

  test("a cut by the starting map alone or by the other platform's map differs", () => {
    const linux = stageTimings(repo.root, "linux");
    const windows = stageTimings(repo.root, "windows");
    const cut = (platform: "linux" | "windows", text: string) =>
      assignSlices(platform, plan.selected, weights(inventory, text));
    expect(plan.slices!.linux).not.toEqual(cut("linux", map(linuxBase)));
    expect(plan.slices!.windows).not.toEqual(cut("windows", map(windowsBase)));
    expect(plan.slices!.linux).not.toEqual(cut("linux", windows));
    expect(plan.slices!.windows).not.toEqual(cut("windows", linux));
  });

  test("a test with no weight keeps the fallback and still runs", () => {
    expect(JSON.parse(stageTimings(repo.root, "linux")).files[FRESH]).toBeUndefined();
    expect(plan.slices!.linux.flat()).toContain(FRESH);
    expect(plan.slices!.windows.flat()).toContain(FRESH);
  });
});

describe("staging is needed only to cut slices", () => {
  const BROKEN = `${JSON.stringify({ version: 1, files: { "src/core/a.ts": 1 } })}\n`;

  test("a document range needs no timing input, an affected one stops on an invalid map", () => {
    const repo = fixtureRepo(mint("o2b-staged-broken-"), {
      "src/core/a.ts": "export const a = 1;\n",
      "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
      "tests/core/b.test.ts": testFile(),
      ".github/windows-test-timings.json": BROKEN,
      "docs/guide.md": "# Guide\n",
    });
    const docs = repo.commit({ "docs/guide.md": "# Guide, revised\n" });
    expect(repo.plan({ base: repo.base }).plan.mode).toBe("none");
    expect(repo.plan({ base: repo.base, forced: ["label"] }).plan.mode).toBe("full");
    repo.commit({ "src/core/a.ts": "export const a = 2;\n" });
    expect(() => repo.plan({ base: docs })).toThrow(".github/windows-test-timings.json");
  });
});
