/**
 * The policy handle: one context, thirteen operation groups loaded on demand
 * and one owned run memo.
 *
 * `openPolicy(context)` is synchronous and reads nothing. Opening a handle
 * or loading a group resolves no store, writer, agent or device; each
 * operation checks the context fields it needs before effects. Every group
 * is loaded through literal dynamic imports of its own files, so loading
 * the door loads only the door, this opener, the synchronous safeguard
 * code and the protection target leaf. Close empties the owned memo, keeps
 * a borrowed store untouched, rejects further use including saved methods
 * and pending loads, and is safe to repeat.
 */

import type { PermissionWarningSink } from "./permissions/document.ts";
import type { StoreDescriptor } from "../../store-engine/index.ts";
import type { PolicyReadMemo } from "./read-memo.ts";
import type { BrainSettingError } from "./settings-names.ts";
import type { PermissionsDocumentError } from "./permissions/document.ts";
import type { BrainProtectError } from "./protect.ts";
import type { LoadBrainConfigResult } from "./load.ts";

/** The caller-supplied policy context. Agent and authority stay write arguments. */
export interface PolicyContext {
  /** The vault root, or explicit null on a machine with none. */
  readonly vault: string | null;
  /** The machine configuration path the caller resolved. */
  readonly configPath: string;
  /** A lent store handle; absent resolves the configured store when an operation runs. */
  readonly store?: StoreDescriptor;
  /** Returns the device id for a new freeze marker, or the empty string. */
  readonly deviceProvider?: () => string;
  /** The home directory the codex protection target writes under. */
  readonly home?: string;
  /** The clock a freeze uses when the operation supplies no instant. */
  readonly clock?: () => Date;
  /** The warning sink the permissions readers and settings candidate check report to. */
  readonly warn?: PermissionWarningSink;
}

/** The settings operation group. */
export interface PolicySettingsGroup {
  brainSettingsFromStore(): boolean;
  loadBrainConfigDetailed(): LoadBrainConfigResult;
  resolveSettingName(
    raw: string,
  ): ReturnType<typeof import("./settings-names.ts").resolveSettingName>;
  parseSettingValue(raw: string): unknown;
  getBrainSetting(name: string): ReturnType<typeof import("./settings-write.ts").getBrainSetting>;
  listBrainSettings(): ReturnType<typeof import("./settings-write.ts").listBrainSettings>;
  setBrainSetting(
    write: Omit<
      import("./settings-write.ts").BrainSettingsWriteContext,
      "vault" | "configPath" | "store" | "warn"
    >,
    name: string,
    value: unknown,
  ): ReturnType<typeof import("./settings-write.ts").setBrainSetting>;
  unsetBrainSetting(
    write: Omit<
      import("./settings-write.ts").BrainSettingsWriteContext,
      "vault" | "configPath" | "store" | "warn"
    >,
    name: string,
  ): ReturnType<typeof import("./settings-write.ts").unsetBrainSetting>;
  BrainSettingError: typeof BrainSettingError;
  /** Read and validate the settings of a vault; throws on a missing or invalid file. */
  loadBrainConfig: typeof import("./load.ts").loadBrainConfig;
  /** The guardrails block, or its defaults when the configuration file is absent. */
  loadGuardrailsConfigSafe: typeof import("./load.ts").loadGuardrailsConfigSafe;
  /** Write entries of list settings of the shared partition in one commit (store mode). */
  writeSharedSettingEntries: typeof import("./settings-write.ts").writeSharedSettingEntries;
  /** The settings a vault without a configuration file reads. */
  DEFAULT_BRAIN_CONFIG: typeof import("./defaults.ts").DEFAULT_BRAIN_CONFIG;
  /** Explicit-context detailed settings read for another vault or path. */
  loadBrainConfigDetailedAt: typeof import("./load.ts").loadBrainConfigDetailed;
  /** Explicit-context safe integrity read. */
  loadIntegrityConfigSafe: typeof import("./load.ts").loadIntegrityConfigSafe;
  /** Explicit-context integrity read for writes. */
  loadIntegrityConfigForWrite: typeof import("./load.ts").loadIntegrityConfigForWrite;
  /** Explicit-context brain setting read. */
  getBrainSettingAt: (
    vault: string | null,
    configPath: string,
    name: string,
  ) => ReturnType<typeof import("./settings-write.ts").getBrainSetting>;
  /** Explicit-context setting write; the context names the vault, the authority and the agent. */
  setBrainSettingAt: typeof import("./settings-write.ts").setBrainSetting;
  /** Explicit-context removal of a setting. */
  unsetBrainSettingAt: typeof import("./settings-write.ts").unsetBrainSetting;
  /** Explicit-context carry-over of a legacy setting. */
  carryOverBrainSetting: typeof import("./settings-write.ts").carryOverBrainSetting;
  /** The explicit promotion scope resolution of the lessons block. */
  resolveLessonsPromotionScopes: typeof import("./blocks/lessons.ts").resolveLessonsPromotionScopes;
  /** The explicit write-approval lane resolution of the write gate. */
  resolveWriteApprovalLane: typeof import("./write-gate.ts").resolveWriteApprovalLane;
  /** Explicit-context notes block read, or its defaults when the file is absent. */
  loadNotesConfigSafe: typeof import("./load.ts").loadNotesConfigSafe;
  /** The health block defaults. */
  BRAIN_HEALTH_DEFAULTS: typeof import("./blocks/health.ts").BRAIN_HEALTH_DEFAULTS;
  /** The settings failure class. */
  BrainConfigError: typeof import("../../paths/index.ts").BrainConfigError;
  /** The review lanes of the write gate. */
  REVIEW_LANE: typeof import("./write-gate.ts").REVIEW_LANE;
  /** The resolved link graph block of a settings value. */
  resolveLinkGraph: typeof import("./blocks/link-graph.ts").resolveLinkGraph;
  /** The link graph block defaults. */
  BRAIN_LINK_GRAPH_DEFAULTS: typeof import("./blocks/link-graph.ts").BRAIN_LINK_GRAPH_DEFAULTS;
}

