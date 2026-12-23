/**
 * Wrong trees that keep every file and every declaration, and still
 * behave otherwise: another order of the files that run, a mock that no
 * longer holds, a value that a door passes on as a type, a list that no
 * longer follows from the imports. `verify-doors` names each of them,
 * and accepts the tree beside it that differs in nothing that matters.
 */
import { describe, expect, test } from "bun:test";

import { catalogue, declaration } from "../helpers/boundaries-modules-fixture.ts";
import { PATHS_DOOR, PATHS_TIME, TIME_SHIM } from "../helpers/relocation-doors.ts";
import {
  BASE,
  CATALOGUE,
  CLI_LISTS_PATHS,
  DOOR,
  HELPER,
  main,
  MAIN,
  MIXED,
  OLD,
  OWN,
  SCRIPT,
  TEST,
  text,
  user,
  USER,
  verifyDoorsFixtures,
  type Changes,
} from "../helpers/relocation-verify-doors.ts";

const { findings, rewritten, verifyDoors } = verifyDoorsFixtures();

const SETUP = "src/core/loose/setup.ts";
const FORWARD = "../core/loose/mixed.ts";

/** Passes `now` on and loads the setup file first. */
const LOADS_SETUP = text(
  `export { ready } from "./setup.ts";`,
  `export { now } from "../paths/index.ts";`,
);
const REWRITE = { [USER]: user(DOOR), ...CLI_LISTS_PATHS };

function runsBefore(point: string, first: string, second: string): string[] {
  return ["order", point, `${point} runs ${first} before ${second}, the base runs it after`];
}

describe("another order of the same files", () => {
  /** The entry file loads the importer first and the forwarder, with the setup file, after it. */
  const early = text(
    `import { u } from "./user.ts";`,
    `import "../core/loose/mixed.ts";`,
    `export const m = u;`,
  );
  /** The importer reads the name only when it is called, so its own place does not count. */
  const later = "export const u = () => now;";
  const base = (setup: string, time: string): Changes => ({
    [MAIN]: early,
    [MIXED]: LOADS_SETUP,
    [SETUP]: text(setup),
    [PATHS_TIME]: text(time, `export const isoSecond = (): string => "clock";`),
    [USER]: user(FORWARD, later),
    "src/core/loose/table.ts": `export const table = new Map<string, number>();\n`,
  });
  const change = { ...REWRITE, [USER]: user(DOOR, later) };
  const SETS_HOST = `globalThis.ready = "yes";\nexport const ready = 1;`;

  test.each([
    [
      "a read of the global object after the write",
      SETS_HOST,
      `export const now = String(globalThis.ready);`,
    ],
    ["two writes", SETS_HOST, `globalThis.ready = "no";\nexport const now = 1;`],
    [
      "a table of the tree that is filled and read",
      `import { table } from "./table.ts";\ntable.set("a", 1);\nexport const ready = 1;`,
      `import { table } from "../loose/table.ts";\nexport const now = table.get("a");`,
    ],
    [
      "a write behind a call",
      `const fill = (): void => {\n  globalThis.ready = "yes";\n};\nfill();\nexport const ready = 1;`,
      `const read = (): string => String(globalThis.ready);\nexport const now = read();`,
    ],
    [
      "a package",
      `export { ready } from "example-package";`,
      `globalThis.ready = "no";\nexport const now = 1;`,
    ],
  ])("%s is named with the point", (name, setup, time) => {
    const first = name === "a package" ? "package example-package" : SETUP;
    expect(findings(base(setup, time), change)).toEqual([runsBefore(MAIN, PATHS_TIME, first)]);
  });

  test.each([
    ["a file that only declares", SETS_HOST, `export const now = (): string => "now";`],
    [
      "tables that are made and no more",
      `export const ready = new Map([["a", 1]]);`,
      `export const now = Object.freeze({ a: [1, 2].map(String) });`,
    ],
    [
      "a package beside a read of the tree",
      `export { ready } from "example-package";`,
      `import { table } from "../loose/table.ts";\nexport const now = table;`,
    ],
  ])("%s may change places", (_name, setup, time) => {
    expect(findings(base(setup, time), change)).toEqual([]);
  });

  test("a read that comes after a write it came before", () => {
    const reads = `export const now = String(globalThis.ready);`;
    expect(
      findings(
        {
          ...base(SETS_HOST, reads),
          ...CLI_LISTS_PATHS,
          [MAIN]: `${early}import "../core/paths/index.ts";\n`,
          [USER]: user(DOOR, later),
        },
        { [USER]: user(FORWARD, later) },
      ),
    ).toEqual([runsBefore(MAIN, SETUP, PATHS_TIME)]);
  });

  test("the importer itself runs before what it reads is set", () => {
    const declares = `export const now = (): string => "now";`;
    expect(findings({ ...base(SETS_HOST, declares), [USER]: user(FORWARD) }, REWRITE)).toEqual([
      runsBefore(MAIN, USER, SETUP),
    ]);
  });

  test("a cycle that is entered at another file", () => {
    const left = "src/core/loose/left.ts";
    const right = "src/core/loose/right.ts";
    const both = (...imports: ReadonlyArray<string>): string =>
      text(...imports, `export const u = [l, r];`);
    expect(
      findings(
        {
          [MAIN]: main(),
          [left]: text(
            `import { r } from "./right.ts";`,
            `export const l = 1;`,
            `export const later = () => r;`,
          ),
          [right]: text(`export { l } from "./left.ts";`, `export const r = 2;`),
          [USER]: both(`import { l, r } from "../core/loose/right.ts";`),
        },
        {
          [USER]: both(
            `import { l } from "../core/loose/left.ts";`,
            `import { r } from "../core/loose/right.ts";`,
          ),
        },
      ),
    ).toEqual([runsBefore(MAIN, right, left)]);
  });

  test("a file that no longer waits for another one", () => {
    const waits = text(`globalThis.ready = await 1;`, `export const ready = 1;`);
    const reads = "export const u = [now, globalThis.ready];";
    expect(
      findings(
        {
          [MAIN]: text(`import "../core/loose/mixed.ts";`, `import "./user.ts";`),
          [MIXED]: LOADS_SETUP,
          [SETUP]: waits,
          [USER]: user(FORWARD, reads),
        },
        { [USER]: user(DOOR, reads), ...CLI_LISTS_PATHS },
      ),
    ).toEqual([["order", USER, `${USER} no longer waits for ${SETUP}`]]);
  });
});

