/**
 * The operations the search module takes from its caller, for tests that
 * call it directly: the same groups of the same doors entry code opens,
 * taken once for the test process.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { resolveMergedValue, resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import type { SearchConfigOperations } from "../../src/core/search/types.ts";
import type { IndexRunOperations } from "../../src/core/search/indexer.ts";
import type { PackStampReads } from "../../src/core/search/pack-stamp.ts";
import type { RecordReads } from "../../src/core/search/query.ts";
import type { SearchReadOperations } from "../../src/core/search/pipeline/request.ts";
import { walkVault, type WalkScope } from "../../src/core/search/walker.ts";

/** The reads of memory records of a query by preference or topic. */
export const recordReads: RecordReads = await openRules().groups("recordReads");

/** The setting and rule page reads of the stamp of a context pack. */
export const stampReads: PackStampReads = {
  ...(await openPolicy({ vault: null, configPath: "unused" }).groups("settingReads")),
  listPreferenceFiles: (await openRules().groups("recordReads")).listPreferenceFiles,
};

const policy = await openPolicy({ vault: null, configPath: "unused" }).groups(
  "checkpoint",
  "scope",
);

/** The scope decisions of a walk over the vault. */
export const walkScope: WalkScope = {
  admitToIndex: policy.admitToIndex,
  matchScope: policy.matchScope,
  mayDescend: policy.mayDescend,
};

/** The pages the walk of the search index takes, sorted. */
export const walkedPages = (config: Parameters<typeof walkVault>[0]): string[] =>
  [...walkVault(config, walkScope)].map((file) => file.relPath).toSorted();

/** The cancellation check of the embedding phase. */
export const embeddingPhase: Pick<IndexRunOperations, "throwIfAborted"> = {
  throwIfAborted: policy.throwIfAborted,
};

const claims = await openClaims().groups("entityReads", "schemaPack");

/** The reads of the link graph snapshot. */
export const snapshotReads = await openLinkGraph().groups("snapshot");

/** The reads of the synchronous stages of a search, the graph snapshot included. */
export const searchReads: SearchReadOperations = {
  ...(await openRules().groups("retrieval")),
  ...claims,
  ...snapshotReads,
};

/** The schema pack read of a retrieval plan. */
export const loadSchemaPack: SearchReadOperations["loadSchemaPack"] = claims.loadSchemaPack;

/** What a resolution of the search configuration takes, every member included. */
export const searchOperations: SearchConfigOperations = {
  readDeviceId,
  resolveVaultScope: policy.resolveVaultScopeAt,
  resolveMergedValue,
  resolveNamedSecret,
  ...(await openDecisionModel().groups("config")),
};