/** The permissions operation group. */
export interface PolicyPermissionsGroup {
  loadPermissionsDocumentFor(): ReturnType<
    typeof import("./permissions/document-source.ts").loadPermissionsDocumentFor
  >;
  /** Explicit-context permissions document read for another vault or path. */
  loadPermissionsDocumentForAt: typeof import("./permissions/document-source.ts").loadPermissionsDocumentFor;
  resolvePermission: typeof import("./permissions/resolve.ts").resolvePermission;
  PermissionsDocumentError: typeof PermissionsDocumentError;
}

/** The decision ledger operation group. */
export interface PolicyLedgerGroup {
  appendDecisionLedger(
    row: import("./permissions/ledger.ts").DecisionLedgerRow,
  ): import("./permissions/ledger.ts").DecisionLedgerAppendResult;
  /** Explicit-context ledger append for another vault. */
  appendDecisionLedgerAt: typeof import("./permissions/ledger.ts").appendDecisionLedger;
  queryDecisionLedger(
    filter?: import("./permissions/ledger.ts").DecisionLedgerFilter,
  ): import("./permissions/ledger.ts").DecisionLedgerRow[];
}

/** The freeze operation group. */
export interface PolicyFreezeGroup {
  freezeVault(
    opts: Omit<import("./freeze.ts").FreezeVaultOptions, "deviceProvider" | "now"> & {
      readonly now?: Date;
    },
  ): import("./freeze.ts").FreezeVaultResult;
  unfreezeVault(
    opts: import("./freeze.ts").UnfreezeVaultOptions,
  ): import("./freeze.ts").UnfreezeVaultResult;
  readFreezeMarker(): import("../freeze-marker.ts").FreezeMarker | null;
  assertVaultNotFrozen(): void;
}

/** The protection operation group. */
export interface PolicyProtectionGroup {
  printSnippet(opts: {
    readonly target: import("./protect-targets.ts").ProtectTarget;
  }): import("./protect.ts").RenderedSnippet;
  computeProtect(opts: {
    readonly target: import("./protect-targets.ts").ProtectTarget;
    readonly approved?: import("./protect.ts").ProtectCompute;
  }): import("./protect.ts").ProtectCompute;
  applyProtect(opts: {
    readonly target: import("./protect-targets.ts").ProtectTarget;
    readonly approved?: import("./protect.ts").ProtectCompute;
  }): import("./protect.ts").ApplyResult;
  computeUnprotect(opts: {
    readonly target: import("./protect-targets.ts").ProtectTarget;
    readonly approved?: import("./protect.ts").ProtectCompute;
  }): import("./protect.ts").ProtectCompute;
  unprotect(opts: {
    readonly target: import("./protect-targets.ts").ProtectTarget;
    readonly approved?: import("./protect.ts").ProtectCompute;
  }): import("./protect.ts").UnprotectResult;
  BrainProtectError: typeof BrainProtectError;
  /** Guard a snippet before it enters an agent context. */
  guardBrainContextSnippet: typeof import("./safety/context-guard.ts").guardBrainContextSnippet;
}

/** The vault scope operation group. */
export interface PolicyScopeGroup {
  resolveVaultScope(): ReturnType<typeof import("./vault-scope/index.ts").resolveVaultScope>;
  walkVaultScope(
    scope: ReturnType<typeof import("./vault-scope/index.ts").resolveVaultScope>,
  ): ReturnType<typeof import("./vault-scope/index.ts").walkVaultScope>;
  inspectPath(
    relPath: string,
    scope: ReturnType<typeof import("./vault-scope/index.ts").resolveVaultScope>,
  ): ReturnType<typeof import("./vault-scope/index.ts").inspectPath>;
  /** Match one vault-relative path against resolved scope rules. */
  matchScope: typeof import("./vault-scope/index.ts").matchScope;
  /** Whether a walk may descend into a vault-relative directory. */
  mayDescend: typeof import("./vault-scope/index.ts").mayDescend;
  /** Whether a path prefix covers a vault-relative path. */
  pathCovers: typeof import("./vault-scope/defaults.ts").pathCovers;
  /** The vault scope of an explicit vault and configuration path. */
  resolveVaultScopeAt: typeof import("./vault-scope/index.ts").resolveVaultScope;
  /** Inspect one path against a resolved scope of an explicit vault. */
  inspectPathAt: typeof import("./vault-scope/index.ts").inspectPath;
  /** The vault-relative paths of the pages a resolved scope of an explicit vault includes. */
  walkVaultScopePaths: typeof import("./vault-scope/index.ts").walkVaultScopePaths;
  /** Whether the index admits a vault-relative path, and why not. */
  admitToIndex: typeof import("./vault-scope/index-admission.ts").admitToIndex;
}

/**
 * The setting reads of an explicit vault and configuration path: a read
 * group that loads no settings writer.
 */
export interface PolicySettingReadsGroup {
  /** Read and validate the settings of a vault; throws on a missing or invalid file. */
  loadBrainConfig: typeof import("./load.ts").loadBrainConfig;
  /** The `install:` block as declared, or `undefined`; throws on settings that cannot be read. */
  loadInstallBlockSafe: typeof import("./load.ts").loadInstallBlockSafe;
  /** The guardrails block, or its defaults when the configuration file is absent. */
  loadGuardrailsConfigSafe: typeof import("./load.ts").loadGuardrailsConfigSafe;
  /** The temporal block, or its defaults when the configuration file is absent. */
  loadTemporalConfigSafe: typeof import("./load.ts").loadTemporalConfigSafe;
  /** The configured default scope of a feedback, when one is set. */
  loadFeedbackDefaultScopeSafe: typeof import("./load.ts").loadFeedbackDefaultScopeSafe;
  /** Explicit-context safe integrity read. */
  loadIntegrityConfigSafe: typeof import("./load.ts").loadIntegrityConfigSafe;
  /** The settings the store holds for a vault, with the source they came from. */
  readBrainSettingsFromStore: typeof import("./settings-source.ts").readBrainSettingsFromStore;
  /** Whether the settings of an explicit vault are read from its store. */
  readSettingsInStore: typeof import("./load.ts").brainSettingsFromStore;
  /** The command a setting names on this machine, and why one the brain names was not taken. */
  readBrainCommand: typeof import("./load.ts").readBrainCommand;
  /** The lines and records that name a command, in the brain and on this machine. */
  commandFindings: typeof import("./load.ts").commandFindings;
  /** The lines of the machine config that name a command, with the command. */
  commandsOfMachine: typeof import("./settings-source.ts").commandsOfMachine;
}

