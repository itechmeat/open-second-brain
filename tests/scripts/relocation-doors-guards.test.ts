import { describe, expect, test } from "bun:test";

import { readCatalogue } from "../../scripts/boundaries/catalogue.ts";
import { readDeclarations } from "../../scripts/boundaries/declarations.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { plannedModules } from "../../scripts/boundaries/planned.ts";
import { validateShims } from "../../scripts/boundaries/shims.ts";
import { SourceFactsCollector } from "../../scripts/boundaries/source-facts.ts";
import { verifyRetargets } from "../../scripts/relocation/door-verify.ts";
import { parseSource, resolvedPath, specifierSites } from "../../scripts/relocation/syntax.ts";
import type { DoorsKeepReason } from "../../scripts/relocation/types.ts";
import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import {
  doorsFixtures,
  doorsReport,
  keptOf,
  PATHS_DOOR,
  PATHS_TIME,
  readTree,
  snapshotTree,
  TIME_SHIM,
} from "../helpers/relocation-doors.ts";

const { doorsTree, runDoors } = doorsFixtures();

const USER = `import { now } from "../core/brain/time.ts";\nexport const u = now;\n`;

/**
 * Run the command on `root` and require that it succeeds, leaves
 * `importer` as written, retargets none of its statements and keeps
 * exactly one of them under `reason`.
 */
function expectStays(root: string, importer: string, reason: DoorsKeepReason): void {
  const before = readTree(root, importer);
  const result = runDoors(root);
  const report = doorsReport(result);
  expect(result.exitCode).toBe(0);
  expect(readTree(root, importer)).toBe(before);
  expect(report.retargeted.filter((entry) => entry.importer === importer)).toEqual([]);
  expect(keptOf(report, importer).map((entry) => entry.reason)).toEqual([reason]);
}

describe("withheld names stay", () => {
  test("a name the door withholds keeps the whole statement", () => {
    const root = doorsTree({
      "src/cli/user.ts": `import { isoSecond } from "../core/brain/time.ts";\nexport const u = isoSecond;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { isoSecond } from "../core/brain/time.ts";\nexport const u = isoSecond;\n`,
    );
    expect(report.kept).toContainEqual({
      importer: "src/cli/user.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      reason: "withheld",
      names: ["isoSecond"],
    });
    const graph = buildGraph(root);
    const toInner = [...graph.edges, ...graph.importerEdges].filter(
      (edge) =>
        !edge.external && edge.from === "src/cli/user.ts" && edge.to === "src/core/paths/time.ts",
    );
    expect(toInner).toEqual([]);
  });

  test("one statement with a forwarded and a withheld name stays whole", () => {
    const text = `import { now, isoSecond } from "../core/brain/time.ts";\nexport const u = [now, isoSecond];\n`;
    const root = doorsTree({ "src/cli/user.ts": text });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(keptOf(report, "src/cli/user.ts")).toEqual([
      {
        importer: "src/cli/user.ts",
        line: 1,
        oldTarget: TIME_SHIM,
        reason: "withheld",
        names: ["isoSecond"],
      },
    ]);
  });

  test("a value requested from a type export stays", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport type { Shape } from "./time.ts";\n`,
      "src/cli/user.ts": `import { Shape } from "../core/brain/time.ts";\nexport const s = Shape;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { Shape } from "../core/brain/time.ts";\nexport const s = Shape;\n`,
    );
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["withheld"]);
    expect(keptOf(report, "src/cli/user.ts")[0]?.names).toEqual(["Shape"]);
  });

  test("an aliased forwarder export stays withheld under the exported name", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { isoSecond } from "./time.ts";\n`,
      "src/core/loose/fwd.ts": `export { now as isoSecond } from "../paths/index.ts";\n`,
      "src/cli/user.ts": `import { isoSecond } from "../core/loose/fwd.ts";\nexport const u = isoSecond;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { isoSecond } from "../core/loose/fwd.ts";\nexport const u = isoSecond;\n`,
    );
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["withheld"]);
    expect(keptOf(report, "src/cli/user.ts")[0]?.names).toEqual(["isoSecond"]);
  });

  test("a name the door defines itself retargets through its forwarder", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport const own = 1;\n`,
      "src/core/loose/fwd.ts": `export { own } from "../paths/index.ts";\n`,
      "src/cli/user.ts": `import { own } from "../core/loose/fwd.ts";\nexport const u = own;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { own } from "../core/paths/index.ts";\nexport const u = own;\n`,
    );
    expect(keptOf(report, "src/cli/user.ts")).toEqual([]);
  });

  test("a name the door re-exports with a star retargets through its forwarder", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport * from "./extra.ts";\n`,
      "src/core/paths/extra.ts": `export const extra = 1;\n`,
      "src/core/loose/fwd.ts": `export { extra } from "../paths/index.ts";\n`,
      "src/cli/user.ts": `import { extra } from "../core/loose/fwd.ts";\nexport const u = extra;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { extra } from "../core/paths/index.ts";\nexport const u = extra;\n`,
    );
    expect(keptOf(report, "src/cli/user.ts")).toEqual([]);
  });
});

