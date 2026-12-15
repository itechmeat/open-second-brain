import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { ENTRY_FILES, relocate } from "../../scripts/relocate.ts";
import { shimText } from "../../scripts/relocation/syntax.ts";
import { relocationFixtures, snapshotTree, UNTIL } from "../helpers/relocation-tree.ts";
import { astralLetters } from "../helpers/unicode-samples.ts";

const { tree, planFile, plan, run } = relocationFixtures();

const REPO_ROOT = join(import.meta.dir, "..", "..");
const A = "src/cli/a.ts";
const A_NEW = "src/core/moved/a.ts";
const BODY = `export const a = 1;\n`;
const SHIM_A = shimText(A, A_NEW, UNTIL, false);
const OTHER_SHIM = `// relocation-shim: remove when something else\nexport * from "../core/x/y.ts";\n`;

function expectNoWrites(root: string, before: Map<string, string>): void {
  expect(snapshotTree(root)).toEqual(before);
}

describe("invalid plans exit 2 and change nothing", () => {
  const move = { from: A, to: A_NEW };
  const cases: Array<[string, unknown]> = [
    ["an unknown key", { until: UNTIL, moves: [move], extra: 1 }],
    ["no until", { moves: [move] }],
    ["a blank until", { until: "  ", moves: [move] }],
    ["a multi-line until", { until: "one\ntwo", moves: [move] }],
    ["a line separator in until", { until: "one\u2028two", moves: [move] }],
    ["a paragraph separator in until", { until: "one\u2029two", moves: [move] }],
    ["empty moves", { until: UNTIL, moves: [] }],
    ["a NUL character", { until: UNTIL, moves: [{ from: A, to: "src/core/m/b\u0000.ts" }] }],
    ["a quote", { until: UNTIL, moves: [{ from: A, to: 'src/core/m/a"b.ts' }] }],
    [
      "a lone high surrogate in a destination",
      { until: UNTIL, moves: [{ from: A, to: "src/core/m/a\uD800.ts" }] },
    ],
    [
      "a lone low surrogate in a source",
      { until: UNTIL, moves: [{ from: "src/cli/a\uDC00.ts", to: A_NEW }] },
    ],
    [
      "a reversed surrogate pair",
      { until: UNTIL, moves: [{ from: A, to: "src/core/m/a\uDC00\uD800.ts" }] },
    ],
    [
      "destinations that differ only in case",
      {
        until: UNTIL,
        moves: [move, { from: "src/cli/b.ts", to: "src/core/moved/A.ts" }],
      },
    ],
    [
      "a destination below another destination",
      {
        until: UNTIL,
        moves: [move, { from: "src/cli/b.ts", to: `${A_NEW}/b.ts` }],
      },
    ],
    ["a move with an extra key", { until: UNTIL, moves: [{ ...move, why: "x" }] }],
    ["a backslash", { until: UNTIL, moves: [{ from: "src\\cli\\a.ts", to: A_NEW }] }],
    ["a drive prefix", { until: UNTIL, moves: [{ from: "C:/src/a.ts", to: A_NEW }] }],
    ["an empty component", { until: UNTIL, moves: [{ from: "src//cli/a.ts", to: A_NEW }] }],
    ["a leading slash", { until: UNTIL, moves: [{ from: "/src/cli/a.ts", to: A_NEW }] }],
    ["a dot component", { until: UNTIL, moves: [{ from: "src/./cli/a.ts", to: A_NEW }] }],
    ["a dot-dot component", { until: UNTIL, moves: [{ from: "src/cli/../a.ts", to: A_NEW }] }],
    ["a self-move", { until: UNTIL, moves: [{ from: A, to: A }] }],
    ["a repeated source", { until: UNTIL, moves: [move, { from: A, to: "src/core/m/b.ts" }] }],
    [
      "a repeated destination",
      { until: UNTIL, moves: [move, { from: "src/cli/b.ts", to: A_NEW }] },
    ],
    [
      "a destination used as a source",
      { until: UNTIL, moves: [move, { from: A_NEW, to: "src/core/m/c.ts" }] },
    ],
  ];
  test.each(cases)("%s", (_name, value) => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const result = run(root, "move", planFile(value));
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([["", "plan-invalid"]]);
    expect(result.report.moves).toEqual([]);
    expectNoWrites(root, before);
  });

  test("a lone surrogate never reaches the destination another name holds", () => {
    const taken = "src/core/m/a\uFFFD.ts";
    const root = tree({ [A]: BODY, [taken]: "export const taken = 1;\n" });
    const before = snapshotTree(root);
    const result = run(root, "move", plan([A, "src/core/m/a\uD800.ts"]));
    expect(result.exitCode).toBe(2);
    expectNoWrites(root, before);
  });

  test("a letter of two UTF-16 units, a valid surrogate pair, is a valid path", () => {
    const [letter] = astralLetters(1);
    const to = `src/core/m/${letter}.ts`;
    const root = tree({ [A]: BODY });
    const result = run(root, "move", plan([A, to]));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(existsSync(join(root, ...to.split("/")))).toBe(true);
  });

  test("text that is not JSON and a plan that cannot be read", () => {
    const root = tree({ [A]: BODY });
    expect(run(root, "move", planFile(null, "{ not json")).exitCode).toBe(2);
    const missing = join(root, "..", "no-such-plan.json");
    const result = run(root, "check", missing);
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals[0]?.code).toBe("plan-invalid");
  });

  test("bad arguments are usage errors", () => {
    const root = tree({ [A]: BODY });
    const file = planFile(plan([A, A_NEW]));
    for (const argv of [
      ["shift", "--plan", file],
      ["move", "--root", root],
      ["move", "--plan", file, "--bogus"],
      ["move", "--plan"],
      ["move", "--plan", file, "--plan", file],
    ]) {
      const result = relocate(argv, root);
      expect(result.exitCode).toBe(2);
      expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([["", "usage"]]);
    }
  });
});

