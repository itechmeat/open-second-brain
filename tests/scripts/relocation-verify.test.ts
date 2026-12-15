/**
 * The equivalence proof (relocation-rules Decision 6) on synthetic git
 * repositories: one case per class, the negative controls failing with
 * their named finding, the directions comparison under each tree's own
 * catalogue, and the report as text and as JSON.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { formatReport, relocate } from "../../scripts/relocate.ts";
import { TreeFacts } from "../../scripts/relocation/classify.ts";
import { stagedRefusals } from "../../scripts/relocation/direct-stage.ts";
import { tokensEqual } from "../../scripts/relocation/verify-tokens.ts";
import type { DirectPlan } from "../../scripts/relocation/types.ts";
import { Workspace } from "../../scripts/relocation/workspace.ts";
import { relocationFixtures, readTree } from "../helpers/relocation-tree.ts";

const { tree, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";
const MOVES: DirectPlan = {
  moves: [{ from: A, to: A_NEW }],
  resources: [{ from: "src/core/old/data.txt", to: "src/core/new/data.txt" }],
  located: [],
  manual: [],
};

const MOVES_TO: ReadonlyMap<string, string> = new Map(
  [...MOVES.moves, ...MOVES.resources].map((move) => [move.from, move.to]),
);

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
  // The base tree verify writes with git checkout-index follows the
  // repository's configuration; Git for Windows sets core.autocrlf=true
  // system-wide, which would write CRLF where the fixture wrote LF.
  git(root, ["config", "core.autocrlf", "false"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "base"]);
  return root;
}

function direct(root: string, plan: DirectPlan = MOVES): void {
  const result = relocate(["direct", "--plan", planFile(plan), "--root", root], root);
  expect(result.exitCode).toBe(0);
}

function verify(
  root: string,
  plan: DirectPlan = MOVES,
  extra: ReadonlyArray<string> = [],
): ReturnType<typeof relocate> {
  return relocate(
    ["verify", "--plan", planFile(plan), "--base", "HEAD", "--root", root, ...extra],
    root,
  );
}

function write(root: string, path: string, text: string): void {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
}

function baseTree(): Record<string, string> {
  return {
    [A]: BODY,
    "src/core/old/data.txt": "payload\n",
    "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
    "docs/guide.md": `See ${A}.\n`,
    "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
  };
}

/** The text of a domain declaration of tier 1 with `exceptions`. */
function declarationWith(exceptions: ReadonlyArray<Record<string, string>>): string {
  return `${JSON.stringify({ layer: "domain", tier: 1, allow: [], exceptions }, null, 2)}\n`;
}

function codes(result: ReturnType<typeof relocate>): string[] {
  return result.report.refusals.map((refusal) => refusal.code);
}

function classCount(result: ReturnType<typeof relocate>, name: string): number {
  return result.report.classes?.find((entry) => entry.name === name)?.count ?? -1;
}

