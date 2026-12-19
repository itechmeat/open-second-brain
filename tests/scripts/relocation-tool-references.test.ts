/**
 * Reference forms that name a moved path relative to the file or to the
 * `src/` root: a relative string literal, a URL literal, a `join` over a
 * relative literal, and `posix.join` or `join` relative to `src/`.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import type { DirectPlan } from "../../scripts/relocation/types.ts";
import { relocationFixtures, readTree, snapshotTree } from "../helpers/relocation-tree.ts";

const { tree, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";
const PROBE = "tests/core/brain/probe.test.ts";

const FORMS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "a relative string literal",
    `export const p = "../../../src/core/old/a.ts";\n`,
    `export const p = "../../../src/core/new/a.ts";\n`,
  ],
  [
    "a URL literal",
    `export const u = new URL("../../../src/core/old/a.ts", import.meta.url);\n`,
    `export const u = new URL("../../../src/core/new/a.ts", import.meta.url);\n`,
  ],
  [
    "a join over a relative literal",
    `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../../../src/core/old/a.ts");\n`,
    `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../../../src/core/new/a.ts");\n`,
  ],
  [
    "a posix.join relative to src",
    `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "a.ts");\n`,
    `import { posix } from "node:path";\nexport const p = posix.join("core", "new", "a.ts");\n`,
  ],
  [
    "a join behind a src root",
    `import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "..", "src");\nexport const p = join(SRC, "core", "old", "a.ts");\n`,
    `import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "..", "src");\nexport const p = join(SRC, "core", "new", "a.ts");\n`,
  ],
];

function plan(manual: boolean): DirectPlan {
  return {
    moves: [{ from: A, to: A_NEW }],
    resources: [],
    located: [],
    manual: manual ? [{ file: PROBE, reason: "names the moved path relative to itself" }] : [],
  };
}

function runDirect(
  root: string,
  value: DirectPlan,
  extra: ReadonlyArray<string> = [],
): ReturnType<typeof relocate> {
  return relocate(["direct", "--plan", planFile(value), "--root", root, ...extra], root);
}

function git(root: string, args: ReadonlyArray<string>): void {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      HOME: root,
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    },
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
}

function repo(files: Record<string, string>): string {
  const root = tree({ ...files, "package.json": "{}\n" });
  git(root, ["init", "-q"]);
  git(root, ["config", "core.autocrlf", "false"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "base"]);
  return root;
}

function write(root: string, path: string, text: string): void {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
}

describe("direct refuses relative old paths it cannot rewrite", () => {
  test.each(FORMS)("%s without a manual entry", (_, old) => {
    const root = tree({ [A]: BODY, [PROBE]: old });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((entry) => entry.code)).toContain("unresolved-reference");
    expect(result.report.refusals[0]?.detail).toContain(PROBE);
    expect(snapshotTree(root)).toEqual(before);
  });

  test.each(FORMS)("%s with a manual entry lets the run proceed", (_, old) => {
    const root = tree({ [A]: BODY, [PROBE]: old });
    const result = runDirect(root, plan(true));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, PROBE)).toBe(old);
  });

  test("a relative path to a file outside the plan is no finding", () => {
    const root = tree({
      [A]: BODY,
      "docs/guide.md": "# Guide\n",
      [PROBE]: `export const p = "../../../docs/guide.md";\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("an array joined with an empty separator is no assembled path", () => {
    const INDEX = "src/core/old/index.ts";
    const DECK = "tests/core/brain/deck.test.ts";
    const value: DirectPlan = {
      moves: [{ from: INDEX, to: "src/core/new/index.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      [INDEX]: BODY,
      "src/core/old/cards.ts": `export const text = ["a", "b"].join("");\n`,
      [PROBE]: `export const text = ["a", "b"].join("");\n`,
      [DECK]: `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "index.ts");\n`,
    });
    const result = runDirect(root, value);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toHaveLength(1);
    expect(result.report.refusals[0]?.detail).toContain(`${DECK} assembles ${INDEX} from segments`);
  });

  test("a join that climbs from a non-literal base with a parent segment", () => {
    const SUB = "src/core/old/sub/p.ts";
    const root = tree({
      [A]: BODY,
      [SUB]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "..", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SUB,
        code: "unresolved-reference",
        detail: `${SUB} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join from the directory of a file outside src names no path under src", () => {
    const root = tree({
      [A]: BODY,
      [PROBE]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "core", "old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a join whose run starts at a ./ segment names the file beside it", () => {
    const NEAR = "src/core/p.ts";
    const root = tree({
      [A]: BODY,
      [NEAR]: `import { dirname, join } from "node:path";\nconst here = dirname(import.meta.path);\nexport const p = join(here, "./old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: NEAR,
        code: "unresolved-reference",
        detail: `${NEAR} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a directory reached through a parent segment is no assembled file", () => {
    const SUB = "src/core/old/sub/p.ts";
    const beside: DirectPlan = {
      moves: [
        { from: "src/core/old/doctor.ts", to: "src/core/new/doctor.ts" },
        { from: "src/core/old/doctor/x.ts", to: "src/core/new/doctor/x.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      "src/core/old/doctor.ts": BODY,
      "src/core/old/doctor/x.ts": BODY,
      [SUB]: `import { join } from "node:path";\nexport const d = join(import.meta.dir, "..", "doctor");\n`,
    });
    const result = runDirect(root, beside);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});

describe("verify reports a stale relative form until it is rewritten", () => {
  test.each(FORMS)("%s", (_, old, fresh) => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [PROBE]: old,
    });
    const value = plan(true);
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: PROBE, code: "stale" }),
    );
    expect(stale.exitCode).toBe(1);
    write(root, PROBE, fresh);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("an array joined with an empty separator beside a moved index", () => {
    const INDEX = "src/core/old/index.ts";
    const CARDS = "src/core/old/cards.ts";
    const root = repo({
      [INDEX]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [CARDS]: `export const text = ["a", "b"].join("");\n`,
      [PROBE]: `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "index.ts");\n`,
    });
    const value: DirectPlan = {
      moves: [{ from: INDEX, to: "src/core/new/index.ts" }],
      resources: [],
      located: [],
      manual: [{ file: PROBE, reason: "names the moved path relative to src" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals.map((entry) => entry.from)).toEqual([PROBE]);
    expect(stale.report.refusals[0]?.code).toBe("stale");
    expect(stale.exitCode).toBe(1);
  });

  test("a join that climbs from a non-literal base with a parent segment", () => {
    const SUB = "src/core/old/sub/p.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SUB]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "..", "a.ts");\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: SUB, reason: "names the moved path through a parent segment" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: SUB,
      code: "stale",
      detail: `${SUB} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  test("a join from the directory of a file outside src is no stale name", () => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [PROBE]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "core", "old", "a.ts");\n`,
    });
    const file = planFile(plan(false));
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("a directory reached through a parent segment is no stale name", () => {
    const SUB = "src/core/old/sub/p.ts";
    const beside: DirectPlan = {
      moves: [
        { from: "src/core/old/doctor.ts", to: "src/core/new/doctor.ts" },
        { from: "src/core/old/doctor/x.ts", to: "src/core/new/doctor/x.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      "src/core/old/doctor.ts": BODY,
      "src/core/old/doctor/x.ts": BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SUB]: `import { join } from "node:path";\nexport const d = join(import.meta.dir, "..", "doctor");\n`,
    });
    const file = planFile(beside);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });
});