describe("a file that is run by itself outside src", () => {
  const base = { [MIXED]: LOADS_SETUP, [SETUP]: `globalThis.a = 1;\nexport const ready = 1;\n` };
  const old = "../src/core/loose/mixed.ts";
  const door = "../src/core/paths/index.ts";
  const lost = (point: string): string[] => [
    "load-lost",
    point,
    `${point} no longer loads ${SETUP}, which has a top-level effect`,
  ];

  test.each([TEST, SCRIPT])("%s loses an effect", (path) => {
    expect(findings({ ...base, [path]: user(old) }, { [path]: user(door) })).toEqual([lost(path)]);
  });

  test("the loss reaches a test through its helper", () => {
    expect(
      findings(
        {
          ...base,
          [HELPER]: user(`../${old}`),
          [TEST]: `import { u } from "./helpers/one.ts";\nu();\n`,
        },
        { [HELPER]: user(`../${door}`) },
      ),
    ).toEqual([lost(HELPER), lost(TEST)]);
  });

  test("a gained file is named", () => {
    const shim = "../src/core/brain/time.ts";
    expect(findings({ [TEST]: user(shim) }, { [TEST]: user(door) })).toEqual([
      ["load-added", TEST, `${TEST} gains ${PATHS_DOOR}`],
    ]);
  });
});