/**
 * What the import of a vault's `_brain.yaml` and `_permissions.yaml` into
 * the store reads: the shipped defaults, the home of each key and the
 * permissions document. A read group that loads no settings writer.
 */
export interface PolicySettingsImportGroup
  extends
    Pick<typeof import("./defaults.ts"), "DEFAULT_BRAIN_CONFIG">,
    Pick<
      typeof import("./permissions/document.ts"),
      "PERMISSIONS_DOCUMENT_REL" | "PERMISSIONS_DOCUMENT_SETTING"
    >,
    Pick<
      typeof import("./settings-keys.ts"),
      "BRAIN_YAML_KEYS" | "brainConfigKey" | "brainKeyHome"
    >,
    Pick<typeof import("./permissions/legacy-conflict.ts"), "legacyPermissionsConflict">,
    Pick<typeof import("./permissions/document-source.ts"), "storedPermissionsText"> {}

/**
 * What a dream pass reads of the settings: a read group that loads no
 * settings writer.
 */
export interface PolicyDreamSettingsGroup {
  /** Read and validate the settings of a vault; throws on a missing or invalid file. */
  loadBrainConfig: typeof import("./load.ts").loadBrainConfig;
  /** The resolved guardrails block of a settings value. */
  resolveGuardrails: typeof import("./blocks/guardrails.ts").resolveGuardrails;
}

/** The cancellation check of a running operation. */
export interface PolicyCheckpointGroup {
  /** Throw when the signal is aborted, naming the operation. */
  throwIfAborted: typeof import("./safeguard.ts").throwIfAborted;
}

/** What upkeep reads of the settings: a read group that loads no settings writer. */
export interface PolicyUpkeepSettingsGroup {
  brainConfigExists: typeof import("./load.ts").brainConfigExists;
  loadBrainConfig: typeof import("./load.ts").loadBrainConfig;
  loadBrainConfigDetailedAt: typeof import("./load.ts").loadBrainConfigDetailed;
  loadMaintenanceConfigSafe: typeof import("./load.ts").loadMaintenanceConfigSafe;
  loadStorageConfigSafe: typeof import("./load.ts").loadStorageConfigSafe;
  readSettingsInStore: typeof import("./load.ts").brainSettingsFromStore;
  MachineConfigUnreadableError: typeof import("./settings-source.ts").MachineConfigUnreadableError;
  STORE_SETTINGS_SOURCE: typeof import("./settings-source.ts").STORE_SETTINGS_SOURCE;
  readRawBrainSettingsFromStore: typeof import("./settings-source.ts").readRawBrainSettingsFromStore;
  KeyIndexCollector: typeof import("./key-index.ts").KeyIndexCollector;
  BRAIN_STORAGE_DEFAULTS: typeof import("./blocks/storage.ts").BRAIN_STORAGE_DEFAULTS;
  parseStorageBlock: typeof import("./blocks/storage.ts").parseStorageBlock;
  resolveStorage: typeof import("./blocks/storage.ts").resolveStorage;
  resolveHealth: typeof import("./blocks/health.ts").resolveHealth;
  capOutput: typeof import("./safeguard.ts").capOutput;
}

/** What the checks of a brain read of the settings, the permissions and the signals. */
export interface PolicyDiagnosticSettingsGroup {
  brainConfigExists: typeof import("./load.ts").brainConfigExists;
  loadBrainConfig: typeof import("./load.ts").loadBrainConfig;
  loadBrainConfigDetailedAt: typeof import("./load.ts").loadBrainConfigDetailed;
  readSettingsInStore: typeof import("./load.ts").brainSettingsFromStore;
  /** The lines and records that name a command, in the brain and on this machine. */
  commandFindings: typeof import("./load.ts").commandFindings;
  STORE_SETTINGS_SOURCE: typeof import("./settings-source.ts").STORE_SETTINGS_SOURCE;
  resolveHealth: typeof import("./blocks/health.ts").resolveHealth;
  resolveStorage: typeof import("./blocks/storage.ts").resolveStorage;
  INJECT_BUDGET_CHARS_DEFAULT: typeof import("./blocks/active.ts").INJECT_BUDGET_CHARS_DEFAULT;
  BRAIN_SESSION_PAYLOAD_DEFAULTS: typeof import("./blocks/sessions.ts").BRAIN_SESSION_PAYLOAD_DEFAULTS;
  resolveLessonsPromotionScopes: typeof import("./blocks/lessons.ts").resolveLessonsPromotionScopes;
  resolveSessionPayloadPolicy: typeof import("./blocks/sessions.ts").resolveSessionPayloadPolicy;
  resolveEmbeddingSunsetDeclaration: typeof import("./blocks/embeddings.ts").resolveEmbeddingSunsetDeclaration;
  PERMISSIONS_SETTING_LABEL: typeof import("./permissions/document-source.ts").PERMISSIONS_SETTING_LABEL;
  loadPermissionsDocumentForAt: typeof import("./permissions/document-source.ts").loadPermissionsDocumentFor;
  storedPermissionsText: typeof import("./permissions/document-source.ts").storedPermissionsText;
  PERMISSIONS_DOCUMENT_REL: typeof import("./permissions/document.ts").PERMISSIONS_DOCUMENT_REL;
  PermissionsDocumentError: typeof import("./permissions/document.ts").PermissionsDocumentError;
  loadPermissionsDocument: typeof import("./permissions/document.ts").loadPermissionsDocument;
  denyRulesOutside: typeof import("./permissions/legacy-conflict.ts").denyRulesOutside;
  resolveVaultScopeAt: typeof import("./vault-scope/index.ts").resolveVaultScope;
  walkVaultScopeAt: typeof import("./vault-scope/index.ts").walkVaultScope;
}

/** The signals operation group: the names of the repairs and the next step of a finding. */
export interface PolicyDiagnosticSignalsGroup {
  REPAIR_CODE: typeof import("./signals/codes.ts").REPAIR_CODE;
  resolveSignal: typeof import("./signals/registry.ts").resolveSignal;
}

