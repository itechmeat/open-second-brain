import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { STAGED_PREFIX } from "../../scripts/boundaries/base.ts";
import {
  matchSuccessors,
  type Movable,
  type Succession,
} from "../../scripts/boundaries/successors.ts";
import {
  addEntryByHand,
  EMPTY_CATALOGUE,
  GATE_BASELINE,
  GATE_TREE,
  replaceLine,
} from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  read,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { catalogue, shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

/**
 * An empty global git configuration outside every fixture tree. The null device does not
 * serve here: git for Windows cannot open the path Node names it by.
 */
const EMPTY_GIT_CONFIG = join(mkTemp("boundaries-gitconfig-"), "empty.gitconfig");
writeFileSync(EMPTY_GIT_CONFIG, "");

function recorded(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files);
  expect(update(root).code).toBe(0);
  expect(check(root).code).toBe(0);
  return root;
}

/** The tree of gate case 2, used as the base of the cases below. */
const BASE = recorded(GATE_TREE);

const UP2 = {
  "src/core/x/up2.ts": `import { tool } from "../../mcp/tool.ts";\nexport const u = tool;\n`,
};
const UP2_ENTRY = `{"rule":"Y2","file":"src/core/x/up2.ts","target":"src/mcp/tool.ts"}`;

/** Move a file of a tree: delete the old path and write the text at the new one. */
function move(root: string, from: string, to: string, text?: string): void {
  const body = text ?? read(root, from);
  remove(root, from);
  write(root, { [to]: body });
}

describe("growth against a base", () => {
  test("case 10: an entry added by hand is grown, and its breach is not new", () => {
    const root = copyOf(BASE);
    write(root, UP2);
    addEntryByHand(root, UP2_ENTRY);
    const result = check(root, BASE);
    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      "grown Y2 src/core/x/up2.ts -> src/mcp/tool.ts: the base holds no entry it follows from",
    ]);
    expect(check(root).code).toBe(0);
  });

  test("case 11: a second first recording does not pass", () => {
    const root = copyOf(BASE);
    write(root, UP2);
    remove(root, "boundaries/recorded.txt");
    for (const path of Object.keys(GATE_BASELINE)) {
      if (path.startsWith("boundaries/baseline/")) remove(root, path);
    }
    expect(update(root).code).toBe(0);
    expect(check(root).code).toBe(0);
    expect(check(root, BASE).findings).toEqual([
      "grown Y2 src/core/x/up2.ts -> src/mcp/tool.ts: the base holds no entry it follows from",
    ]);
  });

  test("case 12: a rule line the base holds may not leave the tree", () => {
    const root = copyOf(BASE);
    replaceLine(root, "boundaries/recorded.txt", "rule D2", null);
    const result = check(root, BASE);
    expect(findingsOf(result, "grown")).toEqual([
      `grown D2 boundaries/recorded.txt: the base holds the line "rule D2"`,
    ]);
    expect(findingsOf(result, "unrecorded")).toEqual([
      `unrecorded D2 boundaries/recorded.txt: no line "rule D2"`,
    ]);
  });

  test("case 12: an update restores a rule line the base holds and records no new breach", () => {
    const root = copyOf(BASE);
    write(root, UP2);
    replaceLine(root, "boundaries/recorded.txt", "rule Y2", null);
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, "boundaries/recorded.txt")).toBe(read(BASE, "boundaries/recorded.txt"));
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
    expect(check(root, BASE).findings).toEqual([
      "new Y2 src/core/x/up2.ts -> src/mcp/tool.ts: no entry",
    ]);
  });

  test("case 13: a base without boundaries/ accepts the first baseline", () => {
    const base = treeOf(GATE_TREE);
    const result = check(copyOf(BASE), base);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "boundaries: ok\n" +
        "callers cli: flat roots 0 files, 0 edges; units 0 files, 0 edges\n" +
        "callers mcp: flat roots 0 files, 0 edges; units 0 files, 0 edges\n",
    );
  });

  test("case 15: a count raised by hand above the base is grown", () => {
    const root = copyOf(BASE);
    write(root, {
      "src/core/x/spawn.ts": `import { spawn } from "node:child_process";\nexport const run = [Bun.spawn(["x"]), Bun.spawn(["y"]), spawn];\n`,
    });
    replaceLine(
      root,
      "boundaries/baseline/core/x.jsonl",
      `{"rule":"C3","file":"src/core/x/spawn.ts","count":1}`,
      `{"rule":"C3","file":"src/core/x/spawn.ts","count":2}`,
    );
    expect(check(root).code).toBe(0);
    expect(check(root, BASE).findings).toEqual([
      "grown C3 src/core/x/spawn.ts: records 2, the base allows 1",
    ]);
  });
});

