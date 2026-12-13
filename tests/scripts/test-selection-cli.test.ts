/**
 * Task 1.5 of the affected-tests change: `scripts/test-selection.ts
 * select` reads a real git range through NUL records on a clean checkout
 * of exactly the head, and refuses to reduce work on any input it cannot
 * establish.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { InputError, parseNameStatus, pathProblem } from "../../scripts/test-selection/inputs.ts";
import { parsePlan, type Plan } from "../../scripts/test-selection/plan.ts";
import { fixtureRepo, type FixtureRepo, testFile } from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);

const mint = tempDirs();
const CLI = join(import.meta.dir, "..", "..", "scripts", "test-selection.ts");
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A source module and test under names with a space and composed letters beyond ASCII. */
const ACCENTED = "src/core/résumé du jour.ts";
const ACCENTED_TEST = "tests/core/résumé du jour.test.ts";

const TREE: Record<string, string> = {
  "src/core/a.ts": "export const a = 1;\n",
  [ACCENTED]: "export const r = 1;\n",
  "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
  [ACCENTED_TEST]: testFile(`../../src/core/résumé du jour.ts`),
  "tests/core/other.test.ts": testFile(),
  "docs/guide.md": "# Guide\n",
};

function select(
  root: string,
  base: string,
  head: string,
  extra: string[] = [],
): { code: number; plan: Plan | null; stderr: string } {
  const out = join(mint("o2b-cli-out-"), "plan.json");
  const proc = Bun.spawnSync(
    [process.execPath, CLI, "select", "--base", base, "--head", head, "--out", out, ...extra],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  );
  let plan: Plan | null = null;
  if (proc.exitCode === 0) plan = parsePlan(readFileSync(out, "utf8"));
  return { code: proc.exitCode ?? 1, plan, stderr: proc.stderr.toString() };
}

let repo: FixtureRepo;

beforeAll(() => {
  repo = fixtureRepo(mint("o2b-cli-"), TREE);
});

describe("a valid range", () => {
  test("a clean checkout of the exact head gives a canonical plan", () => {
    const base = repo.head();
    const head = repo.commit({ "src/core/a.ts": "export const a = 2;\n" });
    const { code, plan } = select(repo.root, base, head);
    expect(code).toBe(0);
    expect(plan?.mode).toBe("affected");
    expect(plan?.range).toEqual({ base, head });
    expect(plan?.selected).toEqual(["tests/core/a.test.ts"]);
  });

  test("a push range covers every commit of the push, not only the last", () => {
    const base = repo.head();
    repo.commit({ "src/core/a.ts": "export const a = 3;\n" });
    const head = repo.commit({ "docs/guide.md": "# Guide, later\n" });
    const { plan } = select(repo.root, base, head);
    expect(plan?.mode).toBe("affected");
    expect(plan?.selected).toEqual(["tests/core/a.test.ts"]);
  });

  test("a merge is compared with its first parent", () => {
    const main = repo.head();
    repo.git(["checkout", "-q", "-b", "topic"]);
    repo.commit({ [ACCENTED]: "export const r = 2;\n" });
    repo.git(["checkout", "-q", "main"]);
    repo.commit({ "docs/guide.md": "# Guide, on main\n" });
    repo.git([
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "merge",
      "-q",
      "--no-ff",
      "-m",
      "merge",
      "topic",
    ]);
    const merge = repo.head();
    const firstParent = repo.git(["rev-parse", "HEAD^1"]).trim();
    expect(firstParent).not.toBe(main);
    const { plan } = select(repo.root, firstParent, merge);
    expect(plan?.selected).toEqual([ACCENTED_TEST]);
  });

  test("a rename arrives as D plus A, and spaces and accents survive the records", () => {
    const base = repo.head();
    repo.git(["mv", "docs/guide.md", "docs/guide moved été.md"]);
    repo.git([
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-q",
      "-m",
      "move",
    ]);
    const { plan } = select(repo.root, base, repo.head());
    expect(plan?.mode).toBe("none");
    const records = parseNameStatus(
      encode(`D\u0000docs/guide.md\u0000A\u0000docs/guide moved été.md\u0000`),
    );
    expect(records).toEqual([
      { status: "D", path: "docs/guide.md" },
      { status: "A", path: "docs/guide moved été.md" },
    ]);
  });
});

