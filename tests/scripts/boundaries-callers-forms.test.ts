import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  callerGate,
  CALLERS_TREE,
  FLAT,
  FRESH,
  SERVED,
} from "../helpers/boundaries-callers-fixture.ts";
import { check, gateFixtures, read, run, update, write } from "../helpers/boundaries-gate.ts";
import { shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { copyOf } = fixtures;
const { base: BASE, recorded, findingsWith } = callerGate(fixtures);

const LOADS = "boundaries/callers/loads.jsonl";
const LOADER = "hooks/loader.ts";
const NEW = "src/cli/new.ts";
const INNER = "src/core/fs/read.ts";
const DOOR = "src/core/fs/index.ts";
const UPDATE = "run bun run boundaries:update -- --base origin/main";

const targetFinding = (caller: string, file: string, via = ""): string =>
  `new D7 ${file} -> ${FRESH}: the list of ${caller} does not hold this file${via}; use the door of core/paths, its owner, or have the name added there`;

/** The refusal of a file of the undeclared unit `core/loose` that no list holds, and of nothing else. */
const looseFinding = (path: string, why: string, via = ""): string =>
  `new D7 ${NEW} -> ${path}: the list of cli does not hold this file${via}; ${why}; no module of the catalogue owns it; have the name added to the door of the module that should`;
const NAMELESS = "it declares no name, so nothing shows its origin";

/** The line of a list that holds more than the tree. */
const staleLoad = (form: string): string =>
  `stale D7 ${LOADS}: the line {"file":"${LOADER}","form":"${form}","count":1} records 1, the tree holds 0; ${UPDATE}`;

describe("a recorded require cannot become another one", () => {
  const base = recorded({
    [LOADER]: `export const n = require("../src/core/config.ts");\n`,
    "hooks/loose.ts": `import { loose } from "../src/core/loose/a.ts";\nexport const n = loose;\n`,
  });
  const swapped = (call: string): ReadonlyArray<string> =>
    findingsWith({ [LOADER]: `export const n = ${call};\n` }, base);

  test("another literal path the list allows passes", () => {
    expect(swapped(`require("../src/core/loose/a.ts")`)).toEqual([]);
    expect(swapped(`require("${"../src/core/fs/index.ts"}")`)).toEqual([]);
    expect(swapped(`require("node:fs")`)).toEqual([]);
  });

  for (const [name, call] of [
    ["a sum of texts", `require("../src/core/" + "fresh.ts")`],
    ["a template with a part put in", "require(`../src/core/${'fresh'}.ts`)"],
    ["a name", "require(process.argv[2]!)"],
    ["no argument", "require()"],
    ["an absolute path", `require("/tmp/fresh.ts")`],
    ["a file address", `require("file:///tmp/fresh.ts")`],
  ] as const) {
    test(`${name} is a form of its own and refused`, () => {
      expect(swapped(call)).toEqual([
        `new D7 ${LOADER}: 1 require() of a path that is no relative or package literal, 0 recorded; use an import with the path as a string literal`,
        staleLoad("require"),
      ]);
    });
  }

  test("a require past the door of a declared module is refused", () => {
    expect(swapped(`require("../src/core/fs/read.ts")`)).toEqual([
      `new D7 ${LOADER} -> ${INNER}: a require past the door of core/fs; import ${DOOR} instead`,
    ]);
  });

  test("a require of a shim of a declared module is refused", () => {
    const files = { "src/core/old.ts": shim("./fs/read.ts") };
    const before = recorded({ ...files, [LOADER]: read(base, LOADER) });
    expect(
      findingsWith({ [LOADER]: `export const n = require("../src/core/old.ts");\n` }, before),
    ).toEqual([
      `new D7 ${LOADER} -> src/core/old.ts: a require past the door of core/fs; import ${DOOR} instead`,
    ]);
  });

  test("a file of a caller that became a shim of a declared module is allowed", () => {
    const moved = { "src/mcp/moved.ts": shim("../core/fs/read.ts") };
    const before = recorded({ "src/mcp/moved.ts": "export const read = 1;\n" });
    const findings = findingsWith(moved, before);
    expect(findings.filter((line) => line.includes("D7"))).toEqual([]);
  });

  test("a require beside an import that the baseline records is no second finding", () => {
    const before = recorded({
      [LOADER]: `import { read } from "../src/core/fs/read.ts";\nexport const n = [read, require("../src/core/fs/read.ts")];\n`,
    });
    expect(check(before, before).findings).toEqual([]);
  });
});

describe("a code file that does not end in .ts", () => {
  const unread = (path: string): string =>
    `forbidden D7 ${path}: code in a file the gate does not read; let its name end in .ts`;

  for (const path of [
    "hooks/new.mts",
    "hooks/lib/new.cts",
    "hooks/new.tsx",
    "hooks/new.js",
    "plugins/host/new.mjs",
    "plugins/host/new.cjs",
    "src/cli/new.jsx",
    "src/panel/new.d.mts",
    "src/core/fs/new.mts",
    "src/core/loose/new.TS",
  ]) {
    test(`${path} is refused and never recorded`, () => {
      const root = copyOf(BASE);
      write(root, { [path]: `export const n = 1;\n` });
      expect(check(root, BASE).findings).toEqual([unread(path)]);
      expect(update(root, BASE).code).toBe(0);
      expect(check(root, BASE).findings).toEqual([unread(path)]);
    });
  }

  test("a relay through one is refused", () => {
    const relay = "src/core/loose/relay.mts";
    expect(
      findingsWith({
        [relay]: `export { fresh } from "../fresh.ts";\n`,
        [FLAT]: `${CALLERS_TREE[FLAT]}export { fresh } from "./loose/relay.mts";\n`,
        [NEW]: `import { fresh } from "../core/config.ts";\nexport const n = fresh;\n`,
      }),
    ).toEqual([unread(relay)]);
  });

  test("a caller that imports its own has one finding, on the file", () => {
    expect(
      findingsWith({
        "src/cli/h.js": `export const h = 1;\n`,
        [NEW]: `import { h } from "./h.js";\nexport const n = h;\n`,
      }),
    ).toEqual([unread("src/cli/h.js")]);
    expect(
      findingsWith({
        "plugins/host/h.mjs": `export const h = 1;\n`,
        "plugins/host/new.ts": `import { h } from "./h.mjs";\nexport const n = h;\n`,
      }),
    ).toEqual([unread("plugins/host/h.mjs")]);
  });

  test("a data file, a test, a script and a package below node_modules are allowed", () => {
    expect(
      findingsWith({
        "src/cli/data.json": "{}\n",
        "hooks/run.sh": "true\n",
        "tests/helper.mjs": `export const n = 1;\n`,
        "scripts/tool.mts": `export const n = 1;\n`,
        "plugins/host/node_modules/a/index.js": `module.exports = 1;\n`,
      }),
    ).toEqual([]);
  });
});

describe("require and createRequire in another place than a plain call", () => {
  const value = (count: number, held = 0, file = LOADER): string =>
    `new D7 ${file}: ${count} uses of require or createRequire other than a plain call, ${held} recorded; use an import`;

  for (const [name, text] of [
    ["another name", `const load = require;\nload("../src/core/fresh.ts");`],
    ["call", `require.call(null, "../src/core/fresh.ts");`],
    ["a comma", `(0, require)("../src/core/fresh.ts");`],
    ["a cast", `(require as any)("../src/core/fresh.ts");`],
    ["a mark of presence", `require!("../src/core/fresh.ts");`],
    ["a member of the global object", `globalThis.require("../src/core/fresh.ts");`],
    ["a member in brackets", `(globalThis as any)["require"]("../src/core/fresh.ts");`],
    ["a member of the main module", `process.mainModule!.require("../src/core/fresh.ts");`],
    ["a member of module that is not called", `export const load = module.require;`],
    ["a member taken apart", `const { require: load } = module;\nload("../src/core/fresh.ts");`],
    ["a short property", `export const n = { require };`],
    [
      "createRequire by another name from an import()",
      `const { createRequire: make } = await import("node:module");\nexport const n = make;`,
    ],
    [
      "createRequire that is not called",
      `import { createRequire as make } from "node:module";\nexport const load = [make];`,
    ],
    ["createRequire passed on", `export { createRequire as make } from "node:module";`],
  ] as const) {
    test(`${name} is counted and refused`, () => {
      expect(findingsWith({ [LOADER]: `${text}\n` })).toEqual([value(1)]);
    });
  }

  test("a command is held like a hook", () => {
    expect(
      findingsWith({ [NEW]: `export const n = (require as any)("../core/fresh.ts");\n` }),
    ).toContain(value(1, 0, NEW));
  });

  test("a recorded use passes and a second one is refused", () => {
    const text = `const load = require;\n`;
    const base = recorded({ [LOADER]: text });
    expect(read(base, LOADS)).toBe(`{"file":"${LOADER}","form":"require as a value","count":1}\n`);
    expect(findingsWith({ [LOADER]: `${text}const more = require;\n` }, base)).toEqual([
      value(2, 1),
    ]);
  });

  test("a plain call counts once, and the same word elsewhere does not count", () => {
    const base = recorded({ [LOADER]: `(require)("../src/core/config.ts");\n` });
    expect(read(base, LOADS)).toBe(`{"file":"${LOADER}","form":"require","count":1}\n`);
    expect(
      findingsWith({
        [LOADER]: [
          `import type { createRequire } from "node:module";`,
          `interface Flags { require: boolean; }`,
          `const flags: Flags = { require: true };`,
          `const { require: wanted } = flags;`,
          `export const n = [flags.require, flags["require"], wanted, typeof require, "require"];`,
          "",
        ].join("\n"),
      }),
    ).toEqual([]);
  });
});

describe("a name given on by a declaration of its own", () => {
  const RELAY = "src/core/loose/relay.ts";
  const IMPORT = `import fallback, { fresh as f, type Fresh as F } from "../fresh.ts";\nimport * as all from "../fresh.ts";\n`;
  const relayed = (relay: string, taken: string): ReadonlyArray<string> =>
    findingsWith({
      [RELAY]: `${IMPORT}${relay}\n`,
      [NEW]: `import ${taken} from "../core/loose/relay.ts";\n`,
    });

  for (const [name, relay, taken] of [
    ["a constant", "export const fresh = f;", "{ fresh }"],
    ["a constant with a cast", "export const fresh = (f as unknown) as number;", "{ fresh }"],
    ["a constant of a namespace", "export const fresh = all.fresh;", "{ fresh }"],
    ["a namespace taken apart", "export const { fresh: g } = all;", "{ g }"],
    ["a chain of constants", "const a = f;\nconst b = a;\nexport { b as fresh };", "{ fresh }"],
    ["a type", "export type Fresh = F;", "type { Fresh }"],
    ["a type of a namespace", "export type Fresh = all.Fresh;", "type { Fresh }"],
    ["a type by import()", `export type Fresh = import("../fresh.ts").Fresh;`, "type { Fresh }"],
    ["a default in parentheses", "export default (f);", "g"],
    ["a default of a default", "export default fallback;", "g"],
    ["an import equals", "export import fresh = all.fresh;", "{ fresh }"],
    ["a member in brackets", `export const fresh = all["fresh"];`, "{ fresh }"],
    ["a default of a member in brackets", `export default (all["fresh"]);`, "g"],
    ["typeof a name", "export type Fresh = typeof f;", "type { Fresh }"],
    ["typeof a default", "export type Fresh = typeof fallback;", "type { Fresh }"],
    ["typeof a member", "export type Fresh = typeof all.fresh;", "type { Fresh }"],
    ["typeof a constant", "const a = f;\nexport type Fresh = typeof a;", "type { Fresh }"],
    ["typeof an import()", `export type Fresh = typeof import("../fresh.ts");`, "type { Fresh }"],
    ["a type in parentheses", "export type Fresh = ((F));", "type { Fresh }"],
    ["a member type", `export type Fresh = (typeof all)["fresh"];`, "type { Fresh }"],
    [
      "a member type of an import()",
      `export type Fresh = (typeof import("../fresh.ts"))["fresh"];`,
      "type { Fresh }",
    ],
  ] as const) {
    test(`${name} counts for the file behind it`, () => {
      expect(relayed(relay, taken)).toEqual([
        targetFinding("cli", NEW, `, reached through ${RELAY}`),
      ]);
    });
  }

  test("a declaration that makes something new counts for its own file", () => {
    for (const [relay, taken] of [
      ["export const fresh = f + 1;", "{ fresh }"],
      ["export const fresh = [f];", "{ fresh }"],
      ["export const fresh = () => f;", "{ fresh }"],
      ["const f2 = { f };\nexport const fresh = f2.f;", "{ fresh }"],
      ["export type Fresh = F | null;", "type { Fresh }"],
      ["export type Fresh = Readonly<F>;", "type { Fresh }"],
      ["export type Fresh = F<string>;", "type { Fresh }"],
      ["export const fresh = f.length;", "{ fresh }"],
      [`export const fresh = f["length"];`, "{ fresh }"],
      ["const key = 'fresh';\nexport const fresh = all[key];", "{ fresh }"],
      ["const own = 1;\nexport type Fresh = typeof own;", "type { Fresh }"],
      ["export type Fresh = (F | null);", "type { Fresh }"],
      ["export type Fresh = keyof typeof all;", "type { Fresh }"],
      [`export type Fresh = F["a"];`, "type { Fresh }"],
      [`export type Fresh = (typeof all.fresh)["toFixed"];`, "type { Fresh }"],
      [`export type Fresh = import("../fresh.ts").Fresh["a"];`, "type { Fresh }"],
      ["export type Fresh = (typeof all)[keyof typeof all];", "type { Fresh }"],
      ["export type Fresh<T> = typeof f;", "type { Fresh }"],
      ["export default { f };", "g"],
      ["const a = b;\nconst b = a;\nexport { a };", "{ a }"],
    ] as const) {
      const findings = relayed(relay, taken);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toStartWith(`new D7 ${NEW} -> ${RELAY}: the list of cli does not hold`);
    }
  });
});

describe("a barrel that forwards one name twice", () => {
  const PASS = "src/core/brain/pass.ts";
  const BARREL = "src/core/loose/barrel.ts";
  const namespace = `import * as all from "../core/loose/barrel.ts";\nexport const n = all;\n`;

  for (const [name, pass, barrel] of [
    [
      "a name",
      `export { config } from "../config.ts";\n`,
      `export { config, config as settings } from "../brain/pass.ts";\n`,
    ],
    [
      "a namespace",
      `export * as config from "../config.ts";\n`,
      `export { config, config as settings } from "../brain/pass.ts";\n`,
    ],
    [
      "a name behind a star",
      `export * from "../config.ts";\n`,
      `export { config, config as settings } from "../brain/pass.ts";\n`,
    ],
  ] as const) {
    test(`${name} never counts for the file that only passes it on`, () => {
      const findings = findingsWith({ [PASS]: pass, [BARREL]: barrel, [NEW]: namespace });
      // The new flat file is refused by L4, a star by D2; D7 names the barrel alone.
      expect(findings.filter((line) => line.includes("D7"))).toEqual([
        looseFinding(BARREL, NAMELESS),
      ]);
    });
  }

  test("the same barrel over an unlisted file is refused for that file alone", () => {
    const findings = findingsWith({
      [PASS]: `export { fresh } from "../fresh.ts";\n`,
      [BARREL]: `export { fresh, fresh as other } from "../brain/pass.ts";\n`,
      [NEW]: namespace,
    });
    expect(findings.filter((line) => line.includes("D7"))).toEqual([
      targetFinding("cli", NEW, `, reached through ${BARREL}`),
      looseFinding(BARREL, NAMELESS),
    ]);
  });

  test("two files that hold each other as a namespace end", () => {
    const findings = findingsWith({
      "src/core/loose/x.ts": `export * as other from "./y.ts";\nexport { fresh } from "../fresh.ts";\n`,
      "src/core/loose/y.ts": `export * as back from "./x.ts";\nexport { other as again } from "./x.ts";\n`,
      [NEW]: `import * as all from "../core/loose/y.ts";\nexport const n = all;\n`,
    });
    expect(findings.filter((line) => line.includes("D7"))).toEqual([
      targetFinding("cli", NEW, ", reached through src/core/loose/y.ts"),
      looseFinding("src/core/loose/x.ts", NAMELESS, ", reached through src/core/loose/y.ts"),
      looseFinding("src/core/loose/y.ts", NAMELESS),
    ]);
  });
});

describe("guards of the lists", () => {
  test("the update never raises a count", () => {
    const text = `export const n = require("../src/core/config.ts");\n`;
    const base = recorded({ [LOADER]: text });
    const root = copyOf(base);
    write(root, { [LOADER]: `${text}require("../src/core/config.ts");\n` });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LOADS)).toBe(read(base, LOADS));
    expect(check(root, base).code).toBe(1);
  });

  test("an import between entry units gives no line and no D7 finding", () => {
    const files = {
      "src/mcp/new.ts": `import { main } from "../cli/main.ts";\nexport const n = main;\n`,
    };
    expect(findingsWith(files).filter((line) => line.includes("D7"))).toEqual([]);
    expect(existsSync(join(recorded(files), LOADS))).toBe(false);
  });

  test("a side effect import beside a named one counts for the whole file", () => {
    const relay = {
      "src/core/loose/relay.ts": `export { fresh } from "../fresh.ts";\nexport const own = 1;\n`,
    };
    const named = `import { own } from "../core/loose/relay.ts";\nexport const n = own;\n`;
    const own = looseFinding("src/core/loose/relay.ts", "the name own has no origin in the base");
    expect(findingsWith({ ...relay, [NEW]: named })).toEqual([own]);
    expect(findingsWith({ ...relay, [NEW]: `import "../core/loose/relay.ts";\n${named}` })).toEqual(
      [targetFinding("cli", NEW, ", reached through src/core/loose/relay.ts"), own],
    );
  });

  test("the path of a require is read from a template text", () => {
    const base = recorded({ [LOADER]: "require(`../src/core/config.ts`);\n" });
    expect(findingsWith({ [LOADER]: "require(`../src/core/fresh.ts`);\n" }, base)).toEqual([
      targetFinding("hooks", LOADER),
    ]);
  });

  test("a name declared by taking a value apart counts for its own file", () => {
    const relay = `export const { Fresh, deep: [fresh] } = { Fresh: 1, deep: [2] };\nexport * from "../fresh.ts";\n`;
    const taken = `import { Fresh, fresh } from "../core/loose/relay.ts";\nexport const n = [Fresh, fresh];\n`;
    const findings = findingsWith({ "src/core/loose/relay.ts": relay, [NEW]: taken });
    // The star is refused by D2; the names it would reach are covered by the own ones.
    expect(findings.filter((line) => line.includes("D7"))).toEqual([
      looseFinding("src/core/loose/relay.ts", "the names Fresh, fresh have no origin in the base"),
    ]);
  });

  test("the update leaves no empty directory behind", () => {
    const root = copyOf(BASE);
    write(root, {
      "src/cli/main.ts": "export const main = 1;\n",
      "src/mcp/tool.ts": "export const tool = 1;\n",
      "hooks/start.ts": "export const start = 1;\n",
    });
    expect(update(root, BASE).code).toBe(0);
    expect(existsSync(join(root, "boundaries", "callers"))).toBe(false);
    expect(check(root, BASE).findings).toEqual([]);
  });
});

