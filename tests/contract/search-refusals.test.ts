/**
 * Every catch around a call that takes an operation of the search module
 * from outside it, in two cases. An operation that is missing further down
 * leaves the place by name, whatever the place answers for a failure; any
 * other failure is still absorbed the way it was. `search-operations-required`
 * holds the checks at the entries, this file the catches behind them.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { reindexStartInput } from "../../src/cli/helpers.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { installationChecks } from "../../src/core/brain/doctor/installation-checks.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import { runStoreSideDoctor } from "../../src/core/brain/doctor/store-side-pass.ts";
import { captureSessionLifecycleEvent } from "../../src/core/brain/session-lifecycle.ts";
import { buildOperatorSnapshot } from "../../src/core/brain/temporal/operator-snapshot.ts";
import { refreshAnticipatoryCache } from "../../src/core/delivery/anticipatory-cache.ts";
import { ensureVaultCurrent } from "../helpers/ensure-current.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { addProviderProfile } from "../../src/core/search/embeddings/registry.ts";
import { SearchError } from "../../src/core/search/types.ts";
import { attestationIndexStamp } from "../helpers/host-inputs.ts";
import { diagnosticHost } from "../helpers/diagnostic-host.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { makeChunkHoldsCheck } from "../../src/core/brain/doctor/chunk-holds-check.ts";
import { makeEmbeddingSunsetCheck } from "../../src/core/brain/doctor/embedding-sunset-check.ts";
import { makeEmbeddingsHealthCheck } from "../../src/core/brain/doctor/embeddings-health-check.ts";
import { makeRerankHealthCheck } from "../../src/core/brain/doctor/rerank-health-check.ts";
import { buildStoreStatusBlock } from "../../src/core/delivery/store-status.ts";
import { collectRuntimeNotices } from "../../src/core/brain/runtime-notices.ts";
import { scoreSignalNovelty } from "../../src/core/brain/temporal/surprisal.ts";
import { probeEmbeddingProvider } from "../../src/core/install/doctor-readiness.ts";
import { measureDataOwnership } from "../../src/core/install/ownership-measure.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { catchUpBrainStore } from "../../src/core/search/brain-store/catch-up.ts";
import { searchAcrossVaults } from "../../src/core/search/cross-vault.ts";
import { listDanglingTargets } from "../../src/core/search/dangling-targets.ts";
import { resolveConfiguredEmbeddingProvider } from "../../src/core/search/embeddings/configured-provider.ts";
import { indexBehindCount, indexVault, reindexVault } from "../../src/core/search/indexer.ts";
import { measureFromIndex, measureVault } from "../../src/core/search/link-ratchet.ts";
import { openReadOrSelfHeal } from "../../src/core/search/pipeline/store-open.ts";
import { probeRetrievalCorpus } from "../../src/core/search/pipeline/outcome.ts";
import { claimPostWriteRefresh } from "../../src/core/search/post-write-refresh.ts";
import { resolveSearchConfig } from "../../src/core/search/search-config.ts";
import { measureIndexBehind } from "../../src/core/search/search.ts";
import type { ResolvedSearchConfig, SearchConfigOperations } from "../../src/core/search/types.ts";
import type { WalkScope } from "../../src/core/search/walker.ts";
import { detectSemanticDedup } from "../../src/core/upkeep/hygiene/detectors/dedup.ts";
import { detectSemanticDocumentDedup } from "../../src/core/upkeep/hygiene/detectors/document-dedup.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { sourcesBelow } from "../helpers/shipped-sources.ts";
import { createTempVault, makeConfig, writeMd } from "../helpers/search-fixtures.ts";
import { searchOperations, stampReads, walkScope } from "../helpers/search-ports.ts";
import { searchMembers } from "../helpers/search-members.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { snapshotHygieneScan, hygieneScanPort } from "../helpers/upkeep-ports.ts";

const { buildOperatorSummary, storePagesIn } = await openRules().groups("pages", "trust");
const { autoCloseRecalledGaps, emitRecallTelemetry, promoteGapsToTasks, Store } =
  await openSearch().groups("gaps", "recallTelemetry", "store");
const { operatorSummaryMaintenance } = await openUpkeep().actions();
const host = { protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() };

let env: ReturnType<typeof createTempVault>;
let configPath: string;
beforeEach(() => {
  env = createTempVault("search-refusals");
  configPath = join(env.vault, "machine-config.yaml");
  writeFileSync(configPath, "");
  writeMd(env.vault, "note.md", "# Note\n\nA line with a [[missing link]].\n");
});
afterEach(() => env.cleanup());

/** The port with a scope decision that fails with `error` when it is called. */
const failingPort = (error: Error): SearchConfigOperations => ({
  ...searchOperations,
  resolveVaultScope: () => {
    throw error;
  },
});
/** A walk decision that fails with `error` at the first path. */
const failingScope = (error: Error): WalkScope => ({
  ...walkScope,
  mayDescend: () => {
    throw error;
  },
  admitToIndex: () => {
    throw error;
  },
  matchScope: () => {
    throw error;
  },
});
/** `config` with an index path whose read fails with `error`. */
function failingConfig(
  config: ResolvedSearchConfig,
  error: Error,
  after = 0,
): ResolvedSearchConfig {
  let reads = 0;
  return Object.defineProperty({ ...config }, "dbPath", {
    enumerable: true,
    get: () => {
      if (reads++ < after) return config.dbPath;
      throw error;
    },
  });
}