describe("an import that the runtime drops", () => {
  const typeOnly = "export type U = typeof now;";

  test("loads nothing before or after, so it gains nothing", () => {
    expect(
      findings(
        { [MAIN]: `import "./user.ts";\n`, [USER]: user(OLD, typeOnly) },
        { [USER]: user(DOOR, typeOnly), ...CLI_LISTS_PATHS },
      ),
    ).toEqual([]);
  });

  test("does not count as the import that keeps an effect", () => {
    expect(
      findings(
        {
          [MAIN]: text(
            `import { now } from "../core/loose/mixed.ts";`,
            `import type { m } from "./user.ts";`,
            `import { own } from "../core/paths/index.ts";`,
            `import { u } from "./user.ts";`,
            `export const all = [u, own];`,
            `export type T = typeof now | typeof m;`,
          ),
          [PATHS_DOOR]: text(`export { now } from "./time.ts";`, `export const own = 1;`),
          [MIXED]: LOADS_SETUP,
          [SETUP]: `globalThis.a = 1;\nexport const ready = 1;\n`,
          [USER]: user(FORWARD, "export const u = now;\nexport const m = 1;"),
        },
        { [USER]: user(DOOR, "export const u = now;\nexport const m = 1;") },
      ),
    ).toEqual([
      ["load-lost", MAIN, `${MAIN} no longer loads ${SETUP}, which has a top-level effect`],
    ]);
  });
});

describe("a name that a door does not pass on as it was", () => {
  const LOADED = main(`import "../core/loose/own.ts";`);
  const to = { [USER]: user("../core/loose/own.ts") };
  const became = (what: string): string[][] => [
    ["binding", USER, `${USER}: now (import now) ${what}`],
  ];

  test.each([
    ["the export", `export type { now } from "../paths/time.ts";\n`],
    ["one name of the export", `export { type now } from "../paths/time.ts";\n`],
    [
      "the import before the export",
      `import type { now } from "../paths/time.ts";\nexport { now };\n`,
    ],
    ["a file further down", `export { now } from "./types.ts";\n`],
  ])("%s is type-only", (_name, own) => {
    expect(
      findings(
        {
          [MAIN]: LOADED,
          [USER]: user(OLD),
          [OWN]: own,
          "src/core/loose/types.ts": `export type { now } from "../paths/time.ts";\n`,
        },
        to,
      ),
    ).toEqual(became("was a value and is a type"));
  });

  test("a file that exports its own value as a type", () => {
    const base = {
      [MAIN]: LOADED,
      [MIXED]: `export { value as now } from "./own.ts";\n`,
      [OWN]: `const now = 1;\nexport { now as value };\nexport type { now };\n`,
      [USER]: user(FORWARD),
    };
    expect(findings(base, to)).toEqual(became("was a value and is a type"));
  });

  test("two star exports hold the name", () => {
    const [found] = findings(
      {
        [MAIN]: LOADED,
        [USER]: user(OLD),
        [OWN]: `export * from "../paths/time.ts";\nexport * from "./second.ts";\n`,
        "src/core/loose/second.ts": `export const now = 1;\n`,
      },
      to,
    );
    expect(found?.slice(0, 2)).toEqual(["binding", USER]);
    expect(found?.[2]).toStartWith(`${USER}: now (import now) named ${PATHS_TIME}#now and names`);
  });

  test("a name that ends in a package is followed to it", () => {
    const base = {
      [MAIN]: main(`import "../core/loose/own.ts";`),
      [MIXED]: `export { join as now } from "./own.ts";\n`,
      [OWN]: `export { join, join as now, resolve } from "node:path";\n`,
      [USER]: user(FORWARD),
    };
    expect(findings(base, to)).toEqual([]);
    const other = {
      [USER]: `import { resolve as now } from "../core/loose/own.ts";\nexport const u = now;\n`,
    };
    expect(findings(base, other).map(([code]) => code)).toEqual(["binding", "binding"]);
  });

  test("an attribute of the import is lost", () => {
    const take = (attribute: string): string =>
      text(`import page from "../core/loose/page.json"${attribute};`, `export const u = page;`);
    const [found, ...more] = findings(
      {
        [MAIN]: main(),
        [USER]: take(` with { type: "text" }`),
        "src/core/loose/page.json": "{}\n",
      },
      { [USER]: take("") },
    );
    expect(found?.slice(0, 2)).toEqual(["binding", USER]);
    expect(more.every(([code]) => code === "binding")).toBe(true);
  });
});

