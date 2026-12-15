import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { REPOSITORY_OVERRIDE_VARIABLES } from "../../scripts/boundaries/revision-tree.ts";
import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, remove, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

const MAIN = "src/cli/main.ts";
const A = "src/core/a/a.ts";
const K = "src/core/k/k.ts";

/**
 * The tree of the load points: the command line loads `core/a`, which
 * loads `core/k` and the type of `core/t`, and `core/b` on demand; the
 * hook `top` loads a helper that loads `core/k`; the hook `dyn` loads a
 * helper on demand. No module is declared.
 */
const TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(),
  [MAIN]: `import { a } from "../core/a/a.ts";\nexport const main = async (): Promise<unknown> => [a, await import("../core/b/b.ts")];\n`,
  "src/mcp/index.ts": `export const mcp = 1;\n`,
  "src/openclaw/index.ts": `export const openclaw = 1;\n`,
  [A]: `import { k } from "../k/k.ts";\nimport type { T } from "../t/t.ts";\nexport const a: T = k;\n`,
  [K]: `export const k = 1;\n`,
  "src/core/t/t.ts": `export type T = number;\n`,
  "src/core/b/b.ts": `export const b = 1;\n`,
  "hooks/top.ts": `import { help } from "./lib/help.ts";\nexport const top = help;\n`,
  "hooks/lib/help.ts": `import { k } from "../../src/core/k/k.ts";\nexport const help = k;\n`,
  "hooks/dyn.ts": `export const dyn = async (): Promise<unknown> => import("./lib/late.ts");\n`,
  "hooks/lib/late.ts": `export const late = 1;\n`,
};

/** Save the load points of the tree at `root` into a new directory, and return it. */
function saved(root: string): string {
  const dir = join(mkTemp("o2b-measure-saved-"), "saved");
  const result = run(root, ["--measure", "--save", dir]);
  expect(result.findings).toEqual([]);
  expect(result.code).toBe(0);
  return dir;
}

/** A direct plan file of `moves` with no resource, located or manual entry. */
function planFileOf(moves: ReadonlyArray<{ from: string; to: string }>): string {
  const path = join(mkTemp("o2b-direct-plan-"), "plan.json");
  writeFileSync(path, JSON.stringify({ moves, resources: [], located: [], manual: [] }), "utf8");
  return path;
}

/** A copy of `base` with `changes` written, compared with the saved base. */
function compared(base: string, changes: Record<string, string>, ...argv: ReadonlyArray<string>) {
  const head = copyOf(base);
  write(head, changes);
  return run(head, ["--measure", "--compare", saved(base), ...argv]);
}

function lines(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line !== "");
}

const BASE = treeOf(TREE);

describe("the saved load listing", () => {
  test("load points, sets over static value edges, and hooks through their helpers", () => {
    const loads = JSON.parse(readFileSync(join(saved(BASE), "loads.json"), "utf8"));
    expect(loads.points).toEqual({
      "hooks/dyn.ts": { files: ["hooks/dyn.ts"], dynamicImporters: [] },
      "hooks/lib/late.ts": { files: ["hooks/lib/late.ts"], dynamicImporters: ["hooks/dyn.ts"] },
      "hooks/top.ts": {
        files: ["hooks/lib/help.ts", "hooks/top.ts", K],
        dynamicImporters: [],
      },
      [MAIN]: { files: [MAIN, A, K], dynamicImporters: [] },
      "src/core/b/b.ts": { files: ["src/core/b/b.ts"], dynamicImporters: [MAIN] },
      "src/mcp/index.ts": { files: ["src/mcp/index.ts"], dynamicImporters: [] },
      "src/openclaw/index.ts": { files: ["src/openclaw/index.ts"], dynamicImporters: [] },
    });
    expect(buildGraph(BASE).importerEdges.every((edge) => edge.to.startsWith("src/"))).toBe(true);
  });

  test("the saved directory holds the graph, the report, the cycles and the cut list", () => {
    const cut = `{"level":"file","set":"runTime","from":"src/core/a/a.ts","to":"src/core/k/k.ts"}\n`;
    const root = copyOf(BASE);
    write(root, { "boundaries/cycle-cuts.jsonl": cut });
    const dir = saved(root);
    for (const name of ["loads.json", "graph.json", "report.json", "cycles.json"]) {
      expect(existsSync(join(dir, name))).toBe(true);
    }
    expect(readFileSync(join(dir, "cuts.jsonl"), "utf8")).toBe(cut);
  });
});

