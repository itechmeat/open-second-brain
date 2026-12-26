/**
 * The upkeep handle: hygiene, the maintenance lane, storage, payloads, the
 * lint and merge of pages and the watchdog, in groups loaded on demand.
 *
 * `openUpkeep()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * group it needs at the point where it needs it. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * receives its vault, its configuration and the operations of other modules
 * from the caller, in the ports the files of this module declare.
 */

/** The read-only hygiene scan and the answers of the configured conflict command. */
export interface UpkeepHygieneScanGroup
  extends
    Pick<typeof import("./hygiene/scan.ts"), "runHygieneScan">,
    Pick<
      typeof import("./hygiene/resolve-conflicts.ts"),
      "resolveConflictFindings" | "resolveConflictFindingsAwaited"
    > {}

/** The plan of a hygiene run and its application. */
export interface UpkeepHygieneApplyGroup
  extends
    Pick<typeof import("./hygiene/plan.ts"), "buildHygienePlan">,
    Pick<typeof import("./hygiene/apply.ts"), "applyHygienePlan">,
    Pick<typeof import("./hygiene/members-at-reach.ts"), "assertRecompileEntryAtReach"> {}

/** The verdicts of the decision model on findings about duplicates. */
export interface UpkeepHygieneVerdictsGroup extends Pick<
  typeof import("./hygiene/dedup-verdicts.ts"),
  "annotateDedupFindings"
> {}

/** The audit of the archive stamps. */
export interface UpkeepCaptureScopeGroup extends Pick<
  typeof import("./hygiene/detectors/capture-scope.ts"),
  "auditArchiveStamps"
> {}

/** The maintenance lane: its tasks and its run. */
export interface UpkeepLaneGroup
  extends
    Pick<typeof import("./maintenance/lane.ts"), "runMaintenance">,
    Pick<typeof import("./maintenance/lane-tasks.ts"), "buildLaneTasks"> {}

/** What a reader of the lane sees: the lease, the journal and the configured commands. */
export interface UpkeepLaneStateGroup
  extends
    Pick<typeof import("./maintenance/lease.ts"), "currentLease" | "MAINTENANCE_LEASE_NAME">,
    Pick<
      typeof import("./maintenance/journal.ts"),
      "journalEntryWithoutCapacityReading" | "listJournal" | "recordedPriceSource"
    >,
    Pick<
      typeof import("./maintenance/custom-tasks.ts"),
      "customTasksOffNotice" | "resolveCustomTasks"
    >,
    Pick<typeof import("./maintenance/custom-task-id.ts"), "isCustomLaneTask"> {}

/** The steps a dream pass takes from its host, the heal step among them. */
export interface UpkeepDreamStepsGroup
  extends
    Pick<
      typeof import("./maintenance/dream-pass-steps.ts"),
      | "boardDreamInputs"
      | "dreamPassHost"
      | "dreamPassHostAtStart"
      | "dreamPassHostFor"
      | "openDreamPassGroups"
    >,
    Pick<typeof import("./heal-run.ts"), "runHealEnrichment"> {}

/** The maintenance actions a digest and a summary propose, and their order. */
export interface UpkeepActionsGroup
  extends
    Pick<
      typeof import("./maintenance/collect.ts"),
      | "MAINTENANCE_COLLECT_POLICY_MEMBERS"
      | "closedCollectError"
      | "collectMaintenanceActions"
      | "operatorSummaryMaintenance"
    >,
    Pick<typeof import("./maintenance/action-scorer.ts"), "scoreActions"> {}

/** The lint of the pages a call wrote, and the pages it could widen to. */
export interface UpkeepPageLintGroup
  extends
    Pick<
      typeof import("./page-lint.ts"),
      "PAGE_LINT_SKIP_REASON" | "failureCode" | "lintWrittenPages" | "pageLintField"
    >,
    Pick<
      typeof import("./page-lint-widening.ts"),
      "collectWideningCandidates" | "wideningUnavailable"
    > {}

/** The candidates of a consolidation. */
export interface UpkeepConsolidateGroup extends Pick<
  typeof import("./lint-consolidate.ts"),
  "MERGED_LINK_POLICY_MEMBERS" | "lintConsolidate"
> {}

/** Duplicate pages and their merge. */
export interface UpkeepPageDuplicatesGroup extends Pick<
  typeof import("./page-dedup.ts"),
  "PAGE_MERGE_POLICY_MEMBERS" | "PatchWikilinksError" | "findDuplicateCandidates" | "mergePage"
> {}