describe("entries follow a moved file", () => {
  const MOVER_ENTRIES = [
    `{"rule":"C2","file":"src/core/y/mover.ts","external":"node:process"}`,
    `{"rule":"L1","file":"src/core/y/mover.ts","count":1}`,
  ];

  test("case 14: a moved file keeps its entries at the new path", () => {
    const root = copyOf(BASE);
    move(root, "src/core/x/mover.ts", "src/core/y/mover.ts");
    const result = update(root, BASE);
    expect(result.code).toBe(0);
    expect(boundariesOf(root)["boundaries/baseline/core/y.jsonl"]).toBe(
      `${MOVER_ENTRIES.join("\n")}\n`,
    );
    expect(boundariesOf(root)["boundaries/baseline/core/x.jsonl"]).not.toContain("mover");
    expect(check(root, BASE).code).toBe(0);
    expect(update(root, BASE).stdout).toBe("boundaries: updated 0 files\n");
  });

  test("case 14: beside a file that still exists, the same entries are grown", () => {
    const root = copyOf(BASE);
    write(root, { "src/core/y/mover.ts": read(root, "src/core/x/mover.ts") });
    expect(update(root, BASE).code).toBe(0);
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
    for (const line of MOVER_ENTRIES) addEntryByHand(root, line);
    expect(findingsOf(check(root, BASE), "grown")).toEqual([
      "grown C2 src/core/y/mover.ts -> node:process: the base holds no entry it follows from",
      "grown L1 src/core/y/mover.ts: the base holds no entry it follows from",
    ]);
  });

  const TWO = {
    "docs/module-catalogue.json": EMPTY_CATALOGUE,
    "src/core/brain/alpha.ts": `export const a = [process.env.A];\n`,
    "src/core/brain/beta.ts": `export const b = [process.env.A, process.env.B, process.env.C, process.env.D, process.env.E];\n`,
  };

  test("case 26: two moves that reverse the path order keep both counts", () => {
    const base = recorded(TWO);
    const root = copyOf(base);
    move(root, "src/core/brain/alpha.ts", "src/core/text/alpha.ts");
    move(root, "src/core/brain/beta.ts", "src/core/fs/beta.ts");
    expect(update(root, base).code).toBe(0);
    const files = boundariesOf(root);
    expect(files["boundaries/baseline/core/text.jsonl"]).toBe(
      `{"rule":"C2","file":"src/core/text/alpha.ts","count":1}\n`,
    );
    expect(files["boundaries/baseline/core/fs.jsonl"]).toBe(
      `{"rule":"C2","file":"src/core/fs/beta.ts","count":5}\n`,
    );
    expect(files["boundaries/baseline/core/brain.jsonl"]).toBeUndefined();
    expect(check(root, base).code).toBe(0);

    write(root, {
      "src/core/fs/beta.ts": `export const b = [process.env.A, process.env.B, process.env.C, process.env.D, process.env.E, process.env.F];\n`,
    });
    expect(update(root, base).code).toBe(0);
    expect(check(root, base).findings).toEqual([
      "new C2 src/core/fs/beta.ts: 6 breaches, the entry records 5",
    ]);
  });

  test("case 26: a sixth use at the moment of the move is not inherited", () => {
    const base = recorded(TWO);
    const root = copyOf(base);
    move(root, "src/core/brain/alpha.ts", "src/core/text/alpha.ts");
    move(
      root,
      "src/core/brain/beta.ts",
      "src/core/fs/beta.ts",
      `export const b = [process.env.A, process.env.B, process.env.C, process.env.D, process.env.E, process.env.F];\n`,
    );
    update(root, base);
    expect(boundariesOf(root)["boundaries/baseline/core/fs.jsonl"]).toBe(
      `{"rule":"C2","file":"src/core/fs/beta.ts","count":5}\n`,
    );
    expect(check(root, base).findings).toEqual([
      "new C2 src/core/fs/beta.ts: 6 breaches, the entry records 5",
    ]);
  });

  test("case 29: a flat-root file moved into the other flat root keeps no L4 entry", () => {
    const root = copyOf(BASE);
    move(root, "src/core/flat.ts", "src/core/brain/flat.ts");
    update(root, BASE);
    expect(check(root, BASE).findings).toEqual(["new L4 src/core/brain/flat.ts: no entry"]);
    addEntryByHand(root, `{"rule":"L4","file":"src/core/brain/flat.ts","count":1}`);
    expect(findingsOf(check(root, BASE), "grown")).toEqual([
      "grown L4 src/core/brain/flat.ts: the base holds no entry it follows from",
    ]);
  });

  test("case 29: an external target that changes during a move does not follow", () => {
    const root = copyOf(BASE);
    move(
      root,
      "src/core/x/mover.ts",
      "src/core/y/mover.ts",
      `import "process";\nrequire("m");\nexport const mover = 1;\n`,
    );
    update(root, BASE);
    expect(boundariesOf(root)["boundaries/baseline/core/y.jsonl"]).toBe(
      `{"rule":"L1","file":"src/core/y/mover.ts","count":1}\n`,
    );
    expect(check(root, BASE).findings).toEqual(["new C2 src/core/y/mover.ts -> process: no entry"]);
    addEntryByHand(root, `{"rule":"C2","file":"src/core/y/mover.ts","external":"process"}`);
    expect(findingsOf(check(root, BASE), "grown")).toEqual([
      "grown C2 src/core/y/mover.ts -> process: the base holds no entry it follows from",
    ]);
  });

  test("case 29: a count does not pass to an unrelated file the base holds", () => {
    const root = copyOf(BASE);
    remove(root, "src/core/x/mover.ts");
    write(root, {
      "src/core/x/up.ts": `import { cli } from "../../cli/main.ts";\nrequire("m");\nexport const up = cli;\n`,
    });
    update(root, BASE);
    expect(check(root, BASE).findings).toEqual(["new L1 src/core/x/up.ts: no entry"]);
    addEntryByHand(root, `{"rule":"L1","file":"src/core/x/up.ts","count":1}`);
    expect(findingsOf(check(root, BASE), "grown")).toEqual([
      "grown L1 src/core/x/up.ts: the base holds no entry it follows from",
    ]);
  });
});

