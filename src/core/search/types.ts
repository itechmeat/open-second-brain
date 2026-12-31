/**
 * Public types for `src/core/search/*`. Plain data — no behaviour, no I/O.
 *
 * Anchored in docs/plans/2026-05-16-brain-search-design.md §12, §14.
 *
 * This module AGGREGATES: it names the leaf types its own dependents own
 * (`DegreePredicate`, `TemporalIntent`, the trust receipts) inside the
 * option / outcome shapes. The two things those dependents need back -
 * the {@link SearchError} carrier and the ranked-hit row - therefore live
 * in leaf modules of their own (`search-error.ts`, `search-result.ts`)
 * and are re-exported here, so no dependent has to point at the
 * aggregate. Import surface unchanged: every symbol this module exported
 * before is still exported from this path.
 */

import type {
  DecisionAnswerableSignal,
  DecisionModelGroupsOf,
  ResolvedDecisionModelConfig,
  ResolveDecisionSecret,
} from "../decision-model/index.ts";
import type { PlatformDirsEnv, OwnerProtection } from "../paths/index.ts";
import type { TransportReach } from "../paths/index.ts";
import type { DegradationNotice } from "../integrity/index.ts";
import type { StampMismatch } from "../integrity/index.ts";
import type { ReconciliationOutcome, ReconciliationReport } from "../store-engine/index.ts";
import type { PolicyScopeGroup, VaultPathRule, VaultScopeRules } from "../brain/policy/index.ts";
import type { NeedsLlmStep } from "../answers/llm-step.ts";
import type { MaintenanceSpendReceipt } from "./maintenance-spend-receipt.ts";
import type { EmbeddingPriceOverride, EmbeddingPriceSource } from "./embeddings/pricing.ts";
import type { IndexedStore } from "../store/index-location.ts";
import type { SearchSource } from "./brain-store/constants.ts";
import type { DegreePredicate } from "./property-filter.ts";
import type { TemporalIntent } from "./temporal-intent.ts";
import type { FtsMatchMode } from "./fts-match-mode.ts";
import type { DisclosureMode } from "./disclosure-mode.ts";
import type {
  BrainSearchResult,
  HitDates,
  ScoreBreakdown,
  TrustMetadata,
} from "./search-result.ts";
import type { RulesRetrievalGroup } from "../rules/index.ts";
import type { SearchTrustGateMode } from "./trust-gate-mode.ts";
import type { RetrievalTrail } from "./retrieval-trail.ts";
import type { ProviderProbeState } from "./provider-probe.ts";
import type { KeptParkedIndex } from "./parked-index.ts";

export type { VaultPathRule, VaultScopeRules };
export type { BrainSearchResult, ScoreBreakdown, TrustMetadata };
export {
  EMBEDDING_QUOTA_MESSAGE,
  isRequestTimeout,
  SEARCH_ERROR_CODES,
  SearchError,
  type EmbeddingErrorCategory,
  type SearchErrorCode,
  type SearchErrorOptions,
} from "./search-error.ts";

/**
 * Gap-driven rounds the iterative recall loop (recall-quality wave) may
 * run when the config names no cap, and the hard ceiling the resolver
 * clamps an explicit cap to. These live on this module - the leaf every
 * config consumer already reads - rather than beside the loop driver, so
 * `resolveSearchConfig` never imports a pipeline module: the resolver is
 * loaded by nearly every entry point, and dragging the driver's brain
 * graph behind it flipped a fragile module-init order (the load failure
 * this move fixed is recorded in the wave report).
 */
export const ITERATIVE_RECALL_MAX_ROUNDS_DEFAULT = 2;
/** Hard ceiling the config resolver clamps the round cap to. */
export const ITERATIVE_RECALL_MAX_ROUNDS_CAP = 8;

/**
 * Structural query intent (v0.20.0). Derived purely from query shape -
 * quoted phrases, FTS wildcards, wikilinks, entity-token share, token
 * count - never from a natural-language word list. `neutral` trips no
 * rule and keeps ranking bit-identical.
 */
export type QueryIntent = "neutral" | "exact" | "entity" | "broad";

/**
 * Retrieval-surface routing decision (t_7b96f242). A deterministic,
 * structural determination layered onto the query plan that names which
 * retrieval surface a query is shaped for. `default` is the generic
 * hybrid-search surface (byte-identical to today); `summary` is the
 * summary-search surface - reached for source-targeted queries and queries
 * naming an artifact kind from the schema vocabulary. The field is advisory
 * (it re-weights nothing) and is `default` for every query unless a caller
 * supplies the surface vocabulary, so the pure default is provably inert.
 */
export type QuerySurface = "default" | "summary";

/** One parsed `lex:` lane of a structured recall query document. */
export interface StructuredLexLane {
  readonly include: ReadonlyArray<string>;
  readonly exclude: ReadonlyArray<string>;
}

/**
 * A parsed structured recall query document: explicit intent plus the
 * lex / vec / hyde retrieval lanes. Parsed by `structured-query.ts`.
 */
export interface StructuredRecallQueryDocument {
  readonly intent: QueryIntent | null;
  readonly lex: StructuredLexLane;
  readonly vec: ReadonlyArray<string>;
  readonly hyde: ReadonlyArray<string>;
}

/**
 * Per-query ranking multipliers emitted by the query plan. Each is a
 * bounded multiplier applied to the corresponding ranking layer; the
 * neutral profile is all 1.0 (no effect).
 */
export interface WeightProfile {
  readonly keywordMul: number;
  readonly semanticMul: number;
  readonly entityMul: number;
  readonly recencyMul: number;
}

/**
 * Pure analysis of an incoming query (v0.20.0). Computed once before
 * retrieval and shared by intent-aware ranking (the `weightProfile`) and
 * candidate augmentation (`expandedTerms`, populated by synonym
 * expansion). `planHash` is a stable fingerprint of everything in the
 * plan that affects results - used as part of the query-cache key.
 */
export interface QueryPlan {
  readonly intent: QueryIntent;
  readonly weightProfile: WeightProfile;
  readonly expandedTerms: ReadonlyArray<string>;
  readonly planHash: string;
  /**
   * Retrieval-surface routing decision (t_7b96f242). Advisory only: it
   * never enters `planHash` and never re-weights ranking, so a query's
   * results are byte-identical regardless of its value. `default` unless
   * the caller supplied a surface vocabulary AND the query is structurally
   * summary-shaped. See {@link QuerySurface}.
   */
  readonly surface: QuerySurface;
  /**
   * The time window this query declares (t_58fc4720), resolved to
   * absolute bounds. Present only when the caller supplied a clock AND
   * the query carries an ISO token or a `since:` / `until:` directive;
   * absent otherwise, so a query with no temporal window keeps a
   * byte-identical plan and `planHash`. See {@link TemporalIntent}.
   */
  readonly temporalIntent?: TemporalIntent;
}

/**
 * Result of the oversize-chunk census: what the configured chunk size
 * actually produced, measured against the configured embedding model's
 * DECLARED input window.
 *
 * The census owns a token ESTIMATE, not a tokenizer, so it answers with a
 * two-sided bound and three reportable states rather than a boolean:
 *
 *   - `over-window`  - the low estimate already exceeds the window, so
 *     the request is over it whatever the real tokenizer does;
 *   - `estimate-undecided` - the low estimate fits and the high estimate
 *     does not. Characters-over-four is a Latin-script rule of thumb; on
 *     ideographs a BERT-family tokenizer is roughly character-level, and on
 *     supplementary-plane text SQLite and JavaScript disagree about what
 *     a "character" is. In that band the census cannot tell, and says so;
 *   - `window-undeclared` - the model is outside the curated preset
 *     table, so there is no window to compare against at all.
 *
 * "The census ran and every chunk fits under BOTH bounds" is the ABSENCE
 * of this value - a check with nothing to report has nothing to say, and
 * a field that is present-and-zero is a field every consumer has to
 * interpret. Absence is only ever produced when the bound the code can
 * actually back was cleared; the two states it cannot back are the two
 * verdicts above, which is what stops silence from meaning a pass the
 * estimate never earned.
 *
 * The census is not taken at all when there is no model whose window
 * could be exceeded - semantic search disabled, or the offline local
 * embedder, which hashes features over the whole text and has no input
 * window by construction.
 */
export type ChunkWindowCensus =
  | {
      /** Chunks were measured and some exceed the declared window. */
      readonly verdict: "over-window";
      /** The active embedding model the window was declared for. */
      readonly model: string;
      /** The model's declared window, in the model's own tokens. */
      readonly windowTokens: number;
      /** Chunks whose LOW estimate exceeds `windowTokens`. */
      readonly chunksOverWindow: number;
      /**
       * Chunks in the undecided band beside them. Absent, never zero,
       * when the estimate decided every remaining chunk - an all-ASCII
       * index has no band, and its record carries the bytes it carried
       * before this field existed.
       */
      readonly chunksUndecided?: number;
      /** Chunks the census looked at. */
      readonly chunksMeasured: number;
    }
  | {
      /**
       * Every chunk clears the low estimate, but some do not clear the
       * high one: the census measured them and cannot say.
       */
      readonly verdict: "estimate-undecided";
      /** The active embedding model the window was declared for. */
      readonly model: string;
      /** The model's declared window, in the model's own tokens. */
      readonly windowTokens: number;
      /** Chunks the estimate cannot place on either side of the window. */
      readonly chunksUndecided: number;
      /** Chunks the census looked at. */
      readonly chunksMeasured: number;
    }
  | {
      /** No window is declared for this model, so nothing was measured. */
      readonly verdict: "window-undeclared";
      /** The active model, or null when none is configured. */
      readonly model: string | null;
      /** Chunks the census WOULD have looked at. */
      readonly chunksMeasured: number;
    };

/**
 * The census member that reports a check which could not run. Narrowed
 * out of {@link ChunkWindowCensus} rather than redeclared, so the two
 * surfaces that carry it cannot drift on its fields.
 */
export type ChunkWindowUndeclared = Extract<ChunkWindowCensus, { verdict: "window-undeclared" }>;

/**
 * Registered diagnostic codes for the two census verdicts, resolved
 * through `core/answers/next-step.ts`. Declared beside the verdict they
 * belong to so the core surface that formats the warning and the CLI
 * surface that serializes the record cannot drift on which code names
 * which state.
 */
export const CHUNK_WINDOW_CODE = Object.freeze({
  "over-window": "search-chunk-window-overflow",
  // The same exit as measured overflow, and deliberately: the two states
  // differ in what the census KNOWS, not in what an operator does about
  // it. Chunks the estimate cannot place inside the window are fixed by
  // the one lever that fixes chunks known to be outside it - lower
  // `search_chunk_size` and rebuild - so pointing somewhere else would
  // invent a second remedy for one cause.
  "estimate-undecided": "search-chunk-window-overflow",
  "window-undeclared": "search-chunk-window-undeclared",
} as const);

/** The registered diagnostic code for a census verdict. */
export function chunkWindowDiagnosticCode(census: ChunkWindowCensus): string {
  return CHUNK_WINDOW_CODE[census.verdict];
}

/**
 * Why the embedding phase held a chunk back instead of embedding it
 * (chunk skip-and-hold, F2). One value today; a closed union so a second
 * hold reason - a per-request budget, say - cannot be added by string
 * comparison at the read sites.
 */
export const CHUNK_HOLD_REASON = Object.freeze({
  /** The estimator's FLOOR already exceeds the model's declared window. */
  overDeclaredWindow: "over_declared_window",
} as const);

/** Closed union over {@link CHUNK_HOLD_REASON}. */
export type ChunkHoldReason = (typeof CHUNK_HOLD_REASON)[keyof typeof CHUNK_HOLD_REASON];

/**
 * One chunk the embedding phase held back. `estimatedTokens` is the
 * estimator's floor - the conservative bound that made the overflow a
 * proof rather than a guess - and `windowTokens` is the effective
 * declared window it was measured against, prefix included.
 */
export interface HeldChunkRecord {
  readonly chunkId: number;
  readonly estimatedTokens: number;
  readonly windowTokens: number;
  readonly reason: ChunkHoldReason;
}

/**
 * One held chunk as the status snapshot reports it: the same facts as a
 * {@link HeldChunkRecord} plus the position that identifies it to an
 * operator - document path and chunk index - and no database id, which
 * means nothing outside the index file.
 */
