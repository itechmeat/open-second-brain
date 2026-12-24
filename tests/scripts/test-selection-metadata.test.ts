/**
 * Task 1.7 of the affected-tests change: module declarations, the module
 * catalogue and the exact baseline paths a boundary gate declares are
 * boundary metadata. Their regular additions and modifications select the
 * boundary tooling's consumers, metadata readers, repository readers of
 * source and docs and open loaders, alone or with code and documents.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { declaredBaselinePaths } from "../../scripts/test-selection/build.ts";
import type { ChangeRecord } from "../../scripts/test-selection/classify.ts";
import { fixtureRepo, type FixtureRepo, testFile } from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mint = tempDirs();

const BASELINE = "docs/boundaries/baseline-core.json";

const call = (module: string, fn: string): string =>
  [
    'import { test } from "bun:test";',
    `import { ${fn} } from ${JSON.stringify(module)};`,
    `test("calls", () => { void ${fn}(); });`,
    "",
  ].join("\n");

const TREE: Record<string, string> = {
  "src/core/module.json": '{"name":"core"}\n',
  "src/core/a.ts": "export const a = 1;\n",
  "docs/module-catalogue.json": '{"modules":[]}\n',
  [BASELINE]: '{"breaches":[]}\n',
  "docs/boundaries/notes.json": "{}\n",
  "docs/guide.md": "# Guide\n",
  "scripts/boundaries/graph.ts": "export function graph(): number {\n  return 1;\n}\n",
  "scripts/module-boundaries.ts":
    'import { graph } from "./boundaries/graph.ts";\nexport const report = graph;\n',
  "tests/helpers/declarations.ts": [
    'import { readFileSync } from "node:fs";',
    "export function declaration(path: string): string {",
    '  return readFileSync(`${path}/module.json`, "utf8");',
    "}",
    "",
  ].join("\n"),
  "src/core/source-scan.ts": [
    'import { readdirSync } from "node:fs";',
    'import { join } from "node:path";',
    "export function scanSource(): string[] {",
    '  return readdirSync(join(import.meta.dir, "..", "..", "src"));',
    "}",
    "",
  ].join("\n"),
  "src/core/docs-scan.ts": [
    'import { readdirSync } from "node:fs";',
    'import { join } from "node:path";',
    "export function scanDocs(): string[] {",
    '  return readdirSync(join(import.meta.dir, "..", "..", "docs"));',
    "}",
    "",
  ].join("\n"),
  "src/core/lazy.ts": "export function load(name: string) {\n  return import(name);\n}\n",
  "tests/scripts/boundaries.test.ts": testFile("../../scripts/module-boundaries.ts"),
  "tests/core/declarations.test.ts": call("../helpers/declarations.ts", "declaration"),
  "tests/core/source-scan.test.ts": call("../../src/core/source-scan.ts", "scanSource"),
  "tests/core/docs-scan.test.ts": call("../../src/core/docs-scan.ts", "scanDocs"),
  "tests/core/lazy.test.ts": call("../../src/core/lazy.ts", "load"),
  "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
  "tests/core/unrelated.test.ts": testFile(),
};

const METADATA_CONSUMERS = [
  "tests/core/declarations.test.ts",
  "tests/core/docs-scan.test.ts",
  "tests/core/lazy.test.ts",
  "tests/core/source-scan.test.ts",
  "tests/scripts/boundaries.test.ts",
];

let repo: FixtureRepo;

beforeAll(() => {
  repo = fixtureRepo(mint("o2b-metadata-"), TREE);
});

function plan(records: Array<Omit<ChangeRecord, "mode"> & { mode?: string }>) {
  const head = repo.head();
  return repo.plan({
    base: head,
    records: records.map((r) => ({ mode: "100644", ...r })),
    baselinePaths: new Set([BASELINE]),
  }).plan;
}

describe("boundary metadata alone", () => {
  test.each([
    ["an added module declaration", { status: "A" as const, path: "src/core/module.json" }],
    ["a modified module declaration", { status: "M" as const, path: "src/core/module.json" }],
    ["the module catalogue", { status: "M" as const, path: "docs/module-catalogue.json" }],
    ["a declared baseline path", { status: "M" as const, path: BASELINE }],
  ])(
    "%s selects the tooling consumers, metadata readers, repository readers and open loaders",
    (_name, record) => {
      const got = plan([record]);
      expect(got.mode).toBe("affected");
      expect(got.selected).toEqual(METADATA_CONSUMERS);
      expect(got.selected).not.toContain("tests/core/unrelated.test.ts");
    },
  );
});

describe("in union with source and documents", () => {
  test("metadata, source and a document keep every contribution", () => {
    const got = plan([
      { status: "M", path: "src/core/module.json" },
      { status: "M", path: "src/core/a.ts" },
      { status: "M", path: "docs/guide.md" },
    ]);
    expect(got.mode).toBe("affected");
    expect(got.selected).toEqual([...METADATA_CONSUMERS, "tests/core/a.test.ts"].toSorted());
  });
});

describe("what is not selectable metadata", () => {
  test.each([
    [
      "a deleted module declaration",
      { status: "D" as const, path: "src/core/module.json" },
      "removal",
    ],
    [
      "a module declaration that became a link",
      { status: "M" as const, path: "src/core/module.json", mode: "120000" },
      "symlink",
    ],
    [
      "a type change of the catalogue",
      { status: "T" as const, path: "docs/module-catalogue.json" },
      "type-change",
    ],
    [
      "an undeclared JSON file named like a baseline",
      { status: "M" as const, path: "docs/boundaries/notes.json" },
      "data",
    ],
    [
      "a baseline-named file elsewhere",
      { status: "A" as const, path: "src/core/baseline.json" },
      "data",
    ],
    [
      "an executable boundary script",
      { status: "M" as const, path: "scripts/boundaries/graph.ts" },
      "script",
    ],
  ])("%s runs everything", (_name, record, code) => {
    const got = plan([record]);
    expect(got.mode).toBe("full");
    expect(got.reasons).toContainEqual(expect.objectContaining({ code, path: record.path }));
  });

  test("without a gate's declaration the baseline path is ordinary data", () => {
    const head = repo.head();
    const got = repo.plan({
      base: head,
      records: [{ status: "M", path: BASELINE, mode: "100644" }],
    }).plan;
    expect(got.mode).toBe("full");
  });
});

describe("the paths the boundary gate declares", () => {
  const tree = (paths: ReadonlyArray<string>): ReadonlyMap<string, string> =>
    new Map(paths.map((path) => [path, "100644"]));

  test("the record of recording moments, every unit baseline file and the lists of the callers, nothing else", () => {
    const declared = [
      "boundaries/recorded.txt",
      "boundaries/baseline/cli.jsonl",
      "boundaries/baseline/core.jsonl",
      "boundaries/baseline/core/store.jsonl",
      "boundaries/baseline/core/brain/text.jsonl",
      "boundaries/callers/cli.txt",
      "boundaries/callers/hooks.txt",
      "boundaries/callers/loads.jsonl",
      "boundaries/callers/reasons.jsonl",
    ];
    const other = [
      "boundaries/cycle-cuts.jsonl",
      "boundaries/baseline/notes.md",
      "boundaries/callers/notes.md",
      "boundaries/callers/other.jsonl",
      "boundaries/callers/cli/deep.txt",
      "boundaries/cli.txt",
      "boundaries/baseline/cli/store.jsonl",
      "boundaries/baseline/core/brain/text/deep.jsonl",
      "boundaries/baseline/core/..jsonl",
      "docs/boundaries/baseline/core.jsonl",
      "src/core/baseline.json",
    ];
    expect([...declaredBaselinePaths(tree([...other, ...declared]))].toSorted()).toEqual(
      declared.toSorted(),
    );
  });

  test("a tree without the gate's data declares none", () => {
    expect(declaredBaselinePaths(tree(Object.keys(TREE))).size).toBe(0);
  });

  test("a plan reads the declaration from the head tree", () => {
    const gated = fixtureRepo(mint("o2b-metadata-gate-"), {
      ...TREE,
      "boundaries/recorded.txt": "rule L1\n",
      "boundaries/baseline/core.jsonl": "",
      "boundaries/callers/cli.txt": "src/core/a.ts\n",
      "boundaries/callers/loads.jsonl": "",
      "boundaries/callers/other.jsonl": "",
      "boundaries/cycle-cuts.jsonl": "",
    });
    const head = gated.head();
    const at = (path: string) =>
      gated.plan({ base: head, records: [{ status: "M", path, mode: "100644" }] }).plan;
    for (const path of [
      "boundaries/recorded.txt",
      "boundaries/baseline/core.jsonl",
      "boundaries/callers/cli.txt",
      "boundaries/callers/loads.jsonl",
    ]) {
      const got = at(path);
      expect(got.mode).toBe("affected");
      expect(got.selected).toEqual(METADATA_CONSUMERS);
    }
    expect(at("boundaries/cycle-cuts.jsonl").mode).toBe("full");
    expect(at("boundaries/callers/other.jsonl").mode).toBe("full");
  });
});
