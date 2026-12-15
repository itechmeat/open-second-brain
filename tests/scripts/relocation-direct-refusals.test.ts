/**
 * The direct relocation refusals on synthetic trees (relocation-rules
 * Decision 5 and the reviewed limits): an interrupted run, an old path
 * assembled from segments that no manual entry lists, and a declared
 * destination judged after the move.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import type { DirectPlan, RefusalCode } from "../../scripts/relocation/types.ts";
import { relocationFixtures, readTree, snapshotTree } from "../helpers/relocation-tree.ts";

const { tree, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";

function dplan(
  moves: ReadonlyArray<[string, string]>,
  extra: Partial<DirectPlan> = {},
): DirectPlan {
  return {
    moves: moves.map(([from, to]) => ({ from, to })),
    resources: extra.resources ?? [],
    located: extra.located ?? [],
    manual: extra.manual ?? [],
  };
}

function runDirect(
  root: string,
  plan: DirectPlan | unknown,
  extra: ReadonlyArray<string> = [],
): ReturnType<typeof relocate> {
  const file = typeof plan === "string" ? plan : planFile(plan);
  return relocate(["direct", "--plan", file, "--root", root, ...extra], root);
}

function refused(
  files: Record<string, string>,
  plan: DirectPlan,
  code: RefusalCode,
): ReturnType<typeof relocate> {
  const root = tree(files);
  const before = snapshotTree(root);
  const result = runDirect(root, plan);
  expect(result.exitCode).toBe(1);
  expect(result.report.refusals.map((r) => r.code)).toContain(code);
  expect(snapshotTree(root)).toEqual(before);
  return result;
}

function writeAt(root: string, path: string, text: string): void {
  const target = join(root, ...path.split("/"));
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, text, "utf8");
}

describe("direct refuses an interrupted run", () => {
  test("killed after the new files were written: source and destination both stand", () => {
    const root = tree({
      [A]: BODY,
      "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
    });
    writeAt(root, A_NEW, BODY);
    const before = snapshotTree(root);
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("inconsistent");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("killed after the edited files were written: the destination holds the final text", () => {
    const root = tree({
      [A]: `import { c } from "./c.ts";\nexport const SELF = "${A}";\nexport const a = c;\n`,
      "src/core/old/c.ts": BODY,
      "src/cli/u.ts": `import { a } from "../core/old/a.ts";\nexport const u = a;\n`,
    });
    writeAt(
      root,
      A_NEW,
      `import { c } from "../old/c.ts";\nexport const SELF = "${A_NEW}";\nexport const a = c;\n`,
    );
    writeAt(root, "src/cli/u.ts", `import { a } from "../core/new/a.ts";\nexport const u = a;\n`);
    const before = snapshotTree(root);
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["inconsistent"]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a resource written beside its source is inconsistent, not fresh", () => {
    const root = tree({
      [A]: BODY,
      "src/core/old/data.txt": "payload\n",
    });
    writeAt(root, "src/core/new/data.txt", "payload\n");
    const before = snapshotTree(root);
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], {
        resources: [{ from: "src/core/old/data.txt", to: "src/core/new/data.txt" }],
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("inconsistent");
    expect(snapshotTree(root)).toEqual(before);
  });
});

describe("direct keeps a resource byte for byte", () => {
  test("a resource that imports a moved file is refused, not rewritten", () => {
    refused(
      {
        [A]: BODY,
        "tests/old.ts": `import { x } from "../src/core/old/a.ts";\nexport const y = x;\n`,
      },
      dplan([[A, A_NEW]], { resources: [{ from: "tests/old.ts", to: "tests/new.ts" }] }),
      "resource",
    );
  });

  test("a declaration moved as a resource is refused when its re-key would change it", () => {
    const declaration = {
      layer: "domain",
      tier: 1,
      allow: [] as string[],
      exceptions: [{ imports: "core/brain/shared-a.ts", until: "stale a" }],
    };
    refused(
      {
        "src/core/alpha/module.json": `${JSON.stringify(declaration, null, 2)}\n`,
        "src/core/alpha/main.ts": `export const m = 1;\n`,
        "src/core/brain/shared-a.ts": BODY,
      },
      dplan([["src/core/brain/shared-a.ts", "src/core/beta/shared-a.ts"]], {
        resources: [{ from: "src/core/alpha/module.json", to: "src/core/gamma/module.json" }],
      }),
      "resource",
    );
  });
});

describe("direct refuses assembled old paths it cannot rewrite", () => {
  test("a test that joins the segments of a moved file", () => {
    refused(
      {
        [A]: BODY,
        "tests/census.test.ts": `import { join } from "node:path";\nexport const p = join("src", "core", "old", "a.ts");\n`,
      },
      dplan([[A, A_NEW]]),
      "unresolved-reference",
    );
  });

  test("the same join behind a non-literal root", () => {
    refused(
      {
        [A]: BODY,
        "tests/census.test.ts": `import { join } from "node:path";\nexport const p = join(ROOT, "src", "core", "old", "a.ts");\n`,
      },
      dplan([[A, A_NEW]]),
      "unresolved-reference",
    );
  });

  test("a test that names a moved file by its path under src", () => {
    const result = refused(
      {
        [A]: BODY,
        "tests/census.test.ts": `const src = (rel: string) => rel;\nexport const p = src("core/old/a.ts");\n`,
      },
      dplan([[A, A_NEW]]),
      "unresolved-reference",
    );
    expect(result.report.refusals[0]?.detail).toContain(A);
  });

  test("a path under src listed as manual lets the run proceed", () => {
    const root = tree({
      [A]: BODY,
      "tests/census.test.ts": `const src = (rel: string) => rel;\nexport const p = src("core/old/a.ts");\n`,
    });
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], {
        manual: [{ file: "tests/census.test.ts", reason: "names its path under src" }],
      }),
    );
    expect(result.exitCode).toBe(0);
  });

  test("the same file listed as manual lets the run proceed", () => {
    const root = tree({
      [A]: BODY,
      "tests/census.test.ts": `import { join } from "node:path";\nexport const p = join("src", "core", "old", "a.ts");\n`,
    });
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], {
        manual: [{ file: "tests/census.test.ts", reason: "assembles its path by hand" }],
      }),
    );
    expect(result.exitCode).toBe(0);
  });
});

describe("direct reads a moved file under its old path in the plan", () => {
  test("a moved file listed as manual may assemble the path of a moved resource", () => {
    const data = "src/core/old/data.txt";
    const root = tree({
      [A]: `import { join } from "node:path";\nexport const p = join(ROOT, "src", "core", "old", "data.txt");\n`,
      [data]: "payload\n",
    });
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], {
        resources: [{ from: data, to: "src/core/new/data.txt" }],
        located: [{ file: A, reads: [data], adjusts: true }],
        manual: [{ file: A, reason: "assembles its lookup by hand" }],
      }),
    );
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a read that is missing is a resource refusal, also when the move changes directory", () => {
    refused(
      { [A]: `export const LOOKUP = "./web/deleted.png";\n` },
      dplan([[A, "src/core/new/deeper/a.ts"]], {
        located: [{ file: A, reads: ["src/core/old/web/deleted.png"], adjusts: false }],
      }),
      "resource",
    );
  });
});

describe("direct judges every file of a directory a moved file reads", () => {
  const PAGE = "src/core/old/page.ts";
  const WEB = "src/core/old/web";
  const files = {
    [PAGE]: `export const LOOKUP = "./web";\n`,
    [`${WEB}/a.txt`]: "a\n",
    [`${WEB}/z.txt`]: "z\n",
  };
  const plan = (resources: ReadonlyArray<[string, string]>): DirectPlan =>
    dplan([[PAGE, "src/core/new/page.ts"]], {
      resources: resources.map(([from, to]) => ({ from, to })),
      located: [{ file: PAGE, reads: [WEB], adjusts: false }],
    });

  test.each([
    [
      "one file mapped elsewhere",
      [
        ["a.txt", "src/core/new/web/a.txt"],
        ["z.txt", "src/core/elsewhere/z.txt"],
      ],
    ],
    ["one file the plan leaves behind", [["a.txt", "src/core/new/web/a.txt"]]],
  ] as const)("a directory read with %s is path-sensitive", (_, resources) => {
    refused(files, plan(resources.map(([name, to]) => [`${WEB}/${name}`, to])), "path-sensitive");
  });

  test("a directory read whose whole population keeps its relative paths is accepted", () => {
    const root = tree(files);
    const names = ["a.txt", "z.txt"];
    const result = runDirect(
      root,
      plan(names.map((name) => [`${WEB}/${name}`, `src/core/new/web/${name}`])),
    );
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});

describe("direct judges a declared destination after the move", () => {
  test("an importer that moves into the same module in the same plan is inside it", () => {
    const root = tree({
      [A]: BODY,
      "src/core/alpha/index.ts": BODY,
      "src/core/alpha/module.json": "{}\n",
      "src/core/old/b.ts": `import { x } from "./a.ts";\nexport const b = x;\n`,
    });
    const result = runDirect(
      root,
      dplan([
        [A, "src/core/alpha/a.ts"],
        ["src/core/old/b.ts", "src/core/alpha/b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/alpha/b.ts")).toContain(`from "./a.ts"`);
  });
});