describe("verify accepts a direct relocation", () => {
  test("every class of a clean move, with its count", () => {
    const root = repo(baseTree());
    direct(root);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "moved")).toBe(1);
    expect(classCount(result, "importer")).toBe(1);
    expect(classCount(result, "resource")).toBe(1);
    expect(classCount(result, "reference")).toBe(1);
  });

  test("an old path the index still holds is removed, not edited", () => {
    const root = repo(baseTree());
    direct(root);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    const olds = [...MOVES_TO.keys()];
    expect(result.report.removed).toEqual(expect.arrayContaining(olds));
    expect(result.report.edited.filter((entry) => olds.includes(entry.path))).toEqual([]);
  });

  test("a re-wrapped import is still an importer", () => {
    const root = repo(baseTree());
    direct(root);
    write(
      root,
      "src/cli/u.ts",
      `import {\n  x,\n} from "../core/new/a.ts";\nexport const u = x;\n`,
    );
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "importer")).toBe(1);
  });

  test("a rewritten path that the formatter wraps with trailing commas is still an importer", () => {
    const root = repo({
      ...baseTree(),
      "tests/m.test.ts": `mock.module("../src/core/old/a.ts", () => ({}));\nexport const list = ["${A}", "b"];\n`,
    });
    direct(root);
    write(
      root,
      "tests/m.test.ts",
      `mock.module(\n  "../src/core/new/a.ts",\n  () => ({}),\n);\nexport const list = [\n  "${A_NEW}",\n  "b",\n];\n`,
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a registry re-sorted by the move is accepted", () => {
    const root = repo({
      ...baseTree(),
      "docs/registry.txt": `src/core/nz.ts\n${A}\n`,
    });
    direct(root);
    write(root, "docs/registry.txt", `${A_NEW}\nsrc/core/nz.ts\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "registry")).toBe(1);
  });

  test("a Codex mirror is held to its regenerated source", () => {
    const security = `See ${A}.\n`;
    const root = repo({
      ...baseTree(),
      "SECURITY.md": security,
      "plugins/codex/SECURITY.md": security,
    });
    const directed = relocate(["direct", "--plan", planFile(MOVES), "--root", root], root);
    expect(directed.exitCode).toBe(0);
    expect(directed.report.followUp).toContain("bun run sync-plugin-mirrors");
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toEqual([
      expect.objectContaining({ from: "plugins/codex/SECURITY.md", code: "reference" }),
    ]);
    write(root, "plugins/codex/SECURITY.md", readFileSync(join(root, "SECURITY.md"), "utf8"));
    const synced = verify(root);
    expect(synced.report.refusals).toEqual([]);
    expect(synced.exitCode).toBe(0);
  });

  test("a moved entry file stays the same load point", () => {
    const main = "src/cli/main.ts";
    const app = "src/cli/app.ts";
    const plan: DirectPlan = {
      moves: [{ from: main, to: app }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      ...baseTree(),
      [main]: `import { u } from "./u.ts";\nexport const m = u;\n`,
    });
    direct(root, plan);
    const result = verify(root, plan);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("the report does not count its own file", () => {
    const root = repo(baseTree());
    direct(root);
    const reportPath = join(root, "openspec/changes/demo/equivalence.json");
    const first = verify(root, MOVES, ["--report", reportPath]);
    expect(first.exitCode).toBe(0);
    const firstText = readFileSync(reportPath, "utf8");
    const second = verify(root, MOVES, ["--report", reportPath]);
    expect(second.exitCode).toBe(0);
    expect(readFileSync(reportPath, "utf8")).toBe(firstText);
    expect(classCount(second, "change")).toBe(1);
  });

  test("a report outside the change folder is no unexplained file on a second run", () => {
    const root = repo(baseTree());
    direct(root);
    const reportPath = join(root, "equivalence.json");
    expect(verify(root, MOVES, ["--report", reportPath]).exitCode).toBe(0);
    const second = verify(root, MOVES, ["--report", reportPath]);
    expect(second.report.refusals).toEqual([]);
    expect(second.exitCode).toBe(0);
  });

  test("only the change that holds the plan, and its archive, is the change class", () => {
    const other = "openspec/changes/other/proposal.md";
    const archived = "openspec/changes/archive/2026-01-01-other/tasks.md";
    const root = repo({ ...baseTree(), [other]: "# Other\n", [archived]: "- [x] done\n" });
    direct(root);
    const plan = "openspec/changes/wave/plan.json";
    write(root, plan, `${JSON.stringify(MOVES)}\n`);
    write(root, "openspec/changes/archive/2026-01-02-wave/notes.md", "# Wave\n");
    const run = (): ReturnType<typeof relocate> =>
      relocate(["verify", "--plan", join(root, plan), "--base", "HEAD", "--root", root], root);
    const clean = run();
    expect(clean.report.refusals).toEqual([]);
    expect(classCount(clean, "change")).toBe(1);
    rmSync(join(root, other));
    write(root, archived, "- [ ] undone\n");
    const touched = run();
    expect(touched.exitCode).toBe(1);
    expect(touched.report.refusals).toEqual([
      expect.objectContaining({ from: archived, code: "unexplained" }),
      expect.objectContaining({ from: other, code: "unexplained" }),
    ]);
  });

  test("the report as text and as JSON", () => {
    const root = repo(baseTree());
    direct(root);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(formatReport(result.report)).toContain("class moved 1");
    const roundTripped = JSON.parse(JSON.stringify(result.report)) as typeof result.report;
    expect(roundTripped.classes).toEqual(result.report.classes);
  });
});

describe("verify negative controls", () => {
  test("a moved file with one added statement", () => {
    const root = repo(baseTree());
    direct(root);
    write(root, A_NEW, `${BODY}export const extra = 2;\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("moved");
  });

  test("an importer that loses an unrelated line", () => {
    const root = repo(baseTree());
    direct(root);
    write(root, "src/cli/u.ts", `import { x } from "../core/new/a.ts";\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("importer");
  });

  test("a lazy import made static", () => {
    const root = repo({
      ...baseTree(),
      "src/cli/lazy.ts": `export const load = () => import("../core/old/a.ts");\n`,
    });
    direct(root);
    write(
      root,
      "src/cli/lazy.ts",
      `import { x } from "../core/new/a.ts";\nexport const load = x;\n`,
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("graph");
    const details = result.report.refusals.map((refusal) => refusal.detail).join("\n");
    expect(details).toContain("edge");
    expect(details).toContain("load point");
  });

  test("a type-only import made a value import", () => {
    const root = repo({
      ...baseTree(),
      "src/cli/typed.ts": `import type { x } from "../core/old/a.ts";\nexport type T = typeof x;\n`,
    });
    direct(root);
    write(
      root,
      "src/cli/typed.ts",
      `import { x } from "../core/new/a.ts";\nexport type T = typeof x;\n`,
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("graph");
  });

  test("a stale mock path", () => {
    const root = repo({
      ...baseTree(),
      "tests/m.test.ts": `mock.module("../src/core/old/a.ts", () => ({}));\n`,
    });
    direct(root);
    write(root, "tests/m.test.ts", `mock.module("../src/core/old/a.ts", () => ({}));\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("stale");
  });

  test("a stale relative path held in a constant a mock receives as a parameter", () => {
    const helper = `function swap(path: string): void {\n  mock.module(path, () => ({}));\n}\n`;
    const root = repo({ ...baseTree(), "tests/m.test.ts": `${helper}swap(TARGET);\n` });
    direct(root);
    write(root, "tests/m.test.ts", `const TARGET = "../src/core/old/a";\n${helper}swap(TARGET);\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("stale");
  });

  test("a stale old path spelled from the current directory or under src", () => {
    for (const stale of [
      `export const p = "./${A}";\n`,
      `const src = (rel: string) => rel;\nexport const p = src("core/old/a.ts");\n`,
    ]) {
      const root = repo({ ...baseTree(), "tests/s.test.ts": "export const p = 1;\n" });
      direct(root);
      write(root, "tests/s.test.ts", stale);
      const result = verify(root);
      expect(result.exitCode).toBe(1);
      expect(result.report.refusals).toContainEqual(
        expect.objectContaining({ from: "tests/s.test.ts", code: "stale" }),
      );
    }
  });

  test.each([
    ["a source lookup restored to the old path is stale", `export const p = "${A}";\n`, 1],
    [
      "an old path a source comment names is no finding",
      `// Read from ${A}.\nexport const p = 1;\n`,
      0,
    ],
  ])("%s", (_, text, exitCode) => {
    const root = repo({ ...baseTree(), "src/cli/lookup.ts": text });
    direct(root);
    write(root, "src/cli/lookup.ts", text);
    const result = verify(root);
    expect(result.exitCode).toBe(exitCode);
    const stale = { from: "src/cli/lookup.ts", code: "stale" };
    if (exitCode === 1)
      expect(result.report.refusals).toContainEqual(expect.objectContaining(stale));
    else expect(result.report.refusals).toEqual([]);
  });

  test("a hook that still requires the old path", () => {
    const hook = "hooks/h.ts";
    const required = `export const h = require("../src/core/old/a.ts");\n`;
    const root = repo({ ...baseTree(), [hook]: required });
    direct(root);
    write(root, hook, required);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: hook, code: "stale" }),
    );
  });

  const INDEX = "src/core/old/a/index.ts";
  const INDEX_PLAN: DirectPlan = {
    moves: [{ from: INDEX, to: "src/core/new/a/index.ts" }],
    resources: [],
    located: [],
    manual: [],
  };
  test.each([
    ["only the directory index beside the loaded file moves", INDEX_PLAN, 0],
    ["the loaded file moves and the directory index stays", MOVES, 1],
  ])("an extensionless require when %s", (_, plan, exitCode) => {
    const hook = "hooks/h.ts";
    const required = `export const h = require("../src/core/old/a");\n`;
    const root = repo({ ...baseTree(), [INDEX]: BODY, [hook]: required });
    direct(root, plan);
    write(root, hook, required);
    const result = verify(root, plan);
    const stale = result.report.refusals.filter((refusal) => refusal.code === "stale");
    expect(stale.map((refusal) => refusal.from)).toEqual(exitCode === 0 ? [] : [hook]);
    expect(result.exitCode).toBe(exitCode);
  });

  test.each([
    [
      "kept on the file it loads is no finding",
      `mock.module("../src/core/old/a", () => ({}));\n`,
      0,
    ],
    [
      "moved to the index beside that file is a finding",
      `mock.module("../src/core/new/a", () => ({}));\n`,
      1,
    ],
  ])("an extensionless mock beside a moved directory index %s", (_, mocked, exitCode) => {
    const root = repo({
      ...baseTree(),
      [INDEX]: BODY,
      "tests/m.test.ts": `mock.module("../src/core/old/a", () => ({}));\n`,
    });
    direct(root, INDEX_PLAN);
    write(root, "tests/m.test.ts", mocked);
    const result = verify(root, INDEX_PLAN);
    expect(result.report.refusals.map((refusal) => refusal.from)).toEqual(
      exitCode === 0 ? [] : ["tests/m.test.ts"],
    );
    expect(result.exitCode).toBe(exitCode);
  });

  test("a file left at the old path of a move or of a resource", () => {
    for (const [path, code] of [
      [A, "moved"],
      ["src/core/old/data.txt", "resource"],
    ] as const) {
      const root = repo(baseTree());
      direct(root);
      write(root, path, readFileSync(join(root, ...MOVES_TO.get(path)!.split("/")), "utf8"));
      const result = verify(root);
      expect(result.exitCode).toBe(1);
      expect(codes(result)).toContain(code);
    }
  });

  test("a destination of a move or of a resource that the base already held", () => {
    for (const [from, code] of [
      [A, "moved"],
      ["src/core/old/data.txt", "resource"],
    ] as const) {
      const to = MOVES_TO.get(from)!;
      const root = repo({ ...baseTree(), [to]: "unrelated\n" });
      for (const [source, target] of MOVES_TO) {
        write(root, target, readFileSync(join(root, ...source.split("/")), "utf8"));
        rmSync(join(root, ...source.split("/")));
      }
      write(root, "src/cli/u.ts", `import { x } from "../core/new/a.ts";\nexport const u = x;\n`);
      write(root, "docs/guide.md", `See ${A_NEW}.\n`);
      const result = verify(root);
      expect(result.exitCode).toBe(1);
      expect(result.report.refusals).toContainEqual(expect.objectContaining({ from: to, code }));
    }
  });

  test.each([
    ["a document", "docs/guide.md", `See ${A}.\n`],
    [
      "a fault patch",
      "verification/pulse/faults/x.patch",
      `--- a/${A}\n+++ b/${A}\n@@ -1 +1 @@\n-old\n+new\n`,
    ],
  ])("a reference restored to its base bytes: %s", (_, path, text) => {
    const root = repo({ ...baseTree(), [path]: text });
    direct(root);
    write(root, path, text);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: path, code: "reference" }),
    );
  });

  test("a packaged resource that disappears", () => {
    const root = repo(baseTree());
    direct(root);
    write(root, "src/core/new/data.txt", "tampered\n");
    const changed = verify(root);
    expect(changed.exitCode).toBe(1);
    expect(codes(changed)).toContain("resource");
    rmSync(join(root, "src/core/new/data.txt"));
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("resource");
  });

  // A link needs a privilege Windows does not grant by default.
  test.skipIf(process.platform === "win32").each([
    ["a moved file replaced by a link to an ignored copy", A_NEW, "local/a.ts", "moved"],
    [
      "a resource replaced by a link to an ignored copy",
      "src/core/new/data.txt",
      "local/data.txt",
      "resource",
    ],
    [
      "a dangling link left at the old path of a resource",
      "src/core/old/data.txt",
      "local/none.txt",
      "resource",
    ],
  ])("%s", (_, path, target, code) => {
    const root = repo({ ...baseTree(), ".gitignore": "local/\n" });
    direct(root);
    const at = join(root, ...path.split("/"));
    if (existsSync(at)) {
      write(root, target, readFileSync(at, "utf8"));
      rmSync(at);
    }
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(join(root, ...target.split("/")), at);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(expect.objectContaining({ from: path, code }));
  });

  test("a registry that lost a line", () => {
    const root = repo({
      ...baseTree(),
      "docs/registry.txt": `${A}\nsrc/core/zzz.ts\n`,
    });
    direct(root);
    write(root, "docs/registry.txt", `${A_NEW}\n`);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("registry");
  });

  test("a report that would overwrite the plan file", () => {
    const root = repo(baseTree());
    direct(root);
    const plan = planFile(MOVES);
    const planText = readFileSync(plan, "utf8");
    const result = relocate(
      ["verify", "--plan", plan, "--base", "HEAD", "--root", root, "--report", plan],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(codes(result)).toContain("usage");
    expect(readFileSync(plan, "utf8")).toBe(planText);
  });

  test("a destination that git ignores", () => {
    const root = repo({ ...baseTree(), ".gitignore": "src/core/new/data.txt\n" });
    direct(root);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("resource");
  });

  test.each([
    [
      "a statement naming the moved path swapped with another",
      "src/cli/list.ts",
      `export const xs: string[] = [];\nxs.push("${A}");\nxs.push("other");\n`,
      `export const xs: string[] = [];\nxs.push("other");\nxs.push("${A_NEW}");\n`,
      "importer",
    ],
    [
      "a path list in code re-sorted by the move",
      "tests/list.test.ts",
      `export const paths = [\n  "src/core/nz.ts",\n  "${A}",\n];\n`,
      `export const paths = [\n  "${A_NEW}",\n  "src/core/nz.ts",\n];\n`,
      null,
    ],
    [
      "the arguments of a call sorted after the move",
      "scripts/copy.ts",
      `copyFileSync(\n  "${A}",\n  "src/core/b/y.ts",\n);\n`,
      `copyFileSync(\n  "src/core/b/y.ts",\n  "${A_NEW}",\n);\n`,
      "importer",
    ],
    [
      "an array argument of a call sorted after the move",
      "scripts/copy.ts",
      `execFileSync("cp", [\n  "${A}",\n  "src/core/b/y.ts",\n]);\n`,
      `execFileSync("cp", [\n  "src/core/b/y.ts",\n  "${A_NEW}",\n]);\n`,
      "importer",
    ],
    [
      "a path list held by an object property re-sorted by the move",
      "tests/list.test.ts",
      `export const table = {\n  paths: [\n    "src/core/nz.ts",\n    "${A}",\n  ],\n};\n`,
      `export const table = {\n  paths: [\n    "${A_NEW}",\n    "src/core/nz.ts",\n  ],\n};\n`,
      null,
    ],
    [
      "a frozen path list re-sorted by the move",
      "tests/list.test.ts",
      `const paths: ReadonlyArray<string> = Object.freeze([\n  "src/core/nz.ts",\n  "${A}",\n]);\n`,
      `const paths: ReadonlyArray<string> = Object.freeze([\n  "${A_NEW}",\n  "src/core/nz.ts",\n]);\n`,
      null,
    ],
    [
      "a path set re-sorted by the move",
      "tests/list.test.ts",
      `const paths: ReadonlySet<string> = new Set([\n  "src/core/nz.ts",\n  "${A}",\n]);\n`,
      `const paths: ReadonlySet<string> = new Set([\n  "${A_NEW}",\n  "src/core/nz.ts",\n]);\n`,
      null,
    ],
    [
      "an array argument of another call in an initializer sorted after the move",
      "scripts/copy.ts",
      `const out = run([\n  "${A}",\n  "src/core/b/y.ts",\n]);\n`,
      `const out = run([\n  "src/core/b/y.ts",\n  "${A_NEW}",\n]);\n`,
      "importer",
    ],
    [
      "a text registry permuted out of path order",
      "docs/registry.txt",
      `src/core/a0.ts\n${A}\nsrc/core/z.ts\n`,
      `src/core/a0.ts\nsrc/core/z.ts\n${A_NEW}\n`,
      "registry",
    ],
  ])("a reordering: %s", (_, path, base, head, code) => {
    const root = repo({ ...baseTree(), [path]: base });
    direct(root);
    write(root, path, head);
    const result = verify(root);
    expect(result.report.refusals).toEqual(
      code === null ? [] : [expect.objectContaining({ from: path, code })],
    );
    expect(result.exitCode).toBe(code === null ? 0 : 1);
  });

  test("two swapped statements that name no moved path", () => {
    const root = repo({
      ...baseTree(),
      "src/cli/list.ts": "export const xs: number[] = [];\nxs.push(1);\nxs.push(2);\n",
    });
    direct(root);
    write(root, "src/cli/list.ts", "export const xs: number[] = [];\nxs.push(2);\nxs.push(1);\n");
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("importer");
  });

  test("an unexplained file", () => {
    const root = repo(baseTree());
    direct(root);
    write(root, "notes.txt", "unrelated\n");
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("unexplained");
  });
});

