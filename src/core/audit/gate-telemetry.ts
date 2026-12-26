/**
 * Recall-gate telemetry (Workspace Insight Suite, t_65036e02).
 *
 * Records every automatic-recall gate decision as a `gate_telemetry`
 * continuity record so the skip/retrieve behaviour becomes observable
 * and tunable. Privacy invariant: the RAW PROMPT is never stored -
 * continuity records sync with the vault, so only a SHA-256 prefix
 * (enough for duplicate analysis) and the prompt length land on disk.
 *
 * Default OFF: the `brain_recall_gate` handler emits only when the
 * `recall_gate_telemetry` config key is on, keeping the gate's
 * pure-diagnostic contract byte-identical otherwise. Reuses the
 * continuity-record kernel rather than inventing a new sink.
 *
 * The same handler's second observation lives here too: the typed
 * negative-recall verdict (silence-is-not-an-answer, U2), written as a
 * `negative_recall` record under the SAME opt-in. It is the same
 * surface's telemetry and shares the prompt-hashing invariant, so a
 * separate module would have duplicated both.
 */

import { createHash } from "node:crypto";

import { stripSignInSecrets } from "../redactor.ts";
import { appendContinuityRecord, listContinuityRecords } from "./continuity/store.ts";
import { CONTINUITY_TURN_ID_KEY, type ContinuityRecord } from "./continuity/types.ts";

/** The three answers a negative recall can honestly give. */
export const NEGATIVE_RECALL_STATE = Object.freeze({
  /** The searched index was admissible (module docblock) and held no match. */
  notFound: "not_found",
  /** No claim about the corpus could be made; `unknown_reason` says why. */
  unknown: "unknown",
  /**
   * Stored evidence attests non-occurrence and the caller claimed it;
   * never inferred from absence and never from evidence alone.
   */
  didNotHappen: "did_not_happen",
} as const);

/** Closed union over {@link NEGATIVE_RECALL_STATE}. */
export type NegativeRecallState =
  (typeof NEGATIVE_RECALL_STATE)[keyof typeof NEGATIVE_RECALL_STATE];

/** Membership list, ordered from weakest to strongest claim. */
export const NEGATIVE_RECALL_STATES: ReadonlyArray<NegativeRecallState> = Object.freeze([
  NEGATIVE_RECALL_STATE.notFound,
  NEGATIVE_RECALL_STATE.unknown,
  NEGATIVE_RECALL_STATE.didNotHappen,
]);

