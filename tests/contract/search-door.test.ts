/**
 * The public surface of the door of `core/search`: the door exports the
 * opener `openSearch`, type names, and the values a table, a schema or a
 * constant of another module reads while its file is loaded. Every other
 * value is a member of exactly one group of the search handle;
 * `SEARCH_GROUP_FILES` holds the files each group loads and `INVENTORY` the
 * members each file contributes, each member the identical binding its file
 * declares. `RECORDED` is the whole list of shipped edges past the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openSearch } from "../../src/core/search/index.ts";
import { SEARCH_GROUP_FILES, SEARCH_READ_GROUPS } from "../helpers/search-groups.ts";

setDefaultTimeout(60_000);
const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = join(REPO, "src", "core", "search", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./activation/store.ts": {
    values: [
      "ACCESS_EVENT_MAX_COUNT",
      "ACCESS_EVENT_RETENTION_DAYS",
      "computeActivationState",
      "loadAccessEvents",
      "sweepActivationEvents",
    ],
    types: [],
  },
  "./attestation-index-stamp.ts": { values: ["attestationIndexStampReader"], types: [] },
  "./belief-semantic-load.ts": {
    values: ["discloseSpentQuery", "loadBeliefSemanticRelevance", "spentQueryDisclosure"],
    types: ["BeliefSemanticRelevance"],
  },
  "./bench/fixture.ts": { values: ["loadBenchFixture"], types: [] },
  "./bench/guards.ts": { values: ["BenchRefusalError"], types: [] },
  "./bench/locomo.ts": { values: ["loadLocomoFixture"], types: [] },
  "./bench/longmemeval.ts": { values: ["loadLongMemEvalFixture"], types: [] },
  "./bench/phases.ts": { values: ["runMemoryBench"], types: ["BenchHost"] },
  "./bench/replay.ts": { values: ["loadReplayBenchFixture"], types: [] },
  "./bench/types.ts": {
    values: [],
    types: [
      "BenchPinnedKnobs",
      "BenchReport",
      "BenchSampleRequest",
      "BenchSuiteLoad",
      "BenchSuiteLoadOptions",
      "BenchSuiteRegistration",
    ],
  },
  "./benchmark.ts": {
    values: ["parseRecallBenchmarkDataset", "runRecallBenchmark"],
    types: ["RecallBenchmarkQueryResult", "RecallBenchmarkReport"],
  },
  "./brain-store/changes-probe.ts": { values: ["buildBrainChanges"], types: ["BrainChangesView"] },
  "./brain-store/constants.ts": {
    values: ["SEARCH_SOURCES", "STORE_INDEX_GENERATION_KEY", "isSearchSource"],
    types: [],
  },
  "./brain-store/index-summary.ts": { values: ["readStoreIndexSummary"], types: [] },
  "../store/index-location.ts": { values: ["probeIndexedStore", "storeIndexPath"], types: [] },
  "./build-progress.ts": { values: ["indexBuildDetails", "readIndexBuild"], types: [] },
  "./capability-tier.ts": {
    values: [
      "SEMANTIC_CAPABILITY_CODE",
      "resolveSemanticCapability",
      "semanticCapabilityIsBlocked",
      "semanticCapabilityLabel",
    ],
    types: [],
  },
  "./cards.ts": { values: ["expandHit"], types: [] },
  "./coverage.ts": { values: ["isRareTerm"], types: [] },
  "./cross-vault.ts": { values: ["searchAcrossVaults"], types: [] },
  "./dangling-targets.ts": {
    values: ["DANGLING_SCAN", "DANGLING_SCAN_DEFAULT_LIMIT", "listDanglingTargets"],
    types: ["DanglingScanResult"],
  },
  "./disclosure-mode.ts": {
    values: ["DISCLOSURE_MODE", "DISCLOSURE_MODES", "isDisclosureMode"],
    types: [],
  },
  "./embedding-spend.ts": {
    values: [
      "COST_GATE_KEY",
      "EMBEDDING_GATE_REASON",
      "FORCE_COST_FLAG",
      "PRICE_UNKNOWN_LABEL",
      "USD_DECIMALS",
      "formatEstimatedUsd",
    ],
    types: ["EmbeddingGateReason"],
  },
  "./embeddings/contract.ts": { values: [], types: ["EmbeddingProvider"] },
  "./embeddings/credential-report.ts": {
    values: ["EMBEDDING_KEY_CONFIG", "EMBEDDING_KEY_ENV"],
    types: [],
  },
  "./embeddings/presets.ts": {
    values: ["EMBEDDING_MODEL_PRESETS", "RECOMMENDED_EMBEDDING_MODEL"],
    types: ["EmbeddingModelPreset"],
  },
  "./embeddings/pricing.ts": {
    values: ["EMBEDDING_PRICE_MODEL_KEY", "EMBEDDING_PRICE_RATE_KEY", "isEmbeddingPriceSource"],
    types: ["EmbeddingPriceSource"],
  },
  "./embeddings/provider.ts": { values: ["makeProvider"], types: [] },
  "./embeddings/registry.ts": {
    values: [
      "addProviderProfile",
      "envKeyList",
      "getProviderProfile",
      "loadProviderRegistry",
      "removeProviderProfile",
    ],
    types: [],
  },
  "./enrich.ts": { values: ["projectScoreBreakdown"], types: [] },
  "./event-anchor-backfill.ts": {
    values: ["planEventAnchorBackfill"],
    types: ["EventAnchorBackfillResult"],
  },
  "./event-time-status.ts": {
    values: ["eventTimeStatus", "renderEventTimeStatus", "serializeEventTimeStatus"],
    types: ["EventTimeStatus"],
  },
  "./evidence-pack.ts": { values: ["serializeEvidencePack"], types: [] },
  "./explain-envelope.ts": {
    values: ["EXPLAIN_OFF", "explainEnvelope", "retrievalTraceUnavailableReason"],
    types: ["ExplainRequest"],
  },
  "./feedback-capture.ts": { values: ["captureRecallFeedback"], types: [] },
  "./feedback.ts": {
    values: [
      "LEARNED_WEIGHT_MAX",
      "LEARNED_WEIGHT_MIN",
      "loadFeedbackEvents",
      "readLearnedWeights",
      "resetLearnedWeights",
    ],
    types: ["LearnedWeights"],
  },
  "./file-recall.ts": { values: ["fileContextRecall"], types: [] },
  "./freshen.ts": {
    values: [
      "freshenStatus",
      "maybeFreshenIndex",
      "recordFreshenOutcome",
      "releaseFreshen",
      "renderFreshenStatus",
      "serializeFreshenStatus",
      "settleFreshenPending",
    ],
    types: ["FreshenDecision", "FreshenStatus"],
  },
  "./fts-match-mode.ts": {
    values: ["FTS_MATCH_MODE", "FTS_MATCH_MODES", "isFtsMatchMode"],
    types: [],
  },
  "./fts.ts": { values: ["buildFtsMatch"], types: [] },
  "./gaps/gap-loop.ts": { values: ["autoCloseRecalledGaps", "promoteGapsToTasks"], types: [] },
  "./gaps/gap-recall.ts": {
    values: ["GAP_RECALL_MAX_ROWS", "gapScopedRecallRetriever"],
    types: [],
  },
  "./graph-prepass.ts": { values: ["planRead"], types: [] },
  "./index-estimate.ts": {
    values: [
      "describeIndexEstimate",
      "estimateIndexBuild",
      "formatEstimateBytes",
      "readIndexCensus",
    ],
    types: ["IndexCensus"],
  },
  "./index-repair.ts": { values: ["owesRepairBeyondUpgrade", "planIndexRepair"], types: [] },
  "./index-watch.ts": { values: ["IndexWatchPlanner"], types: [] },
  "./indexer.ts": {
    values: [
      "embeddingSpendOf",
      "estimatePendingEmbeddingSpend",
      "indexBehindCount",
      "indexCheck",
      "indexStatus",
      "indexVault",
      "reindexVault",
    ],
    types: ["EmbeddingSpendPreview", "IndexVaultOptions"],
  },
  "./line-numbering.ts": { values: ["charSpanToLineSpan", "formatLinePointer"], types: [] },
  "./link-constraints.ts": { values: ["readBlockedRelationRows"], types: [] },
  "./link-ratchet.ts": {
    values: [
      "DANGLING_LINK_DEFINITION",
      "LINK_RATCHET_FIX_COMMAND",
      "judgeSubject",
      "measureFromIndex",
      "measureVault",
      "parseCeiling",
      "serializeCeiling",
    ],
    types: [
      "LinkRatchetCeiling",
      "LinkRatchetMeasurement",
      "LinkRatchetUnmeasurableReason",
      "LinkRatchetVerdict",
    ],
  },
  "./maintenance-spend-receipt.ts": { values: [], types: ["MaintenanceSpendReceipt"] },
  "./near-duplicate-vectors.ts": {
    values: ["storedVectorSimilarities"],
    types: ["StoredVectorSimilarity", "StoredVectorStatus"],
  },
  "./pack-stamp.ts": {
    values: ["PACK_STAMP_READ_MEMBERS", "buildPackStamp", "packStampTokens"],
    types: ["PackStampReads"],
  },
  "./parked-index.ts": {
    values: ["describeKeptParkedIndex", "parkedIndexStatus"],
    types: ["ParkedIndexStatus", "ParkedIndexTarget"],
  },
  "./parked-set-aside.ts": { values: ["setAsideParkedIndex"], types: [] },
  "./pipeline/outcome.ts": { values: ["corpusVerdictAtReach", "probeRetrievalCorpus"], types: [] },
  "./pipeline/request.ts": { values: ["SEARCH_LIMIT_MAX", "SEARCH_LIMIT_MIN"], types: [] },
  "./post-write-refresh.ts": {
    values: ["claimNoteWriteRefresh", "noteRefreshOperations"],
    types: [],
  },
  "./property-filter.ts": { values: ["parseDegreePredicate"], types: ["DegreePredicate"] },
  "./property-pushdown.ts": { values: ["SEARCH_KINDS", "isSearchKind"], types: [] },
  "./provider-consent.ts": {
    values: ["providerConsentIsDeclined", "resolveProviderConsent"],
    types: [],
  },
  "./provider-probe.ts": { values: ["PROVIDER_PROBE"], types: [] },
  "./query-demand.ts": {
    values: [
      "aggregateQueryDemand",
      "recordQueryDemand",
      "recordRecallAdequacyDemand",
      "serializeQueryDemandReport",
    ],
    types: [],
  },
  "./query.ts": {
    values: [
      "BrainNotFoundError",
      "queryByLogSince",
      "queryByPreference",
      "queryByRuleTopic",
      "readAllLogEntries",
    ],
    types: ["QueryByTopicOptions", "RecordReads"],
  },
  "./recall-adequacy.ts": { values: ["assessRecallAdequacy"], types: [] },
  "./recall-hint.ts": { values: ["deriveRecallHint"], types: ["RecallHintInput"] },
  "./recall-telemetry.ts": {
    values: [
      "RECALL_SIGNALS_UNMEASURED_CARDS",
      "deriveRecallSignals",
      "emitRecallTelemetry",
      "recallTelemetryEnvelope",
      "summarizeRecallTelemetry",
    ],
    types: ["RecallQualitySignals", "RecallSignalsUnmeasured", "RecallTelemetryOptions"],
  },
  "./recall-types.ts": {
    values: [],
    types: [
      "RecallAbstainReason",
      "RecallCandidate",
      "RecallInjectDecision",
      "RecallInjectDecisionModelInfo",
      "RecallInjectFilter",
      "RecallInjectFilterInput",
      "RecallInjectFilterMode",
      "RecallInjectFilterVerdict",
      "RecallInjectOptions",
      "RecallInjectedNote",
      "RecallResultSet",
      "RecallRetriever",
      "RecallRetrieverFilter",
      "RecallSliceOutcome",
    ],
  },
  "./reinforce.ts": { values: ["recordReinforce"], types: [] },
  "./rerank-eval-gate.ts": {
    values: ["runRerankEvalGate"],
    types: ["RerankDelta", "RerankEvalGateResult"],
  },
  "./rerank-fit-check.ts": { values: ["rerankFitCheck"], types: [] },
  "./rerank/registry.ts": {
    values: [
      "addRerankProviderProfile",
      "getRerankProviderProfile",
      "loadRerankRegistry",
      "removeRerankProviderProfile",
    ],
    types: [],
  },
  "./retrieval-plan.ts": { values: ["buildRetrievalPlan", "serializeRetrievalPlan"], types: [] },
  "./retrieval-trail.ts": {
    values: ["describeRetrievalDegradation", "retrievalTrailEnvelope"],
    types: [],
  },
  "./schema.ts": { values: ["LATEST_SCHEMA_VERSION"], types: [] },
  "./search-config.ts": {
    values: [
      "SEARCH_CONFIG_MEMBERS",
      "resolveCredentialContext",
      "resolveSearchConfig",
      "searchConfigNeeds",
    ],
    types: [],
  },
  "./search-options-descriptor.ts": {
    values: ["SEARCH_OPTION_ROWS", "deriveSearchInputSchema"],
    types: [],
  },
  "./search-result.ts": { values: [], types: ["BrainSearchResult", "DuplicatePassageLocation"] },
  "./search.ts": { values: ["search"], types: [] },
  "./self-heal.ts": { values: ["healIndex"], types: [] },
  "./serialize.ts": {
    values: [
      "serializeChunkWindowCensus",
      "serializeEmbedderRecordCensus",
      "serializeIndexStatus",
      "serializePendingVectorCensus",
      "serializeSearchCard",
      "serializeStampMismatches",
      "serializeVisibilityHonestyFinding",
    ],
    types: [],
  },
  "./session-focus.ts": {
    values: [
      "clearSessionFocus",
      "normalizeSessionFocus",
      "readActiveSessionFocus",
      "readSessionFocus",
      "scoreSessionFocusTarget",
      "sessionFocusIsActive",
      "sessionFocusPath",
      "writeSessionFocus",
    ],
    types: [],
  },
  "./snippet-window.ts": {
    values: [
      "ELLIPSIS",
      "HEAD_WINDOW_START",
      "NO_MATCH_OFFSET",
      "alignToCodePointStart",
      "caseInsensitiveIndex",
      "markWindow",
      "matchOffset",
      "snippetAround",
      "windowStartWithin",
    ],
    types: [],
  },
  "./store.ts": { values: ["Store"], types: ["Store"] },
  "./store/brain-records.ts": { values: ["getRecord", "headSeq", "ownRecordsTail"], types: [] },
  "./store/chunks.ts": { values: [], types: ["ChunkHoldExclusion"] },
  "./store/documents.ts": { values: [], types: ["DocumentInput"] },
  "./store/embedding-abi.ts": {
    values: [
      "EMBEDDING_ABI_FIX_COMMAND",
      "contradictedAbiFields",
      "peekEmbeddingAbiSync",
      "runtimeEmbeddingAbi",
    ],
    types: [],
  },
  "./store/keyword.ts": { values: [], types: ["KeywordHit"] },
  "./store/lifecycle.ts": { values: ["runIntegrityCheck"], types: [] },
  "./store/sql.ts": { values: ["nowIso"], types: [] },
  "./store/state.ts": {
    values: [
      "EMBEDDING_VEC_VERSION_STATE_KEY",
      "INTEGRITY_CHECKED_AT_STATE_KEY",
      "INTEGRITY_FAULT_STATE_KEY",
      "LAST_INDEXED_AT_STATE_KEY",
      "deleteState",
      "describeUnreadableIndex",
      "getState",
      "setState",
    ],
    types: [],
  },
  "./store/vectors.ts": { values: ["loadVecExtension"], types: [] },
  "./store/writer-lock.ts": {
    values: [
      "WRITER_LEASE_BLOCKING_BUDGET_MS",
      "acquireWriterLock",
      "isWriterLockHeld",
      "keepWriterLeasesFresh",
    ],
    types: [],
  },
  "./structured-query.ts": {
    values: ["parseStructuredRecallQueryDocument", "structuredRecallQueryText"],
    types: [],
  },
  "./surfacing-gate.ts": {
    values: ["evaluateGradedSurfacing", "evaluateSurfacingGate"],
    types: [],
  },
  "./surfacing-key.ts": { values: ["computeSurfacingKey"], types: ["SurfacingKeyDecision"] },
  "./time-range.ts": { values: ["parseTimeBounds", "resolveTimeRange"], types: ["TimeBounds"] },
  "./trigram-prefilter.ts": { values: ["planTrigramPrefilter"], types: [] },
  "./tuning-store.ts": { values: ["loadTunedParameters", "resetTuning"], types: [] },
  "./tuning.ts": { values: ["tuneRecall"], types: [] },
  "./types.ts": {
    values: ["chunkWindowDiagnosticCode"],
    types: [
      "ChunkWindowCensus",
      "CredentialSourceReport",
      "EmbedderRecordCensus",
      "IndexCheckReport",
      "IndexStats",
      "IndexStatusSnapshot",
      "PendingVectorCensus",
      "QueryIntent",
      "ReindexStartInput",
      "ResolvedEmbeddingConfig",
      "ResolvedRerankConfig",
      "ResolvedSearchConfig",
      "SearchConfigOperations",
      "SearchLaneTiming",
      "SearchOutcome",
      "SearchSessionFocus",
      "VisibilityHonestyFinding",
    ],
  },
  "./vector-backfill.ts": { values: ["planVectorBackfill"], types: ["VectorBackfillResult"] },
  "./vocabulary.ts": { values: [], types: ["RetrievalDegradationCode"] },
  "./walker.ts": { values: ["WALK_SCOPE_MEMBERS", "walkVault"], types: ["WalkScope"] },
  "./watch-runner.ts": { values: ["IndexWatchRunner"], types: [] },
  "./with-timeout.ts": { values: ["withTimeout"], types: [] },
};

/** The values the door exports itself, by the file that declares each. */
const LOAD_TIME_VALUES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./search-error.ts": ["EMBEDDING_QUOTA_MESSAGE", "SEARCH_ERROR_CODES", "SearchError"],
  "./vocabulary.ts": [
    "CHANGES_DEFAULT_LIMIT",
    "CHANGES_MAX_LIMIT",
    "LONGMEMEVAL_SUITE_NAME",
    "RECALL_INJECT_MAX_NOTES",
    "RETRIEVAL_DEGRADATION",
    "RETRIEVAL_DEGRADATION_CODES",
    "RETRIEVAL_TRAIL_KEY",
    "SEMANTIC_VECTOR_CODE",
    "SURFACING_ADMISSION_FLOORS",
  ],
};

