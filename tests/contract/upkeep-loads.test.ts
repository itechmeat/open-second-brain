/**
 * The load shape of the upkeep door: its static closure is the door and the
 * opener; the opener has no static value import; each group method imports
 * exactly the files pinned for it, by literal relative imports, so opening
 * the handle resolves no file. The files of this module each group reaches
 * from its own, without leaving the module, are pinned too, so a reader of one report never loads the lane,
 * and a remote read of a payload never loads the scan for its references.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import { UPKEEP_GROUPS } from "../helpers/upkeep-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/upkeep/index.ts";
const OPENER = "src/core/upkeep/open.ts";
const facts = openerFacts(join(REPO, OPENER));
const groups = Object.keys(UPKEEP_GROUPS).toSorted();
const HOME = join(REPO, "src", "core", "upkeep");

/** How many files of this module each group reaches without leaving the module. */
const CLOSURE_SIZES: Readonly<Record<string, number>> = {
  actions: 4,
  admission: 4,
  captureScope: 2,
  consolidate: 1,
  deadLetters: 1,
  deadWeight: 1,
  healthBaseline: 1,
  dreamSteps: 3,
  hygieneApply: 6,
  hygieneScan: 13,
  hygieneVerdicts: 1,
  lane: 13,
  laneState: 10,
  pageDuplicates: 1,
  pageLint: 3,
  payloadReach: 1,
  payloads: 3,
  sourceRemoval: 1,
  staleDependencies: 2,
  staleness: 1,
  storage: 3,
  storageSizes: 2,
  vitals: 1,
  watchdog: 1,
};

/** The files of this module `group` reaches through files of this module, by their path in it. */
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
  for (const file of Object.keys(UPKEEP_GROUPS[group]!)) visit(resolve(HOME, file));
  return [...seen].map((path) => path.slice(HOME.length + 1).replaceAll("\\", "/")).toSorted();
}

describe("the load shape of the upkeep door", () => {
  test("the door loads itself and the opener, and only the entries of the server hold it statically", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const holders = [...measured.measurement.loads].filter(([, load]) =>
      [...load.files].includes(DOOR),
    );
    expect(holders.map(([point]) => point).toSorted()).toEqual([
      DOOR,
      // The tools open a group on demand, so the entries of the server hold the two light files.
      "src/mcp/index.ts",
      "src/mcp/server.ts",
      "src/mcp/tools.ts",
    ]);
    expect([...measured.measurement.loads.get(DOOR)!.files].toSorted()).toEqual([DOOR, OPENER]);
  });

  test("the opener has no static value import, and each group imports exactly its files", () => {
    expect(facts.staticValueImports).toEqual([]);
    expect(facts.importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(facts.methods.toSorted()).toEqual([...groups, "groups"].toSorted());
    expect([...facts.importsByMethod.keys()].toSorted()).toEqual(groups);
    for (const [group, specifiers] of facts.importsByMethod) {
      expect([group, specifiers.toSorted()]).toEqual([
        group,
        Object.keys(UPKEEP_GROUPS[group]!).toSorted(),
      ]);
      expect(specifiers.filter((s) => !s.startsWith("./") || s.includes(".."))).toEqual([]);
    }
  });

  test("a group holds only the files of the module its members need", () => {
    const closures = new Map(groups.map((group) => [group, closureOf(group)]));
    expect(Object.fromEntries([...closures].map(([g, files]) => [g, files.length]))).toEqual(
      CLOSURE_SIZES,
    );
    // The reach of one payload is answered without the scan for its references.
    expect(closures.get("payloadReach")).toEqual(["payload-reach.ts"]);
    for (const group of [
      "storage",
      "storageSizes",
      "admission",
      "watchdog",
      "vitals",
      "actions",
      "payloads",
    ]) {
      const heavy = closures
        .get(group)!
        .filter((file) => file.startsWith("hygiene/") || file.startsWith("maintenance/lane"));
      expect([group, heavy]).toEqual([group, []]);
    }
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openUpkeep() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual([...groups, "groups"].toSorted());
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
