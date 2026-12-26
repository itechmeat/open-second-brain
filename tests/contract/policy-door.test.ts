/**
 * The door of `core/brain/policy`: the exact value and type names
 * `src/core/brain/policy/index.ts` exports, the file each name is
 * forwarded from, the whole-statement form of its type exports, its
 * handle groups and a private name it keeps out, checked by compiling a
 * synthetic consumer in a temporary directory.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { sourceProgram } from "../helpers/source-program.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mkTemp = tempDirs();

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = join(REPO, "src", "core", "brain", "policy", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

/** The inventory of the design section "Door", widened by the three types its consumers need. */
const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./open.ts": {
    values: ["openPolicy"],
    types: [
      "PolicyBindingGroup",
      "PolicyBoardSettingsGroup",
      "PolicyCheckpointGroup",
      "PolicyDiagnosticSettingsGroup",
      "PolicyDiagnosticSignalsGroup",
      "PolicyContext",
      "PolicyGroupName",
      "PolicyGroupsOf",
      "PolicyHandle",
      "PolicyScopeGroup",
      "PolicySettingReadsGroup",
      "PolicySettingsImportGroup",
      "PolicyDreamSettingsGroup",
      "PolicyUpkeepSettingsGroup",
      "RulePolicyPort",
    ],
  },
  "./safeguard.ts": {
    values: [
      "OPERATION",
      "SAFEGUARD_DEFAULT_TIMEOUT_SECONDS",
      "SafeguardAbortError",
      "SafeguardTimeoutError",
      "createSafeguard",
      "resolveSafeguardTimeoutMs",
    ],
    types: ["Operation", "Safeguard"],
  },
  "./protect-targets.ts": {
    values: ["PROTECT_TARGETS", "isProtectTarget"],
    types: ["ProtectTarget"],
  },
  "./permissions/document.ts": {
    values: [],
    types: ["PermissionAction", "PermissionsDocument"],
  },
  "./permissions/ledger.ts": {
    values: [],
    types: ["DecisionLedgerFilter", "DecisionLedgerRow"],
  },
  "./settings-write.ts": {
    values: [],
    types: ["BrainSettingView", "BrainSettingWrite"],
  },
  "./protect.ts": { values: [], types: ["ProtectCompute", "UnprotectResult"] },
  "./signals/consent.ts": { values: [], types: ["LaneConsentVerdict", "RepairConsent"] },
  "./vault-scope/defaults.ts": { values: [], types: ["VaultPathRule", "VaultScopeRules"] },
  "./vault-scope/index.ts": { values: [], types: ["InspectResult", "VaultScope"] },
  "./write-gate.ts": { values: [], types: ["ReviewLane"] },
  "./permissions/resolve.ts": { values: [], types: ["PermissionDecision", "PermissionSubject"] },
  "./signals/naming.ts": { values: [], types: ["DoctorIssueNaming"] },
  "./embedding-sunset.ts": { values: [], types: ["EmbeddingSunsetDeclaration"] },
  "./blocks/lessons.ts": { values: [], types: ["LessonsPromotionScopesResolution"] },
  "./settings-names.ts": { values: [], types: ["BrainSettingErrorCode"] },
};

const VALUE_COUNT = 9;
const TYPE_COUNT = 39;

/** A name an inner file of the module exports and the door keeps out. */
const PRIVATE_NAME = "loadPermissionsDocument";
const PRIVATE_FILE = join(REPO, "src", "core", "brain", "policy", "permissions", "document.ts");

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
const expectedValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const expectedTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));

