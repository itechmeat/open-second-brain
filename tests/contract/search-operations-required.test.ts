/**
 * The operations the search module takes from its caller are required by
 * name. For every port: a caller that leaves one member out is refused
 * with that member's name, no other member has run by then, and no catch
 * on the way turns the refusal into an ordinary answer. Beside it stands
 * the failure of the same place that is absorbed today and stays so.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import {
  INDEX_RUN_MEMBERS,
  indexBehindCount,
  indexRunOperations,
  indexVault,
  measureRootCoverage,
  runEmbeddingPhase,
  runIndex,
  runReindex,
  type IndexRunOperations,
} from "../../src/core/search/indexer.ts";
import { measureVault } from "../../src/core/search/link-ratchet.ts";
import {
  buildPackStamp,
  PACK_STAMP_READ_MEMBERS,
  packStampTokens,
  type PackStampReads,
} from "../../src/core/search/pack-stamp.ts";
import { applyDegreeFilter } from "../../src/core/search/result-filters.ts";
import {
  GRAPH_SNAPSHOT_MEMBERS,
  resolveSearchRequest,
  SEARCH_READ_FACTS,
  SEARCH_READ_MEMBERS,
  searchReadOperations,
  type SearchReadOperations,
} from "../../src/core/search/pipeline/request.ts";
import {
  queryByPreference,
  queryByRuleTopic,
  RECORD_READ_MEMBERS,
  type RecordReads,
} from "../../src/core/search/query.ts";
import {
  DECISION_RERANK_MEMBERS,
  runDecisionModelRerank,
  type DecisionRerankOperations,
} from "../../src/core/search/rerank/decision-model.ts";
import { buildRetrievalPlan } from "../../src/core/search/retrieval-plan.ts";
import { runSearch } from "../../src/core/search/search.ts";
import { Store } from "../../src/core/search/store.ts";
import { WALK_SCOPE_MEMBERS, walkVault, type WalkScope } from "../../src/core/search/walker.ts";
import { reindexStartInput } from "../../src/cli/helpers.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { captureSessionLifecycleEvent } from "../../src/core/brain/session-lifecycle.ts";
import { collectRuntimeNotices } from "../../src/core/brain/runtime-notices.ts";
import { defaultRecallRetriever } from "../../src/core/delivery/recall-inject.ts";
import { buildStoreStatusBlock } from "../../src/core/delivery/store-status.ts";
import { measureDataOwnership } from "../../src/core/install/ownership-measure.ts";
import { resolveConfiguredEmbeddingProvider } from "../../src/core/search/embeddings/configured-provider.ts";
import {
  noteRefreshOperations,
  readIndexEvidence,
} from "../../src/core/search/post-write-refresh.ts";
import { resolveSearchConfig, SEARCH_CONFIG_MEMBERS } from "../../src/core/search/search-config.ts";
import type { SearchConfigOperations } from "../../src/core/search/types.ts";
import { detectSemanticDedup } from "../../src/core/upkeep/hygiene/detectors/dedup.ts";
import { detectSemanticDocumentDedup } from "../../src/core/upkeep/hygiene/detectors/document-dedup.ts";
import { refreshAnticipatoryCache } from "../../src/core/delivery/anticipatory-cache.ts";
import { createTempVault, makeConfig, writeMd } from "../helpers/search-fixtures.ts";
import {
  loadSchemaPack,
  recordReads,
  searchReads,
  stampReads,
  walkScope,
  searchOperations,
} from "../helpers/search-ports.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { searchMembers } from "../helpers/search-members.ts";
import { hygieneScanPort } from "../helpers/upkeep-ports.ts";

/** A setting that names a stored value; no value stands in a test. */
const NAMED_REFERENCE = "$secret:example-name";

/** The variables that override the settings the cases write; every case starts without them. */
const VARIABLES = [
  "OPEN_SECOND_BRAIN_EMBEDDING_PROVIDER",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_KIND",
] as const;

let env: ReturnType<typeof createTempVault>;
let saved: Record<string, string | undefined>;
beforeEach(() => {
  env = createTempVault("search-operations");
  saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]));
  for (const name of VARIABLES) delete process.env[name];
});
afterEach(() => {
  for (const name of VARIABLES) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  env.cleanup();
});

