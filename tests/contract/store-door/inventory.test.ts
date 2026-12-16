/**
 * The store remainder inventory (`docs/module-store-remainder.md`, design
 * Decision 4 of the change `store-door`) against the tree, and every
 * refusal of its check on synthetic copies: the schema, the rows, the
 * exact coverage of the old feeds, the export sets the TypeScript checker
 * resolves, and the three removal predicates, each made true on a copy.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  BYTE_ORDER_MARK,
  INVENTORY_FILE,
  REPO,
  checkInventory,
  codeUnitOrder,
  incomingImports,
  missingRows,
  parseInventory,
  treeFacts,
  type TreeFacts,
} from "./inventory-check.ts";

const mkTemp = tempDirs();

/** The dormant relocation forwarder group 7 of `cut-remaining-cycles` removed from the feeds. */
const REMOVED_FORWARDER = "src/core/state/migrate.ts";

describe("the inventory of the real tree", () => {
  let facts: TreeFacts;
  let text: string;
  beforeAll(() => {
    facts = treeFacts(REPO);
    text = readFileSync(join(REPO, INVENTORY_FILE), "utf8");
  });

  test("covers every file left in the old feeds exactly, with live predicates", () => {
    const inventory = parseInventory(text);
    expect(checkInventory(inventory, facts)).toEqual([]);
    expect(missingRows(inventory, facts)).toEqual([]);
    expect(inventory.rows.length).toBeGreaterThan(0);
  });

  test("no dormant relocation forwarder remains, and nothing imports the removed one", () => {
    expect(facts.feeds.forwarders).toEqual([]);
    expect(incomingImports(REPO, [REMOVED_FORWARDER])).toEqual([]);
  });

  test("leaves out the engine and the format text leaf", () => {
    const listed = parseInventory(text).rows.map((r) => r.path);
    expect(listed.filter((p) => p.startsWith("src/core/store-engine/"))).toEqual([]);
    expect(listed).not.toContain("src/core/store/format-doc-text.ts");
    expect(facts.feeds.claimed.filter((p) => p.startsWith("src/core/store-engine/"))).toEqual([]);
  });

  test("a copy without one row reports that file as unclaimed", () => {
    const inventory = parseInventory(text);
    const whole = inventory.rows.find((r) => r.symbols === "*");
    expect(whole).toBeDefined();
    const lines = text.split("\n");
    lines.splice(whole!.line - 1, 1);
    const copy = parseInventory(lines.join("\n"));
    expect(checkInventory(copy, facts)).toEqual(
      [...checkInventory(inventory, facts), `unclaimed-file ${whole!.path}`].toSorted(
        codeUnitOrder,
      ),
    );
  });
});

// ---- synthetic copies

const CATALOGUE = {
  modules: [
    { name: "core/text", units: ["core/text"], groups: ["core/flat-text.ts"] },
    {
      name: "core/store-engine",
      units: ["core/store-engine", "core/store", "core/state"],
      groups: ["core/flat-*.ts"],
    },
    { name: "core/rules", units: ["core/rules"], groups: [] },
    { name: "core/board", units: ["core/board"], groups: [] },
  ],
};

const DECLARATION = (layer: string): string => `${JSON.stringify({ layer, tier: 1, allow: [] })}\n`;

const FILES: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": `${JSON.stringify(CATALOGUE, null, 2)}\n`,
  "src/core/text/module.json": DECLARATION("kernel"),
  "src/core/text/index.ts": "export const TEXT = 1;\n",
  "src/core/store-engine/module.json": DECLARATION("storage"),
  "src/core/store-engine/index.ts": "export const ENGINE = 1;\n",
  "src/core/flat-one.ts": "export const flatOne = 1;\n",
  "src/core/flat-text.ts": "export const flatText = 1;\n",
  "src/core/state/state.ts": "export interface StateThing {\n  readonly a: number;\n}\n",
  "src/core/store/format-doc-text.ts": "export const FORMAT_TEXT = 1;\n",
  "src/core/store/gamma.ts": "export const gamma = 3;\n",
  "src/core/store/mixed.ts": [
    "export const alpha = 1;",
    "export type Beta = string;",
    'export { gamma } from "./gamma.ts";',
    "",
  ].join("\n"),
  "src/core/store/old.ts": [
    "// relocation-shim: remove when nothing imports the old path",
    'export * from "./whole.ts";',
    "",
  ].join("\n"),
  "src/core/store/whole.ts": [
    "export const WHOLE_VALUE = 1;",
    "export function wholeFn(): number {",
    "  return WHOLE_VALUE;",
    "}",
    "",
  ].join("\n"),
};

