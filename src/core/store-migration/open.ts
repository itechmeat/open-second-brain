/**
 * The store migration handle: the migration, its plan, the way back, the
 * removal of the legacy tree, the workers and the moves of a store and of
 * machine state, in groups loaded on demand.
 *
 * `openStoreMigration()` is synchronous, reads nothing and holds no state.
 * Every group is loaded through literal dynamic imports of its own files,
 * so loading the door loads only the door and this opener. A caller loads
 * the groups and the operations it hands over before the operation begins:
 * the operations are synchronous and load nothing themselves, so an install
 * that is replaced during a run cannot take a file from it. Each member is
 * the function, class or value its file declares, unchanged.
 */

/** The migration of this machine, and the automatic worker a run by hand looks for before it starts. */
export interface StoreMigrationRunGroup
  extends
    Pick<typeof import("./outcome.ts"), "migrateStore">,
    Pick<typeof import("./open-store.ts"), "MigrationRefusedError">,
    Pick<
      typeof import("./auto-state.ts"),
      | "AUTO_MIGRATION_LOCK_JUDGE"
      | "clearAutoMigrationState"
      | "describeAutoMigrationRunning"
      | "readAutoMigrationRunning"
    > {}

/** The plan of a migration, which writes nothing. */
export interface StoreMigrationPlanGroup extends Pick<
  typeof import("./dry-run.ts"),
  "planMigrationDryRun"
> {}

/** The way back to the legacy layout. */
export interface StoreMigrationRollbackGroup
  extends
    Pick<typeof import("./rollback-outcome.ts"), "rollback">,
    Pick<typeof import("./rollback.ts"), "RollbackRefusedError"> {}

/** The removal of the legacy tree. */
export interface StoreMigrationRemovalGroup
  extends
    Pick<typeof import("./removal-outcome.ts"), "removeLegacy">,
    Pick<typeof import("./removal.ts"), "RemovalStoppedError"> {}

/** The release of a gate a run that is gone left behind. */
export interface StoreMigrationGateGroup extends Pick<
  typeof import("./quiesce.ts"),
  "MigrationGateBusyError" | "forceReleaseGate"
> {}

/** The automatic worker and its log. */
export interface StoreMigrationWorkerGroup
  extends
    Pick<typeof import("./auto-worker.ts"), "AUTO_MIGRATION_OUTCOME" | "runAutoStoreMigration">,
    Pick<typeof import("./auto-state.ts"), "autoMigrationWorkerLogPath">,
    Pick<typeof import("./worker-log.ts"), "boundStderrToLog"> {}

/**
 * What a session start does about the migration and its workers: the
 * decision, the claim of the automatic worker, its log and the start of the
 * automatic removal. No import, rollback or removal is loaded with it.
 */
export interface StoreMigrationStartGroup
  extends
    Pick<
      typeof import("./auto-state.ts"),
      | "AUTO_MIGRATION_LOCK_JUDGE"
      | "AUTO_MIGRATION_SELF_CLAIM"
      | "autoMigrationClaimUndecided"
      | "autoMigrationWorkerLogPath"
      | "claimAutoMigrationLock"
      | "claimMutexBudgetMs"
      | "handAutoMigrationLock"
      | "recordAutoMigrationSpawnFailure"
      | "recordLostAutoMigrationWorker"
      | "releaseAutoMigrationLock"
      | "settleExitedAutoMigrationWorker"
      | "underOwnAutoMigrationClaim"
    >,
    Pick<typeof import("./gate-state.ts"), "gatherGate">,
    Pick<typeof import("./auto-removal-notice.ts"), "startAutoLegacyRemoval">,
    Pick<typeof import("./worker-log.ts"), "beginWorkerLogAttempt" | "workerLogAttemptHeader"> {}

/** The attempts in the log of a detached worker, as the start of a worker writes them. */
export interface StoreMigrationWorkerLogGroup extends Pick<
  typeof import("./worker-log.ts"),
  "beginWorkerLogAttempt" | "workerLogAttemptHeader"
> {}

/** The automatic removal of the legacy tree. */
export interface StoreMigrationRemovalWorkerGroup extends Pick<
  typeof import("./auto-removal.ts"),
  "runAutoLegacyRemoval"
> {}

/** The store migration step of an update. */
export interface StoreMigrationUpdateGroup extends Pick<
  typeof import("./update-step.ts"),
  "describeUpdateStoreMigration" | "updateStoreMigration"
> {}

/** The import of late legacy writes a view pass runs first. */
export interface StoreMigrationTransitionGroup extends Pick<
  typeof import("./auto-transition.ts"),
  "runAutoTransition"
