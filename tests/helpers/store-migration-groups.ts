/**
 * The groups of the store migration handle and the members each file gives
 * to each group: the one table the door test and the load test hold the
 * opener to.
 */
export const STORE_MIGRATION_GROUPS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  run: {
    "./outcome.ts": ["migrateStore"],
    "./open-store.ts": ["MigrationRefusedError"],
    "./auto-state.ts": [
      "AUTO_MIGRATION_LOCK_JUDGE",
      "clearAutoMigrationState",
      "describeAutoMigrationRunning",
      "readAutoMigrationRunning",
    ],
  },
  plan: {
    "./dry-run.ts": ["planMigrationDryRun"],
  },
  rollback: {
    "./rollback-outcome.ts": ["rollback"],
    "./rollback.ts": ["RollbackRefusedError"],
  },
  removal: {
    "./removal-outcome.ts": ["removeLegacy"],
    "./removal.ts": ["RemovalStoppedError"],
  },
  gate: {
    "./quiesce.ts": ["MigrationGateBusyError", "forceReleaseGate"],
  },
  worker: {
    "./auto-worker.ts": ["AUTO_MIGRATION_OUTCOME", "runAutoStoreMigration"],
    "./auto-state.ts": ["autoMigrationWorkerLogPath"],
    "./worker-log.ts": ["boundStderrToLog"],
  },
  removalWorker: {
    "./auto-removal.ts": ["runAutoLegacyRemoval"],
  },
  update: {
    "./update-step.ts": ["describeUpdateStoreMigration", "updateStoreMigration"],
  },
  transition: {
    "./auto-transition.ts": ["runAutoTransition"],
  },
  laneRepair: {
    "./lane-id-repair.ts": ["repairLaneEntryIds"],
  },
  start: {
    "./auto-removal-notice.ts": ["startAutoLegacyRemoval"],
    "./auto-state.ts": [
      "AUTO_MIGRATION_LOCK_JUDGE",
      "AUTO_MIGRATION_SELF_CLAIM",
      "autoMigrationClaimUndecided",
      "autoMigrationWorkerLogPath",
      "claimAutoMigrationLock",
      "claimMutexBudgetMs",
      "handAutoMigrationLock",
      "recordAutoMigrationSpawnFailure",
      "recordLostAutoMigrationWorker",
      "releaseAutoMigrationLock",
      "settleExitedAutoMigrationWorker",
      "underOwnAutoMigrationClaim",
    ],
    "./gate-state.ts": ["gatherGate"],
    "./worker-log.ts": ["beginWorkerLogAttempt", "workerLogAttemptHeader"],
  },
  workerLog: {
    "./worker-log.ts": ["beginWorkerLogAttempt", "workerLogAttemptHeader"],
  },
  marker: {
    "./marker-id.ts": ["idForMissingMarker"],
  },
  relocation: {
    "./move-into-vault.ts": ["moveStoreIntoVault", "planMoveIntoVault"],
  },
  state: {
    "./state-migrate.ts": [
      "StateMigrationError",
      "applyStateMigration",
      "applyStateRollback",
      "planStateMigration",
      "planStateRollback",
      "renderMigrationPlan",
      "renderRefusals",
      "renderRollbackPlan",
      "stateRollbackCommand",
    ],
  },
  report: {
    "./auto-report.ts": ["AUTO_MIGRATION_STATE", "autoMigrationReport", "autoMigrationReportJson"],
  },
  diagnostics: {
    "./auto-probe.ts": ["interruptedSwitch", "ownMigrationRunRead"],
    "./backup.ts": ["knownVaultId", "readSyncCopiesArchive", "syncCopiesListPath"],
    "./cohort-here.ts": ["cohortStatusHere", "migrationStoreHere"],
    "./device-evidence.ts": ["legacyDeviceEvidence"],
    "./journal.ts": ["migrationDir", "readLeftFiles"],
    "./lane-id-repair.ts": ["misfiledLaneIds"],
    "./migration-records.ts": ["legacyTreeRemovedRecords", "standingDoneRecords"],
    "./relocation-surface.ts": ["relocationSurface"],
    "./upgrade-state.ts": ["readSelfHealUpgradeLock", "selfHealUpgradeLockPath"],
  },
  sizes: {
    "./sizes.ts": ["describeBytes", "treeBytes"],
  },
  upgradeRecord: {
    "./upgrade-state.ts": [
      "SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS",
      "SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS",
      "SELF_HEAL_UPGRADE_LOCK_FILE",
      "SELF_HEAL_UPGRADE_LOCK_STALE_MS",
      "SELF_HEAL_UPGRADE_MARKER_FILE",
      "SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS",
      "SELF_HEAL_UPGRADE_NEXT_COMMAND",
      "SELF_HEAL_UPGRADE_OUTCOME",
      "describeSelfHealUpgradeFailure",
      "describeSelfHealUpgradeLock",
      "lockRecordText",
      "parseLockRecord",
      "readSelfHealUpgradeFailure",
      "readSelfHealUpgradeLock",
      "selfHealUpgradeCooldownMs",
      "selfHealUpgradeLockPath",
    ],
  },
};

/** The types the door forwards, by the file that declares them. */
export const STORE_MIGRATION_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./auto-report.ts": ["AutoMigrationReport"],
  "./auto-state.ts": ["AutoMigrationFailure", "LostAutoMigrationWorker"],
  "./cohort-status.ts": ["CohortStatus"],
  "./destinations.ts": ["OwnerCopies", "PreferenceBodies"],
  "./detached-launcher.ts": ["DetachedCommandLauncher"],
  "./dry-run.ts": ["MigrationDryRun", "SurfaceReport"],
  "./gate-decision.ts": ["GateDecision", "GateNone"],
  "./migrate.ts": ["MigrationResult"],
  "./migration-host.ts": [
    "RemovalOperations",
    "RollbackOperations",
    "SettingsImport",
    "StoreMigrationHost",
  ],
  "./move-into-vault.ts": ["MoveIntoVaultPlan", "MoveIntoVaultResult"],
  "./outcome.ts": ["MigrateStoreOutcome"],
  "./place.ts": ["GatherPlace", "MigrationSite", "StatePlace"],
  "./removal.ts": ["SilenceReport"],
  "./state-migrate.ts": ["MigrationPlan", "RollbackPlan"],
  "./sync-leftovers.ts": ["SyncCopyReport"],
  "./update-step.ts": ["UpdateStoreMigration"],
  "./upgrade-state.ts": [
    "SelfHealUpgradeFailure",
    "SelfHealUpgradeLockHolder",
    "SelfHealUpgradeLockRecord",
    "SelfHealUpgradeOutcome",
  ],
};
