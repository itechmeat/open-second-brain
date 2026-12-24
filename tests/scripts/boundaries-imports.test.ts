import { describe, expect, test } from "bun:test";
import ts from "typescript-api";

import { collectImports, type ImportFacts } from "../../scripts/boundaries/imports.ts";
import type { EdgeKind, ImportForm, LoadingForm } from "../../scripts/boundaries/types.ts";

const FIXTURE_PATH = "src/cli/a.ts";
const TARGET = "./a.ts";

function parse(text: string): ts.SourceFile {
  return ts.createSourceFile(FIXTURE_PATH, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function inAsync(body: string): string {
  return `async function f() { ${body} }`;
}

const NOTHING: ImportFacts = {
  imports: [],
  unresolvedDynamic: 0,
  loadingForms: {},
  exportStars: 0,
};

function oneImport(kind: EdgeKind, form: ImportForm, specifier = TARGET): ImportFacts {
  return { ...NOTHING, imports: [{ specifier, kind, form, exportStar: false }] };
}

function oneStar(kind: EdgeKind): ImportFacts {
  return {
    ...NOTHING,
    imports: [{ specifier: TARGET, kind, form: "re-export", exportStar: true }],
    exportStars: 1,
  };
}

function oneLoading(form: LoadingForm): ImportFacts {
  return { ...NOTHING, loadingForms: { [form]: 1 } };
}

function check(source: string, expected: ImportFacts): void {
  expect(collectImports(parse(source))).toEqual(expected);
}

describe("collectImports: the forms of an import edge", () => {
  const rows: ReadonlyArray<readonly [string, ImportFacts]> = [
    [`import { a } from "./a.ts";`, oneImport("value", "import-from")],
    [`import a, * as ns from "./a.ts";`, oneImport("value", "import-from")],
    [`import type { A } from "./a.ts";`, oneImport("type", "import-from")],
    [`import { type A, type B } from "./a.ts";`, oneImport("value", "import-from")],
    [`import { type A, b } from "./a.ts";`, oneImport("value", "import-from")],
    [`import "./a.ts";`, oneImport("value", "side-effect")],
    [`export { a } from "./a.ts";`, oneImport("value", "re-export")],
    [`export type { A } from "./a.ts";`, oneImport("type", "re-export")],
    [`export * from "./a.ts";`, oneStar("value")],
    [`export * as ns from "./a.ts";`, oneStar("value")],
    [`export type * from "./a.ts";`, oneStar("type")],
    [`export type * as ns from "./a.ts";`, oneStar("type")],
    [inAsync(`const m = await import("./a.ts");`), oneImport("dynamic", "dynamic-import")],
    [inAsync(`const m = await import('./a.ts');`), oneImport("dynamic", "dynamic-import")],
    [
      inAsync(`await import("./a.json", { with: { type: "json" } });`),
      oneImport("dynamic", "dynamic-import", "./a.json"),
    ],
    [`let x: import("./a.ts").A;`, oneImport("type", "import-type")],
    [`type T = typeof import("./a.ts");`, oneImport("type", "import-type")],
    [`export const a = 1;`, NOTHING],
    [`const a = 1; export { a };`, NOTHING],
    [`// import { a } from "./a.ts"`, NOTHING],
    [`const s = 'import { a } from "./a.ts"';`, NOTHING],
    ['const s = `import { a } from "./a.ts"`;', NOTHING],
    [`declare module "x" { }`, NOTHING],
  ];
  for (const [source, expected] of rows) {
    test(source, () => check(source, expected));
  }

  const unresolved: ReadonlyArray<string> = [
    inAsync(`const name = "x"; await import(name);`),
    inAsync(`const x = "a"; await import("./" + x);`),
    inAsync("await import(`./a.ts`);"),
    inAsync("const x = 'a'; await import(`./${x}.ts`);"),
  ];
  for (const source of unresolved) {
    test(`${source} is an unresolved dynamic import`, () =>
      check(source, { ...NOTHING, unresolvedDynamic: 1 }));
  }

  test("raw imports keep their source order", () => {
    const source = `import "./c.ts";\nimport type { B } from "./b.ts";\nexport { a } from "./a.ts";`;
    expect(collectImports(parse(source)).imports.map((raw) => raw.specifier)).toEqual([
      "./c.ts",
      "./b.ts",
      "./a.ts",
    ]);
  });
});

describe("collectImports: the loading forms rule L1 excludes", () => {
  const rows: ReadonlyArray<readonly [string, ImportFacts]> = [
    [`require("./a.ts");`, oneLoading("require")],
    [`const require = (x: string) => x; require("./a.ts");`, oneLoading("require")],
    [`(require)("./a.ts");`, oneLoading("require")],
    [`const r = require;`, NOTHING],
    [`const t = typeof require;`, NOTHING],
    [`module.require("./a.ts");`, oneLoading("module.require")],
    [`module["require"]("./a.ts");`, oneLoading("module.require")],
    [`import.meta.require("./a.ts");`, oneLoading("import.meta.require")],
    [`import.meta["require"]("./a.ts");`, oneLoading("import.meta.require")],
    [`createRequire(import.meta.url);`, oneLoading("createRequire")],
    [
      `import { createRequire as make } from "node:module"; make(import.meta.url);`,
      {
        ...oneLoading("createRequire"),
        imports: [
          { specifier: "node:module", kind: "value", form: "import-from", exportStar: false },
        ],
      },
    ],
    [
      `make(import.meta.url); import { createRequire as make } from "module";`,
      {
        ...oneLoading("createRequire"),
        imports: [{ specifier: "module", kind: "value", form: "import-from", exportStar: false }],
      },
    ],
    [`const m = { createRequire }; m.createRequire(u);`, oneLoading("createRequire")],
    [`m["createRequire"](u);`, oneLoading("createRequire")],
    [
      `import { createRequire } from "node:module";`,
      oneImport("value", "import-from", "node:module"),
    ],
    [`import x = require("./a.ts");`, oneLoading("import-equals")],
    [`namespace Ns { export const A = 1; } import x = Ns.A;`, NOTHING],
  ];
  for (const [source, expected] of rows) {
    test(source, () => check(source, expected));
  }

  test("several loading forms of one file add up per form", () => {
    check(`require("a"); require("b"); module.require("c");`, {
      ...NOTHING,
      loadingForms: { require: 2, "module.require": 1 },
    });
  });
});