const GROUPS: Readonly<Record<string, ReadonlyArray<string>>> = {
  settings: [
    "BRAIN_HEALTH_DEFAULTS",
    "BRAIN_LINK_GRAPH_DEFAULTS",
    "BrainConfigError",
    "BrainSettingError",
    "DEFAULT_BRAIN_CONFIG",
    "REVIEW_LANE",
    "brainSettingsFromStore",
    "getBrainSetting",
    "listBrainSettings",
    "loadBrainConfig",
    "loadBrainConfigDetailed",
    "loadBrainConfigDetailedAt",
    "loadIntegrityConfigSafe",
    "loadIntegrityConfigForWrite",
    "getBrainSettingAt",
    "carryOverBrainSetting",
    "resolveLessonsPromotionScopes",
    "resolveWriteApprovalLane",
    "loadGuardrailsConfigSafe",
    "loadNotesConfigSafe",
    "parseSettingValue",
    "resolveLinkGraph",
    "resolveSettingName",
    "setBrainSetting",
    "setBrainSettingAt",
    "unsetBrainSetting",
    "unsetBrainSettingAt",
    "writeSharedSettingEntries",
  ],
  permissions: [
    "PermissionsDocumentError",
    "loadPermissionsDocumentFor",
    "loadPermissionsDocumentForAt",
    "resolvePermission",
  ],
  ledger: ["appendDecisionLedger", "appendDecisionLedgerAt", "queryDecisionLedger"],
  freeze: ["assertVaultNotFrozen", "freezeVault", "readFreezeMarker", "unfreezeVault"],
  protection: [
    "BrainProtectError",
    "applyProtect",
    "computeProtect",
    "computeUnprotect",
    "guardBrainContextSnippet",
    "printSnippet",
    "unprotect",
  ],
  scope: [
    "admitToIndex",
    "inspectPath",
    "inspectPathAt",
    "matchScope",
    "mayDescend",
    "pathCovers",
    "resolveVaultScope",
    "resolveVaultScopeAt",
    "walkVaultScope",
    "walkVaultScopePaths",
  ],
  binding: [
    "GovernedPathWriteRefusedError",
    "checkWriteBinding",
    "governCallerNamedWritePath",
    "resolveWriteBinding",
    "writeBindingAdmits",
  ],
  settingReads: [
    "commandFindings",
    "commandsOfMachine",
    "loadBrainConfig",
    "loadFeedbackDefaultScopeSafe",
    "loadGuardrailsConfigSafe",
    "loadInstallBlockSafe",
    "loadIntegrityConfigSafe",
    "loadTemporalConfigSafe",
    "readBrainCommand",
    "readBrainSettingsFromStore",
    "readSettingsInStore",
  ],
  settingsImport: [
    "BRAIN_YAML_KEYS",
    "DEFAULT_BRAIN_CONFIG",
    "PERMISSIONS_DOCUMENT_REL",
    "PERMISSIONS_DOCUMENT_SETTING",
    "brainConfigKey",
    "brainKeyHome",
    "legacyPermissionsConflict",
    "storedPermissionsText",
  ],
  checkpoint: ["throwIfAborted"],
  dreamSettings: ["loadBrainConfig", "resolveGuardrails"],
  boardSettings: [
    "BrainSettingError",
    "setBrainSetting",
    "storeSettingEntriesPrivate",
    "unsetBrainSetting",
    "writeStoreSettingEntries",
  ],
  upkeepSettings: [
    "BRAIN_STORAGE_DEFAULTS",
    "KeyIndexCollector",
    "MachineConfigUnreadableError",
    "STORE_SETTINGS_SOURCE",
    "brainConfigExists",
    "capOutput",
    "loadBrainConfig",
    "loadBrainConfigDetailedAt",
    "loadMaintenanceConfigSafe",
    "loadStorageConfigSafe",
    "parseStorageBlock",
    "readRawBrainSettingsFromStore",
    "readSettingsInStore",
    "resolveHealth",
    "resolveStorage",
  ],
  diagnosticSettings: [
    "BRAIN_SESSION_PAYLOAD_DEFAULTS",
    "INJECT_BUDGET_CHARS_DEFAULT",
    "PERMISSIONS_DOCUMENT_REL",
    "PERMISSIONS_SETTING_LABEL",
    "PermissionsDocumentError",
    "STORE_SETTINGS_SOURCE",
    "brainConfigExists",
    "commandFindings",
    "denyRulesOutside",
    "loadBrainConfig",
    "loadBrainConfigDetailedAt",
    "loadPermissionsDocument",
    "loadPermissionsDocumentForAt",
    "readSettingsInStore",
    "resolveEmbeddingSunsetDeclaration",
    "resolveHealth",
    "resolveLessonsPromotionScopes",
    "resolveSessionPayloadPolicy",
    "resolveStorage",
    "resolveVaultScopeAt",
    "storedPermissionsText",
    "walkVaultScopeAt",
  ],
  diagnosticSignals: ["REPAIR_CODE", "resolveSignal"],
  attestationSignals: ["ATTESTATIONS_ABSENT_CODE", "ATTESTATION_STORE_DAMAGED_CODE"],
  catchupLimits: ["LOG_CATCHUP_MAX_CHARS", "LOG_CATCHUP_MAX_LINES"],
};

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