/** The recovery of a delivery that failed. */
export interface UpkeepDeadLettersGroup extends Pick<
  typeof import("./dead-letter-recovery.ts"),
  | "DEAD_LETTER_ITEM_VERDICT"
  | "DeadLetterRecoveryError"
  | "applyRecovery"
  | "classifyDeadLetter"
  | "planRecovery"
> {}

/**
 * The inventory of stored payloads and the collection of unreferenced ones,
 * with the reader of the references outside the vault folder that both take.
 */
export interface UpkeepPayloadsGroup
  extends
    Pick<
      typeof import("./payload-inventory.ts"),
      | "MORE_UNREAD"
      | "buildPayloadInventory"
      | "collectPayloadGarbage"
      | "findOversizedContinuityRows"
      | "isNameablePlace"
    >,
    Pick<typeof import("./payload-store-references.ts"), "outsideReferences"> {}

/** Whether a payload may be read below local reach, without the scan of its references. */
export interface UpkeepPayloadReachGroup extends Pick<
  typeof import("./payload-reach.ts"),
  "isPayloadRemotelyReadable"
> {}

/** The report on the sizes of a brain. */
export interface UpkeepStorageGroup extends Pick<
  typeof import("./storage/report.ts"),
  "buildStorageReport"
> {}

/** The sizes of a brain and their forecast, without the report on them. */
export interface UpkeepStorageSizesGroup
  extends
    Pick<typeof import("./storage/forecast.ts"), "STORAGE_FORECAST_TIER" | "forecastStorageUsage">,
    Pick<typeof import("./storage/usage.ts"), "measureStorageUsage"> {}

/** The capacity gate of an import. */
export interface UpkeepAdmissionGroup
  extends
    Pick<
      typeof import("./storage/gate.ts"),
      "CAPACITY_GATE_DECISION" | "evaluateCapacityGate" | "evaluateIngestAdmission"
    >,
    Pick<
      typeof import("./storage/gate-config.ts"),
      "StorageGateConfigError" | "loadGateStorageConfig"
    > {}

/** The pages whose sources changed after them. */
export interface UpkeepStaleDependenciesGroup
  extends
    Pick<typeof import("./stale-dependency.ts"), "auditStaleDependencies">,
    Pick<typeof import("./hygiene/stale-dependency-join.ts"), "StaleDependencyReadError"> {}

/** The parts of the store a removal of a source cannot read. */
export interface UpkeepSourceRemovalGroup extends Pick<
  typeof import("./governance/store-unreachable.ts"),
  "storeUnreachable"
> {}

/** How fresh a derived page is. */
export interface UpkeepStalenessGroup extends Pick<
  typeof import("./staleness.ts"),
  "MATERIALIZE_FRESHNESS" | "evaluateStaleness" | "stalenessReason"
> {}

/** The scorecard of a vault. */
export interface UpkeepVitalsGroup extends Pick<
  typeof import("./vitals.ts"),
  "computeVaultVitals"
> {}

/** The checks of the watchdog. */
export interface UpkeepWatchdogGroup extends Pick<
  typeof import("./watchdog.ts"),
  "runBrainWatchdog"
> {}

/** The recalled artifacts nobody used, for the recall telemetry. */
export interface UpkeepDeadWeightGroup extends Pick<
  typeof import("./dead-weight.ts"),
  "computeDeadWeight"
> {}

/** The watermark before which the health advisories stay silent, read and written. */
export interface UpkeepHealthBaselineGroup extends Pick<
  typeof import("./health-baseline.ts"),
  "readHealthBaseline" | "writeHealthBaseline"
> {}

/** The groups of the handle by name. */
export interface UpkeepGroups {
  readonly hygieneScan: UpkeepHygieneScanGroup;
  readonly hygieneApply: UpkeepHygieneApplyGroup;
  readonly hygieneVerdicts: UpkeepHygieneVerdictsGroup;
  readonly captureScope: UpkeepCaptureScopeGroup;
  readonly lane: UpkeepLaneGroup;
  readonly laneState: UpkeepLaneStateGroup;
  readonly dreamSteps: UpkeepDreamStepsGroup;
  readonly actions: UpkeepActionsGroup;
  readonly pageLint: UpkeepPageLintGroup;
  readonly consolidate: UpkeepConsolidateGroup;
  readonly pageDuplicates: UpkeepPageDuplicatesGroup;
  readonly deadLetters: UpkeepDeadLettersGroup;
  readonly payloads: UpkeepPayloadsGroup;
  readonly payloadReach: UpkeepPayloadReachGroup;
  readonly storage: UpkeepStorageGroup;
  readonly storageSizes: UpkeepStorageSizesGroup;
  readonly admission: UpkeepAdmissionGroup;
  readonly staleDependencies: UpkeepStaleDependenciesGroup;
  readonly sourceRemoval: UpkeepSourceRemovalGroup;
  readonly staleness: UpkeepStalenessGroup;
  readonly vitals: UpkeepVitalsGroup;
  readonly watchdog: UpkeepWatchdogGroup;
  readonly deadWeight: UpkeepDeadWeightGroup;
  readonly healthBaseline: UpkeepHealthBaselineGroup;
}