describe("forms the door cannot serve stay", () => {
  test("a rest element in a destructured dynamic import stays as form", () => {
    const text =
      `const { now, ...rest } = await import("../core/brain/time.ts");\n` +
      `export const u = [now, rest];\n`;
    const root = doorsTree({ "src/cli/user.ts": text });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(keptOf(report, "src/cli/user.ts")).toEqual([
      { importer: "src/cli/user.ts", line: 1, oldTarget: TIME_SHIM, reason: "form", names: [] },
    ]);
  });

  test("a computed key in a destructured dynamic import stays as form", () => {
    const text = `const key = "now";\nconst { [key]: now } = await import("../core/brain/time.ts");\nexport const u = now;\n`;
    expectStays(doorsTree({ "src/cli/user.ts": text }), "src/cli/user.ts", "form");
  });

  test("default, namespace, side-effect, star, dynamic and type-query forms stay", () => {
    const text = [
      `import def from "../core/brain/time.ts";`,
      `import * as ns from "../core/brain/time.ts";`,
      `import "../core/brain/time.ts";`,
      `export * from "../core/brain/time.ts";`,
      `const p = import("../core/brain/time.ts");`,
      `export type X = import("../core/brain/time.ts").Shape;`,
      `export const u = [def, ns, p];`,
      ``,
    ].join("\n");
    const root = doorsTree({ "src/cli/user.ts": text });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual([
      "form",
      "form",
      "form",
      "form",
      "form",
      "form",
    ]);
    expect(report.retargeted).toEqual([]);
  });
});

describe("test imports of inner files stay", () => {
  test("a test reaches an inner file by name and by namespace as test-inner", () => {
    const text =
      `import { now } from "../src/core/paths/time.ts";\n` +
      `import * as t from "../src/core/paths/time.ts";\n` +
      `export const u = [now, t];\n`;
    const root = doorsTree({ "tests/user.test.ts": text });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "tests/user.test.ts")).toBe(text);
    expect(keptOf(report, "tests/user.test.ts").map((entry) => [entry.line, entry.reason])).toEqual(
      [
        [1, "test-inner"],
        [2, "test-inner"],
      ],
    );
    expect(keptOf(report, "tests/user.test.ts")[0]?.names).toEqual(["now"]);
  });
});

