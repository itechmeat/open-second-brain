/**
 * The door of `core/install`: it exports the opener `openInstall` and type
 * names only. `MEMBERS` holds the files each group loads and the values it
 * takes of each, every member the identical binding its file declares.
 * Loading the door loads the door and the opener, so a command that opens
 * one group loads that group alone.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/install";
const DOOR = `${UNIT}/index.ts`;
const OPEN = `${UNIT}/open.ts`;

/** The values each group takes, by the file that declares them. */
const MEMBERS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  environment: {
    "./env.ts": ["VAULT_NOT_CONFIGURED_REASON", "buildInstallEnv", "openInstallBlockReader"],
    "./host-kinds.ts": ["HOST_KINDS"],
    "./manifest.ts": ["manifestPath"],
    "./types.ts": ["InstallError"],
  },
  adapters: {
    "./adapters/all.ts": ["registerAllAdapters"],
    "./grok-asset.ts": ["grokMcpServers"],
    "./payload-host.ts": ["payloadAsWritten"],
    "./payload.ts": ["PayloadError", "buildPayload"],
    "./registry.ts": ["defaultRegistry"],
  },
  aider: {
    "./adapters/aider-wrapper.ts": [
      "bracketAiderSession",
      "renderAiderSidecar",
      "resolveAiderSidecarPath",
    ],
  },
  instructions: {
    "./instruction-block.ts": [
      "applyInstructionBlock",
      "instructionBlockTargetFor",
      "instructionStepNoPrecedenceReason",
      "planInstructionBlock",
      "readInstructionBlockLock",
      "uninstallInstructionBlock",
    ],
  },
  rulesBlock: {
    "./rules-block.ts": [
      "FUTURE_ANCHOR_ALLOWANCE_MS",
      "RULES_BLOCK_ERROR_KIND",
      "RULES_BLOCK_ID",
      "RulesBlockError",
      "readRulesBlock",
      "removeRulesBlock",
      "writeRulesBlock",
    ],
  },
  orient: {
    "./pretool-orient.ts": ["decideOrient"],
  },
  headless: {
    "./headless-hosts.ts": ["HEADLESS_HOSTS", "headlessHostOf"],
  },
  versions: {
    "./installed-version.ts": [
      "applyingEntry",
      "compareVersions",
      "installRecordPathOf",
      "installedVerdict",
      "machineEntry",
      "parseVersion",
      "readInstallRecord",
      "readSeenFile",
    ],
    "./integrations.ts": ["installedIntegrations"],
    "./origin.ts": ["assertNotRunnerCache", "classifyOrigin", "installOrigin"],
  },
  launchers: {
    "./launcher-entry-state.ts": [
      "LAUNCHER_MARKER",
      "entryState",
      "launcherTarget",
      "launcherText",
      "posixEntryState",
      "windowsEntryState",
    ],
    "./launcher-layout.ts": [
      "CLI_NAMES",
      "LAUNCHER_FILE_MAX_BYTES",
      "LAUNCHER_FORMAT",
      "POINTER_NAME",
      "launcherDir",
      "launcherFileName",
      "launcherLineEnd",
      "launcherScriptBody",
      "pointerProblem",
      "pointerWorks",
      "readLauncherFormat",
      "readPointer",
      "realOrResolved",
      "samePath",
      "scriptOf",
      "within",
    ],
  },
  update: {
    "./adapters/recorded.ts": ["registerRecordedAdapters"],
    "./update.ts": ["driftedRegistrations", "runUpdate"],
  },
  commandProbe: {
    "./command-probe.ts": ["COMMAND_PROBE_VERDICT", "probeCommandResolvability"],
  },
  brain: {
    "./init.ts": ["bootstrapBrain"],
  },
  store: {
    "./init-store.ts": ["ensureBrainStore", "requireNewBrainClaims"],
  },
  configTemplate: {
    "../brain/config-template.ts": ["DEFAULT_BRAIN_CONFIG_YAML"],
  },
  boardHost: {
    "./board-host.ts": ["BOARD_HOST"],
  },
  ownership: {
    "./ownership-measure.ts": ["measureDataOwnership"],
    "./ownership.ts": ["renderDataOwnership"],
  },
  readiness: {
    "./doctor-readiness.ts": ["READINESS_STATUS", "runReadinessProbes"],
  },
  connection: {
    "./connection-check.ts": [
      "CONNECTION_STATUS",
      "CONNECTION_TIMEOUT_MS",
      "checkConnections",
      "connectionDeadline",
    ],
    "./wire-probe.ts": ["probeWire"],
  },
  resolverParity: {
    "./doctor-hermes-parity.ts": ["checkHermesResolverParity"],
  },
  selftest: {
    "./doctor-selftest.ts": ["SELFTEST_STAGE_NAMES", "runDoctorSelftest", "selftestJsonPayload"],
  },
  friction: {
    "./friction.ts": [
      "FRICTION_DIMENSIONS",
      "buildFrictionMatrix",
      "diffFrictionRows",
      "frictionRowFor",
    ],
  },
};