describe("verify compares directions under each catalogue", () => {
  test("a file moved into a module outside a cycle makes that module a new member", () => {
    const row = (name: string) => ({
      name,
      layer: "domain",
      tier: 1,
      units: [name],
      groups: [],
      allow: [],
    });
    const catalogue = `${JSON.stringify({ modules: [row("core/aa"), row("core/cc"), row("core/bb")] })}\n`;
    const plan: DirectPlan = {
      moves: [{ from: "src/core/aa/x.ts", to: "src/core/cc/x.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      "docs/module-catalogue.json": catalogue,
      "src/core/aa/a.ts": `import { b } from "../bb/b.ts";\nexport const a = (): number => b();\n`,
      "src/core/bb/b.ts": `import { x } from "../aa/x.ts";\nexport const b = (): number => x();\n`,
      "src/core/aa/x.ts": `import { a } from "./a.ts";\nexport const x = (): number => a();\n`,
    });
    direct(root, plan);
    const result = verify(root, plan);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ code: "direction", detail: expect.stringContaining("core/cc") }),
    );
  });

  test("a file moved under a host root turns an import against the order", () => {
    const catalogue = `${JSON.stringify({
      modules: [
        { name: "core/dom", layer: "domain", tier: 1, units: ["core/dom"], groups: [], allow: [] },
        { name: "core/host", layer: "host", tier: 1, units: ["core/host"], groups: [], allow: [] },
      ],
    })}\n`;
    const plan: DirectPlan = {
      moves: [{ from: "src/core/dom/f.ts", to: "src/core/host/f.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      "docs/module-catalogue.json": catalogue,
      "src/core/dom/f.ts": BODY,
      "src/core/dom/d.ts": `import { x } from "./f.ts";\nexport const d = x;\n`,
      "src/core/host/h.ts": `import { d } from "../dom/d.ts";\nexport const h = d;\n`,
    });
    direct(root, plan);
    const result = verify(root, plan);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("direction");
  });
});

