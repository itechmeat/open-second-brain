/**
 * The door of `core/runtime`: `VALUES` and `TYPES` pin the names it exports,
 * each forwarded from the file that declares it. Loading the door loads seven
 * files of the module and none that starts a program for a caller, reads the
 * configuration or serves one command.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import * as runtime from "../../src/core/runtime/index.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/runtime";
const DOOR = `${UNIT}/index.ts`;

type Names = Readonly<Record<string, ReadonlyArray<string>>>;

const VALUES: Names = {
  "./connection-context.ts": [
    "CONNECTION_CHECK_ENV",
    "CONNECTION_CHECK_ON",
    "SHARED_SESSION_ONLY_ENV",
    "startedForCheck",
    "callerCwd",
    "callerEnv",
    "callerSpawnCwd",
    "callerSpawnEnv",
    "connectionFrom",
    "installConnectionScopedProcess",
    "runInConnection",
    "absoluteVaultRoot",
    "currentConnection",
    "boundCommandWaits",
    "waitingForCommand",
  ],
  "./host-facts.ts": [
    "RUNTIME_FACTS",
    "SESSION_RUNTIME_ID",
    "SESSION_RUNTIME_IDS",
    "TOOL_CEILING_KIND",
    "codexHome",
    "isSessionRuntimeId",
    "resolveSessionRoots",
    "resolveSessionRootsFor",
    "TOOL_CEILING_KINDS",
  ],
  "./load-permission-warnings.ts": [
    "loadAgentPrograms",
    "loadAnswerQuoteCheckModes",
    "loadCustomTasks",
    "loadDeviceConfig",
    "loadMarkdownNeutralizeMode",
    "loadPermissionWarnings",
    "loadPulseDispatcher",
    "loadSecretInvocation",
    "loadSessionRole",
    "loadVaultPathField",
  ],
  "./owner-acl.ts": ["restrictToOwner"],
  "./platform-dirs.ts": [
    "describeBaseDir",
    "processDirsEnv",
    "isWindows",
    "noVaultRoot",
    "userBinDir",
  ],
  "./process-alive.ts": ["collectBetweenSteps", "processAlive", "RUNNING_PROCESS"],
  "./process-identity.ts": [
    "ownAccount",
    "processFacts",
    "processStartIdentity",
    "readProcessFacts",
    "ownStartInstant",
  ],
};

const TYPES: Names = {
  "./connection-context.ts": ["ConnectionContext"],
  "./host-facts.ts": [
    "HostContext",
    "HostProbeSpec",
    "ResolvedSessionRoot",
    "SessionRuntimeId",
    "ToolCeilingKind",
  ],
  "./quote-check-modes.ts": ["AnswerQuoteCheckReads"],
  "./vault-path-field.ts": ["HostPathPolicySource"],
};

/** The doors of the kernel, which every file of the module may load. */
const KERNEL = ["src/core/fs/", "src/core/integrity/", "src/core/paths/", "src/core/text/"];

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function forwarded(): {
  values: Record<string, string[]>;
  types: Record<string, string[]>;
} {
  const values: Record<string, string[]> = {};
  const types: Record<string, string[]> = {};
  const source = ts.createSourceFile(
    DOOR,
    readFileSync(join(REPO, DOOR), "utf8"),
    ts.ScriptTarget.Latest,
  );
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error("a door holds only named re-exports");
    }
    const into = statement.isTypeOnly ? types : values;
    const from = statement.moduleSpecifier.text;
    for (const element of statement.exportClause.elements) {
      (into[from] ??= []).push(element.name.text);
    }
  }
  return { values, types };
}

const listed = (names: Names): string[] =>
  sorted(Object.entries(names).flatMap(([file, list]) => list.map((name) => `${file} ${name}`)));

describe("the door of core/runtime", () => {
  test("it exports the listed names, each from the file that declares it", async () => {
    const { values, types } = forwarded();
    expect(listed(values)).toEqual(listed(VALUES));
    expect(listed(types)).toEqual(listed(TYPES));
    const door = runtime as unknown as Record<string, unknown>;
    expect(sorted(Object.keys(door))).toEqual(sorted(Object.values(VALUES).flat()));
    for (const [file, names] of Object.entries(VALUES)) {
      const path = join(REPO, UNIT, file);
      const module = (await import(path)) as Record<string, unknown>;
      const text = readFileSync(path, "utf8");
      for (const name of names) {
        expect([name, door[name] === module[name]]).toEqual([name, true]);
        // A name the file only forwards belongs to another door.
        expect([name, new RegExp(`^export (const|function) ${name}\\b`, "m").test(text)]).toEqual([
          name,
          true,
        ]);
      }
    }
  });

  test("each loader answers the names its file declares", async () => {
    const LOADED = [
      [runtime.loadAgentPrograms, "run-program.ts", ["AGENT_PROGRAMS"]],
      [runtime.loadAnswerQuoteCheckModes, "quote-check-modes.ts", ["resolveAnswerQuoteCheckModes"]],
      [runtime.loadCustomTasks, "custom-task-host.ts", ["createCustomTaskRunner"]],
      [
        runtime.loadDeviceConfig,
        "device-config.ts",
        ["handBackDeviceTokens", "placeDeviceTokens", "removeDeviceTokens", "writeDeviceSettings"],
      ],
      [
        runtime.loadMarkdownNeutralizeMode,
        "markdown-neutralize-mode.ts",
        ["resolveMarkdownNeutralizeModeForProcess"],
      ],
      [runtime.loadPermissionWarnings, "permission-warnings.ts", ["permissionWarningSinkFor"]],
      [runtime.loadPulseDispatcher, "pulse-command.ts", ["pulseDispatcherHost"]],
      [runtime.loadSecretInvocation, "secret-invocation.ts", ["bindSecretInvocation"]],
      [
        runtime.loadSessionRole,
        "session-role.ts",
        ["REPORTING_LINE", "SESSION_ROLE_ENV", "isChildSession"],
      ],
      [
        runtime.loadVaultPathField,
        "vault-path-field.ts",
        ["foldHostHome", "hostPathReference", "vaultPathField"],
      ],
    ] as const;
    const loaders = Object.entries(runtime).filter(([name]) => name.startsWith("load"));
    expect(new Set(loaders.map(([, load]) => load))).toEqual(new Set(LOADED.map(([load]) => load)));
    for (const [load, file, names] of LOADED) {
      const answered = (await load()) as unknown as Record<string, unknown>;
      const declared = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, typeof declared[name]]).not.toEqual([name, "undefined"]);
        expect([name, answered[name] === declared[name]]).toEqual([name, true]);
      }
    }
  });

  test("loading it loads its seven files, and of the rest of the source the kernel alone", () => {
    // Every importer takes the door statically, so it is named as an entry here.
    const measured = measureTree(REPO, [DOOR]);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const load = measured.measurement.loads.get(DOOR);
    if (load === undefined) throw new Error("the door is no load point");
    const files = [...load.files];
    expect(sorted(files.filter((file) => file.startsWith(`${UNIT}/`)))).toEqual(
      sorted([DOOR, ...Object.keys(VALUES).map((file) => posix.join(UNIT, file))]),
    );
    expect(
      files.filter(
        (file) => !file.startsWith(`${UNIT}/`) && !KERNEL.some((unit) => file.startsWith(unit)),
      ),
    ).toEqual(["src/core/short-name.ts"]);
  });
});
