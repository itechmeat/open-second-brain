/**
 * The load shape of the store migration door: its static closure is the door
 * and the opener; the opener has no static value import; each group method
 * imports exactly the files pinned for it, by literal relative imports, so
 * opening the handle resolves no file. No other file of the module loads
 * anything while it runs: an operation that has begun meets no file for the
 * first time, so an install that is replaced under it cannot take one away.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import { STORE_MIGRATION_GROUPS } from "../helpers/store-migration-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/store-migration/index.ts";
const OPENER = "src/core/store-migration/open.ts";
const HOME = join(REPO, "src", "core", "store-migration");
const facts = openerFacts(join(REPO, OPENER));
const groups = Object.keys(STORE_MIGRATION_GROUPS).toSorted();

/** How many files of this module each group holds in its static closure. */
const CLOSURE_SIZES: Readonly<Record<string, number>> = {
  gate: 1,
  plan: 17,
  relocation: 12,
  removal: 32,
  removalWorker: 44,
  report: 13,
  rollback: 35,
  run: 39,
  state: 3,
  transition: 22,
  update: 44,
  worker: 43,
  diagnostics: 20,
  sizes: 1,
  laneRepair: 2,
  marker: 8,
  workerLog: 1,
  start: 13,
  upgradeRecord: 1,
};

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
}

/** The files of this module `group` loads when its method runs, by their path in the module. */
function closureOf(group: string): string[] {
  const seen = new Set<string>();
  const visit = (path: string): void => {
    if (!path.startsWith(HOME) || seen.has(path)) return;
    seen.add(path);
    for (const statement of parse(path).statements) {
      const typeOnly =
        (ts.isImportDeclaration(statement) &&
          statement.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) ||
        (ts.isExportDeclaration(statement) && statement.isTypeOnly);
      const specifier =
        ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
          ? statement.moduleSpecifier
          : undefined;
      if (typeOnly || specifier === undefined || !ts.isStringLiteral(specifier)) continue;
      if (specifier.text.startsWith(".")) visit(resolve(dirname(path), specifier.text));
    }
  };
  for (const file of Object.keys(STORE_MIGRATION_GROUPS[group]!)) visit(resolve(HOME, file));
  return [...seen].map((path) => path.slice(HOME.length + 1).replaceAll("\\", "/")).toSorted();
}

/** Whether `path` loads a file while it runs: `import(...)` or `require(...)`. */
function loadsAtRun(path: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        /(^|\.)(require|createRequire)$/.test(node.expression.getText(source)))
    ) {
      found = true;
    }
    ts.forEachChild(node, visit);
  };
  const source = parse(path);
  visit(source);
  return found;
}

describe("the load shape of the store migration door", () => {
  test("the door loads itself and the opener, and nothing holds it statically", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const load = measured.measurement.loads.get(DOOR);
    expect(load === undefined ? null : [...load.files].toSorted()).toEqual([DOOR, OPENER]);
  });

  test("the opener has no static value import, and each group imports exactly its files", () => {
    expect(facts.staticValueImports).toEqual([]);
    expect(facts.importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(facts.methods.toSorted()).toEqual([...groups, "groups"].toSorted());
    expect([...facts.importsByMethod.keys()].toSorted()).toEqual(groups);
    for (const [group, specifiers] of facts.importsByMethod) {
      expect([group, specifiers.toSorted()]).toEqual([
        group,
        Object.keys(STORE_MIGRATION_GROUPS[group]!).toSorted(),
      ]);
      expect(specifiers.filter((s) => !s.startsWith("./") || s.includes(".."))).toEqual([]);
    }
  });

  test("no file of the module but the opener loads anything while it runs", () => {
    const files = [...new Bun.Glob("**/*.ts").scanSync(HOME)];
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => loadsAtRun(join(HOME, file)))).toEqual(["open.ts"]);
  });

  test("a group holds only the files of the module its members need", () => {
    const closures = new Map(groups.map((group) => [group, closureOf(group)]));
    expect(Object.fromEntries([...closures].map(([g, files]) => [g, files.length]))).toEqual(
      CLOSURE_SIZES,
    );
    // The way back and the removal load neither the import of a migration nor its plan.
    for (const group of ["rollback", "removal", "gate", "transition", "state", "relocation"]) {
      const heavy = closures
        .get(group)!
        .filter((file) => file === "migrate.ts" || file === "dry-run.ts");
      expect([group, heavy]).toEqual([group, []]);
    }
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openStoreMigration() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual([...groups, "groups"].toSorted());
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