/**
 * `port` without `member`, every function that is left recorded: a refusal
 * before the first use leaves the record empty.
 */
function without<T extends object>(port: T, member: keyof T, used: string[]): T {
  const entries = Object.entries(port).filter(([name]) => name !== member);
  return Object.fromEntries(
    entries.map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...args: unknown[]) => {
            used.push(name);
            return (value as (...a: unknown[]) => unknown)(...args);
          }
        : value,
    ]),
  ) as T;
}

/** Run `call` with the port short of each member in turn, and without it, and require the refusal. */
async function expectEachRequired<T extends object>(
  port: T,
  members: ReadonlyArray<keyof T & string>,
  call: (port: T) => unknown,
): Promise<void> {
  expect(members.length).toBeGreaterThan(0);
  for (const member of members) {
    const used: string[] = [];
    let refusal: unknown;
    try {
      // oxlint-disable-next-line no-await-in-loop -- one member at a time
      await call(without(port, member, used));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MissingOperationError);
    expect((refusal as Error).message).toContain(member);
    expect(used).toEqual([]);
  }
  let absent: unknown;
  try {
    await call(undefined as never);
  } catch (error) {
    absent = error;
  }
  expect(absent).toBeInstanceOf(MissingOperationError);
}

describe("what a session capture reads of search", () => {
  const capture = (ports: {
    readonly stampReads?: PackStampReads;
    readonly searchOperations?: SearchConfigOperations;
  }) =>
    captureSessionLifecycleEvent(
      env.vault,
      { hook_event_name: "SessionStart", session_id: "s-1" },
      {
        stampReads,
        searchOperations,
        ...ports,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: join(env.vault, "machine-config.yaml"),
        env: {},
        agent: "claude",
      },
    );

  test("the stamp reads and the configuration operations are required by name", async () => {
    await expectEachRequired<PackStampReads>(stampReads, PACK_STAMP_READ_MEMBERS, (reads) =>
      capture({ stampReads: reads }),
    );
    await expectEachRequired<SearchConfigOperations>(
      searchOperations,
      SEARCH_CONFIG_MEMBERS.always,
      (operations) => capture({ searchOperations: operations }),
    );
  });
});

describe("record reads of a query", () => {
  test("a query by preference or topic refuses a missing read by name", async () => {
    await expectEachRequired<RecordReads>(recordReads, RECORD_READ_MEMBERS, (reads) =>
      queryByPreference(env.vault, "pref-tabs", reads),
    );
    await expectEachRequired<RecordReads>(recordReads, RECORD_READ_MEMBERS, (reads) =>
      queryByRuleTopic(env.vault, "tabs", reads),
    );
    // An empty topic answers without a read and still asks for the reads.
    await expectEachRequired<RecordReads>(recordReads, RECORD_READ_MEMBERS, (reads) =>
      queryByRuleTopic(env.vault, "", reads),
    );
  });

  test("a page that does not parse is still skipped", () => {
    mkdirSync(join(env.vault, "Brain", "inbox"), { recursive: true });
    mkdirSync(join(env.vault, "Brain", "preferences"), { recursive: true });
    writeFileSync(join(env.vault, "Brain", "inbox", "sig-2026-01-01-broken.md"), "no header\n");
    writeFileSync(join(env.vault, "Brain", "preferences", "pref-broken.md"), "no header\n");
    const answer = queryByRuleTopic(env.vault, "broken", recordReads);
    expect(answer.signals).toEqual([]);
    expect(answer.preference).toBeNull();
  });
});