/** The codes of the attestation findings, for the command that names the next step of each. */
export interface PolicyAttestationSignalsGroup extends Pick<
  typeof import("./signals/codes.ts"),
  "ATTESTATIONS_ABSENT_CODE" | "ATTESTATION_STORE_DAMAGED_CODE"
> {}

/** The two limits of the block that tells an agent what the others logged. */
export interface PolicyCatchupLimitsGroup extends Pick<
  typeof import("./blocks/active.ts"),
  "LOG_CATCHUP_MAX_CHARS" | "LOG_CATCHUP_MAX_LINES"
> {}

/** The write binding operation group. */
export interface PolicyBindingGroup {
  resolveWriteBinding(): ReturnType<typeof import("./write-binding/index.ts").resolveWriteBinding>;
  writeBindingAdmits: typeof import("./write-binding/index.ts").writeBindingAdmits;
  /** Refuse a caller-named write path the binding, its own file or a named target forbids. */
  governCallerNamedWritePath: typeof import("./write-binding/index.ts").governCallerNamedWritePath;
  /** Check one write against a resolved binding. */
  checkWriteBinding: typeof import("./write-binding/index.ts").checkWriteBinding;
  /** The refusal of a write to a governed path. */
  GovernedPathWriteRefusedError: typeof import("./write-binding/index.ts").GovernedPathWriteRefusedError;
}

/** The policy operations another module receives from its caller. */
export interface RulePolicyPort {
  readonly loadBrainConfig: PolicySettingsGroup["loadBrainConfig"];
  readonly loadGuardrailsConfigSafe: PolicySettingsGroup["loadGuardrailsConfigSafe"];
  readonly loadBrainConfigDetailedAt: PolicySettingsGroup["loadBrainConfigDetailedAt"];
  readonly loadIntegrityConfigSafe: PolicySettingsGroup["loadIntegrityConfigSafe"];
  readonly loadIntegrityConfigForWrite: PolicySettingsGroup["loadIntegrityConfigForWrite"];
  readonly getBrainSettingAt: PolicySettingsGroup["getBrainSettingAt"];
  readonly carryOverBrainSetting: PolicySettingsGroup["carryOverBrainSetting"];
  readonly resolveLessonsPromotionScopes: PolicySettingsGroup["resolveLessonsPromotionScopes"];
  readonly resolveWriteApprovalLane: PolicySettingsGroup["resolveWriteApprovalLane"];
  readonly loadPermissionsDocumentFor: PolicyPermissionsGroup["loadPermissionsDocumentForAt"];
  readonly resolvePermission: PolicyPermissionsGroup["resolvePermission"];
  readonly appendDecisionLedger: PolicyLedgerGroup["appendDecisionLedgerAt"];
  readonly loadNotesConfigSafe: PolicySettingsGroup["loadNotesConfigSafe"];
}

/**
 * The settings writes bound to a store the caller read: each takes the
 * whole write context, the store included, and writes to that store only.
 * The group holds no raw commit.
 */
export interface PolicyBoardSettingsGroup {
  setBrainSetting: typeof import("./settings-write.ts").setStoreBrainSetting;
  unsetBrainSetting: typeof import("./settings-write.ts").unsetStoreBrainSetting;
  /** Write entries of list settings to the given store, as one operation. */
  writeStoreSettingEntries: typeof import("./settings-write.ts").writeStoreSettingEntries;
  /** Whether those entries would be refused as private. */
  storeSettingEntriesPrivate: typeof import("./settings-write.ts").storeSettingEntriesPrivate;
  BrainSettingError: typeof BrainSettingError;
}

/** The operation groups of the handle, by name. */
export interface PolicyGroupMap {
  settings: PolicySettingsGroup;
  permissions: PolicyPermissionsGroup;
  ledger: PolicyLedgerGroup;
  freeze: PolicyFreezeGroup;
  protection: PolicyProtectionGroup;
  scope: PolicyScopeGroup;
  binding: PolicyBindingGroup;
  settingReads: PolicySettingReadsGroup;
  settingsImport: PolicySettingsImportGroup;
  checkpoint: PolicyCheckpointGroup;
  dreamSettings: PolicyDreamSettingsGroup;
  boardSettings: PolicyBoardSettingsGroup;
  upkeepSettings: PolicyUpkeepSettingsGroup;
  diagnosticSettings: PolicyDiagnosticSettingsGroup;
  diagnosticSignals: PolicyDiagnosticSignalsGroup;
  attestationSignals: PolicyAttestationSignalsGroup;
  catchupLimits: PolicyCatchupLimitsGroup;
}

/** The name of one operation group. */
export type PolicyGroupName = keyof PolicyGroupMap;

/** The members of the named groups together. */
export type PolicyGroupsOf<K extends PolicyGroupName> = (
  K extends PolicyGroupName ? (group: PolicyGroupMap[K]) => void : never
) extends (group: infer I) => void
  ? I
  : never;

/** The policy handle: thirteen operation groups and close. */
export interface PolicyHandle {
  settings(): Promise<PolicySettingsGroup>;
  permissions(): Promise<PolicyPermissionsGroup>;
  ledger(): Promise<PolicyLedgerGroup>;
  freeze(): Promise<PolicyFreezeGroup>;
  protection(): Promise<PolicyProtectionGroup>;
  scope(): Promise<PolicyScopeGroup>;
  binding(): Promise<PolicyBindingGroup>;
  settingReads(): Promise<PolicySettingReadsGroup>;
  settingsImport(): Promise<PolicySettingsImportGroup>;
  checkpoint(): Promise<PolicyCheckpointGroup>;
  dreamSettings(): Promise<PolicyDreamSettingsGroup>;
  boardSettings(): Promise<PolicyBoardSettingsGroup>;
  upkeepSettings(): Promise<PolicyUpkeepSettingsGroup>;
  diagnosticSettings(): Promise<PolicyDiagnosticSettingsGroup>;
  diagnosticSignals(): Promise<PolicyDiagnosticSignalsGroup>;
  attestationSignals(): Promise<PolicyAttestationSignalsGroup>;
  catchupLimits(): Promise<PolicyCatchupLimitsGroup>;
  /** The operations a later module takes from the caller, loaded on demand. */
  rulePolicy(): Promise<RulePolicyPort>;
  /** The members of the named groups, loaded together. */
  groups<K extends PolicyGroupName>(...names: K[]): Promise<PolicyGroupsOf<K>>;
  close(): void;
}