/** Narrow a string read back off disk or across a tool boundary. */
export function isNegativeRecallState(value: unknown): value is NegativeRecallState {
  return (
    typeof value === "string" && (NEGATIVE_RECALL_STATES as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Why no claim about the corpus could be made. Each member is a fact
 * about this vault's index, never a guess: none of them is a softer way
 * of saying `not_found`.
 */
export const NEGATIVE_RECALL_UNKNOWN_REASON = Object.freeze({
  /** There is no index, so nothing was searched and nothing can be attested. */
  indexAbsent: "index-absent",
  /**
   * The index exists but is not current: it carries embeddings that no
   * longer match their chunks, it has never recorded a completed run, or
   * the grounding evidence postdates the last run. A search over it may
   * simply not have seen the document.
   */
  indexStale: "index-stale",
  /**
   * The index does not cover every authorized note root; the uncovered
   * roots are named in {@link CoverageReceipt.unindexed_roots}. Part of
   * the corpus the operator authorized was never searched.
   */
  coverageDivergent: "coverage-divergent",
  /**
   * The index facts themselves could not be read, so not even the
   * absent/stale distinction could be drawn. Deliberately NOT
   * `index-absent` - an unreadable index is not a missing one.
   */
  coverageUnavailable: "coverage-unavailable",
  /**
   * The index recorded a completed run but stamped it with an instant no
   * calendar can read. Deliberately NOT `index-stale`: that reason means
   * the index is measurably behind, whereas this one means the
   * measurement is impossible, and every comparison this module makes
   * against the index instant is unsatisfiable while it holds.
   */
  indexInstantUnusable: "index-instant-unusable",
  /**
   * The index records an embedding model and holds fewer vectors than
   * chunks, so that model's run did not finish and part of the corpus is
   * reachable only by keyword while the rest is reachable both ways. No
   * negative over a half-converted index is well-founded.
   *
   * Deliberately NOT raised when no model was recorded at all: running
   * without embeddings is a supported configuration rather than an
   * unfinished job, and refusing it would leave such a vault permanently
   * unable to receive a `not_found`. The vector count and the signature
   * are in the receipt and in its digest either way, so the narrower
   * keyword-only negative is visible to whoever reads it.
   *
   * `staleEmbeddings` cannot report this case: a chunk with no embedding
   * row at all has no stored vector to be stale against.
   */
  embeddingsIncomplete: "embeddings-incomplete",
} as const);

/** Closed union over {@link NEGATIVE_RECALL_UNKNOWN_REASON}. */
export type NegativeRecallUnknownReason =
  (typeof NEGATIVE_RECALL_UNKNOWN_REASON)[keyof typeof NEGATIVE_RECALL_UNKNOWN_REASON];

/** Membership list for {@link NEGATIVE_RECALL_UNKNOWN_REASON}. */
export const NEGATIVE_RECALL_UNKNOWN_REASONS: ReadonlyArray<NegativeRecallUnknownReason> =
  Object.freeze([
    NEGATIVE_RECALL_UNKNOWN_REASON.indexAbsent,
    NEGATIVE_RECALL_UNKNOWN_REASON.indexStale,
    NEGATIVE_RECALL_UNKNOWN_REASON.coverageDivergent,
    NEGATIVE_RECALL_UNKNOWN_REASON.coverageUnavailable,
    NEGATIVE_RECALL_UNKNOWN_REASON.indexInstantUnusable,
    NEGATIVE_RECALL_UNKNOWN_REASON.embeddingsIncomplete,
  ]);

/** Narrow a string read back off disk or across a tool boundary. */
export function isNegativeRecallUnknownReason(
  value: unknown,
): value is NegativeRecallUnknownReason {
  return (
    typeof value === "string" &&
    (NEGATIVE_RECALL_UNKNOWN_REASONS as ReadonlyArray<string>).includes(value)
  );
}

/** A digest-bound attestation of the corpus a negative was drawn from. */
export interface CoverageReceipt {
  /** SHA-256 over {@link COVERAGE_DIGEST_FIELDS}, lowercase hex. */
  readonly digest: string;
  readonly documents: number;
  readonly chunks: number;
  /**
   * Stored embedding rows. Reported beside `chunks` because the two
   * together, and only together, say how much of the index a semantic
   * query could reach: `embeddings` below `chunks` is a keyword-only or
   * half-embedded corpus, which supports a narrower negative.
   */
  readonly embeddings: number;
  readonly index_path: string;
  readonly schema_version: number | null;
  readonly embedding_signature: string | null;
  readonly last_indexed_at: string | null;
  /**
   * Authorized note roots the index carries AT LEAST ONE document under,
   * sorted and deduplicated. Presence, never exhaustiveness: the index
   * cannot know how many documents the folder holds on disk, so a root
   * listed here is one the index reached, not one it read out. `documents`
   * above is what a reader weighs that against.
   */
  readonly scope: ReadonlyArray<string>;
  /**
   * Authorized roots the index holds no document under at all, sorted and
   * deduplicated - the complement of `scope` over the authorized set.
   */
  readonly unindexed_roots: ReadonlyArray<string>;
}

/** The verdict on one negative recall. */
export interface NegativeRecallVerdict {
  readonly state: NegativeRecallState;
  /**
   * True only when the verdict rests on a receipt over an ADMISSIBLE
   * index, in the sense the module docblock spells out - which is a
   * statement about what the index reports about itself, never a promise
   * that every authored note reached it. Never true alongside `unknown`.
   */
  readonly complete: boolean;
  /** Present whenever a receipt could be built - absent, never null. */
  readonly coverage?: CoverageReceipt;
  /** Machine-independent explanation, built from identifiers and integers. */
  readonly reason: string;
  /** Present exactly when `state` is `unknown`. */
  readonly unknown_reason?: NegativeRecallUnknownReason;
}

/**
 * The transport a recall record was delivered over (C1, t_e5f447c1).
 *
 * `host` cannot answer this question and never could: it is an open,
 * caller-supplied string capped at 200 characters, and its meaning is
 * already overloaded between runtime identity ("claude-code") and
 * transport (the `"mcp"` / `"cli"` defaults). One column answering both
 * questions answers neither, which is why a hook that was never
 * installed and a hook that ran and stayed quiet produce identical
 * evidence today: none.
 *
 * Three members because three transports exist in this repository. There
 * is no Hermes delivery path here - `hermes` appears as an agent name, an
 * install document and a `telemetry_host` string in tests, which makes it
 * a HOST - so no `hermes` member is minted. A channel nothing can write
 * would hand the doctor a column that is silent by construction, which is
 * the exact ambiguity this vocabulary removes.
 *
 * Anything finer than a transport belongs in `mode` or `metadata`.
 */
export const RECALL_CHANNEL = Object.freeze({
  /** An MCP tool call on the server surface. */
  mcp: "mcp",
  /** An `o2b` verb run from a terminal or a script. */
  cli: "cli",
  /** A runtime hook that injects recall into a prompt. */
  hook: "hook",
} as const);

/** Closed union over {@link RECALL_CHANNEL}. */
export type RecallChannel = (typeof RECALL_CHANNEL)[keyof typeof RECALL_CHANNEL];

/** Membership list, in the order the surfaces render their enums. */
export const RECALL_CHANNELS: ReadonlyArray<RecallChannel> = Object.freeze([
  RECALL_CHANNEL.mcp,
  RECALL_CHANNEL.cli,
  RECALL_CHANNEL.hook,
]);

/** Narrow a string read back off disk or across a tool boundary. */
export function isRecallChannel(value: unknown): value is RecallChannel {
  return typeof value === "string" && (RECALL_CHANNELS as ReadonlyArray<string>).includes(value);
}

/**
 * The graded tier vocabulary, weakest to strongest admission.
 *
 * `explicit` and `suppressed` are the gate's structural outcomes (an
 * explicit recall request; a named short-circuit). `admitted`,
 * `below_floor` and `unmeasurable_quality` are this calculator's
 * measured outcomes, and the latter two are members of the decision
 * core's `RecallAbstainReason` vocabulary verbatim, so a tier boundary
 * surfaces the SAME reason on every channel.
 */
export const SURFACING_TIER = Object.freeze({
  explicit: "explicit",
  suppressed: "suppressed",
  admitted: "admitted",
  belowFloor: "below_floor",
  unmeasurable: "unmeasurable_quality",
} as const);

/** Closed union over {@link SURFACING_TIER}. */
export type SurfacingTier = (typeof SURFACING_TIER)[keyof typeof SURFACING_TIER];

/** Membership list; every surface renders its enum from this array. */
export const SURFACING_TIERS: ReadonlyArray<SurfacingTier> = Object.freeze([
  SURFACING_TIER.explicit,
  SURFACING_TIER.suppressed,
  SURFACING_TIER.admitted,
  SURFACING_TIER.belowFloor,
  SURFACING_TIER.unmeasurable,
]);

/** Narrow a value read back off disk or across a tool boundary. */
export function isSurfacingTier(value: unknown): value is SurfacingTier {
  return typeof value === "string" && (SURFACING_TIERS as ReadonlyArray<string>).includes(value);
}

export interface GateTelemetryInput {
  readonly host: string;
  readonly prompt: string;
  readonly retrieve: boolean;
  readonly reason: string;
  readonly sessionId?: string;
  /** The caller's turn correlation id, recorded under {@link CONTINUITY_TURN_ID_KEY}. */
  readonly turnId?: string;
  readonly createdAt?: string;
  /**
   * The graded surfacing key (t_107a3249), recorded only when the call
   * carried a measured quality - an unmeasured structural verdict is
   * already described by `decision` and `reason`. Numbers and closed
   * values only; `key` is null exactly where the graded admission key is
   * null: where nothing was measurable, or where a structural outcome
   * (`suppressed`, `explicit`) decided the call without grading the
   * carried measurement.
   */
  readonly surfacing?: {
    readonly key: number | null;
    readonly tier: SurfacingTier;
  };
  /**
   * The transport the decision arrived over, recorded only on MEASURED
   * decisions: the channel calibrates the measured admission, and an
   * unmeasured structural verdict is already described by `decision` and
   * `reason`.
   */
  readonly channel?: RecallChannel;
  /**
   * The adequacy verdict and the caller's advisory decision-model
   * probability, recorded only when the call carried `decision_answerable`
   * and the `answerable` use is not off (issue #213, Part 8). Numbers and
   * closed values only.
   */
  readonly decisionAnswerable?: {
    readonly level: string;
    readonly probability: number;
    readonly disagrees: boolean;
  };
}

export interface GateTelemetryFilter {
  readonly host?: string;
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number;
}

export interface GateTelemetrySummary {
  readonly total: number;
  readonly retrieved: number;
  readonly skipped: number;
  readonly by_reason: Record<string, number>;
  /** Counts by graded admission tier (t_107a3249); measured calls only. */
  readonly by_tier: Record<string, number>;
}

export function hashPrompt(prompt: string): string {
  return createHash("sha256").update(stripSignInSecrets(prompt)).digest("hex").slice(0, 16);
}

/** Record one gate decision. Never stores the raw prompt. */
export function emitGateTelemetry(vault: string, input: GateTelemetryInput): ContinuityRecord {
  return appendContinuityRecord(vault, {
    kind: "gate_telemetry",
    createdAt: input.createdAt ?? new Date().toISOString(),
    sourceRefs: [],
    payload: {
      host: input.host,
      ...(input.sessionId !== undefined ? { session_id: input.sessionId } : {}),
      ...(input.turnId !== undefined ? { [CONTINUITY_TURN_ID_KEY]: input.turnId } : {}),
      decision: input.retrieve ? "retrieve" : "skip",
      reason: input.reason,
      prompt_hash: hashPrompt(input.prompt),
      prompt_chars: input.prompt.length,
      ...(input.channel !== undefined ? { channel: input.channel } : {}),
      ...(input.surfacing !== undefined
        ? { key: input.surfacing.key, tier: input.surfacing.tier }
        : {}),
      ...(input.decisionAnswerable !== undefined
        ? {
            adequacy_level: input.decisionAnswerable.level,
            decision_answerable: {
              probability: input.decisionAnswerable.probability,
              disagrees: input.decisionAnswerable.disagrees,
            },
          }
        : {}),
    },
  });
}

/** One typed negative-recall verdict, as the gate observed it. */
export interface NegativeRecallTelemetryInput {
  readonly prompt: string;
  readonly verdict: NegativeRecallVerdict;
  readonly sessionId?: string;
  readonly createdAt?: string;
}

/**
 * Record one negative-recall verdict (silence-is-not-an-answer, U2).
 *
 * Same sink, same privacy invariant and the same `recall_gate_telemetry`
 * opt-in as {@link emitGateTelemetry} - one config decision governs the
 * whole feature rather than one per surface.
 *
 * The coverage receipt rides along in the reduced form that is safe to
 * replicate: the digest, the counts, the searched roots and the gap.
 * `index_path` is deliberately dropped. It is a host filesystem path,
 * not vault content, and continuity records sync between devices; the
 * digest already binds it, so nothing is lost that an audit needs.
 */
export function emitNegativeRecallTelemetry(
  vault: string,
  input: NegativeRecallTelemetryInput,
): ContinuityRecord {
  const { verdict } = input;
  const coverage = verdict.coverage;
  return appendContinuityRecord(vault, {
    kind: "negative_recall",
    createdAt: input.createdAt ?? new Date().toISOString(),
    sourceRefs: [],
    payload: {
      ...(input.sessionId !== undefined ? { session_id: input.sessionId } : {}),
      state: verdict.state,
      complete: verdict.complete,
      ...(verdict.unknown_reason !== undefined ? { unknown_reason: verdict.unknown_reason } : {}),
      reason: verdict.reason,
      ...(coverage !== undefined
        ? {
            coverage_digest: coverage.digest,
            documents: coverage.documents,
            chunks: coverage.chunks,
            schema_version: coverage.schema_version,
            embedding_signature: coverage.embedding_signature,
            last_indexed_at: coverage.last_indexed_at,
            scope: coverage.scope,
            unindexed_roots: coverage.unindexed_roots,
          }
        : {}),
      prompt_hash: hashPrompt(input.prompt),
      prompt_chars: input.prompt.length,
    },
  });
}

/** Gate decisions, newest first. */
export function listGateTelemetry(
  vault: string,
  filter: GateTelemetryFilter = {},
): ReadonlyArray<ContinuityRecord> {
  let records = listContinuityRecords(vault, {
    kind: "gate_telemetry",
    ...(filter.since !== undefined ? { since: filter.since } : {}),
    ...(filter.until !== undefined ? { until: filter.until } : {}),
  }).filter((record) => filter.host === undefined || record.payload["host"] === filter.host);
  records = records.toReversed();
  if (filter.limit !== undefined) records = records.slice(0, Math.max(0, Math.floor(filter.limit)));
  return Object.freeze(records);
}

/** Aggregate decisions by outcome, reason and graded tier. */
export function summarizeGateTelemetry(
  vault: string,
  filter: GateTelemetryFilter = {},
): GateTelemetrySummary {
  return summarizeGateTelemetryRecords(listGateTelemetry(vault, filter));
}

/**
 * The summary fold over an already-listed set of gate records. Split from
 * {@link summarizeGateTelemetry} for the same reason its recall-telemetry
 * sibling is: a reader that must drop withheld records BEFORE the counts
 * folds those counts over the filtered set without re-reading disk.
 */
export function summarizeGateTelemetryRecords(
  records: ReadonlyArray<ContinuityRecord>,
): GateTelemetrySummary {
  let retrieved = 0;
  const byReason: Record<string, number> = {};
  const byTier: Record<string, number> = {};
  for (const record of records) {
    if (record.payload["decision"] === "retrieve") retrieved += 1;
    const reason = record.payload["reason"];
    if (typeof reason === "string" && reason !== "") {
      byReason[reason] = (byReason[reason] ?? 0) + 1;
    }
    const tier = record.payload["tier"];
    if (isSurfacingTier(tier)) {
      byTier[tier] = (byTier[tier] ?? 0) + 1;
    }
  }
  return Object.freeze({
    total: records.length,
    retrieved,
    skipped: records.length - retrieved,
    by_reason: Object.freeze(byReason),
    by_tier: Object.freeze(byTier),
  });
}