type Row = readonly [string, string, string, string, string, string];

const ROWS: ReadonlyArray<Row> = [
  ["src/core/flat-one.ts", "portable", "*", "core/text", "file-gone", "A flat file"],
  ["src/core/state/state.ts", "portable", "*", "core/store-engine", "file-gone", "A state type"],
  [
    "src/core/store/gamma.ts",
    "domain",
    "*",
    "core/rules",
    "unit-declared:core/rules",
    "A rule value",
  ],
  ["src/core/store/mixed.ts", "domain", "Beta", "core/board", "symbols-gone", "A board type"],
  [
    "src/core/store/mixed.ts",
    "compatibility",
    "alpha, gamma",
    "core/store-engine",
    "symbols-gone",
    "Values",
  ],
  [
    "src/core/store/whole.ts",
    "compatibility",
    "*",
    "core/store-engine",
    "file-gone",
    "A whole file",
  ],
];

function documentOf(rows: ReadonlyArray<Row>, sort = true): string {
  const ordered = sort
    ? rows.toSorted(
        (a, b) =>
          codeUnitOrder(a[0], b[0]) ||
          codeUnitOrder(a[3], b[3]) ||
          codeUnitOrder(a[1], b[1]) ||
          codeUnitOrder(a[2], b[2]),
      )
    : rows;
  return [
    "# Inventory",
    "",
    "Synthetic.",
    "",
    "| Path | Kind | Symbols | Owner | Removal predicate | Note |",
    "| --- | --- | --- | --- | --- | --- |",
    ...ordered.map((r) => `| ${r.join(" | ")} |`),
    "",
  ].join("\n");
}