const count = (file: string, n: number): Movable => ({
  group: "L1",
  file,
  target: null,
  external: false,
  count: n,
});
const edge = (group: string, file: string, target: string, external = false): Movable => ({
  group,
  file,
  target,
  external,
  count: null,
});

/** Succession of a tree that holds `tree` and a base that holds `base`, with validated shim pairs. */
function succession(tree: string[], base: string[], shims: Record<string, string>): Succession {
  const inTree = new Set(tree);
  const inBase = new Set(base);
  return {
    succeeds: (oldPath, newPath) => !inTree.has(oldPath) && !inBase.has(newPath),
    exact: (oldPath, newPath, role) => role === "file" && shims[oldPath] === newPath,
  };
}

describe("the matching itself", () => {
  test("case 27: the exact shim pair wins for counts and edges", () => {
    // a.ts moved to z/a.ts without a shim, b.ts moved to a/b.ts with a shim left at b.ts.
    const rules = succession(["b.ts", "z/a.ts", "a/b.ts"], ["a.ts", "b.ts"], { "b.ts": "a/b.ts" });
    const olds = [count("a.ts", 2), count("b.ts", 1)];
    const news = [count("a/b.ts", 2), count("z/a.ts", 1)];
    const pairs = matchSuccessors(olds, news, rules);
    expect(pairs.get(news[0]!)).toBe(olds[1]!);
    expect(pairs.get(news[1]!)).toBe(olds[0]!);

    const oldEdges = [
      edge("C2", "a.ts", "node:process", true),
      edge("C2", "b.ts", "node:process", true),
    ];
    const newEdges = [
      edge("C2", "a/b.ts", "node:process", true),
      edge("C2", "z/a.ts", "node:process", true),
    ];
    const edgePairs = matchSuccessors(oldEdges, newEdges, rules);
    expect(edgePairs.get(newEdges[0]!)).toBe(oldEdges[1]!);
    expect(edgePairs.get(newEdges[1]!)).toBe(oldEdges[0]!);
  });

  test("case 28: a maximum matching keeps both entries whatever the input order, and a third edge gets none", () => {
    const rules = succession(["b", "c", "d", "z", "w", "e", "v"], ["a", "b", "x", "y"], { b: "c" });
    const olds = [edge("Y2", "a", "x"), edge("Y2", "b", "y")];
    const news = [edge("Y2", "c", "z"), edge("Y2", "d", "w")];
    for (const [o, n] of [
      [olds, news],
      [olds.toReversed(), news.toReversed()],
    ] as const) {
      const pairs = matchSuccessors(o, n, rules);
      expect(pairs.get(news[0]!)).toBe(olds[1]!);
      expect(pairs.get(news[1]!)).toBe(olds[0]!);
    }
    const third = edge("Y2", "e", "v");
    const pairs = matchSuccessors(olds, [...news, third], rules);
    expect(pairs.size).toBe(2);
    expect(pairs.has(third)).toBe(false);
  });

  test("a split cannot spend one entry twice", () => {
    const rules = succession(["n1", "n2"], ["o"], {});
    const olds = [count("o", 3)];
    const news = [count("n1", 3), count("n2", 3)];
    expect(matchSuccessors(olds, news, rules).size).toBe(1);
  });

  test("a split through the commands transfers at most one tolerance", () => {
    const root = copyOf(BASE);
    const text = read(root, "src/core/x/mover.ts");
    remove(root, "src/core/x/mover.ts");
    write(root, { "src/core/y/one.ts": text, "src/core/y/two.ts": text });
    update(root, BASE);
    const lines = (boundariesOf(root)["boundaries/baseline/core/y.jsonl"] ?? "").split("\n");
    expect(lines.filter((line) => line.includes(`"rule":"L1"`))).toHaveLength(1);
    expect(lines.filter((line) => line.includes(`"rule":"C2"`))).toHaveLength(1);
    const result = check(root, BASE);
    expect(result.code).toBe(1);
    expect(findingsOf(result, "new")).toHaveLength(2);
  });
});