/** The type names of the door, by the file each is forwarded from. */
const TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./open.ts": [
    "InstallAdaptersGroup",
    "InstallAiderGroup",
    "InstallBoardHostGroup",
    "InstallBrainGroup",
    "InstallCommandProbeGroup",
    "InstallConfigTemplateGroup",
    "InstallConnectionGroup",
    "InstallEnvironmentGroup",
    "InstallFrictionGroup",
    "InstallGroupName",
    "InstallGroups",
    "InstallGroupsOf",
    "InstallHandle",
    "InstallHeadlessGroup",
    "InstallInstructionsGroup",
    "InstallLaunchersGroup",
    "InstallOrientGroup",
    "InstallOwnershipGroup",
    "InstallReadinessGroup",
    "InstallResolverParityGroup",
    "InstallRulesBlockGroup",
    "InstallSelftestGroup",
    "InstallStoreGroup",
    "InstallUpdateGroup",
    "InstallVersionsGroup",
  ],
  "./adapters/aider-wrapper.ts": ["AiderSpawnResult"],
  "./connection-check.ts": ["ConnectionResult", "ExpectedTools"],
  "./doctor-readiness.ts": ["ReadinessReport", "ReadinessStatus"],
  "./doctor-selftest.ts": ["SelftestReport"],
  "./friction.ts": ["FrictionDiff", "FrictionInput", "FrictionMatrix"],
  "./init-store.ts": ["EnsureBrainStoreResult"],
  "./init.ts": ["BootstrapBrainResult"],
  "./installed-version.ts": ["InstallRecord", "InstalledVerdict"],
  "./instruction-block.ts": ["InstructionBlockPlan"],
  "./ownership.ts": ["DataOwnership"],
  "./pretool-orient.ts": ["OrientDecision"],
  "./types.ts": [
    "ApplyOpts",
    "ApplyResult",
    "DetectResult",
    "InstallAdapter",
    "InstallEnv",
    "InstallPlan",
    "InstallStep",
    "ManifestEntry",
    "McpPayload",
    "UninstallResult",
    "VerifyResult",
  ],
  "./update.ts": ["UpdateResult", "UpdateTargetResult"],
  "./wire-probe.ts": ["WireOutcome"],
};

/** The command dispatcher, which reaches install through the door alone. */
const DISPATCHER = "src/cli/dispatch.ts";

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function parsed(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(REPO, path), "utf8"), ts.ScriptTarget.Latest);
}

describe("the door of core/install", () => {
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
    expect(values).toEqual(["./open.ts openInstall"]);
    expect(sorted(Object.keys(types))).toEqual(sorted(Object.keys(TYPES)));
    for (const [from, names] of Object.entries(TYPES)) {
      expect([from, sorted(types[from]!)]).toEqual([from, sorted(names)]);
    }
    expect(Object.keys(await import("../../src/core/install/index.ts"))).toEqual(["openInstall"]);
  });

  test("each group holds exactly its members, each the value its file declares", async () => {
    const handle = openInstall() as unknown as Record<string, () => Promise<object>>;
    expect(sorted(Object.keys(handle))).toEqual(sorted([...Object.keys(MEMBERS), "groups"]));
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
    // Every member is in one group, so several groups merge without a clash.
    expect(new Set(seen).size).toBe(seen.length);
    const several = await openInstall().groups("rulesBlock", "friction");
    expect(sorted(Object.keys(several))).toEqual(
      sorted(
        [MEMBERS["rulesBlock"]!, MEMBERS["friction"]!].flatMap((files) =>
          Object.values(files).flat(),
        ),
      ),
    );
  });

  test("loading the door loads the door and the opener, and only the entries of the server hold it", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const { loads } = measured.measurement;
    const door = loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(sorted(door.files)).toEqual([DOOR, OPEN]);
    const holders = [...loads].filter(([, load]) => [...load.files].includes(DOOR));
    expect(sorted(holders.map(([point]) => point))).toEqual([
      DOOR,
      // The tools open a group on demand, so the entries of the server hold the two light files.
      "src/mcp/index.ts",
      "src/mcp/server.ts",
      "src/mcp/tools.ts",
    ]);
  });

  test("the check of a connection loads on demand alone", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const holders = [...measured.measurement.loads]
      .filter(([, load]) => [...load.files].includes(`${UNIT}/wire-probe.ts`))
      .map(([point]) => point);
    // Neither the server, a hook nor a command is among them: a command
    // reaches the check through a group of the door, and the readiness report
    // loads it once a host is recorded.
    expect(sorted(holders)).toEqual([`${UNIT}/connection-check.ts`, `${UNIT}/wire-probe.ts`]);
  });

  test("each group method imports exactly its files, literally, and the opener nothing else", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(join(REPO, OPEN));
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...Object.keys(MEMBERS), "groups"]));
    expect(sorted(importsByMethod.keys())).toEqual(sorted(Object.keys(MEMBERS)));
    for (const [method, specifiers] of importsByMethod) {
      expect([method, sorted(specifiers)]).toEqual([method, sorted(Object.keys(MEMBERS[method]!))]);
    }
  });

  test("the command dispatcher reaches install only through the door", () => {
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
        specifier.text.includes("core/install/")
      ) {
        reached.add(specifier.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed(DISPATCHER));
    expect([...reached]).toEqual(["../core/install/index.ts"]);
  });
});