/** The name of a group of the handle. */
export type UpkeepGroupName = keyof UpkeepGroups;

/**
 * The members of several groups in one object: those of every named group.
 * A name chosen at run time gives the members of one of its groups only, so
 * its type is a choice between them, never all of them.
 */
export type UpkeepGroupsOf<K extends ReadonlyArray<UpkeepGroupName>> = K extends readonly [
  infer First extends UpkeepGroupName,
  ...infer Rest extends ReadonlyArray<UpkeepGroupName>,
]
  ? UpkeepGroups[First] & UpkeepGroupsOf<Rest>
  : unknown;

/** The upkeep handle: one loader per group, and the members of several groups at once. */
export interface UpkeepHandle {
  hygieneScan(): Promise<UpkeepHygieneScanGroup>;
  hygieneApply(): Promise<UpkeepHygieneApplyGroup>;
  hygieneVerdicts(): Promise<UpkeepHygieneVerdictsGroup>;
  captureScope(): Promise<UpkeepCaptureScopeGroup>;
  lane(): Promise<UpkeepLaneGroup>;
  laneState(): Promise<UpkeepLaneStateGroup>;
  dreamSteps(): Promise<UpkeepDreamStepsGroup>;
  actions(): Promise<UpkeepActionsGroup>;
  pageLint(): Promise<UpkeepPageLintGroup>;
  consolidate(): Promise<UpkeepConsolidateGroup>;
  pageDuplicates(): Promise<UpkeepPageDuplicatesGroup>;
  deadLetters(): Promise<UpkeepDeadLettersGroup>;
  payloads(): Promise<UpkeepPayloadsGroup>;
  payloadReach(): Promise<UpkeepPayloadReachGroup>;
  storage(): Promise<UpkeepStorageGroup>;
  storageSizes(): Promise<UpkeepStorageSizesGroup>;
  admission(): Promise<UpkeepAdmissionGroup>;
  staleDependencies(): Promise<UpkeepStaleDependenciesGroup>;
  sourceRemoval(): Promise<UpkeepSourceRemovalGroup>;
  staleness(): Promise<UpkeepStalenessGroup>;
  vitals(): Promise<UpkeepVitalsGroup>;
  watchdog(): Promise<UpkeepWatchdogGroup>;
  deadWeight(): Promise<UpkeepDeadWeightGroup>;
  healthBaseline(): Promise<UpkeepHealthBaselineGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends ReadonlyArray<UpkeepGroupName>>(...names: K): Promise<UpkeepGroupsOf<K>>;
}

