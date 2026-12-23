/**
 * The option `--by-load-points` where every file is still loaded: a
 * statement is kept when its move would run two files in another order,
 * take a name past a mock, or leave a run that cannot be finished. Each
 * case has a tree beside it where the same statement moves.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";

import { catalogue, declaration } from "../helpers/boundaries-modules-fixture.ts";
import { validateShims } from "../../scripts/boundaries/shims.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { SourceFactsCollector } from "../../scripts/boundaries/source-facts.ts";
import { addedFaults, type CheckedState } from "../../scripts/relocation/door-verify.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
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
import { writeTreeFile } from "../helpers/relocation-tree.ts";
import {
  DOOR,
  HELPER,
  MAIN,
  MIXED,
  OLD,
  SCRIPT,
  TEST,
  text,
  USER,
  user,
} from "../helpers/relocation-verify-doors.ts";

const { doorsTree, runDoors } = doorsFixtures();

const SETUP = "src/core/loose/setup.ts";
const FORWARD = "../core/loose/mixed.ts";
/** Passes `now` on and loads the setup file first. */
const LOADS_SETUP = text(
  `export { ready } from "./setup.ts";`,
  `export { now } from "../paths/index.ts";`,
);
const SETS = text(`globalThis.ready = "yes";`, `export const ready = 1;`);
const READS = text(
  `export const now = String(globalThis.ready);`,
  `export const isoSecond = (): string => "clock";`,
);
/** Reads the name only when it is called. */
const later = "export const u = () => now;";

/** Run the option on `root` and return its report; the run must succeed. */
function rewrite(root: string, args: ReadonlyArray<string> = []) {
  const result = runDoors(root, ["--by-load-points", ...args]);
  expect(result.report.refusals).toEqual([]);
  expect(result.exitCode).toBe(0);
  return doorsReport(result);
}

/** The kept statements of `importer` after a run, as reason and detail. */
function kept(files: Record<string, string>, importer = USER): string[][] {
  return keptOf(rewrite(doorsTree(files)), importer).map(({ reason, detail }) => [
    reason,
    detail ?? "",
  ]);
}

describe("the order in which files run", () => {
  /** The entry file reaches the setup file through the importer first, and again after it. */
  const tree = (time: string, rest = later): Record<string, string> => ({
    [MAIN]: text(
      `import { u } from "./user.ts";`,
      `import "../core/loose/mixed.ts";`,
      `export const m = u;`,
    ),
    [MIXED]: LOADS_SETUP,
    [SETUP]: SETS,
    [PATHS_TIME]: time,
    [USER]: user(FORWARD, rest),
  });
  const DECLARES = text(`export const now = (): string => "now";`);

  test("a file that would read before another one has written keeps the statement", () => {
    expect(kept(tree(READS))).toEqual([["order", `${MAIN} runs ${PATHS_TIME} before ${SETUP}`]]);
    expect(kept(tree(DECLARES))).toEqual([]);
  });

  test("the importer itself counts when it reads as it loads", () => {
    expect(kept(tree(DECLARES, "export const u = now;"))).toEqual([
      ["order", `${MAIN} runs ${USER} before ${SETUP}`],
    ]);
  });

  test("a cycle that would be entered at another file keeps the statement", () => {
    const left = "src/core/loose/left.ts";
    const right = "src/core/loose/right.ts";
    const files = (back: string): Record<string, string> => ({
      [MAIN]: `import { u } from "./user.ts";\nexport const m = u;\n`,
      [left]: text(back, `export const l = 1;`),
      [right]: text(`export { l } from "./left.ts";`, `export const r = 2;`),
      [USER]: text(`import { l, r } from "../core/loose/right.ts";`, `export const u = [l, r];`),
    });
    const back = `import { r } from "./right.ts";\nexport const later = () => r;`;
    expect(kept(files(back)).map(([reason]) => reason)).toEqual(["order"]);
    expect(kept(files(""))).toEqual([]);
  });

  test("a file that would no longer wait for another one keeps the statement", () => {
    const files = (setup: string): Record<string, string> => ({
      [MAIN]: text(`import "../core/loose/mixed.ts";`, `import "./user.ts";`),
      [MIXED]: LOADS_SETUP,
      [SETUP]: setup,
      [USER]: user(FORWARD, "export const u = [now, globalThis.ready];"),
    });
    expect(kept(files(text(`globalThis.ready = await 1;`, `export const ready = 1;`)))).toEqual([
      ["order", `${USER} no longer waits for ${SETUP}`],
    ]);
    expect(kept(files(SETS))).toEqual([]);
  });

  test("an import on demand keeps its file when the door runs the same files otherwise", () => {
    const load = `export const run = async () => {\n  const { now } = await import("../core/loose/mixed.ts");\n  void now;\n};\n`;
    const other = "src/core/paths/other.ts";
    const files = (second: string): Record<string, string> => ({
      [MIXED]: text(
        `export { ready } from "./setup.ts";`,
        `export { other } from "../paths/other.ts";`,
        `export { now } from "../paths/index.ts";`,
      ),
      [SETUP]: `export const ready = 1;\n`,
      [PATHS_DOOR]: text(`export { now } from "./time.ts";`, `export { other } from "./other.ts";`),
      [PATHS_TIME]: READS,
      [other]: second,
      [USER]: load,
    });
    expect(kept(files(`globalThis.ready = 1;\nexport const other = 1;\n`))).toEqual([
      ["order", `the import of ${MIXED} on demand runs ${PATHS_TIME} before ${other}`],
    ]);
    expect(kept(files(`export const other = 1;\n`))).toEqual([]);
  });
});