describe("verify classes for hand and generated files", () => {
  test("a manual file is classed and its diff printed whole", () => {
    const plan: DirectPlan = {
      ...MOVES,
      manual: [{ file: "tests/manual.test.ts", reason: "assembles its path from segments" }],
    };
    const root = repo({
      ...baseTree(),
      "tests/manual.test.ts": `import { join } from "node:path";\nexport const p = join("src", "core", "old", "a.ts");\n`,
    });
    direct(root, plan);
    write(
      root,
      "tests/manual.test.ts",
      `import { join } from "node:path";\nexport const p = join("src", "core", "new", "a.ts");\n`,
    );
    const result = verify(root, plan);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "manual")).toBe(1);
    expect(result.report.manualDiffs?.join("\n") ?? "").toContain("tests/manual.test.ts");
    expect(result.report.manualDiffs?.join("\n") ?? "").toContain(
      `-export const p = join("src", "core", "old", "a.ts");`,
    );
  });

  test("a moved file listed as manual is classed manual with its diff", () => {
    const plan: DirectPlan = {
      ...MOVES,
      located: [{ file: A, reads: ["src/core/old/data.txt"], adjusts: true }],
      manual: [{ file: A, reason: "adjusts its relative lookup" }],
    };
    const root = repo({ ...baseTree(), [A]: `export const LOOKUP = "./data.txt";\n` });
    direct(root, plan);
    write(root, A_NEW, `export const LOOKUP = "../new/data.txt";\n`);
    const result = verify(root, plan);
    expect(codes(result)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "manual")).toBe(1);
    expect(classCount(result, "moved")).toBe(0);
    expect(result.report.manualDiffs?.join("\n") ?? "").toContain(
      `+export const LOOKUP = "../new/data.txt";`,
    );
  });

  test("a regenerated record is classed without a finding", () => {
    const root = repo({ ...baseTree(), "boundaries/recorded.txt": "rule B1\n" });
    direct(root);
    write(root, "boundaries/recorded.txt", "rule B1\nrule L1\n");
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "record")).toBe(1);
  });

  test("the catalogue differs only in its movable fields", () => {
    const catalogue = (layer: string): string =>
      `${JSON.stringify({
        modules: [{ name: "core/old", layer, tier: 1, units: ["core/old"], groups: [], allow: [] }],
      })}\n`;
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": catalogue("domain") });
    direct(root);
    write(
      root,
      "docs/module-catalogue.json",
      `${JSON.stringify({
        modules: [
          {
            name: "core/old",
            layer: "domain",
            tier: 1,
            units: ["core/new"],
            groups: [],
            allow: [],
          },
        ],
      })}\n`,
    );
    const ok = verify(root);
    expect(ok.exitCode).toBe(0);
    expect(classCount(ok, "catalogue")).toBe(1);
    write(root, "docs/module-catalogue.json", catalogue("host"));
    const bad = verify(root);
    expect(bad.exitCode).toBe(1);
    expect(codes(bad)).toContain("catalogue");
  });

  test("a declaration differs only in exceptions", () => {
    const plan: DirectPlan = {
      moves: [{ from: "src/core/brain/shared-a.ts", to: "src/core/alpha/shared-a.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const catalogue = `${JSON.stringify({
      modules: [
        {
          name: "core/alpha",
          layer: "domain",
          tier: 1,
          units: ["core/alpha"],
          groups: ["core/brain/shared-a.ts"],
          allow: [],
        },
      ],
    })}\n`;
    const declaration = {
      layer: "domain",
      tier: 1,
      allow: [] as string[],
      exceptions: [
        { imports: "core/brain/shared-a.ts", until: "this file is claimed into this module" },
      ],
    };
    const root = repo({
      "docs/module-catalogue.json": catalogue,
      "src/core/alpha/module.json": `${JSON.stringify(declaration, null, 2)}\n`,
      "src/core/brain/shared-a.ts": BODY,
      "src/core/alpha/main.ts": `import { x } from "../brain/shared-a.ts";\nexport const m = x;\n`,
    });
    direct(root, plan);
    const result = verify(root, plan);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "declared")).toBe(1);
    expect(existsSync(join(root, "src/core/alpha/shared-a.ts"))).toBe(true);
    expect(readTree(root, "src/core/alpha/main.ts")).toContain("shared-a.ts");
    const tampered = {
      ...declaration,
      layer: "host",
      exceptions: declaration.exceptions,
    };
    write(root, "src/core/alpha/module.json", `${JSON.stringify(tampered, null, 2)}\n`);
    const bad = verify(root, plan);
    expect(bad.exitCode).toBe(1);
    expect(codes(bad)).toContain("declared");
    write(root, "src/core/alpha/module.json", `${JSON.stringify(declaration, null, 2)}\n`);
    const unchanged = verify(root, plan);
    expect(unchanged.exitCode).toBe(1);
    expect(unchanged.report.refusals).toContainEqual(
      expect.objectContaining({ from: "src/core/alpha/module.json", code: "declared" }),
    );
  });

  test("an unmoved exception stays as written and a moved one changes only its path and until", () => {
    const plan: DirectPlan = {
      moves: [{ from: "src/core/brain/shared-a.ts", to: "src/core/alpha/shared-a.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const catalogue = `${JSON.stringify({
      modules: [
        {
          name: "core/alpha",
          layer: "domain",
          tier: 1,
          units: ["core/alpha"],
          groups: ["core/brain/shared-a.ts"],
          allow: [],
        },
      ],
    })}\n`;
    const kept = { imports: "core/brain/shared-b.ts", until: "a condition kept as written" };
    const root = repo({
      "docs/module-catalogue.json": catalogue,
      "src/core/alpha/module.json": declarationWith([
        { imports: "core/brain/shared-a.ts", until: "this file is claimed into this module" },
        kept,
      ]),
      "src/core/brain/shared-a.ts": BODY,
      "src/core/brain/shared-b.ts": BODY,
      "src/core/alpha/main.ts": `import { x } from "../brain/shared-a.ts";\nimport { x as y } from "../brain/shared-b.ts";\nexport const m = x + y;\n`,
    });
    direct(root, plan);
    const result = verify(root, plan);
    expect(codes(result)).toEqual([]);
    expect(result.exitCode).toBe(0);
    const moved = {
      imports: "core/alpha/shared-a.ts",
      until: "this file is claimed into this module",
    };
    for (const exceptions of [
      [moved, { ...kept, until: "another condition" }],
      [{ ...moved, note: "an added field" }, kept],
    ]) {
      write(root, "src/core/alpha/module.json", declarationWith(exceptions));
      const bad = verify(root, plan);
      expect(bad.exitCode).toBe(1);
      expect(codes(bad)).toContain("declared");
    }
  });
});

describe("verify agrees with direct on whole-path references", () => {
  test("direct then verify on one tree with template literals naming the moved path", () => {
    const root = repo({
      [A]:
        `/**\n * Note {@link P} at ${A} in the tree.\n */\n` +
        `export const P = "${A}";\n` +
        "export const T = `path " +
        A +
        " and ${1}`;\n" +
        `export const x = 1;\n`,
      "src/core/old/data.txt": "payload\n",
      "src/cli/u.ts":
        `import { x } from "../core/old/a.ts";\n` +
        "export const S = `x${1} " +
        A +
        "`;\n" +
        `export const u = x;\n`,
      "tests/m.test.ts": `const MP = "../src/core/old/a.ts";\nmock.module(MP, () => ({}));\n`,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
    });
    direct(root);
    expect(readTree(root, A_NEW)).toContain(`"${A_NEW}"`);
    expect(readTree(root, A_NEW)).toContain(A_NEW);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "moved")).toBe(1);
    expect(classCount(result, "importer")).toBe(2);
  });

  test("a whole path spelled from the current directory is rewritten by direct", () => {
    const root = repo({
      ...baseTree(),
      "tests/s.test.ts": `export const p = "./${A}";\n`,
      "docs/s.md": `Not a whole path: ../${A}.\n`,
    });
    direct(root);
    expect(readTree(root, "tests/s.test.ts")).toContain(`"./${A_NEW}"`);
    expect(readTree(root, "docs/s.md")).toContain(`../${A}`);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
  });

  test("the moved file's own whole-path reference is rewritten by direct and accepted by verify", () => {
    const root = repo({
      [A]: `export const SELF = "${A}";\nexport const x = 1;\n`,
      "src/core/old/data.txt": "payload\n",
      "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
    });
    direct(root);
    const moved = readTree(root, A_NEW) ?? "";
    expect(moved).toContain(`"${A_NEW}"`);
    expect(moved).not.toContain(A);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "moved")).toBe(1);
  });

  test("a moved file that names another moved file by its whole path", () => {
    const other = "src/core/old/b.ts";
    const otherNew = "src/core/new/b.ts";
    const plan: DirectPlan = {
      moves: [
        { from: A, to: A_NEW },
        { from: other, to: otherNew },
      ],
      resources: [{ from: "src/core/old/data.txt", to: "src/core/new/data.txt" }],
      located: [],
      manual: [],
    };
    const root = repo({
      [A]: `export const OTHER = "${other}";\nexport const x = 1;\n`,
      [other]: BODY,
      "src/core/old/data.txt": "payload\n",
      "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
    });
    direct(root, plan);
    const moved = readTree(root, A_NEW) ?? "";
    expect(moved).toContain(`"${otherNew}"`);
    expect(moved).not.toContain(other);
    const result = verify(root, plan);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "moved")).toBe(2);
    write(root, A_NEW, `export const OTHER = "src/core/old/zzz.ts";\nexport const x = 1;\n`);
    const tampered = verify(root, plan);
    expect(tampered.exitCode).toBe(1);
    expect(codes(tampered)).toContain("moved");
  });

  test("an edited comment in a moved file and in an importer is no finding", () => {
    const root = repo({
      ...baseTree(),
      [A]: `// first note on the moved file\nexport const x = 1;\n`,
      "src/cli/u.ts":
        `/* first note on the importer */\n` +
        `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
    });
    direct(root);
    write(root, A_NEW, `// second note on the moved file\nexport const x = 1;\n`);
    write(
      root,
      "src/cli/u.ts",
      `/* second note on the importer */\n` +
        `import { x } from "../core/new/a.ts";\nexport const u = x;\n`,
    );
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "moved")).toBe(1);
    expect(classCount(result, "importer")).toBe(1);
  });

  test("a whole path named in a comment is rewritten by direct", () => {
    const root = repo({
      [A]: `// See ${A} for the old place.\nexport const x = 1;\n`,
      "src/core/old/data.txt": "payload\n",
      "src/cli/u.ts":
        `import { x } from "../core/old/a.ts";\n` +
        `// The moved file was ${A}.\nexport const u = x;\n`,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
    });
    direct(root);
    const moved = readTree(root, A_NEW) ?? "";
    expect(moved).toContain(`// See ${A_NEW} for the old place.`);
    expect(moved).not.toContain(A);
    const importer = readTree(root, "src/cli/u.ts") ?? "";
    expect(importer).toContain(`// The moved file was ${A_NEW}.`);
    expect(importer).not.toContain(A);
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
  });

  test("an ignored file in the tree is no repository path", () => {
    const root = repo({ ...baseTree(), ".gitignore": "local/\n" });
    direct(root);
    write(root, "local/notes.txt", "not a repository path\n");
    const result = verify(root);
    expect(result.exitCode).toBe(0);
    expect(result.report.refusals).toEqual([]);
  });

  test("a changed file without a class is unexplained", () => {
    const root = repo({ ...baseTree(), "notes.txt": "one\n" });
    direct(root);
    write(root, "notes.txt", "two\n");
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("unexplained");
  });
});

