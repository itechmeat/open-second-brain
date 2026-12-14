import { describe, expect, test } from "bun:test";

import { matchesForbidden } from "../../scripts/boundaries/allow.ts";
import { LAYERS } from "../../scripts/boundaries/catalogue.ts";
import {
  catalogue,
  declaration,
  F,
  FS_ROW,
  SESSIONS_ROW,
  shim,
  withF,
} from "../helpers/boundaries-modules-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

function recorded(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files);
  expect(update(root).code).toBe(0);
  return root;
}

const RECORDED_F = recorded(F);

function variant(files: Record<string, string>): string {
  const root = copyOf(RECORDED_F);
  write(root, files);
  return root;
}

const FS_JSON = "src/core/fs/module.json";
const SESSIONS_JSON = "src/core/sessions/module.json";
const READ = "src/core/fs/read.ts";
const ANY_CLAIMS = "a module claims this file and the import uses its door";
const REMOVED = "the import is removed";
const IMPORTS_FLAT = `import { flat } from "../flat.ts";\nexport function read(): number {\n  return flat;\n}\n`;

function fsWith(more: Record<string, unknown>): string {
  return declaration("kernel", [], more);
}

describe("allow is exactly what a module imports", () => {
  test("case 8: a listed module that is no longer imported", () => {
    const root = variant({ "src/core/sessions/open.ts": `export const open = (): number => 1;\n` });
    expect(check(root).findings).toEqual([
      "forbidden M2 src/core/sessions/module.json -> core/fs: allow lists it and no file of the module imports it",
    ]);
  });

  test("case 8: an imported module that allow does not list", () => {
    const root = variant({
      [READ]: `import { open } from "../sessions/index.ts";\nexport function read(): number {\n  return open();\n}\n`,
    });
    expect(check(root).findings).toEqual([
      "forbidden M2 src/core/fs/module.json -> core/sessions: the module imports it and allow does not list it",
    ]);
  });

  test("case 8a: a type-only import of a door needs its allow entry", () => {
    const typeOnly = `import type { Handle } from "../fs/index.ts";\nexport const open = (handle: Handle): number => handle.id;\n`;
    const unlisted = variant({
      "src/core/sessions/open.ts": typeOnly,
      [SESSIONS_JSON]: declaration("domain"),
      "docs/module-catalogue.json": catalogue(FS_ROW, { ...SESSIONS_ROW, allow: [] }),
    });
    expect(check(unlisted).findings).toEqual([
      "forbidden M2 src/core/sessions/module.json -> core/fs: the module imports it and allow does not list it",
    ]);
    expect(check(variant({ "src/core/sessions/open.ts": typeOnly })).code).toBe(0);
  });

  test("case 9: an import of a file in no declared module needs an exact exception", () => {
    expect(check(variant({ [READ]: IMPORTS_FLAT })).findings).toEqual([
      "forbidden M2 src/core/fs/read.ts -> src/core/flat.ts: no entry of exceptions covers the import",
    ]);
    const flat = { imports: "core/flat.ts", until: ANY_CLAIMS };
    expect(
      check(variant({ [READ]: IMPORTS_FLAT, [FS_JSON]: fsWith({ exceptions: [flat] }) })).code,
    ).toBe(0);
    expect(check(variant({ [FS_JSON]: fsWith({ exceptions: [flat] }) })).findings).toEqual([
      "forbidden M2 src/core/fs/module.json -> core/flat.ts: no file of the module imports the exception",
    ]);
    const ofModule = { imports: "core/sessions/open.ts", until: REMOVED };
    expect(
      check(variant({ [READ]: IMPORTS_FLAT, [FS_JSON]: fsWith({ exceptions: [flat, ofModule] }) }))
        .findings,
    ).toEqual([
      "forbidden M2 src/core/fs/module.json -> core/sessions/open.ts: the exception names a file of a declared module",
    ]);
    const nothing = { imports: "core/nothing.ts", until: ANY_CLAIMS };
    expect(
      check(variant({ [READ]: IMPORTS_FLAT, [FS_JSON]: fsWith({ exceptions: [flat, nothing] }) }))
        .findings,
    ).toEqual([
      "forbidden M2 src/core/fs/module.json -> core/nothing.ts: the exception names no source file",
    ]);
  });

  test("case 9a: an exception leaves rule Y2 in force", () => {
    const root = variant({
      "src/cli/a.ts": `export const a = 1;\n`,
      [READ]: `import { a } from "../../cli/a.ts";\nexport function read(): number {\n  return a;\n}\n`,
      [FS_JSON]: fsWith({ exceptions: [{ imports: "cli/a.ts", until: ANY_CLAIMS }] }),
    });
    const expected = ["new Y2 src/core/fs/read.ts -> src/cli/a.ts: no entry"];
    expect(check(root).findings).toEqual(expected);
    const before = boundariesOf(root);
    update(root);
    expect(boundariesOf(root)).toEqual(before);
  });

  test("case 10: a computed dynamic import in a module is forbidden M2", () => {
    const root = variant({
      [READ]: `export function read(): number {\n  return 1;\n}\nexport async function load(name: string): Promise<unknown> {\n  return import(name);\n}\n`,
    });
    expect(check(root).findings).toEqual([
      "forbidden M2 src/core/fs/read.ts: the file holds an unresolved dynamic import",
    ]);
  });
});