describe("the ordered classification", () => {
  const cases: Array<[string, Record<string, string>, string, string, string]> = [
    ["a source outside src", { "lib/a.ts": BODY }, "lib/a.ts", A_NEW, "not-source"],
    ["a declaration file", { "src/cli/a.d.ts": BODY }, "src/cli/a.d.ts", A_NEW, "not-source"],
    ["a test file", { "src/cli/a.test.ts": BODY }, "src/cli/a.test.ts", A_NEW, "not-source"],
    ["a destination without .ts", { [A]: BODY }, A, "src/core/moved/a.js", "not-source"],
    ["a destination directly in src", { [A]: BODY }, A, "src/a.ts", "target-invalid"],
    ["a destination in the core flat root", { [A]: BODY }, A, "src/core/a.ts", "target-invalid"],
    [
      "a destination in the brain flat root",
      { [A]: BODY },
      A,
      "src/core/brain/a.ts",
      "target-invalid",
    ],
    ["a shim source with an absent destination", { [A]: SHIM_A }, A, A_NEW, "shim"],
    ["an unrelated shim source", { [A]: OTHER_SHIM, [A_NEW]: BODY }, A, A_NEW, "shim"],
    ["both absent", {}, A, A_NEW, "missing"],
    [
      "a destination with other bytes",
      { [A]: BODY, [A_NEW]: "export const b = 2;\n" },
      A,
      A_NEW,
      "occupied",
    ],
    [
      "a destination shim with a plain source",
      { [A]: BODY, [A_NEW]: OTHER_SHIM },
      A,
      A_NEW,
      "occupied",
    ],
    [
      "a destination shim with a shim source",
      { [A]: SHIM_A, [A_NEW]: OTHER_SHIM },
      A,
      A_NEW,
      "shim",
    ],
    ["a destination shim with an absent source", { [A_NEW]: OTHER_SHIM }, A, A_NEW, "inconsistent"],
    ["a source that differs by letter case", { "src/cli/A.ts": BODY }, A, A_NEW, "missing"],
  ];
  test.each(cases)("%s", (_name, files, from, to, code) => {
    const root = tree(files);
    const before = snapshotTree(root);
    const result = run(root, "move", plan([from, to]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([[from, code]]);
    expect(result.report.moves).toEqual([{ from, to, state: null }]);
    expect(result.report.created).toEqual([]);
    expect(result.report.followUp).toEqual([]);
    expectNoWrites(root, before);
  });

  test("a directory, a symbolic link and a case-only destination are inconsistent", () => {
    const dirSource = tree({ "src/cli/a.ts/inner.txt": "x" });
    expect(run(dirSource, "move", plan([A, A_NEW])).report.refusals[0]?.code).toBe("inconsistent");
    const dirDestination = tree({ [A]: BODY, [`${A_NEW}/inner.txt`]: "x" });
    expect(run(dirDestination, "move", plan([A, A_NEW])).report.refusals[0]?.code).toBe(
      "inconsistent",
    );
    const linked = tree({ "src/cli/real.ts": BODY });
    try {
      symlinkSync(join(linked, "src", "cli", "real.ts"), join(linked, "src", "cli", "a.ts"));
      expect(run(linked, "move", plan([A, A_NEW])).report.refusals[0]?.code).toBe("inconsistent");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    }
    const alias = tree({ [A]: BODY, "src/core/moved/A.ts": "export const z = 0;\n" });
    const before = snapshotTree(alias);
    const result = run(alias, "move", plan([A, A_NEW]));
    expect(result.report.refusals[0]?.code).toBe("inconsistent");
    expectNoWrites(alias, before);
  });

  test("an absent source with a plain destination is removed", () => {
    const root = tree({ [A_NEW]: BODY });
    const before = snapshotTree(root);
    const move = run(root, "move", plan([A, A_NEW]));
    expect(move.exitCode).toBe(1);
    expect(move.report.refusals.map((r) => r.code)).toEqual(["missing"]);
    expect(move.report.moves).toEqual([{ from: A, to: A_NEW, state: "removed" }]);
    for (const command of ["rewrite", "remove"]) {
      const result = run(root, command, plan([A, A_NEW]));
      expect(result.exitCode).toBe(0);
      expect(result.report.refusals).toEqual([]);
      expect(result.report.edited).toEqual([]);
    }
    expectNoWrites(root, before);
  });

  test("every command on a fresh and on a moved move", () => {
    const fresh = tree({ [A]: BODY });
    for (const command of ["rewrite", "remove"]) {
      const result = run(fresh, command, plan([A, A_NEW]));
      expect(result.exitCode).toBe(1);
      expect(result.report.refusals.map((r) => r.code)).toEqual(["not-moved"]);
      expect(result.report.moves[0]?.state).toBe("fresh");
    }
    const moved = tree({ [A]: SHIM_A, [A_NEW]: BODY });
    const before = snapshotTree(moved);
    const again = run(moved, "move", plan([A, A_NEW]));
    expect(again.exitCode).toBe(0);
    expect(again.report.moves[0]?.state).toBe("moved");
    expect([again.report.created, again.report.edited, again.report.removed]).toEqual([[], [], []]);
    expectNoWrites(moved, before);
    expect(run(moved, "rewrite", plan([A, A_NEW])).exitCode).toBe(0);
    const removed = run(moved, "remove", plan([A, A_NEW]));
    expect(removed.exitCode).toBe(0);
    expect(removed.report.removed).toEqual([A]);
  });

  test("a second refused move blocks the first", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const result = run(
      root,
      "move",
      plan([A, A_NEW], ["src/cli/gone.ts", "src/core/moved/gone.ts"]),
    );
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([
      ["src/cli/gone.ts", "missing"],
    ]);
    expectNoWrites(root, before);
  });
});

function refusalOf(files: Record<string, string>, from = A): string | null {
  const root = tree(files);
  const before = snapshotTree(root);
  const result = run(root, "move", plan([from, A_NEW]));
  if (result.exitCode !== 0) expectNoWrites(root, before);
  return result.report.refusals[0]?.code ?? null;
}

describe("what the shim procedure excludes", () => {
  test("a door of a declared unit, and the same file without a declaration", () => {
    const door = "src/core/m/index.ts";
    expect(refusalOf({ [door]: BODY, "src/core/m/module.json": "{}\n" }, door)).toBe("door");
    expect(refusalOf({ [door]: BODY }, door)).toBeNull();
  });

  test("whole and longer paths in package.json and under bin", () => {
    expect(refusalOf({ [A]: BODY, "package.json": `{"scripts":{"x":"bun ${A}"}}\n` })).toBe(
      "entry",
    );
    expect(refusalOf({ [A]: BODY, "package.json": `{"files":["${A}.bak"]}\n` })).toBeNull();
    expect(refusalOf({ [A]: BODY, "bin/run.js": `import("../${A}");\n` })).toBeNull();
    expect(refusalOf({ [A]: BODY, "bin/run.js": `const entry = "${A}";\n` })).toBe("entry");
    expect(refusalOf({ [A]: BODY, "bin/run.js": `const entry = "${A}x";\n` })).toBeNull();
  });

  test("import.meta.main and location reads in code, not in comments or strings", () => {
    expect(refusalOf({ [A]: `if (import.meta.main) run();\n` })).toBe("entry");
    expect(
      refusalOf({ [A]: `// import.meta.main\nexport const s = "import.meta.main";\n` }),
    ).toBeNull();
    expect(refusalOf({ [A]: `export const u = import.meta.url;\n` })).toBe("path-sensitive");
    expect(refusalOf({ [A]: `export const u = import.meta["dir"];\n` })).toBe("path-sensitive");
    expect(refusalOf({ [A]: `export const { url } = import.meta;\n` })).toBe("path-sensitive");
    expect(refusalOf({ [A]: `const m = (import.meta);\nexport const u = m.url;\n` })).toBe(
      "path-sensitive",
    );
    expect(refusalOf({ [A]: `export const t = (import.meta).env;\n` })).toBeNull();
    expect(refusalOf({ [A]: `export const d = __dirname;\n` })).toBe("path-sensitive");
    expect(refusalOf({ [A]: `/* import.meta.url */ export const s = "__filename";\n` })).toBeNull();
    expect(refusalOf({ [A]: `export const o = { __dirname: 1 };\n` })).toBeNull();
  });

  test("literal and computed dynamic imports", () => {
    const b = { "src/cli/b.ts": BODY };
    expect(refusalOf({ ...b, [A]: `export const l = () => import("./b.ts");\n` })).toBeNull();
    expect(
      refusalOf({ ...b, [A]: `const n = "./b.ts";\nexport const l = () => import(n);\n` }),
    ).toBe("path-sensitive");
  });

  test("both protected paths, and entry before path sensitivity", () => {
    for (const path of ENTRY_FILES) {
      expect(refusalOf({ [path]: BODY }, path)).toBe("entry");
    }
    expect(refusalOf({ [A]: `if (import.meta.main) console.log(import.meta.url);\n` })).toBe(
      "entry",
    );
  });

  test("an unresolved or outside import is refused after the other checks", () => {
    expect(refusalOf({ [A]: `import { x } from "./missing.ts";\nexport const a = x;\n` })).toBe(
      "unresolved",
    );
    expect(
      refusalOf({ [A]: `import data from "../../../outside.json";\nexport { data };\n` }),
    ).toBe("unresolved");
  });

  test("every protected entry file exists in the real tree", () => {
    for (const path of ENTRY_FILES)
      expect(existsSync(join(REPO_ROOT, ...path.split("/")))).toBe(true);
  });
});

describe("a plan of the other kind", () => {
  test("a shim plan given to the derivation check is plan-invalid with exit 2", () => {
    const catalogue = `${JSON.stringify({
      modules: [
        {
          name: "core/moved",
          layer: "kernel",
          tier: 1,
          units: ["core/moved"],
          groups: [],
          allow: [],
        },
      ],
    })}\n`;
    const root = tree({ [A]: BODY, "docs/module-catalogue.json": catalogue });
    const before = snapshotTree(root);
    const rulesFile = planFile({
      rows: [],
      explicit: [],
      holds: [],
      resources: [],
      located: [],
      manual: [],
    });
    const result = relocate(
      ["derive", "--rules", rulesFile, "--check", planFile(plan([A, A_NEW])), "--root", root],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expectNoWrites(root, before);
  });

  test("a direct plan given to move is plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const direct = {
      moves: [{ from: A, to: A_NEW }],
      resources: [],
      located: [],
      manual: [],
    };
    const result = run(root, "move", planFile(direct));
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([["", "plan-invalid"]]);
    expectNoWrites(root, before);
  });
});

