import { describe, expect, test } from "bun:test";

import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import {
  catalogue,
  declaration,
  F,
  FS_ROW,
  SESSIONS_ROW,
  withF,
} from "../helpers/boundaries-modules-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  run,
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
const ANY_CLAIMS = "a module claims this file and the import uses its door";

describe("the starting tree", () => {
  test("case 1: F passes after the update and records both modules", () => {
    expect(check(RECORDED_F).code).toBe(0);
    expect(boundariesOf(RECORDED_F)["boundaries/recorded.txt"]).toBe(
      "callers flat-roots\ncallers units\ncuts\nmodule core/fs\nmodule core/sessions\nrule C2\nrule C3\nrule D2\nrule L1\nrule L4\nrule L5\nrule Y2\n",
    );
  });

  test("a module without its line is unrecorded", () => {
    const result = check(treeOf(F));
    expect(findingsOf(result, "unrecorded", "D1")).toEqual([
      `unrecorded D1 boundaries/recorded.txt: no line "module core/fs"`,
      `unrecorded D1 boundaries/recorded.txt: no line "module core/sessions"`,
    ]);
  });
});

describe("the form of a declaration", () => {
  const defects: ReadonlyArray<readonly [string, string]> = [
    ["text that is no JSON", "{ layer"],
    ["JSON that is no object", "[]\n"],
    ["an unknown field", `{"layer":"kernel","tier":1,"allow":[],"name":"core/fs"}\n`],
    ["no layer", `{"tier":1,"allow":[]}\n`],
    ["no tier", `{"layer":"kernel","allow":[]}\n`],
    ["no allow", `{"layer":"kernel","tier":1}\n`],
    ["an unknown layer", `{"layer":"web","tier":1,"allow":[]}\n`],
    ["a tier of 3", `{"layer":"kernel","tier":3,"allow":[]}\n`],
    ["a tier written as text", `{"layer":"kernel","tier":"1","allow":[]}\n`],
    ["allow that is no list", `{"layer":"kernel","tier":1,"allow":"core/sessions"}\n`],
    ["an unsorted list", `{"layer":"kernel","tier":1,"allow":[],"forbidExternal":["b","a"]}\n`],
    ["a repeated entry", `{"layer":"kernel","tier":1,"allow":[],"forbidExternal":["a","a"]}\n`],
    ["an empty entry", `{"layer":"kernel","tier":1,"allow":[],"forbidExternal":[""]}\n`],
    ["allow naming the module itself", `{"layer":"kernel","tier":1,"allow":["core/fs"]}\n`],
    ["allow naming no declared module", `{"layer":"kernel","tier":1,"allow":["core/loose"]}\n`],
    ["exceptions that is no list", `{"layer":"kernel","tier":1,"allow":[],"exceptions":{}}\n`],
    [
      "an exception with another key",
      `{"layer":"kernel","tier":1,"allow":[],"exceptions":[{"imports":"core/flat.ts","until":"x","why":"y"}]}\n`,
    ],
    [
      "an exception with an empty condition",
      `{"layer":"kernel","tier":1,"allow":[],"exceptions":[{"imports":"core/flat.ts","until":""}]}\n`,
    ],
    [
      "exceptions out of order",
      `{"layer":"kernel","tier":1,"allow":[],"exceptions":[{"imports":"core/z.ts","until":"x"},{"imports":"core/a.ts","until":"x"}]}\n`,
    ],
    [
      "an exception twice",
      `{"layer":"kernel","tier":1,"allow":[],"exceptions":[{"imports":"core/a.ts","until":"x"},{"imports":"core/a.ts","until":"y"}]}\n`,
    ],
  ];
  for (const [name, text] of defects) {
    test(`case 2: ${name} is forbidden M1, and nothing else is said of core/fs`, () => {
      const root = variant({ [FS_JSON]: text });
      const before = boundariesOf(root);
      const result = check(root);
      expect(result.code).toBe(1);
      expect(findingsOf(result, "forbidden", "M1").length).toBeGreaterThan(0);
      expect(result.findings.every((line) => line.startsWith(`forbidden M1 ${FS_JSON}: `))).toBe(
        true,
      );
      expect(update(root).code).toBe(0);
      expect(boundariesOf(root)).toEqual(before);
      expect(check(root).code).toBe(1);
    });
  }

  test("case 2: an independent invalid dependency of core/sessions still fails Y1", () => {
    const root = variant({
      [FS_JSON]: "{ layer",
      "docs/module-catalogue.json": catalogue(
        FS_ROW,
        {
          ...SESSIONS_ROW,
          allow: ["core/fs", "core/web"],
        },
        { name: "core/web", layer: "host" },
      ),
      "src/core/web/module.json": declaration("host"),
      "src/core/web/index.ts": `export { web } from "./web.ts";\n`,
      "src/core/web/web.ts": `export const web = 1;\n`,
      "src/core/sessions/module.json": declaration("domain", ["core/fs", "core/web"]),
      "src/core/sessions/open.ts": `import { read } from "../fs/index.ts";\nimport { web } from "../web/index.ts";\nexport const open = (): number => read() + web;\n`,
    });
    update(root);
    const result = check(root);
    expect(findingsOf(result, "forbidden", "Y1")).toEqual([
      "forbidden Y1 src/core/sessions/module.json -> core/web: a domain module may not import a host module",
    ]);
    expect(findingsOf(result, "forbidden", "M2")).toEqual([]);
  });
});