/** A fresh synthetic tree; `edit` changes its files before the facts are read. */
function tree(edit: (root: string) => void = () => {}): { root: string; facts: TreeFacts } {
  const root = mkTemp("o2b-inventory-");
  for (const [path, text] of Object.entries(FILES)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  edit(root);
  return { root, facts: treeFacts(root) };
}

const write = (root: string, path: string, text: string): void => {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};

const problemsOf = (text: string, facts: TreeFacts): string[] =>
  checkInventory(parseInventory(text), facts);

const replaced = (index: number, row: Row): Row[] => ROWS.map((r, i) => (i === index ? row : r));

/** `ROWS` with one cell of one row changed. */
function withCell(index: number, column: number, value: string): Row[] {
  const row: [string, string, string, string, string, string] = [...ROWS[index]!];
  row[column] = value;
  return replaced(index, row);
}

describe("the check on synthetic copies", () => {
  let base: { root: string; facts: TreeFacts };
  beforeAll(() => {
    base = tree();
  });

  test("a complete inventory passes, the excluded files and the forwarder stay apart", () => {
    expect(base.facts.feeds.claimed).toEqual([
      "src/core/flat-one.ts",
      "src/core/state/state.ts",
      "src/core/store/gamma.ts",
      "src/core/store/mixed.ts",
      "src/core/store/whole.ts",
    ]);
    expect(base.facts.feeds.forwarders).toEqual(["src/core/store/old.ts"]);
    expect(base.facts.exports.get("src/core/store/mixed.ts")).toEqual(["Beta", "alpha", "gamma"]);
    expect(problemsOf(documentOf(ROWS), base.facts)).toEqual([]);
  });

  test("CRLF line endings and a byte order mark change nothing", () => {
    const text = `${BYTE_ORDER_MARK}${documentOf(ROWS).replace(/\n/g, "\r\n")}`;
    expect(problemsOf(text, base.facts)).toEqual([]);
  });

  test("a changed header is a schema problem", () => {
    const text = documentOf(ROWS).replace("| Symbols |", "| Names |");
    expect(problemsOf(text, base.facts)).toContain("schema the header stands 0 times");
  });

  test("a second table is a schema problem", () => {
    const text = `${documentOf(ROWS)}\n| A | B |\n| --- | --- |\n`;
    expect(problemsOf(text, base.facts)).toContainEqual(
      expect.stringMatching(/^schema line \d+ is a table line outside the inventory$/),
    );
  });

  test("a blank cell is refused", () => {
    const text = documentOf(ROWS).replace("| A whole file |", "|   |");
    expect(problemsOf(text, base.facts)).toContainEqual(
      expect.stringMatching(/^blank-cell line \d+ cell 6$/),
    );
  });

  test("markup in a cell is refused", () => {
    const text = documentOf(ROWS).replace("| A whole file |", "| A `whole` file |");
    expect(problemsOf(text, base.facts)).toEqual([
      expect.stringMatching(/^markup line \d+ cell 6$/),
    ]);
  });

  test("a backslash in a path is refused", () => {
    const rows = replaced(5, [
      "src\\core\\store\\whole.ts",
      "compatibility",
      "*",
      "core/store-engine",
      "file-gone",
      "A whole file",
    ]);
    expect(problemsOf(documentOf(rows), base.facts)).toContainEqual(
      expect.stringMatching(/^markup line \d+ cell 1$/),
    );
  });

  test("an unknown kind is refused", () => {
    const rows = withCell(5, 1, "compat");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      expect.stringMatching(/^unknown-kind line \d+ compat$/),
    ]);
  });

  test("an owner the catalogue does not name is refused", () => {
    const rows = replaced(2, [
      "src/core/store/gamma.ts",
      "domain",
      "*",
      "core/nothing",
      "unit-declared:core/nothing",
      "A rule value",
    ]);
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "unknown-owner src/core/store/gamma.ts core/nothing",
    ]);
  });

  test("an unrecognised predicate is refused", () => {
    const rows = withCell(5, 4, "path-gone");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "unknown-predicate src/core/store/whole.ts path-gone",
    ]);
  });

  test("a declaration predicate must name the row's owner", () => {
    const rows = withCell(2, 4, "unit-declared:core/board");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "predicate-owner-mismatch src/core/store/gamma.ts unit-declared:core/board",
    ]);
  });

  test("rows out of order are refused", () => {
    const rows = [ROWS[1]!, ROWS[0]!, ...ROWS.slice(2)];
    expect(problemsOf(documentOf(rows, false), base.facts)).toEqual([
      expect.stringMatching(/^unsorted line \d+$/),
    ]);
  });

  test("symbols out of order are refused", () => {
    const rows = withCell(4, 2, "gamma, alpha");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      expect.stringMatching(/^symbols-unsorted line \d+$/),
    ]);
  });

  test("a symbol claimed by two rows is refused", () => {
    const rows = withCell(3, 2, "Beta, alpha");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "duplicate-claim src/core/store/mixed.ts alpha",
    ]);
  });

  test("a wildcard on a mixed file is refused", () => {
    const rows = withCell(3, 2, "*");
    expect(problemsOf(documentOf(rows), base.facts)).toContain(
      "wildcard-on-mixed src/core/store/mixed.ts",
    );
  });

  test("a whole file listed by name is refused", () => {
    const rows = withCell(5, 2, "WHOLE_VALUE, wholeFn");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "whole-file-needs-wildcard src/core/store/whole.ts",
    ]);
  });

  test("a mixed row with another predicate is refused", () => {
    const rows = withCell(3, 4, "unit-declared:core/board");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      expect.stringMatching(/^mixed-needs-symbols-gone src\/core\/store\/mixed\.ts line \d+$/),
    ]);
  });

  test("two rows of one file with the same owner and kind are refused", () => {
    const rows = replaced(4, [
      "src/core/store/mixed.ts",
      "domain",
      "alpha, gamma",
      "core/board",
      "symbols-gone",
      "x",
    ]);
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "split-row src/core/store/mixed.ts core/board domain",
    ]);
  });

  test("a whole file with a symbol predicate is refused", () => {
    const rows = withCell(5, 4, "symbols-gone");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "whole-file-predicate src/core/store/whole.ts",
    ]);
  });

  test("a whole file of an undeclared owner cannot wait for its path to go", () => {
    const rows = withCell(2, 4, "file-gone");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "premature-file-gone src/core/store/gamma.ts core/rules",
    ]);
  });

  test("a new file in the feeds is reported as unclaimed", () => {
    const copy = tree((root) => write(root, "src/core/store/fresh.ts", "export const f = 1;\n"));
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "unclaimed-file src/core/store/fresh.ts",
    ]);
  });

  test("a new export of a mixed file is reported as uncovered", () => {
    const copy = tree((root) =>
      write(
        root,
        "src/core/store/mixed.ts",
        `${FILES["src/core/store/mixed.ts"]}export const delta = 4;\n`,
      ),
    );
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "uncovered-export src/core/store/mixed.ts delta",
    ]);
  });

  test("a row for a file another row claims first is stale", () => {
    const rows = [
      ...ROWS,
      ["src/core/flat-text.ts", "portable", "*", "core/text", "file-gone", "x"] satisfies Row,
    ];
    expect(problemsOf(documentOf(rows), base.facts)).toEqual(["stale-path src/core/flat-text.ts"]);
  });

  test("a row for the forwarder is stale", () => {
    const rows = [
      ...ROWS,
      [
        "src/core/store/old.ts",
        "compatibility",
        "*",
        "core/store-engine",
        "file-gone",
        "x",
      ] satisfies Row,
    ];
    expect(problemsOf(documentOf(rows), base.facts)).toEqual(["stale-path src/core/store/old.ts"]);
  });

  test("a wrong-case path matches nothing and leaves the file unclaimed", () => {
    const rows = withCell(5, 0, "src/core/store/Whole.ts");
    expect(problemsOf(documentOf(rows), base.facts)).toEqual([
      "expired-file-gone src/core/store/Whole.ts",
      "unclaimed-file src/core/store/whole.ts",
    ]);
  });

  test("file-gone expires when the path disappears", () => {
    const copy = tree((root) => rmSync(join(root, "src", "core", "store", "whole.ts")));
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "expired-file-gone src/core/store/whole.ts",
    ]);
  });

  test("symbols-gone expires when one named export leaves a surviving file", () => {
    const copy = tree((root) =>
      write(
        root,
        "src/core/store/mixed.ts",
        FILES["src/core/store/mixed.ts"]!.replace("export type Beta = string;\n", ""),
      ),
    );
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "expired-symbol src/core/store/mixed.ts Beta",
    ]);
  });

  test("unit-declared expires when its owner is declared at that unit", () => {
    const copy = tree((root) => write(root, "src/core/rules/module.json", DECLARATION("domain")));
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "expired-declaration src/core/store/gamma.ts core/rules",
    ]);
  });

  test("an unreadable declaration declares nothing", () => {
    const copy = tree((root) => write(root, "src/core/rules/module.json", "{ not json"));
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([]);
  });

  test("a forwarder with another line is an ordinary file of the feeds", () => {
    const copy = tree((root) =>
      write(
        root,
        "src/core/store/old.ts",
        `${FILES["src/core/store/old.ts"]}export const extra = 1;\n`,
      ),
    );
    expect(copy.facts.feeds.forwarders).toEqual([]);
    expect(problemsOf(documentOf(ROWS), copy.facts)).toEqual([
      "unclaimed-file src/core/store/old.ts",
    ]);
  });

  test("an import of a forwarder is found", () => {
    expect(incomingImports(base.root, base.facts.feeds.forwarders)).toEqual([]);
    const copy = tree((root) =>
      write(
        root,
        "src/core/other/user.ts",
        'import { WHOLE_VALUE } from "../store/old.ts";\nexport const u = WHOLE_VALUE;\n',
      ),
    );
    expect(incomingImports(copy.root, copy.facts.feeds.forwarders)).toEqual([
      "src/core/other/user.ts -> src/core/store/old.ts",
    ]);
  });

  test("import text in a comment or a string is no import", () => {
    const copy = tree((root) =>
      write(
        root,
        "src/core/other/user.ts",
        [
          '// import "../store/old.ts";',
          '/* export * from "../store/old.ts"; */',
          "export const s = 'import { WHOLE_VALUE } from \"../store/old.ts\"';",
          "",
        ].join("\n"),
      ),
    );
    expect(incomingImports(copy.root, copy.facts.feeds.forwarders)).toEqual([]);
  });

  test("the rows a tree still needs are printed for a refresh", () => {
    const copy = tree((root) => {
      write(root, "src/core/store/fresh.ts", "export const f = 1;\n");
      write(
        root,
        "src/core/store/mixed.ts",
        `${FILES["src/core/store/mixed.ts"]}export const delta = 4;\n`,
      );
    });
    expect(missingRows(parseInventory(documentOf(ROWS)), copy.facts)).toEqual([
      "| src/core/store/fresh.ts | portable | * | core/store-engine | file-gone | <remaining subject> |",
      "| src/core/store/mixed.ts | <kind> | delta | <owner> | symbols-gone | <remaining subject> |",
    ]);
  });
});