describe("a direct plan holds its byte form", () => {
  test("a repeated endpoint is plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY, "src/core/old/b.ts": BODY });
    const before = snapshotTree(root);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile({
          moves: [{ from: A, to: A_NEW }],
          resources: [{ from: A, to: "src/core/new/a.txt" }],
          located: [],
          manual: [],
        }),
        "--root",
        root,
      ],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expectNoWrites(root, before);
  });

  test("a source file listed as a resource is plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY, "src/core/old/page.ts": BODY });
    const before = snapshotTree(root);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile({
          moves: [{ from: A, to: A_NEW }],
          resources: [{ from: "src/core/old/page.ts", to: "src/core/new/page.ts" }],
          located: [],
          manual: [],
        }),
        "--root",
        root,
      ],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals).toEqual([
      expect.objectContaining({
        code: "plan-invalid",
        detail: expect.stringContaining("src/core/old/page.ts is a source file"),
      }),
    ]);
    expectNoWrites(root, before);
  });

  test("manual entries out of order are plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile({
          moves: [{ from: A, to: A_NEW }],
          resources: [],
          located: [],
          manual: [
            { file: "tests/z.test.ts", reason: "second in code order" },
            { file: "tests/a.test.ts", reason: "first in code order" },
          ],
        }),
        "--root",
        root,
      ],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expectNoWrites(root, before);
  });
});

describe("a located entry that adjusts its lookup", () => {
  test("is plan-invalid with exit 2 unless manual lists its file", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile({
          moves: [{ from: A, to: A_NEW }],
          resources: [],
          located: [{ file: A, reads: ["src/core/old/data.txt"], adjusts: true }],
          manual: [],
        }),
        "--root",
        root,
      ],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expectNoWrites(root, before);
  });
});

test("a directory created for the fixture is not a plan input", () => {
  const root = tree({ [A]: BODY });
  mkdirSync(join(root, "src", "core", "moved"), { recursive: true });
  const result = run(root, "check", plan([A, A_NEW]));
  expect(result.exitCode).toBe(0);
  expect(result.report.moves).toEqual([{ from: A, to: A_NEW, state: "fresh" }]);
});
