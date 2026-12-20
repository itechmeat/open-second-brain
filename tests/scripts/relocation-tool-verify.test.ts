/**
 * Negative controls and regression cases of the equivalence proof
 * of the relocation design: catalogue equivalences, row mapping of the
 * directions comparison, stale-scan literals, a literal that holds a
 * moved path with more than the path, declarations without exceptions
 * and the renamed row in an `until`, a formatter re-wrap of a JSON
 * reference, and the hunks of the diff of a manual file.
 */
import { describe, expect, test } from "bun:test";

import { relocate } from "../../scripts/relocate.ts";
import { BINARY_DIFF_NOTE } from "../../scripts/relocation/verify.ts";
import { lineDiff } from "../../scripts/relocation/verify-tokens.ts";
import type { DirectPlan } from "../../scripts/relocation/types.ts";
import { relocationFixtures, writeTreeFile } from "../helpers/relocation-tree.ts";

const { tree, repo, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";
const MOVES: DirectPlan = {
  moves: [{ from: A, to: A_NEW }],
  resources: [],
  located: [],
  manual: [],
};

function direct(root: string, plan: DirectPlan = MOVES): void {
  const result = relocate(["direct", "--plan", planFile(plan), "--root", root], root);
  expect(result.exitCode).toBe(0);
}

function verify(root: string, plan: DirectPlan = MOVES): ReturnType<typeof relocate> {
  return relocate(["verify", "--plan", planFile(plan), "--base", "HEAD", "--root", root], root);
}

function baseTree(): Record<string, string> {
  return {
    [A]: BODY,
    "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
  };
}

function codes(result: ReturnType<typeof relocate>): string[] {
  return result.report.refusals.map((refusal) => refusal.code);
}

function classCount(result: ReturnType<typeof relocate>, name: string): number {
  return result.report.classes?.find((entry) => entry.name === name)?.count ?? -1;
}

/** The test file with `value` as its one string literal. */
const literalFile = (value: string): string => `const key = "${value}";\nexport { key };\n`;

/** `count` numbered lines, each of `changed` followed by `suffix`. */
const numberedLines = (count: number, changed: ReadonlyArray<number> = [], suffix = ""): string =>
  Array.from({ length: count }, (_, index) =>
    changed.includes(index + 1) ? `line ${index + 1}${suffix}` : `line ${index + 1}`,
  ).join("\n") + "\n";

describe("catalogue equivalence", () => {
  const row = (name: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    name,
    layer: "domain",
    tier: 1,
    units: [name],
    groups: [],
    hypothesis: false,
    allow: [],
    ...more,
  });
  const catalogue = (rows: ReadonlyArray<Record<string, unknown>>): string =>
    `${JSON.stringify({ modules: rows })}\n`;

  test("the Decision 11 row and the settled hypothesis are accepted", () => {
    const delivery = row("core/delivery", {
      units: ["core/delivery", "core/brain/temporal"],
      hypothesis: true,
    });
    const machine = row("core/machine", {
      layer: "host",
      units: ["core/runtime", "core/process"],
      groups: ["core/config.ts"],
    });
    const base = catalogue([row("core/audit"), machine, delivery]);
    const head = catalogue([
      row("core/audit"),
      row("core/runtime", { layer: "host", units: ["core/runtime"], groups: ["core/config.ts"] }),
      row("core/brain/temporal"),
      row("core/delivery", {
        units: ["core/delivery"],
        groups: ["core/brain/temporal/morning-brief.ts"],
      }),
    ]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "catalogue")).toBe(1);
    expect(result.report.manualDiffs ?? []).toEqual([]);
  });

  test("a fixed catalogue field still reports a finding", () => {
    const base = catalogue([row("core/audit")]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/audit", { layer: "host" })]),
    );
    const changedLayer = verify(root);
    expect(changedLayer.exitCode).toBe(1);
    expect(codes(changedLayer)).toContain("catalogue");
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/audit", { hypothesis: true })]),
    );
    const changedHypothesis = verify(root);
    expect(changedHypothesis.exitCode).toBe(1);
    expect(codes(changedHypothesis)).toContain("catalogue");
  });

  test("a row renamed to a name that is not one of its units is a finding", () => {
    const machine = {
      layer: "host",
      units: ["core/runtime", "core/process"],
      groups: ["core/config.ts"],
    };
    const base = catalogue([row("core/machine", machine), row("core/aa")]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/platform", machine), row("core/aa")]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("an added row over a unit or a group no base row held is a finding", () => {
    const base = catalogue([row("core/aa", { groups: ["core/brief.ts"] })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/aa"), row("core/briefs", { units: ["core/briefs"] })]),
    );
    const newUnit = verify(root);
    expect(newUnit.exitCode).toBe(1);
    expect(codes(newUnit)).toContain("catalogue");
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/aa"), row("core/briefs", { groups: ["core/other.ts"] })]),
    );
    const newGroup = verify(root);
    expect(newGroup.exitCode).toBe(1);
    expect(codes(newGroup)).toContain("catalogue");
  });

  test("an added row that shares a unit with the row that keeps it is a finding", () => {
    const base = catalogue([row("core/aa", { units: ["core/aa", "core/brief"] })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/aa", { units: ["core/aa", "core/brief"] }),
        row("core/briefs", { units: ["core/brief"] }),
      ]),
    );
    const shared = verify(root);
    expect(shared.exitCode).toBe(1);
    expect(codes(shared)).toContain("catalogue");
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/aa"), row("core/briefs", { units: ["core/brief"] })]),
    );
    const taken = verify(root);
    expect(taken.report.refusals).toEqual([]);
    expect(taken.exitCode).toBe(0);
  });

  test("a split is a finding when the retained row still claims the unit by its name", () => {
    const base = catalogue([row("core/brief", { units: ["core/brief", "core/aa"] })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/brief", { units: ["core/aa"] }),
        row("core/briefs", { units: ["core/brief"] }),
      ]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("a hypothesis settles when the row loses the unit it claimed by its name", () => {
    const base = catalogue([row("core/brief", { units: ["core/aa"], hypothesis: true })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/aa"), row("core/briefs", { units: ["core/brief"] })]),
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a hypothesis settles only on the row a module was split off", () => {
    const delivery = row("core/delivery", {
      units: ["core/delivery", "core/brain/temporal"],
      hypothesis: true,
    });
    const base = catalogue([row("core/aa", { hypothesis: true }), delivery]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    const split = catalogue([
      row("core/aa", { hypothesis: true }),
      row("core/brain/temporal"),
      row("core/delivery", { units: ["core/delivery"] }),
    ]);
    writeTreeFile(root, "docs/module-catalogue.json", catalogue([row("core/aa"), delivery]));
    const elsewhere = verify(root);
    expect(elsewhere.exitCode).toBe(1);
    expect(codes(elsewhere)).toContain("catalogue");
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      split.replace('"hypothesis":true', '"hypothesis":false'),
    );
    const both = verify(root);
    expect(both.exitCode).toBe(1);
    expect(codes(both)).toContain("catalogue");
    writeTreeFile(root, "docs/module-catalogue.json", split);
    const settled = verify(root);
    expect(settled.report.refusals).toEqual([]);
    expect(settled.exitCode).toBe(0);
  });

  test("an added row named after a base unit must be its only holder", () => {
    const base = catalogue([
      row("core/aa", { units: ["core/aa", "core/feed"], hypothesis: true }),
      row("core/bb", { units: ["core/bb", "core/spare"] }),
    ]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/aa", { units: ["core/aa"] }),
        row("core/bb", { units: ["core/bb", "core/feed"] }),
        row("core/feed", { units: ["core/spare"] }),
      ]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("an added row named after a base unit inherits that row's fixed fields", () => {
    const base = catalogue([
      row("core/aa", { layer: "host", units: ["core/aa", "core/feed"], hypothesis: true }),
      row("core/bb", { units: ["core/bb", "core/spare"] }),
    ]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/aa", { layer: "host", units: ["core/aa"] }),
        row("core/bb", { units: ["core/bb"] }),
        row("core/feed", { units: ["core/spare"] }),
      ]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("a fresh root name that claims an existing unit still settles a hypothesis", () => {
    const base = catalogue([row("core/aa", { units: ["core/aa", "core/feed"], hypothesis: true })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/aa", { units: ["core/aa"] }),
        row("core/split", { units: ["core/feed"] }),
      ]),
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a transferred group must claim its flat-root files ahead of the retained row", () => {
    const base = catalogue([row("core/aa", { groups: ["core/brief*.ts"], hypothesis: true })]);
    const root = repo({
      ...baseTree(),
      "src/core/brief.ts": BODY,
      "docs/module-catalogue.json": base,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/aa", { groups: ["core/*.ts"] }),
        row("core/briefs", { units: [], groups: ["core/brief*.ts"] }),
      ]),
    );
    const shadowed = verify(root);
    expect(shadowed.exitCode).toBe(1);
    expect(codes(shadowed)).toContain("catalogue");
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/briefs", { units: [], groups: ["core/brief*.ts"] }),
        row("core/aa", { groups: ["core/*.ts"] }),
      ]),
    );
    const transferred = verify(root);
    expect(transferred.report.refusals).toEqual([]);
    expect(transferred.exitCode).toBe(0);
  });

  test("a split cannot move a flat-root file an earlier row owned to the added row", () => {
    const base = catalogue([
      row("core/aa", { groups: ["core/*.ts"] }),
      row("core/briefs", { groups: ["core/brief*.ts"] }),
    ]);
    const root = repo({
      ...baseTree(),
      "src/core/brief.ts": BODY,
      "docs/module-catalogue.json": base,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/notes", { units: [], groups: ["core/brief*.ts"] }),
        row("core/aa", { groups: ["core/*.ts"] }),
        row("core/briefs"),
      ]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("two groups transferred in one change keep their flat-root files", () => {
    const base = catalogue([
      row("core/aa", { groups: ["core/*.ts"] }),
      row("core/briefs", { groups: ["core/brief*.ts"] }),
    ]);
    const root = repo({
      ...baseTree(),
      "src/core/brief.ts": BODY,
      "src/core/other.ts": BODY,
      "docs/module-catalogue.json": base,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/first", { units: [], groups: ["core/*.ts"] }),
        row("core/second", { units: [], groups: ["core/brief*.ts"] }),
        row("core/aa"),
        row("core/briefs"),
      ]),
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a renamed earlier owner keeps its flat-root file through a group transfer", () => {
    const base = catalogue([
      row("core/aa", { units: ["core/aa", "core/runtime"], groups: ["core/*.ts"] }),
      row("core/briefs", { groups: ["core/brief*.ts"] }),
    ]);
    const root = repo({
      ...baseTree(),
      "src/core/brief.ts": BODY,
      "docs/module-catalogue.json": base,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/runtime", { units: ["core/aa"], groups: ["core/*.ts"] }),
        row("core/notes", { units: [], groups: ["core/brief*.ts"] }),
        row("core/briefs"),
      ]),
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a transferred group leaves the flat-root files an earlier row owned in the base", () => {
    const base = catalogue([
      row("core/briefs", { groups: ["core/brief*.ts"] }),
      row("core/aa", { groups: ["core/*.ts"], hypothesis: true }),
    ]);
    const root = repo({
      ...baseTree(),
      "src/core/brief.ts": BODY,
      "src/core/other.ts": BODY,
      "docs/module-catalogue.json": base,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([
        row("core/briefs", { groups: ["core/brief*.ts"] }),
        row("core/aa"),
        row("core/rest", { units: [], groups: ["core/*.ts"] }),
      ]),
    );
    const split = verify(root);
    expect(split.report.refusals).toEqual([]);
    expect(split.exitCode).toBe(0);
  });

  test("an added row that changes the layer or the tier of its origin is a finding", () => {
    const base = catalogue([row("core/aa", { units: ["core/aa", "core/brief"] })]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    const split = (more: Record<string, unknown>): string =>
      catalogue([row("core/aa"), row("core/brief", more)]);
    writeTreeFile(root, "docs/module-catalogue.json", split({ layer: "host" }));
    const layer = verify(root);
    expect(layer.exitCode).toBe(1);
    expect(codes(layer)).toContain("catalogue");
    writeTreeFile(root, "docs/module-catalogue.json", split({ tier: 2 }));
    const tier = verify(root);
    expect(tier.exitCode).toBe(1);
    expect(codes(tier)).toContain("catalogue");
    writeTreeFile(root, "docs/module-catalogue.json", split({}));
    const kept = verify(root);
    expect(kept.report.refusals).toEqual([]);
    expect(kept.exitCode).toBe(0);
  });

  test("a row that two head rows could be renamed from is a finding in either order", () => {
    const machine = row("core/machine", { layer: "host", units: ["core/runtime", "core/process"] });
    const base = catalogue([machine, row("core/aa")]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    const runtime = row("core/runtime", { layer: "host" });
    const processRow = row("core/process", { layer: "host" });
    for (const rows of [
      [runtime, processRow],
      [processRow, runtime],
    ]) {
      writeTreeFile(root, "docs/module-catalogue.json", catalogue([...rows, row("core/aa")]));
      const result = verify(root);
      expect(result.exitCode).toBe(1);
      expect(codes(result)).toContain("catalogue");
    }
  });

  test("a head row two base rows could be renamed to is a finding in either base order", () => {
    const wide = row("core/aa", { units: ["core/runtime", "core/process"] });
    const narrow = row("core/bb", { units: ["core/process"] });
    const head = catalogue([row("core/runtime"), row("core/process")]);
    for (const rows of [
      [wide, narrow],
      [narrow, wide],
    ]) {
      const root = repo({ ...baseTree(), "docs/module-catalogue.json": catalogue(rows) });
      direct(root);
      writeTreeFile(root, "docs/module-catalogue.json", head);
      const result = verify(root);
      expect(result.exitCode).toBe(1);
      expect(codes(result)).toContain("catalogue");
    }
  });

  test("an added row with no unit and no group is a finding", () => {
    const base = catalogue([row("core/aa")]);
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      catalogue([row("core/aa"), row("core/zzz", { units: [], groups: [] })]),
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(codes(result)).toContain("catalogue");
  });

  test("a catalogue listed as manual prints its diff beside its class", () => {
    const delivery = row("core/delivery", {
      units: ["core/delivery", "core/brain/temporal"],
      hypothesis: true,
    });
    const base = catalogue([delivery]);
    const head = catalogue([row("core/brain/temporal"), row("core/delivery")]);
    const plan: DirectPlan = {
      ...MOVES,
      manual: [{ file: "docs/module-catalogue.json", reason: "it gains the row of the briefs" }],
    };
    const root = repo({ ...baseTree(), "docs/module-catalogue.json": base });
    direct(root, plan);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    const result = verify(root, plan);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "catalogue")).toBe(1);
    expect(classCount(result, "manual")).toBe(0);
    expect(result.report.manualDiffs).toEqual([lineDiff("docs/module-catalogue.json", base, head)]);
  });
});

describe("directions row mapping", () => {
  const row = (
    name: string,
    layer: "domain" | "host",
    units: ReadonlyArray<string>,
  ): Record<string, unknown> => ({
    name,
    layer,
    tier: 1,
    units,
    groups: [],
    hypothesis: false,
    allow: [],
  });
  const catalogue = (rows: ReadonlyArray<Record<string, unknown>>): string =>
    `${JSON.stringify({ modules: rows })}\n`;
  const plan: DirectPlan = {
    moves: [{ from: A, to: A_NEW }],
    resources: [],
    located: [],
    manual: [],
  };

  test("an inserted row and a renamed row keep existing cycle members", () => {
    const base = catalogue([
      row("core/aa", "domain", ["core/aa"]),
      row("core/machine", "host", ["core/runtime"]),
      row("core/cc", "domain", ["core/cc"]),
    ]);
    const head = catalogue([
      row("core/brain/temporal", "domain", ["core/brain/temporal"]),
      row("core/aa", "domain", ["core/aa"]),
      row("core/runtime", "host", ["core/runtime"]),
      row("core/cc", "domain", ["core/cc"]),
    ]);
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/r.ts": `import { c } from "../cc/c.ts";\nexport const r = (): number => c();\n`,
      "src/core/cc/c.ts": `import { r } from "../runtime/r.ts";\nexport const c = (): number => r();\n`,
    });
    direct(root, plan);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    const result = verify(root, plan);
    const directions = result.report.refusals.filter((refusal) => refusal.code === "direction");
    expect(directions).toEqual([]);
  });

  test("a new cycle member is still reported", () => {
    const base = catalogue([
      row("core/aa", "domain", ["core/aa"]),
      row("core/cc", "domain", ["core/cc"]),
    ]);
    const head = catalogue([
      row("core/brain/temporal", "domain", ["core/brain/temporal"]),
      row("core/aa", "domain", ["core/aa"]),
      row("core/cc", "domain", ["core/cc"]),
    ]);
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/aa/a.ts": `import { c } from "../cc/c.ts";\nexport const a = (): number => c();\n`,
      "src/core/cc/c.ts": `export const c = (): number => 1;\n`,
    });
    direct(root, plan);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    writeTreeFile(
      root,
      "src/core/cc/c.ts",
      `import { a } from "../aa/a.ts";\nexport const c = (): number => a();\n`,
    );
    const result = verify(root, plan);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({
        code: "direction",
        detail: expect.stringContaining("new cycle member"),
      }),
    );
  });
});

describe("stale scan string literals", () => {
  test("dot and dot-dot literals are no old paths", () => {
    const moves: DirectPlan = {
      moves: [
        { from: "src/core/old.ts", to: "src/core/new/old.ts" },
        { from: A, to: A_NEW },
        { from: "src/core/old/sub.ts", to: "src/core/new/sub.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      ...baseTree(),
      "src/core/old.ts": BODY,
      "src/core/old/sub.ts": BODY,
      "src/core/old/sub/leaf.ts": `export const dot = ".";\nexport const up = "..";\nexport const x = 1;\n`,
    });
    direct(root, moves);
    const result = verify(root, moves);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    writeTreeFile(
      root,
      "src/core/old/sub/leaf.ts",
      `export const dot = ".";\nexport const up = "..";\nexport const p = "../sub.ts";\n`,
    );
    const control = verify(root, moves);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "src/core/old/sub/leaf.ts", code: "stale" }),
    );
  });

  test("a module specifier of dot that loads a moved file is still a finding", () => {
    const moves: DirectPlan = {
      moves: [
        { from: A, to: A_NEW },
        { from: "src/core/old/sub.ts", to: "src/core/new/sub.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      ...baseTree(),
      "src/core/old/sub.ts": BODY,
      "src/core/old/sub/leaf.ts": `export const leaf = "..";\n`,
    });
    direct(root, moves);
    // A specifier is held to what it loads, a directory index included.
    writeTreeFile(
      root,
      "src/core/old/sub/leaf.ts",
      `import { x } from ".";\nexport const leaf = x;\n`,
    );
    const control = verify(root, moves);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual({
      from: "src/core/old/sub/leaf.ts",
      code: "stale",
      detail: "src/core/old/sub/leaf.ts still names .",
    });
  });
});

describe("a literal that holds a moved path with more than the path", () => {
  const T = "tests/t.test.ts";
  const listed: DirectPlan = {
    ...MOVES,
    manual: [
      { file: T, reason: "it names the moved path by a spelling the tool does not rewrite" },
    ],
  };
  const RELATIVE = "../src/core/old/a.ts";
  const TS_EXTENSION = ".ts";
  const RELATIVE_NEW = "../src/core/new/a.ts";
  const SOURCE_ROOT =
    'import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "src");\n';

  /** What may stand after a path of a literal and leaves it whole, as in a reference file. */
  const AFTER: ReadonlyArray<readonly [string, string]> = [
    ["", ""],
    [" and a name after #", "#fn"],
    [" and a line after :", ":12"],
    [" and a query after ?", "?raw"],
    [" and more text after a space", " holds the value"],
  ];

  /** What may stand before a path of a literal and leaves it whole, as in a reference file. */
  const BEFORE: ReadonlyArray<readonly [string, string]> = [
    ["", ""],
    [" after other text", "see "],
    [" after ./", "./"],
  ];

  /**
   * A literal before the move and the same literal with the new path, in
   * each spelling the stale scan reads.
   */
  const LITERALS: ReadonlyArray<readonly [string, string, string]> = [
    ...BEFORE.flatMap(([beforeLabel, before]) =>
      AFTER.map(([afterLabel, after]): readonly [string, string, string] => [
        `the path from the root${beforeLabel}${afterLabel}`,
        literalFile(`${before}${A}${after}`),
        literalFile(`${before}${A_NEW}${after}`),
      ]),
    ),
    ...BEFORE.flatMap(([beforeLabel, before]) =>
      AFTER.map(([afterLabel, after]): readonly [string, string, string] => [
        `the path relative to src${beforeLabel}${afterLabel}`,
        literalFile(`${before}core/old/a.ts${after}`),
        literalFile(`${before}core/new/a.ts${after}`),
      ]),
    ),
    ...AFTER.map(([afterLabel, after]): readonly [string, string, string] => [
      `the path relative to the file${afterLabel}`,
      literalFile(`${RELATIVE}${after}`),
      literalFile(`${RELATIVE_NEW}${after}`),
    ]),
  ];

  /** A join that names the moved path in a directory, in each form the stale scan reads. */
  const JOINS: ReadonlyArray<readonly [string, (directory: string, tail: string) => string]> = [
    [
      "a join from the src root",
      (directory, tail) =>
        `${SOURCE_ROOT}export const p = join(SRC, "core", "${directory}", "a.ts${tail}");\n`,
    ],
    [
      "a posix.join relative to src",
      (directory, tail) =>
        `import { posix } from "node:path";\nexport const p = posix.join("core", "${directory}", "a.ts${tail}");\n`,
    ],
    [
      "a join from the file directory",
      (directory, tail) =>
        `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../src/core/${directory}/a.ts${tail}");\n`,
    ],
  ];

  /** The same join before and after the move, for what may follow the path in its last segment. */
  const JOINED: ReadonlyArray<readonly [string, string, string]> = JOINS.flatMap(([label, form]) =>
    AFTER.map(([afterLabel, after]): readonly [string, string, string] => [
      `${label}${afterLabel}`,
      form("old", after),
      form("new", after),
    ]),
  );

  test("a path relative to src and a name after # is refused, then stale, with no manual entry", () => {
    const root = repo({ ...baseTree(), [T]: literalFile("core/old/a.ts#fn") });
    const file = planFile(MOVES);
    const preview = relocate(["direct", "--plan", file, "--root", root, "--dry-run"], root);
    expect(preview.exitCode).toBe(1);
    expect(preview.report.refusals).toEqual([
      {
        from: T,
        code: "unresolved-reference",
        detail: `${T} names ${A} relative to src/ and is not listed as manual`,
      },
    ]);
    // The move stands and the old name with it, as a hand edit leaves it.
    direct(root, listed);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toEqual([
      { from: T, code: "stale", detail: `${T} still names ${A}` },
    ]);
    expect(stale.exitCode).toBe(1);
    writeTreeFile(root, T, literalFile("core/new/a.ts#fn"));
    const mapped = verify(root, listed);
    expect(mapped.report.refusals).toEqual([]);
    expect(mapped.exitCode).toBe(0);
  });

  test.each([...LITERALS, ...JOINED])(
    "%s is stale until the literal names the new path",
    (_, old, fresh) => {
      const root = repo({ ...baseTree(), [T]: old });
      direct(root, listed);
      // The old name stands after the move, as a hand edit leaves it.
      writeTreeFile(root, T, old);
      const stale = verify(root, listed);
      expect(stale.exitCode).toBe(1);
      expect(stale.report.refusals).toContainEqual(
        expect.objectContaining({ from: T, code: "stale" }),
      );
      writeTreeFile(root, T, fresh);
      const mapped = verify(root, listed);
      expect(mapped.report.refusals).toEqual([]);
      expect(mapped.exitCode).toBe(0);
    },
  );

  /** A literal that only looks like the path: the path is not whole in it. */
  const LOOK_ALIKES: ReadonlyArray<readonly [string, string]> = [
    ["a letter before the path relative to src", literalFile("xcore/old/a.ts")],
    ["a hyphen before the path relative to src", literalFile("-core/old/a.ts")],
    ["another extension after the path relative to src", literalFile("core/old/a.ts.bak")],
    ["a hyphen and a name after the path relative to src", literalFile("core/old/a.ts-x")],
    ["a directory below the path relative to src", literalFile("core/old/a.ts/other")],
    ["a longer name that starts with the path relative to src", literalFile("core/old/a.tsx")],
    ["a parent segment above the path relative to src", literalFile("old/../core/old/a.ts")],
    ["another extension after the path relative to the file", literalFile(`${RELATIVE}.bak`)],
    ["a directory below the path relative to the file", literalFile(`${RELATIVE}/other`)],
    ["a longer name that starts with the path relative to the file", literalFile(`${RELATIVE}x`)],
    [
      "the path relative to the file without its extension and more text",
      literalFile(`${RELATIVE.slice(0, -TS_EXTENSION.length)} holds the value`),
    ],
    ["a letter before the path from the root", literalFile(`x${A}`)],
    ["a hyphen and a name after the path from the root", literalFile(`${A}-x`)],
  ];

  test.each(LOOK_ALIKES)("a literal with %s is no stale name", (_, text) => {
    const root = repo({ ...baseTree(), [T]: text });
    direct(root, listed);
    const result = verify(root, listed);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});

describe("a destination that holds an old path as its prefix", () => {
  const T = "tests/t.test.ts";
  const COPY = `${A} copy.ts`;
  const COPY_RELATIVE = COPY.slice("src/".length);
  const listed: DirectPlan = {
    moves: [{ from: A, to: COPY }],
    resources: [],
    located: [],
    manual: [
      { file: T, reason: "it names the moved path by a spelling the tool does not rewrite" },
    ],
  };
  const DESTINATIONS: ReadonlyArray<readonly [string, string, string]> = [
    ["the path from the root", COPY, A],
    ["the path relative to src", COPY_RELATIVE, A.slice("src/".length)],
  ];

  test.each(DESTINATIONS)(
    "a literal with %s as the complete destination is no stale name",
    (_, fresh) => {
      const root = repo({ ...baseTree(), [T]: literalFile(A) });
      direct(root, listed);
      writeTreeFile(root, T, literalFile(fresh));
      const result = verify(root, listed);
      expect(result.report.refusals).toEqual([]);
      expect(result.exitCode).toBe(0);
    },
  );

  test.each(DESTINATIONS)("a separate old path beside %s is still stale", (_, fresh, old) => {
    const root = repo({ ...baseTree(), [T]: literalFile(A) });
    direct(root, listed);
    writeTreeFile(root, T, literalFile(`${fresh} and ${old}`));
    const result = verify(root, listed);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: T, code: "stale" }),
    );
  });
});

describe("declarations", () => {
  test("a declaration without exceptions is accepted, and a change outside them is a finding", () => {
    const declaration = `${JSON.stringify({ layer: "domain", tier: 1, allow: [] }, null, 2)}\n`;
    const root = repo({
      ...baseTree(),
      "src/core/alpha/module.json": declaration,
    });
    direct(root);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    writeTreeFile(
      root,
      "src/core/alpha/module.json",
      `${JSON.stringify({ layer: "host", tier: 1, allow: [] }, null, 2)}\n`,
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(codes(control)).toContain("declared");
  });

  test("a declaration without exceptions that gains an empty list is a finding", () => {
    const declaration = `${JSON.stringify({ layer: "domain", tier: 1, allow: [] }, null, 2)}\n`;
    const root = repo({ ...baseTree(), "src/core/alpha/module.json": declaration });
    direct(root);
    writeTreeFile(
      root,
      "src/core/alpha/module.json",
      `${JSON.stringify({ layer: "domain", tier: 1, allow: [], exceptions: [] }, null, 2)}\n`,
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(codes(control)).toContain("declared");
  });

  test("an until that follows a renamed row changes on an unmoved file", () => {
    const hostRow = (name: string, units: ReadonlyArray<string>): Record<string, unknown> => ({
      name,
      layer: "host",
      tier: 1,
      units,
      groups: [],
      hypothesis: false,
      allow: [],
    });
    const base = `${JSON.stringify({
      modules: [
        hostRow("core/machine", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const head = `${JSON.stringify({
      modules: [
        hostRow("core/runtime", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const declaration = `${JSON.stringify(
      {
        layer: "host",
        tier: 1,
        allow: [],
        exceptions: [
          {
            imports: "core/runtime/host-facts.ts",
            until: "core/machine claims this file and the import uses its door",
          },
        ],
      },
      null,
      2,
    )}\n`;
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/host-facts.ts": BODY,
      "src/core/brain/sessions/module.json": declaration,
    });
    direct(root);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    writeTreeFile(
      root,
      "src/core/brain/sessions/module.json",
      declaration.replace("core/machine claims", "core/runtime claims"),
    );
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "declared")).toBe(1);
    writeTreeFile(
      root,
      "src/core/brain/sessions/module.json",
      declaration.replace("core/machine claims", "another condition"),
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "src/core/brain/sessions/module.json", code: "declared" }),
    );
  });

  test("an unchanged until must follow a renamed catalogue row", () => {
    const hostRow = (name: string, units: ReadonlyArray<string>): Record<string, unknown> => ({
      name,
      layer: "host",
      tier: 1,
      units,
      groups: [],
      hypothesis: false,
      allow: [],
    });
    const base = `${JSON.stringify({
      modules: [
        hostRow("core/machine", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const head = `${JSON.stringify({
      modules: [
        hostRow("core/runtime", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const declaration = `${JSON.stringify(
      {
        layer: "host",
        tier: 1,
        allow: [],
        exceptions: [
          {
            imports: "core/runtime/host-facts.ts",
            until: "core/machine claims this file and the import uses its door",
          },
        ],
      },
      null,
      2,
    )}\n`;
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/host-facts.ts": BODY,
      "src/core/brain/sessions/module.json": declaration,
    });
    direct(root);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "src/core/brain/sessions/module.json", code: "declared" }),
    );
    writeTreeFile(
      root,
      "src/core/brain/sessions/module.json",
      declaration.replace("core/machine claims", "core/runtime claims"),
    );
    const followed = verify(root);
    expect(followed.report.refusals).toEqual([]);
    expect(followed.exitCode).toBe(0);
  });

  test("an until of an unmoved file that no catalogue edit caused is a finding", () => {
    const hostRow = (name: string, units: ReadonlyArray<string>): Record<string, unknown> => ({
      name,
      layer: "host",
      tier: 1,
      units,
      groups: [],
      hypothesis: false,
      allow: [],
    });
    const form = "core/machine claims this file and the import uses its door";
    const base = `${JSON.stringify({
      modules: [hostRow("core/machine", ["core/runtime"]), hostRow("core/aa", ["core/aa"])],
    })}\n`;
    const declaration = (until: string): string =>
      `${JSON.stringify(
        {
          layer: "host",
          tier: 1,
          allow: [],
          exceptions: [{ imports: "core/runtime/host-facts.ts", until }],
        },
        null,
        2,
      )}\n`;
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/host-facts.ts": BODY,
      "src/core/aa/module.json": declaration("a condition an earlier plan wrote"),
    });
    direct(root);
    // The catalogue is the same: an until brought to its form is a hand edit.
    writeTreeFile(root, "src/core/aa/module.json", declaration(form));
    const broughtToForm = verify(root);
    expect(broughtToForm.exitCode).toBe(1);
    expect(codes(broughtToForm)).toContain("declared");
    // The row renames, but the base until was not the form under the base
    // catalogue, so the rename is not what changed it.
    writeTreeFile(
      root,
      "docs/module-catalogue.json",
      `${JSON.stringify({
        modules: [hostRow("core/runtime", ["core/runtime"]), hostRow("core/aa", ["core/aa"])],
      })}\n`,
    );
    writeTreeFile(
      root,
      "src/core/aa/module.json",
      declaration("core/runtime claims this file and the import uses its door"),
    );
    const outOfFormBase = verify(root);
    expect(outOfFormBase.exitCode).toBe(1);
    expect(codes(outOfFormBase)).toContain("declared");
  });

  test("an until of an exception that names a shim follows the shim target's renamed row", () => {
    const hostRow = (name: string, units: ReadonlyArray<string>): Record<string, unknown> => ({
      name,
      layer: "host",
      tier: 1,
      units,
      groups: [],
      hypothesis: false,
      allow: [],
    });
    const base = `${JSON.stringify({
      modules: [
        hostRow("core/machine", ["core/runtime"]),
        hostRow("core/shimowner", ["core/shimowner"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const head = `${JSON.stringify({
      modules: [
        hostRow("core/runtime", ["core/runtime"]),
        hostRow("core/shimowner", ["core/shimowner"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const declaration = (until: string): string =>
      `${JSON.stringify(
        {
          layer: "host",
          tier: 1,
          allow: [],
          exceptions: [{ imports: "core/shimowner/shim.ts", until }],
        },
        null,
        2,
      )}\n`;
    const DECLARATION = "src/core/brain/sessions/module.json";
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/host-facts.ts": BODY,
      "src/core/shimowner/shim.ts": `// relocation-shim: remove when the importers of the fixture are rewritten\nexport * from "../runtime/host-facts.ts";\n`,
      [DECLARATION]: declaration("core/machine claims this file and the import uses its door"),
    });
    direct(root);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: DECLARATION, code: "declared" }),
    );
    writeTreeFile(
      root,
      DECLARATION,
      declaration("core/runtime claims this file and the import uses its door"),
    );
    const followed = verify(root);
    expect(followed.report.refusals).toEqual([]);
    expect(followed.exitCode).toBe(0);
  });

  test("an unchanged manual declaration is still checked against a renamed row", () => {
    const hostRow = (name: string, units: ReadonlyArray<string>): Record<string, unknown> => ({
      name,
      layer: "host",
      tier: 1,
      units,
      groups: [],
      hypothesis: false,
      allow: [],
    });
    const base = `${JSON.stringify({
      modules: [
        hostRow("core/machine", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const head = `${JSON.stringify({
      modules: [
        hostRow("core/runtime", ["core/runtime"]),
        hostRow("core/brain/sessions", ["core/brain/sessions"]),
      ],
    })}\n`;
    const declaration = (until: string): string =>
      `${JSON.stringify(
        {
          layer: "host",
          tier: 1,
          allow: [],
          exceptions: [{ imports: "core/runtime/host-facts.ts", until }],
        },
        null,
        2,
      )}\n`;
    const DECLARATION = "src/core/brain/sessions/module.json";
    const NOTES = "docs/notes.md";
    const notes = `See ${A}.\n`;
    const plan: DirectPlan = {
      ...MOVES,
      manual: [
        { file: NOTES, reason: "the note is rewritten by hand" },
        { file: DECLARATION, reason: "the row rename rewrites its until" },
      ],
    };
    const root = repo({
      ...baseTree(),
      "docs/module-catalogue.json": base,
      "src/core/runtime/host-facts.ts": BODY,
      [DECLARATION]: declaration("core/machine claims this file and the import uses its door"),
      [NOTES]: notes,
    });
    direct(root, plan);
    writeTreeFile(root, "docs/module-catalogue.json", head);
    writeTreeFile(root, NOTES, notes);
    const stale = verify(root, plan);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: DECLARATION, code: "declared" }),
    );
    expect(codes(stale)).not.toContain("reference");
    writeTreeFile(
      root,
      DECLARATION,
      declaration("core/runtime claims this file and the import uses its door"),
    );
    const followed = verify(root, plan);
    expect(followed.report.refusals).toEqual([]);
    expect(followed.exitCode).toBe(0);
  });

  test("a nested module.json fixture reaches the manual exemption, while a unit declaration is still checked", () => {
    const FIXTURE = "src/core/brain/sessions/fixtures/module.json";
    const fixturePlan: DirectPlan = {
      ...MOVES,
      manual: [{ file: FIXTURE, reason: "the fixture holds a sample declaration" }],
    };
    const root = repo({ ...baseTree(), [FIXTURE]: "[]\n" });
    direct(root, fixturePlan);
    const result = verify(root, fixturePlan);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);

    const DECLARATION = "src/core/alpha/module.json";
    const controlPlan: DirectPlan = {
      ...MOVES,
      manual: [
        { file: DECLARATION, reason: "the declaration is checked before its exemption" },
        { file: FIXTURE, reason: "the fixture holds a sample declaration" },
      ],
    };
    const controlRoot = repo({
      ...baseTree(),
      [DECLARATION]: "[]\n",
      [FIXTURE]: "[]\n",
    });
    direct(controlRoot, controlPlan);
    const control = verify(controlRoot, controlPlan);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual({
      from: DECLARATION,
      code: "declared",
      detail: "a declaration is no object",
    });
  });
});

describe("JSON reference re-wrap", () => {
  test("a formatter re-wrap of the mapped JSON is accepted, and a value change is a finding", () => {
    const base = `${JSON.stringify({
      area: "demo",
      code: [A, "src/core/other/b.ts"],
      name: "Demo",
    })}\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": base,
    });
    direct(root);
    const rewrapped = `${JSON.stringify(
      {
        area: "demo",
        code: [A_NEW, "src/core/other/b.ts"],
        name: "Demo",
      },
      null,
      2,
    )}\n`;
    writeTreeFile(root, "docs/catalog/demo.json", rewrapped);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "reference")).toBe(1);
    writeTreeFile(
      root,
      "docs/catalog/demo.json",
      `${JSON.stringify(
        { area: "demo", code: [A_NEW, "src/core/other/b.ts"], name: "Other" },
        null,
        2,
      )}\n`,
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("a reordered document is a finding", () => {
    const base = `${JSON.stringify({ area: "demo", code: [A], name: "Demo" })}\n`;
    const root = repo({ ...baseTree(), "docs/catalog/demo.json": base });
    direct(root);
    writeTreeFile(
      root,
      "docs/catalog/demo.json",
      `${JSON.stringify({ name: "Demo", area: "demo", code: [A_NEW] }, null, 2)}\n`,
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("a reordered integer key or a number with other digits is a finding", () => {
    const head = (order: string, size: string): string =>
      `{"code": ["${A_NEW}"], ${order}, "size": ${size}}\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `{"code": ["${A}"], "2": "b", "1": "a", "size": 9007199254740992}\n`,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/catalog/demo.json",
      `{\n  "code": ["${A_NEW}"],\n  "2": "b",\n  "1": "a",\n  "size": 9007199254740992\n}\n`,
    );
    const rewrapped = verify(root);
    expect(rewrapped.report.refusals).toEqual([]);
    expect(classCount(rewrapped, "reference")).toBe(1);
    for (const changed of [
      head(`"1": "a", "2": "b"`, "9007199254740992"),
      head(`"2": "b", "1": "a"`, "9007199254740993"),
    ]) {
      writeTreeFile(root, "docs/catalog/demo.json", changed);
      const control = verify(root);
      expect(control.exitCode).toBe(1);
      expect(control.report.refusals).toContainEqual(
        expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
      );
    }
  });

  test("a dropped duplicate key is a finding", () => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `{"code": ["${A}"], "code": ["${A}"], "name": "Demo"}\n`,
    });
    direct(root);
    writeTreeFile(root, "docs/catalog/demo.json", `{"code": ["${A_NEW}"], "name": "Demo"}\n`);
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("a re-wrap that keeps an escaped old path is a finding, and a mapped one is accepted", () => {
    const escaped = (path: string): string =>
      `{\n  "area": "demo",\n  "code": [\n    "${path.replaceAll("/", "\\/")}"\n  ]\n}\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `{"area":"demo","code":["${A.replaceAll("/", "\\/")}"]}\n`,
    });
    direct(root);
    writeTreeFile(root, "docs/catalog/demo.json", escaped(A));
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
    writeTreeFile(root, "docs/catalog/demo.json", escaped(A_NEW));
    const mapped = verify(root);
    expect(mapped.report.refusals).toEqual([]);
    expect(mapped.exitCode).toBe(0);
    expect(classCount(mapped, "reference")).toBe(1);
  });

  test("a non-strict JSON reference with an exact mapped text is accepted", () => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `// a comment\n{"code":"${A}"}\n`,
    });
    direct(root);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "reference")).toBe(1);
  });

  test("a non-strict JSON reference with an escaped path is a finding until it is updated", () => {
    const escaped = (path: string): string => path.replaceAll("/", "\\/");
    const text = (path: string): string => `// a comment\n{"code":["${escaped(path)}",],}\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": text(A),
    });
    direct(root);
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
    writeTreeFile(root, "docs/catalog/demo.json", text(A_NEW));
    const mapped = verify(root);
    expect(mapped.report.refusals).toEqual([]);
    expect(mapped.exitCode).toBe(0);
    expect(classCount(mapped, "reference")).toBe(1);
  });

  test("stray backtick, quote or comment opener before an escaped path does not hide it", () => {
    const escaped = (path: string): string => path.replaceAll("/", "\\/");
    const text = (path: string): string =>
      `\` stray\n'http://x' 'src/*' {"code":["${escaped(path)}"]}\nit"s "${escaped(path)}"\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": text(A),
    });
    direct(root);
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
    writeTreeFile(root, "docs/catalog/demo.json", text(A_NEW));
    const mapped = verify(root);
    expect(mapped.report.refusals).toEqual([]);
    expect(mapped.exitCode).toBe(0);
    expect(classCount(mapped, "reference")).toBe(1);
  });

  test("an unterminated JSON string keeps the exact text mapping", () => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `// a comment\n{"code":"${A}`,
    });
    direct(root);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(classCount(result, "reference")).toBe(1);
  });

  test("a non-strict JSON reference maps a path outside any string", () => {
    const text = `// see ${A}\n${A}\n`;
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": text,
    });
    direct(root);
    const accepted = verify(root);
    expect(accepted.report.refusals).toEqual([]);
    expect(accepted.exitCode).toBe(0);
    expect(classCount(accepted, "reference")).toBe(1);
    writeTreeFile(root, "docs/catalog/demo.json", text);
    const stale = verify(root);
    expect(stale.exitCode).toBe(1);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test.each([
    [
      "a decoded comment end",
      `{"code":"${A}" /* " \\u002a/ , "enabled": true /* " */ }\n`,
      `{"code":"${A_NEW}" /* " */ , "enabled": true /* " */ }\n`,
    ],
    [
      "a decoded single quote",
      `{'k': '" \\u0027, "enabled": true, "x": \\u0027 "', "code": "${A}"}\n`,
      `{'k': '" ', "enabled": true, "x": ' "', "code": "${A_NEW}"}\n`,
    ],
  ])("a non-strict JSON reference where %s hides a new key is a finding", (_, base, head) => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": base,
    });
    direct(root);
    writeTreeFile(root, "docs/catalog/demo.json", head);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("an escaped old path continued by an escaped separator in a comment names no moved path", () => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `// see ${A.replaceAll("/", "\\/")}\\/extra\n{"code":1}\n`,
    });
    direct(root);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a JSON file with a mapped plain path and a kept escaped old path is a finding", () => {
    const escaped = A.replaceAll("/", "\\/");
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `{"area":"demo","code":["${A}","${escaped}"]}\n`,
    });
    direct(root);
    writeTreeFile(
      root,
      "docs/catalog/demo.json",
      `{"area":"demo","code":["${A_NEW}","${escaped}"]}\n`,
    );
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("an unchanged JSON file with an escaped old path is a finding", () => {
    const root = repo({
      ...baseTree(),
      "docs/catalog/demo.json": `{"area":"demo","code":["${A.replaceAll("/", "\\/")}"]}\n`,
    });
    direct(root);
    const result = verify(root);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });

  test("a reorder of adjacent path-valued lines is a finding", () => {
    const base = `{\n  "z": "${A}",\n  "a": "src/core/other/b.ts",\n  "name": "Demo"\n}\n`;
    const root = repo({ ...baseTree(), "docs/catalog/demo.json": base });
    direct(root);
    const ordered = `{\n  "z": "${A_NEW}",\n  "a": "src/core/other/b.ts",\n  "name": "Demo"\n}\n`;
    writeTreeFile(root, "docs/catalog/demo.json", ordered);
    const result = verify(root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    writeTreeFile(
      root,
      "docs/catalog/demo.json",
      `{\n  "a": "src/core/other/b.ts",\n  "z": "${A_NEW}",\n  "name": "Demo"\n}\n`,
    );
    const control = verify(root);
    expect(control.exitCode).toBe(1);
    expect(control.report.refusals).toContainEqual(
      expect.objectContaining({ from: "docs/catalog/demo.json", code: "reference" }),
    );
  });
});

