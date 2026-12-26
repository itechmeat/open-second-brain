/**
 * The seams of the task board: no file of it resolves a configuration, a
 * store or a device, reads process state, starts a program, or imports a
 * value of the daily pass; and the one collection it keeps in the process
 * is the memory of work items whose log cannot be reached. Its declared
 * direction has no inner, shim, host or later file.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript-api";

import { moduleListing } from "../../scripts/boundaries/measure-module.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const BOARD = join(REPO, "src", "core", "board");
const FILES: ReadonlyArray<readonly [string, ts.SourceFile]> = readdirSync(BOARD)
  .filter((name) => name.endsWith(".ts"))
  .toSorted()
  .map((name) => {
    const text = readFileSync(join(BOARD, name), "utf8");
    return [name, ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)] as const;
  });

/** Names that resolve what a caller passes, whichever module declares them. */
const RESOLVERS: ReadonlySet<string> = new Set([
  "configuredStore",
  "defaultConfigPath",
  "discoverConfig",
  "homedir",
  "inspectStore",
  "resolveAgentName",
  "resolveConfiguredStoreRoot",
  "resolveDeviceId",
  "resolveSessionRootsFor",
]);

/** The files of the machine and of the process, never imported by the board. */
const HOST = /^src\/core\/(config\.ts|runtime\/|install\/|brain\/sessions\/|brain\/git\/)/u;

interface Edge {
  readonly file: string;
  readonly target: string;
  readonly names: ReadonlyArray<string>;
  readonly value: boolean;
}

/** Each static import and re-export of the board, its target relative to the repository. */
function edges(): Edge[] {
  const found: Edge[] = [];
  for (const [file, source] of FILES) {
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      if (statement.moduleSpecifier === undefined) continue;
      const specifier = (statement.moduleSpecifier as ts.StringLiteral).text;
      const clause = ts.isImportDeclaration(statement)
        ? statement.importClause?.namedBindings
        : statement.exportClause;
      const elements =
        clause !== undefined && (ts.isNamedImports(clause) || ts.isNamedExports(clause))
          ? [...clause.elements]
          : [];
      const typeOnly = ts.isImportDeclaration(statement)
        ? statement.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
        : statement.isTypeOnly;
      found.push({
        file,
        target: specifier.startsWith(".")
          ? relative(REPO, resolve(dirname(join(BOARD, file)), specifier)).replaceAll("\\", "/")
          : specifier,
        names: elements.map((element) => (element.propertyName ?? element.name).text),
        value: !typeOnly && (elements.length === 0 || elements.some((e) => !e.isTypeOnly)),
      });
    }
  }
  return found;
}

describe("the seams of the task board", () => {
  const all = edges();

  test("it imports no resolver of a configuration, a store or a device, and no host file", () => {
    expect(all.length).toBeGreaterThan(200);
    const found = all.filter(
      ({ target, names }) => HOST.test(target) || names.some((name) => RESOLVERS.has(name)),
    );
    expect(found).toEqual([]);
  });

  test("it reads no environment, home folder or current folder, and starts no program", () => {
    const found: string[] = [];
    for (const { file, target } of all)
      if (/^(node:)?(os|child_process|process|worker_threads)$/u.test(target))
        found.push(`${file} imports ${target}`);
    for (const [file, source] of FILES) {
      const visit = (node: ts.Node): void => {
        if (
          (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "process" &&
          node.getText(source) !== "process.platform"
        )
          found.push(`${file} reads ${node.getText(source)}`);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(found).toEqual([]);
  });

  test("it imports the daily pass by type, through its door, and no value of it", () => {
    const dream = all.filter(({ target }) => target.startsWith("src/core/dream/"));
    expect(dream.length).toBeGreaterThan(5);
    expect(
      dream.filter(({ target, value }) => value || target !== "src/core/dream/index.ts"),
    ).toEqual([]);
  });

  test("the only state of the process is the memory of unreachable work items, by store", () => {
    const found: string[] = [];
    for (const [file, source] of FILES) {
      for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const { flags, declarations } = statement.declarationList;
        for (const declaration of declarations) {
          const name = declaration.name.getText(source);
          if ((flags & ts.NodeFlags.Const) === 0) found.push(`${file} let ${name}`);
          const made = declaration.initializer;
          if (made === undefined || !ts.isNewExpression(made)) continue;
          const type = declaration.type?.getText(source) ?? "";
          const kind = made.expression.getText(source);
          if (/^(Weak)?(Map|Set)$/u.test(kind) && !type.startsWith("Readonly"))
            found.push(`${file} ${kind} ${name}`);
        }
      }
    }
    expect(found).toEqual(["board-candidates-operation.ts Map unreachedItems"]);
  });

  test("the declared direction names no inner, shim, host or later file", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const result = moduleListing(measured.measurement.inputs, "core/board");
    if (!("listing" in result)) throw new Error("core/board has no listing");
    expect(result.listing.markers).toEqual([]);
  });
});