export interface HeldChunkReportItem {
  readonly path: string;
  readonly chunkIndex: number;
  readonly estimatedTokens: number;
  readonly windowTokens: number;
  readonly reason: ChunkHoldReason;
}

/**
 * What the index currently holds under the ACTIVE embedding
 * configuration's (model, window, signature) key. `items` is capped by
 * the reporting bound; `total` is the unbounded count, so a reader can
 * see how many the cap left out.
 */
export interface HeldChunkReport {
  readonly total: number;
  readonly items: ReadonlyArray<HeldChunkReportItem>;
}

/** Why text stays out of a request to an embedding provider on another machine. */
export const EMBEDDING_WITHHELD_REASON = Object.freeze({
  /** The page is reserved: marked private, or it quotes a private note. */
  private: "private",
  /** The page's visibility cannot be read, or is written in a form this version does not know. */
  unreadable: "unreadable",
  /** A log page or a compiled digest, which readers elsewhere never get. */
  internal: "internal",
  /** Only the parts that carry a private region of the page stay out. */
  region: "region",
} as const);

export type EmbeddingWithheldReason =
  (typeof EMBEDDING_WITHHELD_REASON)[keyof typeof EMBEDDING_WITHHELD_REASON];

/**
 * What the index keeps from an embedding provider on another machine, as
 * counts and never as names. Only chunks without a vector count: a page
 * whose vectors were computed earlier is still found by meaning.
 */
export interface EmbeddingWithheld {
  /** Pages with at least one chunk that stays out. */
  readonly pages: number;
  /** Records of the brain store that stay out. */
  readonly records: number;
  /** Chunks of those pages and records. */
  readonly chunks: number;
  /** The pages by reason; a reason no page has is absent. */
  readonly reasons: Readonly<Partial<Record<EmbeddingWithheldReason, number>>>;
  /** The counts as one sentence for a person. */
  readonly detail: string;
}

/**
 * A path of the vault that exists and could not be read, and what became of
 * the indexed notes at or below it.
 */
export interface IndexUnreadPath {
  /** Vault-relative path; `.` is the vault root. */
  readonly path: string;
  /** What the system answered. */
  readonly message: string;
  /** Indexed notes at or below the path that stay in the index. */
  readonly kept: number;
  /**
   * Notes of the replaced index a rebuild was told to publish without.
   * Absent when there are none.
   */
  readonly leftOut?: number;
}

export interface IndexStats {
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly deleted: number;
  readonly chunksTotal: number;
  readonly embeddingsComputed: number;
  /**
   * Stored vectors this run kept for chunks whose content did not change
   * across an edit (vector carry-over), and therefore did not re-embed.
   */
  readonly embeddingsReused: number;
  readonly embeddingsRetries: number;
  /**
   * Chunks the embedding phase held back as provably over the model's
   * declared input window (chunk skip-and-hold, F2): never sent, never
   * stored, never priced. Present only when the run held something, so
   * a run that embedded everything carries the shape it carried before
   * this field existed. {@link heldChunks} names which.
   */
  readonly embeddingsHeld?: number;
  /**
   * What was held, one {@link HeldChunkRecord} per held chunk. Present
   * exactly when {@link embeddingsHeld} is.
   */
  readonly heldChunks?: ReadonlyArray<HeldChunkRecord>;
  /** What the embedding phase kept from the provider; absent when nothing was. */
  readonly embeddingsWithheld?: EmbeddingWithheld;
  readonly errors: ReadonlyArray<{
    readonly path: string;
    readonly message: string;
  }>;
  /**
   * The paths this run could not read, whether or not the index holds a
   * note under them. A path that concerns an indexed note is among
   * {@link errors} too; one that concerns none (a system folder at the root
   * of a disk) is no failure of the run. A rebuild asks the index it
   * replaces. When that one is missing or cannot be read, every unread path
   * is an error, and so it is for a forced run without an index. Absent when every path was read.
   */
  readonly unread?: ReadonlyArray<IndexUnreadPath>;
  /**
   * Frontmatter lines this run's scanner could not express as a
   * `key: value` pair or a block-list item, and therefore dropped
   * (unit F). The `path` on each notice is vault-relative.
   *
   * A separate field rather than an entry in `errors` on purpose:
   * `errors` means "this file did not index", drives the `N error(s)`
   * count in the watch summary, and is rendered under an `errors:`
   * heading by `o2b search index`. A dropped frontmatter line is none
   * of those - the file indexes fine, it just lost a field. Folding it
   * into `errors` would change the meaning of an existing field and the
   * reported error count for vaults that index cleanly today.
   *
   * Scoped to the files this run actually read: the mtime/size fastpath
   * skips unchanged documents, so an unchanged malformed file is
   * reported by the run that last read it, not by every run. Use
   * `--force` (or `o2b brain doctor`, which scans the Brain tree
   * unconditionally) for a full sweep.
   */
  readonly frontmatterNotices: ReadonlyArray<DegradationNotice>;
  /**
   * Indexed documents whose EVENT ANCHOR has never been resolved by an
   * anchor-aware binary (v11) - the rows a pre-anchor index carried
   * across the in-place schema migration.
   *
   * Not the same as "documents that declare no date": that verdict is
   * recorded, this is its absence. It cannot fall to zero on its own,
   * because both content-identity fastpaths correctly decline to
   * recompute an anchor for content that did not change and those
   * documents' content never changes. `o2b search event-anchor-backfill
   * --apply` is what closes it.
   */
  readonly eventAnchorsPending: number;
  /**
   * Typed edges blocked by the schema pack's `link_constraints` during
   * this run's materialization post-pass
   * (write-time-integrity-governance). Empty when no constraints are
   * declared.
   */
  readonly relationViolations: ReadonlyArray<{
    readonly relation: string;
    readonly sourcePath: string;
    readonly targetPath: string;
    readonly sourceType: string;
    readonly targetType: string;
    readonly declared: ReadonlyArray<string>;
  }>;
  /**
   * Identity-tier frontmatter fields whose value changed against the
   * stored snapshot during this run - staged hand-edits awaiting
   * `o2b brain tiers check|restore|accept`
   * (write-time-integrity-governance).
   */
  readonly tierDrift: ReadonlyArray<{
    readonly path: string;
    readonly field: string;
    readonly expected: unknown;
    readonly actual: unknown;
  }>;
  /**
   * Links whose `target_document_id` the alias post-pass materialized
   * through a frontmatter `aliases:` declaration this run
   * (link-recall-intelligence, v7).
   */
  readonly aliasResolved: number;
  /**
   * True when the run added, updated and deleted no document and was not
   * forced, so the link and alias resolution passes - a pure function of
   * the documents and their links - were skipped (index-freshness).
   */
  readonly linkResolutionSkipped: boolean;
  /**
   * Backend that processed this run, resolved lazily after content
   * detection (offline code-only extraction, t_85252236). `"offline"`
   * when only the deterministic lexical pipeline ran and no provider
   * credentials were resolved; `"semantic"` when the embedding backend
   * was actually engaged. Additive — the deterministic fields above are
   * unaffected by this field's value.
   */
  readonly backend: "offline" | "semantic";
  /**
   * Human-readable explanation of why the semantic backend was not
   * engaged this run (e.g. embeddings not requested, semantic disabled,
   * or `embedding_api_key` not configured). Null when the semantic
   * backend ran (`backend === "semantic"`).
   */
  readonly deferredReason: string | null;
  /**
   * Oversize-chunk census over the index this run left behind. Present
   * ONLY when it has something to report: chunks that exceed the
   * configured model's declared input window, chunks the estimate cannot
   * place inside it, or a model for which no window is declared and the
   * check therefore did not run. Absent when the census cleared BOTH of
   * its bounds, and absent when there is no model whose window could be
   * exceeded - so a run that has nothing to say about it emits the bytes
   * it emitted before this field existed.
   */
  readonly chunkWindow?: ChunkWindowCensus;
  /**
   * The embedding phase's own cost-gate result for this run
   * (t_9d155d0e), priced by the cost kernel over the census the phase
   * actually embedded. Present only when a phase ran over a non-empty
   * pending census and the run COMPLETED - a run that threw has no stats
   * to read, and a caller journaling the receipt must not price a pass
   * it cannot vouch for. `forced` is true only when a force bypass
   * overrode a gate that would have refused the spend. Absent on every
   * run whose embedding phase did not engage, so a run that could not
   * spend emits the shape it always emitted.
   */
  readonly spend?: MaintenanceSpendReceipt;
  /**
   * Set when a rebuild published its index but the check after the swap
   * could not complete (another handle on the file, a busy scan): the
   * index is in place and nothing was rolled back or pruned. Names why,
   * and where the previous index is kept, if there was one. Absent on
   * every run whose swap was verified or that swapped nothing.
   */
  readonly swapUnverified?: string;
  /**
   * The parked indexes a verified rebuild kept beside the live index, each
   * with the reason it is there and the one step that releases it. A
   * rebuild that keeps one says so at its end: a file that stays beside
   * the index is named, sized and explained rather than left to be found.
   * Absent when the rebuild left nothing parked beside the index.
   */
  readonly keptParkedIndexes?: ReadonlyArray<KeptParkedIndex>;
  readonly durationMs: number;
}

/**
 * State of the optional sqlite-vec extension. `not-attempted` covers
 * the diagnostic path where we never tried to load (e.g. `check` on a
 * vault with semantic disabled); `unknown` covers status snapshots
 * taken before any open has happened (index file missing).
 */
export type VecExtensionState = "loaded" | "unavailable" | "unknown" | "not-attempted";

export interface IndexStatusSnapshot {
  readonly indexPath: string;
  readonly exists: boolean;
  readonly schemaVersion: number | null;
  readonly documents: number;
  readonly chunks: number;
  readonly embeddings: number;
  readonly staleEmbeddings: number;
  readonly embeddingModel: string | null;
  readonly embeddingDimension: number | null;
  /**
   * Canonical `<provider>:<model>:<dimension>` fingerprint of the ACTIVE
   * embedding configuration (Embedding Provider Suite). Null when
   * semantic search is disabled. Compare with the stored model/dimension
   * to reason about staleness after a config change.
   */
  readonly embeddingSignature: string | null;
  /**
   * Best-effort USD estimate to (re-)embed the chunks that currently
   * lack a current embedding, at the active model's quoted rate, from the
   * shared spend plan. 0 for a known-free model, semantic search off or
   * no index; null when nobody stated the model's price.
   */
  readonly estimatedRefreshCostUsd: number | null;
  /** Who stated the price of the refresh estimate; null when semantic search is off or there is no index. */
  readonly refreshPriceSource: EmbeddingPriceSource | null;
  readonly vecExtension: VecExtensionState;
  readonly semanticEnabled: boolean;
  readonly embeddingKeyPresent: boolean;
  readonly lastIndexedAt: string | null;
  readonly lastFullIndexAt: string | null;
  /**
   * Embedding-ABI fields whose recorded token no longer matches this
   * build, as the GATED read open found them (context-integrity-gates,
   * Unit E). Structurally empty whenever `integrity.embedding_abi` is
   * `off`, which is what distinguishes this from the ungated
   * {@link IndexCheckReport.embeddingAbi}: `search check` is a
   * diagnostic the operator explicitly ran and refuses nothing, while
   * status reports what the serving path actually enforced.
   *
   * The same condition also appears in {@link warnings} as one
   * operator-facing line. This field is the machine-readable side of
   * it, so an agent does not have to match on message text; both are
   * emitted only when there is drift.
   */
  readonly embeddingAbi: ReadonlyArray<StampMismatch>;
  /**
   * The oversize-chunk census's UNMEASURABLE state: the configured
   * embedding model is outside the curated preset table, so it declares
   * no input window and no chunk could be compared against one. Present
   * only in that state, which makes this surface distinguish four things
   * a single boolean could not - measured clean under both bounds
   * (absent, and no warning), measured overflow and measured-undecidable
   * (absent here, one line each in {@link warnings}), and not measurable
   * at all (this field).
   *
   * Deliberately NOT a warning, unlike the overflow it sits beside. The
   * convention this snapshot already follows is that the structured
   * field says WHAT is true and the warning says what to run; there is
   * no command that declares a window for someone else's model, and a
   * line repeated on every status call for the majority of real
   * configurations is what teaches operators to stop reading warnings.
   * Reporting it as a field keeps the statement - nothing here claims
   * the check passed - without spending the warning channel on it.
   */
  readonly chunkWindowUndeclared?: ChunkWindowUndeclared;
  /**
   * Chunks the index currently holds back from embedding (chunk
   * skip-and-hold, F2), read from the durable hold records under the
   * ACTIVE configuration's (model, window, signature) key. Present only
   * when the index holds something: a status with nothing held emits the
   * bytes it emitted before this field existed, and records whose key a
   * config change released are not a hold the next run would honour, so
   * they are absent too. The list is capped; `total` names the whole.
   */
  readonly heldChunks?: HeldChunkReport;
  /** What stays out of embedding because the provider is another machine; absent when nothing does. */
  readonly embeddingWithheld?: EmbeddingWithheld;
  readonly warnings: ReadonlyArray<string>;
}