describe("declaration reasons stay", () => {
  test("an importer whose declaration lacks the door stays", () => {
    const a = `import { now } from "../brain/time.ts";\nexport const a = now;\n`;
    const b = `import { now } from "../brain/time.ts";\nexport const b = now;\n`;
    const root = doorsTree({
      "src/core/sessions/module.json": declaration("domain", [], {
        exceptions: [
          {
            imports: "core/brain/time.ts",
            until: "core/paths claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/sessions/a.ts": a,
      "src/core/sessions/b.ts": b,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/sessions/a.ts")).toBe(a);
    expect(readTree(root, "src/core/sessions/b.ts")).toBe(b);
    expect(keptOf(report, "src/core/sessions/a.ts").map((entry) => entry.reason)).toEqual([
      "declaration",
    ]);
    expect(keptOf(report, "src/core/sessions/b.ts").map((entry) => entry.reason)).toEqual([
      "declaration",
    ]);
    expect(report.retargeted).toEqual([]);
  });

  test("a module that reaches the importer and would reach a forbidden external stays", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { heavy } from "./heavy.ts";\n`,
      "src/core/paths/heavy.ts": `import { spawn } from "node:child_process";\nexport const heavy = (): typeof spawn => spawn;\n`,
      "src/core/sessions/module.json": declaration("domain", [], {
        forbidExternal: ["node:child_process"],
        exceptions: [
          {
            imports: "core/loose/u.ts",
            until: "a module claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/sessions/open.ts": `import { u } from "../loose/u.ts";\nexport const open = u;\n`,
      "src/core/loose/u.ts": `import { now } from "../brain/time.ts";\nexport const u = now;\n`,
    });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/core/loose/u.ts")).toBe(
      `import { now } from "../brain/time.ts";\nexport const u = now;\n`,
    );
    expect(keptOf(report, "src/core/loose/u.ts").map((entry) => entry.reason)).toEqual([
      "declaration",
    ]);
  });

  test("an importer inside the module whose shim needs its exception stays", () => {
    const root = doorsTree({
      "src/core/paths/module.json": declaration("kernel", [], {
        exceptions: [
          {
            imports: "core/brain/time.ts",
            until: "core/paths claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/paths/local.ts": `import { now } from "../brain/time.ts";\nexport const mine = now;\n`,
    });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/core/paths/local.ts")).toBe(
      `import { now } from "../brain/time.ts";\nexport const mine = now;\n`,
    );
    expect(keptOf(report, "src/core/paths/local.ts").map((entry) => entry.reason)).toEqual([
      "declaration",
    ]);
  });

  test("two importers of one exception keep the first and retarget the other", () => {
    const a = `import { now } from "../brain/time.ts";\nexport const a = now;\n`;
    const b = `import { now } from "../brain/time.ts";\nexport const b = now;\n`;
    const root = doorsTree({
      "src/core/sessions/module.json": declaration("domain", ["core/paths"], {
        exceptions: [
          {
            imports: "core/brain/time.ts",
            until: "core/paths claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/sessions/a.ts": a,
      "src/core/sessions/b.ts": b,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/sessions/a.ts")).toBe(a);
    expect(readTree(root, "src/core/sessions/b.ts")).toBe(
      `import { now } from "../paths/index.ts";\nexport const b = now;\n`,
    );
    expect(keptOf(report, "src/core/sessions/a.ts").map((entry) => entry.reason)).toEqual([
      "declaration",
    ]);
    expect(report.retargeted).toContainEqual({
      importer: "src/core/sessions/b.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      door: PATHS_DOOR,
    });
  });
});

describe("boundary reasons stay", () => {
  test("a direction fault to a door in an entry unit stays", () => {
    const root = doorsTree({
      "src/cli/module.json": declaration("composition"),
      "src/cli/index.ts": `export { run } from "./run.ts";\n`,
      "src/cli/run.ts": `export const run = 1;\n`,
      "src/core/brain/cli-shim.ts":
        `// relocation-shim: remove when the importers of the fixture are rewritten\n` +
        `export * from "../../cli/run.ts";\n`,
      "src/core/loose/u.ts": `import { run } from "../brain/cli-shim.ts";\nexport const u = run;\n`,
    });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/core/loose/u.ts")).toBe(
      `import { run } from "../brain/cli-shim.ts";\nexport const u = run;\n`,
    );
    expect(keptOf(report, "src/core/loose/u.ts").map((entry) => entry.reason)).toEqual([
      "boundary",
    ]);
  });
});

describe("load reasons stay", () => {
  test("a door whose reach adds a forbidden external stays", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { heavy } from "./heavy.ts";\n`,
      "src/core/paths/heavy.ts": `import { spawn } from "node:child_process";\nexport const heavy = (): typeof spawn => spawn;\n`,
      "src/cli/user.ts": USER,
    });
    const report = doorsReport(runDoors(root));
    expect(readTree(root, "src/cli/user.ts")).toBe(USER);
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["load"]);
  });

  test("a door that adds a file outside its own module stays", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { heavy } from "../loose/heavy.ts";\n`,
      "src/core/loose/heavy.ts": `export const heavy = 1;\n`,
      "src/cli/user.ts": USER,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER);
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["load"]);
  });

  test("a forwarder that stops loading a bare external stays", () => {
    const fwd =
      `import { now } from "../paths/index.ts";\n` +
      `import { helper } from "./helper.ts";\n` +
      `export { now };\nexport const use = helper;\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/core/loose/helper.ts": `import pad from "left-pad";\nexport const helper = (): string => typeof pad;\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/loose/fwd.ts")).toBe(fwd);
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["load"]);
  });

  test("a mixed forwarder with a top-level call stays", () => {
    const fwd = `import { now } from "../paths/index.ts";\nexport { now };\nconsole.log(now);\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a mixed forwarder with a side-effect import stays", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts": `import { now } from "../paths/index.ts";\nimport "./setup.ts";\nexport { now };\n`,
      "src/core/loose/setup.ts": `export const s = 1;\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a file that only the forwarder loads with an effect stays", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts":
        `import { now } from "../paths/index.ts";\n` +
        `import { helper } from "./helper.ts";\n` +
        `export { now };\nexport const use = (): string => helper();\n`,
      "src/core/loose/helper.ts": `export const helper = (): string => "h";\nconsole.log("load");\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a forwarder outside src that alone loads a source file with an effect stays", () => {
    const root = doorsTree({
      "hooks/lib/fwd.ts":
        `import { now } from "../../src/core/paths/index.ts";\n` +
        `import { boot } from "../../src/core/loose/boot.ts";\n` +
        `export { now };\nexport const b = boot;\n`,
      "src/core/loose/boot.ts": `export const boot = 1;\nconsole.log("boot");\n`,
      "hooks/user.ts": `import { now } from "./lib/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "hooks/user.ts", "load");
  });

  test.each([
    ["a helper beside it", `import { boot } from "./boot.ts";\n`],
    ["a package", `import boot from "left-pad";\n`],
  ])("a forwarder outside src that loads %s the graph does not record stays", (_, helper) => {
    const root = doorsTree({
      "hooks/lib/fwd.ts":
        `import { now } from "../../src/core/paths/index.ts";\n` +
        helper +
        `export { now };\nexport const b = boot;\n`,
      "hooks/lib/boot.ts": `export const boot = 1;\nconsole.log("boot");\n`,
      "hooks/user.ts": `import { now } from "./lib/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "hooks/user.ts", "load");
  });

  test("a forwarder outside src whose door reaches another module retargets", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { heavy } from "../loose/heavy.ts";\n`,
      "src/core/loose/heavy.ts": `export const heavy = 1;\n`,
      "hooks/lib/fwd.ts": `export { now } from "../../src/core/paths/index.ts";\n`,
      "hooks/user.ts": `import { now } from "./lib/fwd.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "hooks/user.ts")).toBe(
      `import { now } from "../src/core/paths/index.ts";\nexport const u = now;\n`,
    );
    expect(keptOf(report, "hooks/user.ts")).toEqual([]);
    expect(report.retargeted).toContainEqual({
      importer: "hooks/user.ts",
      line: 1,
      oldTarget: "hooks/lib/fwd.ts",
      door: PATHS_DOOR,
    });
  });

  test.each([
    ["a heritage call", `export class Boot extends base() {}\n`],
    ["a computed member name", `export class Boot {\n  [key()] = 1;\n}\n`],
  ])("a mixed forwarder whose class evaluates %s stays", (_, classText) => {
    const fwd =
      `import { now } from "../paths/index.ts";\n` +
      `const base = (): typeof Object => Object;\n` +
      `const key = (): string => "k";\n` +
      classText +
      `export { now };\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });
});