/** Run git in `root` with its own identity and no configuration of the user. */
function git(root: string, args: string[]): void {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG, GIT_CONFIG_NOSYSTEM: "1" },
    },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
}

/** `GATE_TREE` with its first recording, committed as the base `HEAD`. */
function committedGateTree(): string {
  const root = treeOf(GATE_TREE);
  expect(update(root).code).toBe(0);
  git(root, ["init", "-q"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  return root;
}

/** Write a move plan to a fresh temporary file and return its path. */
function writePlan(plan: Readonly<Record<string, unknown>>): string {
  const path = join(mkTemp("o2b-move-plan-"), "plan.json");
  writeFileSync(path, JSON.stringify(plan), "utf8");
  return path;
}

describe("a base read from git", () => {
  test("case 20: a base revision with a path beyond ASCII", () => {
    const root = copyOf(BASE);
    // A path with a code point beyond ASCII, built so that no formatter folds it into a literal.
    write(root, { [`src/core/x/${String.fromCodePoint(0xe9)}lan.ts`]: `export const elan = 1;\n` });
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    write(root, UP2);
    addEntryByHand(root, UP2_ENTRY);
    const result = run(root, ["--check", "--base", "HEAD"]);
    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      "grown Y2 src/core/x/up2.ts -> src/mcp/tool.ts: the base holds no entry it follows from",
    ]);
  });

  test("case 19: a ref that does not exist is a usage error", () => {
    const root = copyOf(BASE);
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    for (const form of ["--check", "--update"]) {
      const result = run(root, [form, "--base", "no-such-ref"]);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.findings).toHaveLength(1);
    }
  });

  test("case 19: a directory that is no git work tree is a usage error", () => {
    const root = copyOf(BASE);
    const result = run(root, ["--check", "--base", "HEAD"]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.findings).toHaveLength(1);
  });
});

