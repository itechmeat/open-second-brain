/**
 * The policy handle: one context, eleven operation groups loaded on demand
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
import type { StoreHandle } from "../../store/store-open.ts";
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
  readonly store?: StoreHandle;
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
  BrainConfigError: typeof import("./errors.ts").BrainConfigError;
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
  /** Whether the index admits a vault-relative path, and why not. */
  admitToIndex: typeof import("./vault-scope/index-admission.ts").admitToIndex;
}

/**
 * The setting reads of an explicit vault and configuration path: a read
 * group that loads no settings writer.
 */
export interface PolicySettingReadsGroup {
  /** Explicit-context safe integrity read. */
  loadIntegrityConfigSafe: typeof import("./load.ts").loadIntegrityConfigSafe;
  /** The settings the store holds for a vault, with the source they came from. */
  readBrainSettingsFromStore: typeof import("./settings-source.ts").readBrainSettingsFromStore;
  /** Whether the settings of an explicit vault are read from its store. */
  readSettingsInStore: typeof import("./load.ts").brainSettingsFromStore;
}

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
  checkpoint: PolicyCheckpointGroup;
  dreamSettings: PolicyDreamSettingsGroup;
  boardSettings: PolicyBoardSettingsGroup;
}

/** The name of one operation group. */
export type PolicyGroupName = keyof PolicyGroupMap;

/** The members of the named groups together. */
export type PolicyGroupsOf<K extends PolicyGroupName> = (
  K extends PolicyGroupName ? (group: PolicyGroupMap[K]) => void : never
) extends (group: infer I) => void
  ? I
  : never;

/** The policy handle: eleven operation groups and close. */
export interface PolicyHandle {
  settings(): Promise<PolicySettingsGroup>;
  permissions(): Promise<PolicyPermissionsGroup>;
  ledger(): Promise<PolicyLedgerGroup>;
  freeze(): Promise<PolicyFreezeGroup>;
  protection(): Promise<PolicyProtectionGroup>;
  scope(): Promise<PolicyScopeGroup>;
  binding(): Promise<PolicyBindingGroup>;
  settingReads(): Promise<PolicySettingReadsGroup>;
  checkpoint(): Promise<PolicyCheckpointGroup>;
  dreamSettings(): Promise<PolicyDreamSettingsGroup>;
  boardSettings(): Promise<PolicyBoardSettingsGroup>;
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
          import("./errors.ts"),
          import("./blocks/link-graph.ts"),
        ]);
      return load(
        loadModule,
        ([loadOps, writeOps, names, defaults, lessons, writeGate, health, errors, linkGraph]) => {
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
            loadBrainConfig: guard(loadOps.loadBrainConfig),
            loadGuardrailsConfigSafe: guard(loadOps.loadGuardrailsConfigSafe),
            writeSharedSettingEntries: guard(writeOps.writeSharedSettingEntries),
            DEFAULT_BRAIN_CONFIG: defaults.DEFAULT_BRAIN_CONFIG,
            loadBrainConfigDetailedAt: guard(loadOps.loadBrainConfigDetailed),
            loadIntegrityConfigSafe: guard(loadOps.loadIntegrityConfigSafe),
            loadIntegrityConfigForWrite: guard(loadOps.loadIntegrityConfigForWrite),
            getBrainSettingAt: guard((vault, configPath, name) =>
              writeOps.getBrainSetting({ vault, configPath }, name),
            ),
            carryOverBrainSetting: guard(writeOps.carryOverBrainSetting),
            resolveLessonsPromotionScopes: guard(lessons.resolveLessonsPromotionScopes),
            resolveWriteApprovalLane: guard(writeGate.resolveWriteApprovalLane),
            loadNotesConfigSafe: guard(loadOps.loadNotesConfigSafe),
            BRAIN_HEALTH_DEFAULTS: health.BRAIN_HEALTH_DEFAULTS,
            BrainConfigError: errors.BrainConfigError,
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
      const loadModule = () => Promise.all([import("./freeze.ts"), import("../freeze-marker.ts")]);
      return load(loadModule, ([freeze, marker]) => {
        return {
          freezeVault: guard((opts) => {
            const vault = requireVault(ctx, "freezeVault");
            const deviceProvider = requireDeviceProvider(ctx);
            const now = opts.now ?? ctx.clock?.();
            return freeze.freezeVault(vault, {
              ...opts,
              deviceProvider,
              ...(now !== undefined ? { now } : {}),
            });
          }),
          unfreezeVault: guard((opts) => {
            const vault = requireVault(ctx, "unfreezeVault");
            const now = opts.now ?? ctx.clock?.();
            return freeze.unfreezeVault(vault, {
              ...opts,
              ...(now !== undefined ? { now } : {}),
            });
          }),
          readFreezeMarker: guard(() => {
            const vault = requireVault(ctx, "readFreezeMarker");
            return marker.readFreezeMarker(vault);
          }),
          assertVaultNotFrozen: guard(() => {
            const vault = requireVault(ctx, "assertVaultNotFrozen");
            marker.assertVaultNotFrozen(vault);
          }),
        };
      });
    },

    async protection(): Promise<PolicyProtectionGroup> {
      const loadModule = () =>
        Promise.all([import("./protect.ts"), import("./safety/context-guard.ts")]);
      return load(loadModule, ([protect, contextGuard]) => {
        const base = () => ({
          vault: requireVault(ctx, "policy protection"),
          ...(ctx.home !== undefined ? { home: ctx.home } : {}),
        });
        return {
          printSnippet: guard((opts) => protect.printSnippet({ ...base(), ...opts })),
          computeProtect: guard((opts) => protect.computeProtect({ ...base(), ...opts })),
          applyProtect: guard((opts) => protect.applyProtect({ ...base(), ...opts })),
          computeUnprotect: guard((opts) => protect.computeUnprotect({ ...base(), ...opts })),
          unprotect: guard((opts) => protect.unprotect({ ...base(), ...opts })),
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
          loadIntegrityConfigSafe: guard(loadOps.loadIntegrityConfigSafe),
          readBrainSettingsFromStore: guard(source.readBrainSettingsFromStore),
          readSettingsInStore: guard(loadOps.brainSettingsFromStore),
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
