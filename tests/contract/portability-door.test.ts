/**
 * The public surface of the door of `core/brain/portability`: the door exports
 * the opener `openPortability` and type names only, each type forwarded from the
 * file that declares it in a whole type statement. Every operation is a
 * member of exactly one group of the portability handle; `PORTABILITY_GROUP_FILES`
 * holds the files each group loads and `INVENTORY` the members each file
 * contributes, each member the identical binding its file declares. Names a
 * kernel door declares and names only tests take stay out, and the command
 * and tool files reach portability only through the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openPortability } from "../../src/core/brain/portability/index.ts";
import { PORTABILITY_GROUP_FILES } from "../helpers/portability-groups.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const TSCONFIG = join(REPO, "tsconfig.json");
const DOOR = join(REPO, "src", "core", "brain", "portability", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./bundle.ts": {
    values: ["exportBankBundleDetailed"],
    types: ["BankExportPolicy"],
  },
  "./bundle-import.ts": {
    values: ["BankImportError", "importBankBundle"],
    types: ["BankImportPolicy", "BankImportResult"],
  },
  "./export.ts": {
    values: [
      "EXPORT_FORMATS",
      "exportPreferencesJson",
      "exportPreferencesLlmsTxtDetailed",
      "isExportFormat",
      "preferenceDenialNotice",
    ],
    types: [
      "ExportFormat",
      "ExportedPreferencesJson",
      "LlmsTxtExport",
      "PreferenceDenial",
      "PreferenceRowPort",
    ],
  },
  "./graph.ts": {
    values: ["exportVaultGraph", "importVaultGraph"],
    types: ["GraphImportMode", "GraphImportPolicy"],
  },
  "./knowledge-pack.ts": {
    values: [
      "KnowledgePackError",
      "installKnowledgePack",
      "listInstalledKnowledgePacks",
      "previewKnowledgePack",
      "readKnowledgePack",
      "sealKnowledgePack",
      "selectKnowledgePack",
      "uninstallKnowledgePack",
    ],
    types: [
      "InstalledPackPort",
      "KnowledgePackPreview",
      "PackInstallPolicy",
      "PackReadPort",
      "PackUninstallPolicy",
    ],
  },
  "./okf.ts": {
    values: [
      "OKF_INDEX_FILENAME",
      "OKF_MANIFEST_FILENAME",
      "OKF_PAGE_DIRS",
      "buildLog",
      "buildOkfBundleFromPages",
      "collectOkfPages",
      "importOkfBundle",
      "readOkfBundle",
      "renderIndex",
      "renderOkfManifest",
      "writeOkfBundle",
    ],
    types: ["OkfBundle", "OkfBundleFile"],
  },
  "./origin-reach.ts": { values: ["ORIGIN_REACH", "ORIGIN_REACH_REASON"], types: [] },
  "./origins.ts": { values: ["listSearchOrigins"], types: [] },
  "./pointer.ts": {
    values: [
      "linkedProjectsStatus",
      "listLinkedProjects",
      "registerLinkedProject",
      "removeVaultPointer",
      "unregisterLinkedProject",
      "writeVaultPointer",
    ],
    types: ["LinkedProjectStatus"],
  },
  "./profiles.ts": { values: ["createProfile", "listProfiles", "switchProfile"], types: [] },
  "./recall-sources.ts": {
    values: ["addRecallSource", "listRecallSources", "removeRecallSource"],
    types: ["RecallSource"],
  },
  "./sources.ts": { values: ["aggregateSources"], types: ["SourceReadPort"] },
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "PortabilityGroupName",
  "PortabilityGroups",
  "PortabilityGroupsOf",
  "PortabilityHandle",
  ...Object.keys(PORTABILITY_GROUP_FILES).map(
    (group) => `Portability${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];
/**
 * Names a portability file reads, by the kernel
 * door that declares each: importers take them there, never through this door.
 */
const KERNEL_NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/paths/index.ts": [
    "LOCAL_ORIGIN",
    "UNCONFIRMED_WINDOW_DAYS_DEFAULT",
    "readProfilesRegistry",
    "resolveActiveProfileVault",
    "resolvePointerVault",
  ],
  "src/core/text/index.ts": [
    "compress",
    "expand",
    "maskPromptInjection",
    "parseKnowledgePackStamp",
  ],
};