describe("reads of a pack stamp", () => {
  const source = () => ({
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    configPath: join(env.vault, "config.yaml"),
  });

  test("a stamp refuses a missing read by name", async () => {
    await expectEachRequired<PackStampReads>(stampReads, PACK_STAMP_READ_MEMBERS, (reads) =>
      packStampTokens(env.vault, { searchOperations, ...source(), reads }),
    );
    await expectEachRequired<PackStampReads>(stampReads, PACK_STAMP_READ_MEMBERS, (reads) =>
      buildPackStamp(env.vault, new Date(), { searchOperations, ...source(), reads }),
    );
  });

  test("the anticipatory cache refuses it too instead of reporting no refresh", async () => {
    await expectEachRequired<PackStampReads>(
      stampReads,
      PACK_STAMP_READ_MEMBERS,
      async (reads) =>
        await refreshAnticipatoryCache(
          env.vault,
          { searchOperations, ...source(), stampReads: reads, sessionId: "s", now: new Date() },
          source().configPath,
        ),
    );
  });

  test("settings that cannot be read are still a state of the stamp", () => {
    const inStore: PackStampReads = {
      ...stampReads,
      readSettingsInStore: () => true,
      readBrainSettingsFromStore: () => {
        throw new Error("the store does not answer");
      },
    };
    const first = packStampTokens(env.vault, { searchOperations, ...source(), reads: inStore });
    expect(packStampTokens(env.vault, { searchOperations, ...source(), reads: inStore })).toEqual(
      first,
    );
    expect(
      packStampTokens(env.vault, { searchOperations, ...source(), reads: stampReads }),
    ).not.toEqual(first);
  });
});

const config = () => makeConfig({ vault: env.vault, dbPath: env.dbPath });

describe("the scope of a walk", () => {
  test("a walk refuses a missing decision when it is asked for, before its first step", async () => {
    await expectEachRequired<WalkScope>(walkScope, WALK_SCOPE_MEMBERS, (scope) => {
      walkVault(config(), scope);
    });
  });

  test("a count of pages behind the index refuses it instead of answering unmeasured", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    await indexVault(config());
    await expectEachRequired<WalkScope>(walkScope, WALK_SCOPE_MEMBERS, (scope) =>
      indexBehindCount(config(), scope),
    );
  });

  test("a link measurement refuses it instead of naming another reason", async () => {
    await expectEachRequired<WalkScope>(walkScope, WALK_SCOPE_MEMBERS, (scope) =>
      measureVault(env.vault, restrictToOwner, processDirsEnv(), searchOperations, "unused", scope),
    );
    // A vault that is not there: the refusal comes before the measurement looks at it.
    const configPath = join(env.vault, "machine-config.yaml");
    const measureAbsent = (operations: SearchConfigOperations) =>
      measureVault(
        join(env.vault, "absent"),
        restrictToOwner,
        processDirsEnv(),
        operations,
        configPath,
        walkScope,
      );
    const needs = [
      ["", SEARCH_CONFIG_MEMBERS.always],
      [`embedding_api_key: ${JSON.stringify(NAMED_REFERENCE)}\n`, SEARCH_CONFIG_MEMBERS.custody],
      ["search_rerank_kind: decision-model\n", SEARCH_CONFIG_MEMBERS.decision],
    ] as const;
    for (const [settings, members] of needs) {
      writeFileSync(configPath, settings);
      // oxlint-disable-next-line no-await-in-loop -- one configuration at a time
      await expectEachRequired<SearchConfigOperations>(searchOperations, members, measureAbsent);
    }
  });

  test("an index that does not open is still an unmeasured count", async () => {
    expect(await indexBehindCount(config(), walkScope)).toBeNull();
  });
});

describe("operations of an index run", () => {
  test("a run and a rebuild refuse a missing operation before they write", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    const operations = await indexRunOperations();
    await expectEachRequired<IndexRunOperations>(operations, INDEX_RUN_MEMBERS, (port) =>
      runIndex(config(), port),
    );
    await expectEachRequired<IndexRunOperations>(operations, INDEX_RUN_MEMBERS, (port) =>
      runReindex(config(), port, () => false),
    );
    expect(existsSync(env.dbPath)).toBe(false);
  });

  test("root coverage and the embedding phase refuse their one member", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    await indexVault(config());
    const operations = await indexRunOperations();
    await expectEachRequired<IndexRunOperations>(operations, ["pathCovers"], (port) =>
      measureRootCoverage(config(), ["notes"], port, undefined),
    );
    const store = await Store.open(config(), { mode: "write" });
    try {
      await expectEachRequired<IndexRunOperations>(operations, ["throwIfAborted"], (port) =>
        runEmbeddingPhase(store, config(), {} as never, port),
      );
    } finally {
      await store.close();
    }
  });

  test("a schema pack that cannot be read is still absorbed by the run", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    const operations = await indexRunOperations();
    const stats = await runIndex(config(), {
      ...operations,
      loadSchemaPack: () => {
        throw new Error("the pack does not parse");
      },
    });
    expect(stats.added).toBe(1);
  });
});