/**
 * What `search check` could establish about chunks that carry no vector
 * (nothing-writes-silently, unit A).
 *
 * Two states, and the second is the point. The recommendation this
 * census feeds used to be derived from a proxy - a reachable provider
 * plus a loaded extension - which has no term for whether any vector
 * exists, so a fully embedded vault was told to compute its first ones.
 * A measured count replaces the proxy, and a count that could not be
 * taken is reported as UNRECORDED rather than as zero: an absent or
 * unreadable index proves nothing about how many chunks are waiting,
 * and zero is precisely the answer that reads as "nothing is waiting".
 *
 * Emitted in every state, unlike the drift fields beside it. A report
 * about what could not be checked must not answer with silence.
 */
export type PendingVectorCensus =
  | {
      readonly verdict: "measured";
      /** Chunks with no row in `embeddings` that the configuration owes one. */
      readonly pending: number;
      /** Chunks the index holds at all. */
      readonly chunks: number;
      /** What stays out on purpose, and is not pending; absent when nothing does. */
      readonly withheld?: EmbeddingWithheld;
    }
  | {
      /** No count was taken; the index was absent or would not open. */
      readonly verdict: "unrecorded";
      /** Which of those it was, in the words the open used. */
      readonly reason: string;
    };

/**
 * What the index's own record of its embedder says, measured against
 * the vectors it holds (nothing-writes-silently, unit G).
 *
 * The `audited` arm's `outcome` is the wave's shared reconciliation
 * vocabulary, and `contradicted` is the state this census exists for: a
 * recorded dimension the stored data itself disproves. That is a
 * different finding from the two that already had names - `embeddingAbi`
 * drift, where the record disagrees with THIS BUILD, and an unrecorded
 * token, where the index never made the claim at all - and folding it
 * into either would report a wrong record as a stale one.
 *
 * `unrecorded` is every state with nothing to compare: no index, an
 * index that would not open, no recorded dimension, or no stored vector
 * to check it against. None of them is a clean audit.
 */
export type EmbedderRecordCensus =
  | {
      readonly verdict: "audited";
      /** The dimension `index_state` claims. */
      readonly recordedDimension: number;
      /** Distinct widths the `embeddings` rows carry, ascending. */
      readonly storedDimensions: ReadonlyArray<number>;
      /** The width `chunk_vec` declares, or null when there is no such table. */
      readonly vecDeclaredWidth: number | null;
      /** Observations attempted, matched, and - by name - not matched. */
      readonly reconciliation: ReconciliationReport;
      /** `complete` or `contradicted`; see the note above. */
      readonly outcome: ReconciliationOutcome;
    }
  | {
      /** Nothing was compared, and why. */
      readonly verdict: "unrecorded";
      readonly reason: string;
    };

/**
 * The visibility honesty finding (nothing-writes-silently, unit H, form
 * B): `visibility:` frontmatter is a caller-supplied view filter, not a
 * privacy boundary, and `excludedSurfaceCount` of `totalSurfaceCount`
 * ENUMERATED note-returning surfaces do not honour it. Both counts are
 * read off `visibility-surface-registry.ts`'s own exported list - never
 * hand-written - so the number this finding names cannot drift from the
 * census that backs it.
 *
 * The denominator is the census's population, not the product's whole
 * surface area, and the surface that renders it says so: the MCP half is
 * swept mechanically with stated blind spots and the CLI half is
 * hand-enumerated. It also counts CALLABLE rows only - the registry's one
 * `index_store` row is a structural fact about the index's storage, not
 * something a caller invokes.
 *
 * Present on {@link IndexCheckReport} only when the vault/index carries
 * at least one page tagged with the field; a vault that has never used
 * `visibility:` has nothing this finding would be honest ABOUT, and
 * warning it anyway would train operators to ignore the line on every
 * vault that never triggers it.
 */
export interface VisibilityHonestyFinding {
  /** Enumerated callable surfaces that never consult `visibility:`. */
  readonly excludedSurfaceCount: number;
  /** Every callable surface the registry classifies, covered or excluded. */
  readonly totalSurfaceCount: number;
  /**
   * Indexed documents declaring the token reserved against remote reads -
   * the population this boundary withholds from a remote caller.
   *
   * Reported because the boundary is a BEHAVIOUR CHANGE for a vault that
   * tags pages, and an operator has to be able to see its size rather
   * than infer it from a search that came back shorter.
   */
  readonly reservedDocumentCount: number;
  /**
   * Indexed documents the index measured nothing for - it holds no
   * frontmatter chunk to read.
   *
   * Reported rather than absorbed into "declares nothing": the two are
   * different statements, and folding the legacy population into the
   * measured one would answer a question nobody could check.
   */
  readonly unmeasuredDocumentCount: number;
}

export interface IndexCheckReport {
  readonly vaultReadable: boolean;
  readonly indexDirWritable: boolean;
  readonly sqliteOk: boolean;
  readonly fts5Ok: boolean;
  readonly vecExtension: VecExtensionState;
  readonly embeddingKeyResolved: boolean;
  /**
   * What the live pre-flight probe of the embedding provider concluded
   * (wiring-what-exists, E1). Replaces a `boolean | null` that had two
   * truth values for four questions: a provider that answered with a
   * refusal and one that never answered were both `false`, and "nothing
   * is configured" and "the probe did not run" were both `null`. Only
   * `unreachable` is a fault; `timed-out` and `skipped` are the two ways
   * of not having found out, and the CLI gives each its own exit code.
   */
  readonly providerProbe: ProviderProbeState;
  /** The provider's own sentence for the state above; `null` when it gave none. */
  readonly providerReason: string | null;
  /**
   * Embedding-ABI fields whose token recorded in the index no longer
   * matches this build - model, dimension, or sqlite-vec version
   * (context-integrity-gates, Unit E). Empty when they agree, when
   * there is no index to read, or when semantic search is disabled;
   * the CLI emits the field only when non-empty, so a matching store's
   * output is byte-identical.
   *
   * `expected` is what the index recorded and `actual` what this build
   * would produce; an `expected` of `null` is a store written before the
   * field was stamped, which is reported and never treated as wrong.
   */
  readonly embeddingAbi: ReadonlyArray<StampMismatch>;
  /**
   * Chunks awaiting a vector, measured rather than inferred - or the
   * statement that no count could be taken. See
   * {@link PendingVectorCensus}; it is the term the reindex
   * recommendation below now gates on.
   */
  readonly pendingVectors: PendingVectorCensus;
  /**
   * The index's recorded embedder identity measured against the vectors
   * it holds. See {@link EmbedderRecordCensus}; its `contradicted`
   * outcome is a statement neither {@link embeddingAbi} nor
   * {@link pendingVectors} can make.
   */
  readonly embedderRecord: EmbedderRecordCensus;
  /**
   * The visibility honesty finding, present only when the vault/index
   * carries at least one `visibility:`-tagged page. See
   * {@link VisibilityHonestyFinding}.
   */
  readonly visibilityHonesty?: VisibilityHonestyFinding;
  readonly warnings: ReadonlyArray<string>;
  readonly fatal: ReadonlyArray<string>;
  /**
   * Actionable hints derived from the check state — empty when
   * nothing needs operator attention. The CLI renders these under a
   * `recommendations:` block; the JSON exposes them under the same
   * key so headless callers (Hermes cron, CI) can act on them.
   */
  readonly recommendations: ReadonlyArray<string>;
  /**
   * Where the resolver looked for an embedding credential, by name only
   * (Honest Embedding Spend). Present only on a `credential-missing` tier
   * and only when the caller handed the check a credential context, so a
   * configured or disabled setup reports byte-identically.
   */
  readonly credentialSources?: CredentialSourceReport;
}

/** The names a `credential-missing` check consulted, and where a key does exist. */
export interface CredentialSourceReport {
  /** Credential sources consulted, in probe order. */
  readonly consulted: ReadonlyArray<string>;
  /** Other registered profiles whose env key is present, in registry order. */
  readonly presentElsewhere: ReadonlyArray<string>;
}

/**
 * Result-depth disclosure mode; the vocabulary lives in
 * `disclosure-mode.ts`. This is NOT the query-lane `expand` flag on
 * {@link SearchOptions}: that broadens the candidate query, this shapes how
 * much of each surfaced result is disclosed.
 */
export type { DisclosureMode };

/**
 * Layer-1 compact card (progressive disclosure). The token-cheap
 * projection of a ranked {@link BrainSearchResult}: identity, score,
 * the same explainable `reasons`, a bounded `snippet`, and a
 * `path:Lstart-Lend` line pointer (D2 grammar) — but never the full
 * chunk content. Drill to layer 2/3 via `expandHit({ chunkId })`.
 */
export interface SearchCard {
  readonly chunkId: number;
  readonly documentId: number;
  readonly path: string;
  readonly title: string | null;
  readonly score: number;
  readonly reasons: ReadonlyArray<string>;
  readonly snippet: string;
  /** `path:Lstart-Lend` (or single-line `path:Lstart`) line pointer. */
  readonly pointer: string;
  /** Cross-vault origin label, mirrored from the source result when set. */
  readonly origin?: string;
  /**
   * Locations of the exact duplicates folded into this row
   * (what-the-index-already-knew, task D), as `path:Lstart-Lend`
   * pointers in the same grammar as {@link SearchCard.pointer}.
   *
   * Pointers rather than the full {@link DuplicatePassageLocation}
   * records the ranked row carries: a folded passage is byte-identical to
   * the surviving one, so the caller never needs to expand a copy — it
   * needs to know where else the same bytes live, and a card exists to be
   * small.
   *
   * Present ONLY when at least one byte-identical passage was merged
   * away, so a corpus that holds no duplicate passages produces cards
   * byte-identical to pre-merge ones. Never empty when present.
   */
  readonly duplicatePointers?: ReadonlyArray<string>;
  /** Mirrored from {@link BrainSearchResult.headingPath}, on the same terms. */
  readonly headingPath?: string;
  /** Mirrored from {@link BrainSearchResult.dates}, on the same terms. */
  readonly dates?: HitDates;
}

export interface ExpandHitInput {
  readonly chunkId: number;
  /** Raw-chunk page size for layer 3 (default 10). */
  readonly rawLimit?: number;
  /** Opaque pagination cursor returned as `next_cursor` by a prior call. */
  readonly cursor?: string;
  /**
   * The heading path a hit gave ({@link SearchCard.headingPath}). The answer
   * then holds that section with its subsections instead of the note, and
   * only the chunks that hold some of it. A path the note does not have is
   * refused.
   */
  readonly section?: string;
  /**
   * Owner-scope isolation (context-integrity-gates, Unit A). `chunkId`
   * is a sequential integer, so an unchecked drill-down enumerates whole
   * note bodies. Under a scope, another owner's chunk is refused with
   * the SAME error an absent chunk produces - a distinguishable refusal
   * would confirm the chunk exists. Omitted / blank filters nothing.
   */
  readonly agentScope?: string;
  /**
   * How far this caller reached, minted by the transport
   * (`src/core/paths/transport-reach.ts`). Absent resolves to the
   * narrowest, on the same terms {@link SearchOptions.transportReach}
   * does.
   *
   * A chunk id is a sequential integer, so this surface is the enumerable
   * back door to every reserved page in the index. A page reserved
   * against remote reads is refused here with the SAME error an absent
   * chunk produces - the convention the owner-scope refusal above already
   * follows, for the same reason.
   */
  readonly transportReach?: TransportReach;
  /**
   * The caller's content-visibility scope, on the terms
   * {@link SearchOptions.visibility} has: absent reaches untagged pages
   * only. The search that handed out the card withheld a tagged page
   * outside this scope, so the drill-down withholds it too, refused like
   * an absent chunk.
   */
  readonly visibility?: ReadonlyArray<string>;
  /**
   * The caller's session/project scope, on the terms
   * {@link SearchOptions.scope} has: an absent axis filters nothing.
   */
  readonly scope?: SearchOptions["scope"];
}