const MEMBER_COUNT = 45;
const TYPE_COUNT = 20;
/** Names only tests take from a module file. */
const PRIVATE_NAMES = ["probeOriginReach", "stripOkfMachinery"] as const;
/** The compiler codes of an import of a name a module does not export. */
const MISSING_EXPORT = [2305, 2724];
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every member of the groups: the values that left the door's own exports. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const expectedValues = ["openPortability"];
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

/** The handlers of the commands and tools portability owns, and the other files that reach its code. */
const HANDLER_FILES = [
  "src/cli/brain/helpers.ts",
  "src/cli/brain/verbs/bank-export.ts",
  "src/cli/brain/verbs/bank-import.ts",
  "src/cli/brain/verbs/codec.ts",
  "src/cli/brain/verbs/explorer.ts",
  "src/cli/brain/verbs/export.ts",
  "src/cli/brain/verbs/graph-export.ts",
  "src/cli/brain/verbs/graph-import.ts",
  "src/cli/brain/verbs/knowledge-pack.ts",
  "src/cli/brain/verbs/okf-export.ts",
  "src/cli/brain/verbs/okf-import.ts",
  "src/cli/brain/verbs/project.ts",
  "src/cli/brain/verbs/source.ts",
  "src/cli/brain/verbs/sources.ts",
  "src/cli/vault/verbs/map.ts",
  "src/cli/vault/verbs/profile.ts",
  "src/core/brain/temporal/operator-snapshot.ts",
  "src/core/delivery/recall-inject.ts",
  "src/core/search/cross-vault.ts",
  "src/core/search/recall-types.ts",
  "src/mcp/brain/entity-tools.ts",
  "src/mcp/brain/query-agent-tools.ts",
  "src/mcp/rule-claims-operations.ts",
  "src/mcp/wiring-tools.ts",
];

describe("the door of core/brain/portability", () => {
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
    expect(origin.get("openPortability")).toBe("./open.ts");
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
    const handle = openPortability() as unknown as Record<string, () => Promise<object>>;
    const loaded = await Promise.all(
      Object.entries(PORTABILITY_GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]!()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "brain", "portability", file))),
        )) as ReadonlyArray<Record<string, unknown>>,
      })),
    );
    const seen: string[] = [];
    for (const { group, files, members, modules } of loaded) {
      const expected = files.flatMap((file) => INVENTORY[file]?.values ?? []);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(expected)]);
      files.forEach((file, index) => {
        for (const name of INVENTORY[file]!.values) {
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
    const [merged, graph, pointer] = (await Promise.all([
      openPortability().groups("graph", "pointer"),
      openPortability().graph(),
      openPortability().pointer(),
    ])) as unknown as ReadonlyArray<Record<string, unknown>>;
    expect(merged).toEqual({ ...graph, ...pointer });
  });

  test("no group holds a fact a kernel door declares, and that door exports it", async () => {
    for (const [door, names] of Object.entries(KERNEL_NAMES)) {
      const kernel = (await import(join(REPO, door))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, name in kernel, memberValues.includes(name)]).toEqual([name, true, false]);
      }
    }
  });

  test("the names only tests take are neither exported nor a member of a group", () => {
    for (const name of PRIVATE_NAMES) expect(memberValues).not.toContain(name);
    const compileCase = (source: string): number[] => {
      const dir = mkTemp("o2b-portability-door-private-");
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
    expect(
      compileCase(`import { openPortability } from ${door}; export { openPortability };`),
    ).toEqual([]);
    for (const name of PRIVATE_NAMES) {
      const codes = compileCase(`import { ${name} } from ${door}; export { ${name} };`);
      expect([name, codes.some((code) => MISSING_EXPORT.includes(code))]).toEqual([name, true]);
    }
  });

  test("every handler reaches the module only through the door", () => {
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
          const folded = normalized.includes("core/brain/portability/")
            ? "core/brain/portability/" + normalized.split("core/brain/portability/")[1]
            : normalized;
          if (
            folded.startsWith("core/brain/portability/") &&
            folded !== "core/brain/portability/index.ts"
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
