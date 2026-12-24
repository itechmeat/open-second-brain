import { describe, expect, test } from "bun:test";

import { gateInputs } from "../../scripts/boundaries/gate.ts";
import { CALLERS_TREE, FRESH } from "../helpers/boundaries-callers-fixture.ts";
import { gateFixtures, run } from "../helpers/boundaries-gate.ts";
import { shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf } = gateFixtures(tempDirs());

const NEW = "src/cli/new.ts";

function analysisOf(files: Record<string, string>) {
  const inputs = gateInputs(treeOf({ ...CALLERS_TREE, ...files }), null);
  return { inputs, analysis: inputs.callers!.analysis };
}

/** The targets one new file of `cli` has with `files` added to the starting tree. */
function targetsOf(text: string, files: Record<string, string> = {}): string[] {
  const { analysis } = analysisOf({ ...files, [NEW]: text });
  return analysis.targets.filter(({ file }) => file === NEW).map(({ target }) => target);
}

const RELAY = "src/core/loose/relay.ts";

describe("a name counts for the file that declares it", () => {
  for (const [name, text] of [
    ["a value", `import { fresh } from "../core/fresh.ts";`],
    ["a renamed value", `import { fresh as other } from "../core/fresh.ts";`],
    ["a default", `import fresh from "../core/fresh.ts";`],
    ["a type", `import type { Fresh } from "../core/fresh.ts";`],
    ["an inline type", `import { type Fresh } from "../core/fresh.ts";`],
    ["a type in type position", `export type F = import("../core/fresh.ts").Fresh;`],
    ["an import() taken apart", `const { fresh } = await import("../core/fresh.ts");`],
    ["a re-export", `export { fresh } from "../core/fresh.ts";`],
    ["a name the file does not have", `import { gone } from "../core/fresh.ts";`],
  ] as const) {
    test(`${name} of the declaring file`, () => {
      expect(targetsOf(text)).toEqual([FRESH]);
    });
  }

  for (const [name, relay] of [
    ["a re-export", `export { fresh, type Fresh } from "../fresh.ts";`],
    ["a star", `export * from "../fresh.ts";`],
    [
      "an import and an export",
      `import { fresh as f, type Fresh } from "../fresh.ts";\nexport { f as fresh, type Fresh };`,
    ],
  ] as const) {
    for (const [kind, text] of [
      ["a value", `import { fresh } from "../core/loose/relay.ts";`],
      ["a type", `import type { Fresh } from "../core/loose/relay.ts";`],
      ["an import()", `const { fresh } = await import("../core/loose/relay.ts");`],
    ] as const) {
      test(`${kind} forwarded by ${name}`, () => {
        expect(targetsOf(text, { [RELAY]: relay })).toEqual([FRESH]);
      });
    }
  }

  test("a default forwarded by an import and a default export", () => {
    const relay = `import fresh from "../fresh.ts";\nexport default fresh;`;
    expect(targetsOf(`import f from "../core/loose/relay.ts";`, { [RELAY]: relay })).toEqual([
      FRESH,
    ]);
  });

  test("a star forwards no default", () => {
    const relay = { [RELAY]: `export * from "../fresh.ts";` };
    expect(targetsOf(`import f from "../core/loose/relay.ts";`, relay)).toEqual([RELAY]);
  });

  test("a chain of three forwarding files ends at the declaring one", () => {
    expect(
      targetsOf(`import { third } from "../core/loose/one.ts";`, {
        "src/core/loose/one.ts": `export { second as third } from "./two.ts";`,
        "src/core/loose/two.ts": `import { first } from "./three.ts";\nexport { first as second };`,
        "src/core/loose/three.ts": `export { fresh as first } from "../fresh.ts";`,
      }),
    ).toEqual([FRESH]);
  });

  test("a circle of two files ends, and each name counts for its own file", () => {
    const circle = {
      "src/core/loose/x.ts": `export * from "./y.ts";\nexport const x = 1;`,
      "src/core/loose/y.ts": `export * from "./x.ts";\nexport const y = 1;`,
    };
    const from = `from "../core/loose/x.ts";`;
    expect(targetsOf(`import { y } ${from}`, circle)).toEqual(["src/core/loose/y.ts"]);
    expect(targetsOf(`import { x } ${from}`, circle)).toEqual(["src/core/loose/x.ts"]);
    expect(targetsOf(`import { gone } ${from}`, circle)).toEqual(["src/core/loose/x.ts"]);
    expect(targetsOf(`import * as all ${from}`, circle)).toEqual([
      "src/core/loose/x.ts",
      "src/core/loose/y.ts",
    ]);
  });

  test("a name forwarded from a declared module counts for the last file before it", () => {
    const text = `import { read } from "../core/loose/relay.ts";`;
    for (const relay of [
      `export { read } from "../fs/index.ts";`,
      `export * from "../fs/index.ts";`,
      `import { read } from "../fs/index.ts";\nexport { read };`,
    ]) {
      expect(targetsOf(text, { [RELAY]: relay })).toEqual([RELAY]);
    }
  });

  test("a door gives no target", () => {
    expect(targetsOf(`import { read } from "../core/fs/index.ts";`)).toEqual([]);
  });

  test("a shim counts for the file it points at, and for none behind a door", () => {
    const text = `import { fresh } from "../core/old.ts";\nimport * as all from "../core/old.ts";`;
    expect(targetsOf(text, { "src/core/old.ts": shim("./fresh.ts", true) })).toEqual([FRESH]);
    expect(targetsOf(text, { "src/core/old.ts": shim("./fs/read.ts") })).toEqual([]);
  });
});

