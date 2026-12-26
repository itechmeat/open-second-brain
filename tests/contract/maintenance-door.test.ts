/**
 * The door of `core/maintenance`: it exports the opener `openMaintenance`
 * and type names only. `MEMBERS` holds the files each group loads and the
 * values it takes of each, every member the identical binding its file
 * declares. Loading the door loads the door and the opener.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openMaintenance } from "../../src/core/maintenance/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/maintenance";
const DOOR = `${UNIT}/index.ts`;
const OPEN = `${UNIT}/open.ts`;

/** The values each group takes, by the file that declares them. */
const MEMBERS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  pulse: {
    "./pulse-operations.ts": [
      "PULSE_HOST_FACTS",
      "VIEW_PASS_HOST",
      "noteMissingPulseOperation",
      "pulseQuoteOperations",
      "pulseSettingsOperations",
      "pulseViewOperations",
      "viewRenderBoard",
      "viewRenderPulse",
    ],
  },
  board: {
    "./board-dream-work.ts": ["BOARD_DREAM_WORK"],
    "./board-store.ts": ["boardStoreLook"],
  },
  boardStore: {
    "./board-store.ts": ["boardStoreSource"],
  },
  viewPass: {
    "./view-pass-steps.ts": ["viewPassSteps"],
  },
  current: {
    "./ensure-current.ts": ["ensureVaultCurrent", "startSelfHealReindex"],
  },
  programs: {
    "./detached-launcher.ts": ["HOST_PULSE_LAUNCH", "hostDetachedLauncher"],
    "./o2b-command.ts": [
      "currentRuntime",
      "o2bCommand",
      "runSelf",
      "selfCommand",
      "spawnFreshenChild",
      "spawnSelfDetached",
    ],
  },
  upgrade: {
    "./self-heal-upgrade.ts": ["runSelfHealUpgrade"],
    "./upgrade.ts": [
      "BrainUpgradeError",
      "BrainUpgradeStoreOnlyError",
      "applyUpgrade",
      "planUpgrade",
      "upgradeBlockedByStore",
    ],
  },
  upgradeState: {
    "./self-heal-upgrade-state.ts": [
      "checkSelfHealUpgrade",
      "clearSelfHealUpgradeFailure",
      "describeSelfHealUpgradeFailure",
      "readSelfHealUpgradeFailure",
      "recordSelfHealUpgradeFailure",
      "selfHealUpgradeLockAdvice",
    ],
  },
  reindex: {
    "./self-heal-reindex.ts": ["SELF_HEAL_REINDEX_OUTCOME", "recordSelfHealOutcome"],
  },
  dependencies: {
    "./dependency-tree.ts": ["ensureDependencyTree"],
  },
};

/** The type names of the door, by the file each is forwarded from. */
const TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./open.ts": [
    "MaintenanceBoardGroup",
    "MaintenanceBoardStoreGroup",
    "MaintenanceCurrentGroup",
    "MaintenanceDependenciesGroup",
    "MaintenanceGroupName",
    "MaintenanceGroups",
    "MaintenanceHandle",
    "MaintenanceProgramsGroup",
    "MaintenancePulseGroup",
    "MaintenanceReindexGroup",
    "MaintenanceUpgradeGroup",
    "MaintenanceUpgradeStateGroup",
    "MaintenanceViewPassGroup",
  ],
  "./self-heal-upgrade-state.ts": ["SelfHealUpgradeFailure"],
  "./upgrade.ts": ["UpgradeFilePlan", "UpgradePlan"],
};

/** The files that reach maintenance through the door alone. */
const HANDLERS = ["src/core/serving/diagnostic-host.ts", "src/core/serving/shared/watch-module.ts"];

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function parsed(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(REPO, path), "utf8"), ts.ScriptTarget.Latest);
}

describe("the door of core/maintenance", () => {
  test("it exports its opener and the listed types, each from the file that declares it", async () => {
    const values: string[] = [];
    const types: Record<string, string[]> = {};
    for (const statement of parsed(DOOR).statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause) ||
        statement.moduleSpecifier === undefined ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        throw new Error("a door holds only named re-exports");
      }
      const from = statement.moduleSpecifier.text;
      for (const element of statement.exportClause.elements) {
        if (statement.isTypeOnly) (types[from] ??= []).push(element.name.text);
        else values.push(`${from} ${element.name.text}`);
      }
    }
    expect(values).toEqual(["./open.ts openMaintenance"]);
    expect(sorted(Object.keys(types))).toEqual(sorted(Object.keys(TYPES)));
    for (const [from, names] of Object.entries(TYPES)) {
      expect([from, sorted(types[from]!)]).toEqual([from, sorted(names)]);
    }
    expect(Object.keys(await import("../../src/core/maintenance/index.ts"))).toEqual([
      "openMaintenance",
    ]);
  });

  test("each group holds exactly its members, each the value its file declares", async () => {
    const handle = openMaintenance() as unknown as Record<string, () => Promise<object>>;
    expect(sorted(Object.keys(handle))).toEqual(sorted([...Object.keys(MEMBERS)]));
    const seen: string[] = [];
    for (const [group, files] of Object.entries(MEMBERS)) {
      const members = (await handle[group]!()) as Record<string, unknown>;
      const names = Object.values(files).flat();
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(names)]);
      for (const [file, declared] of Object.entries(files)) {
        const module = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
        for (const name of declared) {
          expect([name, name in module, members[name] === module[name]]).toEqual([
            name,
            true,
            true,
          ]);
        }
      }
      seen.push(...names);
    }
    // Every member is in one group.
    expect(new Set(seen).size).toBe(seen.length);
  });

  test("loading the door loads the door and the opener, and only the listed load points hold it", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const { loads } = measured.measurement;
    const door = loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(sorted(door.files)).toEqual([DOOR, OPEN]);
    const holders = [...loads].filter(([, load]) => [...load.files].includes(DOOR));
    expect(sorted(holders.map(([point]) => point))).toEqual([
      DOOR,
      "src/core/serving/diagnostic-host.ts",
      // The server hands a group to its tools, so its entries hold the two light files.
      "src/mcp/index.ts",
      "src/mcp/server.ts",
      "src/mcp/tools.ts",
    ]);
  });

  test("each group method imports exactly its files, literally, and the opener nothing else", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(join(REPO, OPEN));
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...Object.keys(MEMBERS)]));
    expect(sorted(importsByMethod.keys())).toEqual(sorted(Object.keys(MEMBERS)));
    for (const [method, specifiers] of importsByMethod) {
      expect([method, sorted(specifiers)]).toEqual([method, sorted(Object.keys(MEMBERS[method]!))]);
    }
  });

  test.each(HANDLERS)("%s reaches maintenance only through the door", (handler) => {
    const reached = new Set<string>();
    const visit = (node: ts.Node): void => {
      const specifier = ts.isImportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
      if (
        specifier !== undefined &&
        ts.isStringLiteral(specifier) &&
        /(?:^|\/)maintenance\//.test(specifier.text)
      ) {
        reached.add(specifier.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed(handler));
    expect([...reached].map((path) => path.replace(/^(?:\.\.\/)+/, ""))).toEqual([
      "maintenance/index.ts",
    ]);
  });
});
