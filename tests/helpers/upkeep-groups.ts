/**
 * The groups of the upkeep handle and the members each file gives to each
 * group: the one table the door test and the load test hold the opener to.
 */
export const UPKEEP_GROUPS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  hygieneScan: {
    "./hygiene/scan.ts": ["runHygieneScan"],
    "./hygiene/resolve-conflicts.ts": ["resolveConflictFindings", "resolveConflictFindingsAwaited"],
  },
  hygieneApply: {
    "./hygiene/plan.ts": ["buildHygienePlan"],
    "./hygiene/apply.ts": ["applyHygienePlan"],
    "./hygiene/members-at-reach.ts": ["assertRecompileEntryAtReach"],
  },
  hygieneVerdicts: {
    "./hygiene/dedup-verdicts.ts": ["annotateDedupFindings"],
  },
  captureScope: {
    "./hygiene/detectors/capture-scope.ts": ["auditArchiveStamps"],
  },
  lane: {
    "./maintenance/lane.ts": ["runMaintenance"],
    "./maintenance/lane-tasks.ts": ["buildLaneTasks"],
  },
  laneState: {
    "./maintenance/lease.ts": ["MAINTENANCE_LEASE_NAME", "currentLease"],
    "./maintenance/journal.ts": [
      "journalEntryWithoutCapacityReading",
      "listJournal",
      "recordedPriceSource",
    ],
    "./maintenance/custom-tasks.ts": ["customTasksOffNotice", "resolveCustomTasks"],
    "./maintenance/custom-task-id.ts": ["isCustomLaneTask"],
  },
  dreamSteps: {
    "./maintenance/dream-pass-steps.ts": [
      "boardDreamInputs",
      "dreamPassHost",
      "dreamPassHostAtStart",
      "dreamPassHostFor",
      "openDreamPassGroups",
    ],
    "./heal-run.ts": ["runHealEnrichment"],
  },
  actions: {
    "./maintenance/collect.ts": [
      "MAINTENANCE_COLLECT_POLICY_MEMBERS",
      "closedCollectError",
      "collectMaintenanceActions",
      "operatorSummaryMaintenance",
    ],
    "./maintenance/action-scorer.ts": ["scoreActions"],
  },
  pageLint: {
    "./page-lint.ts": ["PAGE_LINT_SKIP_REASON", "failureCode", "lintWrittenPages", "pageLintField"],
    "./page-lint-widening.ts": ["collectWideningCandidates", "wideningUnavailable"],
  },
  consolidate: {
    "./lint-consolidate.ts": ["MERGED_LINK_POLICY_MEMBERS", "lintConsolidate"],
  },
  pageDuplicates: {
    "./page-dedup.ts": [
      "PAGE_MERGE_POLICY_MEMBERS",
      "PatchWikilinksError",
      "findDuplicateCandidates",
      "mergePage",
    ],
  },
  deadLetters: {
    "./dead-letter-recovery.ts": [
      "DEAD_LETTER_ITEM_VERDICT",
      "DeadLetterRecoveryError",
      "applyRecovery",
      "classifyDeadLetter",
      "planRecovery",
    ],
  },
  payloads: {
    "./payload-inventory.ts": [
      "MORE_UNREAD",
      "buildPayloadInventory",
      "collectPayloadGarbage",
      "findOversizedContinuityRows",
      "isNameablePlace",
    ],
    "./payload-store-references.ts": ["outsideReferences"],
  },
  payloadReach: {
    "./payload-reach.ts": ["isPayloadRemotelyReadable"],
  },
  storage: {
    "./storage/report.ts": ["buildStorageReport"],
  },
  storageSizes: {
    "./storage/forecast.ts": ["STORAGE_FORECAST_TIER", "forecastStorageUsage"],
    "./storage/usage.ts": ["measureStorageUsage"],
  },
  admission: {
    "./storage/gate.ts": [
      "CAPACITY_GATE_DECISION",
      "evaluateCapacityGate",
      "evaluateIngestAdmission",
    ],
    "./storage/gate-config.ts": ["StorageGateConfigError", "loadGateStorageConfig"],
  },
  staleDependencies: {
    "./stale-dependency.ts": ["auditStaleDependencies"],
    "./hygiene/stale-dependency-join.ts": ["StaleDependencyReadError"],
  },
  sourceRemoval: {
    "./governance/store-unreachable.ts": ["storeUnreachable"],
  },
  staleness: {
    "./staleness.ts": ["MATERIALIZE_FRESHNESS", "evaluateStaleness", "stalenessReason"],
  },
  vitals: {
    "./vitals.ts": ["computeVaultVitals"],
  },
  healthBaseline: {
    "./health-baseline.ts": ["readHealthBaseline", "writeHealthBaseline"],
  },
  deadWeight: {
    "./dead-weight.ts": ["computeDeadWeight"],
  },
  watchdog: {
    "./watchdog.ts": ["runBrainWatchdog"],
  },
};

/** The types the door forwards, by the file that declares them. */
export const UPKEEP_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./hygiene/detectors/capture-scope.ts": ["ArchiveStampAudit"],
  "./hygiene/types.ts": [
    "HygieneFinding",
    "HygieneScanReport",
    "HygieneSeverity",
    "RecompileEntry",
    "RecompilePlan",
    "RecompileResult",
  ],
  "./hygiene/stale-dependency-join.ts": ["StaleDependencyRow"],
  "./maintenance/action-scorer.ts": ["ActionInputs"],
  "./maintenance/collect.ts": ["MaintenanceCollectPolicy"],
  "./maintenance/lane-tasks.ts": ["LaneTaskBuildOptions"],
  "./maintenance/dream-pass-steps.ts": ["DreamPassMigration"],
  "./maintenance/lane.ts": ["DailyWindow", "LaneTaskId", "MaintenanceTaskResult"],
  "./maintenance/relink-anchors-task.ts": ["RelinkAnchorsReport"],
  "./dead-letter-recovery.ts": ["DeadLetterRecoveryItemVerdict", "StagedSignalsPort"],
  "./page-dedup.ts": ["DedupCandidate", "PageMergePolicy"],
  "./page-lint-widening.ts": ["WideningResult"],
  "./page-lint.ts": [
    "LintWrittenPagesOptions",
    "PageLintField",
    "PageLintPolicy",
    "PageLintReport",
  ],
  "./payload-inventory.ts": ["PayloadGcResult"],
  "./ports.ts": [
    "CustomCommand",
    "CustomTaskOutcome",
    "CustomTaskRunOptions",
    "CustomTaskRunner",
    "CustomTaskSettingsPort",
    "DeadLetterPort",
    "DedupVerdictPort",
    "HygieneApplyPort",
    "HygieneScanPort",
    "PayloadReferencesPort",
    "StorageGatePort",
    "StoreMemoryPort",
  ],
  "./staleness.ts": ["StalenessResult"],
  "./storage/forecast.ts": ["StorageForecast", "StorageForecastTier"],
  "./storage/gate.ts": ["CapacityGateDecision"],
  "./storage/report.ts": ["StorageReport", "StorageReportRefusal"],
};