describe("cycle reasons stay", () => {
  test("a target module file that reaches the importer by a type edge stays", () => {
    const user =
      `import { now } from "../core/brain/time.ts";\n` +
      `export interface X {\n  readonly v: number;\n}\nexport const u = now;\n`;
    const root = doorsTree({
      "docs/module-catalogue.json": null,
      "src/core/paths/time.ts":
        `import type { X } from "../../cli/user.ts";\n` +
        `export const now = (): string => "now";\n` +
        `export interface Shape {\n  readonly x: X;\n}\n`,
      "src/cli/user.ts": user,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(user);
    expect(keptOf(report, "src/cli/user.ts").map((entry) => entry.reason)).toEqual(["cycle"]);
  });

  test("a door planned module that reaches a different importer planned module stays", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel" },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "src/core/paths/time.ts":
        `import type { Other } from "../../cli/other.ts";\n` +
        `export const now = (): string => "now";\n` +
        `export interface Shape {\n  readonly o: Other;\n}\n`,
      "src/cli/other.ts": `export interface Other {\n  readonly v: number;\n}\n`,
      "src/cli/user.ts": USER,
    });
    expectStays(root, "src/cli/user.ts", "cycle");
  });

  test("an importer in the door planned module with no file reach retargets", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue({
        name: "core/paths",
        layer: "kernel",
        units: ["core/paths", "core/loose"],
      }),
      "src/core/paths/time.ts":
        `import type { Other } from "../loose/other.ts";\n` +
        `export const now = (): string => "now";\n` +
        `export interface Shape {\n  readonly o: Other;\n}\n`,
      "src/core/loose/other.ts": `export interface Other {\n  readonly v: number;\n}\n`,
      "src/core/loose/u.ts": `import { now } from "../brain/time.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/loose/u.ts")).toBe(
      `import { now } from "../paths/index.ts";\nexport const u = now;\n`,
    );
  });
});

describe("verification before writing", () => {
  test("two retargets that together close a cycle refuse and write nothing", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": null,
      "src/core/aaa/module.json": declaration("kernel"),
      "src/core/aaa/index.ts": `export { a1 } from "./a1.ts";\nexport type { A2 } from "./a2.ts";\n`,
      "src/core/aaa/a1.ts": `export const a1 = 1;\n`,
      "src/core/aaa/a2.ts": `import type { Y } from "../../cli/y.ts";\nexport interface A2 {\n  readonly y: Y;\n}\n`,
      "src/core/bbb/module.json": declaration("kernel"),
      "src/core/bbb/index.ts": `export { b1 } from "./b1.ts";\nexport type { B2 } from "./b2.ts";\n`,
      "src/core/bbb/b1.ts": `export const b1 = 1;\n`,
      "src/core/bbb/b2.ts": `import type { X } from "../../cli/x.ts";\nexport interface B2 {\n  readonly x: X;\n}\n`,
      "src/core/brain/sa.ts":
        `// relocation-shim: remove when the importers of the fixture are rewritten\n` +
        `export * from "../aaa/a1.ts";\n`,
      "src/core/brain/sb.ts":
        `// relocation-shim: remove when the importers of the fixture are rewritten\n` +
        `export * from "../bbb/b1.ts";\n`,
      "src/cli/x.ts": `import { a1 } from "../core/brain/sa.ts";\nexport interface X {\n  readonly v: number;\n}\nexport const xv = a1;\n`,
      "src/cli/y.ts": `import { b1 } from "../core/brain/sb.ts";\nexport interface Y {\n  readonly v: number;\n}\nexport const yv = b1;\n`,
    });
    const before = snapshotTree(root);
    const result = runDoors(root, [
      "--from",
      "src/core/brain/sa.ts",
      "--from",
      "src/core/brain/sb.ts",
    ]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(snapshotTree(root)).toEqual(before);
    expect(report.refusals.map((entry) => entry.detail).join("\n")).toContain("src/cli/x.ts:1");
    expect(report.refusals.map((entry) => entry.detail).join("\n")).toContain("src/cli/y.ts:1");
  });

  test("a new module cycle names the statements that close it", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/aaa", layer: "kernel", allow: ["core/bbb"] },
        { name: "core/bbb", layer: "kernel", allow: ["core/aaa"] },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "src/core/aaa/module.json": declaration("kernel", ["core/bbb"], {
        exceptions: [
          {
            imports: "core/brain/sb.ts",
            until: "core/bbb claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/aaa/index.ts": `export { a1 } from "./a1.ts";\n`,
      "src/core/aaa/a1.ts": `export const a1 = 1;\n`,
      "src/core/aaa/a2.ts": `import { b1 } from "../brain/sb.ts";\nexport const a2 = b1;\n`,
      "src/core/aaa/a3.ts": `import { b1 } from "../brain/sb.ts";\nexport const a3 = b1;\n`,
      "src/core/bbb/module.json": declaration("kernel", ["core/aaa"], {
        exceptions: [
          {
            imports: "core/brain/sa.ts",
            until: "core/aaa claims this file and the import uses its door",
          },
        ],
      }),
      "src/core/bbb/index.ts": `export { b1 } from "./b1.ts";\n`,
      "src/core/bbb/b1.ts": `import { a1 } from "../brain/sa.ts";\nexport const b1 = a1;\n`,
      "src/core/bbb/b2.ts": `import { a1 } from "../brain/sa.ts";\nexport const b2 = a1;\n`,
      "src/core/brain/sa.ts": shim("../aaa/a1.ts"),
      "src/core/brain/sb.ts": shim("../bbb/b1.ts"),
    });
    const before = snapshotTree(root);
    const result = runDoors(root, [
      "--from",
      "src/core/brain/sa.ts",
      "--from",
      "src/core/brain/sb.ts",
    ]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(snapshotTree(root)).toEqual(before);
    const moduleCycle = report.refusals
      .map((entry) => entry.detail)
      .filter((detail) => detail.includes("new module cycle"))
      .join("\n");
    expect(moduleCycle).toContain("src/core/aaa/a3.ts:1");
    expect(moduleCycle).toContain("src/core/bbb/b2.ts:1");
    expect(moduleCycle).not.toContain("(none)");
  });

  test("the D1 refusal names a hand-built edge to a non-door file", () => {
    const user = `import { now } from "../core/paths/time.ts";\nexport const u = now;\n`;
    const root = doorsTree({ "src/cli/user.ts": user });
    const collector = new SourceFactsCollector();
    const graph = buildGraph(root, { visit: collector.visit });
    const modules = readDeclarations(root, graph, []);
    const declaredSet = new Set(modules.map((module) => module.name));
    const shims = validateShims(root, graph, collector.facts, null, []);
    const catalogueRead = readCatalogue(root);
    const plannedOf =
      "catalogue" in catalogueRead
        ? plannedModules(graph, catalogueRead.catalogue).moduleOf
        : new Map<string, string>();
    const site = specifierSites(parseSource("src/cli/user.ts", user)).find(
      (entry) => entry.specifier === "../core/paths/time.ts",
    )!;
    const result = verifyRetargets({
      root,
      graph,
      modules,
      declaredSet,
      shims,
      facts: collector.facts,
      texts: new Map([["src/cli/user.ts", user]]),
      retargets: [
        {
          importer: "src/cli/user.ts",
          line: 1,
          oldTarget: PATHS_TIME,
          target: PATHS_TIME,
          site,
          names: ["now"],
        },
      ],
      kept: [],
      plannedOf,
    });
    expect(result.refusals).toHaveLength(1);
    expect(result.refusals[0]?.code).toBe("verification");
    expect(result.refusals[0]?.detail).toBe(
      "new D1 edge src/cli/user.ts -> src/core/paths/time.ts; statements: src/cli/user.ts:1",
    );
  });

  test("two retargets that together empty an allow entry refuse and write nothing", () => {
    const a = `import { now } from "../loose/time-shim.ts";\nexport const a = now;\n`;
    const b = `import { now } from "../loose/time-shim.ts";\nexport const b = now;\n`;
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel" },
        { name: "core/loose", layer: "kernel" },
        { name: "core/sessions", layer: "domain", allow: ["core/loose", "core/paths"] },
      ),
      "src/core/loose/module.json": declaration("kernel"),
      "src/core/loose/index.ts": `export { helper } from "./helper.ts";\n`,
      "src/core/loose/helper.ts": `export const helper = 1;\n`,
      "src/core/loose/time-shim.ts": shim("../paths/time.ts"),
      "src/core/sessions/module.json": declaration("domain", ["core/loose", "core/paths"]),
      "src/core/sessions/a.ts": a,
      "src/core/sessions/b.ts": b,
    });
    const before = snapshotTree(root);
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(snapshotTree(root)).toEqual(before);
    expect(report.refusals).toEqual([
      {
        from: "",
        code: "verification",
        detail:
          "new finding forbidden M2 src/core/sessions/module.json -> core/loose: allow lists it and no file of the module imports it; statements: src/core/sessions/a.ts:1, src/core/sessions/b.ts:1",
      },
    ]);
  });

  test("the verification refusal names a hand-built edge with a direction fault", () => {
    const root = doorsTree({
      "src/cli/module.json": declaration("composition"),
      "src/cli/index.ts": `export { run } from "./run.ts";\n`,
      "src/cli/run.ts": `export const run = 1;\n`,
      "src/core/brain/cli-shim.ts":
        `// relocation-shim: remove when the importers of the fixture are rewritten\n` +
        `export * from "../../cli/run.ts";\n`,
      "src/core/loose/u.ts": `import { run } from "../brain/cli-shim.ts";\nexport const u = run;\n`,
    });
    const collector = new SourceFactsCollector();
    const graph = buildGraph(root, { visit: collector.visit });
    const modules = readDeclarations(root, graph, []);
    const declaredSet = new Set(modules.map((module) => module.name));
    const shims = validateShims(root, graph, collector.facts, null, []);
    const text = readTree(root, "src/core/loose/u.ts")!;
    const site = specifierSites(parseSource("src/core/loose/u.ts", text))[0]!;
    const result = verifyRetargets({
      root,
      graph,
      modules,
      declaredSet,
      shims,
      facts: collector.facts,
      texts: new Map([["src/core/loose/u.ts", text]]),
      retargets: [
        {
          importer: "src/core/loose/u.ts",
          line: 1,
          oldTarget: "src/core/brain/cli-shim.ts",
          target: "src/cli/index.ts",
          site,
          names: ["run"],
        },
      ],
      kept: [],
      plannedOf: new Map(),
    });
    expect(result.refusals).toEqual([
      {
        from: "",
        code: "verification",
        detail:
          "new finding Y2 src/core/loose/u.ts -> src/cli/index.ts; statements: src/core/loose/u.ts:1",
      },
    ]);
  });
});