/** A copy of the base where `a.ts` takes the door of `core/k2`, declared in `layer`. */
function throughDoor(layer: string) {
  return compared(
    BASE,
    {
      "docs/module-catalogue.json": catalogue({ name: "core/k2", layer }),
      "src/core/k2/module.json": declaration(layer),
      "src/core/k2/index.ts": `export { k2 } from "./k2.ts";\n`,
      "src/core/k2/k2.ts": `export const k2 = 1;\n`,
      [A]: `import { k } from "../k/k.ts";\nimport { k2 } from "../k2/index.ts";\nexport const a = k + k2;\n`,
    },
    "--declared",
    "1",
  );
}

describe("the comparison of load points", () => {
  test("an unchanged tree has no finding", () => {
    const result = compared(BASE, {});
    expect(result.code).toBe(0);
    expect(lines(result.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
  });

  test("a swapped file at one load point with an unchanged count is a finding", () => {
    const result = compared(BASE, {
      [A]: `import { k2 } from "../k2/k2.ts";\nexport const a = k2;\n`,
      "src/core/k2/k2.ts": `export const k2 = 1;\n`,
    });
    expect(result.code).toBe(1);
    expect(lines(result.stdout)).toContain(`added ${MAIN} src/core/k2/k2.ts`);
    expect(lines(result.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 1");
  });

  test("a door of a declared module and a file of a declared kernel module are admitted", () => {
    const result = throughDoor("kernel");
    expect(result.code).toBe(0);
    expect(lines(result.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
  });

  test("an inner file of a declared module that is not kernel is not admitted", () => {
    const result = throughDoor("domain");
    expect(result.code).toBe(1);
    expect(lines(result.stdout).filter((line) => line.startsWith("added "))).toEqual([
      `added ${MAIN} src/core/k2/k2.ts`,
    ]);
  });
});

describe("moved files", () => {
  const K3 = "src/core/k3/k.ts";
  const MOVED_IMPORTERS = {
    [A]: `import { k } from "../k3/k.ts";\nimport type { T } from "../t/t.ts";\nexport const a: T = k;\n`,
    "hooks/lib/help.ts": `import { k } from "../../src/core/k3/k.ts";\nexport const help = k;\n`,
  };

  test("a relocation with a validated shim has no finding", () => {
    const result = compared(BASE, { [K3]: `export const k = 1;\n`, [K]: shim("../k3/k.ts") });
    expect(result.code).toBe(0);
    const moved = compared(BASE, {
      [K3]: `export const k = 1;\n`,
      [K]: shim("../k3/k.ts"),
      ...MOVED_IMPORTERS,
    });
    expect(lines(moved.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
  });

  test("a relocation without a shim is a finding, and none with its move plan", () => {
    const head = copyOf(BASE);
    remove(head, K);
    write(head, { [K3]: `export const k = 1;\n`, ...MOVED_IMPORTERS });
    const dir = saved(BASE);
    const result = run(head, ["--measure", "--compare", dir]);
    expect(result.code).toBe(1);
    expect(lines(result.stdout).filter((line) => line.startsWith("added "))).toEqual([
      `added hooks/top.ts ${K3}`,
      `added ${MAIN} ${K3}`,
    ]);
    const plan = join(mkTemp("o2b-measure-plan-"), "moves.json");
    writeFileSync(
      plan,
      JSON.stringify({ until: "the move is done", moves: [{ from: K, to: K3 }] }),
    );
    const planned = run(head, ["--measure", "--compare", dir, "--plan", plan]);
    expect(planned.code).toBe(0);
    expect(lines(planned.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
  });

  test("a move plan that takes a source file out of src is a usage error", () => {
    const plan = join(mkTemp("o2b-measure-plan-"), "moves.json");
    writeFileSync(
      plan,
      JSON.stringify({ until: "the move is done", moves: [{ from: K, to: "hooks/k.ts" }] }),
    );
    const result = run(copyOf(BASE), ["--measure", "--compare", saved(BASE), "--plan", plan]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
  });

  test("a load point moved with a shim its importer stays on is compared at the shim", () => {
    const B = "src/core/b/b.ts";
    const B2 = "src/core/b2/b.ts";
    const E = "src/core/extra/e.ts";
    const relocated = { [B2]: `export const b = 1;\n`, [B]: shim("../b2/b.ts") };
    const clean = compared(BASE, relocated);
    expect(clean.code).toBe(0);
    expect(lines(clean.stdout).filter((line) => line.startsWith("route "))).toEqual([]);
    expect(lines(clean.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
    const grown = compared(BASE, {
      ...relocated,
      [B2]: `import { e } from "../extra/e.ts";\nexport const b = e;\n`,
      [E]: `export const e = 1;\n`,
    });
    expect(grown.code).toBe(1);
    expect(lines(grown.stdout).filter((line) => line.startsWith("added "))).toEqual([
      `added ${B} ${E}`,
    ]);
    expect(lines(grown.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 1");
  });
});

describe("the accept file", () => {
  const ADDED = {
    [A]: `import { k } from "../k/k.ts";\nimport { x } from "../x/x.ts";\nexport const a = k + x;\n`,
    "src/core/x/x.ts": `import { y } from "./y.ts";\nexport const x = y;\n`,
    "src/core/x/y.ts": `export const y = 1;\n`,
  };
  const X = "src/core/x/x.ts";
  const Y = "src/core/x/y.ts";

  function withAccept(accept: unknown) {
    const file = join(mkTemp("o2b-measure-accept-"), "accepted-loads.json");
    writeFileSync(file, JSON.stringify(accept));
    return compared(BASE, ADDED, "--accept", file);
  }

  test("an accept file that lists exactly the added files", () => {
    expect(compared(BASE, ADDED).code).toBe(1);
    const result = withAccept({ [MAIN]: [X, Y] });
    expect(result.code).toBe(0);
    expect(lines(result.stdout).at(-1)).toBe("load points 7 added 0 removed 0 findings 0");
  });

  test("a missing file, a surplus file and an unknown load point are findings", () => {
    const missing = withAccept({ [MAIN]: [X] });
    expect(missing.code).toBe(1);
    expect(lines(missing.stdout)).toContain(`added ${MAIN} ${Y}`);
    const surplus = withAccept({ [MAIN]: [X, Y, "src/core/z.ts"] });
    expect(surplus.code).toBe(1);
    expect(lines(surplus.stdout)).toContain(`surplus ${MAIN} src/core/z.ts`);
    const unknown = withAccept({ [MAIN]: [X, Y], "src/nothing.ts": [X] });
    expect(unknown.code).toBe(1);
    expect(lines(unknown.stdout)).toContain("unknown src/nothing.ts");
  });

  test("an unsorted or duplicated list is a usage error", () => {
    for (const list of [
      [Y, X],
      [X, X, Y],
    ]) {
      const result = withAccept({ [MAIN]: list });
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.findings).toHaveLength(1);
    }
  });
});

describe("new load points and dynamic importers", () => {
  test("a new dynamic import target and a point that gains a dynamic importer", () => {
    const result = compared(BASE, {
      [MAIN]: `import { a } from "../core/a/a.ts";\nexport const main = async (): Promise<unknown> => [a, await import("../core/b/b.ts"), await import("../core/c/c.ts")];\n`,
      "src/core/c/c.ts": `import { k } from "../k/k.ts";\nexport const c = k;\n`,
      "src/mcp/index.ts": `export const mcp = async (): Promise<unknown> => import("../core/b/b.ts");\n`,
    });
    expect(result.code).toBe(0);
    expect(lines(result.stdout).filter((line) => line.startsWith("route "))).toEqual([
      `route src/core/b/b.ts 1 src/core/b/b.ts`,
      `route src/core/c/c.ts 2 src/core/c/c.ts,${K}`,
    ]);
    expect(lines(result.stdout).at(-1)).toBe("load points 8 added 1 removed 0 findings 0");
  });

  test("a type-only edge adds no file", () => {
    const result = compared(BASE, {
      [A]: `import { k } from "../k/k.ts";\nimport type { T } from "../t/t.ts";\nimport type { U } from "../u/u.ts";\nexport const a: T | U = k;\n`,
      "src/core/u/u.ts": `export type U = string;\n`,
    });
    expect(result.code).toBe(0);
  });

  test("a hook's dynamic target moved from an inner file to a door is a route, not a growth", () => {
    const declared = copyOf(BASE);
    write(declared, {
      "docs/module-catalogue.json": catalogue(
        { name: "core/k", layer: "kernel" },
        { name: "core/d", layer: "domain" },
      ),
      "src/core/d/module.json": declaration("domain"),
      "src/core/d/index.ts": `export { d } from "./d.ts";\n`,
      "src/core/d/d.ts": `import { k } from "../k/k.ts";\nexport const d = k;\n`,
      "hooks/dyn.ts": `export const dyn = async (): Promise<unknown> => [await import("./lib/late.ts"), await import("../src/core/d/d.ts")];\n`,
    });
    const result = compared(declared, {
      "hooks/dyn.ts": `export const dyn = async (): Promise<unknown> => [await import("./lib/late.ts"), await import("../src/core/d/index.ts")];\n`,
    });
    expect(result.code).toBe(0);
    expect(lines(result.stdout).filter((line) => line.startsWith("route "))).toEqual([
      `route src/core/d/index.ts 3 src/core/d/d.ts,src/core/d/index.ts,${K}`,
    ]);
    const toDoor = {
      "hooks/dyn.ts": `export const dyn = async (): Promise<unknown> => [await import("./lib/late.ts"), await import("../src/core/d/index.ts")];\n`,
    };
    const routes = (module: string): string[] =>
      lines(compared(declared, toDoor, "--module", module).stdout).filter((line) =>
        line.startsWith("route "),
      );
    expect(routes("core/d")).toHaveLength(1);
    expect(routes("core/k")).toEqual([]);
  });

  test("--module keeps the routes of a row whose root does not exist at its planned files", () => {
    const rootless = copyOf(BASE);
    write(rootless, {
      "docs/module-catalogue.json": catalogue({
        name: "core/machine",
        layer: "host",
        units: ["core/b"],
      }),
    });
    const result = compared(
      rootless,
      {
        "src/mcp/index.ts": `export const mcp = async (): Promise<unknown> => import("../core/b/b.ts");\n`,
      },
      "--module",
      "core/machine",
    );
    expect(result.code).toBe(0);
    expect(lines(result.stdout).filter((line) => line.startsWith("route "))).toEqual([
      `route src/core/b/b.ts 1 src/core/b/b.ts`,
    ]);
  });
});

/** The parent's environment without the user's git configuration and without {@link REPOSITORY_OVERRIDE_VARIABLES}. */
function fixtureGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const name of REPOSITORY_OVERRIDE_VARIABLES) delete env[name];
  return env;
}

/**
 * Run git in `root` with its own identity, no configuration of the user
 * and no inherited variable that points it at another repository.
 */
function git(root: string, args: ReadonlyArray<string>): void {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: root, env: fixtureGitEnv() },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
}

describe("the base of a change", () => {
  test("--save --base measures the tree of the ref and saves its cut list", () => {
    const cut = `{"level":"file","set":"runTime","from":"src/core/a/a.ts","to":"src/core/k/k.ts"}\n`;
    const root = copyOf(BASE);
    write(root, { "boundaries/cycle-cuts.jsonl": cut });
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    write(root, { [A]: `export const a = 1;\n` });
    remove(root, "boundaries/cycle-cuts.jsonl");
    const dir = join(mkTemp("o2b-measure-ref-"), "saved");
    const result = run(root, ["--measure", "--save", dir, "--base", "HEAD"]);
    expect(result.code).toBe(0);
    const loads = JSON.parse(readFileSync(join(dir, "loads.json"), "utf8"));
    expect(loads.points[MAIN].files).toEqual([MAIN, A, K]);
    expect(readFileSync(join(dir, "cuts.jsonl"), "utf8")).toBe(cut);
    expect(readFileSync(join(root, A), "utf8")).toBe(`export const a = 1;\n`);
    expect(existsSync(join(root, "boundaries/cycle-cuts.jsonl"))).toBe(false);
  });

  test("--save --base reads the repository of the tree, not one an inherited GIT_DIR names", () => {
    const other = copyOf(BASE);
    write(other, { [A]: `export const a = 1;\n` });
    git(other, ["init", "-q"]);
    git(other, ["add", "-A"]);
    git(other, ["commit", "-q", "-m", "other"]);
    const root = copyOf(BASE);
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    const dir = join(mkTemp("o2b-measure-ref-"), "saved");
    const inherited = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other, ".git");
    try {
      expect(run(root, ["--measure", "--save", dir, "--base", "HEAD"]).code).toBe(0);
    } finally {
      if (inherited === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = inherited;
    }
    const loads = JSON.parse(readFileSync(join(dir, "loads.json"), "utf8"));
    expect(loads.points[MAIN].files).toEqual([MAIN, A, K]);
  });

  test("a ref git cannot resolve is a usage error", () => {
    const root = copyOf(BASE);
    git(root, ["init", "-q"]);
    const result = run(root, [
      "--measure",
      "--save",
      join(mkTemp("o2b-measure-ref-"), "s"),
      "--base",
      "nothing",
    ]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
  });
});

const LOW = "src/core/low/l.ts";
const HIGH = "src/core/high/h.ts";
const LOW_ROW = { name: "core/low", layer: "domain" };
const HIGH_ROW = { name: "core/high", layer: "domain" };

/** The tree of the cycle figures: `core/low` before `core/high` in planned order; `core/high` imports `core/low`. */
const CYCLE_TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
  "src/cli/main.ts": `import { h } from "../core/high/h.ts";\nexport const main = h;\n`,
  [LOW]: `export const l = 1;\n`,
  [HIGH]: `import { l } from "../low/l.ts";\nexport const h = l;\n`,
};

/** Save `base`, apply `change` to a copy, and compare the copy with the saved base. */
function comparedTrees(
  base: Readonly<Record<string, string>>,
  change: (head: string) => void,
  ...argv: ReadonlyArray<string>
) {
  const baseRoot = treeOf({ ...base });
  const dir = join(mkTemp("o2b-measure-figures-"), "saved");
  const save = run(baseRoot, ["--measure", "--save", dir]);
  expect(save.code).toBe(0);
  const head = copyOf(baseRoot);
  change(head);
  const result = run(head, ["--measure", "--compare", dir, ...argv]);
  return { ...result, head, lines: lines(result.stdout) };
}

const findingLines = (output: ReadonlyArray<string>): string[] =>
  output.filter((line) => /^(added|surplus|unknown|declared|grown|new) /.test(line));

const CLOSING = `import { h } from "../high/h.ts";\nexport const l = 1;\nexport const lh = (): number => h;\n`;
const CLOSING_TYPE = `import type { h } from "../high/h.ts";\nexport const l = 1;\nexport type Lh = typeof h;\n`;
const PROPOSAL = `{"level":"module","set":"value","from":"${LOW}","to":"${HIGH}"}\n`;

/** Declare `core/low` in the tree at `head`. */
function declare(head: string): void {
  write(head, {
    "src/core/low/module.json": declaration("domain"),
    "src/core/low/index.ts": `export { l } from "./l.ts";\n`,
  });
}

describe("the declared figure", () => {
  test("one more declared module than --declared allows is a finding", () => {
    const result = comparedTrees(CYCLE_TREE, declare);
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toEqual(["declared changed by 1, expected 0"]);
    expect(comparedTrees(CYCLE_TREE, declare, "--declared", "1").code).toBe(0);
  });

  test("one declared module fewer passes with a negative --declared, a fraction is a usage error", () => {
    const declaredTree = {
      ...CYCLE_TREE,
      "src/core/low/module.json": declaration("domain"),
      "src/core/low/index.ts": `export { l } from "./l.ts";\n`,
    };
    const undeclare = (head: string): void => remove(head, "src/core/low/module.json");
    const result = comparedTrees(declaredTree, undeclare);
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toEqual(["declared changed by -1, expected 0"]);
    expect(comparedTrees(declaredTree, undeclare, "--declared", "-1").code).toBe(0);
    expect(comparedTrees(declaredTree, undeclare, "--declared", "-1.5").code).toBe(2);
  });
});

describe("the cycle figures", () => {
  test("an import that closes a module cycle names the new proposal and the new members", () => {
    const result = comparedTrees(CYCLE_TREE, (head) => write(head, { [LOW]: CLOSING }));
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toEqual([
      "grown proposals 0 1",
      "grown unlisted 0 1",
      `new proposal module value ${LOW} ${HIGH}`,
      "new cycle member all core/high",
      "new cycle member all core/low",
      "new cycle member runTime core/high",
      "new cycle member runTime core/low",
      "new cycle member value core/high",
      "new cycle member value core/low",
    ]);
    expect(run(result.head, ["--report"]).code).toBe(0);
    expect(run(result.head, ["--cycles"]).code).toBe(0);
  });

  test("a listed proposal is a finding of the proposal figure, not of the unlisted one", () => {
    const result = comparedTrees(CYCLE_TREE, (head) =>
      write(head, { [LOW]: CLOSING, "boundaries/cycle-cuts.jsonl": PROPOSAL }),
    );
    expect(result.code).toBe(1);
    expect(findingLines(result.lines).slice(0, 2)).toEqual([
      "grown proposals 0 1",
      `new proposal module value ${LOW} ${HIGH}`,
    ]);
  });

  test("a new cycle member is found in each edge set separately", () => {
    const result = comparedTrees(CYCLE_TREE, (head) => write(head, { [LOW]: CLOSING_TYPE }));
    expect(findingLines(result.lines).filter((line) => line.startsWith("new cycle"))).toEqual([
      "new cycle member all core/high",
      "new cycle member all core/low",
    ]);
  });

  test("a catalogue change is measured with the head catalogue for both trees", () => {
    const base = {
      ...CYCLE_TREE,
      "docs/module-catalogue.json": catalogue(LOW_ROW),
      [LOW]: CLOSING,
    };
    const result = comparedTrees(base, (head) =>
      write(head, { "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW) }),
    );
    expect(result.code).toBe(0);
    expect(result.lines.at(-1)).toBe("load points 1 added 0 removed 0 findings 0");
  });
});

describe("a shim the saved tree already holds", () => {
  test("is no move: its forwarding edge is in both trees", () => {
    const base = {
      ...CYCLE_TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowold"] }, HIGH_ROW),
      "src/core/lowold/f.ts": shim("../high/h.ts"),
      [LOW]: `import { h } from "../high/h.ts";\nimport { h as old } from "../lowold/f.ts";\nexport const l = 1;\nexport const lh = (): number => h + old;\n`,
    };
    const result = comparedTrees(base, () => {});
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("a relocation into the root of a row in a module cycle", () => {
  test("the files of a feeder unit, with the unit dropped from the row", () => {
    const FEED = "src/core/lowfeed/f.ts";
    const MOVED = "src/core/low/f.ts";
    const base = {
      ...CYCLE_TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowfeed"] }, HIGH_ROW),
      [FEED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowfeed/f.ts";\nexport const h = l + f;\n`,
    };
    const result = comparedTrees(base, (head) =>
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        [MOVED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [FEED]: shim("../low/f.ts"),
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/f.ts";\nexport const h = l + f;\n`,
      }),
    );
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("the files of a flat-root group, with the group dropped from the row", () => {
    const FLAT = "src/core/lowflat.ts";
    const MOVED = "src/core/low/lowflat.ts";
    const base = {
      ...CYCLE_TREE,
      "docs/module-catalogue.json": catalogue(
        { ...LOW_ROW, groups: ["core/lowflat.ts"] },
        HIGH_ROW,
      ),
      [FLAT]: `import { h } from "./high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowflat.ts";\nexport const h = l + f;\n`,
    };
    const result = comparedTrees(base, (head) => {
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        [MOVED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [FLAT]: shim("./low/lowflat.ts"),
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/lowflat.ts";\nexport const h = l + f;\n`,
      });
    });
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("the same move without the shim shows the members as new", () => {
    const FEED = "src/core/lowfeed/f.ts";
    const base = {
      ...CYCLE_TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowfeed"] }, HIGH_ROW),
      [FEED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowfeed/f.ts";\nexport const h = l + f;\n`,
    };
    const result = comparedTrees(base, (head) => {
      remove(head, FEED);
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        "src/core/low/f.ts": `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/f.ts";\nexport const h = l + f;\n`,
      });
    });
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toContain("new cycle member value core/low");
  });
});

describe("a direct plan and the exact comparison", () => {
  const A_MOVED = "src/core/a2/a.ts";
  const A_TEXT = TREE[A]!;
  const MAIN_MOVED = `import { a } from "../core/a2/a.ts";\nexport const main = async (): Promise<unknown> => [a, await import("../core/b/b.ts")];\n`;

  function directPlanFile(): string {
    return planFileOf([{ from: A, to: A_MOVED }]);
  }

  /** The base with `a.ts` moved as the plan says, then `changes` written, compared exactly. */
  function exactAfterMove(changes: Record<string, string> = {}) {
    const head = copyOf(BASE);
    write(head, { [A_MOVED]: A_TEXT, [MAIN]: MAIN_MOVED });
    remove(head, A);
    write(head, changes);
    return run(head, [
      "--measure",
      "--compare",
      saved(BASE),
      "--plan",
      directPlanFile(),
      "--exact",
    ]);
  }

  test("the saved loads read at their mapped successors", () => {
    const head = copyOf(BASE);
    write(head, {
      [A_MOVED]: `import { k } from "../k/k.ts";\nimport type { T } from "../t/t.ts";\nexport const a: T = k;\n`,
      [MAIN]: `import { a } from "../core/a2/a.ts";\nexport const main = async (): Promise<unknown> => [a, await import("../core/b/b.ts")];\n`,
    });
    remove(head, A);
    const result = run(head, ["--measure", "--compare", saved(BASE), "--plan", directPlanFile()]);
    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });

  test("exact holds a relocation that changes nothing equal", () => {
    const result = exactAfterMove();
    expect(result.code).toBe(0);
    expect(result.findings).toEqual([]);
  });

  test("exact is a usage error without a plan", () => {
    expect(compared(BASE, {}, "--exact").code).toBe(2);
  });

  test("exact refuses an added file at a load point", () => {
    const result = exactAfterMove({
      "src/core/k/extra.ts": `export const extra = 1;\n`,
      [A_MOVED]: `import { k } from "../k/k.ts";\nimport { extra } from "../k/extra.ts";\nimport type { T } from "../t/t.ts";\nexport const a: T = k + extra;\n`,
    });
    expect(result.code).toBe(1);
    expect(lines(result.stdout).join("\n")).toContain(`added ${MAIN} src/core/k/extra.ts`);
  });

  test("exact refuses a load that shrinks and a new load point", () => {
    const shrunk = exactAfterMove({
      [A_MOVED]: `import type { T } from "../t/t.ts";\nexport const a: T = 1;\n`,
    });
    expect(shrunk.code).toBe(1);
    expect(lines(shrunk.stdout).join("\n")).toContain(`removed ${MAIN} ${K}`);
    const pointed = exactAfterMove({ "hooks/new.ts": `export const fresh = 1;\n` });
    expect(pointed.code).toBe(1);
    expect(lines(pointed.stdout).join("\n")).toContain("new point hooks/new.ts");
    const head = copyOf(BASE);
    const argv = ["--plan", directPlanFile(), "--exact", "--accept", "x.json"];
    const accepted = run(head, ["--measure", "--compare", saved(BASE), ...argv]);
    expect(accepted.code).toBe(1);
    expect(lines(accepted.stdout)).toContain("accept file x.json");
  });

  test("exact refuses a file the plan moves that stayed, or that loads beside its successor", () => {
    const head = copyOf(BASE);
    const stayed = run(head, [
      "--measure",
      "--compare",
      saved(BASE),
      "--plan",
      directPlanFile(),
      "--exact",
    ]);
    expect(stayed.code).toBe(1);
    expect(lines(stayed.stdout)).toContain(`added ${MAIN} ${A}`);
    expect(lines(stayed.stdout)).toContain(`removed ${MAIN} ${A_MOVED}`);
    const both = exactAfterMove({
      [A]: A_TEXT,
      [MAIN]: `import { a } from "../core/a2/a.ts";\nimport { a as old } from "../core/a/a.ts";\nexport const main = async (): Promise<unknown> => [a, old, await import("../core/b/b.ts")];\n`,
    });
    expect(both.code).toBe(1);
    expect(lines(both.stdout)).toContain(`added ${MAIN} ${A}`);
  });

  test("exact refuses cycle figures that shrink, which the ordinary comparison accepts", () => {
    const base = { ...CYCLE_TREE, [LOW]: CLOSING };
    const open = (head: string): void => write(head, { [LOW]: CYCLE_TREE[LOW]! });
    const plan = planFileOf([{ from: "src/core/unused/x.ts", to: "src/core/unused2/x.ts" }]);
    expect(comparedTrees(base, open, "--plan", plan).code).toBe(0);
    const result = comparedTrees(base, open, "--plan", plan, "--exact");
    expect(result.code).toBe(1);
    expect(result.lines).toContain(`gone proposal module value ${LOW} ${HIGH}`);
    expect(result.lines).toContain("changed unlisted 1 0");
    expect(result.lines).toContain("removed cycle member value core/low");
  });
});