const MISSING_EXPORT = [2305, 2724];
const doorSpecifier = JSON.stringify(DOOR);

const COMPILE_CASES = [
  {
    name: "door-neighbour",
    source: `import { openPolicy, createSafeguard } from ${doorSpecifier};
import type { PolicyContext, PermissionSubject, ProtectTarget } from ${doorSpecifier};
export const use = (c: PolicyContext, s: PermissionSubject, t: ProtectTarget) => [openPolicy(c), createSafeguard({ operation: "dream" }), s.agent, t];`,
    codes: [] as ReadonlyArray<number>,
  },
  {
    name: "private-inner",
    source: `import { ${PRIVATE_NAME} } from ${doorSpecifier};\nexport { ${PRIVATE_NAME} };`,
    codes: MISSING_EXPORT,
  },
];

function compileCases(): Map<string, number[]> {
  const dir = mkTemp("o2b-policy-door-compile-");
  const files = COMPILE_CASES.map((c) => {
    const file = join(dir, `${c.name}.ts`);
    writeFileSync(file, `${c.source}\n`);
    return file;
  });
  const program = sourceProgram(files);
  const codes = new Map<string, number[]>();
  for (const [index, file] of files.entries()) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile === undefined) throw new Error(`not compiled: ${file}`);
    codes.set(
      COMPILE_CASES[index]!.name,
      [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
      ].map((d) => d.code),
    );
  }
  return codes;
}