describe("operations of a search", () => {
  const degreeFilters = [{ field: "degree", op: ">=", value: 0 }] as never;

  test("a search refuses a missing operation before the index opens", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    const opts = { query: "body", selfHeal: false } as const;
    const run = (operations: SearchReadOperations) =>
      runSearch(resolveSearchRequest(config(), opts), opts, operations);
    await expectEachRequired<SearchReadOperations>(searchReads, SEARCH_READ_MEMBERS, run);
    await expectEachRequired<SearchReadOperations>(searchReads, SEARCH_READ_FACTS, run);
    // With every operation present the same call fails on the missing index.
    await expect(run(searchReads)).rejects.toMatchObject({ code: "INDEX_MISSING" });
  });

  test("the graph snapshot is composed and required for a degree predicate only", async () => {
    const plain = await searchReadOperations({ query: "body" });
    expect(GRAPH_SNAPSHOT_MEMBERS.filter((member) => member in plain)).toEqual([]);
    const opts = { query: "body", degreeFilters, selfHeal: false } as const;
    const withGraph = await searchReadOperations(opts);
    expect(GRAPH_SNAPSHOT_MEMBERS.filter((member) => !(member in withGraph))).toEqual([]);
    await expectEachRequired<SearchReadOperations>(searchReads, GRAPH_SNAPSHOT_MEMBERS, (port) =>
      runSearch(resolveSearchRequest(config(), opts), opts, port),
    );
    await expectEachRequired<SearchReadOperations>(searchReads, GRAPH_SNAPSHOT_MEMBERS, (port) =>
      applyDegreeFilter([], degreeFilters, {} as Store, port),
    );
  });

  test("a schema pack that cannot be read still leaves the search its answer", async () => {
    writeMd(env.vault, "note.md", "# Note\n\nbody\n");
    await indexVault(config());
    const opts = { query: "body", selfHeal: false } as const;
    const outcome = await runSearch(resolveSearchRequest(config(), opts), opts, {
      ...searchReads,
      loadSchemaPack: () => {
        throw new Error("the pack does not parse");
      },
    });
    expect(outcome.results.map((row) => row.path)).toEqual(["note.md"]);
  });

  test("a retrieval plan refuses a missing schema pack read, and absorbs a failing one", () => {
    const deps = {
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      pack: (_vault: string, budget: number) => ({
        maxTokens: budget,
        tokensUsed: 0,
        items: [],
        skipped: [],
      }),
    };
    const { loadSchemaPack: _absent, ...without } = { ...deps, loadSchemaPack };
    expect(() => buildRetrievalPlan(env.vault, "what changed", without as never)).toThrow(
      "buildRetrievalPlan requires the policy operation loadSchemaPack from the caller",
    );
    expect(() =>
      buildRetrievalPlan(env.vault, "what changed", {
        ...deps,
        loadSchemaPack: () => {
          throw new Error("the pack does not parse");
        },
      }),
    ).not.toThrow();
  });

  test("a decision rerank refuses a missing member instead of keeping the order", async () => {
    const operations: DecisionRerankOperations = await openDecisionModel().groups(
      "config",
      "rerank",
    );
    const row = { path: "note.md", content: "body", reasons: [] } as never;
    const members = [...DECISION_RERANK_MEMBERS, "RERANK_QUESTIONS"] as const;
    await expectEachRequired<DecisionRerankOperations>(operations, members, (port) =>
      runDecisionModelRerank([row], "body", { decisionModel: {}, topK: 1 } as never, port, {
        protectToOwner: restrictToOwner,
        env: {},
        resolveSecret: () => null,
      } as never),
    );
  });
});