describe("agreement with the catalogue", () => {
  for (const [name, rows] of [
    ["a layer that differs", [{ ...FS_ROW, layer: "storage" }, SESSIONS_ROW]],
    ["a tier that differs", [{ ...FS_ROW, tier: 0 }, SESSIONS_ROW]],
    ["no row", [SESSIONS_ROW]],
    ["one more name in allow of the row", [{ ...FS_ROW, allow: ["core/sessions"] }, SESSIONS_ROW]],
  ] as const) {
    test(`case 14: ${name} is forbidden -`, () => {
      const root = variant({ "docs/module-catalogue.json": catalogue(...rows) });
      const result = check(root);
      expect(result.code).toBe(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toStartWith(`forbidden - ${FS_JSON}: `);
    });
  }
});

describe("the host decision of a declaration", () => {
  const SESSIONS_JSON = "src/core/sessions/module.json";
  const READS_ENV = `import { read } from "../fs/index.ts";\nexport const open = (): number => read() + Number(process.env.N);\n`;
  const SPAWNS = `import { read } from "../fs/index.ts";\nexport const open = (): number => read() + Number(process.env.N) + Bun.spawn(["x"]).pid;\n`;

  function declaredAs(layer: string, open: string, rows = [FS_ROW]): string {
    return variant({
      "docs/module-catalogue.json": catalogue(...rows, { ...SESSIONS_ROW, layer }),
      [SESSIONS_JSON]: declaration(layer, ["core/fs"]),
      "src/core/sessions/open.ts": open,
    });
  }

  test("case 15: a host module reads process.env without a C2 breach; declared domain again, it is new", () => {
    expect(check(declaredAs("host", READS_ENV)).code).toBe(0);
    expect(check(declaredAs("domain", READS_ENV)).findings).toEqual([
      "new C2 src/core/sessions/open.ts: no entry",
    ]);
  });

  test("case 15a: a portable declaration overrides a host row that feeds the unit", () => {
    const machine = { name: "core/machine", layer: "host", units: ["core/sessions"] };
    const portable = declaredAs("domain", SPAWNS, [FS_ROW, machine]);
    expect(check(portable).findings).toEqual([
      "new C2 src/core/sessions/open.ts: no entry",
      "new C3 src/core/sessions/open.ts: no entry",
    ]);
    expect(check(declaredAs("host", SPAWNS)).code).toBe(0);
    expect(check(declaredAs("composition", SPAWNS)).code).toBe(0);
  });

  test("case 15b: entries recorded before a portable declaration keep holding, and only they", () => {
    const store = {
      "src/core/store/a.ts": `import "node:process";\nimport "node:child_process";\nrequire("x");\nexport const a = [process.env.A, Bun.spawn(["y"])];\n`,
      "src/core/store/b.ts": `export * from "./a.ts";\n`,
    };
    const root = recorded(withF(store));
    write(root, {
      "docs/module-catalogue.json": catalogue(FS_ROW, SESSIONS_ROW, {
        name: "core/store",
        layer: "kernel",
      }),
      "src/core/store/module.json": declaration("kernel"),
      "src/core/store/index.ts": "",
    });
    update(root);
    expect(check(root).code).toBe(0);

    const more = copyOf(root);
    write(more, {
      "src/core/store/a.ts": `import "node:process";\nimport "node:child_process";\nimport "process";\nrequire("x");\nrequire("z");\nexport const a = [process.env.A, process.env.B, Bun.spawn(["y"])];\n`,
    });
    expect(check(more).findings).toEqual([
      "new C2 src/core/store/a.ts -> process: no entry",
      "new C2 src/core/store/a.ts: 2 breaches, the entry records 1",
      "new L1 src/core/store/a.ts: 2 breaches, the entry records 1",
    ]);

    const star = copyOf(root);
    write(star, { "src/core/store/index.ts": `export * from "./a.ts";\n` });
    const result = check(star);
    expect(findingsOf(result, "forbidden", "D2")).toEqual([
      "forbidden D2 src/core/store/index.ts: statement 1 is a star export",
    ]);
    expect(findingsOf(result, "new")).toEqual([]);
  });
});

function reportJson(root: string): ModuleReport {
  const result = run(root, ["--report", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as ModuleReport;
}

describe("the report and Windows", () => {
  test("case 24: the report of F counts its modules, one schema above the gate", () => {
    const report = reportJson(RECORDED_F);
    expect(report.schema).toBe(7);
    expect(report.modules).toEqual({
      declared: 2,
      exceptions: 0,
      shims: 0,
      levels: {
        "core/fs": { level: "declared", unmet: { "5": 1 } },
        "core/sessions": { level: "declared", unmet: { "5": 1 } },
      },
      graduated: 0,
      invalid: 0,
    });
    const excepted = variant({
      [FS_JSON]: declaration("kernel", [], {
        exceptions: [{ imports: "core/flat.ts", until: ANY_CLAIMS }],
      }),
      "src/core/fs/read.ts": `import { flat } from "../flat.ts";\nexport function read(): number {\n  return flat;\n}\n`,
    });
    expect(reportJson(excepted).modules).toEqual({
      declared: 2,
      exceptions: 1,
      shims: 0,
      levels: {
        "core/fs": { level: "declared", unmet: { "2": 1, "5": 1 } },
        "core/sessions": { level: "declared", unmet: { "5": 1 } },
      },
      graduated: 0,
      invalid: 0,
    });
  });

  test("case 25: an exception written with a backslash names no file", () => {
    const root = variant({
      [FS_JSON]: declaration("kernel", [], {
        exceptions: [{ imports: "core\\flat.ts", until: ANY_CLAIMS }],
      }),
      "src/core/fs/read.ts": `import { flat } from "../flat.ts";\nexport function read(): number {\n  return flat;\n}\n`,
    });
    expect(findingsOf(check(root), "forbidden", "M2")).toEqual([
      "forbidden M2 src/core/fs/module.json -> core\\flat.ts: the exception names no source file",
      "forbidden M2 src/core/fs/read.ts -> src/core/flat.ts: no entry of exceptions covers the import",
    ]);
  });
});