interface Place {
  readonly name: string;
  /** Prepare the vault before the call. */
  readonly prepare?: () => Promise<unknown>;
  /** The call, with a failure that arises behind its catch. */
  readonly call: (error: Error) => unknown;
  /** What the place answers for an ordinary failure. */
  readonly absorbed: (answer: never) => void;
}

const config = (): ResolvedSearchConfig => makeConfig({ vault: env.vault, dbPath: env.dbPath });
const build = (): Promise<unknown> => indexVault(config());
/** The index where a resolution of `configPath` finds it, built whole. */
const buildDefault = (): Promise<unknown> =>
  reindexVault(resolveSearchConfig({ ...host, vault: env.vault, configPath, searchOperations }));
const doctorOptions = () => ({
  ...host,
  policy: testRulePolicy,
  searchOperations,
  readIndexStamp: attestationIndexStamp,
  host: diagnosticHost,
  readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
  env: process.env,
  configPath,
});
const failing = (error: Error) => ({
  id: "example",
  failSoft: true,
  run: () => {
    throw error;
  },
});
const lifecycle = (event: string, error: Error) =>
  captureSessionLifecycleEvent(
    env.vault,
    { hook_event_name: event, session_id: "s", prompt: "an example prompt" },
    {
      readDeviceId,
      ...host,
      stampReads,
      searchOperations: failingPort(error),
      policy: testRulePolicy,
      configPath,
      env: process.env,
      agent: "example",
    },
  );
const doctorCheck = (
  check: { run(ctx: never, out: never): void },
  error: Error,
): { issues: unknown[]; uncertain: unknown[] } => {
  const out = { issues: [], uncertain: [] };
  check.run(
    {
      ...host,
      host: diagnosticHost,
      vault: env.vault,
      configPath,
      now: new Date("2026-06-01T00:00:00Z"),
      env: process.env,
      searchOperations: failingPort(error),
      policy: testRulePolicy,
    } as never,
    out as never,
  );
  return out;
};
const silent = (out: { issues: unknown[]; uncertain: unknown[] }): void =>
  expect(out).toEqual({ issues: [], uncertain: [] });
const uncertain = (out: { issues: unknown[]; uncertain: unknown[] }): void => {
  expect(out.issues).toEqual([]);
  expect(out.uncertain).toHaveLength(1);
};