describe("a whole file counts with every undeclared file its names come from", () => {
  const relay = {
    [RELAY]: `export { fresh } from "../fresh.ts";\nexport { read } from "../fs/index.ts";\nexport const own = 1;`,
  };
  for (const [name, text] of [
    ["a namespace", `import * as all from "../core/loose/relay.ts";`],
    ["a namespace type", `import type * as all from "../core/loose/relay.ts";`],
    ["a side effect", `import "../core/loose/relay.ts";`],
    ["an empty clause", `import {} from "../core/loose/relay.ts";`],
    ["a star", `export * from "../core/loose/relay.ts";`],
    ["an import() not taken apart", `const all = await import("../core/loose/relay.ts");`],
    ["a require", `const all = require("../core/loose/relay.ts");`],
    ["an import equals", `import all = require("../core/loose/relay.ts");`],
  ] as const) {
    test(name, () => {
      expect(targetsOf(text, relay)).toEqual([FRESH, RELAY]);
    });
  }

  test("a forwarded namespace counts as the whole file behind it", () => {
    const namespace = { [RELAY]: `export * as all from "../fresh.ts";` };
    expect(targetsOf(`import { all } from "../core/loose/relay.ts";`, namespace)).toEqual([FRESH]);
  });
});

describe("loads the gate cannot follow", () => {
  const HOOK = "hooks/new.ts";

  test("a literal require in a hook gives a target and a count", () => {
    const { analysis } = analysisOf({ [HOOK]: `const f = require("../src/core/fresh.ts");` });
    expect(analysis.targets.filter(({ file }) => file === HOOK)).toEqual([
      { caller: "hooks", file: HOOK, target: FRESH, through: [], names: ["*"] },
    ]);
    expect(analysis.loads).toEqual([{ file: HOOK, form: "require", count: 1 }]);
  });

  for (const [name, text, form] of [
    ["a computed import()", `await import(process.argv[2]!);`, "import()"],
    ["a template text", "await import(`../src/core/fresh.ts`);", "import()"],
    [
      "createRequire",
      `import { createRequire as make } from "node:module";\nexport const load = make(import.meta.url);`,
      "createRequire",
    ],
    ["module.require", `module.require("x");`, "module.require"],
    ["import.meta.require", `import.meta.require("x");`, "import.meta.require"],
  ] as const) {
    test(`${name} in a hook is counted`, () => {
      expect(analysisOf({ [HOOK]: text }).analysis.loads).toEqual([{ file: HOOK, form, count: 1 }]);
    });
  }

  test("an import that does not resolve in a hook or a plugin is a finding", () => {
    const root = treeOf({
      ...CALLERS_TREE,
      [HOOK]: `import "./gone.ts";\nrequire("../src/core/fresh");`,
      "plugins/host/other.ts": `import "../../../outside.ts";`,
    });
    const update = run(root, ["--update"]);
    expect(update.code).toBe(1);
    expect(update.findings).toEqual([
      "error - hooks/new.ts: unresolved ../src/core/fresh; write the path of a file of the repository, with its extension",
      "error - hooks/new.ts: unresolved ./gone.ts; write the path of a file of the repository, with its extension",
      "error - plugins/host/other.ts: outside-repository ../../../outside.ts; write the path of a file of the repository, with its extension",
    ]);
    const report = run(root, ["--report", "--json"]);
    expect(report.code).toBe(1);
    expect((JSON.parse(report.stdout) as { errors: number }).errors).toBe(3);
  });

  test("a hook that imports a data file or another hook has no error", () => {
    const { inputs } = analysisOf({
      [HOOK]: `import data from "./data.json";\nimport { start } from "./start.ts";\nexport const n = [data, start];`,
      "hooks/data.json": "{}",
    });
    expect(inputs.graph.errors).toEqual([]);
  });
});
