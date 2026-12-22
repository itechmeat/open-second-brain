/**
 * The public surface of the door of `core/board`: the opener `openBoard`,
 * the constants tables read while they load, and types. Every operation is
 * a member of exactly one group of the handle, the identical binding its
 * file declares; `tests/helpers/board-groups.ts` holds the lists. The
 * files behind the door are pinned, and so is each importer that still
 * names a value of a file behind it.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

import { openBoard } from "../../src/core/board/index.ts";
import {
  BOARD_DOOR_CONSTANTS,
  BOARD_DOOR_TYPES,
  BOARD_GROUP_MEMBERS,
} from "../helpers/board-groups.ts";

const REPO = resolve(import.meta.dir, "..", "..");
const BOARD = join(REPO, "src", "core", "board");
const DOOR = join(BOARD, "index.ts");

/** The types the opener adds to the door. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "BoardGroupName",
  "BoardGroups",
  "BoardGroupsOf",
  "BoardHandle",
  ...Object.keys(BOARD_GROUP_MEMBERS).map((g) => `Board${g[0]!.toUpperCase()}${g.slice(1)}Group`),
];

/**
 * The importers that name a value of a file behind the door. The hooks,
 * the commands and the tool that run a pass, and the lane leave this list
 * when they move; the others read in one synchronous call for a module
 * that has no door of its own, or have no room for the door in their load.
 */
const RECORDED_EDGES: Readonly<Record<string, string[]>> = {
  "hooks/active-inject.ts": ["session-block.ts"],
  "hooks/lib/agent-context-blocks.ts": ["constants.ts", "project-resolver.ts", "session-block.ts"],
  "hooks/lib/board-receipt.ts": ["constants.ts"],
  "hooks/lib/board-session.ts": ["quiet-notice-day.ts"],
  "src/cli/brain/verbs/dream.ts": ["dream-operations.ts", "dream-reads.ts"],
  "src/cli/brain/verbs/note.ts": ["dream-operations.ts"],
  "src/cli/dream/queue.ts": ["dream-operations.ts"],
  "src/cli/dream/run.ts": ["dream-operations.ts", "dream-reads.ts"],
  "src/cli/dream/status.ts": ["dream-operations.ts"],
  "src/cli/store-partition.ts": ["departure.ts"],
  "src/cli/topic.ts": ["dream-operations.ts"],
  "src/core/brain/doctor/board-check.ts": ["capture-health.ts"],
  "src/core/brain/doctor/dream-queue-check.ts": ["dream-operations.ts"],
  "src/core/brain/session-lifecycle.ts": ["read.ts", "session-paths.ts"],
  "src/core/brain/sessions/discover.ts": ["machine-settings.ts"],
  "src/core/brain/temporal/morning-brief.ts": ["dream-step.ts", "read.ts"],
  "src/core/brain/temporal/today-dashboard.ts": [
    "constants.ts",
    "projection.ts",
    "read.ts",
    "triggers.ts",
  ],
  "src/core/brain/temporal/weekly-brief.ts": ["constants.ts", "fold.ts", "read.ts"],
  "src/core/delivery/digest-brief.ts": [
    "dream-step.ts",
    "quiet-notice-day.ts",
    "read.ts",
    "session-block.ts",
  ],
  "src/core/delivery/digest.ts": ["dream-operations.ts", "dream-step.ts"],
  "src/core/pages/html-state.ts": ["board-pages.ts", "constants.ts", "read.ts", "show-answer.ts"],
  "src/core/pages/opener.ts": ["machine-settings.ts"],
  "src/core/pages/render-html.ts": ["constants.ts", "render-text.ts"],
  "src/core/pulse/rename.ts": ["intake.ts", "machine-settings.ts", "provenance.ts"],
  "src/core/upkeep/maintenance/dream-pass-steps.ts": ["dream-step.ts"],
  "src/core/upkeep/maintenance/lane-tasks.ts": ["dream-operations.ts", "dream-reads.ts"],
  "src/core/view/board-base.ts": ["constants.ts"],
  "src/core/view/board-family.ts": ["projection.ts"],
  "src/core/view/board-names.ts": ["board-names.ts"],
  "src/core/view/board-notes.ts": ["projection-rows.ts"],
  "src/core/view/board-page.ts": ["constants.ts", "projection-rows.ts"],
  "src/core/view/constants.ts": ["constants.ts"],
  "src/core/view/i18n.ts": ["constants.ts"],
  "src/mcp/brain/dream-tools.ts": ["dream-operations.ts", "dream-reads.ts"],
  "src/mcp/brain/evidence-tools.ts": ["dream-operations.ts"],
  "src/mcp/brain/topic-tools.ts": ["dream-operations.ts"],
  "src/mcp/dream-executor.ts": ["dream-operations.ts"],
  "src/mcp/resources-topic-readers.ts": ["dream-operations.ts"],
};

