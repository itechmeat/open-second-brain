import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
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
});

/** Run git in `root` with its own identity and no configuration of the user. */
function git(root: string, args: ReadonlyArray<string>): void {
  const result = spawnSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { cwd: root, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } },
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