> {}

/** The repair of lane entry ids an earlier release misfiled, as a dream pass runs it. */
export interface StoreMigrationLaneRepairGroup extends Pick<
  typeof import("./lane-id-repair.ts"),
  "repairLaneEntryIds"
> {}

/** The id of a vault whose identity marker is missing, for the command that writes it. */
export interface StoreMigrationMarkerGroup extends Pick<
  typeof import("./marker-id.ts"),
  "idForMissingMarker"
> {}

/** The move of a store that stands outside the vault into it. */
export interface StoreMigrationRelocationGroup extends Pick<
  typeof import("./move-into-vault.ts"),
  "moveStoreIntoVault" | "planMoveIntoVault"
> {}

/** The move of the vault's machine state and its way back. */
export interface StoreMigrationStateGroup extends Pick<
  typeof import("./state-migrate.ts"),
  | "StateMigrationError"
  | "applyStateMigration"
  | "applyStateRollback"
  | "planStateMigration"
  | "planStateRollback"
  | "renderMigrationPlan"
  | "renderRefusals"
  | "renderRollbackPlan"
  | "stateRollbackCommand"
> {}

/** What the automatic migration did and does next, for a reader. */
export interface StoreMigrationReportGroup extends Pick<
  typeof import("./auto-report.ts"),
  "AUTO_MIGRATION_STATE" | "autoMigrationReport" | "autoMigrationReportJson"
> {}

/**
 * What the checks of a brain read of the migration: its run, its records, the
 * devices still on the legacy layout, the lane ids an earlier release misfiled
 * and what is left in the vault. It loads no import, rollback or removal.
 */
export interface StoreMigrationDiagnosticsGroup
  extends
    Pick<typeof import("./auto-probe.ts"), "interruptedSwitch" | "ownMigrationRunRead">,
    Pick<
      typeof import("./backup.ts"),
      "knownVaultId" | "readSyncCopiesArchive" | "syncCopiesListPath"
    >,
    Pick<typeof import("./cohort-here.ts"), "cohortStatusHere" | "migrationStoreHere">,
    Pick<typeof import("./device-evidence.ts"), "legacyDeviceEvidence">,
    Pick<typeof import("./journal.ts"), "migrationDir" | "readLeftFiles">,
    Pick<typeof import("./lane-id-repair.ts"), "misfiledLaneIds">,
    Pick<
      typeof import("./migration-records.ts"),
      "legacyTreeRemovedRecords" | "standingDoneRecords"
    >,
    Pick<typeof import("./relocation-surface.ts"), "relocationSurface">,
    Pick<
      typeof import("./upgrade-state.ts"),
      "readSelfHealUpgradeLock" | "selfHealUpgradeLockPath"
    > {}

/** Sizes of files and folders, as a removal and the checks name them. */
export interface StoreMigrationSizesGroup extends Pick<
  typeof import("./sizes.ts"),
  "describeBytes" | "treeBytes"
> {}

/**
 * The record of the managed-file upgrade, which the migration and the upgrade
 * both keep: its lock, its failure and the waits they mean.
 */
export interface StoreMigrationUpgradeRecordGroup extends Pick<
  typeof import("./upgrade-state.ts"),
  | "SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS"
  | "SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS"
  | "SELF_HEAL_UPGRADE_LOCK_FILE"
  | "SELF_HEAL_UPGRADE_LOCK_STALE_MS"
  | "SELF_HEAL_UPGRADE_MARKER_FILE"
  | "SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS"
  | "SELF_HEAL_UPGRADE_NEXT_COMMAND"
  | "SELF_HEAL_UPGRADE_OUTCOME"
  | "describeSelfHealUpgradeFailure"
  | "describeSelfHealUpgradeLock"
  | "lockRecordText"
  | "parseLockRecord"
  | "readSelfHealUpgradeFailure"
  | "readSelfHealUpgradeLock"
  | "selfHealUpgradeCooldownMs"
  | "selfHealUpgradeLockPath"
> {}

