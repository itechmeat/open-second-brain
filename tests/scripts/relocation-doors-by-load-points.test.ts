import { describe, expect, test } from "bun:test";
import { cpSync } from "node:fs";
import { join } from "node:path";

import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import {
  candidateOf,
  doorsFixtures,
  doorsReport,
  keptOf,
  PATHS_DOOR,
  PATHS_TIME,
  readTree,
  snapshotTree,
  TIME_SHIM,
} from "../helpers/relocation-doors.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { doorsTree, runDoors } = doorsFixtures();
const mkTemp = tempDirs();

const OPTION = "--by-load-points";
const MAIN = "src/cli/main.ts";
const USER = "src/cli/user.ts";
const HELPER = "src/core/loose/helper.ts";
const CATALOGUE = "docs/module-catalogue.json";
const MIXED = "src/core/loose/mixed.ts";
const EFFECT = "src/core/loose/effect.ts";
/** A door whose own reach holds one more file than the shim's. */
const WIDE_DOOR = `export { now } from "./time.ts";\nexport { other } from "./other.ts";\n`;
const OTHER = `export const other = 2;\n`;
/** A file with a statement of its own that also forwards a door name. */
const MIXED_TEXT = `export { now } from "../paths/index.ts";\nexport const own = 1;\n`;
/** The same file with an import of a file that calls something as it loads. */
const FORWARDER = `import { e } from "./effect.ts";\nexport { now } from "../paths/index.ts";\nexport const own = e;\n`;

function text(...lines: ReadonlyArray<string>): string {
  return lines.map((line) => `${line}\n`).join("");
}

/** Run the option on `root` and return its report; the run must succeed. */
function rewrite(root: string, args: ReadonlyArray<string> = []) {
  const result = runDoors(root, [OPTION, ...args]);
  expect(result.report.refusals).toEqual([]);
  expect(result.exitCode).toBe(0);
  return doorsReport(result);
}

function readJson(root: string, path: string) {
  return JSON.parse(readTree(root, path)!);
}