const PLACES: ReadonlyArray<Place> = [
  {
    name: "the held chunks check",
    call: (error) => doctorCheck(makeChunkHoldsCheck(), error),
    absorbed: silent,
  },
  {
    name: "the embedding sunset check",
    call: (error) => doctorCheck(makeEmbeddingSunsetCheck(), error),
    absorbed: uncertain,
  },
  {
    name: "the embeddings health check",
    call: (error) => doctorCheck(makeEmbeddingsHealthCheck(), error),
    absorbed: uncertain,
  },
  {
    name: "the rerank health check",
    call: (error) => doctorCheck(makeRerankHealthCheck(), error),
    absorbed: (out: { issues: unknown[] }) => expect(out.issues).toEqual([]),
  },
  {
    name: "the runtime notices",
    call: (error) =>
      collectRuntimeNotices(
        env.vault,
        { ...host, searchOperations: failingPort(error) },
        configPath,
        searchMembers,
      ),
    absorbed: (answer: unknown[]) => expect(Array.isArray(answer)).toBe(true),
  },
  {
    // The other blocks of the status are shown beside the one that failed.
    name: "the index block of a store status",
    call: (error) =>
      buildStoreStatusBlock(
        { vault: env.vault, configPath },
        { ...host, searchOperations: failingPort(error) },
        configPath,
        searchMembers,
      ),
    absorbed: (answer: { index: unknown; migration: { available: unknown }; error: unknown }) => {
      expect(answer.index).toEqual({ error: "unreadable" });
      expect(answer.migration.available).toBe(false);
      expect(answer.error).toBeNull();
    },
  },
  {
    name: "the novelty of signals",
    call: (error) =>
      scoreSignalNovelty(failingConfig(config(), error), [{ id: "sig-a", relPath: "note.md" }]),
    absorbed: (answer: Array<{ novelty: unknown }>) =>
      expect(answer.map((entry) => entry.novelty)).toEqual([null]),
  },
  {
    name: "the readiness of the embedding provider",
    call: (error) =>
      probeEmbeddingProvider({
        ...host,
        vault: env.vault,
        configPath,
        searchOperations: failingPort(error),
      } as never),
    absorbed: (answer: { status: string }) => expect(answer.status).toBe("fail"),
  },
  {
    name: "the data ownership measure",
    call: (error) =>
      measureDataOwnership(
        {
          ...host,
          vault: env.vault,
          configPath,
          adapterTargets: [],
          searchOperations: failingPort(error),
        },
        searchMembers,
      ),
    absorbed: (answer: unknown) => expect(answer).toBeDefined(),
  },
  {
    name: "the catch-up of the brain store",
    call: (error) =>
      catchUpBrainStore(
        failingConfig(
          {
            ...config(),
            brainStore: {
              root: join(env.vault, "store"),
              storeId: "example",
              deviceStateDir: join(env.vault, "device"),
              partitions: ["shared"],
            },
          },
          error,
          2,
        ),
        { force: true },
      ),
    absorbed: (answer: { skipped: string }) => expect(answer.skipped).toBe("failed"),
  },
  {
    name: "a search over several vaults",
    prepare: build,
    call: (error) =>
      searchAcrossVaults(
        configPath,
        env.vault,
        {
          ...host,
          query: "line",
          sessionFocus: null,
          backgroundBuild: reindexStartInput(),
          searchOperations,
        },
        failingConfig(config(), error),
      ),
    absorbed: (answer: { results: unknown[]; warnings: unknown[] }) => {
      expect(answer.results).toEqual([]);
      expect(answer.warnings.length).toBeGreaterThan(0);
    },
  },
  {
    name: "the session focus of a search over several vaults",
    prepare: build,
    call: (error) => {
      let reads = 0;
      return searchAcrossVaults(
        configPath,
        env.vault,
        {
          ...host,
          query: "line",
          searchOperations,
          backgroundBuild: reindexStartInput(),
          get focusSession(): string | undefined {
            // Only the read of the focus fails, not the copies after it.
            if (reads++ > 0) return undefined;
            throw error;
          },
        } as never,
        config(),
      );
    },
    absorbed: (answer: { results: unknown[] }) => expect(answer.results).toHaveLength(1),
  },
  {
    name: "the configuration of the dangling targets",
    call: (error) =>
      listDanglingTargets(env.vault, { ...host, searchOperations: failingPort(error) }, configPath),
    absorbed: (answer: { state: string }) => expect(answer.state).toBe("index_unreadable"),
  },
  {
    name: "the embedder of the hygiene checks",
    call: (error) =>
      resolveConfiguredEmbeddingProvider(env.vault, {
        ...host,
        configPath,
        searchOperations: failingPort(error),
      }),
    absorbed: (answer: unknown) => expect(answer).toBeNull(),
  },
  {
    name: "the open of a count of pages behind the index",
    call: (error) => indexBehindCount(failingConfig(config(), error), walkScope),
    absorbed: (answer: unknown) => expect(answer).toBeNull(),
  },
  {
    name: "the walk of a count of pages behind the index",
    prepare: build,
    call: (error) => indexBehindCount(config(), failingScope(error)),
    absorbed: (answer: unknown) => expect(answer).toBeNull(),
  },
  {
    name: "the link measurement of an index",
    call: (error) => measureFromIndex(failingConfig(config(), error)),
    absorbed: (answer: { measurable: boolean }) => expect(answer.measurable).toBe(false),
  },
  {
    name: "the link measurement of a vault",
    call: (error) =>
      measureVault(
        env.vault,
        restrictToOwner,
        processDirsEnv(),
        searchOperations,
        configPath,
        failingScope(error),
      ),
    absorbed: (answer: { measurable: boolean }) => expect(answer.measurable).toBe(false),
  },
  {
    name: "the corpus probe of an empty answer",
    call: (error) =>
      probeRetrievalCorpus(() => {
        throw error;
      }),
    absorbed: (answer: unknown) => expect(answer).toBeDefined(),
  },
  {
    name: "the memoized count of pages behind the index",
    prepare: build,
    call: (error) => {
      // The key of the memo reads the path once; the count behind it fails.
      const late = failingConfig({ ...config(), dbPath: `${env.dbPath}-${error.name}` }, error, 1);
      return measureIndexBehind(late, null);
    },
    absorbed: (answer: unknown) => expect(answer).toBeNull(),
  },
  {
    name: "the refresh claim after a write",
    call: (error) =>
      claimPostWriteRefresh(
        env.vault,
        { state: "stale", lastIndexedAt: null } as never,
        restrictToOwner,
        processDirsEnv(),
        failingPort(error),
        () => {},
        configPath,
      ),
    absorbed: (answer: { refresh: string }) => expect(answer.refresh).toBe("not_claimed"),
  },
  {
    name: "the expansion of a registered provider",
    prepare: async () => {
      writeFileSync(configPath, "embedding_provider: example-profile\n");
      addProviderProfile(env.vault, {
        name: "example-profile",
        baseUrl: "https://example.invalid/v1",
        defaultModel: "example-model",
        envKey: "EXAMPLE_KEY",
      });
    },
    call: (error) => {
      try {
        return resolveSearchConfig({
          ...host,
          vault: env.vault,
          configPath,
          searchOperations: {
            ...searchOperations,
            resolveMergedValue: () => {
              throw error;
            },
          },
        });
      } catch (refusal) {
        if (refusal instanceof SearchError) return refusal;
        throw refusal;
      }
    },
    // The name reads as one that is not registered.
    absorbed: (answer: unknown) => expect(answer).toBeInstanceOf(SearchError),
  },
  {
    name: "a fail-soft check of the doctor",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      runDoctor(
        env.vault,
        {
          ...doctorOptions(),
          installationChecks: { ...installationChecks(), sessionIdentityCheck: failing(error) },
        },
        configPath,
      ),
    absorbed: (answer: { errors: unknown[] }) => expect(Array.isArray(answer.errors)).toBe(true),
  },
  {
    name: "a fail-soft check of the store side",
    call: (error) =>
      runStoreSideDoctor({
        ...doctorOptions(),
        installationChecks: { ...installationChecks(), disciplineDoctorCheck: failing(error) },
      }),
    absorbed: (answer: { errors: unknown[] }) => expect(Array.isArray(answer.errors)).toBe(true),
  },
  {
    name: "the focus a finished session leaves",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) => lifecycle("SessionEnd", error),
    absorbed: (answer: { event: string }) => expect(answer.event).toBe("SessionEnd"),
  },
  {
    name: "the anticipatory cache of a prompt",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) => lifecycle("UserPromptSubmit", error),
    absorbed: (answer: { event: string }) => expect(answer.event).toBe("UserPromptSubmit"),
  },
  {
    name: "a refresh of the anticipatory cache",
    prepare: async () => bootstrapBrain(env.vault),
    call: async (error) =>
      await refreshAnticipatoryCache(
        env.vault,
        {
          ...host,
          stampReads,
          searchOperations: failingPort(error),
          sessionId: "s",
          now: new Date(),
        },
        configPath,
      ),
    absorbed: (answer: { rootSessionId: string }) => expect(answer.rootSessionId).toBe("s"),
  },
  {
    name: "the index of an operator snapshot",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      buildOperatorSnapshot(env.vault, {
        hygieneScan: snapshotHygieneScan,
        ...host,
        policy: testRulePolicy,
        searchOperations: failingPort(error),
        // The pass reports nothing; the snapshot resolves the index itself.
        doctorPass: () => runStoreSideDoctor(doctorOptions()),
        configPath,
      } as never),
    absorbed: (answer: unknown) => expect(answer).toBeDefined(),
  },
  {
    name: "the doctor pass of an operator snapshot",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      buildOperatorSnapshot(env.vault, {
        hygieneScan: snapshotHygieneScan,
        ...host,
        policy: testRulePolicy,
        searchOperations,
        doctorPass: () => {
          throw error;
        },
        configPath,
      } as never),
    absorbed: (answer: unknown) => expect(JSON.stringify(answer)).toContain("doctor probe failed"),
  },
  {
    name: "the hygiene scan of an operator snapshot",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      buildOperatorSnapshot(env.vault, {
        hygieneScan: () => {
          throw error;
        },
        ...host,
        policy: testRulePolicy,
        searchOperations,
        doctorPass: () => runStoreSideDoctor(doctorOptions()),
        configPath,
      } as never),
    absorbed: (answer: unknown) =>
      expect(JSON.stringify(answer)).toContain("hygiene scan failed to run"),
  },
  {
    name: "the doctor pass of an operator summary",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      buildOperatorSummary(env.vault, {
        storePagesIn,
        maintenance: operatorSummaryMaintenance(testRulePolicy),
        doctorPass: () => {
          throw error;
        },
      }),
    absorbed: (answer: { doctor_summary: { error_count: number } }) =>
      expect(answer.doctor_summary.error_count).toBe(0),
  },
  {
    name: "the recall of an open gap task",
    prepare: async () => {
      bootstrapBrain(env.vault);
      for (let i = 0; i < 3; i++) {
        emitRecallTelemetry(env.vault, {
          host: "example",
          channel: "cli",
          mode: "search",
          status: "empty",
          durationMs: 1,
          resultCount: 0,
          gaps: ["alpha topic"],
        });
      }
      promoteGapsToTasks(env.vault, SNAPSHOT_GATE, { threshold: 2, now: new Date() });
    },
    call: (error) =>
      autoCloseRecalledGaps(env.vault, () => Promise.reject(error), { now: new Date() }),
    absorbed: (answer: { kept: string[] }) => expect(answer.kept).toHaveLength(1),
  },
  {
    name: "the maintenance of a session start",
    prepare: async () => bootstrapBrain(env.vault),
    call: (error) =>
      ensureVaultCurrent(env.vault, {
        ...host,
        searchOperations: failingPort(error),
        background: false,
        configPath,
      } as never),
    absorbed: (answer: { errors: string[] }) =>
      expect(answer.errors.join()).toContain("search-reindex: unreadable"),
  },
  {
    name: "the reads of the dangling targets",
    prepare: buildDefault,
    call: (error) =>
      listDanglingTargets(
        env.vault,
        {
          ...host,
          searchOperations,
          readable: () => {
            throw error;
          },
        },
        configPath,
      ),
    absorbed: (answer: { state: string }) => expect(answer.state).toBe("index_unreadable"),
  },
  {
    name: "the child configuration of a background build",
    call: (error) =>
      openReadOrSelfHeal(
        {
          ...config(),
          brainStore: {
            root: join(env.vault, "store"),
            storeId: "example",
            deviceStateDir: join(env.vault, "device"),
            partitions: ["shared"],
          },
        },
        {
          serveBuilding: true,
          backgroundBuild: {
            ...reindexStartInput(),
            resolveChildConfig: () => {
              throw error;
            },
          },
        },
      ).then(
        (store) => store.close().then(() => "answered"),
        (failure: unknown) => {
          if (failure instanceof SearchError) return "answered";
          throw failure;
        },
      ),
    // The build stays in the search, which answers or reports its own failure.
    absorbed: (answer: string) => expect(answer).toBe("answered"),
  },
  {
    name: "the duplicate rules",
    call: (error) =>
      detectSemanticDedup(
        env.vault,
        { operations: hygieneScanPort, ...host, searchOperations: failingPort(error) },
        configPath,
      ),
    absorbed: (answer: { method: string }) => expect(answer.method).toBe("lexical"),
  },
  {
    name: "the duplicate documents",
    call: (error) =>
      detectSemanticDocumentDedup(
        env.vault,
        { ...host, searchOperations: failingPort(error) },
        configPath,
      ),
    absorbed: (answer: { method: string }) => expect(answer.method).toBe("lexical"),
  },
];