/** Each import or re-export of a file that keeps a value, as the file it names. */
function valueImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const found: string[] = [];
  const add = (specifier: ts.Node | undefined): void => {
    if (specifier !== undefined && ts.isStringLiteral(specifier) && specifier.text.startsWith("."))
      found.push(resolve(dirname(file), specifier.text));
  };
  const namesValue = (elements: ReadonlyArray<{ readonly isTypeOnly: boolean }>): boolean =>
    elements.length === 0 || elements.some((element) => !element.isTypeOnly);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly =
        clause?.phaseModifier === ts.SyntaxKind.TypeKeyword ||
        (bindings !== undefined &&
          ts.isNamedImports(bindings) &&
          clause?.name === undefined &&
          !namesValue(bindings.elements));
      if (!typeOnly) add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      const typeOnly =
        node.isTypeOnly ||
        (clause !== undefined && ts.isNamedExports(clause) && !namesValue(clause.elements));
      if (!typeOnly) add(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const slashed = (path: string): string => relative(REPO, path).replaceAll("\\", "/");
const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

describe("the door of core/board", () => {
  test("it exports exactly its opener, its constants and whole-statement types", async () => {
    const source = ts.createSourceFile(DOOR, readFileSync(DOOR, "utf8"), ts.ScriptTarget.Latest);
    const types = new Map<string, string>();
    for (const statement of source.statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause) ||
        !ts.isStringLiteral(statement.moduleSpecifier!)
      )
        throw new Error("a door holds only named re-exports");
      for (const element of statement.exportClause.elements) {
        expect([element.name.text, element.isTypeOnly]).toEqual([element.name.text, false]);
        if (statement.isTypeOnly) types.set(element.name.text, statement.moduleSpecifier.text);
      }
    }
    const expected = new Map(OPENER_TYPES.map((name) => [name, "./open.ts"]));
    for (const [file, names] of Object.entries(BOARD_DOOR_TYPES))
      for (const name of names) expected.set(name, file);
    expect(sorted([...types].map(String))).toEqual(sorted([...expected].map(String)));

    const loaded = (await import(DOOR)) as Record<string, unknown>;
    expect(sorted(Object.keys(loaded))).toEqual(sorted(["openBoard", ...BOARD_DOOR_CONSTANTS]));
    const constants = (await import(join(BOARD, "constants.ts"))) as Record<string, unknown>;
    for (const name of BOARD_DOOR_CONSTANTS)
      expect([name, loaded[name] === constants[name]]).toEqual([name, true]);
  });

  test("each group holds exactly its members, each the value its file declares", async () => {
    const handle = openBoard() as unknown as Record<string, () => Promise<Record<string, unknown>>>;
    expect(sorted(Object.keys(handle))).toEqual(
      sorted([...Object.keys(BOARD_GROUP_MEMBERS), "groups"]),
    );
    const seen: string[] = [];
    const loaded = await Promise.all(
      Object.entries(BOARD_GROUP_MEMBERS).map(async ([group, files]) => ({
        group,
        members: await handle[group]!(),
        declared: await Promise.all(
          Object.entries(files).map(async ([file, names]) => ({
            names,
            module: (await import(join(BOARD, file))) as Record<string, unknown>,
          })),
        ),
      })),
    );
    for (const { group, members, declared } of loaded) {
      const names = declared.flatMap((d) => d.names);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(names)]);
      for (const { names: own, module } of declared)
        for (const name of own)
          expect([group, name, name in module && members[name] === module[name]]).toEqual([
            group,
            name,
            true,
          ]);
      seen.push(...names);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(new Set(seen).size).toBe(seen.length);
    expect(await openBoard().groups("actions", "project")).toEqual({
      ...(await openBoard().actions()),
      ...(await openBoard().project()),
    });
  });

  test("the door loads itself, its opener and its constants", () => {
    const closure = new Set<string>();
    const walk = (file: string): void => {
      if (closure.has(file)) return;
      closure.add(file);
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
      const literals = new Set<string>();
      for (const statement of source.statements)
        if (
          (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
          statement.moduleSpecifier !== undefined &&
          ts.isStringLiteral(statement.moduleSpecifier)
        )
          literals.add(resolve(dirname(file), statement.moduleSpecifier.text));
      for (const target of valueImports(file)) if (literals.has(target)) walk(target);
    };
    walk(DOOR);
    expect(sorted([...closure].map(slashed))).toEqual([
      "src/core/board/constants.ts",
      "src/core/board/index.ts",
      "src/core/board/open.ts",
    ]);
  });

  test("the importers that name a value behind the door are the recorded ones", () => {
    const found: Record<string, string[]> = {};
    for (const root of ["src", "hooks"]) {
      for (const entry of readdirSync(join(REPO, root), { recursive: true, encoding: "utf8" })) {
        const file = join(REPO, root, entry);
        if (!file.endsWith(".ts") || dirname(file) === BOARD) continue;
        const behind = new Set(
          valueImports(file).filter((target) => dirname(target) === BOARD && target !== DOOR),
        );
        if (behind.size > 0)
          found[slashed(file)] = sorted([...behind].map((target) => basename(target)));
      }
    }
    expect(found).toEqual(RECORDED_EDGES);
  });
});
