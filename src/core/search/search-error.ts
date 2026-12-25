/**
 * The typed failure vocabulary of `src/core/search/*`: the error-code
 * union, the {@link SearchError} carrier, and the embedding-provider
 * error taxonomy.
 *
 * A LEAF by construction — it imports nothing from the search layer. The
 * parsers that raise (`time-range.ts`, `temporal-intent.ts`,
 * `property-filter.ts`) are themselves leaves that `types.ts` aggregates
 * from, so an error carrier living in the aggregate would make every
 * raising parser point back at it.
 */

export const SEARCH_ERROR_CODES = [
  "INDEX_MISSING",
  "INDEX_UNREADABLE",
  "SCHEMA_MISMATCH",
  "VEC_EXTENSION_UNAVAILABLE",
  "EMBEDDING_DISABLED",
  "EMBEDDING_KEY_MISSING",
  "EMBEDDING_PROVIDER_HTTP",
  "EMBEDDING_PROVIDER_TIMEOUT",
  "EMBEDDING_DIMENSION_MISMATCH",
  "EMBEDDING_INVALID_VECTOR",
  "EMBEDDING_COST_GATE",
  "EMBEDDING_COST_UNPRICED",
  "EMBEDDING_QUOTA_EXHAUSTED",
  "BELIEF_VECTORS_MISSING",
  "RERANK_PROVIDER_HTTP",
  "INDEX_LOCKED",
  "INDEX_SOURCE_UNREADABLE",
  "INVALID_INPUT",
] as const;
export type SearchErrorCode = (typeof SEARCH_ERROR_CODES)[number];

/**
 * Actionable operator-facing message for an exhausted embedding quota /
 * billing limit (Task C1/C2). Shared by the provider (thrown message), the
 * semantic-phase degrade warning, and the MCP error mapping so the single
 * remediation instruction stays consistent across every surface.
 */
export const EMBEDDING_QUOTA_MESSAGE =
  "embedding quota/billing exhausted: semantic search is degraded to keyword-only. " +
  "Check your embedding provider billing and quota, raise the limit or top up, then reindex.";

/**
 * Coarse outcome category for an embedding-provider error (Task C1). Drives
 * both the retry policy (`retriable`) and the degrade-warning wording.
 * `quota` and `auth` fail fast; `rate_limit` and `transient` retry.
 */
export type EmbeddingErrorCategory = "quota" | "rate_limit" | "auth" | "transient" | "fatal";

/** A path of the vault that could not be read, on an `INDEX_SOURCE_UNREADABLE`. */
export interface UnreadSource {
  /** Vault-relative path; `.` is the vault root. */
  readonly path: string;
  /** Notes the index holds at or below it. */
  readonly notes: number;
  /** What the system answered. */
  readonly message: string;
}

/**
 * Additive structured context for a {@link SearchError}: of a provider HTTP
 * response, of the failure underneath, of the paths behind a refusal. Every
 * field is optional so every existing two-argument call site stays valid.
 */
export interface SearchErrorOptions {
  /** Upstream HTTP status code. */
  readonly status?: number;
  /** Parsed `Retry-After` delay in milliseconds. */
  readonly retryAfterMs?: number;
  /**
   * The failure underneath this one, kept so it is not lost. A refusal that
   * answers a failure of its own repair carries that failure here: the
   * refusal says what to do, the cause says why the repair did not work.
   */
  readonly cause?: unknown;
  /**
   * The first of the paths that could not be read. Apart from the message,
   * because the message of a failed repair reaches tool answers and a record
   * in the vault: only the command line prints these.
   */
  readonly unread?: ReadonlyArray<UnreadSource>;
}

export class SearchError extends Error {
  readonly code: SearchErrorCode;
  /** Upstream HTTP status when this error originated from a provider response. */
  readonly status?: number;
  /** Parsed `Retry-After` delay in milliseconds when the provider supplied one. */
  readonly retryAfterMs?: number;
  /** The first of the paths that could not be read ({@link SearchErrorOptions.unread}). */
  readonly unread?: ReadonlyArray<UnreadSource>;
  constructor(code: SearchErrorCode, message: string, opts?: SearchErrorOptions) {
    super(message, opts?.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "SearchError";
    this.code = code;
    if (opts?.status !== undefined) this.status = opts.status;
    if (opts?.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs;
    if (opts?.unread !== undefined) this.unread = opts.unread;
  }
}

/**
 * Whether `e` is a provider request this build abandoned on its own clock.
 *
 * One predicate, because two providers raise the code and a third caller
 * (the `search check` pre-flight probe) has to tell a request that never
 * finished apart from an answer it did not like. Comparing `.code` is what
 * makes that distinction survive a message reword.
 */
export function isRequestTimeout(e: unknown): boolean {
  return e instanceof SearchError && e.code === "EMBEDDING_PROVIDER_TIMEOUT";
}