/** The groups of the handle by name. */
export interface StoreMigrationGroups {
  readonly run: StoreMigrationRunGroup;
  readonly plan: StoreMigrationPlanGroup;
  readonly rollback: StoreMigrationRollbackGroup;
  readonly removal: StoreMigrationRemovalGroup;
  readonly gate: StoreMigrationGateGroup;
  readonly worker: StoreMigrationWorkerGroup;
  readonly start: StoreMigrationStartGroup;
  readonly workerLog: StoreMigrationWorkerLogGroup;
  readonly removalWorker: StoreMigrationRemovalWorkerGroup;
  readonly update: StoreMigrationUpdateGroup;
  readonly transition: StoreMigrationTransitionGroup;
  readonly laneRepair: StoreMigrationLaneRepairGroup;
  readonly marker: StoreMigrationMarkerGroup;
  readonly relocation: StoreMigrationRelocationGroup;
  readonly state: StoreMigrationStateGroup;
  readonly report: StoreMigrationReportGroup;
  readonly diagnostics: StoreMigrationDiagnosticsGroup;
  readonly sizes: StoreMigrationSizesGroup;
  readonly upgradeRecord: StoreMigrationUpgradeRecordGroup;
}

/** The name of a group of the handle. */
export type StoreMigrationGroupName = keyof StoreMigrationGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type StoreMigrationGroupsOf<K extends StoreMigrationGroupName> = Intersection<
  StoreMigrationGroups[K]
>;

/** The store migration handle: one loader per group, and the members of several groups at once. */
export interface StoreMigrationHandle {
  run(): Promise<StoreMigrationRunGroup>;
  plan(): Promise<StoreMigrationPlanGroup>;
  rollback(): Promise<StoreMigrationRollbackGroup>;
  removal(): Promise<StoreMigrationRemovalGroup>;
  gate(): Promise<StoreMigrationGateGroup>;
  worker(): Promise<StoreMigrationWorkerGroup>;
  start(): Promise<StoreMigrationStartGroup>;
  workerLog(): Promise<StoreMigrationWorkerLogGroup>;
  removalWorker(): Promise<StoreMigrationRemovalWorkerGroup>;
  update(): Promise<StoreMigrationUpdateGroup>;
  transition(): Promise<StoreMigrationTransitionGroup>;
  laneRepair(): Promise<StoreMigrationLaneRepairGroup>;
  marker(): Promise<StoreMigrationMarkerGroup>;
  relocation(): Promise<StoreMigrationRelocationGroup>;
  state(): Promise<StoreMigrationStateGroup>;
  report(): Promise<StoreMigrationReportGroup>;
  diagnostics(): Promise<StoreMigrationDiagnosticsGroup>;
  sizes(): Promise<StoreMigrationSizesGroup>;
  upgradeRecord(): Promise<StoreMigrationUpgradeRecordGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends StoreMigrationGroupName>(
    ...names: ReadonlyArray<K>
  ): Promise<StoreMigrationGroupsOf<K>>;
}

