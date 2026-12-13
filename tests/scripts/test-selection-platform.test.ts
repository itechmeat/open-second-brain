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
import { canonicalPlan, parsePlan } from "../../scripts/test-selection/plan.ts";
import { BASE_FILES, testFile } from "../helpers/selection-fixture.ts";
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
  ".github/linux-test-timings.json": `${JSON.stringify({ version: 1, files: { "tests/core/a.test.ts": 900, "tests\\\\core\\\\b.test.ts": 15 } })}\n`,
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
