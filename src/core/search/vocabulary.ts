/**
 * The values of the search module that a table, a schema or a constant of
 * another module reads while its file is loaded. The files that work with
 * them load up to several hundred files; this one loads none, so the door
 * can export them. The default deadline the configuration resolver reads
 * stands here for the same reason: resolving a configuration loads none of
 * the search pipeline.
 */

import type { RecallChannel } from "../audit/gate-telemetry.ts";

/**
 * Per-channel admission floors over absolute match quality, in [0,1].
 *
 * The hook member is pinned by test to equal
 * `RECALL_INJECT_CONFIDENCE_FLOOR` - the hook's floor is DERIVED from
 * this constant (single source of truth), keeping the exported name and
 * value its callers already pin. The mcp/cli diagnostic channels default
 * to the same floor this wave; the replay suite is what re-measures that
 * default (see the module docblock of `surfacing-key.ts`).
 */
export const SURFACING_ADMISSION_FLOORS: Readonly<Record<RecallChannel, number>> = Object.freeze({
  mcp: 0.35,
  cli: 0.35,
  hook: 0.35,
});

/** Records one probe for changes returns by default. */
export const CHANGES_DEFAULT_LIMIT = 500;

/** The most records one probe for changes returns. */
export const CHANGES_MAX_LIMIT = 5000;

/** The registered name of the LongMemEval suite in the suite registry of the bench verb. */
export const LONGMEMEVAL_SUITE_NAME = "longmemeval";

/**
 * The default composite hybrid deadline (t_bdc24171): the sum of the two
 * named lane budgets - the 10s embedding timeout (`DEFAULTS.timeoutMs` in
 * `search-config.ts`, resolved into `embedding_timeout_ms`) and the 5s rerank
 * timeout (`DEFAULT_RERANK_TIMEOUT_MS`, `rerank/cross-encoder.ts`).
 * Written as a number rather than derived by import because the embedding
 * half is private to the config resolver a file with no imports cannot read; the composition is pinned numerically by
 * `tests/core/search/hybrid-deadline.test.ts`, which fails when either
 * lane budget moves without this constant moving with it.
 */
export const DEFAULT_HYBRID_DEADLINE_MS = 15_000;

/** Hard cap on notes carried in a single brief. */
export const RECALL_INJECT_MAX_NOTES = 4;

/** Response key carrying the retrieval trail. */
export const RETRIEVAL_TRAIL_KEY = "retrieval_trail";

/** How old the index may be before a search names it on the trail. */
export const INDEX_STALE_SECONDS = 600;

/**
 * Why a retrieval narrowed, as a closed vocabulary.
 *
 * Every member names a site that exists in this pipeline today. Members
 * are NOT invented for conditions nothing reports: a code with no
 * producer would be a promise the search path does not keep.
 */
