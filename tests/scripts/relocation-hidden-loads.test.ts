/**
 * Trees where one importer takes `boot` from the file that declares it
 * and no longer through a forwarder, and where the harm hides behind
 * something small: a default inside a parameter, a list a function
 * hands out, a name that is bound again, a read that happens later.
 * `verify-doors` names each of them and the option `--by-load-points`
 * keeps the statement. Both let the tree beside it pass.
 */
import { describe, expect, test } from "bun:test";

import { doorsFixtures, doorsReport } from "../helpers/relocation-doors.ts";
import { MAIN, TEST, text, verifyDoorsFixtures } from "../helpers/relocation-verify-doors.ts";

const { doorsTree, runDoors } = doorsFixtures();
const { findings, rewritten, verifyDoors } = verifyDoorsFixtures();

const AT = "src/core/loose/";
const IMPORTER = `${AT}importer.ts`;

const importer = (from: string): string =>
  text(`import { boot } from "./${from}.ts";`, `export const u = boot;`);
const forwarder = (first: string): string => text(first, `export { boot } from "./own.ts";`);
const OWN_FILE = text(`export const boot = 1;`);

type Files = Record<string, string>;

/** Files of the loose folder by their short names, beside the entry file. */
function tree(main: string, files: Files): Files {
  const loose = Object.entries({
    importer: importer("forward"),
    own: OWN_FILE,
    ...files,
  }).map(([name, content]) => [`${AT}${name}.ts`, content]);
  return { [MAIN]: main, ...Object.fromEntries(loose) };
}

/** What the proof says once the importer takes the direct way. */
const proof = (files: Files): string[][] =>
  findings(files, { [IMPORTER]: importer("own") }).map(([code, from]) => [code!, from!]);

/** Why the option keeps the statement of the importer; empty when it moves. */
function option(files: Files, at = IMPORTER): string[] {
  const result = runDoors(doorsTree(files), ["--by-load-points", "--dry-run"]);
  expect(result.report.refusals).toEqual([]);
  const report = doorsReport(result);
  const kept = report.kept.filter((entry) => entry.importer === at).map((entry) => entry.reason);
  const moved = report.retargeted.filter((entry) => entry.importer === at);
  expect(kept.length + moved.length).toBe(1);
  return kept;
}

/** The entry file reads through the importer, then a file that reads, then the forwarder. */
const READER_BETWEEN = text(
  `import { u } from "../core/loose/importer.ts";`,
  `import { seen } from "../core/loose/reader.ts";`,
  `import { x } from "../core/loose/forward.ts";`,
  `export const m = [u, seen, x];`,
);
const reader = text(`import { list } from "./list.ts";`, `export const seen = list.length;`);

describe("a write that hides in a function", () => {
  const LIST = text(
    `export const list: string[] = [];`,
    `export const add = (x: string): string => {`,
    `  list.push(x);`,
    `  return x;`,
    `};`,
  );
  const through = (writer: string, list = LIST): Files =>
    tree(READER_BETWEEN, {
      list,
      writer: text(`import { add } from "./list.ts";`, writer),
      reader,
      forward: forwarder(`export { w as x } from "./writer.ts";`),
    });

  test.each([
    [
      "a default inside a parameter that is taken apart",
      through(
        `const f = ({ v = add("w") }: { v?: string } = {}): string => v;\nexport const w = f();`,
      ),
    ],
    [
      "a computed name inside such a parameter",
      through(
        `const f = ({ [add("w")]: v }: Record<string, string> = {}): string => v!;\nexport const w = f();`,
      ),
    ],
    [
      "the same default in a constructor",
      through(
        `class K {\n  v: string;\n  constructor({ v = add("w") }: { v?: string }) {\n    this.v = v;\n  }\n}\nexport const w = [new K({})];`,
      ),
    ],
    [
      "a list that a function of its file hands out",
      through(
        `export const w = add("w");`,
        text(
          `const list: string[] = [];`,
          `function all(): string[] {`,
          `  return list;`,
          `}`,
          `export function add(x: string): string {`,
          `  all().push(x);`,
          `  return x;`,
          `}`,
          `export { list };`,
        ),
      ),
    ],
  ])("%s", (_name, files) => {
    expect(proof(files)).toEqual([["order", MAIN]]);
    expect(option(files)).toEqual(["order"]);
  });

  test("a default that only computes lets the files change places", () => {
    const files = through(
      `const f = ({ v = "w" }: { v?: string } = {}): string => v;\nvoid add;\nexport const w = f();`,
    );
    expect(proof(files)).toEqual([]);
    expect(option(files)).toEqual([]);
  });
});