/** A tree of two declared modules, `core/a` of layer `from` that imports `core/b` of layer `to`. */
function layered(from: string, to: string): Record<string, string> {
  return {
    "docs/module-catalogue.json": catalogue(
      { name: "core/b", layer: to },
      { name: "core/a", layer: from, allow: ["core/b"] },
    ),
    "src/core/a/module.json": declaration(from, ["core/b"]),
    "src/core/a/index.ts": `export { a } from "./a.ts";\n`,
    "src/core/a/a.ts": `import { b } from "../b/index.ts";\nexport const a = b;\n`,
    "src/core/b/module.json": declaration(to),
    "src/core/b/index.ts": `export { b } from "./b.ts";\n`,
    "src/core/b/b.ts": `export const b = 1;\n`,
  };
}

describe("layers and cycles", () => {
  test("case 11: a kernel module that lists and imports a host module", () => {
    const root = variant({
      "docs/module-catalogue.json": catalogue({ ...FS_ROW, allow: ["core/web"] }, SESSIONS_ROW, {
        name: "core/web",
        layer: "host",
      }),
      [FS_JSON]: declaration("kernel", ["core/web"]),
      [READ]: `import { web } from "../web/index.ts";\nexport function read(): number {\n  return web;\n}\n`,
      "src/core/web/module.json": declaration("host"),
      "src/core/web/index.ts": `export { web } from "./web.ts";\n`,
      "src/core/web/web.ts": `export const web = 1;\n`,
    });
    update(root);
    expect(check(root).findings).toEqual([
      "forbidden Y1 src/core/fs/module.json -> core/web: a kernel module may not import a host module",
    ]);
  });

  const permitted: Record<string, ReadonlyArray<string>> = {
    kernel: ["kernel"],
    storage: ["kernel", "storage"],
    domain: ["kernel", "storage", "domain"],
    host: ["kernel", "storage", "domain", "host"],
    composition: ["kernel", "storage", "domain", "host"],
  };
  for (const from of LAYERS) {
    for (const to of LAYERS) {
      const allowed = permitted[from]!.includes(to);
      test(`case 11a: a ${from} module importing a ${to} module ${allowed ? "passes" : "fails Y1"}`, () => {
        const root = recorded(layered(from, to));
        const result = check(root);
        if (allowed) expect(result.findings).toEqual([]);
        else {
          expect(result.findings).toEqual([
            `forbidden Y1 src/core/a/module.json -> core/b: a ${from} module may not import a ${to} module`,
          ]);
        }
      });
    }
  }

  test("case 12: two domain modules that list and import each other fail Y3 both", () => {
    const files = layered("domain", "domain");
    const root = recorded({
      ...files,
      "docs/module-catalogue.json": catalogue(
        { name: "core/b", layer: "domain", allow: ["core/a"] },
        { name: "core/a", layer: "domain", allow: ["core/b"] },
      ),
      "src/core/b/module.json": declaration("domain", ["core/a"]),
      "src/core/b/b.ts": `import { a } from "../a/index.ts";\nexport const b = () => a;\n`,
    });
    expect(check(root).findings).toEqual([
      "forbidden Y3 src/core/a/module.json: allow closes a cycle with core/b",
      "forbidden Y3 src/core/b/module.json: allow closes a cycle with core/a",
    ]);
  });
});

