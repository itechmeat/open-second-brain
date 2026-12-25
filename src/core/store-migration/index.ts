/**
 * The door of `core/store-migration`: the opener of the store migration
 * handle, the types of its groups and the type inventory. Every operation is a
 * member of a group the handle loads on demand.
 */
export { openStoreMigration } from "./open.ts";
export type {
  StoreMigrationGroupName,
  StoreMigrationGroups,
  StoreMigrationGroupsOf,
  StoreMigrationHandle,
  StoreMigrationRunGroup,
  StoreMigrationPlanGroup,
  StoreMigrationRollbackGroup,
  StoreMigrationRemovalGroup,
  StoreMigrationGateGroup,
  StoreMigrationWorkerGroup,
  StoreMigrationStartGroup,
  StoreMigrationWorkerLogGroup,
  StoreMigrationRemovalWorkerGroup,
  StoreMigrationUpdateGroup,
  StoreMigrationTransitionGroup,
  StoreMigrationLaneRepairGroup,
  StoreMigrationMarkerGroup,
  StoreMigrationRelocationGroup,
  StoreMigrationStateGroup,
  StoreMigrationReportGroup,
  StoreMigrationDiagnosticsGroup,
  StoreMigrationSizesGroup,
  StoreMigrationUpgradeRecordGroup,
} from "./open.ts";
export type { AutoMigrationReport } from "./auto-report.ts";
export type { AutoMigrationFailure, LostAutoMigrationWorker } from "./auto-state.ts";
export type { CohortStatus } from "./cohort-status.ts";
export type { OwnerCopies, PreferenceBodies } from "./destinations.ts";
export type { DetachedCommandLauncher } from "./detached-launcher.ts";
export type { MigrationDryRun, SurfaceReport } from "./dry-run.ts";
export type { GateDecision, GateNone } from "./gate-decision.ts";
export type { MigrationResult } from "./migrate.ts";
export type {
  RemovalOperations,
  RollbackOperations,
  SettingsImport,
  StoreMigrationHost,
} from "./migration-host.ts";
export type { MoveIntoVaultPlan, MoveIntoVaultResult } from "./move-into-vault.ts";
export type { MigrateStoreOutcome } from "./outcome.ts";
export type { GatherPlace, MigrationSite, StatePlace } from "./place.ts";
export type { SilenceReport } from "./removal.ts";
export type { MigrationPlan, RollbackPlan } from "./state-migrate.ts";
export type { SyncCopyReport } from "./sync-leftovers.ts";
export type { UpdateStoreMigration } from "./update-step.ts";
export type {
  SelfHealUpgradeFailure,
  SelfHealUpgradeLockHolder,
  SelfHealUpgradeLockRecord,
  SelfHealUpgradeOutcome,
} from "./upgrade-state.ts";