export function openStoreMigration(): StoreMigrationHandle {
  const handle: StoreMigrationHandle = {
    async run(): Promise<StoreMigrationRunGroup> {
      const [outcome, openStore, autoState] = await Promise.all([
        import("./outcome.ts"),
        import("./open-store.ts"),
        import("./auto-state.ts"),
      ]);
      return {
        migrateStore: outcome.migrateStore,
        MigrationRefusedError: openStore.MigrationRefusedError,
        AUTO_MIGRATION_LOCK_JUDGE: autoState.AUTO_MIGRATION_LOCK_JUDGE,
        clearAutoMigrationState: autoState.clearAutoMigrationState,
        describeAutoMigrationRunning: autoState.describeAutoMigrationRunning,
        readAutoMigrationRunning: autoState.readAutoMigrationRunning,
      };
    },
    async plan(): Promise<StoreMigrationPlanGroup> {
      const dryRun = await import("./dry-run.ts");
      return {
        planMigrationDryRun: dryRun.planMigrationDryRun,
      };
    },
    async rollback(): Promise<StoreMigrationRollbackGroup> {
      const [rollbackOutcome, rollback] = await Promise.all([
        import("./rollback-outcome.ts"),
        import("./rollback.ts"),
      ]);
      return {
        rollback: rollbackOutcome.rollback,
        RollbackRefusedError: rollback.RollbackRefusedError,
      };
    },
    async removal(): Promise<StoreMigrationRemovalGroup> {
      const [removalOutcome, removal] = await Promise.all([
        import("./removal-outcome.ts"),
        import("./removal.ts"),
      ]);
      return {
        removeLegacy: removalOutcome.removeLegacy,
        RemovalStoppedError: removal.RemovalStoppedError,
      };
    },
    async gate(): Promise<StoreMigrationGateGroup> {
      const quiesce = await import("./quiesce.ts");
      return {
        MigrationGateBusyError: quiesce.MigrationGateBusyError,
        forceReleaseGate: quiesce.forceReleaseGate,
      };
    },
    async worker(): Promise<StoreMigrationWorkerGroup> {
      const [autoWorker, autoState, workerLog] = await Promise.all([
        import("./auto-worker.ts"),
        import("./auto-state.ts"),
        import("./worker-log.ts"),
      ]);
      return {
        AUTO_MIGRATION_OUTCOME: autoWorker.AUTO_MIGRATION_OUTCOME,
        runAutoStoreMigration: autoWorker.runAutoStoreMigration,
        autoMigrationWorkerLogPath: autoState.autoMigrationWorkerLogPath,
        boundStderrToLog: workerLog.boundStderrToLog,
      };
    },
    async start(): Promise<StoreMigrationStartGroup> {
      const [autoState, gateState, removalNotice, workerLog] = await Promise.all([
        import("./auto-state.ts"),
        import("./gate-state.ts"),
        import("./auto-removal-notice.ts"),
        import("./worker-log.ts"),
      ]);
      return {
        AUTO_MIGRATION_LOCK_JUDGE: autoState.AUTO_MIGRATION_LOCK_JUDGE,
        AUTO_MIGRATION_SELF_CLAIM: autoState.AUTO_MIGRATION_SELF_CLAIM,
        autoMigrationClaimUndecided: autoState.autoMigrationClaimUndecided,
        autoMigrationWorkerLogPath: autoState.autoMigrationWorkerLogPath,
        claimAutoMigrationLock: autoState.claimAutoMigrationLock,
        claimMutexBudgetMs: autoState.claimMutexBudgetMs,
        handAutoMigrationLock: autoState.handAutoMigrationLock,
        recordAutoMigrationSpawnFailure: autoState.recordAutoMigrationSpawnFailure,
        recordLostAutoMigrationWorker: autoState.recordLostAutoMigrationWorker,
        releaseAutoMigrationLock: autoState.releaseAutoMigrationLock,
        settleExitedAutoMigrationWorker: autoState.settleExitedAutoMigrationWorker,
        underOwnAutoMigrationClaim: autoState.underOwnAutoMigrationClaim,
        gatherGate: gateState.gatherGate,
        startAutoLegacyRemoval: removalNotice.startAutoLegacyRemoval,
        beginWorkerLogAttempt: workerLog.beginWorkerLogAttempt,
        workerLogAttemptHeader: workerLog.workerLogAttemptHeader,
      };
    },
    async workerLog(): Promise<StoreMigrationWorkerLogGroup> {
      const workerLog = await import("./worker-log.ts");
      return {
        beginWorkerLogAttempt: workerLog.beginWorkerLogAttempt,
        workerLogAttemptHeader: workerLog.workerLogAttemptHeader,
      };
    },
    async removalWorker(): Promise<StoreMigrationRemovalWorkerGroup> {
      const autoRemoval = await import("./auto-removal.ts");
      return {
        runAutoLegacyRemoval: autoRemoval.runAutoLegacyRemoval,
      };
    },
    async update(): Promise<StoreMigrationUpdateGroup> {
      const updateStep = await import("./update-step.ts");
      return {
        describeUpdateStoreMigration: updateStep.describeUpdateStoreMigration,
        updateStoreMigration: updateStep.updateStoreMigration,
      };
    },
    async transition(): Promise<StoreMigrationTransitionGroup> {
      const autoTransition = await import("./auto-transition.ts");
      return {
        runAutoTransition: autoTransition.runAutoTransition,
      };
    },
    async laneRepair(): Promise<StoreMigrationLaneRepairGroup> {
      const laneIdRepair = await import("./lane-id-repair.ts");
      return {
        repairLaneEntryIds: laneIdRepair.repairLaneEntryIds,
      };
    },
    async marker(): Promise<StoreMigrationMarkerGroup> {
      const markerId = await import("./marker-id.ts");
      return { idForMissingMarker: markerId.idForMissingMarker };
    },
    async relocation(): Promise<StoreMigrationRelocationGroup> {
      const moveIntoVault = await import("./move-into-vault.ts");
      return {
        moveStoreIntoVault: moveIntoVault.moveStoreIntoVault,
        planMoveIntoVault: moveIntoVault.planMoveIntoVault,
      };
    },
    async state(): Promise<StoreMigrationStateGroup> {
      const stateMigrate = await import("./state-migrate.ts");
      return {
        StateMigrationError: stateMigrate.StateMigrationError,
        applyStateMigration: stateMigrate.applyStateMigration,
        applyStateRollback: stateMigrate.applyStateRollback,
        planStateMigration: stateMigrate.planStateMigration,
        planStateRollback: stateMigrate.planStateRollback,
        renderMigrationPlan: stateMigrate.renderMigrationPlan,
        renderRefusals: stateMigrate.renderRefusals,
        renderRollbackPlan: stateMigrate.renderRollbackPlan,
        stateRollbackCommand: stateMigrate.stateRollbackCommand,
      };
    },
    async report(): Promise<StoreMigrationReportGroup> {
      const autoReport = await import("./auto-report.ts");
      return {
        AUTO_MIGRATION_STATE: autoReport.AUTO_MIGRATION_STATE,
        autoMigrationReport: autoReport.autoMigrationReport,
        autoMigrationReportJson: autoReport.autoMigrationReportJson,
      };
    },
    async diagnostics(): Promise<StoreMigrationDiagnosticsGroup> {
      const [
        autoProbe,
        backup,
        cohortHere,
        deviceEvidence,
        journal,
        laneIdRepair,
        migrationRecords,
        relocationSurface,
        upgradeState,
      ] = await Promise.all([
        import("./auto-probe.ts"),
        import("./backup.ts"),
        import("./cohort-here.ts"),
        import("./device-evidence.ts"),
        import("./journal.ts"),
        import("./lane-id-repair.ts"),
        import("./migration-records.ts"),
        import("./relocation-surface.ts"),
        import("./upgrade-state.ts"),
      ]);
      return {
        interruptedSwitch: autoProbe.interruptedSwitch,
        ownMigrationRunRead: autoProbe.ownMigrationRunRead,
        knownVaultId: backup.knownVaultId,
        readSyncCopiesArchive: backup.readSyncCopiesArchive,
        syncCopiesListPath: backup.syncCopiesListPath,
        cohortStatusHere: cohortHere.cohortStatusHere,
        migrationStoreHere: cohortHere.migrationStoreHere,
        legacyDeviceEvidence: deviceEvidence.legacyDeviceEvidence,
        migrationDir: journal.migrationDir,
        readLeftFiles: journal.readLeftFiles,
        misfiledLaneIds: laneIdRepair.misfiledLaneIds,
        legacyTreeRemovedRecords: migrationRecords.legacyTreeRemovedRecords,
        standingDoneRecords: migrationRecords.standingDoneRecords,
        relocationSurface: relocationSurface.relocationSurface,
        readSelfHealUpgradeLock: upgradeState.readSelfHealUpgradeLock,
        selfHealUpgradeLockPath: upgradeState.selfHealUpgradeLockPath,
      };
    },
    async sizes(): Promise<StoreMigrationSizesGroup> {
      const sizes = await import("./sizes.ts");
      return {
        describeBytes: sizes.describeBytes,
        treeBytes: sizes.treeBytes,
      };
    },
    async upgradeRecord(): Promise<StoreMigrationUpgradeRecordGroup> {
      const upgradeState = await import("./upgrade-state.ts");
      return {
        SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS: upgradeState.SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS,
        SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS: upgradeState.SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS,
        SELF_HEAL_UPGRADE_LOCK_FILE: upgradeState.SELF_HEAL_UPGRADE_LOCK_FILE,
        SELF_HEAL_UPGRADE_LOCK_STALE_MS: upgradeState.SELF_HEAL_UPGRADE_LOCK_STALE_MS,
        SELF_HEAL_UPGRADE_MARKER_FILE: upgradeState.SELF_HEAL_UPGRADE_MARKER_FILE,
        SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS: upgradeState.SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS,
        SELF_HEAL_UPGRADE_NEXT_COMMAND: upgradeState.SELF_HEAL_UPGRADE_NEXT_COMMAND,
        SELF_HEAL_UPGRADE_OUTCOME: upgradeState.SELF_HEAL_UPGRADE_OUTCOME,
        describeSelfHealUpgradeFailure: upgradeState.describeSelfHealUpgradeFailure,
        describeSelfHealUpgradeLock: upgradeState.describeSelfHealUpgradeLock,
        lockRecordText: upgradeState.lockRecordText,
        parseLockRecord: upgradeState.parseLockRecord,
        readSelfHealUpgradeFailure: upgradeState.readSelfHealUpgradeFailure,
        readSelfHealUpgradeLock: upgradeState.readSelfHealUpgradeLock,
        selfHealUpgradeCooldownMs: upgradeState.selfHealUpgradeCooldownMs,
        selfHealUpgradeLockPath: upgradeState.selfHealUpgradeLockPath,
      };
    },
    async groups<K extends StoreMigrationGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<StoreMigrationGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as StoreMigrationGroupsOf<K>;
    },
  };
  return handle;
}