describe("the load guard of --by-load-points", () => {
  const WIDE = {
    "src/core/paths/index.ts": WIDE_DOOR,
    "src/core/paths/other.ts": OTHER,
    [USER]: `import { now } from "../core/brain/time.ts";\nexport const u = now;\n`,
  };

  test("a door every load point loads already is taken although the statement's reach grows", () => {
    const root = doorsTree({
      ...WIDE,
      [MAIN]: text(
        `import { other } from "../core/paths/index.ts";`,
        `import { u } from "./user.ts";`,
        `export const m = [other, u];`,
      ),
    });
    const report = rewrite(root);
    expect(keptOf(report, USER)).toEqual([]);
    expect(readTree(root, USER)).toContain(`from "../core/paths/index.ts"`);
  });

  test("one point that would gain one file of the door's own module keeps the statement and is named", () => {
    const root = doorsTree({
      ...WIDE,
      [MAIN]: `import { u } from "./user.ts";\nexport const m = u;\n`,
    });
    const before = snapshotTree(root);
    const report = rewrite(root);
    expect(keptOf(report, USER)).toEqual([
      {
        importer: USER,
        line: 1,
        oldTarget: TIME_SHIM,
        reason: "load",
        names: ["now"],
        detail: `${MAIN} gains ${PATHS_DOOR}`,
      },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test.each([
    ["hooks/one.ts", MAIN],
    [MAIN, "hooks/one.ts"],
  ])("a point that loads the door (%s) does not free one that does not (%s)", (loads, gains) => {
    const up = (point: string): string => (point === MAIN ? ".." : "../src");
    const root = doorsTree({
      ...WIDE,
      [loads]: text(
        `import { other } from "${up(loads)}/core/paths/index.ts";`,
        `import { u } from "${up(loads)}/cli/user.ts";`,
        `export const m = [other, u];`,
      ),
      [gains]: `import { u } from "${up(gains)}/cli/user.ts";\nexport const g = u;\n`,
    });
    expect(keptOf(rewrite(root), USER)[0]).toMatchObject({
      reason: "load",
      detail: `${gains} gains ${PATHS_DOOR}`,
    });
  });

  test("a type-only statement loads nothing and is taken", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport type { Shape } from "./time.ts";\n`,
      [USER]: `import type { Shape } from "../core/brain/time.ts";\nexport const u: Shape | null = null;\n`,
      [MAIN]: `import { u } from "./user.ts";\nexport const m = u;\n`,
    });
    rewrite(root);
    expect(readTree(root, USER)).toContain(`import type { Shape } from "../core/paths/index.ts";`);
  });

  test("a dynamic import is kept when the door loads more on demand than the old file", () => {
    const load = (path: string): string =>
      text(
        `export const run = async (): Promise<void> => {`,
        `  const { now } = await import("${path}");`,
        `  void now;`,
        `};`,
      );
    const root = doorsTree({ ...WIDE, [USER]: load("../core/brain/time.ts") });
    expect(keptOf(rewrite(root), USER)[0]).toMatchObject({
      reason: "load",
      detail: `the import of ${TIME_SHIM} on demand gains ${PATHS_DOOR}`,
    });
    const open = doorsTree({
      [MIXED]: MIXED_TEXT,
      [USER]: load("../core/loose/mixed.ts"),
    });
    rewrite(open);
    expect(readTree(open, USER)).toBe(load("../core/paths/index.ts"));
  });

  /** Main loads the door and `users`, which take a door name through a file that calls something. */
  const effectTree = (main: string, extra: Record<string, string> = {}): string =>
    doorsTree({
      [MIXED]: FORWARDER,
      [EFFECT]: `export const e = register();\n`,
      [USER]: `import { now } from "../core/loose/mixed.ts";\nexport const u = now;\n`,
      [MAIN]: `import { u } from "./user.ts";\n${main}`,
      ...extra,
    });

  test("a point that would lose a file with a top-level effect keeps the statement", () => {
    const root = effectTree(`export const m = u;\n`);
    const [kept] = keptOf(rewrite(root), USER);
    expect(kept?.reason).toBe("load");
    expect(kept?.detail).toBe(`${MAIN} loses ${EFFECT}`);
    expect(readTree(root, USER)).toContain("loose/mixed.ts");
  });

  test("an effect another import still loads frees the statement, with the option only", () => {
    const main = `import "../core/loose/effect.ts";\nimport { own } from "../core/loose/mixed.ts";\nexport const m = [u, own];\n`;
    // The user reads its name when it is called, so the moment it loads at does not matter.
    const later = {
      [USER]: `import { now } from "../core/loose/mixed.ts";\nexport const u = () => now;\n`,
    };
    const plain = effectTree(main, later);
    expect(keptOf(doorsReport(runDoors(plain)), USER)[0]?.reason).toBe("load");
    const root = effectTree(main, later);
    expect(keptOf(rewrite(root), USER)).toEqual([]);
    expect(readTree(root, USER)).toContain("paths/index.ts");
  });

  test("of two statements that alone load an effect the first stays and the second moves", () => {
    const second = "src/cli/zeta.ts";
    const root = effectTree(`import { z } from "./zeta.ts";\nexport const m = [u, z];\n`, {
      [second]: `import { now } from "../core/loose/mixed.ts";\nexport const z = now;\n`,
    });
    const report = rewrite(root);
    expect(keptOf(report, USER).map((entry) => entry.reason)).toEqual(["load"]);
    expect(keptOf(report, second)).toEqual([]);
  });

  test("a point that would lose a package keeps the statement, a built-in does not count", () => {
    const tree = (name: string): string =>
      doorsTree({
        [MIXED]: `import { x } from "${name}";\nexport const own = x;\n${MIXED_TEXT.split("\n")[0]}\n`,
        [USER]: `import { now } from "../core/loose/mixed.ts";\nexport const u = now;\n`,
        [MAIN]: `import { u } from "./user.ts";\nexport const m = u;\n`,
      });
    expect(keptOf(rewrite(tree("left-pad")), USER)[0]?.detail).toBe(`${MAIN} loses left-pad`);
    expect(keptOf(rewrite(tree("node:os")), USER)).toEqual([]);
  });

  test("a dynamic import that would lose an effect is kept", () => {
    const root = doorsTree({
      [MIXED]: FORWARDER,
      [EFFECT]: `export const e = register();\n`,
      [USER]: `export const run = async () => {\n  const { now } = await import("../core/loose/mixed.ts");\n  void now;\n};\n`,
    });
    expect(keptOf(rewrite(root), USER)[0]?.detail).toBe(
      `the import of ${MIXED} on demand loses ${EFFECT}`,
    );
  });
});

describe("the homes of names with --by-load-points", () => {
  test("names with two homes become two statements that keep renames, types and quotes", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport type { Shape } from "./time.ts";\n`,
      [MIXED]: `export { now } from "../paths/index.ts";\nexport type { Shape } from "../paths/index.ts";\nexport const own = 1;\nexport interface Own { readonly b: number }\n`,
      [USER]: `import { own, now as clock, type Own, type Shape } from '../core/loose/mixed.ts';\nexport const u: [Own?, Shape?] = [];\nexport { own, clock };\n`,
      "src/cli/types.ts": `import { type Shape, own } from "../core/loose/mixed.ts"\nexport const t: Shape | number = own\n`,
      "src/cli/again.ts": `export { now, own } from "../core/loose/mixed.ts";\n`,
    });
    rewrite(root);
    expect(readTree(root, USER)).toBe(
      `import { own, type Own } from '../core/loose/mixed.ts';\nimport { now as clock, type Shape } from '../core/paths/index.ts';\nexport const u: [Own?, Shape?] = [];\nexport { own, clock };\n`,
    );
    expect(readTree(root, "src/cli/types.ts")).toBe(
      `import type { Shape } from "../core/paths/index.ts"\nimport { own } from "../core/loose/mixed.ts"\nexport const t: Shape | number = own\n`,
    );
    expect(readTree(root, "src/cli/again.ts")).toBe(
      `export { now } from "../core/paths/index.ts";\nexport { own } from "../core/loose/mixed.ts";\n`,
    );
  });

  test("a statement whose text a split would lose stays as form", () => {
    const root = doorsTree({
      [MIXED]: MIXED_TEXT,
      [USER]: `import { now, /* the count */ own } from "../core/loose/mixed.ts";\nexport const u = [now, own];\n`,
    });
    expect(keptOf(rewrite(root), USER)).toMatchObject([{ reason: "form", names: ["now"] }]);
  });

  test("a name declared below its door goes to the door, the door's own module aside", () => {
    const names = "src/core/loose/names.ts";
    const root = doorsTree({
      "src/core/paths/module.json": declaration("kernel", [], {
        exceptions: [
          { imports: "core/loose/names.ts", until: "this file is claimed into this module" },
        ],
      }),
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport { FORMAT } from "../loose/names.ts";\n`,
      "src/core/paths/reader.ts": `import { FORMAT } from "../loose/names.ts";\nexport const r = FORMAT;\n`,
      [names]: `export const FORMAT = 1;\nexport const KEY = 2;\n`,
      [USER]: `import { FORMAT, KEY } from "../core/loose/names.ts";\nexport const u = [FORMAT, KEY];\n`,
    });
    const report = rewrite(root);
    expect(readTree(root, USER)).toContain(
      `import { FORMAT } from "../core/paths/index.ts";\nimport { KEY } from "../core/loose/names.ts";`,
    );
    expect(readTree(root, "src/core/paths/reader.ts")).toContain("../loose/names.ts");
    expect(report.retargeted.map((entry) => entry.importer)).toEqual([USER]);
  });

  test("a door that exports another binding of the same name does not serve it", () => {
    const root = doorsTree({
      "src/core/loose/names.ts": `export const now = 1;\n`,
      [USER]: `import { now } from "../core/loose/names.ts";\nexport const u = now;\n`,
    });
    const before = snapshotTree(root);
    expect(rewrite(root, ["--from", TIME_SHIM]).retargeted).toEqual([]);
    expect(rewrite(root).retargeted).toEqual([]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a forwarder of a file in no declared module gives way to that file", () => {
    const root = doorsTree({
      "src/core/loose/real.ts": `export const real = 1;\n`,
      "src/core/loose/forward.ts": `export { real } from "./real.ts";\n`,
      [USER]: `import { real } from "../core/loose/forward.ts";\nexport const u = real;\n`,
    });
    const report = rewrite(root);
    expect(readTree(root, USER)).toContain(`from "../core/loose/real.ts"`);
    expect(candidateOf(report, "src/core/loose/forward.ts")?.kind).toBe("forwarder");
  });

  test("the index of an undeclared unit is its coming door and keeps its names", () => {
    const root = doorsTree({
      "src/core/loose/real.ts": `export const real = 1;\n`,
      "src/core/loose/index.ts": `export { real } from "./real.ts";\nexport { now } from "../paths/index.ts";\n`,
      [USER]: `import { now, real } from "../core/loose/index.ts";\nexport const u = [now, real];\n`,
    });
    rewrite(root);
    expect(readTree(root, USER)).toContain(
      `import { now } from "../core/paths/index.ts";\nimport { real } from "../core/loose/index.ts";`,
    );
  });

  test("a withheld name, a value asked of a type export and a test of an inner file stay", () => {
    const root = doorsTree({
      "src/core/paths/index.ts": `export type { now } from "./time.ts";\n`,
      [USER]: `import { isoSecond } from "../core/brain/time.ts";\nexport const u = isoSecond;\n`,
      "src/cli/value.ts": `import { now } from "../core/brain/time.ts";\nexport const v = now;\n`,
      "tests/inner.test.ts": `import { now } from "../src/core/paths/time.ts";\nexport const t = now;\n`,
    });
    const report = rewrite(root);
    expect(report.retargeted).toEqual([]);
    expect(keptOf(report, USER)[0]?.reason).toBe("withheld");
    expect(keptOf(report, "src/cli/value.ts")[0]?.reason).toBe("withheld");
    expect(keptOf(report, "tests/inner.test.ts")[0]?.reason).toBe("test-inner");
  });

  test("a namespace import stays as form and the other statements still move", () => {
    const root = doorsTree({
      [USER]: `import * as time from "../core/brain/time.ts";\nimport { now } from "../core/brain/time.ts";\nexport const u = [time, now];\n`,
    });
    const report = rewrite(root);
    expect(keptOf(report, USER).map((entry) => entry.reason)).toEqual(["form"]);
    expect(report.retargeted.map((entry) => entry.line)).toEqual([2]);
  });
});

/** A notes module below which `core/paths` lies, as the declarations and the catalogue state it. */
function modulesTree(
  notes: { readonly allow?: string[]; readonly exceptions?: string[]; readonly layer?: string },
  order: ReadonlyArray<string>,
  files: Record<string, string>,
): string {
  const rows = {
    "core/paths": { name: "core/paths", layer: "kernel", units: ["core/paths", "core/loose"] },
    "core/notes": { name: "core/notes", layer: notes.layer ?? "domain", allow: notes.allow ?? [] },
  };
  return doorsTree({
    "docs/module-catalogue.json": catalogue(
      ...order.map((name) => rows[name as keyof typeof rows]),
      { name: "cli", layer: "composition", units: ["cli"] },
    ),
    "docs/module-catalogue.md": text(
      "# Catalogue",
      "",
      "## Modules",
      "",
      "| Module | Layer | May depend on |",
      "| --- | --- | --- |",
      "| `core/paths` | kernel | nothing |",
      "| `core/notes` | domain | nothing; intended: `core/paths` |",
      "",
    ),
    "src/core/notes/module.json": declaration(notes.layer ?? "domain", notes.allow ?? [], {
      exceptions: (notes.exceptions ?? []).map((imports) => ({ imports, until: "x" })),
    }),
    "src/core/notes/index.ts": `export { note } from "./note.ts";\n`,
    ...files,
  });
}

describe("the declarations with --by-load-points", () => {
  const NOTE = "src/core/notes/note.ts";
  const NOTES_JSON = "src/core/notes/module.json";
  const IMPORT = `import { now } from "../loose/mixed.ts";\nexport const note = now;\n`;
  const EXCEPTION = "core/loose/mixed.ts";

  test("the last importer of an exception leaves, and the entry and the missing allow follow", () => {
    const root = modulesTree({ exceptions: [EXCEPTION] }, ["core/paths", "core/notes"], {
      [MIXED]: MIXED_TEXT,
      [NOTE]: IMPORT,
    });
    const json = readJson(root, "docs/module-catalogue.json");
    json.modules[1].intended = ["core/paths"];
    const plain = doorsReport(runDoors(root, ["--dry-run"]));
    expect(keptOf(plain, NOTE)[0]?.reason).toBe("declaration");
    const report = rewrite(root);
    expect(report.retargeted.map((entry) => entry.importer)).toEqual([NOTE]);
    expect(readJson(root, NOTES_JSON)).toEqual({ layer: "domain", tier: 1, allow: ["core/paths"] });
    expect(readJson(root, "docs/module-catalogue.json").modules[1].allow).toEqual(["core/paths"]);
    expect(readTree(root, "docs/module-catalogue.md")).toContain(
      "| `core/notes` | domain | `core/paths` |",
    );
    expect(readTree(root, "docs/module-catalogue.md")).toContain(
      "| `core/paths` | kernel | nothing |",
    );
  });

  test("the row of a module without a declaration follows from its imports, on the page as well", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/first", layer: "domain", units: ["core/first"] },
        { name: "core/paths", layer: "kernel", units: ["core/paths"] },
        { name: "core/loose", layer: "kernel", units: ["core/loose"] },
        { name: "core/plain", layer: "kernel", units: ["core/plain"], allow: ["core/loose"] },
        { name: "cli", layer: "composition", units: ["cli"] },
      ),
      "docs/module-catalogue.md": text(
        "## Modules",
        "",
        "| `core/loose` | kernel | nothing |",
        "| `core/plain` | kernel | `core/loose` |",
        "| `cli` | composition | nothing |",
        "",
      ),
      // The door is the home of the name, so the module stops importing `core/loose`.
      "src/core/loose/forward.ts": `export { now } from "../paths/index.ts";\n`,
      "src/core/plain/a.ts": `import { now } from "../loose/forward.ts";\nexport const a = now;\n`,
      "src/core/first/f.ts": `export type First = 1;\n`,
      // One import against the order of the rows and one against the layers, so no row lists them.
      "src/core/loose/late.ts": `import type { First } from "../first/f.ts";\nimport type { a } from "../plain/a.ts";\nexport type Late = typeof a | First;\n`,
    });
    expect(rewrite(root).retargeted.map(({ importer }) => importer)).toContain(
      "src/core/plain/a.ts",
    );
    const rows = readJson(root, "docs/module-catalogue.json").modules;
    expect(rows.map(({ allow }: { allow: string[] }) => allow)).toEqual([
      [],
      [],
      ["core/paths"],
      ["core/paths"],
      [],
    ]);
    const page = readTree(root, "docs/module-catalogue.md");
    expect(page).toContain("| `core/loose` | kernel | `core/paths` |");
    expect(page).toContain("| `core/plain` | kernel | `core/paths` |");
  });

  test("an exception another statement still needs stays", () => {
    const root = modulesTree({ exceptions: [EXCEPTION] }, ["core/paths", "core/notes"], {
      [MIXED]: MIXED_TEXT,
      [NOTE]: IMPORT,
      "src/core/notes/own.ts": `import { own } from "../loose/mixed.ts";\nexport const o = own;\n`,
    });
    rewrite(root);
    expect(readJson(root, NOTES_JSON)).toMatchObject({
      allow: ["core/paths"],
      exceptions: [{ imports: EXCEPTION }],
    });
  });

  test("a catalogue order that forbids the direction keeps the statement and both lists", () => {
    const root = modulesTree({ exceptions: [EXCEPTION] }, ["core/notes", "core/paths"], {
      [MIXED]: MIXED_TEXT,
      [NOTE]: IMPORT,
    });
    const before = snapshotTree(root);
    expect(keptOf(rewrite(root), NOTE)[0]?.reason).toBe("declaration");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a layer that forbids the direction keeps the statement", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "host", units: ["core/paths", "core/loose"] },
        { name: "core/notes", layer: "domain" },
      ),
      "src/core/paths/module.json": declaration("host"),
      "src/core/notes/module.json": declaration("domain", [], {
        exceptions: [{ imports: EXCEPTION, until: "x" }],
      }),
      "src/core/notes/index.ts": `export { note } from "./note.ts";\n`,
      [MIXED]: MIXED_TEXT,
      [NOTE]: IMPORT,
    });
    const [kept] = keptOf(rewrite(root), NOTE);
    expect(kept?.reason).toBe("declaration");
    expect(kept?.detail).toBeUndefined();
  });

  test("a core file that would import an entry unit is kept as boundary", () => {
    const root = doorsTree({
      "src/cli/module.json": declaration("composition"),
      "src/cli/index.ts": `export { run } from "./run.ts";\n`,
      "src/cli/run.ts": `export const run = 1;\n`,
      "src/core/brain/run.ts": shim("../../cli/run.ts"),
      [HELPER]: `import { run } from "../brain/run.ts";\nexport const h = run;\n`,
    });
    expect(keptOf(rewrite(root), HELPER)[0]?.reason).toBe("boundary");
  });

  test("a door takes no name of another module", () => {
    const root = modulesTree({ exceptions: [EXCEPTION] }, ["core/paths", "core/notes"], {
      [MIXED]: MIXED_TEXT,
      [NOTE]: `export const note = 1;\n`,
      "src/core/notes/index.ts": `export { note } from "./note.ts";\nexport { now } from "../loose/mixed.ts";\n`,
    });
    expect(keptOf(rewrite(root), "src/core/notes/index.ts")[0]?.reason).toBe("boundary");
  });

  test("a home that would need a new exception keeps the statement", () => {
    const root = modulesTree(
      { exceptions: ["core/loose/forward.ts"] },
      ["core/paths", "core/notes"],
      {
        "src/core/loose/real.ts": `export const now = 1;\n`,
        "src/core/loose/forward.ts": `export { now } from "./real.ts";\n`,
        [NOTE]: `import { now } from "../loose/forward.ts";\nexport const note = now;\n`,
      },
    );
    expect(keptOf(rewrite(root), NOTE)[0]?.reason).toBe("declaration");
  });

  test("a forbidden package the door would bring keeps the statement", () => {
    const root = doorsTree({
      "src/core/paths/other.ts": `import { spawn } from "node:child_process";\nexport const other = spawn;\n`,
      "src/core/paths/index.ts": WIDE_DOOR,
      "src/core/notes/module.json": declaration("domain", [], {
        forbidExternal: ["node:child_process"],
        exceptions: [{ imports: "core/loose/user.ts", until: "x" }],
      }),
      "src/core/notes/index.ts": `import { u } from "../loose/user.ts";\nexport const n = u;\n`,
      "src/core/loose/user.ts": `import { now } from "../brain/time.ts";\nexport const u = now;\n`,
    });
    expect(keptOf(rewrite(root), "src/core/loose/user.ts")[0]?.reason).toBe("declaration");
  });
});

describe("the cycle guard with --by-load-points", () => {
  /** `core/policy` imports `core/paths`, whose row reaches policy through an undeclared file. */
  const rowTree = (existing: string, statement: string): string =>
    doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel", units: ["core/paths", "core/loose"] },
        { name: "core/policy", layer: "domain", units: ["core/policy"] },
      ),
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport type { Shape } from "./time.ts";\n`,
      [MIXED]: MIXED_TEXT,
      "src/core/loose/back.ts": `import { p } from "../policy/leaf.ts";\nexport const back = p;\n`,
      "src/core/policy/leaf.ts": `export const p = 1;\n`,
      "src/core/policy/existing.ts": existing,
      "src/core/policy/user.ts": statement,
    });
  const POLICY_USER = "src/core/policy/user.ts";
  const TAKE = `import { now } from "../loose/mixed.ts";\nexport const u = now;\n`;

  test("a direction that exists as a value lets a value statement through", () => {
    const root = rowTree(`import { now } from "../paths/index.ts";\nexport const e = now;\n`, TAKE);
    expect(keptOf(doorsReport(runDoors(root, ["--dry-run"])), POLICY_USER)[0]?.reason).toBe(
      "cycle",
    );
    expect(keptOf(rewrite(root), POLICY_USER)).toEqual([]);
    expect(readTree(root, POLICY_USER)).toContain("../paths/index.ts");
  });

  test("a direction that exists for types only does not excuse a value", () => {
    const root = doorsTree({
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel", units: ["core/paths", "core/back"] },
        { name: "core/policy", layer: "domain", units: ["core/policy"] },
        { name: "core/loose", layer: "domain", units: ["core/loose"] },
      ),
      [MIXED]: MIXED_TEXT,
      "src/core/back/back.ts": `import { p } from "../policy/leaf.ts";\nexport const back = p;\n`,
      "src/core/policy/leaf.ts": `export const p = 1;\n`,
      "src/core/policy/existing.ts": `import type { Shape } from "../paths/time.ts";\nexport const e: Shape | null = null;\n`,
      [POLICY_USER]: TAKE,
    });
    expect(keptOf(rewrite(root), POLICY_USER)[0]?.reason).toBe("cycle");
  });

  test("a file the door's module reaches keeps its statement although the direction exists", () => {
    const root = doorsTree({
      "src/core/paths/other.ts": `import type { U } from "../loose/user.ts";\nexport type O = U;\n`,
      "src/core/loose/user.ts": `import { now } from "../brain/time.ts";\nexport type U = typeof now;\n`,
    });
    expect(keptOf(rewrite(root), "src/core/loose/user.ts")[0]?.reason).toBe("cycle");
  });

  test("two statements that close a cycle only together are kept and nothing is refused", () => {
    const except = (file: string): Record<string, unknown> => ({
      exceptions: [{ imports: `core/loose/${file}`, until: "x" }],
    });
    const root = doorsTree({
      [TIME_SHIM]: null,
      "docs/module-catalogue.json": catalogue(
        { name: "core/paths", layer: "kernel", units: ["core/paths", "core/beside"] },
        { name: "core/text", layer: "kernel", units: ["core/text", "core/words"] },
      ),
      "src/core/paths/module.json": declaration("kernel", [], except("day.ts")),
      "src/core/paths/index.ts": `export { DAY } from "../loose/day.ts";\n`,
      "src/core/text/module.json": declaration("kernel", [], except("word.ts")),
      "src/core/text/index.ts": `export { WORD } from "../loose/word.ts";\n`,
      "src/core/loose/day.ts": `export const DAY = 1;\n`,
      "src/core/loose/word.ts": `export const WORD = 1;\n`,
      "src/core/beside/one.ts": `import { WORD } from "../loose/word.ts";\nexport const o = WORD;\n`,
      "src/core/words/two.ts": `import { DAY } from "../loose/day.ts";\nexport const t = DAY;\n`,
    });
    const kept = rewrite(root).kept;
    expect(kept.map((entry) => [entry.importer, entry.reason])).toEqual([
      ["src/core/beside/one.ts", "cycle"],
      ["src/core/words/two.ts", "cycle"],
    ]);
    expect(kept[0]?.detail).toStartWith("new module cycle");
  });
});

describe("a run with --by-load-points", () => {
  const FILES = {
    [MIXED]: MIXED_TEXT,
    [HELPER]: `import { now, own } from "./mixed.ts";\nexport const h = [now, own];\n`,
    [USER]: `import { now } from "../core/brain/time.ts";\nexport const u = now;\n`,
    [MAIN]: `import { h } from "../core/loose/helper.ts";\nimport { u } from "./user.ts";\nimport { now } from "../core/paths/index.ts";\nexport const m = [h, u, now];\n`,
  };

  test("two runs on copies of one tree give the same bytes, and a repeat edits nothing", () => {
    const first = doorsTree(FILES);
    const second = join(mkTemp("o2b-doors-copy-"), "tree");
    cpSync(first, second, { recursive: true });
    const a = rewrite(first);
    const b = rewrite(second);
    expect(snapshotTree(first)).toEqual(snapshotTree(second));
    expect(a).toEqual(b);
    expect(a.retargeted.length).toBe(2);
    expect(rewrite(first).edited).toEqual([]);
  });

  test("a preview writes nothing and lists the edits, and --from limits them", () => {
    const root = doorsTree(FILES);
    const before = snapshotTree(root);
    const preview = rewrite(root, ["--dry-run"]);
    // The row of `cli` lists `core/paths` from now on.
    expect(preview.edited.map((entry) => entry.path)).toEqual([CATALOGUE, USER, HELPER]);
    expect(preview.followUp.map((command) => command.split(" ")[2])).toEqual([
      "fmt",
      "boundaries:update",
      "boundaries:check",
      "boundaries:catalogue",
    ]);
    expect(snapshotTree(root)).toEqual(before);
    expect(
      rewrite(root, ["--dry-run", "--from", TIME_SHIM]).edited.map((entry) => entry.path),
    ).toEqual([CATALOGUE, USER]);
    const refused = runDoors(root, [OPTION, "--from", MAIN]);
    expect(refused.exitCode).toBe(1);
    expect(refused.report.refusals.map((entry) => entry.code)).toEqual(["not-candidate"]);
  });

  test("an importer inside the module takes the declaring file, not its own door", () => {
    const root = doorsTree({
      "src/core/paths/local.ts": `import { now } from "../brain/time.ts";\nexport const mine = now;\n`,
      "src/core/brain/other.ts": shim("../paths/index.ts"),
    });
    expect(rewrite(root).retargeted).toMatchObject([{ door: PATHS_TIME }]);
  });
});
