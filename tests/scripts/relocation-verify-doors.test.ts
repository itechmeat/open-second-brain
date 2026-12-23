/**
 * The proof of a door rewrite (`verify-doors`) on synthetic git
 * repositories. Every wrong tree is made by hand, never by the `doors`
 * command, so the proof is held to the base and not to the rewrite. A
 * case states all findings of its tree, so a tree with one fault gives
 * the finding of that fault and no other.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import { PATHS_DOOR, PATHS_TIME, TIME_SHIM } from "../helpers/relocation-doors.ts";
import { snapshotTree } from "../helpers/relocation-tree.ts";
import {
  BASE,
  CLI_LISTS_PATHS,
  DOOR,
  HOOK,
  main,
  MAIN,
  MIXED,
  OLD,
  OTHER,
  OWN,
  text,
  user,
  USER,
  verifyDoorsFixtures,
} from "../helpers/relocation-verify-doors.ts";

const { findings, mkTemp, rewritten, scopeFile, verifyDoors } = verifyDoorsFixtures();

describe("a rewrite that holds", () => {
  test("statements that are split, merged, moved and retargeted give no finding", () => {
    const root = rewritten(
      {
        "src/core/paths/index.ts": text(
          `export { now } from "./time.ts";`,
          `export type { Shape } from "./time.ts";`,
        ),
        [MAIN]: main(),
        [USER]: text(
          `import { now, type Shape } from "../core/brain/time.ts";`,
          `export { isoSecond as clock } from "../core/brain/time.ts";`,
          `type Same = import("../core/brain/time.ts").Shape;`,
          `export const u: [string, Shape | Same | null] = [now(), null];`,
        ),
      },
      {
        [USER]: text(
          `export { isoSecond as clock } from "../core/paths/time.ts";`,
          `import type { Shape } from "../core/paths/index.ts";`,
          `import { now } from "../core/paths/index.ts";`,
          `type Same = import("../core/paths/index.ts").Shape;`,
          `export const u: [string, Shape | Same | null] = [`,
          `  now(),`,
          `  null,`,
          `];`,
        ),
      },
    );
    const { exitCode, report } = verifyDoors(root);
    expect(report.refusals).toEqual([]);
    expect(exitCode).toBe(0);
    expect(report.edited.map((edit) => edit.path)).toEqual([USER]);
    expect(report.classes).toEqual([
      { name: "scope entries", count: 1 },
      { name: "changed code files", count: 1 },
      { name: "changed declarations and catalogue files", count: 0 },
      { name: "not decided by the imports", count: 0 },
      { name: "outside the comparison", count: 0 },
    ]);
  });

  test("an import on demand that takes the same name from the door gives no finding", () => {
    const load = (path: string): string =>
      text(
        `export const run = async (): Promise<string> => {`,
        `  const { now } = await import("${path}");`,
        `  return now();`,
        `};`,
      );
    expect(findings({ [USER]: load(OLD) }, { [USER]: load(DOOR), ...CLI_LISTS_PATHS })).toEqual([]);
  });

  test("records, scope list and report may change and are listed", () => {
    const root = rewritten(
      {
        ...BASE,
        "boundaries/recorded.txt": "old\n",
        "moved-paths.txt": `${TIME_SHIM}\n`,
      },
      {
        [USER]: user(DOOR),
        "boundaries/recorded.txt": "new\n",
        "boundaries/baseline/cli.txt": "new\n",
        "moved-paths.txt": `# the paths\n\n${TIME_SHIM}\n`,
        "proof.json": "{}\n",
      },
    );
    const scope = join(root, "moved-paths.txt");
    const { exitCode, report } = verifyDoors(root, ["--report", join(root, "proof.json")], scope);
    expect(report.refusals).toEqual([]);
    expect(exitCode).toBe(0);
    expect(report.notes).toEqual(
      [
        "boundaries/baseline/cli.txt",
        "boundaries/recorded.txt",
        "moved-paths.txt",
        "proof.json",
      ].map((path) => `outside the comparison: ${path}`),
    );
    expect(JSON.parse(readFileSync(join(root, "proof.json"), "utf8"))).toEqual(
      JSON.parse(JSON.stringify(report)),
    );
  });
});

describe("an edit that slips in", () => {
  const differs = (old: string, now: string): string[][] => [
    ["code", USER, `${USER} differs beyond its import and export statements: ${old} became ${now}`],
  ];

  test.each([
    ["a value", "export const u = [now, 1];", "export const u = [now, 2];", "1", "2"],
    [
      "a statement at the end",
      "export const u = now;",
      "export const u = now;\nu();",
      "the end of the file",
      "a new statement",
    ],
    [
      "a comment",
      "// one\nexport const u = now;",
      "// two\nexport const u = now;",
      "// one",
      "// two",
    ],
    ["a hole of an array", "export const u = [now, [,]];", "export const u = [now, []];", ",", "]"],
  ])("%s", (_name, before, after, old, now) => {
    expect(
      findings({ [MAIN]: main(), [USER]: user(OLD, before) }, { [USER]: user(DOOR, after) }),
    ).toEqual(differs(old, now));
  });

  test("the comment above an import counts", () => {
    expect(
      findings({ [MAIN]: main(), [USER]: `// keep\n${user(OLD)}` }, { [USER]: user(DOOR) }),
    ).toEqual(differs("// keep", "a new statement"));
  });

  test("a file added, removed or changed outside the code is named", () => {
    expect(
      findings(
        { ...BASE, "docs/guide.md": "old\n", "docs/module.json": "{}\n" },
        {
          [USER]: user(DOOR),
          [TIME_SHIM]: null,
          "docs/guide.md": "new\n",
          "docs/module.json": "[]\n",
          "src/core/loose/new.ts": "export const n = 1;\n",
        },
      ),
    ).toEqual([
      ["code", "docs/guide.md", "docs/guide.md changed"],
      ["code", "docs/module.json", "docs/module.json changed"],
      ["code", TIME_SHIM, `${TIME_SHIM} was removed`],
      ["code", "src/core/loose/new.ts", "src/core/loose/new.ts was added"],
    ]);
  });
});

describe("a name that reaches another binding", () => {
  const NOW = `${PATHS_TIME}#now`;
  const LOADED = main(`import "../core/loose/own.ts";`);

  test.each([
    [
      "a file with a name of the same spelling",
      `export const now = (): string => "other";\n`,
      `${OWN}#now`,
    ],
    [
      "a file that forwards another name under this one",
      `export { isoSecond as now } from "../paths/time.ts";\n`,
      `${PATHS_TIME}#isoSecond`,
    ],
    [
      "a file without the name",
      `export const later = 1;\n`,
      `no declaration of now through ${OWN}`,
    ],
  ])("%s", (_name, own, reached) => {
    expect(
      findings(
        { [MAIN]: LOADED, [USER]: user(OLD), [OWN]: own },
        { [USER]: user("../core/loose/own.ts") },
      ),
    ).toEqual([["binding", USER, `${USER}: now (import now) named ${NOW} and names ${reached}`]]);
  });

  test("another name of the same door under the old local name", () => {
    expect(
      findings(BASE, {
        [USER]: text(
          `import { isoSecond as now } from "../core/paths/time.ts";`,
          `export const u = now;`,
        ),
      }),
    ).toEqual([
      [
        "binding",
        USER,
        `${USER}: isoSecond (import now) named nothing and names ${PATHS_TIME}#isoSecond`,
      ],
      ["binding", USER, `${USER}: now (import now) named ${NOW} and names nothing`],
    ]);
  });

  test("a value that becomes a type", () => {
    const rest = "export type U = typeof now;";
    const type = user(DOOR, rest).replace("import {", "import type {");
    const point = `import { now } from "../core/paths/index.ts";\nimport "./user.ts";\nnow();\n`;
    expect(findings({ [MAIN]: point, [USER]: user(OLD, rest) }, { [USER]: type })).toEqual([
      ["binding", USER, `${USER}: now (import now) was a value and is a type`],
    ]);
  });

  test("a name taken on demand, a whole module and an import for its effect", () => {
    const forms = (path: string): string =>
      text(
        `export * from "${path}";`,
        `import "${path}";`,
        `export const run = async (): Promise<void> => {`,
        `  const { now } = await import("${path}");`,
        `  void now;`,
        `};`,
        `export const u = 1;`,
      );
    expect(
      findings(
        { [MAIN]: LOADED, [USER]: forms(OLD), [OWN]: `export const now = 1;\n` },
        { [USER]: forms("../core/loose/own.ts") },
      ),
    ).toEqual([
      ["binding", USER, `${USER}: * (export *) named ${TIME_SHIM}#* and names ${OWN}#*`],
      ["binding", USER, `${USER}: * (side effect) named ${TIME_SHIM}#* and names ${OWN}#*`],
      ["binding", USER, `${USER}: now (on demand 1) named ${NOW} and names ${OWN}#now`],
    ]);
  });
});

describe("a load point that gains a file", () => {
  test("the one point that did not load the door is named, a hook included", () => {
    expect(
      findings(
        { ...BASE, [HOOK]: `import { u } from "../src/cli/user.ts";\nexport const h = u;\n` },
        { [USER]: user(DOOR) },
      ),
    ).toEqual([["load-added", HOOK, `${HOOK} gains ${PATHS_DOOR}`]]);
  });

  test("an import on demand is compared with the file it named before", () => {
    const load = (path: string): string =>
      text(
        `export const run = async (): Promise<string> => {`,
        `  const { now } = await import("${path}");`,
        `  return now();`,
        `};`,
      );
    expect(
      findings(
        {
          [PATHS_DOOR]: `export { now } from "./time.ts";\nexport { other } from "./other.ts";\n`,
          [OTHER]: `export const other = 2;\n`,
          [USER]: load(OLD),
        },
        { [USER]: load(DOOR), ...CLI_LISTS_PATHS },
      ),
    ).toEqual([["load-added", PATHS_DOOR, `${PATHS_DOOR} gains ${OTHER}`]]);
  });
});

describe("a load point that loses something", () => {
  /** Files that run something as they load. */
  const EFFECTS: Readonly<Record<string, string>> = {
    "assignment.ts": `globalThis.a = 1;`,
    "base-class.ts": `export class A extends make() {}`,
    "call.ts": `export const a = make();`,
    "computed.ts": `export class A {\n  [make()] = 1;\n}`,
    "computed-method.ts": `export class A {\n  [make()]() {}\n}`,
    "decorator.ts": `@make\nexport class A {}`,
    "delete.ts": `delete globalThis.a;`,
    "decorated-member.ts": `export class A {\n  @make a = 1;\n}`,
    "decrement.ts": `let a = 0;\n--a;`,
    "increment.ts": `let a = 0;\n++a;`,
    "increment-after.ts": `let a = 0;\na++;`,
    "instantiation.ts": `export const a = make().b<string>;`,
    "nested.ts": `import "./call.ts";`,
    "new.ts": `export const a = new Map();`,
    "static-block.ts": `export class A {\n  static {}\n}`,
    "static-field.ts": `export class A {\n  static a = make();\n}`,
    "template.ts": "export const a = make`x`;",
    "throw.ts": `if (globalThis.a) throw globalThis.a;`,
  };
  /** Files that only declare. */
  const DECLARES: Readonly<Record<string, string>> = {
    "constant.ts": `export const b = [1, -1, { c: "d" }];`,
    "field.ts": `export class B {\n  b = make();\n}`,
    "function.ts": `export const b = () => make();\nexport function c() {\n  make();\n}`,
    "type.ts": `export type B = ReturnType<typeof make>;\nexport interface C {\n  b(): void;\n}`,
  };
  const all = { ...EFFECTS, ...DECLARES };
  const loose = (name: string): string => `src/core/loose/${name}`;
  /** A file that forwards the name and loads `targets` beside it. */
  const forwarder = (targets: ReadonlyArray<string>): string =>
    text(
      ...targets.map((target) => `export {} from "${target}";`),
      `export { now } from "../paths/index.ts";`,
    );

  test("each file with a top-level effect is named with the point, the others are not", () => {
    const files = Object.fromEntries(
      Object.entries(all).map(([name, content]) => [loose(name), `${content}\n`]),
    );
    expect(
      findings(
        {
          ...files,
          [MAIN]: main(),
          [MIXED]: forwarder(Object.keys(all).map((name) => `./${name}`)),
          [USER]: user("../core/loose/mixed.ts"),
        },
        { [USER]: user(DOOR) },
      ),
    ).toEqual(
      Object.keys(EFFECTS)
        .toSorted()
        .map((name) => [
          "load-lost",
          MAIN,
          `${MAIN} no longer loads ${loose(name)}, which has a top-level effect`,
        ]),
    );
  });

  test("a package is named, a module of the runtime is not", () => {
    expect(
      findings(
        {
          [MAIN]: main(),
          [MIXED]: forwarder(["example-package", "node:fs"]),
          [USER]: user("../core/loose/mixed.ts"),
        },
        { [USER]: user(DOOR) },
      ),
    ).toEqual([["load-lost", MAIN, `${MAIN} no longer loads package example-package`]]);
  });

  test("an effect of the file that an import on demand named is lost with it", () => {
    const load = (path: string): string =>
      `export const run = async () => {\n  const { now } = await import("${path}");\n  now();\n};\n`;
    expect(
      findings(
        {
          [MIXED]: `export { now } from "../paths/index.ts";\nregister();\n`,
          [USER]: load("../core/loose/mixed.ts"),
        },
        { [USER]: load(DOOR), ...CLI_LISTS_PATHS },
      ),
    ).toEqual([
      ["load-lost", USER, `${USER} no longer loads ${MIXED}, which has a top-level effect`],
    ]);
  });
});

