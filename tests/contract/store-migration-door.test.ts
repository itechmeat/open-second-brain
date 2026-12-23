/**
 * The public surface of the door of `core/store-migration`: the door exports
 * the opener `openStoreMigration` and type names only, each type forwarded
 * from the file that declares it. Every operation is a member of exactly one
 * group, the identical binding its file declares. A shipped file outside the
 * module reaches it through the door, or keeps an edge pinned here with the
 * reason it stays and what ends it.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import {
  STORE_MIGRATION_GROUPS,
  STORE_MIGRATION_TYPES,
} from "../helpers/store-migration-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const ROOT = "src/core/store-migration/";
const DOOR = `${ROOT}index.ts`;
const MEMBER_COUNT = 35;
const sorted = (names: Iterable<string>): string[] => [...names].toSorted();
const members = Object.values(STORE_MIGRATION_GROUPS).flatMap((files) =>
  Object.values(files).flat(),
);
const openerTypes = [
  "StoreMigrationGroupName",
  "StoreMigrationGroups",
  "StoreMigrationGroupsOf",
  "StoreMigrationHandle",
  ...Object.keys(STORE_MIGRATION_GROUPS).map(
    (g) => `StoreMigration${g[0]!.toUpperCase()}${g.slice(1)}Group`,
  ),
];

const START = "a synchronous read at a session start; ends when its own unit is declared";
const READER = "a synchronous function of an undeclared unit; ends when that unit is declared";
const AT_LOAD = "read when the file loads; ends when its own unit is declared";
const HOOK = "a synchronous read of a hook, which no module will own";

/** Every edge of a shipped file past the door, with its disposition. */
const RECORDED: Readonly<Record<string, string>> = {
  "hooks/lib/active-context.ts -> auto-state.ts": HOOK,
  "src/core/brain/doctor/lane-id-check.ts -> lane-id-repair.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> auto-probe.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> auto-report.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> backup.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> cohort-here.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> device-evidence.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> journal.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> migration-records.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> relocation-surface.ts": READER,
  "src/core/brain/doctor/migration-check.ts -> sizes.ts": READER,
  "src/core/brain/runtime-notices.ts -> auto-removal-notice.ts": START,
  "src/core/brain/runtime-notices.ts -> auto-report.ts": START,
  "src/core/brain/runtime-notices.ts -> auto-state.ts": START,
  "src/core/brain/runtime-notices.ts -> gate-state.ts": START,
  "src/core/brain/runtime-notices.ts -> relocation-surface.ts": START,
  "src/core/brain/runtime-notices.ts -> store-wait.ts": START,
  "src/core/brain/temporal/operator-snapshot.ts -> upgrade-state.ts": READER,
  "src/core/delivery/store-status.ts -> auto-report.ts": READER,
  "src/core/delivery/store-status.ts -> cohort-here.ts": READER,
  "src/core/delivery/store-status.ts -> relocation-surface.ts": READER,
  "src/core/dream/dream.ts -> lane-id-repair.ts": READER,
  "src/core/dream/owner/constants.ts -> dream-owner-state.ts": AT_LOAD,
  "src/core/dream/trigger/due.ts -> detached-launcher.ts": AT_LOAD,
  "src/core/dream/trigger/due.ts -> worker-log.ts": AT_LOAD,
  "src/core/maintenance/ensure-current.ts -> auto-removal-notice.ts": START,
  "src/core/maintenance/ensure-current.ts -> auto-state.ts": START,
  "src/core/maintenance/ensure-current.ts -> gate-state.ts": START,
  "src/core/maintenance/ensure-current.ts -> worker-log.ts": START,
  "src/core/maintenance/self-heal-upgrade-state.ts -> upgrade-state.ts": AT_LOAD,
  "src/core/maintenance/self-heal-upgrade.ts -> upgrade-state.ts": AT_LOAD,
  "src/core/repairs/start.ts -> detached-launcher.ts": AT_LOAD,
  "src/core/topics/candidates.ts -> migration-records.ts": AT_LOAD,
};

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

describe("the door of core/store-migration", () => {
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
    expect(values).toEqual(["openStoreMigration"]);
    const { "./open.ts": opener, ...others } = types;
    expect(sorted(opener!)).toEqual(sorted(openerTypes));
    const byFile = (table: Readonly<Record<string, ReadonlyArray<string>>>) =>
      sorted(Object.entries(table).flatMap(([file, names]) => names.map((n) => `${file} ${n}`)));
    expect(byFile(others)).toEqual(byFile(STORE_MIGRATION_TYPES));
    expect(Object.keys(await import(join(REPO, DOOR)))).toEqual(["openStoreMigration"]);
  });

  test("each group holds exactly its members, each the binding its file declares", async () => {
    expect([members.length, new Set(members).size]).toEqual([MEMBER_COUNT, MEMBER_COUNT]);
    const handle = openStoreMigration() as unknown as Record<
      string,
      () => Promise<Readonly<Record<string, unknown>>>
    >;
    await Promise.all(
      Object.entries(STORE_MIGRATION_GROUPS).map(async ([group, files]) => {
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
    const [merged, gate, report] = await Promise.all([
      openStoreMigration().groups("gate", "report"),
      openStoreMigration().gate(),
      openStoreMigration().report(),
    ]);
    expect(merged).toEqual({ ...gate, ...report });
  });

  test("a shipped file outside uses the door or a pinned edge", () => {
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
    expect(sorted(found)).toEqual(sorted(Object.keys(RECORDED)));
  });
});