/**
 * Layer-2 fuller note: the hit's whole document, reconstructed from the
 * store's chunk rows (no new index, no disk read), with the line span it
 * occupies and a `path:Lstart-Lend` pointer.
 */
export interface ExpandedNote {
  readonly documentId: number;
  readonly path: string;
  readonly title: string | null;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly pointer: string;
  readonly content: string;
}

/** Layer-3 raw chunk (the indexed transcript), one page entry. */
export interface ExpandedRawChunk {
  readonly chunkId: number;
  readonly chunkIndex: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly pointer: string;
  readonly content: string;
}

/**
 * `expandHit` result, mirroring `expandSessionRecall`: the fuller note
 * (layer 2) and a paginated slice of the document's raw chunks (layer 3),
 * with a `next_cursor` that is null once the transcript is exhausted.
 */
export interface ExpandHitResult {
  readonly chunkId: number;
  readonly note: ExpandedNote;
  readonly raw_content: ReadonlyArray<ExpandedRawChunk>;
  readonly next_cursor: string | null;
}

/** Active session-focus steering. Persisted/parsed by `session-focus.ts`. */
export interface SearchSessionFocus {
  readonly query: string | null;
  readonly pathPrefix: string | null;
  readonly expiresAt: number | null;
}

/** One bounded grid point in the self-tuning parameter space (`tuning.ts`). */
export interface TunedParameters {
  readonly poolMultiplier: number;
  readonly traversalDepth: number;
  readonly learnedWeights: boolean;
  readonly expansion: boolean;
}

export interface EvidenceRecord {
  readonly path: string;
  readonly documentId: number;
  readonly chunkId: number;
  /**
   * Read-time line-anchored citation for this chunk, formatted
   * `path:Lstart-Lend` (or `path:Lstart` for a single line) from the chunk's
   * 1-based `startLine`/`endLine`. Resolves by opening the file and slicing
   * the range with {@link extractLineRange}; the stored bytes are never
   * mutated, so the pointer stays valid across idempotent re-mining.
   */
  readonly linePointer: string;
  readonly matchedTerms: ReadonlyArray<string>;
  readonly missingTerms: ReadonlyArray<string>;
  readonly supportCoverage: number;
  readonly terminalState: boolean;
  readonly whyRetrieved: ReadonlyArray<string>;
  readonly droppedCandidateReasons: ReadonlyArray<string>;
}

/**
 * One per-token recall-union record (recall-trust-suite, Feature C): a
 * document fetched specifically because it covers a significant term
 * the ranked result set left uncovered. Union records live in the pack
 * only — the primary `results` contract stays untouched.
 */
export interface EvidenceUnionRecord {
  readonly term: string;
  readonly path: string;
  readonly documentId: number;
  readonly chunkId: number;
}

/**
 * Three grades and one non-grade. `unmeasurable` is what a query with no
 * IDF mass to weigh returns; it is not a worse `sparse`, it is the
 * absence of a measurement, and folding it into either end of the scale
 * is what let a query nothing could be said about read as a perfect one.
 */
export type CompletenessVerdict = "complete" | "partial" | "sparse" | "unmeasurable";

/**
 * Search-completeness guard (Feature E): a deterministic verdict over
 * how well the returned results cover the query, plus the
 * false-absence guard — uncovered terms the corpus DOES contain. A
 * summarizer seeing a term in `uncoveredButPresentInCorpus` cannot
 * honestly claim the vault has nothing on it.
 */
export interface CompletenessReport {
  readonly verdict: CompletenessVerdict;
  /** `null` exactly when `verdict` is `unmeasurable`. */
  readonly idfWeightedCoverage: number | null;
  readonly coveredTerms: ReadonlyArray<string>;
  readonly uncoveredTerms: ReadonlyArray<string>;
  readonly uncoveredButPresentInCorpus: ReadonlyArray<string>;
}

export interface EvidencePack {
  readonly significantTerms: ReadonlyArray<string>;
  readonly matchedTerms: ReadonlyArray<string>;
  readonly missingTerms: ReadonlyArray<string>;
  readonly supportCoverage: number;
  readonly records: ReadonlyArray<EvidenceRecord>;
  readonly droppedCandidates: ReadonlyArray<{
    readonly path: string;
    readonly reason: string;
  }>;
  readonly abstention: string | null;
  /**
   * IDF-weighted support coverage (Feature C): the share of the query's
   * IDF mass the covered terms carry. Absent when the search ran without
   * coverage verification; `null` when it ran WITH verification and the
   * query had no IDF mass to weigh. Two different facts, kept apart on
   * the wire too: no key at all, versus an explicit null.
   */
  readonly idfWeightedCoverage?: number | null;
  /** Rare (high-signal) significant terms per the corpus statistics. */
  readonly rareTerms?: ReadonlyArray<string>;
  /** Rare terms no returned record covers — the abstention trigger. */
  readonly uncoveredRareTerms?: ReadonlyArray<string>;
  /** Per-token recall union for uncovered significant terms. */
  readonly unionRecords?: ReadonlyArray<EvidenceUnionRecord>;
  /**
   * Search-completeness guard (Feature E): verdict + false-absence
   * report from the same coverage engine. Present only when the search
   * ran with coverage verification.
   */
  readonly completeness?: CompletenessReport;
}

/**
 * Per-call lane timing (recall-lane-latency): when the embed round trip
 * ran relative to the keyword lanes, and how much of it they hid - the
 * intersection of the embed's dispatch-to-resolution interval with the
 * keyword interval, `max(0, min(embedEnd, keywordEnd) -
 * max(embedStart, keywordStart))`, zero whenever no embed interval was
 * stamped.
 *
 * This record rides a per-call sink and NEVER lands on
 * {@link SearchOutcome}: the query cache persists whole outcomes, so an
 * outcome field would freeze one call's timings into every cached row
 * served afterwards. Absent embed stamps mean the embed never ran.
 */
export interface SearchLaneTiming {
  /**
   * Absolute `Date.now()` stamp of the query embed's start - the moment
   * the provider put the request on the wire, as reported through the
   * provider's dispatch callback. A provider that does not report
   * dispatches falls back to the instant the phase called into it, so
   * its interval stays the whole awaited call. Absent when the embed
   * never ran.
   */
  readonly embedStartMs?: number;
  /**
   * Absolute `Date.now()` stamp of the query embed's RESOLUTION: when
   * the phase's continuation around the provider promise ran, i.e. the
   * answer (or the failure) came back - never a claim about any wire
   * event past that return. Absent when the embed never ran.
   */
  readonly embedEndMs?: number;
  /** Absolute `Date.now()` stamp taken when the keyword lanes started. */
  readonly keywordStartMs: number;
  /** Absolute `Date.now()` stamp taken when the keyword lanes and the weights resolution completed. */
  readonly keywordEndMs: number;
  /**
   * The overlapped milliseconds, an integer >= 0; 0 when no embed
   * interval was stamped. This key answers HOW MUCH of the keyword
   * interval the embed's dispatch-to-resolution hid, and it is reported
   * whenever both embed stamps exist - the interval was measured, even
   * if the lane's hits were discarded afterwards.
   */
  readonly overlappedMs: number;
  /**
   * Whether the semantic lane delivered a result to the join. An embed
   * that never ran or failed before the join reports false; an embed the
   * deadline's post-join void then discarded can still report true - the
   * sink is read at the join, and the void past it is the deadline's,
   * not this flag's.
   *
   * This key answers a different question than `overlappedMs` - whether
   * the lane's hits joined the answer, not whether embed time was
   * measured - so the two can legitimately disagree: a deadline fallback
   * that wins after the embed ran reports measured overlap alongside
   * `attempted: false`. Consumers pick per question; the bench reports
   * `overlapped_ms` only for questions that attempted, `--explain`
   * prints both as measured.
   */
  readonly attempted: boolean;
}

/**
 * What the configuration of the started reindex child is resolved from:
 * the vault and the configuration path it is started with
 * (`o2b search reindex --vault <vault> --config <config>`), and the
 * host inputs the search config carries.
 */
export interface ReindexChildConfigRequest {
  readonly vault: string;
  readonly configPath: string;
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
}

/**
 * The reindex-start input: what a search that finds no index needs to
 * hand the first build to the detached background rebuild a session
 * start would start. Host or entry code supplies it; each member loads
 * the module that implements it when it is first called, so a search
 * that never reaches the background build loads none of them.
 */
export interface ReindexStartInput {
  /**
   * Start the detached `o2b search reindex` child for `vault` with
   * `configPath`, building `dbPath`: the same writer-lock probe and the
   * same `self_heal_reindex` rows as a session start. Probe failures are
   * pushed onto `errors`; a spawn that fails throws.
   */
  readonly startReindex: (
    vault: string,
    configPath: string,
    dbPath: string,
    errors: string[],
  ) => Promise<void>;
  /** The configuration path the child reads when the search config names none. */
  readonly defaultConfigPath: () => Promise<string>;
  /** The search configuration the started child resolves for a vault and a configuration path. */
  readonly resolveChildConfig: (
    request: ReindexChildConfigRequest,
  ) => Promise<ResolvedSearchConfig>;
  /**
   * Start the detached, low-priority incremental index run for a stale
   * index (`o2b search index ...`); receives the application arguments
   * without the command prefix. Host code loads its launch module lazily.
   */
  readonly spawnFreshen: (args: string[]) => Promise<void>;
}