describe("a new run-time cycle of files", () => {
  const LEFT = "src/core/loose/left.ts";
  const RIGHT = "src/core/loose/right.ts";
  const left = text(
    `import { r } from "./right.ts";`,
    `export { now } from "../paths/index.ts";`,
    `export const l = r;`,
  );
  const right = (from: string): string =>
    text(`import { now } from "${from}";`, `export const r = now;`);

  test("both files are named", () => {
    expect(
      findings(
        { [LEFT]: left, [RIGHT]: right("../paths/index.ts") },
        { [RIGHT]: right("./left.ts") },
      ),
    ).toEqual([["cycle", LEFT, `new run-time cycle of ${LEFT}, ${RIGHT}`]]);
  });

  test("a cycle of the base is no finding", () => {
    expect(
      findings({ ...BASE, [LEFT]: left, [RIGHT]: right("./left.ts") }, { [USER]: user(DOOR) }),
    ).toEqual([]);
  });
});

describe("the run itself", () => {
  test("the same wrong tree gives the same findings twice, and the tree is left as it was", () => {
    const root = rewritten(BASE, { [USER]: user(DOOR, "export const u = [now];") });
    const before = snapshotTree(root);
    const first = verifyDoors(root);
    expect(first.exitCode).toBe(1);
    expect(first.report.refusals.map((entry) => entry.code)).toEqual(["code"]);
    expect(verifyDoors(root)).toEqual(first);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a scope list that cannot serve stops the run before a comparison", () => {
    const root = rewritten(BASE, { [USER]: user(DOOR) });
    const missing = join(root, "none.txt");
    const empty = scopeFile("# nothing\n\n");
    const unknown = scopeFile(`${TIME_SHIM}\nsrc/core/brain/gone.ts\n`);
    const refused = (scope: string, extra: ReadonlyArray<string> = []): unknown => {
      const { exitCode, report } = verifyDoors(root, extra, scope);
      return [exitCode, ...report.refusals.map((entry) => `${entry.code}: ${entry.detail}`)];
    };
    expect(refused(missing)).toEqual([2, `usage: --scope: ${missing} cannot be read`]);
    expect(refused(empty)).toEqual([2, `usage: --scope: ${empty} names no path`]);
    expect(refused(unknown)).toEqual([
      2,
      "usage: --scope: the base has no file src/core/brain/gone.ts",
    ]);
    const scope = scopeFile();
    expect(refused(scope, ["--report", scope])).toEqual([
      2,
      `usage: ${scope} is an input of the comparison; name a separate report file`,
    ]);
    expect(readFileSync(scope, "utf8")).toBe(`${TIME_SHIM}\n`);
  });

  test("missing or foreign arguments and an unknown base are refused by name", () => {
    const root = rewritten(BASE, {});
    const report = join(mkTemp("o2b-relocation-report-"), "proof.json");
    const refused = (...args: ReadonlyArray<string>): unknown => {
      const result = relocate(["verify-doors", "--root", root, "--report", report, ...args], root);
      return [result.exitCode, result.report.refusals.map((entry) => entry.detail)];
    };
    const scope = scopeFile();
    expect(refused("--scope", scope)).toEqual([2, ["--base is required"]]);
    expect(refused("--base", "HEAD")).toEqual([2, ["--scope is required"]]);
    expect(refused("--base", "HEAD", "--scope", scope, "--dry-run")).toEqual([
      2,
      ["verify-doors takes no --plan, --rules, --out, --check, --other or --dry-run"],
    ]);
    expect(refused("--base", "no-such-revision", "--scope", scope)).toEqual([
      2,
      ["--base: git cannot resolve no-such-revision to a commit"],
    ]);
    expect(existsSync(report)).toBe(false);
  });
});