/** A committed copy of the base tree. */
function committed(): string {
  const root = copyOf(BASE);
  git(root, ["init", "-q"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  return root;
}

/** The snapshot directories left under the git directory. */
const leftovers = (root: string): string[] =>
  readdirSync(join(root, ".git")).filter((name) => name.startsWith(STAGED_PREFIX));

describe("the staged snapshot (the pre-commit form)", () => {
  const ADDED = { "src/core/added.ts": `export const added = 1;\n` };

  test("a staged breach whose working copy is gone fails the staged check", () => {
    const root = committed();
    write(root, ADDED);
    git(root, ["add", "src/core/added.ts"]);
    remove(root, "src/core/added.ts");
    expect(run(root, ["--check", "--base", "HEAD"]).code).toBe(0);
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.code).toBe(1);
    expect(findingsOf(staged, "new", "L4").map((line) => line.split(":")[0])).toEqual([
      "new L4 src/core/added.ts",
    ]);
    expect(leftovers(root)).toEqual([]);
  });

  test("the baseline is read from the index too, and an unstaged breach is not this commit's", () => {
    const root = committed();
    // Unstaged: the working baseline drops its entries and a new breach appears on disk.
    writeFileSync(join(root, "boundaries", "baseline", "core.jsonl"), "");
    write(root, ADDED);
    const tree = run(root, ["--check", "--base", "HEAD"]);
    expect(findingsOf(tree, "new", "L4").map((line) => line.split(":")[0])).toEqual([
      "new L4 src/core/added.ts",
      "new L4 src/core/flat.ts",
    ]);
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.findings).toEqual([]);
    expect(staged.code).toBe(0);
    expect(leftovers(root)).toEqual([]);
  });

  test("an intent-to-add path is not in the snapshot, the commit leaves it out", () => {
    const root = committed();
    write(root, ADDED);
    git(root, ["add", "--intent-to-add", "src/core/added.ts"]);
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.findings).toEqual([]);
    expect(staged.code).toBe(0);
    expect(leftovers(root)).toEqual([]);
  });

  test("a skip-worktree path stays in the snapshot, the commit keeps it", () => {
    const root = committed();
    git(root, ["update-index", "--skip-worktree", "src/core/flat.ts"]);
    remove(root, "src/core/flat.ts");
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.findings).toEqual([]);
    expect(staged.code).toBe(0);
  });

  test("the snapshot holds the indexed bytes, an unstaged attribute converts nothing", () => {
    const root = committed();
    writeFileSync(
      join(root, ".gitattributes"),
      "boundaries/baseline/core.jsonl working-tree-encoding=UTF-16LE\n",
    );
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.findings).toEqual([]);
    expect(staged.code).toBe(0);
  });

  test("a staged entry under boundaries/ that is no regular file stops the staged check", () => {
    const root = committed();
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: root,
      input: "missing",
      encoding: "utf8",
    });
    expect(blob.status).toBe(0);
    git(root, [
      "update-index",
      "--add",
      "--cacheinfo",
      `120000,${blob.stdout.trim()},boundaries/unexpected`,
    ]);
    const staged = run(root, ["--check", "--base", "HEAD", "--staged"]);
    expect(staged.code).toBe(2);
    expect(staged.stdout).toBe("");
    expect(staged.findings).toHaveLength(1);
    expect(staged.findings[0]).toContain("boundaries/unexpected");
    expect(leftovers(root)).toEqual([]);
  });

  test("--staged is a form of --check only, and needs a git work tree", () => {
    const root = committed();
    for (const argv of [
      ["--update", "--staged"],
      ["--report", "--staged"],
      ["--check", "--staged", "--staged"],
    ]) {
      expect(run(root, argv).code).toBe(2);
    }
    const plain = copyOf(BASE);
    const result = run(plain, ["--check", "--staged"]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
  });

  test("the pre-commit hook gates the staged snapshot against HEAD", () => {
    const hook = readFileSync(join(import.meta.dir, "..", "..", ".githooks", "pre-commit"), "utf8");
    expect(hook).toContain("bun run boundaries:check -- --base HEAD --staged");
  });
});