describe("review regression guards", () => {
  test("a destructured local binding in a forwarder counts as an effect", () => {
    const fwd = `import { now } from "../paths/index.ts";\nexport { now };\nconst copy = now;\nconst { value } = copy;\nexport const use = value;\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a source forwarder with an unrecorded extensionless load stays", () => {
    const fwd = `export { now } from "../paths/index.ts";\nexport { helper } from "./helper";\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/core/loose/helper.ts": `export const helper = 1;\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a source forwarder with an extensionless load recorded only as dynamic stays", () => {
    const fwd =
      `export { now } from "../paths/index.ts";\n` +
      `export { helper } from "./helper";\n` +
      `const lazy = () => import("./helper.ts");\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": fwd,
      "src/core/loose/helper.ts": `export const helper = 1;\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a dynamic import of the old path is not an eager load of the door", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { init } from "../loose/init.ts";\n`,
      "src/core/paths/time.ts": `export const now = async (): Promise<unknown> => import("../loose/init.ts");\n`,
      "src/core/loose/init.ts": `export const init = 1;\nconsole.log("init");\n`,
      "src/cli/user.ts": USER,
    });
    expectStays(root, "src/cli/user.ts", "load");
  });

  test("a module file importing its own door through a shim stays", () => {
    const root = doorsTree({
      "src/core/paths/old.ts": shim("./index.ts"),
      "src/core/paths/local.ts": `import { now } from "./old.ts";\nexport const mine = now;\n`,
    });
    expectStays(root, "src/core/paths/local.ts", "boundary");
  });

  test("a module file importing a forwarder of its own door stays boundary", () => {
    const local = `import { now } from "../loose/fwd.ts";\nexport const mine = now;\n`;
    const root = doorsTree({
      "src/core/loose/fwd.ts": `export { now } from "../paths/index.ts";\n`,
      "src/core/paths/local.ts": local,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/paths/local.ts")).toBe(local);
    expect(keptOf(report, "src/core/paths/local.ts").map((entry) => entry.reason)).toEqual([
      "boundary",
    ]);
  });

  test("verification refuses a domain door that adds an inner file to a load point", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/sessions", layer: "domain" },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "src/core/sessions/module.json": declaration("domain"),
      "src/core/sessions/index.ts": `export { now } from "./time.ts";\nexport { extra } from "./extra.ts";\n`,
      "src/core/sessions/time.ts": `export const now = (): string => "now";\n`,
      "src/core/sessions/extra.ts": `export const extra = 1;\n`,
      "src/core/brain/sess.ts": shim("../sessions/time.ts"),
      "src/cli/main.ts": `import { now } from "../core/brain/sess.ts";\nexport const u = now;\n`,
    });
    const before = snapshotTree(root);
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(snapshotTree(root)).toEqual(before);
    expect(report.refusals.map((entry) => entry.detail).join("\n")).toContain(
      "new load src/cli/main.ts adds",
    );
  });

  test("an extensionless dynamic import of a domain inner file retargets to its door", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/sessions", layer: "domain" },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "src/core/sessions/module.json": declaration("domain"),
      "src/core/sessions/index.ts": `export { now } from "./time.ts";\n`,
      "src/core/sessions/time.ts": `export const now = (): string => "now";\n`,
      "src/cli/main.ts": `const { now } = await import("../core/sessions/time");\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/main.ts")).toContain(
      `await import("../core/sessions/index.ts")`,
    );
  });
});

describe("resolvedPath", () => {
  test("a specifier ending in a dot segment names its directory and prefers a known index file", () => {
    const files = new Set([
      "src.ts",
      "src/index.ts",
      "src/core.ts",
      "src/core/index.ts",
      "src/core/foo.ts",
      "src/core/foo/index.ts",
      "src/core/foo/parent.ts",
      "src/core/foo/user.ts",
    ]);
    expect(resolvedPath("src/core/foo/user.ts", ".", files)).toBe("src/core/foo/index.ts");
    expect(resolvedPath("src/core/foo/parent.ts", "..", files)).toBe("src/core/index.ts");
    expect(resolvedPath("src/core/foo/parent.ts", "../..", files)).toBe("src/index.ts");
    expect(resolvedPath("src/core/foo/user.ts", "./..", files)).toBe("src/core/index.ts");
    expect(resolvedPath("src/core/foo/parent.ts", "../.", files)).toBe("src/core/index.ts");
  });
});