test("a line break that ends a statement counts", () => {
  const body = (gap: string): string => `export const u = () => {\n  now();\n  return${gap}1;\n};`;
  expect(
    findings(
      { [MAIN]: main(), [USER]: user(OLD, body(" ")) },
      { [USER]: user(DOOR, body("\n  ")) },
    ).map(([code]) => code),
  ).toEqual(["code"]);
});

describe("a mock of a test", () => {
  /** Loads the door beside the old path, so that only the way of the name changes. */
  const both = (from: string): string => text(`import "../core/paths/index.ts";`, user(from));
  const mocking = (path: string, loads: string): string =>
    text(
      `import { mock } from "bun:test";`,
      `mock.module("${path}", () => ({ now: () => "mock" }));`,
      `export const run = () => import("${loads}");`,
    );
  const SHIM = "../src/core/brain/time.ts";
  const LOADS_USER = "../src/cli/user.ts";

  test("a name that no longer passes the mocked file, and the mock without a use", () => {
    expect(
      findings({ [USER]: both(OLD), [TEST]: mocking(SHIM, LOADS_USER) }, { [USER]: both(DOOR) }),
    ).toEqual([
      ["mock", USER, `${USER}: now no longer passes ${TIME_SHIM}, which ${TEST} mocks`],
      ["mock", TEST, `${TEST} mocks ${TIME_SHIM}, which nothing it loads imports any more`],
    ]);
  });

  test("a name that comes under a mock", () => {
    expect(
      findings(
        { [USER]: both(OLD), [TEST]: mocking("../src/core/paths/index.ts", LOADS_USER) },
        { [USER]: both(DOOR) },
      ),
    ).toEqual([["mock", USER, `${USER}: now now passes ${PATHS_DOOR}, which ${TEST} mocks`]]);
  });

  test("a mock that names its path elsewhere in the file counts, one that cannot be read is listed", () => {
    const indirect = (path: string): string =>
      text(
        `import { mock } from "bun:test";`,
        `const replace = (path: string) => mock.module(path, () => ({}));`,
        `replace(${path});`,
        `export const run = () => import("${LOADS_USER}");`,
      );
    const base = (path: string): Changes => ({ [USER]: both(OLD), [TEST]: indirect(path) });
    expect(
      findings(base(`"${SHIM}"`), { [USER]: both(DOOR) }).map(([code, from]) => [code, from]),
    ).toEqual([
      ["mock", USER],
      ["mock", TEST],
    ]);
    const { report } = verifyDoors(rewritten(base("process.argv[2]!"), { [USER]: both(DOOR) }));
    expect(report.refusals).toEqual([]);
    expect(report.notes).toContain(`a mock whose path cannot be read: ${TEST}:2`);
  });

  test("a mock of a test that never loads the importer is no finding", () => {
    expect(
      findings(
        { [USER]: both(OLD), [TEST]: mocking(SHIM, "../src/core/paths/time.ts") },
        { [USER]: both(DOOR) },
      ),
    ).toEqual([]);
  });
});