describe("succession by a move plan", () => {
  test("the entry follows its mapped destination, which the inventory cannot pair", () => {
    const root = treeOf({
      ...GATE_TREE,
      "src/core/x/a.ts": `import { tool } from "../../mcp/tool.ts";\nexport const a = tool;\n`,
      "src/core/y/b.ts": `export const b = 1;\n`,
    });
    expect(update(root).code).toBe(0);
    expect(check(root).code).toBe(0);
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    remove(root, "src/core/x/a.ts");
    write(root, {
      "src/core/y/b.ts": `import { tool } from "../../mcp/tool.ts";\nexport const b = tool;\n`,
    });
    const planPath = join(mkTemp("o2b-direct-plan-"), "plan.json");
    writeFileSync(
      planPath,
      JSON.stringify({
        moves: [{ from: "src/core/x/a.ts", to: "src/core/y/b.ts" }],
        resources: [],
        located: [],
        manual: [],
      }),
      "utf8",
    );
    expect(run(root, ["--update", "--base", "HEAD"]).code).toBe(0);
    const withoutPlan = run(root, ["--check", "--base", "HEAD"]);
    expect(withoutPlan.code).toBe(1);
    expect(withoutPlan.findings.join("\n")).toContain("new Y2 src/core/y/b.ts");
    git(root, ["checkout", "-q", "--", "boundaries"]);
    expect(run(root, ["--update", "--base", "HEAD", "--plan", planPath]).code).toBe(0);
    const withPlan = run(root, ["--check", "--base", "HEAD", "--plan", planPath]);
    expect(withPlan.code).toBe(0);
    expect(withPlan.findings).toEqual([]);
    const badPlan = join(mkTemp("o2b-direct-plan-"), "bad.json");
    writeFileSync(badPlan, "{}\n", "utf8");
    expect(run(root, ["--check", "--base", "HEAD", "--plan", badPlan]).code).toBe(2);
  });

  test("a new breach at an unmapped path beside a departed file passes without the plan and fails with it", () => {
    const root = treeOf({
      ...GATE_TREE,
      "src/core/x/a.ts": `import { tool } from "../../mcp/tool.ts";\nexport const a = tool;\n`,
    });
    expect(update(root).code).toBe(0);
    expect(check(root).code).toBe(0);
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    remove(root, "src/core/x/a.ts");
    write(root, {
      "src/core/y/b.ts": `import { tool } from "../../mcp/tool.ts";\nexport const b = tool;\n`,
    });
    const planPath = join(mkTemp("o2b-direct-plan-"), "unmapped.json");
    writeFileSync(
      planPath,
      JSON.stringify({
        moves: [{ from: "src/core/x/up.ts", to: "src/core/y/up.ts" }],
        resources: [],
        located: [],
        manual: [],
      }),
      "utf8",
    );
    expect(run(root, ["--update", "--base", "HEAD", "--plan", planPath]).code).toBe(0);
    const withPlan = run(root, ["--check", "--base", "HEAD", "--plan", planPath]);
    expect(withPlan.code).toBe(1);
    expect(withPlan.findings.join("\n")).toContain("new Y2 src/core/y/b.ts");
    git(root, ["checkout", "-q", "--", "boundaries"]);
    expect(run(root, ["--update", "--base", "HEAD"]).code).toBe(0);
    expect(run(root, ["--check", "--base", "HEAD"]).code).toBe(0);
  });

  test("the L4 entry of a flat-root file the plan moves into a module ends", () => {
    const root = committedGateTree();
    move(root, "src/core/flat.ts", "src/core/z/flat.ts", `export const moved = 1;\n`);
    const planPath = writePlan({
      moves: [{ from: "src/core/flat.ts", to: "src/core/z/flat.ts" }],
      resources: [],
      located: [],
      manual: [],
    });
    expect(run(root, ["--update", "--base", "HEAD", "--plan", planPath]).code).toBe(0);
    expect(boundariesOf(root)["boundaries/baseline/core.jsonl"]).toBeUndefined();
    expect(boundariesOf(root)["boundaries/baseline/core/z.jsonl"]).toBeUndefined();
    const withPlan = run(root, ["--check", "--base", "HEAD", "--plan", planPath]);
    expect(withPlan.code).toBe(0);
    expect(withPlan.findings).toEqual([]);
  });

  test("a shim plan maps the entry to its destination for the update and the check", () => {
    const root = committedGateTree();
    const body = read(root, "src/core/x/up.ts");
    write(root, { "src/core/x/up.ts": shim("../y/up.ts"), "src/core/y/up.ts": body });
    const planPath = writePlan({
      until: "every importer imports the new path",
      moves: [{ from: "src/core/x/up.ts", to: "src/core/y/up.ts" }],
    });
    expect(run(root, ["--update", "--base", "HEAD", "--plan", planPath]).code).toBe(0);
    expect(boundariesOf(root)["boundaries/baseline/core/y.jsonl"]).toBe(
      `{"rule":"Y2","file":"src/core/y/up.ts","target":"src/cli/main.ts"}\n`,
    );
    const withPlan = run(root, ["--check", "--base", "HEAD", "--plan", planPath]);
    expect(withPlan.code).toBe(0);
    expect(withPlan.findings).toEqual([]);
  });
});