describe("a catch behind a port", () => {
  for (const { name, prepare, call, absorbed } of PLACES) {
    test(`${name}: a missing operation leaves it by name`, async () => {
      await prepare?.();
      const missing = new MissingOperationError("the place requires the operation example");
      const outcome = await (async () => await call(missing))().catch((error: unknown) => error);
      expect(outcome).toBe(missing);
    });

    test(`${name}: any other failure is absorbed`, async () => {
      await prepare?.();
      absorbed((await call(new Error("unreadable"))) as never);
    });
  }
});

describe("the open after a repair that failed", () => {
  /** A read whose index is unreadable, whose rebuild fails, and whose next open fails with `last`. */
  async function openAfterFailedRebuild(last: Error): Promise<unknown> {
    let reads = 0;
    const open = spyOn(Store, "open").mockImplementation(async (_config, options) => {
      if (options?.mode !== "read") throw new Error("the rebuild failed");
      throw reads++ === 0 ? new SearchError("INDEX_UNREADABLE", "not an index") : last;
    });
    try {
      return await openReadOrSelfHeal(config()).catch((error: unknown) => error);
    } finally {
      open.mockRestore();
    }
  }

  test("a missing operation leaves it by name", async () => {
    const missing = new MissingOperationError("the open requires the operation example");
    expect(await openAfterFailedRebuild(missing)).toBe(missing);
  });

  test("any other failure names the symptom and the failed rebuild", async () => {
    const failure = await openAfterFailedRebuild(new SearchError("INDEX_UNREADABLE", "still not"));
    expect(failure).toBeInstanceOf(SearchError);
    expect((failure as Error).message).toContain("still not (the automatic rebuild of");
    expect((failure as Error).message).toContain("also failed:");
  });
});