export interface SearchOptions {
  readonly query: string;
  readonly limit?: number;
  readonly semantic?: boolean | null;
  readonly keywordOnly?: boolean;
  readonly pathPrefix?: string;
  readonly keywordWeight?: number;
  readonly semanticWeight?: number;
  /**
   * Caller-selectable FTS match breadth (t_c5326ece). `all` (default)
   * keeps the implicit AND the keyword lane always ran; `any` OR-joins the
   * cleaned query tokens, so a document matching any one term is a keyword
   * candidate. Absent = `all`, byte-identical to prior behaviour.
   */
  readonly matchMode?: FtsMatchMode;
  /**
   * Property filter map (v0.10.17). Each key maps to one or more
   * accepted scalar values. Within one key the match is OR; across
   * keys it is AND. The filter is applied as a post-rank phase
   * against the source frontmatter of each result. Absent map = no
   * filter (existing behaviour).
   *
   * The PROMOTED keys (`type`, `pinned`, `visibility`) are also
   * pushed into the lanes' SQL against their indexed storage
   * (recall-quality, C4), in the stored canonical form - those keys
   * answer AS INDEXED, while every other key (including `tags`, which
   * never pushes - the live filter reads the file) keeps the live-file
   * post-rank filter and additionally NARROWS the candidate pool against
   * the v14 `document_attributes` snapshot: a provable mismatch drops out
   * of the pool in SQL, and the live filter still judges every surfaced
   * row, because the bounded table can be silent about an over-bound
   * document. See `property-pushdown.ts` for the faithful-value
   * rules and `pool-filters.ts` for the split.
   */
  readonly properties?: ReadonlyMap<string, ReadonlyArray<string>>;
  /**
   * Chunk-kind filter (v14, recall-quality): `page` restricts candidates
   * to each document's chunk 0 (the frontmatter/head chunk), `section` to
   * everything after it. Pushed into the keyword lane's WHERE clause and
   * the semantic lane's post-KNN filter. Absent = no filter,
   * byte-identical to prior behaviour.
   */
  readonly kind?: "page" | "section";
  /**
   * Source filter (design D5): `notes` keeps only the user's notes, `brain`
   * only brain records (store records and pages of the legacy `Brain/`
   * tree), judged by the index's `documents.source` column. Applied as a
   * post-rank pool filter, so the pool overfetches when it is set. Absent =
   * both, byte-identical to prior behaviour.
   */
  readonly source?: SearchSource;
  /**
   * Graph-degree cardinality predicates (t_9bee8f0b). Each predicate
   * selects notes by backlink/outlink count (orphans `backlinks = 0`,
   * hubs `outlinks >= N`, etc.); predicates are ANDed and applied as a
   * post-rank phase backed by the link-graph degree index. Absent /
   * empty = no filter, byte-identical to prior behaviour.
   */
  readonly degreeFilters?: ReadonlyArray<DegreePredicate>;
  /**
   * Per-query MMR override (v0.13.0). Absent uses the resolved config
   * default; `1` disables diversification for this query.
   */
  readonly mmrLambda?: number;
  /**
   * Per-query link-graph traversal depth (v0.13.0). Absent uses the
   * resolved config default; `0` disables traversal for this query.
   */
  readonly maxHops?: number;
  /**
   * Per-query per-source-session pool cap override (t_bb6ce095). Absent
   * uses the resolved config default; `0` is the documented off value and
   * forces the cap off for this query. Validated like the config key: a
   * fractional, negative or non-finite override is refused by name
   * (INVALID_INPUT) before the pipeline runs. A value at or above the
   * pool width the query resolves cannot drop a row and behaves as off,
   * while still keying the query cache - crossing that boundary can
   * never serve a stale cached row.
   */
  readonly poolMaxPerSession?: number;
  /**
   * Requested content-visibility scope (v3 / typed graph semantics).
   * Pages with no `visibility:` frontmatter are always returned;
   * a page that declares visibility values is returned only when this
   * scope includes one of them. Absent/empty = default scope (reaches
   * untagged pages only). See src/core/paths/visibility.ts.
   *
   * This argument NARROWS and cannot lift: a scope naming
   * {@link REMOTE_DENY_VISIBILITY_TOKEN} does not make a page reserved
   * against remote reads readable at {@link TRANSPORT_REACH.remote}. See
   * {@link SearchOptions.transportReach}.
   */
  readonly visibility?: ReadonlyArray<string>;
  /**
   * How far the caller of this search had to reach to get here, minted by
   * the transport that accepted the request
   * (`src/core/paths/transport-reach.ts`).
   *
   * Absent resolves to {@link TRANSPORT_REACH.remote}, the narrowest: a
   * search whose caller nobody established anything about is not a search
   * that proved local access. An internal lane that must see the whole
   * corpus passes {@link TRANSPORT_REACH.local} explicitly, and so does
   * the CLI, which runs in the operator's own shell. Recall feedback does
   * not: it re-runs the search under the reach of the caller who sent the
   * feedback.
   *
   * The semantic lane's query embed reads this too: a caller that is not
   * local, under a positive `embedding_cost_gate_usd`, on a model nobody
   * priced, is refused before the embed is sent
   * (`embeddings/query-embed.ts`).
   *
   * NOT to be confused with {@link SearchOptions.disclosure}, which is
   * the result-DEPTH mode; this one decides which pages exist for this
   * caller at all.
   */
  readonly transportReach?: TransportReach;
  /**
   * Requested agent-ownership scope (Unit 5). When set, a page that
   * declares an `owner:` frontmatter token is returned only if its owner
   * equals this scope; ownerless (shared) pages are always returned.
   * Absent/empty = no ownership filtering at all, so results are
   * byte-identical to today. See src/core/paths/agent-scope.ts.
   */
  readonly agentScope?: string;
  /**
   * Optional composite scope filter (t_37c05a34): session and project axes
   * layered on top of the owner axis (`agentScope`). When an axis is set, a
   * page that declares that axis is returned only if it matches; a page that
   * declares no value for the axis is shared and always returned. Absent /
   * empty ({}) applies no filtering, so results are byte-identical to today.
   * See src/core/scope-key.ts.
   */
  readonly scope?: { readonly session?: string; readonly project?: string };
  /**
   * Per-query override for the typed-edge relational arm (t_09b7ccea).
   * Absent uses the resolved config default (`relationalArmEnabled`). The
   * arm only engages in `rrf` fusion for a relationship-shaped query; off
   * (default) leaves RRF output byte-identical.
   */
  readonly relationalArm?: boolean;
  /** Optional parsed structured recall query document. Plain-string search ignores this. */
  readonly structuredQuery?: StructuredRecallQueryDocument;
  /**
   * Opt-in deterministic query expansion (link-recall-intelligence,
   * t_2fa95db1): when true and no `structuredQuery` was supplied, the
   * bare query is expanded into lex/vec/hyde lanes locally before
   * retrieval. Never silently active.
   */
  readonly expand?: boolean;
  /**
   * Result-depth disclosure (progressive 3-layer recall). `full`
   * (default) keeps the flat full-content result shape byte-identical;
   * `cards` returns compact {@link SearchCard}s on `SearchOutcome.cards`
   * and an empty `results`, so the caller pays for depth only by calling
   * `expandHit`. Distinct from the query-lane `expand` flag above.
   */
  readonly disclosure?: DisclosureMode;
  /**
   * Give each row and card the section of its match and its dates
   * ({@link BrainSearchResult.headingPath}, {@link BrainSearchResult.dates}).
   * The command line and `brain_search` set it; the hooks do not, and absent
   * leaves the outcome byte-identical.
   */
  readonly details?: boolean;
  /**
   * Optional named recall profile (Recall & Working-Memory Quality Suite,
   * t_98c39dd6): `fast | balanced | thorough` expand to a fixed knob tuple
   * applied through the same machinery as the self-tuning grid. An explicit
   * profile takes precedence over a persisted self-tuning grid point. Absent
   * leaves ranking on the existing config path, byte-for-byte. An unknown
   * name fails loud (`SearchError("INVALID_INPUT")`). See `profiles.ts`.
   */
  readonly profile?: string;
  /** Optional per-query or persisted session focus steering. Undefined means load persisted focus. */
  readonly sessionFocus?: SearchSessionFocus | null;
  /**
   * Session id for scoped focus resolution (Agent Surface Suite,
   * t_5b478e47). Applies only when `sessionFocus` is undefined: the
   * persisted focus lookup checks `search-focus/<scope>.json` first
   * and falls back to the global focus file.
   */
  readonly focusSession?: string;
  /** Opt-in verified evidence pack diagnostics. Omitted preserves the legacy search outcome shape. */
  readonly evidencePack?: boolean;
  /**
   * Opt-in iterative recall loop (recall-quality wave). When true AND the
   * operator's `iterativeRecallEnabled` knob is on, gap-driven rounds run
   * after the (single) second pass, bounded by the round cap and the
   * composite deadline. Absent or false leaves the pipeline byte-identical;
   * with the knob off the flag is inert rather than an error - the knob is
   * the operator's master switch, the flag the caller's per-query one.
   */
  readonly iterative?: boolean;
  /**
   * The round token a plan-phase response minted, submitted on the
   * commit call of the iterative round-trip (recall-quality wave).
   * Present only with `iterative: true`; a token without the flag, or a
   * token without its payload, is a named refusal rather than a
   * silently ignored argument.
   */
  readonly iterativeToken?: string;
  /**
   * The caller-executed decider payload ({@link ./decider-step.ts}
   * shape: selected evidence ids plus follow-up sub-queries), submitted
   * beside {@link SearchOptions.iterativeToken} on the commit call. The
   * commit validates it - shape, registered semantic rules, token single
   * use, evidence in the round's pool - before any pull runs.
   */
  readonly iterativePayload?: unknown;
  /**
   * Access recording (Time-Aware Recall & Activation Suite). When true,
   * the surfaced result paths are recorded as one activation access
   * event AFTER ranking completes - the current query's own ranking is
   * never affected by its own recording, and cache hits never record.
   * Default false: the pure core stays read-only; CLI/MCP surfaces opt
   * in explicitly.
   */
  readonly recordAccess?: boolean;
  /**
   * History mode for relation polarity (recall-trust-suite). When true a
   * matched predecessor (`superseded_by` declarer) keeps its rank and no
   * successor is pulled in; informational reasons still land. Default
   * false: stale predecessors are demoted below their successor.
   */
  readonly includeSuperseded?: boolean;
  /**
   * Time-aware recall (recall-trust-suite). Accepts ISO dates and
   * datetimes, `today` / `yesterday` / `last week` / `last month`, and
   * `<n>h` / `<n>d` / `<n>w` shorthand — see `time-range.ts`. Filters
   * candidates by document mtime before ranking. Time-filtered queries
   * bypass the query cache (a relative range resolves to a different
   * absolute window every call).
   */
  readonly since?: string;
  readonly until?: string;
  /**
   * Inline trust metadata (Search & Recall Quality Suite). When true,
   * each surfaced result carries a computed-at-read-time `trust` object
   * (age in days, superseded, conflict) derived from the document mtime
   * and the surfaced typed relations. Off by default; absent leaves the
   * result shape byte-identical.
   */
  readonly trust?: boolean;
  /**
   * Relevance floor (Search & Recall Quality Suite). When > 0, results
   * whose final normalized score is below this value are dropped before
   * the diversity rerank, so a query with no sufficiently relevant memory
   * returns no match instead of weak noise. Absent / 0 disables the
   * filter and keeps results byte-identical. Applied against the clamped
   * [0, 1] final score, so it is meaningful in both linear and rrf
   * fusion.
   */
  readonly threshold?: number;
  /**
   * Relevance rerank (Search & Recall Quality Suite). When true, the
   * threshold-qualified candidates are re-ordered by core textual
   * relevance (keyword + semantic lanes) before the final slice - a
   * deeper-relevance second pass. Off by default; absent leaves ordering
   * unchanged.
   */
  readonly rerank?: boolean;
  /**
   * Self-tuning reinforce (Search & Recall Quality Suite). When present
   * (even empty), the persisted reinforce ledger lifts proven-useful
   * memories by a bounded boost before the top_k cut. A non-empty list is
   * also recorded to the ledger by the calling surface. Absent leaves
   * ranking byte-identical; surfaced-only frequency never boosts.
   */
  readonly reinforce?: ReadonlyArray<string>;
  /**
   * Self-healing index policy (Workspace Insight Suite). Default true:
   * a missing or schema-stale index is rebuilt once and the search
   * retried. `searchAcrossVaults` passes false for non-active origins
   * so a read-only external vault is NEVER written to - its missing
   * index surfaces as a per-origin warning instead.
   */
  readonly selfHeal?: boolean;
  /**
   * The reindex-start input a search that finds no index uses to start
   * the background build (see {@link ReindexStartInput}). Entry code
   * supplies it; {@link SearchRequestOptions} requires it whenever
   * `selfHeal` is not `false`.
   */
  readonly backgroundBuild?: ReindexStartInput;
  /**
   * Test seam for freshen-on-read: replaces the detached spawn of the
   * background index run a stale index starts. Production callers leave
   * it unset.
   */
  readonly freshenSpawn?: (argv: string[]) => void;
  /**
   * Per-call lane-timing sink (recall-lane-latency), in the
   * {@link SearchOptions.freshenSpawn} mold: invoked once at the
   * semantic-lane join with the embed and keyword intervals and their
   * overlap. Nothing timing-shaped reaches the outcome or the query
   * cache - surfaces that want the figure project it themselves
   * (`search --explain`, the bench). Omitted records nothing.
   */
  readonly laneTiming?: (timing: SearchLaneTiming) => void;
  /**
   * Skip rerank kind `decision-model` for this call. Set by the hook
   * surfaces (recall inject), whose time budget is shorter than a decision
   * request, until a hook-specific decision use exists. The skipped call
   * returns the heuristic order and is never written to the query cache.
   */
  readonly skipDecisionModelRerank?: boolean;
  /**
   * Leave the pinned notes out, of every project and the shared one of an
   * earlier version (change lighter-faster-context, design D14). Set by
   * every caller that searches without the user or the agent having asked
   * for a text: a note pinned in one project reaches a session of another
   * through no search but an explicit one.
   */
  readonly withoutPinnedNotes?: boolean;
}

/**
 * The options every search that may start the background build must
 * receive: the reindex-start input is required whenever `selfHeal` is
 * not `false`. A read-only search never starts that build.
 */
export type SearchRequestOptions = SearchOptions &
  (
    | { readonly selfHeal: false; readonly backgroundBuild?: ReindexStartInput }
    | { readonly selfHeal?: true; readonly backgroundBuild: ReindexStartInput }
  );

/** The options of a request whose background-build input is not read. */
export type SearchOptionsBase = Omit<SearchOptions, "backgroundBuild">;