describe("a file that is run by itself outside src", () => {
  const base = { [MIXED]: LOADS_SETUP, [SETUP]: SETS };
  const old = "../src/core/loose/mixed.ts";

  test.each([TEST, SCRIPT])("%s keeps a statement whose move loses an effect", (path) => {
    expect(kept({ ...base, [path]: user(old) }, path)).toEqual([
      ["load", `${path} loses ${SETUP}`],
    ]);
    const quiet = { ...base, [SETUP]: `export const ready = 1;\n`, [path]: user(old) };
    expect(kept(quiet, path)).toEqual([]);
  });

  test("a test that would gain a file keeps the statement", () => {
    expect(kept({ [TEST]: user("../src/core/brain/time.ts") }, TEST)).toEqual([
      ["load", `${TEST} gains ${PATHS_DOOR}`],
    ]);
  });

  test("the helper of a test keeps the statement for the test", () => {
    const files = {
      ...base,
      [HELPER]: user(`../${old}`),
      [TEST]: `import { u } from "./helpers/one.ts";\nu();\n`,
    };
    expect(kept(files, HELPER).map(([reason]) => reason)).toEqual(["load"]);
  });
});

test("an import the runtime drops still counts in the measured load sets", () => {
  const files = (first: string): Record<string, string> => ({
    [MAIN]: `${first}import { u } from "./user.ts";\nexport const m = u;\n`,
    [USER]: user(OLD, "export type U = typeof now;\nexport const u = 1;"),
  });
  expect(kept(files(""))).toEqual([["load", `${MAIN} gains ${PATHS_DOOR}`]]);
  expect(kept(files(`import "../core/paths/index.ts";\n`))).toEqual([]);
});

describe("an import that the runtime drops", () => {
  test("does not stand for the load of its file", () => {
    const files = (use: string): Record<string, string> => ({
      [MAIN]: text(
        `import { now } from "../core/paths/index.ts";`,
        `import { u } from "./user.ts";`,
        `export const m = u;`,
        use,
      ),
      [USER]: user(OLD, later),
    });
    expect(kept(files(`export type T = typeof now;`))).toEqual([
      ["load", `${MAIN} gains ${PATHS_DOOR}`],
    ]);
    expect(kept(files(`export const n = now;`))).toEqual([]);
  });

  test("one name of a split statement that is read as a type keeps no effect", () => {
    const files = (use: string): Record<string, string> => ({
      [MAIN]: text(`import "../core/paths/index.ts";`, `import "./user.ts";`),
      [MIXED]: text(
        `export { ready } from "./setup.ts";`,
        `export { now } from "../paths/index.ts";`,
      ),
      [SETUP]: SETS,
      [USER]: text(`import { now, ready } from "../core/loose/mixed.ts";`, later, use),
    });
    // Both parts of the statement stay.
    const loses = ["load", `${MAIN} loses ${SETUP}`];
    expect(kept(files(`export type T = typeof ready;`))).toEqual([loses, loses]);
    expect(kept(files(`export const r = () => ready;`))).toEqual([]);
  });
});

