/**
 * The public surface of the door of `core/brain/link-graph`: the door exports
 * the opener `openLinkGraph` and type names only, each type forwarded from the
 * file that declares it in a whole type statement. Every operation is a
 * member of exactly one group of the link graph handle; `LINK_GRAPH_GROUP_FILES`
 * holds the files each group loads and `INVENTORY` the members each file
 * contributes, each member the identical binding its file declares. Names a
 * kernel door declares and private names stay out, and the command
 * and tool files reach the link graph only through the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import {
  LINK_GRAPH_GROUP_FILES,
  LINK_GRAPH_SHARED_FILE_MEMBERS,
} from "../helpers/link-graph-groups.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const TSCONFIG = join(REPO, "tsconfig.json");
const DOOR = join(REPO, "src", "core", "brain", "link-graph", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./alias-index.ts": { values: [], types: ["PreferencePagePolicy"] },
  "./backlinks.ts": {
    values: ["buildBacklinkIndex"],
    types: ["BacklinkIndex", "BacklinkIndexPort", "BacklinkRef", "BacklinkSourceKind"],
  },
  "./bridge-discovery.ts": {
    values: [
      "BRIDGE_DEFAULT_MAX_PROPOSALS",
      "BRIDGE_DEFAULT_MIN_SIMILARITY",
      "acceptBridge",
      "bridgePairKey",
      "discoverBridges",
      "dismissBridge",
      "dismissedBridgesPath",
      "readDismissedBridges",
      "writeBridgeProposals",
    ],
    types: [],
  },
  "./co-occurrence.ts": {
    values: ["computeCoOccurrenceSuggestions", "writeCoOccurrenceSuggestions"],
    types: [],
  },
  "./communities.ts": {
    values: ["COMMUNITY_DEFAULT_MIN_SIZE", "detectCommunities", "materializeClusterNotes"],
    types: [],
  },
  "./concept-cluster.ts": { values: ["buildConceptCluster"], types: [] },
  "./format-wikilink.ts": { values: ["buildWikilinkIndex", "normalizeWikilinks"], types: [] },
  "./graph-holdout.ts": {
    values: ["evaluateGraphHoldouts"],
    types: ["GraphHoldout", "HoldoutGateResult"],
  },
  "./graph-index.ts": {
    values: ["degreeForPath", "getGraphSnapshot", "graphStats"],
    types: ["GraphStats"],
  },
  "./hallways.ts": {
    values: [
      "DEFAULT_PROMOTION_MIN_SESSIONS",
      "HALLWAYS_PROPOSALS_REL",
      "computeHallways",
      "dismissHallwayKey",
      "hallwaysKeyId",
      "readDismissedHallwayKeys",
      "writeHallwaysArtifact",
      "writeHallwaysProposals",
    ],
    types: [],
  },
  "./hub-candidates.ts": {
    values: ["createIdeaHubStager", "loadStagedHubRecords"],
    types: ["HubSelectionPort"],
  },
  "./moc-audit.ts": { values: ["MocAuditError", "auditMoc"], types: [] },
  "./orphan-repair.ts": {
    values: ["ORPHAN_REPAIR_CONFIRM_PHRASE", "OrphanRepairConfirmationError", "runOrphanRepair"],
    types: ["OrphanRepairPolicy", "OrphanRepairReport"],
  },
  "./repair-lane.ts": {
    values: [
      "REPAIR_CONFIRM_PHRASE",
      "RepairConfirmationError",
      "collectRepairCandidatesWithRefusals",
      "isRepairRefusalAction",
      "runRepairLane",
    ],
    types: ["RepairDecision", "RepairLinkPolicy", "RepairReport"],
  },
  "./session-mining.ts": { values: ["SESSION_MINING_FAMILIES", "openSessionMining"], types: [] },
  "./session-refs.ts": {
    values: ["ORPHAN_SESSION_SITE", "collectKnownSessionIds", "scanOrphanedSessionRefs"],
    types: ["OrphanSessionPort"],
  },
  "./unlinked-mentions.ts": { values: ["findUnlinkedMentions"], types: [] },
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "LinkGraphGroupName",
  "LinkGraphGroups",
  "LinkGraphGroupsOf",
  "LinkGraphHandle",
  ...Object.keys(LINK_GRAPH_GROUP_FILES).map(
    (group) => `LinkGraph${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];
/** Names a link graph file reads, by the kernel door that declares each: never a member of a group. */
const KERNEL_NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/paths/index.ts": ["MINED_KEY_MAX_LENGTH", "VAULT_ADAPTER_REQUIRED_CODE"],
  "src/core/text/index.ts": ["WIKI_LINK_FORMATS", "isWikiLinkFormat"],
};

const MEMBER_COUNT = 48;
const TYPE_COUNT = 15;
/** Names only this module and its tests take from a module file. */
const PRIVATE_NAMES = ["buildAliasIndex", "signalFoldGap"] as const;
/** The compiler codes of an import of a name a module does not export. */
const MISSING_EXPORT = [2305, 2724];
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every member of the groups: the values that left the door's own exports. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const expectedValues = ["openLinkGraph"];
const expectedTypes = sorted([...inventoryTypes, ...OPENER_TYPES]);

interface DoorStatements extends Forwarded {
  readonly origin: ReadonlyMap<string, string>;
}

function doorStatements(path: string): DoorStatements {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  const origin = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
      origin.set(element.name.text, statement.moduleSpecifier.text);
    }
  }
  return { values, types, origin };
}

function compilerOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config.config, ts.sys, REPO, undefined, TSCONFIG).options;
}