describe("the measure comparison under a move plan", () => {
  const MAIN = "src/cli/main.ts";
  const A = "src/core/a/a.ts";
  const K = "src/core/k/k.ts";
  const K3 = "src/core/k3/k.ts";
  const X = "src/core/x/x.ts";

  /** The saved base of the comparison and a head that moves K and leaves a shim at A. */
  function shimmedHead(): { readonly dir: string; readonly head: string } {
    const base = treeOf({
      "docs/module-catalogue.json": catalogue(),
      [MAIN]: `import { a } from "../core/a/a.ts";\nexport const main = a;\n`,
      "src/mcp/index.ts": `export const mcp = 1;\n`,
      "src/openclaw/index.ts": `export const openclaw = 1;\n`,
      [A]: `import { k } from "../k/k.ts";\nexport const a = k;\n`,
      [K]: `export const k = 1;\n`,
    });
    const dir = join(mkTemp("o2b-measure-saved-"), "saved");
    expect(run(base, ["--measure", "--save", dir]).code).toBe(0);
    const head = copyOf(base);
    remove(head, K);
    write(head, {
      [K3]: `export const k = 1;\n`,
      [A]: shim("../x/x.ts"),
      [X]: `import { k } from "../k3/k.ts";\nexport const a = k;\n`,
    });
    return { dir, head };
  }

  test("a direct plan makes the mapping alone the succession, with no shim map", () => {
    const { dir, head } = shimmedHead();
    const plan = join(mkTemp("o2b-measure-plan-"), "direct.json");
    writeFileSync(
      plan,
      JSON.stringify({
        moves: [{ from: K, to: K3 }],
        resources: [],
        located: [],
        manual: [],
      }),
      "utf8",
    );
    const result = run(head, ["--measure", "--compare", dir, "--plan", plan]);
    expect(result.code).toBe(1);
    const added = result.stdout.split("\n").filter((line) => line.startsWith("added "));
    expect(added).toEqual([`added ${MAIN} ${X}`]);
  });

  test("a shim plan keeps the shim map beside its own mapping", () => {
    const { dir, head } = shimmedHead();
    const plan = writePlan({
      until: "every importer imports the new path",
      moves: [{ from: K, to: K3 }],
    });
    const result = run(head, ["--measure", "--compare", dir, "--plan", plan]);
    expect(result.stdout.split("\n").filter((line) => line.startsWith("added "))).toEqual([]);
    expect(result.code).toBe(0);
  });
});