describe("a mock of a test", () => {
  const mocking = (path: string, loads = "../src/cli/user.ts"): string =>
    text(
      `import { mock } from "bun:test";`,
      `mock.module("${path}", () => ({ now: () => "mock" }));`,
      `export const run = () => import("${loads}");`,
    );
  const files = (test: string): Record<string, string> => ({
    [USER]: text(`import "../core/paths/index.ts";`, user(OLD)),
    [TEST]: test,
  });

  test("a name that would leave the mocked file, or come under a mock, stays", () => {
    expect(kept(files(mocking("../src/core/brain/time.ts")))).toEqual([
      ["mock", `${TEST} mocks ${TIME_SHIM}`],
    ]);
    expect(kept(files(mocking("../src/core/paths/index.ts")))).toEqual([
      ["mock", `${TEST} mocks ${PATHS_DOOR}`],
    ]);
  });

  test("a mock of a file on both ways, or of a test that never loads the importer, does not", () => {
    expect(kept(files(mocking("../src/core/paths/time.ts")))).toEqual([]);
    const elsewhere = mocking("../src/core/brain/time.ts", "../src/core/paths/time.ts");
    expect(kept(files(elsewhere))).toEqual([]);
  });

  test("the report lists the mocks of the selected paths", () => {
    const root = doorsTree(files(mocking("../src/core/brain/time.ts")));
    expect(rewrite(root).mocks).toEqual([
      { importer: TEST, line: 2, oldTarget: TIME_SHIM, specifier: "../src/core/brain/time.ts" },
    ]);
  });
});

describe("the check of the combined rewrite", () => {
  const ONE = "src/core/beside/one.ts";
  const TWO = "src/core/words/two.ts";
  /**
   * Two doors that each pass a type of one importer on, and two importers
   * that each take a name of the other door through a file without a door.
   */
  const crossing = (one: string, extra: Record<string, string> = {}): Record<string, string> => {
    const except = (...paths: ReadonlyArray<string>): Record<string, unknown> => ({
      exceptions: paths.map((imports) => ({ imports, until: "x" })),
    });
    return {
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel" },
        { name: "core/text", layer: "kernel" },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "src/core/paths/module.json": declaration(
        "kernel",
        [],
        except("core/loose/day.ts", "core/beside/one.ts"),
      ),
      [PATHS_DOOR]: text(
        `export { now } from "./time.ts";`,
        `export type { Day } from "../loose/day.ts";`,
        `export type { One } from "../beside/one.ts";`,
      ),
      "src/core/text/module.json": declaration(
        "kernel",
        [],
        except("core/loose/word.ts", "core/words/two.ts"),
      ),
      "src/core/text/index.ts": text(
        `export type { Word } from "../loose/word.ts";`,
        `export type { Two } from "../words/two.ts";`,
      ),
      "src/core/loose/day.ts": `export type Day = 1;\n`,
      "src/core/loose/word.ts": `export type Word = 1;\n`,
      [ONE]: one,
      [TWO]: `import type { Day } from "../loose/day.ts";\nexport type Two = Day;\n`,
      ...extra,
    };
  };

  test("two statements that close a cycle of files only together are kept", () => {
    const report = rewrite(
      doorsTree(
        crossing(`import type { Word } from "../loose/word.ts";\nexport type One = Word;\n`),
      ),
    );
    for (const importer of [ONE, TWO]) {
      const [entry, ...more] = keptOf(report, importer);
      expect(entry?.reason).toBe("cycle");
      expect(entry?.detail).toStartWith("new cycle ");
      expect(more).toEqual([]);
    }
  });

  test("a statement whose move rested on one that is kept later is judged again", () => {
    // Only the way through the door of `one` keeps the setup file loaded once the user has moved.
    const files = crossing(
      `import { word } from "../loose/word.ts";\nexport type One = typeof word;\nexport const one = word;\n`,
      {
        "src/core/loose/word.ts": `export type Word = 1;\nexport const word = 1;\n`,
        "src/core/text/index.ts": text(
          `export { ready } from "../loose/setup.ts";`,
          `export { word } from "../loose/word.ts";`,
          `export type { Two } from "../words/two.ts";`,
        ),
        "src/core/text/module.json": declaration("kernel", [], {
          exceptions: ["setup", "word"]
            .map((name) => ({ imports: `core/loose/${name}.ts`, until: "x" }))
            .concat({ imports: "core/words/two.ts", until: "x" }),
        }),
        [SETUP]: SETS,
        [MIXED]: text(
          `export { ready } from "../text/index.ts";`,
          `export { now } from "../paths/index.ts";`,
        ),
        [USER]: user(FORWARD, later),
        [MAIN]: text(
          `import { u } from "./user.ts";`,
          `import { one } from "../core/beside/one.ts";`,
          `export const m = [u, one];`,
        ),
      },
    );
    const report = rewrite(doorsTree(files));
    expect(keptOf(report, ONE).map(({ reason }) => reason)).toEqual(["cycle"]);
    expect(keptOf(report, USER)).toMatchObject([
      { reason: "load", detail: `${MAIN} loses ${SETUP}` },
    ]);
  });

  test("the last check names an import of an entry unit and a gained file", () => {
    const state = (files: Record<string, string>): CheckedState => {
      const root = doorsTree(files);
      const texts = new Map<string, string>();
      const collector = new SourceFactsCollector();
      const graph = buildGraph(root, {
        visit: (path, sourceFile, content) => {
          collector.visit(path, sourceFile, content);
          texts.set(path, content);
        },
      });
      return { graph, texts, shims: validateShims(root, graph, collector.facts, null, []) };
    };
    const files = { [MAIN]: `import "./user.ts";\n`, [USER]: user(OLD) };
    const loose = "src/core/loose/helper.ts";
    const before = state({ ...files, [loose]: `export const h = 1;\n` });
    const after = state({
      ...files,
      [USER]: user(DOOR),
      [loose]: `import type { u } from "../../cli/user.ts";\nexport const h: typeof u | 1 = 1;\n`,
    });
    expect(addedFaults(before, after)).toEqual([
      `new finding Y2 ${loose} -> ${USER}`,
      `new load ${MAIN} adds ${PATHS_DOOR}`,
    ]);
    expect(addedFaults(after, after)).toEqual([]);
  });
});