/** The handlers of the commands and tools link graph owns, and the other entries that reach its code. */
const HANDLER_FILES = [
  "src/cli/brain/verbs/backlinks.ts",
  "src/cli/brain/verbs/bridges.ts",
  "src/cli/brain/verbs/clusters.ts",
  "src/cli/brain/verbs/co-occurrence.ts",
  "src/cli/brain/verbs/hallways.ts",
  "src/cli/brain/verbs/inbox-drain.ts",
  "src/cli/brain/verbs/links.ts",
  "src/cli/brain/verbs/moc-audit.ts",
  "src/cli/brain/verbs/orphan-repair.ts",
  "src/cli/brain/verbs/repair-lane.ts",
  "src/cli/brain/verbs/synthesise.ts",
  "src/cli/brain/verbs/unlinked.ts",
  "src/cli/brain/verbs/explorer.ts",
  "src/cli/brain/helpers.ts",
  "src/core/brain/doctor/check.ts",
  "src/core/brain/doctor/run.ts",
  "src/core/brain/explorer.ts",
  "src/core/brain/sessions/import.ts",
  "src/core/delivery/digest-analysis.ts",
  "src/core/delivery/digest-types.ts",
  "src/core/delivery/navmap.ts",
  "src/core/upkeep/maintenance/lane-tasks.ts",
  "src/core/upkeep/stale-dependency.ts",
  "src/mcp/brain/analytics-tools.ts",
  "src/mcp/brain/knowledge-lane-tools.ts",
  "src/mcp/brain/query-agent-tools.ts",
  "src/mcp/brain/query-unlinked-tools.ts",
  "src/mcp/resources-backlink-readers.ts",
  "src/mcp/resources-shared.ts",
  "src/mcp/rule-claims-operations.ts",
];

describe("the door of core/brain/link-graph", () => {
  test("the inventory holds the measured members and types", () => {
    expect([memberValues.length, inventoryTypes.length]).toEqual([MEMBER_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its opener and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each type name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    expect(origin.get("openLinkGraph")).toBe("./open.ts");
    for (const name of OPENER_TYPES) {
      expect([name, origin.get(name)]).toEqual([name, "./open.ts"]);
    }
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of forwarded.types) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("each group holds exactly the values of its files, each the value its file declares", async () => {
    const handle = openLinkGraph() as unknown as Record<string, () => Promise<object>>;
    const loaded = await Promise.all(
      Object.entries(LINK_GRAPH_GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]!()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "brain", "link-graph", file))),
        )) as ReadonlyArray<Record<string, unknown>>,
      })),
    );
    const seen: string[] = [];
    for (const { group, files, members, modules } of loaded) {
      const expected =
        LINK_GRAPH_SHARED_FILE_MEMBERS[group] ??
        files.flatMap((file) => INVENTORY[file]?.values ?? []);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(expected)]);
      files.forEach((file, index) => {
        for (const name of INVENTORY[file]!.values.filter((n) => expected.includes(n))) {
          expect([group, name, members[name] === modules[index]![name]]).toEqual([
            group,
            name,
            true,
          ]);
        }
      });
      seen.push(...expected);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(sorted(seen)).toEqual(memberValues);
    const [merged, links, stats] = (await Promise.all([
      openLinkGraph().groups("links", "graphStats"),
      openLinkGraph().links(),
      openLinkGraph().graphStats(),
    ])) as unknown as ReadonlyArray<Record<string, unknown>>;
    expect(merged).toEqual({ ...links, ...stats });
  });

  test("no group holds a fact a kernel door declares, and that door exports it", async () => {
    for (const [door, names] of Object.entries(KERNEL_NAMES)) {
      const kernel = (await import(join(REPO, door))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, name in kernel, memberValues.includes(name)]).toEqual([name, true, false]);
      }
    }
  });

  test("the private names are neither exported nor a member of a group", () => {
    for (const name of PRIVATE_NAMES) expect(memberValues).not.toContain(name);
    const compileCase = (source: string): number[] => {
      const dir = mkTemp("o2b-link-graph-door-private-");
      const file = join(dir, "case.ts");
      writeFileSync(file, `${source}\n`);
      const program = ts.createProgram([file], compilerOptions());
      const sourceFile = program.getSourceFile(file)!;
      return [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
      ].map((d) => d.code);
    };
    const door = JSON.stringify(DOOR);
    // The neighbour compiles clean, so a diagnostic below is the missing export.
    expect(compileCase(`import { openLinkGraph } from ${door}; export { openLinkGraph };`)).toEqual(
      [],
    );
    for (const name of PRIVATE_NAMES) {
      const codes = compileCase(`import { ${name} } from ${door}; export { ${name} };`);
      expect([name, codes.some((code) => MISSING_EXPORT.includes(code))]).toEqual([name, true]);
    }
  });

  test("every handler reaches the link graph only through the door", () => {
    for (const handler of HANDLER_FILES) {
      const file = join(REPO, handler);
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
      const inner: string[] = [];
      const visit = (node: ts.Node): void => {
        // A static import and a literal dynamic `import(...)` reach a file alike.
        const literal =
          ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
            ? node.moduleSpecifier
            : ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword &&
                node.arguments.length > 0 &&
                ts.isStringLiteral(node.arguments[0]!)
              ? node.arguments[0]
              : undefined;
        if (literal !== undefined) {
          const spec = literal.text;
          const normalized = spec.replace(/^(?:\.\.\/|\/)+/, "");
          const folded = /(?:^|\/)link-graph\//.test(normalized)
            ? "core/brain/link-graph/" + normalized.split("link-graph/")[1]
            : normalized;
          if (
            folded.startsWith("core/brain/link-graph/") &&
            folded !== "core/brain/link-graph/index.ts"
          ) {
            inner.push(folded);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect([handler, inner]).toEqual([handler, []]);
    }
  });
});