describe("the door of core/brain/policy", () => {
  test(`the inventory holds ${VALUE_COUNT} values and ${TYPE_COUNT} types`, () => {
    expect([expectedValues.length, expectedTypes.length]).toEqual([VALUE_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its values and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of [...forwarded.values, ...forwarded.types]) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("the surface check rejects an extra export, an inline type modifier and a local statement", () => {
    const dir = mkTemp("o2b-policy-door-synthetic-");
    const door = (name: string, text: string): string => {
      const path = join(dir, `${name}.ts`);
      writeFileSync(path, text);
      return path;
    };
    const extra = doorStatements(
      door("extra", `export { resetFreezeMarkerCache } from "./safeguard.ts";\n`),
    );
    expect(extra.values).toEqual(["resetFreezeMarkerCache"]);
    expect(expectedValues).not.toContain("resetFreezeMarkerCache");
    expect(() =>
      doorStatements(door("inline", 'export { type PolicyHandle } from "./open.ts";\n')),
    ).toThrow(/inline type modifier/);
    expect(() => doorStatements(door("local", "export const local = 1;\n"))).toThrow(
      /only named re-exports/,
    );
  });

  test("every type name is a type only, and every value statement carries a value", () => {
    const program = sourceProgram([DOOR]);
    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(DOOR)!)!;
    const meanings = new Map<string, ts.SymbolFlags>();
    for (const exported of checker.getExportsOfModule(symbol)) {
      const target =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      meanings.set(exported.name, target.flags);
    }
    for (const name of expectedValues) {
      expect([name, (meanings.get(name) ?? 0) & ts.SymbolFlags.Value]).not.toEqual([name, 0]);
    }
    for (const name of expectedTypes) {
      const flags = meanings.get(name) ?? 0;
      expect([name, flags & ts.SymbolFlags.Value, (flags & ts.SymbolFlags.Type) !== 0]).toEqual([
        name,
        0,
        true,
      ]);
    }
  });

  test("a consumer of a private name fails to type-check, its neighbour passes", () => {
    // The probe is a real inner export, so its refusal is the door's doing.
    expect(readFileSync(PRIVATE_FILE, "utf8")).toContain(`export function ${PRIVATE_NAME}(`);
    const codes = compileCases();
    for (const c of COMPILE_CASES) {
      const got = codes.get(c.name) ?? [];
      if (c.codes.length === 0) {
        expect([c.name, got]).toEqual([c.name, []]);
      } else {
        expect([c.name, got.length]).toEqual([c.name, 1]);
        expect([c.name, c.codes.includes(got[0]!)]).toEqual([c.name, true]);
      }
    }
  });

  test("the members of the read groups answer as the functions of their owners do", async () => {
    const dir = mkTemp("o2b-policy-door-reads-");
    const [vault, configPath] = [join(dir, "vault"), join(dir, "config.yaml")];
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
    const settings =
      'schema_version: 1\nstorage:\n  warn_percent: 61\nmaintenance:\n  window: "1-5"\n' +
      "hygiene:\n  resolver_cmd: ./resolve.sh\n";
    writeFileSync(join(vault, "Brain", "_brain.yaml"), settings);
    const root = join(REPO, "src", "core", "brain", "policy");
    const [load, source, keys, storage, health, safeguard, active, sessions, embeddings] =
      await Promise.all(
        [
          "load.ts",
          "settings-source.ts",
          "key-index.ts",
          "blocks/storage.ts",
          "blocks/health.ts",
          "safeguard.ts",
          "blocks/active.ts",
          "blocks/sessions.ts",
          "blocks/embeddings.ts",
        ].map((file) => import(join(root, file))),
      );
    const [stored, document, legacy, lessons, codes, registry, scope] = await Promise.all(
      [
        "permissions/document-source.ts",
        "permissions/document.ts",
        "permissions/legacy-conflict.ts",
        "blocks/lessons.ts",
        "signals/codes.ts",
        "signals/registry.ts",
        "vault-scope/index.ts",
      ].map((file) => import(join(root, file))),
    );
    const owners: Readonly<Record<string, unknown>> = {
      ...load,
      ...source,
      ...keys,
      ...storage,
      ...health,
      ...safeguard,
      ...active,
      ...sessions,
      ...embeddings,
      ...stored,
      ...document,
      ...legacy,
      ...lessons,
      ...codes,
      ...registry,
      ...scope,
      loadBrainConfigDetailedAt: load.loadBrainConfigDetailed,
      readSettingsInStore: load.brainSettingsFromStore,
      loadPermissionsDocumentForAt: stored.loadPermissionsDocumentFor,
      resolveVaultScopeAt: scope.resolveVaultScope,
      walkVaultScopeAt: scope.walkVaultScope,
    };
    const config = load.loadBrainConfig(vault, configPath);
    const calls: Readonly<Record<string, ReadonlyArray<unknown>>> = {
      brainConfigExists: [vault, configPath],
      capOutput: ["abcdef", 3],
      commandFindings: [vault, configPath],
      commandsOfMachine: [configPath],
      denyRulesOutside: [null, null, () => {}],
      loadBrainConfig: [vault, configPath],
      loadBrainConfigDetailedAt: [vault, configPath],
      loadFeedbackDefaultScopeSafe: [vault, configPath],
      loadGuardrailsConfigSafe: [vault, configPath],
      loadInstallBlockSafe: [vault, configPath],
      loadIntegrityConfigSafe: [vault, configPath],
      loadMaintenanceConfigSafe: [vault, configPath],
      loadPermissionsDocument: [vault, () => {}],
      loadPermissionsDocumentForAt: [vault, configPath, () => {}],
      loadStorageConfigSafe: [vault, configPath],
      loadTemporalConfigSafe: [vault, configPath],
      parseStorageBlock: [
        {
          obj: { storage: { warn_percent: 7 } },
          source: "s",
          warnings: [],
          keys: new keys.KeyIndexCollector(),
        },
      ],
      readBrainCommand: ["hygiene.resolver_cmd", vault, configPath],
      readBrainSettingsFromStore: [{ configPath }],
      readRawBrainSettingsFromStore: [{ configPath }],
      readSettingsInStore: [vault, configPath],
      resolveEmbeddingSunsetDeclaration: [config],
      resolveHealth: [config],
      resolveLessonsPromotionScopes: [configPath, {}],
      resolveSessionPayloadPolicy: [config],
      resolveSignal: ["no-such-code"],
      resolveStorage: [config],
      resolveVaultScopeAt: [vault, configPath],
      storedPermissionsText: [configPath],
      walkVaultScopeAt: [vault, scope.resolveVaultScope(vault, configPath)],
    };
    const answer = (fn: unknown, args: ReadonlyArray<unknown>): unknown => {
      try {
        const value = (fn as (...a: ReadonlyArray<unknown>) => unknown)(...args);
        return {
          value:
            value instanceof Object && Symbol.iterator in value
              ? [...(value as Iterable<unknown>)]
              : value,
        };
      } catch (err) {
        return { refused: [(err as Error).name, (err as Error).message] };
      }
    };
    const handle = openPolicy({ vault: null, configPath: "unused" });
    const called = new Set<string>();
    for (const group of [
      await handle.settingReads(),
      await handle.upkeepSettings(),
      await handle.diagnosticSettings(),
      await handle.diagnosticSignals(),
      await handle.attestationSignals(),
      await handle.catchupLimits(),
    ]) {
      for (const [name, member] of Object.entries(group)) {
        const owner = owners[name];
        expect([name, owner === undefined]).toEqual([name, false]);
        if (calls[name] === undefined) expect([name, member === owner]).toEqual([name, true]);
        else {
          called.add(name);
          expect([name, answer(member, calls[name])]).toEqual([name, answer(owner, calls[name])]);
        }
      }
    }
    expect([...called].toSorted()).toEqual(Object.keys(calls).toSorted());
    expect((await handle.upkeepSettings()).resolveStorage(config).warn_percent).toBe(61);
    handle.close();
  });

  test("the handle has thirteen promise groups, close and the exact group members", async () => {
    const handle = openPolicy({ vault: null, configPath: "/nonexistent/config.yaml" });
    expect(sorted(Object.keys(handle))).toEqual(
      sorted([
        "settings",
        "permissions",
        "ledger",
        "freeze",
        "protection",
        "scope",
        "binding",
        "settingReads",
        "settingsImport",
        "checkpoint",
        "dreamSettings",
        "boardSettings",
        "upkeepSettings",
        "diagnosticSettings",
        "diagnosticSignals",
        "attestationSignals",
        "catchupLimits",
        "rulePolicy",
        "groups",
        "close",
      ]),
    );
    for (const [groupName, members] of Object.entries(GROUPS)) {
      const opened = (handle as unknown as Record<string, () => Promise<Record<string, unknown>>>)[
        groupName
      ]!();
      expect(typeof opened.then).toBe("function");
      // oxlint-disable-next-line no-await-in-loop -- one group at a time, in order
      const group = await opened;
      expect([groupName, sorted(Object.keys(group))]).toEqual([groupName, sorted(members)]);
    }
    handle.close();
    await expect(handle.settings()).rejects.toThrow(/closed/);
  });

  test("groups loads the named groups together and refuses after close", async () => {
    const handle = openPolicy({ vault: null, configPath: "/nonexistent/config.yaml" });
    const joined = await handle.groups("scope", "binding");
    expect(sorted(Object.keys(joined))).toEqual(
      sorted([...GROUPS["scope"]!, ...GROUPS["binding"]!]),
    );
    expect(
      joined.resolveVaultScopeAt("/nonexistent/vault", "/nonexistent/config.yaml").source,
    ).toBe("defaults");
    handle.close();
    await expect(handle.groups("scope")).rejects.toThrow(/closed/);
  });

  test("the setting reads answer what the settings file declares and refuse one with an invalid value", async () => {
    const reads = await openPolicy({ vault: null, configPath: "unused" }).groups("settingReads");
    const vault = mkTemp("o2b-policy-door-reads-");
    const config = join(vault, "config.yaml");
    writeFileSync(config, `vault: "${vault}"\n`);
    expect(reads.loadInstallBlockSafe(vault, config)).toBeUndefined();
    expect(reads.loadBrainConfig(vault, config)).not.toHaveProperty("install");

    mkdirSync(join(vault, "Brain"));
    const settings = join(vault, "Brain", "_brain.yaml");
    writeFileSync(settings, "schema_version: 1\ninstall:\n  hook_timeout_seconds: 25\n");
    expect(reads.loadInstallBlockSafe(vault, config)).toEqual({ hook_timeout_seconds: 25 });
    expect(reads.loadBrainConfig(vault, config).install).toEqual({ hook_timeout_seconds: 25 });

    writeFileSync(settings, "schema_version: 1\ninstall:\n  hook_timeout_seconds: 0\n");
    expect(() => reads.loadInstallBlockSafe(vault, config)).toThrow(/hook_timeout_seconds/);
    expect(() => reads.loadBrainConfig(vault, config)).toThrow(/hook_timeout_seconds/);
  });
});