describe("an import that only seems to load", () => {
  const files = (use: string): Files =>
    tree(
      text(
        `import { f } from "../core/loose/other.ts";`,
        `import { u } from "../core/loose/importer.ts";`,
        `export const m = [f, u];`,
      ),
      {
        setup: text(`globalThis.ready = "set";`, `export const mark = 1;`),
        forward: forwarder(`export { mark } from "./setup.ts";`),
        other: text(`import { mark } from "./setup.ts";`, `export type M = typeof mark;`, use),
      },
    );

  test("a parameter with the name of the import does not load the file", () => {
    const hidden = files(`export const f = (mark: number): number => mark;`);
    expect(proof(hidden)).toEqual([["load-lost", MAIN]]);
    expect(option(hidden)).toEqual(["load"]);
  });

  test("a real use of the name does", () => {
    const used = files(`export const f = (): number => mark;`);
    expect(proof(used)).toEqual([]);
    expect(option(used)).toEqual([]);
  });
});

describe("a file that only reads, and later", () => {
  const files = (late: string): Files =>
    tree(
      text(
        `import { u } from "../core/loose/importer.ts";`,
        `export const run = async () => [u, await import("../core/loose/late.ts")];`,
      ),
      {
        list: text(`export const list: string[] = [];`),
        writer: text(`import { list } from "./list.ts";`, `list.push("w");`, `export const w = 1;`),
        reader,
        forward: forwarder(`export { seen } from "./reader.ts";`),
        late,
      },
    );

  test("a reader that leaves the start and loads after a writer", () => {
    const later = files(
      text(
        `import { w } from "./writer.ts";`,
        `import { seen } from "./reader.ts";`,
        `export const late = [w, seen];`,
      ),
    );
    expect(proof(later)).toEqual([["load-lost", MAIN]]);
    expect(option(later)).toEqual(["load"]);
  });

  test("a reader that nothing loads any more reads for nobody", () => {
    expect(proof(files(text(`export { w } from "./writer.ts";`)))).toEqual([]);
  });

  test("the option keeps a plain read of another file only while something loads it later", () => {
    const plain = (late: string): Files => ({
      ...files(late),
      [`${AT}list.ts`]: text(
        `export let state = "a";`,
        `export const turn = (): void => {`,
        `  state = "b";`,
        `};`,
      ),
      [`${AT}writer.ts`]: text(
        `import { turn } from "./list.ts";`,
        `turn();`,
        `export const w = 1;`,
      ),
      [`${AT}reader.ts`]: text(`import { state } from "./list.ts";`, `export const seen = state;`),
    });
    const later = plain(
      text(
        `import { w } from "./writer.ts";`,
        `import { seen } from "./reader.ts";`,
        `export const late = [w, seen];`,
      ),
    );
    expect(proof(later)).toEqual([["load-lost", MAIN]]);
    expect(option(later)).toEqual(["load"]);
    const gone = plain(text(`export { w } from "./writer.ts";`));
    expect(proof(gone)).toEqual([]);
    expect(option(gone)).toEqual([]);
  });

  test("the environment a test writes before it loads the reader", () => {
    const environment = (from: string): string =>
      text(
        `import { boot } from "../src/core/loose/${from}.ts";`,
        `process.env["MODE"] = "later";`,
        `export const t = [boot, await import("../src/core/loose/mode.ts")];`,
      );
    const base = {
      [TEST]: environment("forward"),
      ...tree(text(`export const m = 1;`), {
        importer: importer("own"),
        mode: text(`export const mode = process.env["MODE"] ?? "none";`),
        forward: forwarder(`export { mode } from "./mode.ts";`),
      }),
    };
    expect(findings(base, { [TEST]: environment("own") })).toEqual([
      [
        "load-lost",
        TEST,
        `${TEST} no longer loads ${AT}mode.ts, which reads shared state and is loaded later on demand`,
      ],
    ]);
    expect(option(base, TEST)).toEqual(["load"]);
  });
});

