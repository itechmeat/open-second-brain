/**
 * The door of `core/serving`: `VALUES` and `TYPES` pin the names it exports,
 * each forwarded from the file that declares it. Loading the door loads light
 * files only: no transport, no token lookup and no part of the shared process.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import * as serving from "../../src/core/serving/index.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/serving";
const DOOR = `${UNIT}/index.ts`;

type Names = Readonly<Record<string, ReadonlyArray<string>>>;

const VALUES: Names = {
  "./drain-state.ts": ["DRAIN_DEADLINE_ENV", "DRAIN_STATE", "describeAbandonedRequests"],
  "./json-rpc.ts": [
    "INTERNAL_ERROR",
    "INVALID_PARAMS",
    "INVALID_REQUEST",
    "JSONRPC_VERSION",
    "METHOD_NOT_FOUND",
    "PARSE_ERROR",
  ],
  "./load-transports.ts": [
    "loadDiagnosticHost",
    "loadHttpTransport",
    "loadNetworkServer",
    "loadStdioTransport",
    "mcpTokenMinted",
  ],
  "./scopes.ts": ["TOOL_SCOPE", "TOOL_SCOPES", "isToolScope"],
  "./shared-socket.ts": [
    "HANDED_OVER_SOCKET_NAME",
    "SHARED_GC_TIMER_ENV",
    "SHARED_SERVER_SWITCH_ENV",
    "SHARED_STAND_IN_ENV",
    "SOCKET_PATH_MAX_BYTES",
    "configArgOf",
    "configForKey",
    "fnv1a64Hex",
    "forwarderBinaryOf",
    "handedOverSocketPath",
    "networkServerKnown",
    "pathsBeside",
    "privateFolder",
    "serverAddress",
    "sharedPaths",
    "sharedServerWanted",
    "sharedSocketDir",
    "sharedSocketKey",
  ],
  "./shared/load-shared.ts": [
    "findHandedOverProcesses",
    "loadSharedListener",
    "loadSharedLock",
    "loadSharedProtocol",
    "loadSharedWatchModule",
    "prepareSharedFolder",
    "sharedControlRequest",
  ],
  "./tool-profiles.ts": [
    "TOOL_PROFILES",
    "resolveLaunchProfile",
    "resolveToolProfile",
    "toolProfileNames",
  ],
  "./transport-contract.ts": ["TRANSPORT_NAME", "TransportAssemblyMissingError", "requireAssembly"],
};

const TYPES: Names = {
  "./drain-state.ts": ["DrainOutcome", "DrainState", "InFlightRequest"],
  "./http.ts": ["HttpServerHandle"],
  "./json-rpc.ts": [
    "JsonRpcErrorBody",
    "JsonRpcErrorCode",
    "JsonRpcErrorData",
    "JsonRpcNotification",
    "JsonRpcRequest",
    "JsonRpcResponse",
  ],
  "./load-transports.ts": ["HttpTransport"],
  "./network-server.ts": [
    "NetworkServerReadout",
    "NetworkServerRecord",
    "NetworkServiceNames",
    "NetworkServiceStart",
    "NetworkServiceState",
  ],
  "./scopes.ts": ["ToolScope"],
  "./serving-types.ts": ["McpFaultCounts", "RuntimeCapabilityWindow"],
  "./shared-socket.ts": ["ServerAddress", "SharedPaths"],
  "./shared/launch.ts": ["McpLaunch"],
  "./token-source.ts": ["TokenSourceContext"],
  "./tool-profiles.ts": ["ResolveToolProfileOptions", "ResolvedToolProfile", "ToolProfile"],
  "./transport-contract.ts": [
    "McpAssembly",
    "McpEndpoint",
    "RequestIdentity",
    "TransportName",
    "TransportResponses",
    "TransportRuntime",
    "TransportServerContext",
  ],
};

/** The files of the module that load only at their point of use. */
const HEAVY = ["drain.ts", "http.ts", "network-server.ts", "stdio.ts", "token-source.ts"].map(
  (f) => `${UNIT}/${f}`,
);
const LIGHT_SHARED = `${UNIT}/shared/load-shared.ts`;

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function forwarded(): { values: Record<string, string[]>; types: Record<string, string[]> } {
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

describe("the door of core/serving", () => {
  test("it exports the listed names, each from the file that declares it", async () => {
    const { values, types } = forwarded();
    expect(listed(values)).toEqual(listed(VALUES));
    expect(listed(types)).toEqual(listed(TYPES));
    const door = serving as unknown as Record<string, unknown>;
    expect(sorted(Object.keys(door))).toEqual(sorted(Object.values(VALUES).flat()));
    for (const [file, names] of Object.entries(VALUES)) {
      const module = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, name in module && door[name] === module[name]]).toEqual([name, true]);
      }
    }
  });

  test("loading it loads no transport, no token lookup and no part of the shared process", () => {
    // Every importer takes the door statically, so it is named as an entry here.
    const measured = measureTree(REPO, [DOOR]);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const load = measured.measurement.loads.get(DOOR);
    if (load === undefined) throw new Error("the door is no load point");
    const files = [...load.files];
    expect(files).toContain(DOOR);
    expect(files.filter((file) => HEAVY.includes(file))).toEqual([]);
    expect(files.filter((file) => file.startsWith(`${UNIT}/shared/`))).toEqual([LIGHT_SHARED]);
  });
});
