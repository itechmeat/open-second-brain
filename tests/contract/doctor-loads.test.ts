/**
 * The load shape of the doctor door: its static closure is the door and the
 * opener; the opener has no static value import; each group method imports
 * exactly the files pinned for it, by literal relative imports, so opening
 * the handle resolves no file. How many files of this module each group holds
 * in its closure is pinned too: a caller that needs the semantic report, the
 * remediation, the exits or the alias verdicts never loads the pass.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import { DOCTOR_GROUPS } from "../helpers/doctor-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/brain/doctor/index.ts";
const OPENER = "src/core/brain/doctor/open.ts";
const facts = openerFacts(join(REPO, OPENER));
const groups = Object.keys(DOCTOR_GROUPS).toSorted();
const HOME = join(REPO, "src", "core", "brain", "doctor");

/** How many files of this module each group holds in its static closure. */
const CLOSURE_SIZES: Readonly<Record<string, number>> = {
  aliasVerdicts: 6,
  exits: 2,
  pass: 66,
  remediation: 1,
  repair: 67,
  semantic: 7,
};

/** The files of this module `group` loads when its method runs, by their path in the module. */
function closureOf(group: string): string[] {
  const seen = new Set<string>();
  const visit = (path: string): void => {
    if (!path.startsWith(HOME) || seen.has(path)) return;
    seen.add(path);
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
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
  for (const file of Object.keys(DOCTOR_GROUPS[group]!)) visit(resolve(HOME, file));
  return [...seen].map((path) => path.slice(HOME.length + 1).replaceAll("\\", "/")).toSorted();
}

describe("the load shape of the doctor door", () => {
  test("the door loads itself and the opener, and nothing holds it statically", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const holders = [...measured.measurement.loads].filter(([, load]) =>
      [...load.files].includes(DOOR),
    );
    expect(holders.map(([point]) => point)).toEqual([DOOR]);
    expect([...holders[0]![1].files].toSorted()).toEqual([DOOR, OPENER]);
  });

  test("the opener has no static value import, and each group imports exactly its files", () => {
    expect(facts.staticValueImports).toEqual([]);
    expect(facts.importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(facts.methods.toSorted()).toEqual([...groups, "groups"].toSorted());
    expect([...facts.importsByMethod.keys()].toSorted()).toEqual(groups);
    for (const [group, specifiers] of facts.importsByMethod) {
      expect([group, specifiers.toSorted()]).toEqual([
        group,
        Object.keys(DOCTOR_GROUPS[group]!).toSorted(),
      ]);
      expect(specifiers.filter((s) => !s.startsWith("./") || s.includes(".."))).toEqual([]);
    }
  });

  test("a group holds only the files of the module its members need", () => {
    const closures = new Map(groups.map((group) => [group, closureOf(group)]));
    expect(Object.fromEntries([...closures].map(([g, files]) => [g, files.length]))).toEqual(
      CLOSURE_SIZES,
    );
    for (const group of ["aliasVerdicts", "exits", "remediation", "semantic"]) {
      const heavy = closures
        .get(group)!
        .filter((file) => /^(?:run|repair|store-side-pass|installation-checks)\.ts$/u.test(file));
      expect([group, heavy]).toEqual([group, []]);
    }
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openDoctor() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual([...groups, "groups"].toSorted());
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