export const RETRIEVAL_DEGRADATION = Object.freeze({
  /**
   * The index was last updated more than {@link INDEX_STALE_SECONDS} ago, so
   * notes changed since then may be missing from the answer. Detail:
   * `ageSeconds`. The code reports the age only, not that a refresh is
   * running: freshen on read starts a background run when it can and
   * starts none when it is off, backing off, blocked by another run or
   * writer, read-only for this reader, or unable to spawn. Added at read time (`withIndexStale`), never
   * stored in the query cache.
   */
  indexStale: "index-stale",
  /**
   * There is no search index yet and a rebuild is building it, so this
   * answer comes from what the rebuild has indexed so far: a record or a
   * note not found may only not be indexed yet. Detail: `records` (brain
   * store records indexed so far) and `percent` (of the brain store read).
   */
  indexBuilding: "index-building",
  /**
   * The brain store catch-up before this read failed, so store records
   * appended since the last good catch-up may be missing from the answer.
   * The failure's own message rides the warning sentence, not the code.
   */
  storeCatchUpFailed: "store-catch-up-failed",
  /**
   * The query tokenised to an empty FTS match, so the keyword lane never
   * ran. The purest silent empty in the tree: `fts.ts` returned no hits
   * and no warning, which reads exactly like a vault with nothing in it.
   */
  keywordFtsMatchEmpty: "keyword-fts-match-empty",
  /**
   * The trigram candidate lane could not be read. `detail.fault` carries
   * the lane's own closed classification (`locked`, `corrupt`, ...),
   * which existed already and was being interpolated into a sentence.
   */
  keywordTrigramLaneFault: "keyword-trigram-lane-fault",
  /** The index holds no compatible embedding, so the vector lane was skipped. */
  semanticEmbeddingsAbsent: "semantic-embeddings-absent",
  /** sqlite-vec is not loaded on this machine, so the vector lane was skipped. */
  semanticVecExtensionUnavailable: "semantic-vec-extension-unavailable",
  /**
   * The configured semantic capability blocks the lane. `detail.tier`
   * carries the rung of `SEMANTIC_CAPABILITY_TIER` that blocked it.
   */
  semanticCapabilityBlocked: "semantic-capability-blocked",
  /**
   * The embedding provider could not answer. `detail.category` carries
   * `classifyEmbeddingError`'s category - already computed at the call
   * site and, until now, stringified into a sentence and thrown away.
   */
  semanticProviderUnavailable: "semantic-provider-unavailable",
  /**
   * The query-embed gateway refused the embed: a caller that is not local,
   * under a positive `embedding_cost_gate_usd`, on a model nobody priced.
   * No `detail`: the model name is configuration, and the warning names
   * it with the price pair that clears the refusal.
   */
  semanticCostUnpriced: "semantic-cost-unpriced",
  /**
   * The query was long, so it was embedded by its last question, its last
   * sentence or its end instead of whole; the keyword lane searched all of
   * it. `detail.queryChars` is its length and `detail.embeddedChars` the
   * length of the text that was sent, both in code points. The lane ran.
   */
  semanticQueryShortened: "semantic-query-shortened",
  /**
   * The effective embedding input window cut the text that was to be
   * embedded, so the semantic lane searched only the end of it.
   * `detail.windowTokens` is the window it was fitted to. The lane ran.
   * `semantic-query-shortened` beside it carries the lengths.
   */
  semanticQueryTruncated: "semantic-query-truncated",
  /**
   * The instruction prefix alone fills the effective embedding input
   * window, so no part of the query was left to embed and the semantic
   * lane did not run. `detail.windowTokens` is that window. A code of its
   * own, apart from the cut, because this one always means a stopped lane.
   */
  semanticQueryEmptyFit: "semantic-query-empty-fit",
  /** The provider answered with an empty vector, so there was nothing to search. */
  semanticEmptyQueryVector: "semantic-empty-query-vector",
  /** A structured semantic lane was requested while semantic search is off. */
  semanticStructuredLanesSkipped: "semantic-structured-lanes-skipped",
  /**
   * The index carries embeddings written by another build.
   * `detail.fields` counts the contradicted ABI fields; their names stay
   * in the operator-facing warning, which is where they are actionable.
   */
  semanticEmbeddingAbiDrift: "semantic-embedding-abi-drift",
  /**
   * The caller wanted hybrid recall and the semantic lane did not run, so
   * the answer is keyword-only. The umbrella over the semantic codes above
   * that stop the lane - they say why, this says what the caller received.
   */
  hybridDegraded: "hybrid-degraded",
  /**
   * The composite hybrid path (embed -> semanticTopK -> rerank -> second
   * pass) outlived its single wall-clock budget (t_bdc24171), so the
   * phases past the budget were cut and the answer is keyword-only. The
   * per-lane timeouts keep firing first on their own lanes; this code
   * names the one clock they cannot account for, their sum.
   * `detail.budgetMs` is the deadline, `detail.elapsedMs` the moment it
   * fired.
   */
  hybridDeadlineExceeded: "hybrid-deadline-exceeded",
  /**
   * A person form in the query reached more than one person ONLY through
   * derivation - an initial, a word order or an operator nickname - so the
   * registry expansion added nothing for it: the design reports derived
   * ambiguity rather than guessing one person (write-honesty-egress-consent,
   * F3). Produced by the pipeline's candidate-signal collection, emitted in
   * assembly. One entry per ambiguous form; `detail` maps that form to the
   * competing person ids, dot-joined - entity ids never carry a dot, so the
   * join is exact. The form is the detail KEY, not a value, because a name
   * form is not an identifier and the value lane carries identifiers and
   * integers only.
   */
  personDerivedAmbiguity: "person-derived-ambiguity",
  /**
   * The rank cap truncated the candidate pool: matches existed below the
   * cut and were never ranked. `detail.cap` is the cap that bit.
   */
  rankCapTruncatedPool: "rank-cap-truncated-pool",
  /**
   * The configured cross-encoder rerank (remote endpoint or local model)
   * could not answer, so the heuristic order was served. `detail.category`
   * carries the closed `RERANK_FAILURE_CATEGORY` the failure was typed
   * with (`auth`, `gone`, `transient`, ...; a local model's failure is
   * `unclassified`); the provider's own message stays in the
   * `rerank_degraded:` warning. Never cached: the next identical query
   * asks the reranker again.
   */
  rerankProviderUnavailable: "rerank-provider-unavailable",
  /**
   * The configured rerank model is past the shutdown date the rerank
   * sunset survey records for it, so no request was made and the
   * heuristic order was served. No `detail`: the model name is
   * configuration, not an identifier the results carry, and the doctor
   * check names it. Deterministic for the build and the date, so cached.
   */
  rerankModelSunset: "rerank-model-sunset",
  /**
   * The caller's relevance floor dropped ranked rows. `detail.dropped`
   * counts them - which is how a floor that removed every hit stops
   * looking like a vault with no match.
   */
  relevanceFloorDroppedRows: "relevance-floor-dropped-rows",
  /**
   * The per-source-session pool cap (t_bb6ce095) dropped ranked rows
   * whose source import session was already represented at the cap. The
   * cap runs after the caller's own filters, so only filter-passing rows
   * consume a session's quota, and it is removal-only: it can never
   * surface a row those filters would withhold. `detail.dropped` counts
   * them against `detail.cap`, the per-session cap in force - the FINAL
   * pass's numbers, because an under-filled window earns one re-widen.
   * The name says SOURCE session - the import a note came from - so the
   * code never reads as the caller's session focus.
   */
  sourceSessionCappedRows: "source-session-capped-rows",
  /**
   * Visibility, ownership or session/project scope dropped ranked rows.
   * `detail.dropped` counts them against `detail.before`, so a scope that
   * removed every hit is distinguishable from an exhausted corpus.
   */
  scopeFiltersDroppedRows: "scope-filters-dropped-rows",
  /**
   * A cross-vault origin could not be searched. `detail.origin` is the
   * origin LABEL, which is an identifier the results already carry - the
   * failure's own message is deliberately not here.
   */
  crossVaultOriginFailed: "cross-vault-origin-failed",
  /**
   * An origin answered confidently and the remaining origins were
   * deliberately not searched. `detail.skipped` counts them.
   */
  crossVaultChainStopped: "cross-vault-chain-stopped",
} as const);