describe("operations of a search configuration", () => {
  const resolveWith = (port: SearchConfigOperations) =>
    resolveSearchConfig({
      vault: env.vault,
      configPath: join(env.vault, "machine-config.yaml"),
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      searchOperations: port,
    });
  const configure = (text: string): void =>
    writeFileSync(join(env.vault, "machine-config.yaml"), text);

  test("a resolution refuses each member its configuration needs by name", async () => {
    configure("");
    await expectEachRequired(searchOperations, SEARCH_CONFIG_MEMBERS.always, resolveWith);
    configure(`embedding_api_key: ${JSON.stringify(NAMED_REFERENCE)}\n`);
    await expectEachRequired(searchOperations, SEARCH_CONFIG_MEMBERS.custody, resolveWith);
    configure("search_rerank_kind: decision-model\n");
    await expectEachRequired(searchOperations, SEARCH_CONFIG_MEMBERS.decision, resolveWith);
  });

  test("a configuration that needs neither resolves without custody and decision model", () => {
    configure("");
    const { readDeviceId, resolveVaultScope } = searchOperations;
    const config = resolveWith({ readDeviceId, resolveVaultScope });
    expect(config.vault).toBe(env.vault);
    // Nothing resolved holds a reference, so the carried resolve refuses by name.
    expect(() => config.resolveSecret(env.vault, "$secret:example-name", restrictToOwner)).toThrow(
      MissingOperationError,
    );
  });

  test("consumers of best effort refuse a missing member before their work", async () => {
    const configPath = join(env.vault, "machine-config.yaml");
    configure("");
    const host = { protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() };
    const each = (call: (port: SearchConfigOperations) => unknown) =>
      expectEachRequired(searchOperations, SEARCH_CONFIG_MEMBERS.always, call);
    await each((port) =>
      collectRuntimeNotices(
        env.vault,
        { ...host, searchOperations: port },
        configPath,
        searchMembers,
      ),
    );
    await each((port) =>
      buildStoreStatusBlock(
        { vault: env.vault, configPath },
        { ...host, searchOperations: port },
        configPath,
        searchMembers,
      ),
    );
    await each((port) =>
      resolveConfiguredEmbeddingProvider(env.vault, {
        ...host,
        configPath,
        searchOperations: port,
      }),
    );
    await each((port) =>
      detectSemanticDedup(
        env.vault,
        { operations: hygieneScanPort, ...host, searchOperations: port },
        configPath,
      ),
    );
    await each((port) =>
      detectSemanticDocumentDedup(env.vault, { ...host, searchOperations: port }, configPath),
    );
    await each((port) =>
      measureDataOwnership(
        {
          ...host,
          vault: env.vault,
          configPath,
          adapterTargets: [],
          searchOperations: port,
        },
        searchMembers,
      ),
    );
    await each((port) => noteRefreshOperations(port));
    await each((port) =>
      readIndexEvidence(
        env.vault,
        true,
        configPath,
        host.protectToOwner,
        host.platformDirsEnv,
        port,
      ),
    );
    await each((port) =>
      defaultRecallRetriever(
        configPath,
        env.vault,
        host.protectToOwner,
        host.platformDirsEnv,
        port,
        reindexStartInput(),
        searchMembers,
      ),
    );
  });

  test("a setting that does not parse is still absorbed where it was", async () => {
    const configPath = join(env.vault, "machine-config.yaml");
    configure("search_chunk_size: many\n");
    expect(() => resolveWith(searchOperations)).toThrow("search_chunk_size");
    const host = {
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      searchOperations,
    };
    expect(resolveConfiguredEmbeddingProvider(env.vault, { ...host, configPath })).toBeNull();
    expect(Array.isArray(collectRuntimeNotices(env.vault, host, configPath, searchMembers))).toBe(
      true,
    );
    const evidence = await readIndexEvidence(
      env.vault,
      true,
      configPath,
      host.protectToOwner,
      host.platformDirsEnv,
      searchOperations,
    );
    expect(evidence.state).toBe("unreadable");
    expect(
      (await detectSemanticDedup(env.vault, { ...host, operations: hygieneScanPort }, configPath))
        .method,
    ).toBe("lexical");
  });
});