/** F where a file of core/fs, reached by core/sessions through the door, imports `child_process`. */
function reached(read: string, forbid: ReadonlyArray<string>): string {
  const root = recorded(withF({ [READ]: read }));
  write(root, {
    [SESSIONS_JSON]: declaration("domain", ["core/fs"], { forbidExternal: forbid }),
  });
  return root;
}
describe("forbidden external targets", () => {
  const VALUE = `import { spawn } from "child_process";\nexport function read(): number {\n  return spawn.length;\n}\n`;

  test("case 13: a value import reached through a door is forbidden M3", () => {
    expect(check(reached(VALUE, ["node:child_process"])).findings).toEqual([
      "forbidden M3 src/core/sessions/module.json -> node:child_process: reachable through src/core/fs/read.ts",
    ]);
  });

  test("case 13: a type-only import passes", () => {
    const typeOnly = `import type { ChildProcess } from "child_process";\nexport function read(child?: ChildProcess): number {\n  return child === undefined ? 1 : 2;\n}\n`;
    expect(check(reached(typeOnly, ["node:child_process"])).code).toBe(0);
  });

  test("case 13: a reached computed dynamic import is forbidden M3", () => {
    const dynamic = `export function read(): number {\n  return 1;\n}\nexport async function load(name: string): Promise<unknown> {\n  return import(name);\n}\n`;
    expect(findingsOf(check(reached(dynamic, ["node:child_process"])), "forbidden", "M3")).toEqual([
      "forbidden M3 src/core/sessions/module.json -> src/core/fs/read.ts: a reachable file holds an unresolved dynamic import",
    ]);
  });

  test("case 13: an entry that merely starts alike passes", () => {
    expect(check(reached(VALUE, ["node:child"])).code).toBe(0);
  });

  test("case 13a: matching by whole path component", () => {
    const matches: ReadonlyArray<readonly [string, string]> = [
      ["@scope/pkg/sub", "@scope/pkg"],
      ["@scope/pkg", "@scope/pkg"],
      ["./tools/run.ts", "./tools/"],
      ["./tools/run.ts", "./tools"],
      ["./tools/run.ts", "./tools/run.ts"],
      ["./tools/run.ts", "./"],
      ["./package.json", ".//"],
      ["node:fs/promises", "node:fs"],
      ["fs/promises", "node:fs"],
      ["fs", "node:fs"],
      ["foo/sub", "foo"],
    ];
    for (const [target, entry] of matches) expect(matchesForbidden(target, entry)).toBe(true);
    const misses: ReadonlyArray<readonly [string, string]> = [
      ["@scope/pkg2", "@scope/pkg"],
      ["./tools2/run.ts", "./tools/"],
      ["./tools2/run.ts", "./tools"],
      ["foobar", "foo"],
      ["node:fs", "fs"],
      ["node:child_process", "node:child"],
      ["@scope/pkg", "./"],
    ];
    for (const [target, entry] of misses) expect(matchesForbidden(target, entry)).toBe(false);
  });

  test("case 13a: a file outside src/ reached by value, and a type-only hop that stops the walk", () => {
    const outside = recorded(
      withF({
        "tools/run.ts": `export const run = 1;\n`,
        [READ]: `import { run } from "../../../tools/run.ts";\nexport function read(): number {\n  return run;\n}\n`,
      }),
    );
    write(outside, {
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], { forbidExternal: ["./tools/"] }),
    });
    expect(check(outside).findings).toEqual([
      "forbidden M3 src/core/sessions/module.json -> ./tools/: reachable through src/core/fs/read.ts",
    ]);

    const mid = { imports: "core/loose/mid.ts", until: ANY_CLAIMS };
    const hop = recorded(
      withF({
        "src/core/sessions/open.ts": `import { read } from "../fs/index.ts";\nimport type { Mid } from "../loose/mid.ts";\nexport const open = (mid?: Mid): number => read() + (mid === undefined ? 0 : 1);\n`,
        "src/core/loose/mid.ts": `import { pkg } from "@scope/pkg";\nexport type Mid = typeof pkg;\nexport const mid = pkg;\n`,
        [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
          exceptions: [mid],
          forbidExternal: ["@scope/pkg"],
        }),
      }),
    );
    expect(check(hop).code).toBe(0);
    write(hop, {
      "src/core/sessions/open.ts": `import { read } from "../fs/index.ts";\nimport { mid } from "../loose/mid.ts";\nexport const open = (): unknown => [read(), mid];\n`,
    });
    expect(check(hop).findings).toEqual([
      "forbidden M3 src/core/sessions/module.json -> @scope/pkg: reachable through src/core/loose/mid.ts",
    ]);
    write(hop, {
      "src/core/loose/mid.ts": `import type { pkg } from "@scope/pkg";\nexport type Mid = typeof pkg;\nexport const mid = 1;\n`,
    });
    expect(check(hop).code).toBe(0);
  });

  test("case 13b: through a validated shim and through an excepted undeclared file", () => {
    const exceptions = [
      { imports: "core/loose/b.ts", until: ANY_CLAIMS },
      { imports: "core/loose/old.ts", until: ANY_CLAIMS },
    ];
    const root = recorded(
      withF({
        "src/core/loose/old.ts": shim("./real.ts"),
        "src/core/loose/real.ts": `import { pkg } from "@scope/pkg";\nexport const real = pkg;\n`,
        "src/core/loose/b.ts": `export { c } from "./c.ts";\n`,
        "src/core/loose/c.ts": `import { other } from "@scope/pkg/other";\nexport const c = other;\n`,
        "src/core/sessions/open.ts": `import { read } from "../fs/index.ts";\nimport { real } from "../loose/old.ts";\nexport const open = async (): Promise<unknown> => [read(), real, await import("../loose/b.ts")];\n`,
        [SESSIONS_JSON]: declaration("domain", ["core/fs"], { exceptions }),
      }),
    );
    expect(check(root).code).toBe(0);
    write(root, {
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
        exceptions,
        forbidExternal: ["@scope/pkg"],
      }),
    });
    expect(check(root).findings).toEqual([
      "forbidden M3 src/core/sessions/module.json -> @scope/pkg: reachable through src/core/loose/c.ts",
    ]);
    const viaShim = copyOf(root);
    write(viaShim, { "src/core/loose/c.ts": `export const c = 1;\n` });
    expect(check(viaShim).findings).toEqual([
      "forbidden M3 src/core/sessions/module.json -> @scope/pkg: reachable through src/core/loose/real.ts",
    ]);
  });

  test("case 13c: one unresolved file reached by two modules, one with an empty list", () => {
    const dyn = { imports: "core/loose/dyn.ts", until: ANY_CLAIMS };
    const files = withF({
      "src/core/loose/dyn.ts": `export async function load(name: string): Promise<unknown> {\n  return import(name);\n}\n`,
      [READ]: `import { load } from "../loose/dyn.ts";\nexport function read(): number {\n  return load.length;\n}\n`,
      [FS_JSON]: fsWith({ exceptions: [dyn] }),
    });
    const root = recorded(files);
    expect(check(root).code).toBe(0);
    write(root, {
      [FS_JSON]: fsWith({ exceptions: [dyn], forbidExternal: ["x"] }),
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], { forbidExternal: [] }),
    });
    expect(check(root).findings).toEqual([
      "forbidden M3 src/core/fs/module.json -> src/core/loose/dyn.ts: a reachable file holds an unresolved dynamic import",
      "forbidden M3 src/core/sessions/module.json -> src/core/loose/dyn.ts: a reachable file holds an unresolved dynamic import",
    ]);
  });
});