describe("a list that does not follow from the imports", () => {
  const PATHS_DECLARATION = "src/core/paths/module.json";
  const PAGE = "docs/module-catalogue.md";
  const paths = { name: "core/paths", layer: "kernel" };
  const sessions = { name: "core/sessions", layer: "domain", allow: ["core/paths"] };
  const cli = (allow: string[]): Changes => ({
    [CATALOGUE]: catalogue(paths, sessions, {
      name: "cli",
      layer: "composition",
      units: ["cli"],
      allow,
    }),
  });
  /** A catalogue whose row of the sessions intends to import `modules`. */
  const intending = (modules: ReadonlyArray<string>): string => {
    const value = JSON.parse(catalogue(paths, { ...sessions, allow: [] }));
    value.modules[1].intended = modules;
    return `${JSON.stringify(value)}\n`;
  };
  const LATE = { [USER]: user(OLD), [MAIN]: `import "./user.ts";\n` };
  const page = (cell: string, head = "# Modules"): string =>
    text(head, "", "## Modules", "", `| \`cli\` | text | ${cell} |`);

  const RULES: ReadonlyArray<readonly [string, Changes, Changes, ReadonlyArray<string>]> = [
    [
      "the row of a module without a declaration is stale",
      LATE,
      {
        [USER]: `import type { now } from "../core/paths/index.ts";\nexport type U = typeof now;\n`,
      },
      [`${CATALOGUE}: the row cli lists other modules than its files import`],
    ],
    [
      "another field of the catalogue changed",
      BASE,
      { [CATALOGUE]: catalogue({ ...paths, layer: "domain" }, sessions) },
      [`${CATALOGUE}: ${CATALOGUE} differs in more than allow and intended`],
    ],
    [
      "the catalogue is no object",
      BASE,
      { [CATALOGUE]: "[]\n" },
      [`${CATALOGUE}: ${CATALOGUE} is no JSON object`],
    ],
    [
      "another field of a declaration changed",
      BASE,
      { [PATHS_DECLARATION]: declaration("kernel", [], { note: "new" }) },
      [
        `${PATHS_DECLARATION}: ${PATHS_DECLARATION} differs in another field than allow and exceptions`,
      ],
    ],
    [
      "a declaration is no object",
      BASE,
      { [PATHS_DECLARATION]: "[]\n" },
      [`${PATHS_DECLARATION}: ${PATHS_DECLARATION} is no JSON object`],
    ],
    [
      "a declaration holds an exception it did not hold",
      BASE,
      {
        [PATHS_DECLARATION]: declaration("kernel", [], {
          exceptions: [{ imports: "core/loose/new.ts", until: "x" }],
        }),
      },
      [
        `${PATHS_DECLARATION}: ${PATHS_DECLARATION} holds the new exception {"imports":"core/loose/new.ts","until":"x"}`,
      ],
    ],
    [
      "a module leaves the list intended and does not come into allow",
      { ...BASE, [CATALOGUE]: intending(["core/paths"]) },
      { [CATALOGUE]: intending([]) },
      [`${CATALOGUE}: the row core/sessions has another list intended`],
    ],
    [
      "a declaration allows a module it does not import",
      BASE,
      { [PATHS_DECLARATION]: declaration("kernel", ["core/sessions"]) },
      [],
    ],
    [
      "a cell of the page differs from the row",
      { ...LATE, ...cli([]), [PAGE]: page("nothing") },
      { ...REWRITE },
      [`${PAGE}: the row cli of the page differs from ${CATALOGUE}`],
    ],
    [
      "the page changed beside its cells",
      { ...BASE, ...cli(["core/paths"]), [PAGE]: page("`core/paths`") },
      { [PAGE]: page("`core/paths`", "# Other") },
      [`${PAGE}: ${PAGE} differs in more than the last cell of its rows`],
    ],
  ];

  test.each(RULES)("%s", (_name, base, change, expected) => {
    const found = findings(base, change).filter(([code]) => code === "declaration");
    expect(found.length).toBeGreaterThan(0);
    const named = found.map(([, from, detail]) => `${from}: ${detail}`);
    for (const line of expected) expect(named).toContain(line);
  });

  test("lists that follow from the imports are accepted and counted", () => {
    const root = rewritten(
      { ...BASE, ...cli([]), [PAGE]: page("nothing") },
      { ...REWRITE, [PAGE]: page("`core/paths`") },
    );
    const { report } = verifyDoors(root);
    expect(report.refusals).toEqual([]);
    expect(report.classes).toContainEqual({
      name: "changed declarations and catalogue files",
      count: 2,
    });
  });

  test("a stale list that the base already had is no finding", () => {
    expect(findings(BASE, { [USER]: user(DOOR) })).toEqual([]);
    const wrongCell = { ...BASE, ...cli(["core/paths"]), [PAGE]: page("nothing") };
    expect(findings(wrongCell, { [USER]: user(DOOR) })).toEqual([]);
  });
});

test("the paths of the scope list that still have importers are named", () => {
  const { report } = verifyDoors(
    rewritten({ ...BASE, [TEST]: user("../src/core/brain/time.ts") }, {}),
  );
  expect(report.notes).toEqual([`still imported: ${TIME_SHIM} by 2 files`]);
  const after = verifyDoors(rewritten(BASE, { [USER]: user(DOOR) }));
  expect(after.report.notes).toEqual([]);
});