describe("the diff of a manual file", () => {
  const FILE = "docs/manual.md";

  test("two changed lines far apart give two hunks of three lines of context, each line once", () => {
    expect(
      lineDiff(FILE, numberedLines(120), numberedLines(120, [2, 119], " changed")).split("\n"),
    ).toEqual([
      `--- ${FILE} (base)`,
      `+++ ${FILE} (head)`,
      "@@ -1,5 +1,5 @@",
      " line 1",
      "-line 2",
      "+line 2 changed",
      " line 3",
      " line 4",
      " line 5",
      "@@ -116,5 +116,5 @@",
      " line 116",
      " line 117",
      " line 118",
      "-line 119",
      "+line 119 changed",
      " line 120",
    ]);
  });

  test("one changed line shows with its three lines of context on either side", () => {
    expect(lineDiff(FILE, numberedLines(10), numberedLines(10, [5], " changed"))).toBe(
      [
        `--- ${FILE} (base)`,
        `+++ ${FILE} (head)`,
        "@@ -2,7 +2,7 @@",
        " line 2",
        " line 3",
        " line 4",
        "-line 5",
        "+line 5 changed",
        " line 6",
        " line 7",
        " line 8",
      ].join("\n"),
    );
  });

  test("an added line and a removed line near each other share one hunk", () => {
    const head = ["line 1", "line 2", "line 3", "line 5", "line 6", "line 7", "added line"];
    expect(
      lineDiff(FILE, numberedLines(10), `${[...head, "line 8", "line 9", "line 10"].join("\n")}\n`),
    ).toBe(
      [
        `--- ${FILE} (base)`,
        `+++ ${FILE} (head)`,
        "@@ -1,10 +1,10 @@",
        " line 1",
        " line 2",
        " line 3",
        "-line 4",
        " line 5",
        " line 6",
        " line 7",
        "+added line",
        " line 8",
        " line 9",
        " line 10",
      ].join("\n"),
    );
  });

  test("a file of one line, an added file, a removed file and a lost final newline", () => {
    expect(lineDiff(FILE, "only\n", "only changed\n")).toBe(
      [`--- ${FILE} (base)`, `+++ ${FILE} (head)`, "@@ -1 +1 @@", "-only", "+only changed"].join(
        "\n",
      ),
    );
    expect(lineDiff(FILE, "", "a\nb\n")).toBe(
      [`--- ${FILE} (base)`, `+++ ${FILE} (head)`, "@@ -0,0 +1,2 @@", "+a", "+b"].join("\n"),
    );
    expect(lineDiff(FILE, "a\nb\n", "")).toBe(
      [`--- ${FILE} (base)`, `+++ ${FILE} (head)`, "@@ -1,2 +0,0 @@", "-a", "-b"].join("\n"),
    );
    expect(lineDiff(FILE, "a\nb\n", "a\nb")).toBe(
      [
        `--- ${FILE} (base)`,
        `+++ ${FILE} (head)`,
        "@@ -1,2 +1,2 @@",
        " a",
        "-b",
        "+b",
        "\\ No newline at end of file",
      ].join("\n"),
    );
    expect(lineDiff(FILE, numberedLines(10), numberedLines(10))).toBe(
      [`--- ${FILE} (base)`, `+++ ${FILE} (head)`].join("\n"),
    );
  });

  test("the report holds the hunks of a manual file once, with every changed line", () => {
    const base = numberedLines(120);
    const head = numberedLines(120, [2, 119], " changed");
    const manual: DirectPlan = {
      ...MOVES,
      manual: [{ file: FILE, reason: "the page is rewritten by hand" }],
    };
    const root = repo({ ...baseTree(), [FILE]: base });
    direct(root, manual);
    writeTreeFile(root, FILE, head);
    const result = verify(root, manual);
    expect(result.report.refusals).toEqual([]);
    expect(classCount(result, "manual")).toBe(1);
    const diffs = result.report.manualDiffs ?? [];
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toBe(lineDiff(FILE, base, head));
    const shown = diffs[0]!.split("\n");
    expect(shown.filter((line) => line[0] === "-" && line[1] !== "-")).toEqual([
      "-line 2",
      "-line 119",
    ]);
    expect(shown.filter((line) => line[0] === "+" && line[1] !== "+")).toEqual([
      "+line 2 changed",
      "+line 119 changed",
    ]);
    expect(shown).not.toContain(" line 60");
    expect(shown).toHaveLength(16);
  });

  test("a changed binary manual resource reports the binary difference", () => {
    const resource = "src/core/old/data.bin";
    const moved = "src/core/new/data.bin";
    const manual: DirectPlan = {
      ...MOVES,
      resources: [{ from: resource, to: moved }],
      manual: [{ file: resource, reason: "the bytes are edited by hand" }],
    };
    const root = repo({ ...baseTree(), [resource]: "\u0000base" });
    direct(root, manual);
    writeTreeFile(root, moved, "\u0000head");
    const result = verify(root, manual);
    expect(result.report.refusals).toEqual([]);
    expect(result.report.manualDiffs).toEqual([`${lineDiff(moved, "", "")}\n${BINARY_DIFF_NOTE}`]);
  });

  test("an unchanged binary manual resource reports no binary difference", () => {
    const resource = "src/core/old/data.bin";
    const moved = "src/core/new/data.bin";
    const manual: DirectPlan = {
      ...MOVES,
      resources: [{ from: resource, to: moved }],
      manual: [{ file: resource, reason: "the bytes are edited by hand" }],
    };
    const root = repo({ ...baseTree(), [resource]: "\u0000same" });
    direct(root, manual);
    const result = verify(root, manual);
    expect(result.report.refusals).toEqual([]);
    expect(result.report.manualDiffs).toEqual([lineDiff(moved, "", "")]);
  });
});
