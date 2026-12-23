/**
 * The door of `core/upkeep`: the opener of the upkeep handle, the types of
 * its groups and the type inventory. Every operation is a member of a group
 * the handle loads on demand.
 */
export { openUpkeep } from "./open.ts";
export type {
  UpkeepGroupName,
  UpkeepGroups,
  UpkeepGroupsOf,
  UpkeepHandle,
  UpkeepHygieneScanGroup,
  UpkeepHygieneApplyGroup,
  UpkeepHygieneVerdictsGroup,
  UpkeepCaptureScopeGroup,
  UpkeepLaneGroup,
  UpkeepLaneStateGroup,
  UpkeepDreamStepsGroup,
  UpkeepActionsGroup,
  UpkeepPageLintGroup,
  UpkeepConsolidateGroup,
  UpkeepPageDuplicatesGroup,
  UpkeepDeadLettersGroup,
  UpkeepPayloadsGroup,
  UpkeepPayloadReachGroup,
  UpkeepStorageGroup,
  UpkeepStorageSizesGroup,
  UpkeepAdmissionGroup,
  UpkeepStaleDependenciesGroup,
  UpkeepSourceRemovalGroup,
  UpkeepStalenessGroup,
  UpkeepVitalsGroup,
  UpkeepWatchdogGroup,
  UpkeepDeadWeightGroup,
  UpkeepHealthBaselineGroup,
} from "./open.ts";
export type { ArchiveStampAudit } from "./hygiene/detectors/capture-scope.ts";
export type {
  HygieneFinding,
  HygieneScanReport,
  HygieneSeverity,
  RecompileEntry,
  RecompilePlan,
  RecompileResult,
} from "./hygiene/types.ts";
export type { StaleDependencyRow } from "./hygiene/stale-dependency-join.ts";
export type { ActionInputs } from "./maintenance/action-scorer.ts";
export type { MaintenanceCollectPolicy } from "./maintenance/collect.ts";
export type { DreamPassMigration } from "./maintenance/dream-pass-steps.ts";
export type { LaneTaskBuildOptions } from "./maintenance/lane-tasks.ts";
export type { DailyWindow, LaneTaskId, MaintenanceTaskResult } from "./maintenance/lane.ts";
export type { RelinkAnchorsReport } from "./maintenance/relink-anchors-task.ts";
export type { DeadLetterRecoveryItemVerdict, StagedSignalsPort } from "./dead-letter-recovery.ts";
export type { DedupCandidate, PageMergePolicy } from "./page-dedup.ts";
export type { WideningResult } from "./page-lint-widening.ts";
export type {
  LintWrittenPagesOptions,
  PageLintField,
  PageLintPolicy,
  PageLintReport,
} from "./page-lint.ts";
export type { PayloadGcResult } from "./payload-inventory.ts";
export type {
  CustomCommand,
  CustomTaskOutcome,
  CustomTaskRunOptions,
  CustomTaskRunner,
  CustomTaskSettingsPort,
  DeadLetterPort,
  DedupVerdictPort,
  HygieneApplyPort,
  HygieneScanPort,
  PayloadReferencesPort,
  StorageGatePort,
  StoreMemoryPort,
} from "./ports.ts";
export type { StalenessResult } from "./staleness.ts";
export type { StorageForecast, StorageForecastTier } from "./storage/forecast.ts";
export type { CapacityGateDecision } from "./storage/gate.ts";
export type { StorageReport, StorageReportRefusal } from "./storage/report.ts";