describe("ranges that cannot give a subset", () => {
  test.each([
    ["a zero base", () => "0".repeat(40)],
    ["an unavailable base", () => "1234567890abcdef1234567890abcdef12345678"],
    ["an abbreviated base", () => repo.base.slice(0, 12)],
  ])("%s exits nonzero", (_name, base) => {
    const { code, plan } = select(repo.root, base(), repo.head());
    expect(code).not.toBe(0);
    expect(plan).toBeNull();
  });

  test("an empty range exits nonzero", () => {
    const head = repo.head();
    expect(select(repo.root, head, head).code).not.toBe(0);
  });

  test("a wrong head exits nonzero", () => {
    expect(select(repo.root, repo.base, repo.base).code).not.toBe(0);
  });

  test("a dirty checkout exits nonzero, and so does a staged change", () => {
    const base = repo.base;
    const head = repo.head();
    writeFileSync(join(repo.root, "untracked.txt"), "x\n");
    expect(select(repo.root, base, head).code).not.toBe(0);
    rmSync(join(repo.root, "untracked.txt"));
    writeFileSync(join(repo.root, "src", "core", "a.ts"), "export const a = 9;\n");
    repo.git(["add", "src/core/a.ts"]);
    expect(select(repo.root, base, head).code).not.toBe(0);
    repo.git(["reset", "-q", "--hard", head]);
  });

  test("shallow history without the base exits nonzero", () => {
    const clone = mint("o2b-cli-shallow-");
    Bun.spawnSync([
      "git",
      "clone",
      "-q",
      "--depth",
      "1",
      `file://${repo.root.replaceAll("\\", "/")}`,
      clone,
    ]);
    const head = repo.head();
    const { code, stderr } = select(clone, repo.base, head);
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/missing-base|shallow/);
  });

  test("a stray runner name and an ignored discovered test file exit nonzero", () => {
    const base = repo.head();
    const head = repo.commit({ "src/core/a.spec.ts": "export {};\n" });
    expect(select(repo.root, base, head).code).not.toBe(0);
    repo.commit({ "src/core/a.spec.ts": null, ".gitignore": "coverage/\n" });
    writeFileSync(join(repo.root, ".gitignore"), "coverage/\n");
    mkdirSync(join(repo.root, "coverage"), { recursive: true });
    writeFileSync(join(repo.root, "coverage", "x.test.ts"), testFile());
    const clean = repo.head();
    expect(select(repo.root, base, clean).code).not.toBe(0);
    rmSync(join(repo.root, "coverage"), { recursive: true, force: true });
  });

  test.skipIf(process.platform === "win32")(
    "a symbolic link among the graph inputs exits nonzero",
    () => {
      const base = repo.head();
      symlinkSync("a.test.ts", join(repo.root, "tests", "core", "link.test.ts"));
      repo.git(["add", "-A"]);
      repo.git([
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-q",
        "-m",
        "link",
      ]);
      expect(select(repo.root, base, repo.head()).code).not.toBe(0);
      repo.commit({ "tests/core/link.test.ts": null });
    },
  );

  test.skipIf(process.platform !== "linux")(
    "two paths that differ only by letter case exit nonzero",
    () => {
      const base = repo.head();
      repo.commit({ "tests/core/Other.test.ts": testFile() });
      expect(select(repo.root, base, repo.head()).code).not.toBe(0);
      repo.commit({ "tests/core/Other.test.ts": null });
    },
  );
});

describe("records and paths", () => {
  test.each([
    ["empty input", ""],
    ["a trailing fragment", "M\u0000src/a.ts"],
    ["a status without a path", "M\u0000"],
    ["an unknown status", "R100\u0000src/a.ts\u0000"],
    ["a copy status", "C\u0000src/a.ts\u0000"],
    ["a duplicate path", "M\u0000src/a.ts\u0000M\u0000src/a.ts\u0000"],
    ["a tab in a path", "M\u0000src/a\tb.ts\u0000"],
    ["a newline in a path", "M\u0000src/a\nb.ts\u0000"],
    ["a traversal", "M\u0000src/../a.ts\u0000"],
    ["an absolute path", "M\u0000/etc/a.ts\u0000"],
    ["a backslash", "M\u0000src\\a.ts\u0000"],
    ["a reserved device name", "M\u0000src/con.ts\u0000"],
  ])("%s is malformed", (_name, text) => {
    expect(() => parseNameStatus(encode(text))).toThrow(InputError);
  });

  test("invalid UTF-8 is malformed", () => {
    expect(() => parseNameStatus(new Uint8Array([0x4d, 0, 0xff, 0xfe, 0]))).toThrow(InputError);
  });

  test("a decomposed name cannot round-trip on both platforms", () => {
    expect(pathProblem("docs/été.md")).not.toBeNull();
    expect(pathProblem("docs/été.md")).toBeNull();
  });
});