/**
 * Why the iterative recall loop stopped; recorded per query on the
 * outcome's iterative marker (recall-quality wave). Lives on this leaf
 * beside the marker it projects into, for the same module-graph reason
 * as the knob bounds above.
 */
export type IterativeStopReason =
  | "coverage_complete"
  | "no_sub_query"
  | "no_progress"
  | "round_cap"
  | "marginal_value"
  | "deadline"
  | "decider_round";

/**
 * One executed gap-driven round: what it pulled, what it recovered,
 * what it cost. Deterministic-floor rounds carry the coverage-derived
 * terms; decider rounds carry their committed sub-queries instead.
 */
export interface IterativeRoundRecord {
  /** 1-based round number; 1 is the initial lanes, so rounds start at 2. */
  readonly round: number;
  readonly terms: ReadonlyArray<string>;
  readonly groups: number;
  readonly added: number;
  readonly elapsedMs: number;
  /** Who authored the sub-queries: the deterministic floor, or the decider. */
  readonly author: "deterministic" | "decider";
  /** The decider-authored sub-queries, present on decider rounds only. */
  readonly subQueries?: ReadonlyArray<string>;
}

/**
 * The iterative recall round-trip's phase marker (recall-quality wave),
 * present on an outcome ONLY under the opt-in mode - the plan phase that
 * pauses for the caller's decider step, or a call whose loop ran at
 * least one gap-driven round. A call that never enters the mode, and a
 * mode-on call the loop finalized within zero rounds, carry no marker at
 * all, so the serialized outcome is byte-identical whenever the mode did
 * nothing.
 */
export type SearchOutcomeIterative = SearchOutcomeIterativePlan | SearchOutcomeIterativeFinal;

/** The plan phase: measurable gaps survived the deterministic budget. */
export interface SearchOutcomeIterativePlan {
  readonly phase: "needs-llm-step";
  /** The round a committed payload will run. */
  readonly round: number;
  /** The opaque single-use token the commit call must echo. */
  readonly token: string;
  /** The needs-llm-step envelope describing what to answer. */
  readonly llmStep: NeedsLlmStep;
  /** The candidate chunk ids the decider selects evidence from. */
  readonly poolIds: ReadonlyArray<number>;
  /** The uncovered rare terms the committed sub-queries aim at. */
  readonly gaps: ReadonlyArray<string>;
  /** Every gap-driven round the loop already ran. */
  readonly rounds: ReadonlyArray<IterativeRoundRecord>;
  /** Why the deterministic budget stopped while gaps remain. */
  readonly stopReason: IterativeStopReason;
}

/** A call whose loop ran: the committed round-trip leg, or a plain final. */
export interface SearchOutcomeIterativeFinal {
  readonly phase: "final";
  /** Every gap-driven round the loop ran, in execution order. */
  readonly rounds: ReadonlyArray<IterativeRoundRecord>;
  /** Why the loop stopped. */
  readonly stopReason: IterativeStopReason;
  /**
   * The pool-validated evidence ids the caller's committed decider
   * payload pinned as core evidence, present on the committed leg only.
   * The final window gives them a deterministic preference (a committed
   * id that would rank outside the `limit` still lands in the results),
   * so the decider's selection reaches the answer instead of being
   * validated and discarded.
   */
  readonly evidenceIds?: ReadonlyArray<number>;
}

/** A page named by {@link SearchOutcome.beforeWindow}. */
export interface EarlierNote {
  readonly path: string;
  readonly title: string | null;
  /** A date of the page as {@link HitDates} gives it, and what states it. */
  readonly date: string;
  readonly source: string;
  /** The vault of the page, in a search over several. */
  readonly origin?: string;
}

export interface SearchOutcome {
  readonly results: ReadonlyArray<BrainSearchResult>;
  readonly warnings: ReadonlyArray<string>;
  /**
   * Size of the ranked candidate pool the `limit` window was sliced out
   * of (what-the-index-already-knew, task F) - NOT the number of returned
   * rows, which is `results.length` (or `cards.length`). It answers the
   * one question the row count cannot: how many candidates were ranked
   * and then dropped. Always >= the returned row count, since those rows
   * are the pool's prefix; equal to it only when the pool fit inside the
   * limit. Zero when nothing matched.
   *
   * It is the pool retrieval actually ranked, not a corpus COUNT: the
   * lanes fetch a widened but bounded candidate set, so on a large vault
   * this is a lower bound on the number of matching chunks, never an
   * over-count.
   *
   * The pool is the post-rank set, so gate-excluded candidates are not
   * counted here - they are reported, with their reasons, on
   * {@link SearchOutcome.retrievalDecisionTrace}.
   */
  readonly total: number;
  /**
   * Absolute match quality of this retrieval: the share of the query's
   * IDF mass that the returned material actually covers, in `[0,1]`
   * (`buildCoverageReport`, `search/coverage.ts`).
   *
   * `null` when there was no IDF mass to take a share of - a query with
   * no word characters, or an empty corpus. Not a number, and in
   * particular not `1`: an unmeasurable query is not a complete
   * retrieval, and the nullable type is what forces each threshold to say
   * which it is treating it as.
   *
   * This is the ONLY number on the outcome that a confidence threshold
   * may be compared against. `BrainSearchResult.score` cannot be: the
   * keyword lane is min-max normalised within the candidate set
   * (`normalizeBm25`), so whenever that lane is non-empty the top row's
   * score sits at or above the configured `keywordWeight` whatever it
   * matched, and the bottom row's at zero whatever IT matched. A constant
   * compared against that measures which rows survived the filter stack,
   * not how well anything matched - which is exactly what four separate
   * thresholds in this product used to do.
   *
   * ## What "absolute" does and does not claim
   *
   * Absolute in the sense that separates it from a score: it is a share
   * of a fixed quantity - the query's own IDF mass, computed from corpus
   * document frequencies - so it does not depend on rank position, on
   * lane magnitudes, on the fusion mode, or on how the pool's best and
   * worst rows happened to compare. Two different retrievals for one
   * query are comparable numbers.
   *
   * It is NOT independent of which rows this outcome carries, and an
   * earlier draft of this docblock claimed it was. It is computed over
   * `finalResults` - the limit-sliced, filter-survived window - so the
   * same query at `limit: 1` and at `limit: 20` can report different
   * coverage, and a row an owner or visibility filter removed takes its
   * terms' IDF mass out of the numerator with it. It measures how much of
   * the query the DELIVERED material covers, which is the question every
   * consumer of it is actually asking; it is not a statement about the
   * corpus. `tests/core/search/coverage-window-dependence.test.ts` pins
   * that dependence so the stronger claim cannot regrow.
   */
  readonly idfWeightedCoverage: number | null;
  /**
   * Layer-1 compact cards (progressive disclosure). Present only when the
   * caller set `disclosure: "cards"`; in that mode `results` is empty and
   * the cards carry the surfaced rows. Absent on the default `full` path,
   * keeping the legacy outcome shape byte-identical.
   */
  readonly cards?: ReadonlyArray<SearchCard>;
  readonly evidencePack?: EvidencePack;
  /**
   * Self-correcting two-pass recall (Time-Aware Recall & Activation
   * Suite, t_ef92dfdc; coverage-driven targeted retry, t_8eb5ca32).
   * Present only when a single follow-up retry fired in evidence-pack
   * mode. `kind` distinguishes the two triggers, which are mutually
   * exclusive (at most one retry per query):
   *   - `"broadened"`: a ZERO-candidate first pass ran one broadened
   *     OR retry over all significant terms.
   *   - `"targeted"`: a non-empty first pass left rare query terms
   *     uncovered (partial coverage below the completeness threshold)
   *     and ran one retry aimed at exactly those uncovered rare terms,
   *     listed in `targetedTerms`.
   */
  readonly secondPass?: {
    readonly triggered: true;
    readonly kind: "broadened" | "targeted";
    readonly reason: string;
    /** Candidate hits the retry pass contributed to the pool. */
    readonly added: number;
    /** The uncovered rare terms re-queried by a `"targeted"` retry. */
    readonly targetedTerms?: ReadonlyArray<string>;
  };
  /**
   * Iterative recall round-trip marker (recall-quality wave). Present
   * only in the opt-in mode: the plan phase when the loop paused with
   * measurable gaps, the final marker on a call whose loop ran - the
   * committed round-trip leg, or a plain finalize (see
   * {@link SearchOutcomeIterativeFinal}). Absent - never null - otherwise,
   * keeping the outcome byte-identical whenever the mode did nothing.
   */
  readonly iterative?: SearchOutcomeIterative;
  /**
   * What a search with a start date found that is dated before it: the
   * newest three pages that name no end before the start. They are no
   * results and change none. Absent when there is none.
   */
  readonly beforeWindow?: ReadonlyArray<EarlierNote>;
  /**
   * Normalized-confidence chain-stop (t_23c1b929). Present only when
   * `searchAcrossVaults` ran with `chainStopEnabled` and a completed origin's
   * top normalized score reached the threshold, so the remaining origins were
   * skipped. `stoppedAfter` is the origin label that cleared the threshold;
   * `skipped` lists the origin labels that were not searched. Absent whenever
   * the chain-stop is off or never triggered, keeping the outcome shape
   * byte-identical to single-vault search.
   */
  readonly chainStop?: {
    readonly triggered: true;
    readonly stoppedAfter: string;
    readonly skipped: ReadonlyArray<string>;
  };
  /**
   * Per-pack retrieval trust receipts (t_5f61130a). Present only when the
   * retrieval trust gate ran (`recall.retrievalTrustGateEnabled`); absent
   * on the default path so the outcome shape stays byte-identical. Both
   * are compact-reference receipts (counts, reasons, id/path refs) - they
   * never duplicate result bodies. `retrievalDecisionTrace` records what
   * the gate excluded and why; `memoryTrustAssessment` summarizes the
   * pack's trust posture. Their concrete shapes live in
   * src/core/rules/trust/retrieval-receipts.ts.
   */
  readonly retrievalDecisionTrace?: ReturnType<RulesRetrievalGroup["buildRetrievalDecisionTrace"]>;
  readonly memoryTrustAssessment?: ReturnType<RulesRetrievalGroup["buildMemoryTrustAssessment"]>;
  /**
   * Summary-search router verdict (t_7b96f242). Present only when the query
   * was structurally routed to the summary surface (`"summary"`); absent on
   * the generic-surface path, keeping the default outcome shape
   * byte-identical. Advisory: it names the surface the query is shaped for
   * (see {@link QuerySurface}) and never alters ranking.
   */
  readonly surface?: QuerySurface;
  /**
   * Why this retrieval narrowed, and why it is empty when it is
   * (evidence-at-the-boundary, C2). Present only when a lane degraded or
   * no row came back: a healthy non-empty answer carries no trail, so its
   * serialized shape is byte-identical to the pre-change one.
   *
   * Machine-readable by construction - closed codes plus identifiers and
   * integers - and the only place the pipeline's degradation signals are
   * stated as anything other than free-form English on
   * {@link SearchOutcome.warnings}.
   */
  readonly retrievalTrail?: RetrievalTrail;
  /**
   * Extra answers of a decision-model rerank (issue #213, Part 8). Present
   * only when rerank kind `decision-model` ran, the `answerable` use is
   * not `off` and a valid answer arrived; absent when off, for any other
   * kind and on a degraded request, so the default shape is unchanged.
   */
  readonly decisionModel?: { readonly answerable: DecisionAnswerableSignal };
}

/**
 * The closed set of embedding backends `makeProvider` can build.
 *
 * Named rather than written inline because a second reader now has to
 * exhaust it: the oversize-chunk census asks which backend prepends an
 * instruction prefix to the text it sends, and that question has to fail
 * to COMPILE when a backend is added rather than silently answer "none".
 */
export type EmbeddingProviderName = "openai-compat" | "disabled" | "local" | "zeroentropy";