describe("a run that stops half way", () => {
  const NOTE = "src/core/notes/note.ts";
  /** A declared module whose exception goes and whose `allow` grows with the rewrite. */
  const files = (): Record<string, string> => ({
    "docs/module-catalogue.json": catalogue(
      { name: "core/paths", layer: "kernel", units: ["core/paths", "core/loose"] },
      { name: "core/notes", layer: "domain" },
    ),
    "src/core/notes/module.json": declaration("domain", [], {
      exceptions: [{ imports: "core/loose/mixed.ts", until: "x" }],
    }),
    "src/core/notes/index.ts": `export { note } from "./note.ts";\n`,
    [MIXED]: `export { now } from "../paths/index.ts";\nexport const own = 1;\n`,
    [NOTE]: `import { now } from "../loose/mixed.ts";\nexport const note = now;\n`,
  });

  test("a repeat after a stop between the sources and the lists finishes the lists", () => {
    const whole = doorsTree(files());
    rewrite(whole);
    const half = doorsTree(files());
    writeTreeFile(half, NOTE, readTree(whole, NOTE)!);
    expect(snapshotTree(half)).not.toEqual(snapshotTree(whole));
    expect(rewrite(half).edited.map(({ path }) => path)).toEqual([
      "docs/module-catalogue.json",
      "src/core/notes/module.json",
    ]);
    expect(snapshotTree(half)).toEqual(snapshotTree(whole));
    writeTreeFile(half, "docs/module-catalogue.json", files()["docs/module-catalogue.json"]!);
    expect(rewrite(half).edited.map(({ path }) => path)).toEqual(["docs/module-catalogue.json"]);
    expect(snapshotTree(half)).toEqual(snapshotTree(whole));
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a file that cannot be written stops the run before the first write",
    () => {
      const root = doorsTree(files());
      const before = snapshotTree(root);
      const locked = join(root, "src/core/notes/module.json");
      chmodSync(locked, 0o444);
      const { exitCode, report } = runDoors(root, ["--by-load-points"]);
      expect(exitCode).toBe(1);
      expect(report.refusals.map(({ code, from }) => [code, from])).toEqual([
        ["write", "src/core/notes/module.json"],
      ]);
      expect(report.notes[0]).toBe("nothing was written");
      expect(report.edited).toEqual([]);
      chmodSync(locked, 0o644);
      expect(snapshotTree(root)).toEqual(before);
    },
  );

  test("a write that fails half way names the files written and the way back, and a repeat finishes", () => {
    const root = doorsTree(files());
    const whole = doorsTree(files());
    rewrite(whole);
    // The folder stands where the new text of the declaration waits for its rename.
    const obstacle = join(root, "src/core/notes/module.json.relocate-pending");
    mkdirSync(obstacle);
    const { exitCode, report } = runDoors(root, ["--by-load-points"]);
    expect(exitCode).toBe(1);
    expect(report.refusals.map(({ code, from }) => [code, from])).toEqual([
      ["write", "src/core/notes/module.json"],
    ]);
    expect(report.notes.slice(0, 2)).toEqual([
      `written before the failure: ${NOTE}`,
      "to finish, remove the cause and repeat the command; to go back, restore the files named above from the state before the run",
    ]);
    expect(report.edited.map(({ path }) => path)).toEqual([NOTE]);
    expect(report.followUp).toEqual([]);
    rmdirSync(obstacle);
    rewrite(root);
    expect(snapshotTree(root)).toEqual(snapshotTree(whole));
  });
});
