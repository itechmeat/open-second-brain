/**
 * The operations of other modules this module receives from its caller, one
 * type for each run that needs them. The file holds types only: a caller
 * fills a port from the handles of the policy, claims, rules, notes and
 * decision modules, and each entry checks the members of its own run.
 */

import type {
  ClaimsExtractionGroup,
  ClaimsLedgerGroup,
  ClaimsSchemaPackGroup,
  ClaimsUpkeepReadsGroup,
  ClaimsUpkeepScanGroup,
} from "../claims/index.ts";
import type {
  DecisionModelAdvisoryGroup,
  DecisionModelQuestionsGroup,
  DecisionModelVerdictsGroup,
} from "../decision-model/index.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import type {
  PolicyGroupsOf,
  PolicyUpkeepSettingsGroup,
  RulePolicyPort,
} from "../brain/policy/index.ts";
import type { DestructiveSnapshotGate } from "../brain/types.ts";
import type { RecompilePlan, RecompileResult } from "./hygiene/types.ts";
import type {
  RulesGroupsOf,
  RulesUpkeepRecordsGroup,
  RulesUpkeepRecoveryGroup,
  RulesUpkeepScanGroup,
  RulesUpkeepWorkGroup,
} from "../rules/index.ts";

/** What a hygiene scan reads of the rules and the claims. */
export interface HygieneScanPort
  extends
    Pick<
      RulesUpkeepScanGroup,
      | "classifyRetrievalTrust"
      | "findMergeCandidates"
      | "memoryFromStore"
      | "parsePreference"
      | "parsePreferenceMeta"
      | "readRuleSubjects"
      | "ruleSummaryOf"
      | "storePagesIn"
    >,
    ClaimsUpkeepScanGroup {}

/** What the reach check of an action reads of its members. */
export interface HygieneMembersPort
  extends
    Pick<ClaimsUpkeepReadsGroup, "buildEntityIndex" | "normalizeEntityName">,
    Pick<RulesUpkeepWorkGroup, "storePreferenceEntry" | "storePreferencePages"> {}

/** What the application of a hygiene plan calls beside the policy of its caller. */
export interface HygieneApplyPort
  extends
    HygieneMembersPort,
    Pick<ClaimsLedgerGroup, "appendClaimEvent">,
    Pick<RulesUpkeepWorkGroup, "MERGE_POLICY_MEMBERS" | "mergePreferences"> {}

/**
 * The recompile of stale derived pages, which re-reads the transcripts of the
 * sessions, and the move of a page into the archive. The caller hands them
 * over beside the snapshot gate.
 */
export interface RecompilePort {
  /** The pages a recompile would touch; reads only. */
  readonly planRecompile: (
    vault: string,
    options: { readonly configPath: string; readonly policy: RulePolicyPort },
  ) => RecompilePlan;
  /** Runs a plan; a failed page is one entry of `errors`. */
  readonly executeRecompile: (
    vault: string,
    plan: RecompilePlan,
    snapshotGate: DestructiveSnapshotGate,
    options: {
      readonly policy: RulePolicyPort;
      readonly agent: string;
      readonly now: Date;
      readonly configPath: string;
    },
  ) => Promise<RecompileResult>;
  /** Moves a page into the dated archive folder and returns its new path. */
  readonly archivePage: (
    vault: string,
    page: string,
    now: Date,
    snapshotGate: DestructiveSnapshotGate,
  ) => string;
}

/** The operations of the decision model the verdicts on duplicates call. */
export interface DedupDecisionPort
  extends
    Pick<
      DecisionModelAdvisoryGroup,
      "advisoryDecisionConfig" | "advisoryUseActive" | "pageEgressFacts"
    >,
    Pick<DecisionModelVerdictsGroup, "orderByVerdicts" | "runPairVerdicts">,
    Pick<DecisionModelQuestionsGroup, "DEDUP_QUESTIONS"> {}

/** What the verdicts on duplicate findings read. */
export interface DedupVerdictPort extends Pick<
  HygieneScanPort,
  "memoryFromStore" | "parsePreference" | "parsePreferenceMeta" | "storePagesIn"
> {
  /** Loads the decision operations; called only for a scan that holds a pair to judge. */
  readonly decisionOperations: () => Promise<DedupDecisionPort>;
}

/** The reader of the storage block the capacity gate decides under. */
export type StorageGatePort = Pick<
  PolicyUpkeepSettingsGroup,
  | "BRAIN_STORAGE_DEFAULTS"
  | "KeyIndexCollector"
  | "MachineConfigUnreadableError"
  | "STORE_SETTINGS_SOURCE"
  | "parseStorageBlock"
  | "readRawBrainSettingsFromStore"
  | "readSettingsInStore"
  | "resolveStorage"
>;

/** What the admission of an ingest takes from its caller. */
export interface IngestAdmissionPort extends StorageGatePort {
  readonly platformDirsEnv: PlatformDirsEnv;
}