describe("the staged graph holds edge kinds and forms", () => {
  test("a type-only import staged as a value import is a graph refusal", () => {
    const root = tree({
      [A]: BODY,
      "src/cli/u.ts": `import type { x } from "../core/old/a.ts";\nexport type T = typeof x;\n`,
    });
    const targets = new Map([[A, A_NEW]]);
    const stagedWith = (text: string): ReturnType<typeof stagedRefusals> => {
      const workspace = new Workspace(root);
      workspace.write(A_NEW, new TextEncoder().encode(BODY));
      workspace.write("src/cli/u.ts", new TextEncoder().encode(text));
      return stagedRefusals(new TreeFacts(root), workspace, targets);
    };
    const asValue = stagedWith(
      `import { x } from "../core/new/a.ts";\nexport type T = typeof x;\n`,
    );
    expect(asValue.map((refusal) => refusal.code)).toContain("graph");
    const asType = stagedWith(
      `import type { x } from "../core/new/a.ts";\nexport type T = typeof x;\n`,
    );
    expect(asType.map((refusal) => refusal.code)).not.toContain("graph");
  });
});

describe("token comparison", () => {
  const empty = new Map<string, string>();
  const none = new Set<string>();
  const equal = (base: string, head: string): boolean =>
    tokensEqual("src/x.ts", base, "src/x.ts", head, empty, none);

  test("a trailing comma before a closing parenthesis or bracket is the formatter's", () => {
    expect(equal("f(a, b);\n", "f(\n  a,\n  b,\n);\n")).toBe(true);
    expect(equal("const l = [a, b];\n", "const l = [\n  a,\n  b,\n];\n")).toBe(true);
  });

  test.each([
    [
      "an expression moved out of its return",
      "function f() {\n  return 1;\n}\n",
      "function f() {\n  return\n  1;\n}\n",
    ],
    ["an operator moved to the other operand", "a\n++b\n", "a++\nb\n"],
  ])("same leaves in another statement structure: %s", (_, base, head) => {
    expect(equal(base, head)).toBe(false);
  });

  test("an array hole is no trailing comma", () => {
    expect(equal("const l = [];\n", "const l = [,];\n")).toBe(false);
    expect(equal("const l = [a];\n", "const l = [a, ,];\n")).toBe(false);
  });
});