export function openUpkeep(): UpkeepHandle {
  const handle: UpkeepHandle = {
    async hygieneScan(): Promise<UpkeepHygieneScanGroup> {
      const [scan, resolveConflicts] = await Promise.all([
        import("./hygiene/scan.ts"),
        import("./hygiene/resolve-conflicts.ts"),
      ]);
      return {
        runHygieneScan: scan.runHygieneScan,
        resolveConflictFindings: resolveConflicts.resolveConflictFindings,
        resolveConflictFindingsAwaited: resolveConflicts.resolveConflictFindingsAwaited,
      };
    },
    async hygieneApply(): Promise<UpkeepHygieneApplyGroup> {
      const [plan, apply, membersAtReach] = await Promise.all([
        import("./hygiene/plan.ts"),
        import("./hygiene/apply.ts"),
        import("./hygiene/members-at-reach.ts"),
      ]);
      return {
        buildHygienePlan: plan.buildHygienePlan,
        applyHygienePlan: apply.applyHygienePlan,
        assertRecompileEntryAtReach: membersAtReach.assertRecompileEntryAtReach,
      };
    },
    async hygieneVerdicts(): Promise<UpkeepHygieneVerdictsGroup> {
      const dedupVerdicts = await import("./hygiene/dedup-verdicts.ts");
      return {
        annotateDedupFindings: dedupVerdicts.annotateDedupFindings,
      };
    },
    async captureScope(): Promise<UpkeepCaptureScopeGroup> {
      const captureScope = await import("./hygiene/detectors/capture-scope.ts");
      return {
        auditArchiveStamps: captureScope.auditArchiveStamps,
      };
    },
    async lane(): Promise<UpkeepLaneGroup> {
      const [lane, laneTasks] = await Promise.all([
        import("./maintenance/lane.ts"),
        import("./maintenance/lane-tasks.ts"),
      ]);
      return {
        runMaintenance: lane.runMaintenance,
        buildLaneTasks: laneTasks.buildLaneTasks,
      };
    },
    async laneState(): Promise<UpkeepLaneStateGroup> {
      const [lease, journal, customTasks, customTaskId] = await Promise.all([
        import("./maintenance/lease.ts"),
        import("./maintenance/journal.ts"),
        import("./maintenance/custom-tasks.ts"),
        import("./maintenance/custom-task-id.ts"),
      ]);
      return {
        currentLease: lease.currentLease,
        MAINTENANCE_LEASE_NAME: lease.MAINTENANCE_LEASE_NAME,
        journalEntryWithoutCapacityReading: journal.journalEntryWithoutCapacityReading,
        listJournal: journal.listJournal,
        recordedPriceSource: journal.recordedPriceSource,
        customTasksOffNotice: customTasks.customTasksOffNotice,
        resolveCustomTasks: customTasks.resolveCustomTasks,
        isCustomLaneTask: customTaskId.isCustomLaneTask,
      };
    },
    async dreamSteps(): Promise<UpkeepDreamStepsGroup> {
      const [dreamPassSteps, healRun] = await Promise.all([
        import("./maintenance/dream-pass-steps.ts"),
        import("./heal-run.ts"),
      ]);
      return {
        boardDreamInputs: dreamPassSteps.boardDreamInputs,
        dreamPassHost: dreamPassSteps.dreamPassHost,
        dreamPassHostAtStart: dreamPassSteps.dreamPassHostAtStart,
        dreamPassHostFor: dreamPassSteps.dreamPassHostFor,
        openDreamPassGroups: dreamPassSteps.openDreamPassGroups,
        runHealEnrichment: healRun.runHealEnrichment,
      };
    },
    async actions(): Promise<UpkeepActionsGroup> {
      const [collect, actionScorer] = await Promise.all([
        import("./maintenance/collect.ts"),
        import("./maintenance/action-scorer.ts"),
      ]);
      return {
        MAINTENANCE_COLLECT_POLICY_MEMBERS: collect.MAINTENANCE_COLLECT_POLICY_MEMBERS,
        closedCollectError: collect.closedCollectError,
        collectMaintenanceActions: collect.collectMaintenanceActions,
        operatorSummaryMaintenance: collect.operatorSummaryMaintenance,
        scoreActions: actionScorer.scoreActions,
      };
    },
    async pageLint(): Promise<UpkeepPageLintGroup> {
      const [pageLint, pageLintWidening] = await Promise.all([
        import("./page-lint.ts"),
        import("./page-lint-widening.ts"),
      ]);
      return {
        PAGE_LINT_SKIP_REASON: pageLint.PAGE_LINT_SKIP_REASON,
        failureCode: pageLint.failureCode,
        lintWrittenPages: pageLint.lintWrittenPages,
        pageLintField: pageLint.pageLintField,
        collectWideningCandidates: pageLintWidening.collectWideningCandidates,
        wideningUnavailable: pageLintWidening.wideningUnavailable,
      };
    },
    async consolidate(): Promise<UpkeepConsolidateGroup> {
      const lintConsolidate = await import("./lint-consolidate.ts");
      return {
        MERGED_LINK_POLICY_MEMBERS: lintConsolidate.MERGED_LINK_POLICY_MEMBERS,
        lintConsolidate: lintConsolidate.lintConsolidate,
      };
    },
    async pageDuplicates(): Promise<UpkeepPageDuplicatesGroup> {
      const pageDedup = await import("./page-dedup.ts");
      return {
        PAGE_MERGE_POLICY_MEMBERS: pageDedup.PAGE_MERGE_POLICY_MEMBERS,
        PatchWikilinksError: pageDedup.PatchWikilinksError,
        findDuplicateCandidates: pageDedup.findDuplicateCandidates,
        mergePage: pageDedup.mergePage,
      };
    },
    async deadLetters(): Promise<UpkeepDeadLettersGroup> {
      const deadLetterRecovery = await import("./dead-letter-recovery.ts");
      return {
        DEAD_LETTER_ITEM_VERDICT: deadLetterRecovery.DEAD_LETTER_ITEM_VERDICT,
        DeadLetterRecoveryError: deadLetterRecovery.DeadLetterRecoveryError,
        applyRecovery: deadLetterRecovery.applyRecovery,
        classifyDeadLetter: deadLetterRecovery.classifyDeadLetter,
        planRecovery: deadLetterRecovery.planRecovery,
      };
    },
    async payloads(): Promise<UpkeepPayloadsGroup> {
      const [payloadInventory, payloadStoreReferences] = await Promise.all([
        import("./payload-inventory.ts"),
        import("./payload-store-references.ts"),
      ]);
      return {
        MORE_UNREAD: payloadInventory.MORE_UNREAD,
        buildPayloadInventory: payloadInventory.buildPayloadInventory,
        collectPayloadGarbage: payloadInventory.collectPayloadGarbage,
        findOversizedContinuityRows: payloadInventory.findOversizedContinuityRows,
        isNameablePlace: payloadInventory.isNameablePlace,
        outsideReferences: payloadStoreReferences.outsideReferences,
      };
    },
    async payloadReach(): Promise<UpkeepPayloadReachGroup> {
      const payloadReach = await import("./payload-reach.ts");
      return {
        isPayloadRemotelyReadable: payloadReach.isPayloadRemotelyReadable,
      };
    },
    async storage(): Promise<UpkeepStorageGroup> {
      const report = await import("./storage/report.ts");
      return {
        buildStorageReport: report.buildStorageReport,
      };
    },
    async storageSizes(): Promise<UpkeepStorageSizesGroup> {
      const [forecast, usage] = await Promise.all([
        import("./storage/forecast.ts"),
        import("./storage/usage.ts"),
      ]);
      return {
        STORAGE_FORECAST_TIER: forecast.STORAGE_FORECAST_TIER,
        forecastStorageUsage: forecast.forecastStorageUsage,
        measureStorageUsage: usage.measureStorageUsage,
      };
    },
    async admission(): Promise<UpkeepAdmissionGroup> {
      const [gate, gateConfig] = await Promise.all([
        import("./storage/gate.ts"),
        import("./storage/gate-config.ts"),
      ]);
      return {
        CAPACITY_GATE_DECISION: gate.CAPACITY_GATE_DECISION,
        evaluateCapacityGate: gate.evaluateCapacityGate,
        evaluateIngestAdmission: gate.evaluateIngestAdmission,
        StorageGateConfigError: gateConfig.StorageGateConfigError,
        loadGateStorageConfig: gateConfig.loadGateStorageConfig,
      };
    },
    async staleDependencies(): Promise<UpkeepStaleDependenciesGroup> {
      const [staleDependency, staleDependencyJoin] = await Promise.all([
        import("./stale-dependency.ts"),
        import("./hygiene/stale-dependency-join.ts"),
      ]);
      return {
        auditStaleDependencies: staleDependency.auditStaleDependencies,
        StaleDependencyReadError: staleDependencyJoin.StaleDependencyReadError,
      };
    },
    async sourceRemoval(): Promise<UpkeepSourceRemovalGroup> {
      const storeUnreachable = await import("./governance/store-unreachable.ts");
      return {
        storeUnreachable: storeUnreachable.storeUnreachable,
      };
    },
    async staleness(): Promise<UpkeepStalenessGroup> {
      const staleness = await import("./staleness.ts");
      return {
        MATERIALIZE_FRESHNESS: staleness.MATERIALIZE_FRESHNESS,
        evaluateStaleness: staleness.evaluateStaleness,
        stalenessReason: staleness.stalenessReason,
      };
    },
    async vitals(): Promise<UpkeepVitalsGroup> {
      const vitals = await import("./vitals.ts");
      return {
        computeVaultVitals: vitals.computeVaultVitals,
      };
    },
    async watchdog(): Promise<UpkeepWatchdogGroup> {
      const watchdog = await import("./watchdog.ts");
      return {
        runBrainWatchdog: watchdog.runBrainWatchdog,
      };
    },
    async deadWeight(): Promise<UpkeepDeadWeightGroup> {
      const deadWeight = await import("./dead-weight.ts");
      return {
        computeDeadWeight: deadWeight.computeDeadWeight,
      };
    },
    async healthBaseline(): Promise<UpkeepHealthBaselineGroup> {
      const healthBaseline = await import("./health-baseline.ts");
      return {
        readHealthBaseline: healthBaseline.readHealthBaseline,
        writeHealthBaseline: healthBaseline.writeHealthBaseline,
      };
    },
    async groups<K extends ReadonlyArray<UpkeepGroupName>>(
      ...names: K
    ): Promise<UpkeepGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as UpkeepGroupsOf<K>;
    },
  };
  return handle;
}