describe("two imports on demand under way at once", () => {
  const CHAIN = [0, 1, 2, 3, 4, 5, 6];
  const sets = (value: string): string =>
    text(`globalThis.ready = "${value}";`, `export const ${value} = 1;`);
  /** `left` reaches `boot` over eight files, `right` a name over three. */
  const files = (begin: string, left: string, right: string): Files =>
    tree(text(`export const run = async (): Promise<void> => {`, begin, `};`), {
      importer: text(
        `import { boot } from "./forward.ts";`,
        `export { p } from "./p.ts";`,
        `export const u = boot;`,
      ),
      p: left,
      q: right,
      right: text(`export { v } from "./w0.ts";`, `export { q } from "./q.ts";`),
      w0: text(`export { v } from "./w1.ts";`),
      w1: text(`export const v = 1;`),
      forward: text(`export { boot } from "./f0.ts";`),
      ...Object.fromEntries(
        CHAIN.map((step) => [
          `f${step}`,
          text(`export { boot } from "./${step === 6 ? "own" : `f${step + 1}`}.ts";`),
        ]),
      ),
    });
  const direct = {
    [IMPORTER]: text(
      `import { boot } from "./own.ts";`,
      `export { p } from "./p.ts";`,
      `export const u = boot;`,
    ),
  };
  const LEFT = `import("../core/loose/importer.ts")`;
  const RIGHT = `import("../core/loose/right.ts")`;
  const undecided = (base: Files): string[] => {
    const { exitCode, report } = verifyDoors(rewritten(base, direct));
    expect(report.refusals).toEqual([]);
    expect(exitCode).toBe(0);
    return report.notes.filter((note) => note.startsWith("not decided by the imports"));
  };

  test.each([
    ["Promise.all", `  await Promise.all([${LEFT}, ${RIGHT}]);`],
    ["Promise.allSettled", `  await Promise.allSettled([${LEFT}, ${RIGHT}]);`],
    [
      "two that are awaited after both began",
      `  const a = ${LEFT};\n  const b = ${RIGHT};\n  await a;\n  await b;`,
    ],
  ])("the proof lists the two files that write: %s", (_name, begin) => {
    expect(undecided(files(begin, sets("p"), sets("q")))).toEqual([
      `not decided by the imports: ${MAIN} begins 1 pair of imports at once that run ${AT}p.ts and ${AT}q.ts in either order`,
    ]);
  });

  test("a file that waits lets the other graph run past a file both load", () => {
    const both = (left: string): Files => ({
      ...files(`  await Promise.all([${LEFT}, ${RIGHT}]);`, left, sets("q")),
      [`${AT}right.ts`]: text(`export { u } from "./importer.ts";`, `export { q } from "./q.ts";`),
    });
    expect(undecided(both(sets("p")))).toEqual([]);
    expect(undecided(both(`await 0;\n${sets("p")}`))).toEqual([
      `not decided by the imports: ${MAIN} begins 1 pair of imports at once that run ${AT}importer.ts and ${AT}p.ts in either order`,
    ]);
  });

  test("a call beside an import that cannot be followed is listed", () => {
    const begin = `  await Promise.all([${LEFT}, globalThis.go()]);`;
    expect(undecided(files(begin, sets("p"), sets("q")))).toEqual([
      `not decided by the imports: a call beside an import on demand: ${MAIN}:2: globalThis.go()`,
    ]);
  });

  test.each([
    ["one after the other", `  await ${LEFT};\n  await ${RIGHT};`, sets("p"), sets("q")],
    [
      "files that share nothing",
      `  await Promise.all([${LEFT}, ${RIGHT}]);`,
      sets("p"),
      text(`export const q = 1;`),
    ],
  ])("nothing is listed: %s", (_name, begin, left, right) => {
    expect(undecided(files(begin, left, right))).toEqual([]);
  });

  /** The start loads `p.ts` through the forwarder, so only `right` still runs a writer. */
  const settled = (): Files => {
    const begin = `  await Promise.all([import("../core/loose/left.ts"), ${RIGHT}]);`;
    const base = files(begin, sets("p"), sets("q"));
    return {
      ...base,
      [MAIN]: `import { u } from "../core/loose/importer.ts";\nexport { u };\n${base[MAIN]}`,
      [IMPORTER]: importer("forward"),
      [`${AT}forward.ts`]: forwarder(`export { t } from "./table.ts";`),
      [`${AT}table.ts`]: text(
        `import { list } from "./list.ts";`,
        `export const t = Object.freeze([list.length]);`,
      ),
      [`${AT}list.ts`]: text(`export const list: string[] = [];`),
      [`${AT}left.ts`]: text(`export { t } from "./table.ts";`),
      [`${AT}q.ts`]: text(
        `import { list } from "./list.ts";`,
        `list.push("q");`,
        `export const q = 1;`,
      ),
    };
  };

  test("a pair that comes to matter is a finding, and the option keeps the statement", () => {
    expect(proof(settled())).toContainEqual(["order", MAIN]);
    expect(option(settled())).toHaveLength(1);
  });
});

describe("comments", () => {
  const files = tree(text(`export { u } from "../core/loose/importer.ts";`), {
    importer: text(
      `import {`,
      `  // why this one`,
      `  boot,`,
      `} from "./forward.ts";`,
      `export const u = boot;`,
    ),
    forward: text(`export { boot } from "./own.ts";`),
  });

  test("a comment between the braces of an import may not vanish", () => {
    expect(proof(files)).toEqual([["code", IMPORTER]]);
  });

  test("the option takes it along", () => {
    expect(option(files)).toEqual([]);
    const root = rewritten(files, {});
    expect(runDoors(root, ["--by-load-points"]).exitCode).toBe(0);
    expect(verifyDoors(root).report.refusals).toEqual([]);
  });
});