/** The catches that let a missing operation through, by file: a lost one lets a refusal read as an answer. */
const RETHROWS: Readonly<Record<string, number>> = {
  "hooks/active-inject.ts": 1,
  "hooks/hygiene-digest.ts": 1,
  "hooks/nav-inject.ts": 1,
  "src/cli/brain/verbs/digest.ts": 1,
  "src/cli/brain/verbs/init.ts": 1,
  "src/cli/brain/verbs/repair.ts": 1,
  "src/cli/brain/verbs/summary.ts": 1,
  "src/cli/dispatch.ts": 3,
  "src/cli/install/install.ts": 1,
  "src/cli/search/helpers.ts": 1,
  "src/cli/search/verbs/query.ts": 1,
  "src/cli/setup.ts": 1,
  "src/cli/update.ts": 1,
  "src/core/brain/doctor/active-budget-check.ts": 1,
  "src/core/board/capture.ts": 3,
  "src/core/board/dream-step.ts": 2,
  "src/core/board/projection-sources.ts": 3,
  "src/core/board/provenance.ts": 1,
  "src/core/board/route-completion.ts": 1,
  "src/core/brain/doctor/chunk-holds-check.ts": 1,
  "src/core/brain/doctor/config-checks.ts": 2,
  "src/core/brain/doctor/discipline-check.ts": 1,
  "src/core/brain/doctor/dream-replay-check.ts": 1,
  "src/core/brain/doctor/embedding-sunset-check.ts": 1,
  "src/core/brain/doctor/embeddings-health-check.ts": 2,
  "src/core/brain/doctor/entity-alias-verdicts.ts": 1,
  "src/core/brain/doctor/health/remediation.ts": 2,
  "src/core/brain/doctor/inbox-archive-check.ts": 1,
  "src/core/brain/doctor/lessons-block-check.ts": 4,
  "src/core/brain/doctor/link-checks.ts": 1,
  "src/core/brain/doctor/recall-channel-coverage.ts": 1,
  "src/core/brain/doctor/record-checks.ts": 1,
  "src/core/brain/doctor/records.ts": 1,
  "src/core/brain/doctor/repair.ts": 3,
  "src/core/brain/doctor/rerank-health-check.ts": 2,
  "src/core/brain/doctor/rule-subjects-check.ts": 1,
  "src/core/brain/doctor/run.ts": 7,
  "src/core/brain/doctor/semantic-health-check.ts": 3,
  "src/core/brain/doctor/stale-dependency-check.ts": 1,
  "src/core/brain/doctor/store-integrity.ts": 1,
  "src/core/brain/doctor/store-side-pass.ts": 1,
  "src/core/brain/runtime-notices.ts": 1,
  "src/core/brain/session-checkpoint.ts": 1,
  "src/core/brain/session-lifecycle.ts": 2,
  "src/core/brain/temporal/surprisal.ts": 1,
  "src/core/brain/temporal/operator-snapshot.ts": 4,
  "src/core/commitments/triggers/scan.ts": 1,
  "src/core/delivery/anticipatory-cache.ts": 1,
  "src/core/delivery/store-status.ts": 1,
  "src/core/dream/dream-apply.ts": 6,
  "src/core/dream/dream-scan.ts": 3,
  "src/core/dream/dream.ts": 1,
  "src/core/dream/queue/pass.ts": 3,
  "src/core/dream/queue/queue.ts": 1,
  "src/core/dream/queue/serve.ts": 3,
  "src/core/dream/trigger/check.ts": 1,
  "src/core/dream/trigger/due.ts": 1,
  "src/core/install/adapters/copilot-cli.ts": 1,
  "src/core/install/doctor-readiness.ts": 6,
  "src/core/install/doctor-selftest.ts": 1,
  "src/core/install/manifest.ts": 1,
  "src/core/install/ownership-measure.ts": 1,
  "src/core/install/types.ts": 1,
  "src/core/install/update.ts": 6,
  "src/core/maintenance/ensure-current.ts": 6,
  "src/core/maintenance/pulse-operations.ts": 1,
  "src/core/maintenance/self-heal-upgrade.ts": 1,
  "src/core/maintenance/upgrade.ts": 1,
  "src/core/pages/pulse/watch-state.ts": 2,
  "src/core/pulse/outdated-facts.ts": 1,
  "src/core/rules/trust/operator-summary.ts": 1,
  "src/core/search/brain-store/catch-up.ts": 1,
  "src/core/search/cross-vault.ts": 2,
  "src/core/search/dangling-targets.ts": 3,
  "src/core/search/embeddings/configured-provider.ts": 1,
  "src/core/search/gaps/gap-loop.ts": 1,
  "src/core/search/gaps/gap-recall.ts": 1,
  "src/core/search/indexer.ts": 3,
  "src/core/search/link-ratchet.ts": 2,
  "src/core/search/pipeline/outcome.ts": 1,
  "src/core/search/pipeline/store-open.ts": 5,
  "src/core/search/post-write-refresh.ts": 2,
  "src/core/search/rerank-fit-check.ts": 1,
  "src/core/search/search-config.ts": 1,
  "src/core/search/search.ts": 1,
  "src/core/search/self-heal.ts": 2,
  "src/core/store-migration/auto-removal.ts": 4,
  "src/core/store-migration/auto-worker.ts": 3,
  "src/core/store-migration/backup.ts": 1,
  "src/core/store-migration/migrate.ts": 2,
  "src/core/store-migration/removal.ts": 1,
  "src/core/store-migration/retire-adopted.ts": 2,
  "src/core/store-migration/update-step.ts": 1,
  "src/core/topics/decide-auto.ts": 2,
  "src/core/topics/planning.ts": 2,
  "src/core/topics/verdicts.ts": 1,
  "src/core/upkeep/hygiene/apply.ts": 1,
  "src/core/upkeep/hygiene/dedup-verdicts.ts": 2,
  "src/core/upkeep/hygiene/detectors/dedup.ts": 2,
  "src/core/upkeep/hygiene/detectors/document-dedup.ts": 1,
  "src/core/upkeep/hygiene/detectors/usefulness.ts": 1,
  "src/core/upkeep/hygiene/members-at-reach.ts": 1,
  "src/core/upkeep/hygiene/scan.ts": 2,
  "src/core/upkeep/lint-consolidate.ts": 2,
  "src/core/upkeep/maintenance/collect.ts": 1,
  "src/core/upkeep/maintenance/lane.ts": 1,
  "src/core/upkeep/maintenance/relink-anchors-task.ts": 2,
  "src/core/upkeep/page-dedup.ts": 1,
  "src/core/upkeep/page-lint-widening.ts": 1,
  "src/core/upkeep/page-lint.ts": 2,
  "src/core/upkeep/stale-dependency.ts": 2,
  "src/core/upkeep/storage/gate-config.ts": 2,
  "src/core/upkeep/vitals.ts": 2,
  "src/mcp/brain/brief-view-tools.ts": 1,
  "src/mcp/brain/context-active-tools.ts": 1,
  "src/mcp/brain/hygiene-tools.ts": 1,
  "src/mcp/brain/notes-write-tools.ts": 1,
  "src/mcp/brain/owner-quote.ts": 1,
  "src/mcp/brain/pack-context-tools.ts": 1,
  "src/mcp/brain/reach-readable.ts": 2,
  "src/mcp/brain/review-tools.ts": 1,
  "src/mcp/decision-answerable.ts": 1,
  "src/mcp/dream-executor.ts": 2,
  "src/mcp/search-tools.ts": 1,
};