const CLOSED = "policy handle is closed";

function requireVault(context: PolicyContext, operation: string): string {
  if (typeof context.vault !== "string" || context.vault.trim() === "") {
    throw new TypeError(`${operation} requires a vault in the policy context`);
  }
  return context.vault;
}

function requireConfigPath(context: PolicyContext, operation: string): string {
  if (typeof context.configPath !== "string" || context.configPath === "") {
    throw new TypeError(`${operation} requires a config path in the policy context`);
  }
  return context.configPath;
}

function requireWarn(context: PolicyContext, operation: string): PermissionWarningSink {
  if (typeof context.warn !== "function") {
    throw new TypeError(`${operation} requires a warning sink in the policy context`);
  }
  return context.warn;
}

function requireDeviceProvider(context: PolicyContext): () => string {
  if (typeof context.deviceProvider !== "function") {
    throw new TypeError("freezeVault requires a device provider in the policy context");
  }
  return context.deviceProvider;
}

export function openPolicy(context: PolicyContext): PolicyHandle {
  if (typeof context !== "object" || context === null) {
    throw new TypeError("openPolicy requires a policy context from the caller");
  }
  const ctx: PolicyContext = { ...context };
  const memo: PolicyReadMemo = {};
  let closed = false;
  const check = (): void => {
    if (closed) throw new Error(CLOSED);
  };
  /** Wrap an operation so a call after close fails before it runs. */
  const guard =
    <A extends ReadonlyArray<unknown>, R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      check();
      return fn(...args);
    };
  const readContext = () => ({
    vault: ctx.vault,
    configPath: requireConfigPath(ctx, "brain settings"),
    ...(ctx.store !== undefined ? { store: ctx.store } : {}),
  });
  const load = <L, R>(loader: () => Promise<L>, build: (loaded: L) => R): Promise<R> => {
    if (closed) return Promise.reject(new Error(CLOSED));
    return loader().then((loaded) => {
      if (closed) throw new Error(CLOSED);
      return build(loaded);
    });
  };

  const handle: PolicyHandle = {
    async settings(): Promise<PolicySettingsGroup> {
      const loadModule = () =>
        Promise.all([
          import("./load.ts"),
          import("./settings-write.ts"),
          import("./settings-names.ts"),
          import("./defaults.ts"),
          import("./blocks/lessons.ts"),
          import("./write-gate.ts"),
          import("./blocks/health.ts"),
          import("./blocks/link-graph.ts"),
          import("../../paths/index.ts"),
        ]);
      return load(
        loadModule,
        ([loadOps, writeOps, names, defaults, lessons, writeGate, health, linkGraph, paths]) => {
          const writeContext = (
            write: Omit<
              import("./settings-write.ts").BrainSettingsWriteContext,
              "vault" | "configPath" | "store" | "warn"
            >,
          ) => {
            const sink = requireWarn(ctx, "brain settings write");
            return { ...readContext(), ...write, warn: sink };
          };
          return {
            brainSettingsFromStore: guard(() => {
              const configPath = requireConfigPath(ctx, "brainSettingsFromStore");
              return loadOps.brainSettingsFromStore(ctx.vault, configPath, memo);
            }),
            loadBrainConfigDetailed: guard(() => {
              const configPath = requireConfigPath(ctx, "loadBrainConfigDetailed");
              return loadOps.loadBrainConfigDetailed(ctx.vault, configPath, memo);
            }),
            resolveSettingName: guard((raw: string) => names.resolveSettingName(raw)),
            parseSettingValue: guard((raw: string) => names.parseSettingValue(raw)),
            getBrainSetting: guard((name: string) => writeOps.getBrainSetting(readContext(), name)),
            listBrainSettings: guard(() => writeOps.listBrainSettings(readContext())),
            setBrainSetting: guard((write, name, value) => {
              const prepared = writeContext(write);
              return writeOps.setBrainSetting(prepared, name, value);
            }),
            unsetBrainSetting: guard((write, name) => {
              const prepared = writeContext(write);
              return writeOps.unsetBrainSetting(prepared, name);
            }),
            BrainSettingError: names.BrainSettingError,
            // The explicit-context reads reuse the handle's settings fold too: its
            // slot names the store and config path it was read from and is
            // compared with their stamps on every call, so a read for another
            // context, or after a change, folds again.
            loadBrainConfig: guard((vault, configPath, own = memo) =>
              loadOps.loadBrainConfig(vault, configPath, own),
            ),
            loadGuardrailsConfigSafe: guard((vault, configPath, own = memo) =>
              loadOps.loadGuardrailsConfigSafe(vault, configPath, own),
            ),
            writeSharedSettingEntries: guard(writeOps.writeSharedSettingEntries),
            DEFAULT_BRAIN_CONFIG: defaults.DEFAULT_BRAIN_CONFIG,
            loadBrainConfigDetailedAt: guard((vault, configPath, own = memo) =>
              loadOps.loadBrainConfigDetailed(vault, configPath, own),
            ),
            loadIntegrityConfigSafe: guard((vault, configPath, own = memo) =>
              loadOps.loadIntegrityConfigSafe(vault, configPath, own),
            ),
            loadIntegrityConfigForWrite: guard((vault, configPath, own = memo) =>
              loadOps.loadIntegrityConfigForWrite(vault, configPath, own),
            ),
            getBrainSettingAt: guard((vault, configPath, name) =>
              writeOps.getBrainSetting({ vault, configPath }, name),
            ),
            setBrainSettingAt: guard(writeOps.setBrainSetting),
            unsetBrainSettingAt: guard(writeOps.unsetBrainSetting),
            carryOverBrainSetting: guard(writeOps.carryOverBrainSetting),
            resolveLessonsPromotionScopes: guard(lessons.resolveLessonsPromotionScopes),
            resolveWriteApprovalLane: guard(writeGate.resolveWriteApprovalLane),
            loadNotesConfigSafe: guard((vault, configPath, own = memo) =>
              loadOps.loadNotesConfigSafe(vault, configPath, own),
            ),
            BRAIN_HEALTH_DEFAULTS: health.BRAIN_HEALTH_DEFAULTS,
            BrainConfigError: paths.BrainConfigError,
            REVIEW_LANE: writeGate.REVIEW_LANE,
            resolveLinkGraph: guard(linkGraph.resolveLinkGraph),
            BRAIN_LINK_GRAPH_DEFAULTS: linkGraph.BRAIN_LINK_GRAPH_DEFAULTS,
          };
        },
      );
    },

    async permissions(): Promise<PolicyPermissionsGroup> {
      const loadModule = () =>
        Promise.all([
          import("./permissions/document-source.ts"),
          import("./permissions/resolve.ts"),
          import("./permissions/document.ts"),
        ]);
      return load(loadModule, ([source, resolve, document]) => {
        return {
          loadPermissionsDocumentFor: guard(() => {
            const sink = requireWarn(ctx, "loadPermissionsDocumentFor");
            const configPath = requireConfigPath(ctx, "loadPermissionsDocumentFor");
            return source.loadPermissionsDocumentFor(ctx.vault, configPath, sink);
          }),
          loadPermissionsDocumentForAt: guard(source.loadPermissionsDocumentFor),
          resolvePermission: guard(resolve.resolvePermission),
          PermissionsDocumentError: document.PermissionsDocumentError,
        };
      });
    },

    async ledger(): Promise<PolicyLedgerGroup> {
      return load(
        () => import("./permissions/ledger.ts"),
        (ledger) => {
          return {
            appendDecisionLedger: guard((row) => ledger.appendDecisionLedger(ctx.vault, row)),
            appendDecisionLedgerAt: guard(ledger.appendDecisionLedger),
            queryDecisionLedger: guard((filter) => ledger.queryDecisionLedger(ctx.vault, filter)),
          };
        },
      );
    },

    async freeze(): Promise<PolicyFreezeGroup> {
      const loadModule = () =>
        Promise.all([
          import("./freeze.ts"),
          import("../freeze-marker.ts"),
          import("../../paths/index.ts"),
        ]);
      return load(loadModule, ([freeze, marker, { withConfigFile }]) => {
        // The marker and the log entry of a change lie in the brain the context names.
        const given = <T>(fn: () => T): T => withConfigFile(ctx.configPath, fn);
        return {
          freezeVault: guard((opts) => {
            const vault = requireVault(ctx, "freezeVault");
            const deviceProvider = requireDeviceProvider(ctx);
            const now = opts.now ?? ctx.clock?.();
            return given(() =>
              freeze.freezeVault(vault, {
                ...opts,
                deviceProvider,
                ...(now !== undefined ? { now } : {}),
              }),
            );
          }),
          unfreezeVault: guard((opts) => {
            const vault = requireVault(ctx, "unfreezeVault");
            const now = opts.now ?? ctx.clock?.();
            return given(() =>
              freeze.unfreezeVault(vault, {
                ...opts,
                ...(now !== undefined ? { now } : {}),
              }),
            );
          }),
          readFreezeMarker: guard(() => {
            const vault = requireVault(ctx, "readFreezeMarker");
            return given(() => marker.readFreezeMarker(vault));
          }),
          assertVaultNotFrozen: guard(() => {
            const vault = requireVault(ctx, "assertVaultNotFrozen");
            given(() => marker.assertVaultNotFrozen(vault));
          }),
        };
      });
    },

    async protection(): Promise<PolicyProtectionGroup> {
      const loadModule = () =>
        Promise.all([
          import("./protect.ts"),
          import("./safety/context-guard.ts"),
          import("../../paths/index.ts"),
        ]);
      return load(loadModule, ([protect, contextGuard, { withConfigFile }]) => {
        const base = () => ({
          vault: requireVault(ctx, "policy protection"),
          ...(ctx.home !== undefined ? { home: ctx.home } : {}),
        });
        // Whether the vault is set up is asked of the brain the context names.
        const given = <T>(fn: () => T): T => withConfigFile(ctx.configPath, fn);
        return {
          printSnippet: guard((opts) => given(() => protect.printSnippet({ ...base(), ...opts }))),
          computeProtect: guard((opts) =>
            given(() => protect.computeProtect({ ...base(), ...opts })),
          ),
          applyProtect: guard((opts) => given(() => protect.applyProtect({ ...base(), ...opts }))),
          computeUnprotect: guard((opts) =>
            given(() => protect.computeUnprotect({ ...base(), ...opts })),
          ),
          unprotect: guard((opts) => given(() => protect.unprotect({ ...base(), ...opts }))),
          BrainProtectError: protect.BrainProtectError,
          guardBrainContextSnippet: guard(contextGuard.guardBrainContextSnippet),
        };
      });
    },

    async scope(): Promise<PolicyScopeGroup> {
      const loadModule = () =>
        Promise.all([
          import("./vault-scope/index.ts"),
          import("./vault-scope/defaults.ts"),
          import("./vault-scope/index-admission.ts"),
        ]);
      return load(loadModule, ([scope, defaults, admission]) => {
        return {
          resolveVaultScope: guard(() => {
            const configPath = requireConfigPath(ctx, "resolveVaultScope");
            return scope.resolveVaultScope(ctx.vault, configPath, memo);
          }),
          walkVaultScope: guard((rules) => {
            const vault = requireVault(ctx, "walkVaultScope");
            return scope.walkVaultScope(vault, rules);
          }),
          inspectPath: guard((relPath, rules) => {
            const vault = requireVault(ctx, "inspectPath");
            return scope.inspectPath(relPath, rules, vault);
          }),
          matchScope: guard(scope.matchScope),
          mayDescend: guard(scope.mayDescend),
          pathCovers: guard(defaults.pathCovers),
          resolveVaultScopeAt: guard(scope.resolveVaultScope),
          inspectPathAt: guard(scope.inspectPath),
          walkVaultScopePaths: guard(scope.walkVaultScopePaths),
          admitToIndex: guard(admission.admitToIndex),
        };
      });
    },

    async binding(): Promise<PolicyBindingGroup> {
      return load(
        () => import("./write-binding/index.ts"),
        (binding) => {
          return {
            resolveWriteBinding: guard(() => {
              const vault = requireVault(ctx, "resolveWriteBinding");
              const configPath = requireConfigPath(ctx, "resolveWriteBinding");
              return binding.resolveWriteBinding(vault, configPath, memo);
            }),
            writeBindingAdmits: guard(binding.writeBindingAdmits),
            governCallerNamedWritePath: guard(binding.governCallerNamedWritePath),
            checkWriteBinding: guard(binding.checkWriteBinding),
            GovernedPathWriteRefusedError: binding.GovernedPathWriteRefusedError,
          };
        },
      );
    },

    async settingReads(): Promise<PolicySettingReadsGroup> {
      const loadModule = () => Promise.all([import("./load.ts"), import("./settings-source.ts")]);
      return load(loadModule, ([loadOps, source]) => {
        return {
          // As in the group `settings`: the reads share the handle's settings fold.
          loadBrainConfig: guard((vault, configPath, own = memo) =>
            loadOps.loadBrainConfig(vault, configPath, own),
          ),
          loadInstallBlockSafe: guard(loadOps.loadInstallBlockSafe),
          loadGuardrailsConfigSafe: guard((vault, configPath, own = memo) =>
            loadOps.loadGuardrailsConfigSafe(vault, configPath, own),
          ),
          loadTemporalConfigSafe: guard((vault, configPath, own = memo) =>
            loadOps.loadTemporalConfigSafe(vault, configPath, own),
          ),
          loadFeedbackDefaultScopeSafe: guard((vault, configPath, own = memo) =>
            loadOps.loadFeedbackDefaultScopeSafe(vault, configPath, own),
          ),
          loadIntegrityConfigSafe: guard((vault, configPath, own = memo) =>
            loadOps.loadIntegrityConfigSafe(vault, configPath, own),
          ),
          readBrainSettingsFromStore: guard(source.readBrainSettingsFromStore),
          readSettingsInStore: guard(loadOps.brainSettingsFromStore),
          readBrainCommand: guard(loadOps.readBrainCommand),
          commandFindings: guard(loadOps.commandFindings),
          commandsOfMachine: guard(source.commandsOfMachine),
        };
      });
    },

    async settingsImport(): Promise<PolicySettingsImportGroup> {
      const loadModule = () =>
        Promise.all([
          import("./defaults.ts"),
          import("./settings-keys.ts"),
          import("./permissions/document.ts"),
          import("./permissions/legacy-conflict.ts"),
          import("./permissions/document-source.ts"),
        ]);
      return load(loadModule, ([defaults, keys, document, legacy, source]) => {
        return {
          DEFAULT_BRAIN_CONFIG: defaults.DEFAULT_BRAIN_CONFIG,
          PERMISSIONS_DOCUMENT_REL: document.PERMISSIONS_DOCUMENT_REL,
          PERMISSIONS_DOCUMENT_SETTING: document.PERMISSIONS_DOCUMENT_SETTING,
          BRAIN_YAML_KEYS: keys.BRAIN_YAML_KEYS,
          brainConfigKey: guard(keys.brainConfigKey),
          brainKeyHome: guard(keys.brainKeyHome),
          legacyPermissionsConflict: guard(legacy.legacyPermissionsConflict),
          storedPermissionsText: guard(source.storedPermissionsText),
        };
      });
    },

    async checkpoint(): Promise<PolicyCheckpointGroup> {
      return load(
        () => import("./safeguard.ts"),
        (safeguard) => ({ throwIfAborted: guard(safeguard.throwIfAborted) }),
      );
    },

    async dreamSettings(): Promise<PolicyDreamSettingsGroup> {
      const loadModule = () => Promise.all([import("./load.ts"), import("./blocks/guardrails.ts")]);
      return load(loadModule, ([loadOps, guardrails]) => {
        return {
          loadBrainConfig: guard(loadOps.loadBrainConfig),
          resolveGuardrails: guard(guardrails.resolveGuardrails),
        };
      });
    },

    async boardSettings(): Promise<PolicyBoardSettingsGroup> {
      const loadModule = () =>
        Promise.all([import("./settings-write.ts"), import("./settings-names.ts")]);
      return load(loadModule, ([writeOps, names]) => ({
        setBrainSetting: guard(writeOps.setStoreBrainSetting),
        unsetBrainSetting: guard(writeOps.unsetStoreBrainSetting),
        writeStoreSettingEntries: guard(writeOps.writeStoreSettingEntries),
        storeSettingEntriesPrivate: guard(writeOps.storeSettingEntriesPrivate),
        BrainSettingError: names.BrainSettingError,
      }));
    },

    async upkeepSettings(): Promise<PolicyUpkeepSettingsGroup> {
      const loadModule = () =>
        Promise.all([
          import("./load.ts"),
          import("./settings-source.ts"),
          import("./key-index.ts"),
          import("./blocks/storage.ts"),
          import("./blocks/health.ts"),
          import("./safeguard.ts"),
        ]);
      return load(
        loadModule,
        ([load, settingsSource, keyIndex, blocksStorage, blocksHealth, safeguard]) => {
          return {
            brainConfigExists: guard(load.brainConfigExists),
            loadBrainConfig: guard(load.loadBrainConfig),
            loadBrainConfigDetailedAt: guard(load.loadBrainConfigDetailed),
            loadMaintenanceConfigSafe: guard(load.loadMaintenanceConfigSafe),
            loadStorageConfigSafe: guard(load.loadStorageConfigSafe),
            readSettingsInStore: guard(load.brainSettingsFromStore),
            MachineConfigUnreadableError: settingsSource.MachineConfigUnreadableError,
            STORE_SETTINGS_SOURCE: settingsSource.STORE_SETTINGS_SOURCE,
            readRawBrainSettingsFromStore: guard(settingsSource.readRawBrainSettingsFromStore),
            KeyIndexCollector: keyIndex.KeyIndexCollector,
            BRAIN_STORAGE_DEFAULTS: blocksStorage.BRAIN_STORAGE_DEFAULTS,
            parseStorageBlock: guard(blocksStorage.parseStorageBlock),
            resolveStorage: guard(blocksStorage.resolveStorage),
            resolveHealth: guard(blocksHealth.resolveHealth),
            capOutput: guard(safeguard.capOutput),
          };
        },
      );
    },

    async diagnosticSettings(): Promise<PolicyDiagnosticSettingsGroup> {
      const loadModule = () =>
        Promise.all([
          import("./load.ts"),
          import("./settings-source.ts"),
          import("./blocks/health.ts"),
          import("./blocks/storage.ts"),
          import("./blocks/active.ts"),
          import("./blocks/lessons.ts"),
          import("./blocks/sessions.ts"),
          import("./blocks/embeddings.ts"),
          import("./permissions/document-source.ts"),
          import("./permissions/document.ts"),
          import("./permissions/legacy-conflict.ts"),
          import("./vault-scope/index.ts"),
        ]);
      return load(
        loadModule,
        ([
          load,
          settingsSource,
          blocksHealth,
          blocksStorage,
          blocksActive,
          blocksLessons,
          blocksSessions,
          blocksEmbeddings,
          permissionsDocumentSource,
          permissionsDocument,
          permissionsLegacyConflict,
          vaultScopeIndex,
        ]) => {
          return {
            brainConfigExists: guard(load.brainConfigExists),
            // One look at the settings serves the pass, as in the settings group.
            loadBrainConfig: guard((vault, configPath, own = memo) =>
              load.loadBrainConfig(vault, configPath, own),
            ),
            loadBrainConfigDetailedAt: guard((vault, configPath, own = memo) =>
              load.loadBrainConfigDetailed(vault, configPath, own),
            ),
            readSettingsInStore: guard(load.brainSettingsFromStore),
            commandFindings: guard(load.commandFindings),
            STORE_SETTINGS_SOURCE: settingsSource.STORE_SETTINGS_SOURCE,
            resolveHealth: guard(blocksHealth.resolveHealth),
            resolveStorage: guard(blocksStorage.resolveStorage),
            INJECT_BUDGET_CHARS_DEFAULT: blocksActive.INJECT_BUDGET_CHARS_DEFAULT,
            BRAIN_SESSION_PAYLOAD_DEFAULTS: blocksSessions.BRAIN_SESSION_PAYLOAD_DEFAULTS,
            resolveLessonsPromotionScopes: guard(blocksLessons.resolveLessonsPromotionScopes),
            resolveSessionPayloadPolicy: guard(blocksSessions.resolveSessionPayloadPolicy),
            resolveEmbeddingSunsetDeclaration: guard(
              blocksEmbeddings.resolveEmbeddingSunsetDeclaration,
            ),
            PERMISSIONS_SETTING_LABEL: permissionsDocumentSource.PERMISSIONS_SETTING_LABEL,
            loadPermissionsDocumentForAt: guard(
              permissionsDocumentSource.loadPermissionsDocumentFor,
            ),
            storedPermissionsText: guard(permissionsDocumentSource.storedPermissionsText),
            PERMISSIONS_DOCUMENT_REL: permissionsDocument.PERMISSIONS_DOCUMENT_REL,
            PermissionsDocumentError: permissionsDocument.PermissionsDocumentError,
            loadPermissionsDocument: guard(permissionsDocument.loadPermissionsDocument),
            denyRulesOutside: guard(permissionsLegacyConflict.denyRulesOutside),
            resolveVaultScopeAt: guard(vaultScopeIndex.resolveVaultScope),
            walkVaultScopeAt: guard(vaultScopeIndex.walkVaultScope),
          };
        },
      );
    },

    async diagnosticSignals(): Promise<PolicyDiagnosticSignalsGroup> {
      const loadModule = () =>
        Promise.all([import("./signals/codes.ts"), import("./signals/registry.ts")]);
      return load(loadModule, ([codes, registry]) => {
        return {
          REPAIR_CODE: codes.REPAIR_CODE,
          resolveSignal: guard(registry.resolveSignal),
        };
      });
    },

    async attestationSignals(): Promise<PolicyAttestationSignalsGroup> {
      return load(
        () => import("./signals/codes.ts"),
        (codes) => ({
          ATTESTATIONS_ABSENT_CODE: codes.ATTESTATIONS_ABSENT_CODE,
          ATTESTATION_STORE_DAMAGED_CODE: codes.ATTESTATION_STORE_DAMAGED_CODE,
        }),
      );
    },
    async catchupLimits(): Promise<PolicyCatchupLimitsGroup> {
      return load(
        () => import("./blocks/active.ts"),
        (active) => ({
          LOG_CATCHUP_MAX_CHARS: active.LOG_CATCHUP_MAX_CHARS,
          LOG_CATCHUP_MAX_LINES: active.LOG_CATCHUP_MAX_LINES,
        }),
      );
    },

    async rulePolicy(): Promise<RulePolicyPort> {
      if (closed) throw new Error(CLOSED);
      const [settings, permissions, ledger] = await Promise.all([
        handle.settings(),
        handle.permissions(),
        handle.ledger(),
      ]);
      return {
        loadBrainConfig: settings.loadBrainConfig,
        loadGuardrailsConfigSafe: settings.loadGuardrailsConfigSafe,
        loadBrainConfigDetailedAt: settings.loadBrainConfigDetailedAt,
        loadIntegrityConfigSafe: settings.loadIntegrityConfigSafe,
        loadIntegrityConfigForWrite: settings.loadIntegrityConfigForWrite,
        getBrainSettingAt: settings.getBrainSettingAt,
        carryOverBrainSetting: settings.carryOverBrainSetting,
        resolveLessonsPromotionScopes: settings.resolveLessonsPromotionScopes,
        resolveWriteApprovalLane: settings.resolveWriteApprovalLane,
        loadPermissionsDocumentFor: permissions.loadPermissionsDocumentForAt,
        resolvePermission: permissions.resolvePermission,
        appendDecisionLedger: ledger.appendDecisionLedgerAt,
        loadNotesConfigSafe: settings.loadNotesConfigSafe,
      };
    },
    async groups<K extends PolicyGroupName>(...names: K[]): Promise<PolicyGroupsOf<K>> {
      if (closed) throw new Error(CLOSED);
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as PolicyGroupsOf<K>;
    },
    close(): void {
      if (closed) return;
      closed = true;
      delete memo.settings;
      delete memo.binding;
    },
  };
  return handle;
}