export interface ResolvedEmbeddingConfig {
  readonly enabled: boolean;
  readonly provider: EmbeddingProviderName;
  readonly baseUrl: string | null;
  readonly model: string | null;
  readonly apiKey: string | null;
  /**
   * Ordered API-key failover list (multi-key fallback). When present and
   * non-empty, the provider starts on the first key and, on an auth error
   * (HTTP 401/403), fails over to the next, pinning the first that works.
   * Absent/empty means single-key behaviour over `apiKey` (byte-identical).
   */
  readonly apiKeys?: ReadonlyArray<string>;
  /**
   * Operator opt-out that lets {@link baseUrl} be plain `http://` on a
   * non-loopback host (`embedding_allow_insecure_http`). Present only when
   * true, and only when the base URL itself came from the operator's
   * config or environment - a URL from the in-vault provider registry
   * never inherits it.
   */
  readonly allowInsecureHttp?: boolean;
  readonly dimension: number | null;
  readonly timeoutMs: number;
  readonly concurrency: number;
  readonly batchSize: number;
  /**
   * Per-request token budget for one embedding batch
   * (provenance-at-the-boundary E1). When set, a batch closes on whichever
   * cap fills first - {@link batchSize} items or this many estimated tokens
   * - so a run of long chunks cannot assemble a request that exceeds the
   * provider's per-request token ceiling. The estimate is `estimateTokens`
   * from `embeddings/signature.ts`, the same estimator the indexer's cost
   * gate uses, applied to the text as it will be sent (instruction prefix
   * included). Optional: when the `embedding_batch_tokens` key is absent the
   * field is absent too and batching is byte-identical to the fixed
   * `batchSize` stride. A single text whose own estimate exceeds the budget
   * is sent alone rather than dropped or split.
   */
  readonly batchTokens?: number;
  /**
   * The operator's declared input window of the configured model, in the
   * model's own tokens (`embedding_input_window_tokens`). Absent when the
   * key is absent, which leaves the curated preset window (or no window at
   * all) in charge; read it through `effectiveInputWindowTokens` in
   * `embeddings/presets.ts`, never directly. No default: a window nobody
   * declared is unknown, and an unknown window cuts nothing.
   */
  readonly inputWindowTokens?: number;
  /**
   * Per-batch transient-retry budget (attempts, not extra retries) for
   * 429 / 5xx / network errors. Default 6, raised from the former hardcoded
   * 3 so an agent reindexing against a strict-RPM embedding account does not
   * exhaust the budget and silently drop chunks. Configurable via
   * `embedding_max_retries` / `OPEN_SECOND_BRAIN_EMBEDDING_MAX_RETRIES`.
   * Multi-key auth failover (`apiKeys`) is independent of this count.
   */
  readonly maxRetries: number;
  /**
   * Spend ceiling in USD for a single embedding run (Embedding Provider
   * Suite). 0 (default) disables the gate. When positive, an embedding
   * run whose estimated cost exceeds this is refused unless forced.
   */
  readonly costGateUsd: number;
  /**
   * The operator's declared price for one named model (Honest Embedding
   * Spend), from `embedding_price_model` + `embedding_price_usd_per_mtok`.
   * Absent when neither key is set. Price is never part of the embedding
   * identity, so declaring or editing it never triggers a reindex.
   */
  readonly priceOverride?: EmbeddingPriceOverride;
  /**
   * Active instruction prefix for a search query
   * (memory-write-path-integrity B2). Resolved from the preset default and
   * the `embedding_prefix_query` config/env override; an empty string means
   * no prefix (byte-identical to pre-feature behaviour). Optional so every
   * existing config literal stays valid; the openai-compat provider treats
   * an absent value as empty.
   */
  readonly queryPrefix?: string;
  /** Active instruction prefix for an indexed passage; see {@link queryPrefix}. */
  readonly passagePrefix?: string;
  /**
   * Extra request-body fields for an OpenAI-compatible endpoint, from
   * `embedding_extra_body` / `OPEN_SECOND_BRAIN_EMBEDDING_EXTRA_BODY` (a
   * JSON object). Absent when the key is unset. Never carries a reserved
   * owned field, and never part of the embedding identity, so declaring or
   * editing it never triggers a reindex.
   */
  readonly extraBody?: Readonly<Record<string, unknown>>;
}

/**
 * Optional cross-encoder rerank stage (retrieval-precision-quality-loop,
 * card A). A learned final reader step that re-scores the top-K fused
 * candidates jointly against the query, appended after the heuristic
 * reranks. Off by default (`enabled: false`), in which case the stage is
 * a zero-cost no-op and result ordering is byte-identical to the
 * pre-feature baseline. When enabled, the endpoint (OpenAI-compatible
 * `/rerank`) is resolved fail-closed through
 * `resolveOpenAiCompatEndpoint`; on any endpoint error the stage degrades
 * to the heuristic ordering and never throws into the hot path.
 */
export interface ResolvedRerankConfig {
  readonly enabled: boolean;
  /**
   * Reranker backend (Retrieval & Ranking Quality, t_9f95ebb6).
   * "openai-compat" (default) resolves a remote `/rerank` endpoint;
   * "local" uses the bundled offline deterministic reranker, which needs
   * no base_url / model / key and never touches the network.
   * "decision-model" asks the optional decision model (one relevance
   * probability per candidate) through the core decision config; the
   * `search_rerank_base_url` / `_model` / `_env_key` keys are ignored.
   */
  readonly kind: "openai-compat" | "local" | "decision-model";
  /** OpenAI-compatible base URL (trailing slashes stripped) or null. */
  readonly baseUrl: string | null;
  readonly model: string | null;
  /** Env var NAME the API key is read from (never the key itself). */
  readonly envKey: string | null;
  /** API key resolved from `envKey` at config-resolution time, else null. */
  readonly apiKey: string | null;
  /**
   * `search_rerank_allow_insecure_http`: the plain-http opt-out for
   * {@link baseUrl}, with the same limits as the embedding one. Present
   * only when true.
   */
  readonly allowInsecureHttp?: boolean;
  /** How many top fused candidates to re-score. Must be >= 1. */
  readonly topK: number;
  /**
   * Relevance floor in the cross-encoder's score space. A reranked
   * candidate scoring below this is not promoted above candidates the
   * heuristic ranker placed higher; it sinks below the qualifying
   * candidates but is never dropped (result count is preserved). Default
   * 0 promotes every candidate a non-negative-scoring endpoint returns.
   */
  readonly minScore: number;
  /**
   * Relational rerank pin (t_d9f863e9), resolved from
   * `search_relational_rerank_pin`. Off by default: when true, rerank may
   * PROMOTE relational-origin candidates but never SINK them below their
   * pre-rerank heuristic order - a protect rule at the cross-encoder
   * hand-off, not a second floor beside {@link minScore}, which still
   * applies unchanged. Absent (configs written before the knob construct
   * this shape literally) reads as false.
   */
  readonly relationalRerankPin?: boolean;
  /**
   * The resolved decision-model config. Present only when `kind` is
   * "decision-model"; `enabled` is false unless that config is active and
   * its `rerank` use is not `off`.
   */
  readonly decisionModel?: ResolvedDecisionModelConfig;
}

/**
 * Recall-quality tunables (v0.13.0). Each layer is bounded and
 * deterministic; the defaults enable the layer while leaving a clear
 * off switch (`mmrLambda = 1`, `maxHops = 0`). A vault that never opts
 * out ranks by the documented defaults.
 */
export interface ResolvedRecallConfig {
  /** MMR relevance-vs-diversity tradeoff in [0, 1]; 1 disables MMR. */
  readonly mmrLambda: number;
  /** Link-graph traversal hop depth during recall; 0 disables. */
  readonly maxHops: number;
  /** Per-hop score multiplier in (0, 1]. */
  readonly hopDecay: number;
  /** Cap on outbound links followed per node. */
  readonly maxExpansionPerHit: number;
  /**
   * Weibull recency decay curve (v0.20.0). `recencyShape` is the Weibull
   * shape k (> 0); `recencyScale` is the characteristic lifetime in days
   * (> 0); `recencyAmplitude` is the maximum boost at age 0, in [0, 1].
   * Amplitude 0 disables the recency layer. See `recency.ts`.
   */
  readonly recencyShape: number;
  readonly recencyScale: number;
  readonly recencyAmplitude: number;
  /**
   * Query-intent classification (v0.20.0). When true (default) the query
   * plan's weight profile re-weights ranking per detected intent; when
   * false the neutral profile is used and ranking is bit-identical to
   * pre-intent behaviour.
   */
  readonly intentEnabled: boolean;
  /**
   * Synonym / query expansion (v0.20.0). Off by default: expansion
   * broadens the candidate set via local co-occurrence, so it changes
   * results and is opt-in. `synonymMaxTerms` caps how many expansion
   * terms are OR'd onto the query. Always suppressed for exact-intent
   * (quoted/wildcard) queries. See `synonyms.ts`.
   */
  readonly synonymEnabled: boolean;
  readonly synonymMaxTerms: number;
  /**
   * Persistent query cache (v0.20.0). Off by default: when enabled,
   * `search()` serves a previously computed result for an identical
   * request as long as the corpus generation is unchanged and the row is
   * within `cacheTtlSeconds`. A cache hit is the result that was
   * computed and stored; generation changes (embedding change or content
   * reindex) and TTL expiry invalidate it.
   */
  readonly cacheEnabled: boolean;
  readonly cacheTtlSeconds: number;
  /**
   * Relation-aware recall polarity (recall-trust-suite). When true
   * (default) typed relation edges affect ranking: `superseded_by`
   * demotes the matched predecessor and boosts/pulls in the successor,
   * `contradicts` adds warning reasons, positive relations grant a small
   * bounded boost. Vaults without typed relations rank bit-identically
   * either way; this switch exists as the explicit kill switch.
   */
  readonly relationPolarityEnabled: boolean;
  /**
   * Typed-edge relational retrieval arm (t_09b7ccea). Off by default. When
   * true AND fusion is in `rrf` mode AND the query is relationship-shaped
   * (a wikilink seed plus an edge-type token from the schema vocabulary),
   * a bounded depth-2 typed-edge fan-out joins RRF as a fourth arm. Off, or
   * in linear fusion, or for a non-relational query, ranking is
   * byte-identical.
   */
  readonly relationalArmEnabled: boolean;
  /**
   * Retrieval trust gate (t_5f61130a, kernel 1). Off by default: when
   * true, a deterministic rank-adjustment sink runs between ranking and
   * result emission and the trust gate zero-ranks (excludes) quarantined
   * material classified structurally from the self-approval guardrail
   * state, untrusted-source provenance, and entity-contamination markers.
   * Excluded items are counted with reasons into the
   * retrieval_decision_trace receipt; every pack also carries a
   * memory_trust_assessment receipt. Flag off keeps ranking and the
   * outcome shape byte-identical.
   */
  readonly retrievalTrustGateEnabled: boolean;
  /**
   * The retrieval trust gate's resolved mode (session-mining-economy,
   * t_05a0eaa4): `off` (the gate does not run - ranking and the outcome
   * shape stay byte-identical, so this value stays absent from the
   * resolved config like every other opt-in recall field), `shadow`
   * (the classification runs, nothing is excluded, every would-be
   * refusal is recorded with its structural reasons into the receipts)
   * or `enforce` (today's excluding behavior, made explicit). Resolved
   * as the explicit `search_trust_gate_mode` key (env
   * OPEN_SECOND_BRAIN_SEARCH_TRUST_GATE_MODE), else the legacy
   * `search_trust_gate_enabled` boolean mapped true to enforce, else off.
   * The mode rides the query-cache key, and the explain envelope names
   * it under shadow.
   */
  readonly searchTrustGateMode?: SearchTrustGateMode;
  /**
   * Relation-only supersede fade (t_c4a9cef8), kernel 1's second
   * consumer. Off by default: when true, a candidate a surfaced
   * `superseded_by` relation marks superseded (the same source of truth
   * `attachTrustMetadata` uses) is faded by SUPERSEDE_FADE_MULTIPLIER on
   * both the semantic and pure-lexical paths. A pool with no such
   * relation ranks byte-identically, and the existing superseded-non-tip
   * tombstone drop is untouched.
   */
  readonly supersedeFadeEnabled: boolean;
  /**
   * Retrieval feedback loop (recall-trust-suite). Off by default: when
   * true, learned per-layer multipliers derived from explicit recall
   * feedback (`Brain/search/learned-weights.json`) compose with the
   * intent weight profile during ranking. Bounded, deterministic,
   * resettable — see `feedback.ts`.
   */
  readonly learnedWeightsEnabled: boolean;
  /**
   * Access-reinforced activation (Time-Aware Recall & Activation
   * Suite). On by default: recorded access events under
   * `Brain/search/activation/` feed a bounded, type-decayed activation
   * boost and co-access companion boost. A vault without recorded
   * events ranks bit-identically either way; this switch exists as the
   * explicit kill switch.
   */
  readonly activationEnabled: boolean;
  /**
   * Self-correcting two-pass recall (t_ef92dfdc; coverage-driven
   * targeted retry, t_8eb5ca32). On by default and the kill switch for
   * BOTH retry triggers in evidence-pack mode: a zero-candidate first
   * pass runs one broadened OR retry, and a non-empty first pass whose
   * IDF-weighted coverage falls below the completeness threshold with
   * rare terms still uncovered runs one targeted retry aimed at those
   * uncovered rare terms. At most one retry fires per query. Plain
   * (non-evidence-pack) searches never retry either way.
   */
  readonly twoPassEnabled: boolean;
  /**
   * Bounded iterative recall loop (recall-quality wave). Off by default.
   * When true, gap-proposal rounds may run past the single second pass:
   * each round re-measures pool coverage, emits up to k follow-up
   * sub-query groups (the generalized targeted-retry planner) and merges
   * the recovered candidates, until coverage completes, a round stops
   * paying (the extracted marginal-value stop), the round cap or the
   * composite deadline is reached, or a round recovers nothing. Off keeps
   * the pipeline byte-identical; the documented "at most one retry"
   * contract of `twoPassEnabled` is untouched - the loop owns the rounds
   * AFTER it.
   */
  readonly iterativeRecallEnabled?: boolean;
  /**
   * Round cap for the iterative recall loop: the number of gap-driven
   * rounds it may run per query, regardless of remaining coverage gaps.
   * Absent reads as {@link ITERATIVE_RECALL_MAX_ROUNDS_DEFAULT}.
   */
  readonly iterativeRecallMaxRounds?: number;
  /**
   * Keyword candidate-pool width as a multiple of the requested limit
   * (link-recall-intelligence, t_ae973491). Default 3 preserves the
   * historical `limit * 3` FTS pools; the self-tuner may select 4 or
   * 5. The semantic pool keeps its own `max(limit * 5, 50)` floor.
   */
  readonly poolMultiplier: number;
  /**
   * Opt-in self-tuning recall (t_ae973491). When true, `search()`
   * applies the bounded parameters persisted in
   * `Brain/search/tuning.json` (validated on read, fail-soft to the
   * configured defaults). Off by default - tuning never activates
   * silently.
   */
  readonly selfTuningEnabled: boolean;
  /**
   * Normalized-confidence chain-stop for cross-vault recall (t_23c1b929).
   * Off by default: when true, `searchAcrossVaults` stops querying further
   * origins as soon as a completed origin's top NORMALIZED [0,1] result
   * score reaches `chainStopScore`, recording the skipped origins. Gates on
   * the normalized result score, never the raw lane score, so a tiny-corpus
   * origin with a high raw score but a low normalized score never
   * short-circuits. Default-off keeps cross-vault results bit-identical.
   */
  readonly chainStopEnabled: boolean;
  /** Normalized-score threshold in [0, 1] that triggers the chain-stop. */
  readonly chainStopScore: number;
  /**
   * Trigram candidate prefilter (Retrieval & Ranking Quality, t_4a672b84).
   * Off by default: when true and a query qualifies (a term of at least 3
   * chars, in a script written with word spaces), the trigram FTS5 shadow contributes an additional
   * candidate source that broadens large-vault keyword recall with
   * substring / partial-token matches (a strict superset of substring
   * matches - it never drops a result). Disabled -> byte-identical.
   */
  readonly trigramPrefilterEnabled: boolean;
  /** Minimum corpus chunk count before the trigram prefilter engages. */
  readonly trigramPrefilterMinChunks: number;
  /**
   * Skip the trigram source when its candidate set exceeds this fraction
   * of the corpus (low selectivity - not worth widening the pool). [0, 1].
   */
  readonly trigramPrefilterMaxSelectivity: number;
  /**
   * Metadata-boost lexical-vote gate (t_d9f863e9), resolved from
   * `search_metadata_boost_gate`. Off by default: when true, a query whose
   * keyword lane returned no hits (no lexical vote) contributes exactly
   * zero from every additive metadata/structural boost layer, so a
   * vector-only answer is never floated by layers calibrated over a
   * lexical candidate set. Absent (configs written before the knob
   * construct this shape literally) reads as false.
   */
  readonly metadataBoostGateEnabled?: boolean;
  /**
   * Per-source-session pool cap (t_bb6ce095), resolved from
   * `search_pool_max_per_session`. The maximum rows ONE group may
   * contribute to the filtered candidate pool the caller's window is cut
   * from. A row's group is its source import session (`session_ref`,
   * else `session_id` frontmatter) or, when the note names neither, its
   * own path - all chunks of one note form one group, which is what
   * makes frontmatter-less bench session notes capable. The cap runs
   * after the caller's own filters, so only filter-passing rows consume
   * a quota, and it is removal-only: it never surfaces a row those
   * filters would withhold. 0 is off: the phase never runs and no
   * frontmatter reads are added, so results are byte-identical. A value
   * at or above the pool width the query resolves cannot drop a row and
   * is treated as off, while still folding into the search fingerprint -
   * crossing that boundary can never serve a stale cached row. Absent
   * (configs written before the knob construct this shape literally)
   * reads as 0.
   */
  readonly poolMaxPerSession?: number;
}