/** The readers a storage report resolves its cap with. */
export type StorageReportPort = Pick<
  PolicyUpkeepSettingsGroup,
  "loadBrainConfigDetailedAt" | "resolveStorage"
>;

/** The readers and writers of the health baseline. */
export type HealthBaselinePort = Pick<
  PolicyUpkeepSettingsGroup,
  "loadBrainConfig" | "readSettingsInStore" | "resolveHealth"
> &
  Pick<PolicyGroupsOf<"settings">, "setBrainSettingAt" | "unsetBrainSettingAt">;

/** The walk over the pages of a vault the dead weight report counts. */
export type DeadWeightPort = Pick<
  PolicyGroupsOf<"scope">,
  "resolveVaultScopeAt" | "walkVaultScopePaths"
>;

/** Whether the memory of a vault is read from the store. */
export type StoreMemoryPort = Pick<RulesGroupsOf<"pages">, "memoryFromStore">;

/** The records a forget plan reads. */
export type ForgetPlanPort = Pick<RulesGroupsOf<"pages">, "memoryFromStore" | "storeRecordPages">;

/** The preferences the vitals scorecard counts. */
export type VitalsPort = RulesUpkeepRecordsGroup;

/** The preferences the link and lifecycle lint reads and rewrites. */
export type LintPreferencesPort = Pick<
  RulesGroupsOf<"preferencePages">,
  "preferencesStoreOnly" | "rewriteStorePreference" | "storePreferencePages"
>;

/** The pages the duplicate scan compares. */
export type PageDuplicatesPort = Pick<RulesGroupsOf<"pages">, "memoryFolderPages">;

/** The schema vocabulary the lint of written pages reads. */
export type PageLintSchemaPort = Pick<ClaimsSchemaPackGroup, "loadSchemaPack">;

/** What the link repair of the signals reads of the claims and the rules. */
export type RelinkAnchorsPort = Pick<
  ClaimsUpkeepReadsGroup,
  | "ENTITY_STATUS_SCOPE"
  | "MIN_ANCHOR_FORM_LENGTH"
  | "buildEntityIndex"
  | "entityMatchForms"
  | "entityStatusInScope"
  | "matchFormVariants"
  | "matchVariantsOccurIn"
  | "normalizeEntityName"
  | "resolveEntityLexicon"
> &
  Pick<ClaimsExtractionGroup, "buildAnchorables"> &
  Pick<RulesGroupsOf<"signals">, "parseSignal">;

/** What the recovery of a dead letter calls of the rules. */
export type DeadLetterPort = RulesUpkeepRecoveryGroup;

/** What the scan for payload references asks of its caller. */
export interface PayloadReferencesPort {
  /** The vault the configuration names, or null; its pages count beside the vaults bound to the store. */
  readonly resolveVault: (configPath: string) => string | null;
  /** The reader of the places outside the vault folder: its file loads with the group `payloads`. */
  readonly outsideReferences: typeof import("./payload-store-references.ts").outsideReferences;
}

/** The settings and the cap on an error text a run of the maintenance lane reads. */
export type LaneSettingsPort = Pick<
  PolicyUpkeepSettingsGroup,
  "capOutput" | "loadMaintenanceConfigSafe" | "loadStorageConfigSafe"
>;

/** The switch of the custom maintenance tasks, and what it is called in the settings. */
export interface CustomTaskSettingsPort {
  readonly MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY: string;
  readonly MAINTENANCE_CUSTOM_TASKS_ENV: string;
  /** Whether the tasks run, from the environment over `data`, the settings of `configPath`. */
  readonly resolveMaintenanceCustomTasksSwitch: (
    configPath: string,
    data: Readonly<Record<string, string>>,
  ) => { readonly enabled: boolean; readonly source: "env" | "config" | "unset" };
}

/** One command of a resolution, as the lane resolved it. */
export interface CustomCommand {
  readonly name: string;
  readonly id: string;
  readonly command: string;
  /** Absent = the running user's home directory. */
  readonly cwd?: string;
  readonly timeoutSeconds: number;
}

/** How a command ended. */
export type CustomTaskOutcome =
  | {
      readonly status: "exited";
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
      /** The end of the error output as the runner held it, NOT redacted. */
      readonly stderr: string;
    }
  | { readonly status: "timed-out"; readonly timeoutMs: number }
  | { readonly status: "aborted" }
  /** The home directory, the default working directory, cannot be resolved. */
  | { readonly status: "no-home" }
  | { readonly status: "not-started"; readonly error: string };

export interface CustomTaskRunOptions {
  /** The whole environment of the command; nothing is added to it. */
  readonly env: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface CustomTaskRunner {
  /** A copy of this process's variables, for the caller to filter. */
  environment(): Record<string, string>;
  /** Run the command of `id`; rejects, starting nothing, for an id the resolution does not hold. */
  run(id: string, options: CustomTaskRunOptions): Promise<CustomTaskOutcome>;
}
