/**
 * The board's one vocabulary (task-board WP1, task 1.1; spec board-cards
 * "Columns and history states come from one vocabulary").
 *
 * The columns, the history states and the close reasons are fixed lists
 * in `src/core/board/constants.ts`, and the English column labels come
 * from `columnLabel`. The census below reads every board source file that
 * exists and finds no whole string literal equal to a column, a history
 * state or a column label outside the constants module, so a surface can
 * only take these names from the one vocabulary.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript-api";

import {
  BOARD_COLUMNS,
  BOARD_HISTORY_STATES,
  CLOSE_REASONS,
  columnLabel,
} from "../../../src/core/board/constants.ts";
import * as board from "../../../src/core/board/constants.ts";
import * as paths from "../../../src/core/paths/index.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const CONSTANTS = "src/core/board/constants.ts";

describe("board vocabulary", () => {
  test("each page name the board keeps is the name of the paths door", () => {
    const names = Object.keys(board).filter((name) => name.startsWith("VIEW_") && name in paths);
    expect(names.length).toBe(6);
    const values = (module: Readonly<Record<string, unknown>>) =>
      names.map((name) => [name, module[name]]);
    expect(values(board)).toEqual(values(paths));
  });

  test("the five columns in board order", () => {
    expect([...BOARD_COLUMNS]).toEqual(["inbox", "todo", "doing", "waiting", "done"]);
  });

  test("the history states", () => {
    expect([...BOARD_HISTORY_STATES]).toEqual([
      "deferred",
      "cancelled",
      "dismissed",
      "superseded",
      "merged",
      "expired",
    ]);
  });

  test("the close reasons", () => {
    expect([...CLOSE_REASONS]).toEqual(["done", "cancelled", "dismissed", "superseded", "merged"]);
  });

  test("no history state is a column", () => {
    for (const state of BOARD_HISTORY_STATES) {
      expect((BOARD_COLUMNS as ReadonlyArray<string>).includes(state)).toBe(false);
    }
  });

  test("the column labels are English", () => {
    expect(BOARD_COLUMNS.map((column) => columnLabel(column))).toEqual([
      "Inbox",
      "To do",
      "Doing",
      "Waiting",
      "Done",
    ]);
  });
});

/**
 * Whole literals that are equal to a label for another reason, by file
 * (repository-relative, POSIX form) and literal, each with its reason. A
 * later package adds an entry here visibly; the rule itself never widens.
 */
const EXCEPTIONS: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map([
  [
    "src/core/board/projection-rows.ts",
    new Map([
      ["waiting", "the topic status `waiting`, which puts a milestone in Waiting (design D4)"],
    ]),
  ],
  [
    "src/core/board/route-completion.ts",
    new Map([["done", "the answer `done` of `completeItem` (design D26), not the column"]]),
  ],
  [
    "src/core/view/board-family.ts",
    new Map([
      [
        "deferred",
        "the view pass's page report status `deferred` (`render.ts`), not the history state",
      ],
    ]),
  ],
]);

/** Every label the census looks for: column ids, history states and English column labels. */
function labels(): ReadonlySet<string> {
  return new Set<string>([
    ...BOARD_COLUMNS,
    ...BOARD_HISTORY_STATES,
    ...CLOSE_REASONS,
    ...BOARD_COLUMNS.map((column) => columnLabel(column)),
  ]);
}

/** Every whole string literal of a source text (module specifiers included). */
function stringLiterals(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function tsFilesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFilesUnder(path));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** The scanned set: the board modules and the board surfaces that exist. */
function scannedFiles(): string[] {
  const viewDir = join(ROOT, "src", "core", "view");
  const viewBoard = existsSync(viewDir)
    ? readdirSync(viewDir)
        .filter((name) => name.startsWith("board-") && name.endsWith(".ts"))
        .map((name) => join(viewDir, name))
    : [];
  const singles = [
    join(ROOT, "src", "mcp", "brain", "board-tools.ts"),
    join(ROOT, "src", "cli", "brain", "verbs", "board.ts"),
  ].filter((path) => existsSync(path));
  return [...tsFilesUnder(join(ROOT, "src", "core", "board")), ...viewBoard, ...singles]
    .map((path) => relative(ROOT, path).split(sep).join("/"))
    .filter((rel) => rel !== CONSTANTS)
    .toSorted();
}

describe("vocabulary census", () => {
  test("the scanner sees whole literals and only whole literals", () => {
    const found = stringLiterals(
      "probe.ts",
      'const a = "todo"; const b = `Done`; const c = "Brain/inbox"; type T = "waiting";',
    );
    const hits = found.filter((literal) => labels().has(literal));
    expect(hits).toEqual(["todo", "Done", "waiting"]);
  });

  test("the constants module itself holds every label", () => {
    const text = readFileSync(join(ROOT, CONSTANTS), "utf8");
    const found = new Set(stringLiterals(CONSTANTS, text));
    for (const label of labels()) expect(found.has(label)).toBe(true);
  });

  test("no board source outside the constants module holds a label as a whole literal", () => {
    const files = scannedFiles();
    const offences: string[] = [];
    for (const rel of files) {
      const allowed = EXCEPTIONS.get(rel) ?? new Map<string, string>();
      const text = readFileSync(join(ROOT, rel), "utf8");
      for (const literal of stringLiterals(rel, text)) {
        if (labels().has(literal) && !allowed.has(literal)) offences.push(`${rel}: "${literal}"`);
      }
    }
    expect(offences).toEqual([]);
  });

  test("every exception names a scanned file, a label and a reason", () => {
    const files = new Set(scannedFiles());
    for (const [rel, entries] of EXCEPTIONS) {
      expect(files.has(rel)).toBe(true);
      for (const [literal, reason] of entries) {
        expect(labels().has(literal)).toBe(true);
        expect(reason.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