/** What freshen-on-read does; see `src/core/search/freshen.ts`. */
export interface ResolvedFreshenConfig {
  /** Seconds the index may age before a read refreshes it; 0 turns it off. */
  readonly intervalSeconds: number;
  /** Whether the background run also computes embeddings (paid). */
  readonly embeddings: boolean;
  /** The config file the background run must resolve, or null for the default. */
  readonly configPath: string | null;
}

/**
 * The operations a resolution of the search configuration takes from its
 * caller. The vault scope and the device id are required always, the
 * custody and decision members when `searchConfigNeeds` answers so for
 * the configuration: a caller loads their modules only then.
 */
export type SearchConfigOperations = {
  readonly resolveVaultScope: PolicyScopeGroup["resolveVaultScopeAt"];
  /** The device id of this machine, read without minting one. */
  readonly readDeviceId: (configPath?: string | null) => string | null;
} & Partial<
  Pick<typeof import("../brain/secrets/index.ts"), "resolveMergedValue" | "resolveNamedSecret">
> &
  Partial<DecisionModelGroupsOf<"config">>;

export interface ResolvedSearchConfig {
  readonly vault: string | null;
  /**
   * Owner protection handed to this resolution, carried so the search
   * pipeline's own re-resolutions (a linked vault's config, the
   * background-build child check) supply the same required input.
   */
  readonly ownerProtection: OwnerProtection;
  /** The operations handed to this resolution, carried likewise. */
  readonly searchOperations: SearchConfigOperations;
  /** Platform directories handed to this resolution, carried likewise. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The caller environment the resolution read, carried to its rerank stage. */
  readonly env: NodeJS.ProcessEnv;
  /** The named-secret resolve supplied beside the environment. */
  readonly resolveSecret: ResolveDecisionSecret;
  readonly dbPath: string;
  /**
   * The brain store this index catches up from before every read (design
   * D5), or null/absent when no store is in use: the index then holds the
   * vault's notes only, exactly as before the store existed.
   */
  readonly brainStore?: IndexedStore | null;
  /**
   * `true` when this resolution could not tell whether a store is in use
   * (the store root did not resolve, an identity file was unreadable, or
   * the partitions disagreed), as opposed to finding none. The indexer
   * then keeps the store records an index already holds instead of
   * purging them over what may be a passing failure.
   */
  readonly brainStoreUnknown?: boolean;
  /**
   * The config file this resolution read, or null when it consulted no
   * file (env-only). Carried so a per-phase re-read (the relational
   * arm's knobs) answers the caller's own config map, never a fresh
   * read of the default path this resolution may not have used.
   */
  readonly configPath?: string | null;
  /**
   * Vault-wide scope rules, both polarities. Resolved through
   * `src/core/vault-scope` from `<vault>/Brain/_brain.yaml` →
   * `vault.ignore_paths` and `vault.include_paths`; the exclude side
   * falls back to the shared built-in default set when the block is not
   * declared, and the include side is `null` when no allowlist is. The
   * legacy `search_ignore_paths` config key and the
   * `OPEN_SECOND_BRAIN_SEARCH_IGNORE` env variable were removed in
   * v0.10.9.
   */
  readonly scopeRules: VaultScopeRules;
  readonly chunkSize: number;
  readonly chunkOverlap: number;
  /**
   * Chunk floor (min tokens) — the heading-boundary flush threshold in
   * the markdown chunker (`minTokens`). Resolved from
   * `search_chunk_min_size` / `OPEN_SECOND_BRAIN_SEARCH_CHUNK_MIN_SIZE`.
   * Default 100 (the chunker's `DEFAULT_MIN_TOKENS`); kept stable so
   * vaults that don't set it hash identical chunks across Syncthing
   * peers. Must be ≥ 1 and ≤ `chunkSize`.
   */
  readonly chunkMinSize: number;
  readonly keywordWeight: number;
  readonly semanticWeight: number;
  /**
   * Rank-fusion mode (Embedding Provider Suite). `linear` (default) is
   * the weighted sum of normalised BM25 and cosine; `rrf` fuses the two
   * lanes by reciprocal rank. `linear` keeps ranking bit-identical to
   * pre-suite behaviour.
   */
  readonly fusionMode: "linear" | "rrf";
  /** Reciprocal Rank Fusion damping constant (only used when rrf). */
  readonly rrfK: number;
  readonly semantic: ResolvedEmbeddingConfig;
  readonly recall: ResolvedRecallConfig;
  /**
   * Optional cross-encoder rerank stage (retrieval-precision-quality-loop,
   * card A). Off by default; when off the reader tail is byte-identical to
   * the pre-feature baseline.
   */
  readonly rerank: ResolvedRerankConfig;
  /**
   * Grace window (ms) the `o2b search watch` shutdown waits for an
   * in-flight index pass to settle at a cooperative boundary before
   * exiting (Indexer Durability suite). `0` exits immediately after
   * signalling the abort, without awaiting. Default 5000.
   */
  readonly shutdownGraceMs: number;
  /**
   * Wall-clock budget (ms) over the whole composite hybrid path - embed ->
   * semanticTopK -> rerank -> second pass (t_bdc24171). Resolved from
   * `search_hybrid_deadline_ms` /
   * `OPEN_SECOND_BRAIN_SEARCH_HYBRID_DEADLINE`; the default is the sum of
   * the two named lane budgets (the 10s embedding timeout and the 5s
   * rerank timeout), so normal operations never reach it and the deadline
   * bounds exactly the phases with no budget of their own. On expiry the
   * search completes keyword-only and reports
   * `RETRIEVAL_DEGRADATION.hybridDeadlineExceeded`. `0` disables the
   * deadline. Optional so configs written before the knob (test fixtures
   * construct this shape literally) keep compiling; the default is applied
   * by `resolveSearchConfig`, so a config constructed WITHOUT the field
   * runs with no composite deadline - a hand-built config that names no
   * deadline opts out by omission.
   */
  readonly hybridDeadlineMs?: number;
  /**
   * When true, an interrupted full `reindexVault` rebuild resumes a
   * compatible `brain.sqlite.new` staging build instead of discarding
   * it. Opt-in; default false keeps the always-fresh rebuild. Resume is
   * gated on a signature marker, so a drifted staging DB is rebuilt.
   */
  readonly resumeReindex: boolean;
  /**
   * FTS5 tokenizer clause for the searchable `chunk_fts` table (Q1 of the
   * search config, t_618f7211), assembled from validated
   * `search_fts_diacritics` / `search_fts_stemmer` config keys. Absent
   * config yields the historical `unicode61 remove_diacritics 2`
   * byte-identically. Applied only when the index is (re)built, so a
   * change requires an explicit `o2b search reindex`; the trigram
   * shadow index is untouched by this clause.
   */
  readonly ftsTokenize: string;
  /**
   * Freshen-on-read (index-freshness): how old the index may get before a
   * read starts one background incremental run, and what that run does.
   * Absent on a hand-built config, which reads as off.
   */
  readonly freshen?: ResolvedFreshenConfig;
}