/** The shipped files that reach an inner file of the module, by the reason of the edge. */
const RECORDED: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  synchronous: {
    "src/core/upkeep/storage/usage.ts": ["paths.ts"],
    "src/core/upkeep/watchdog.ts": ["paths.ts"],
    "src/core/brain/doctor/chunk-holds-check.ts": [
      "embedding-spend.ts",
      "search-config.ts",
      "store/chunks.ts",
      "store/state.ts",
    ],
    "src/core/brain/doctor/embedding-sunset-check.ts": [
      "embeddings/signature.ts",
      "embeddings/sunset.ts",
      "search-config.ts",
    ],
    "src/core/brain/doctor/embeddings-health-check.ts": [
      "embedding-spend.ts",
      "indexer.ts",
      "search-config.ts",
      "store/counts.ts",
      "store/state.ts",
      "store/vectors.ts",
    ],
    "src/core/brain/doctor/health/concept-gap.ts": ["entities.ts"],
    "src/core/brain/doctor/recall-channel-coverage.ts": ["recall-telemetry.ts"],
    "src/core/brain/doctor/rerank-health-check.ts": [
      "embeddings/http-util.ts",
      "embeddings/sunset.ts",
      "rerank/registry.ts",
      "rerank/sunset.ts",
      "search-config.ts",
    ],
    "src/core/brain/doctor/store-integrity.ts": ["freshen.ts"],
  },
  table: { "src/mcp/search-tools.ts": ["search-options-descriptor.ts"] },
  forwarder: {
    "src/core/dream/freshness-trend.ts": ["freshness-trend.ts"],
    "src/core/brain/temporal/render/activity-line.ts": ["activity-line.ts"],
  },
  "start path": {
    "hooks/gap-agenda.ts": ["gaps/gap-loop.ts"],
    "src/core/snapshots/snapshot.ts": [
      "paths.ts",
      "store-family.ts",
      "store/lifecycle.ts",
      "store/writer-lock.ts",
    ],
    "src/core/store-migration/dry-run.ts": ["brain-store/constants.ts", "index-estimate.ts"],
    "src/core/store-migration/legacy-claims.ts": ["store-family.ts"],
    "src/core/store-migration/legacy-scan.ts": ["store-family.ts"],
    "src/core/store-migration/migration-records.ts": ["brain-store/record-text.ts"],
    "src/core/store-migration/state-migrate.ts": ["store/writer-lock.ts"],
    "src/core/store-migration/surface-map.ts": ["freshen.ts"],
  },
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "SearchGroupName",
  "SearchGroups",
  "SearchGroupsOf",
  "SearchHandle",
  ...Object.keys({ ...SEARCH_GROUP_FILES, ...SEARCH_READ_GROUPS }).map(
    (group) => `Search${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];

const MEMBER_COUNT = 233;
const TYPE_COUNT = 86;
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every member of the groups. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const loadTimeValues = Object.values(LOAD_TIME_VALUES).flat();
const expectedValues = sorted(["openSearch", ...loadTimeValues]);
const expectedTypes = sorted([...inventoryTypes, ...OPENER_TYPES]);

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

/** The recorded D1 lines of shipped files into the module, from the committed baseline. */
function recordedEdges(): string[] {
  const edges: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!name.endsWith(".jsonl")) continue;
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line === "") continue;
        const row = JSON.parse(line) as { rule: string; file: string; target?: string };
        const inner = row.target?.startsWith("src/core/search/") === true;
        if (row.rule !== "D1" || !inner || /^(?:tests|scripts)\//.test(row.file)) continue;
        edges.push(`${row.file} ${row.target!.slice("src/core/search/".length)}`);
      }
    }
  };
  walk(join(REPO, "boundaries", "baseline"));
  return edges.toSorted();
}

describe("the door of core/search", () => {
  test("the inventory holds the measured members and types", () => {
    expect([memberValues.length, inventoryTypes.length]).toEqual([MEMBER_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its opener, the load-time values and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each name is forwarded from the file that declares it, by the identical binding", async () => {
    const { origin } = doorStatements(DOOR);
    const door = (await import(DOOR)) as Record<string, unknown>;
    expect(origin.get("openSearch")).toBe("./open.ts");
    for (const [specifier, names] of Object.entries(LOAD_TIME_VALUES)) {
      const module = (await import(join(REPO, "src/core/search", specifier))) as Record<
        string,
        unknown
      >;
      for (const name of names) {
        expect([name, origin.get(name), door[name] === module[name]]).toEqual([
          name,
          specifier,
          true,
        ]);
      }
    }
    for (const name of OPENER_TYPES) {
      expect([name, origin.get(name)]).toEqual([name, "./open.ts"]);
    }
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of forwarded.types) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("each group holds exactly the values of its files, each the value its file declares", async () => {
    const handle = openSearch() as unknown as Record<string, () => Promise<object>>;
    const loaded = await Promise.all(
      Object.entries(SEARCH_GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]!()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "search", file))),
        )) as ReadonlyArray<Record<string, unknown>>,
      })),
    );
    const seen: string[] = [];
    for (const { group, files, members, modules } of loaded) {
      const expected = files.flatMap((file) => INVENTORY[file]?.values ?? []);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(expected)]);
      files.forEach((file, index) => {
        for (const name of INVENTORY[file]!.values) {
          expect([group, name, members[name] === modules[index]![name]]).toEqual([
            group,
            name,
            true,
          ]);
        }
      });
      seen.push(...expected);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(sorted(seen)).toEqual(memberValues);
    expect(memberValues.filter((name) => loadTimeValues.includes(name))).toEqual([]);
    const [merged, focus, lines] = (await Promise.all([
      openSearch().groups("focus", "lines"),
      openSearch().focus(),
      openSearch().lines(),
    ])) as unknown as ReadonlyArray<Record<string, unknown>>;
    expect(merged).toEqual({ ...focus, ...lines });
  });

  test("the group for the checks of a brain holds its pinned members, each the value its file declares", async () => {
    const handle = openSearch() as unknown as Record<string, () => Promise<object>>;
    const [members] = await Promise.all(
      Object.keys(SEARCH_READ_GROUPS).map((group) => handle[group]!()),
    );
    const byFile = Object.values(SEARCH_READ_GROUPS)[0]!;
    expect(sorted(Object.keys(members!))).toEqual(sorted(Object.values(byFile).flat()));
    const modules = (await Promise.all(
      Object.keys(byFile).map((file) => import(join(REPO, "src", "core", "search", file))),
    )) as ReadonlyArray<Record<string, unknown>>;
    for (const [index, names] of Object.values(byFile).entries()) {
      for (const name of names) {
        expect(modules[index]![name]).toBeDefined();
        expect([
          name,
          (members as Record<string, unknown>)[name] === modules[index]![name],
        ]).toEqual([name, true]);
      }
    }
  });

  test("the configuration resolver file declares every value it exports", () => {
    const path = join(REPO, "src", "core", "search", "search-config.ts");
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
    expect(source.statements.filter((s) => ts.isExportDeclaration(s))).toEqual([]);
  });

  test("the shipped edges past the door are the listed ones", () => {
    const listed = Object.values(RECORDED).flatMap((files) =>
      Object.entries(files).flatMap(([file, inner]) => inner.map((target) => `${file} ${target}`)),
    );
    expect(recordedEdges()).toEqual(listed.toSorted());
  });
});