/** The catches that stay up for their caller and say a missing operation by name instead of rethrowing it. */
const SAYS: Readonly<Record<string, number>> = {
  "hooks/lib/pulse-ask-check.ts": 1,
  "src/cli/update.ts": 1,
};

test("each catch of the lists still rethrows a missing operation, or says it, as its first statement", () => {
  const found: Record<string, number> = {};
  const said: Record<string, number> = {};
  for (const { path, text } of [...sourcesBelow("src"), ...sourcesBelow("hooks")]) {
    if (!text.includes("instanceof MissingOperationError")) continue;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isCatchClause(node)) {
        // A claim is released before the refusal leaves (`store-open.ts`).
        const [first, second] = node.block.statements;
        const asked = [first, second].filter(
          (statement): statement is ts.IfStatement =>
            statement !== undefined &&
            ts.isIfStatement(statement) &&
            statement.expression.getText(source).includes("instanceof MissingOperationError"),
        );
        if (asked.some(({ thenStatement }) => ts.isThrowStatement(thenStatement))) {
          found[path] = (found[path] ?? 0) + 1;
        } else if (asked.some((one) => one.thenStatement.getText(source).includes("err.message"))) {
          said[path] = (said[path] ?? 0) + 1;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(found).toEqual(RETHROWS);
  expect(said).toEqual(SAYS);
});

test("a pass over the store alone refuses what it lacks of the dream by name", () => {
  for (const member of ["queueStatus", "dreamOwnerStatus", "privateDecisionTitlesOf"]) {
    const calls: string[] = [];
    const policy = Object.fromEntries(
      Object.entries(testRulePolicy)
        .filter(([name]) => name !== member)
        .map(([name, value]) => [
          name,
          typeof value === "function" ? () => calls.push(name) : value,
        ]),
    );
    let refusal: unknown;
    try {
      runStoreSideDoctor({ ...doctorOptions(), policy } as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MissingOperationError);
    expect((refusal as Error).message).toBe(
      `runStoreSideDoctor requires the policy operation ${member} from the caller`,
    );
    expect(calls).toEqual([]);
  }
});