describe("a refusal says what to do", () => {
  test("an error of a hook names the way to write the path", () => {
    const root = copyOf(BASE);
    write(root, { "hooks/new.ts": `require("../src/core/fresh");\n` });
    expect(run(root, ["--check"]).findings).toContain(
      "error - hooks/new.ts: unresolved ../src/core/fresh; write the path of a file of the repository, with its extension",
    );
  });

  test("a line of a list that grew names the way back", () => {
    const root = copyOf(BASE);
    write(root, {
      [NEW]: `import { fresh } from "../core/fresh.ts";\nexport const n = fresh;\n`,
      "boundaries/callers/cli.txt": `${FLAT}\n${FRESH}\n`,
    });
    expect(check(root, BASE).findings).toEqual([
      `grown D7 boundaries/callers/cli.txt -> ${FRESH}: the base lacks this line; remove it; use the door of core/paths, its owner, or have the name added there`,
    ]);
  });

  test("a path into node_modules names the import of the package", () => {
    const finding = (file: string, target: string): string =>
      `forbidden D7 ${file} -> ${target}: a path into node_modules; import the package by its name`;
    expect(
      findingsWith({
        "node_modules/a/index.js": `export const a = 1;\n`,
        "plugins/host/node_modules/b/index.js": `export const b = 1;\n`,
        [NEW]: `import { a } from "../../node_modules/a/index.js";\nexport const n = a;\n`,
        "plugins/host/new.ts": `import { b } from "./node_modules/b/index.js";\nexport const n = b;\n`,
      }),
    ).toEqual([
      finding("plugins/host/new.ts", "plugins/host/node_modules/b/index.js"),
      finding(NEW, "node_modules/a/index.js"),
    ]);
  });

  test("a package imported by its name is allowed", () => {
    expect(findingsWith({ [NEW]: `import ts from "typescript";\nexport const n = ts;\n` })).toEqual(
      [],
    );
  });

  test("a stale line names the update, and the update settles it", () => {
    const root = copyOf(BASE);
    write(root, { "src/mcp/tool.ts": "export const tool = 1;\n" });
    expect(check(root, BASE).findings).toEqual([
      `stale D7 boundaries/callers/mcp.txt -> ${SERVED}: mcp takes no name of it; ${UPDATE}`,
    ]);
    expect(update(root, BASE).code).toBe(0);
    expect(check(root, BASE).findings).toEqual([]);
  });
});