/** Closed union over {@link RETRIEVAL_DEGRADATION}. */
export type RetrievalDegradationCode =
  (typeof RETRIEVAL_DEGRADATION)[keyof typeof RETRIEVAL_DEGRADATION];

/** Membership list, ordered lane by lane along the pipeline. */
export const RETRIEVAL_DEGRADATION_CODES: ReadonlyArray<RetrievalDegradationCode> = Object.freeze([
  RETRIEVAL_DEGRADATION.indexStale,
  RETRIEVAL_DEGRADATION.indexBuilding,
  RETRIEVAL_DEGRADATION.storeCatchUpFailed,
  RETRIEVAL_DEGRADATION.keywordFtsMatchEmpty,
  RETRIEVAL_DEGRADATION.keywordTrigramLaneFault,
  RETRIEVAL_DEGRADATION.semanticEmbeddingsAbsent,
  RETRIEVAL_DEGRADATION.semanticVecExtensionUnavailable,
  RETRIEVAL_DEGRADATION.semanticCapabilityBlocked,
  RETRIEVAL_DEGRADATION.semanticCostUnpriced,
  RETRIEVAL_DEGRADATION.semanticQueryShortened,
  RETRIEVAL_DEGRADATION.semanticQueryTruncated,
  RETRIEVAL_DEGRADATION.semanticQueryEmptyFit,
  RETRIEVAL_DEGRADATION.semanticProviderUnavailable,
  RETRIEVAL_DEGRADATION.semanticEmptyQueryVector,
  RETRIEVAL_DEGRADATION.semanticStructuredLanesSkipped,
  RETRIEVAL_DEGRADATION.semanticEmbeddingAbiDrift,
  RETRIEVAL_DEGRADATION.hybridDegraded,
  RETRIEVAL_DEGRADATION.hybridDeadlineExceeded,
  RETRIEVAL_DEGRADATION.personDerivedAmbiguity,
  RETRIEVAL_DEGRADATION.rankCapTruncatedPool,
  RETRIEVAL_DEGRADATION.rerankProviderUnavailable,
  RETRIEVAL_DEGRADATION.rerankModelSunset,
  RETRIEVAL_DEGRADATION.relevanceFloorDroppedRows,
  RETRIEVAL_DEGRADATION.sourceSessionCappedRows,
  RETRIEVAL_DEGRADATION.scopeFiltersDroppedRows,
  RETRIEVAL_DEGRADATION.crossVaultOriginFailed,
  RETRIEVAL_DEGRADATION.crossVaultChainStopped,
]);

/** Narrow a string read back across a tool boundary. */
export function isRetrievalDegradationCode(value: unknown): value is RetrievalDegradationCode {
  return (
    typeof value === "string" &&
    (RETRIEVAL_DEGRADATION_CODES as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Registered codes for the two VECTOR-population states, which are index
 * facts rather than capability tiers and so are named apart from them:
 * `deferred` is a run that never asked for embeddings, `pending` is an
 * index holding chunks that have no vector.
 */
export const SEMANTIC_VECTOR_CODE = Object.freeze({
  deferred: "semantic-vectors-deferred",
  pending: "semantic-vectors-pending",
} as const);
