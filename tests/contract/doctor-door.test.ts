/**
 * The public surface of the door of `core/brain/doctor`: the door exports the
 * opener `openDoctor` and type names only, each type forwarded from the file
 * that declares it. Every operation is a member of exactly one group, the
 * identical binding its file declares. A shipped file outside the module
 * reaches it through the door alone.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript-api";

import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { DOCTOR_GROUPS, DOCTOR_TYPES } from "../helpers/doctor-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const ROOT = "src/core/brain/doctor/";
const DOOR = `${ROOT}index.ts`;
const MEMBER_COUNT = 11;
const sorted = (names: Iterable<string>): string[] => [...names].toSorted();
const members = Object.values(DOCTOR_GROUPS).flatMap((files) => Object.values(files).flat());
const openerTypes = [
  "DoctorGroupName",
  "DoctorGroups",
  "DoctorGroupsOf",
  "DoctorHandle",
  ...Object.keys(DOCTOR_GROUPS).map((g) => `Doctor${g[0]!.toUpperCase()}${g.slice(1)}Group`),
];

function sourceOf(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(REPO, path), "utf8"), ts.ScriptTarget.Latest);
}

/** The files of the module `path` names in an import, a re-export or an `import(...)`. */
function edgesOf(path: string): string[] {
  const found = new Set<string>();
  const add = (node: ts.Node | undefined): void => {
    if (node === undefined || !ts.isStringLiteral(node) || !node.text.startsWith(".")) return;
    const target = relative(REPO, resolve(REPO, dirname(path), node.text)).replaceAll("\\", "/");
    if (target.startsWith(ROOT)) found.add(target);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0]);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceOf(path));
  return [...found];
}

describe("the door of core/brain/doctor", () => {
  test("it exports exactly its opener and types, each from the file that declares it", async () => {
    const values: string[] = [];
    const types: Record<string, string[]> = {};
    for (const statement of sourceOf(DOOR).statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause) ||
        statement.moduleSpecifier === undefined ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        throw new Error("the door holds only named re-exports");
      }
      const names = statement.exportClause.elements.map((element) => element.name.text);
      if (statement.isTypeOnly) (types[statement.moduleSpecifier.text] ??= []).push(...names);
      else values.push(...names);
    }
    expect(values).toEqual(["openDoctor"]);
    const { "./open.ts": opener, ...others } = types;
    expect(sorted(opener!)).toEqual(sorted(openerTypes));
    const byFile = (table: Readonly<Record<string, ReadonlyArray<string>>>) =>
      sorted(Object.entries(table).flatMap(([file, names]) => names.map((n) => `${file} ${n}`)));
    expect(byFile(others)).toEqual(byFile(DOCTOR_TYPES));
    expect(Object.keys(await import(join(REPO, DOOR)))).toEqual(["openDoctor"]);
  });

  test("each group holds exactly its members, each the binding its file declares", async () => {
    expect([members.length, new Set(members).size]).toEqual([MEMBER_COUNT, MEMBER_COUNT]);
    const handle = openDoctor() as unknown as Record<
      string,
      () => Promise<Readonly<Record<string, unknown>>>
    >;
    await Promise.all(
      Object.entries(DOCTOR_GROUPS).map(async ([group, files]) => {
        const loaded = await handle[group]!();
        expect([group, sorted(Object.keys(loaded))]).toEqual([
          group,
          sorted(Object.values(files).flat()),
        ]);
        await Promise.all(
          Object.entries(files).map(async ([file, names]) => {
            const own = (await import(join(REPO, ROOT, file))) as Record<string, unknown>;
            for (const name of names) {
              expect([name, own[name] !== undefined && loaded[name] === own[name]]).toEqual([
                name,
                true,
              ]);
            }
          }),
        );
      }),
    );
    const [merged, pass, exits] = await Promise.all([
      openDoctor().groups("pass", "exits"),
      openDoctor().pass(),
      openDoctor().exits(),
    ]);
    expect(merged).toEqual({ ...pass, ...exits });
  });

  test("a shipped file outside uses the door alone", () => {
    const files = ["src", "hooks"].flatMap((root) =>
      [...new Bun.Glob("**/*.ts").scanSync(join(REPO, root))].map(
        (path) => `${root}/${path.replaceAll("\\", "/")}`,
      ),
    );
    const found = files
      .filter((path) => !path.startsWith(ROOT))
      .flatMap((path) =>
        edgesOf(path)
          .filter((target) => target !== DOOR)
          .map((target) => `${path} -> ${target.slice(ROOT.length)}`),
      );
    expect(sorted(found)).toEqual([]);
  });
});

test("a group chosen at run time gives the members of one group, in the type too", async () => {
  const repair: boolean = Bun.argv.length < 0;
  const group = await openDoctor().groups(repair ? "repair" : "pass", "exits");
  // The group that was not chosen is not loaded, and the type does not promise it.
  // @ts-expect-error a member of only one of the two groups
  expect(group.applyRepair).toBeUndefined();
  if (!("runDoctor" in group)) throw new Error("the chosen group is not loaded");
  expect([typeof group.runDoctor, typeof group.noExitReasons]).toEqual(["function", "function"]);
});
