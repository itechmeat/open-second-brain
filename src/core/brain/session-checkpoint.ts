/**
 * Batch session checkpoint (C4 / t_1a3a9eba).
 *
 * A whole session's extracted memories (taste signals), decisions,
 * learnings, an optional request/next-steps summary, and an optional
 * diary note, persisted in ONE call. O2B already exposes per-signal
 * writes and a session-summary digest, but closing a session cleanly
 * means several independent writes; a partial failure mid-way leaves the
 * vault in a half-captured state and a naive retry double-appends.
 *
 * This module makes an end-of-session save atomic FROM THE CALLER'S
 * PERSPECTIVE by giving the whole checkpoint a single idempotency key
 * (session id) over the C1 idempotency ledger:
 *
 *   - A first checkpoint for a session writes every item and records the
 *     session key -> whole-checkpoint content hash.
 *   - A retry with the SAME session id + SAME content short-circuits to a
 *     deduped no-op (`deduped: true`) BEFORE touching disk — the
 *     multi-runtime retry / double-delivery case.
 *   - A retry with the SAME session id + DIFFERENT content is an explicit
 *     {@link IdempotencyPayloadMismatchError} (never a silent overwrite).
 *
 * Within a single checkpoint, each item is written independently and a
 * per-item failure (a malformed signal, an empty summary) is COLLECTED
 * into `partial` rather than aborting the batch — the result is
 * `status: "mixed"` and nothing is silently dropped. A mixed checkpoint
 * does NOT record the session key, so a corrected retry re-attempts the
 * items that need review while the already-written items dedupe through
 * their own per-item keys.
 *
 * The kernel stays deterministic: no LLM, no wall-clock beyond the
 * caller-supplied (or defaulted) `createdAt`.
 */

import type { CheckoutState } from "../audit/lineage/git-identity.ts";
import type { RecordOrigin } from "./record-origin.ts";
import {
  MissingOperationError,
  requirePolicyOperations,
  requireDeviceIdReader,
  type DeviceIdReader,
  type PlatformDirsEnv,
  withConfigFile,
} from "../paths/index.ts";
import { vaultRelative } from "../path-safety.ts";

import type { NotesLogGroup } from "./notes/index.ts";
import {
  computePayloadHash,
  IdempotencyPayloadMismatchError,
  lookupKey,
  rememberKey,
} from "./idempotency-ledger.ts";
import { appendSessionSummary, type SessionSummaryDigest } from "./session-summary.ts";
import { writeSignal } from "../rules/signal.ts";
import type { WriteSignalOptions } from "../rules/index.ts";
import { isoDate, isoSecond } from "../paths/index.ts";
import { stripSignInSecretsIn } from "../redactor.ts";
import { titleSlug } from "../text/index.ts";
import type { BrainSignalSign } from "../paths/index.ts";

export const SESSION_CHECKPOINT_STATUS = Object.freeze({
  ok: "ok",
  mixed: "mixed",
} as const);

export type SessionCheckpointStatus =
  (typeof SESSION_CHECKPOINT_STATUS)[keyof typeof SESSION_CHECKPOINT_STATUS];

/** One extracted memory (taste signal) in a checkpoint batch. */
export interface CheckpointSignalInput {
  readonly topic: string;
  readonly signal: BrainSignalSign;
  readonly principle: string;
  readonly scope?: string;
  readonly raw?: string;
  readonly source?: ReadonlyArray<string>;
}

/** The policy operations and the log note writer a checkpoint reads from its caller. */
export type SessionCheckpointPolicy = import("../brain/policy/index.ts").RulePolicyPort &
  NotesLogGroup;

/** The members a checkpoint reads through its signal writer and for its diary line. */
const CHECKPOINT_POLICY_MEMBERS = Object.freeze([
  "appendBrainNote",
  "loadPermissionsDocumentFor",
  "resolveWriteApprovalLane",
  "appendDecisionLedger",
] as const satisfies ReadonlyArray<keyof SessionCheckpointPolicy>);

export interface SessionCheckpointInput {
  /** The operations the module reads from its caller. */
  readonly policy: SessionCheckpointPolicy;
  readonly sessionId: string;
  /** Identity stamped on every written signal / diary note. */
  readonly agent: string;
  /** Extracted memories to persist as `sig-*` signals. */
  readonly signals?: ReadonlyArray<CheckpointSignalInput>;
  /** Session summary digest fields (folded into one digest record). */
  readonly request?: string;
  readonly decisions?: ReadonlyArray<string>;
  readonly learnings?: ReadonlyArray<string>;
  readonly nextSteps?: ReadonlyArray<string>;
  readonly sourceTurnIds?: ReadonlyArray<string>;
  readonly host?: string;
  /** Optional narrative diary line appended to today's Brain log. */
  readonly diary?: string;
  /**
   * Canonical UTC ISO-8601 write time. Defaults to `isoSecond(new Date())`;
   * supplied by tests for deterministic fixtures.
   */
  readonly createdAt?: string;
  /**
   * The project and session the checkpoint was written in
   * (`record-origin.ts`), from the caller's launch facts and this
   * checkpoint's session id: stamped on its signals, its diary note and its
   * summary's project.
   */
  readonly origin?: RecordOrigin;
  /**
   * The state of the checkout, stored on the summary alone. It is no part of
   * the payload the idempotency compares: a retry after a commit is a retry.
   */
  readonly workspace?: CheckoutState | null;
  /**
   * The board step (change task-board, WP9; design D6.5): turns the next
   * steps into cards and answers what it did. The MCP tool gives it only
   * at local reach; it runs on a call the idempotency does not answer
   * early, never changes the status, the key or the summary, and its
   * answer never enters the receipt the idempotency remembers.
   */
  readonly boardStep?: (nextSteps: ReadonlyArray<string>) => Readonly<Record<string, unknown>>;
  /**
   * The machine config every record of the checkpoint is written under, and
   * its receipt looked up; absent, the running operation's.
   */
  readonly configPath?: string;
  /** Platform directories of the host, forwarded to the signal writer. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Reads this machine's device id, forwarded to the signal writer. */
  readonly readDeviceId: DeviceIdReader;
}

/** One item that needs review — never silently dropped. */
export interface CheckpointPartialItem {
  readonly kind: "signal" | "summary" | "diary";
  readonly index?: number;
  readonly topic?: string;
  readonly reason: string;
}

export interface CheckpointSignalResult {
  readonly id: string;
  /** Vault-relative POSIX path of the written (or deduped) signal. */
  readonly path: string;
  /** True when this signal deduped against a prior write of the same key. */
  readonly deduped: boolean;
}

export interface SessionCheckpointResult {
  readonly status: SessionCheckpointStatus;
  readonly sessionId: string;
  /** True when the whole checkpoint deduped at the session key (a retry). */
  readonly deduped: boolean;
  readonly signals: ReadonlyArray<CheckpointSignalResult>;
  readonly summary: { readonly id: string } | null;
  readonly diaryWritten: boolean;
  readonly partial: ReadonlyArray<CheckpointPartialItem>;
  /** What the board step did; absent when it did not run (no step given, or a deduped retry). */
  readonly board?: Readonly<Record<string, unknown>>;
}

export class SessionCheckpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionCheckpointError";
  }
}

/**
 * The whole-checkpoint idempotency key. Scoped to the session id so a
 * retry of the same session collides here, and DISTINCT from the C1
 * feedback keys (which are `<session>:<slug>` shaped) by the `checkpoint:`
 * prefix.
 */
function checkpointKey(sessionId: string): string {
  return `checkpoint:${sessionId}`;
}

/** Per-signal key so a mixed-then-corrected retry dedupes items already
 * written by the earlier attempt. Index-scoped: a stable slot within the
 * batch, disambiguated by the ledger's content hash. */
function signalKey(sessionId: string, index: number): string {
  return `${checkpointKey(sessionId)}:sig:${index}`;
}

/** The semantic identity of a whole checkpoint for idempotency hashing:
 * every item's content, never timestamps or allocated slugs. The summary is
 * read through `asStored`. */
function checkpointPayloadFields(
  input: SessionCheckpointInput,
  asStored: <T>(summary: T) => T = stripSignInSecretsIn,
): Record<string, unknown> {
  return {
    session_id: input.sessionId.trim(),
    signals: (input.signals ?? []).map((s) => ({
      topic: s.topic,
      signal: s.signal,
      principle: s.principle,
      scope: s.scope,
      raw: s.raw,
      source: s.source ? [...s.source] : undefined,
    })),
    // Hashed as the summary stores them, without one-time codes and login
    // links: a digest of the original beside it would tell a short code.
    ...asStored({
      request: input.request,
      decisions: input.decisions ? [...input.decisions] : undefined,
      learnings: input.learnings ? [...input.learnings] : undefined,
      next_steps: input.nextSteps ? [...input.nextSteps] : undefined,
    }),
    diary: input.diary,
    // `host` and `sourceTurnIds` are written to disk (appendSessionSummary), so
    // a retry with the same session id but different provenance must raise the
    // mismatch error rather than silently deduping.
    host: input.host,
    source_turn_ids: input.sourceTurnIds ? [...input.sourceTurnIds] : undefined,
    // The project is stored too (on the signals, the diary note and the
    // summary), so it follows the same rule; an absent one adds nothing,
    // and a checkpoint saved before records carried a project dedupes a
    // retry from a directory that names none.
    project: input.origin?.project,
  };
}

function hasSummaryContent(input: SessionCheckpointInput): boolean {
  return (
    (input.request?.trim().length ?? 0) > 0 ||
    (input.decisions?.length ?? 0) > 0 ||
    (input.learnings?.length ?? 0) > 0 ||
    (input.nextSteps?.length ?? 0) > 0
  );
}

/**
 * Save a whole session's memories + summary (+ optional diary) in one
 * idempotent batch. See the module header for the idempotency contract.
 *
 * @throws SessionCheckpointError when the session id is empty or the
 *   checkpoint carries no items at all.
 * @throws IdempotencyPayloadMismatchError when the session id was already
 *   checkpointed with different content.
 */
export function saveSessionCheckpoint(
  vault: string,
  input: SessionCheckpointInput,
  writeOptions: Omit<WriteSignalOptions, "platformDirsEnv" | "readDeviceId" | "policy"> = {},
): SessionCheckpointResult {
  // A failed item is collected below: a missing operation refuses the call instead.
  requirePolicyOperations(input?.policy, CHECKPOINT_POLICY_MEMBERS, "saveSessionCheckpoint");
  requireDeviceIdReader(input.readDeviceId, "saveSessionCheckpoint");
  return withConfigFile(input.configPath, () => saveUnderConfig(vault, input, writeOptions));
}

function saveUnderConfig(
  vault: string,
  input: SessionCheckpointInput,
  writeOptions: Omit<WriteSignalOptions, "platformDirsEnv" | "readDeviceId" | "policy">,
): SessionCheckpointResult {
  const sessionId = input.sessionId.trim();
  if (sessionId.length === 0) {
    throw new SessionCheckpointError("session checkpoint requires a non-empty session id");
  }
  const signals = input.signals ?? [];
  const summaryWanted = hasSummaryContent(input);
  if (signals.length === 0 && !summaryWanted && !input.diary?.trim()) {
    throw new SessionCheckpointError(
      "session checkpoint requires at least one signal, summary field, or diary line",
    );
  }

  const createdAt = input.createdAt ?? isoSecond(new Date());
  const key = checkpointKey(sessionId);
  const contentHash = computePayloadHash(checkpointPayloadFields(input));

  // Whole-checkpoint idempotency consult BEFORE any write: a matching
  // retry short-circuits to a deduped no-op; a differing payload for the
  // same session throws rather than silently overwriting the checkpoint.
  const existing = lookupKey(vault, key);
  if (existing) {
    // A checkpoint saved before codes and links were left out has the digest
    // of the text as given; that of the retry is compared here, never stored.
    const sameAsGiven = (): boolean =>
      existing.contentHash === computePayloadHash(checkpointPayloadFields(input, (s) => s));
    if (existing.contentHash === contentHash || sameAsGiven()) {
      const ref = (existing.ref ?? {}) as {
        signals?: ReadonlyArray<CheckpointSignalResult>;
        summary?: { id: string } | null;
        diaryWritten?: boolean;
      };
      return Object.freeze({
        status: SESSION_CHECKPOINT_STATUS.ok,
        sessionId,
        deduped: true,
        signals: Object.freeze([...(ref.signals ?? [])]),
        summary: ref.summary ?? null,
        diaryWritten: ref.diaryWritten ?? false,
        partial: Object.freeze([]),
      });
    }
    throw new IdempotencyPayloadMismatchError(key, existing.contentHash, contentHash);
  }

  const signalDate = isoDate(new Date(createdAt));
  const signalResults: CheckpointSignalResult[] = [];
  const partial: CheckpointPartialItem[] = [];

  signals.forEach((sig, index) => {
    try {
      const res = writeSignal(
        vault,
        {
          topic: sig.topic,
          signal: sig.signal,
          agent: input.agent,
          principle: sig.principle,
          created_at: createdAt,
          date: signalDate,
          // A signal's slug only names its file: the dream pass groups
          // signals by their topic, so letters of any script can stay.
          slug: titleSlug(sig.topic),
          ...(sig.scope ? { scope: sig.scope } : {}),
          ...(sig.raw ? { raw: sig.raw } : {}),
          ...(sig.source && sig.source.length > 0 ? { source: [...sig.source] } : {}),
          idempotency_key: signalKey(sessionId, index),
          ...(input.origin !== undefined ? { origin: input.origin } : {}),
        },
        {
          ...writeOptions,
          platformDirsEnv: input.platformDirsEnv,
          readDeviceId: input.readDeviceId,
          policy: input.policy,
        },
      );
      signalResults.push(
        Object.freeze({
          id: res.id,
          path: res.path ? vaultRelative(res.path, vault) : "",
          deduped: res.deduped === true,
        }),
      );
    } catch (err) {
      // A malformed signal or a per-item payload mismatch needs review —
      // collect it, never abort the whole batch.
      partial.push(
        Object.freeze({
          kind: "signal",
          index,
          topic: sig.topic,
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  });

  let summary: { id: string } | null = null;
  if (summaryWanted) {
    try {
      const digest: SessionSummaryDigest = appendSessionSummary(vault, {
        sessionId,
        ...(input.request !== undefined ? { request: input.request } : {}),
        ...(input.decisions !== undefined ? { decisions: input.decisions } : {}),
        ...(input.learnings !== undefined ? { learnings: input.learnings } : {}),
        ...(input.nextSteps !== undefined ? { nextSteps: input.nextSteps } : {}),
        ...(input.sourceTurnIds !== undefined ? { sourceTurnIds: input.sourceTurnIds } : {}),
        ...(input.host !== undefined ? { host: input.host } : {}),
        ...(input.origin?.project !== undefined ? { project: input.origin.project } : {}),
        ...(input.workspace ? { workspace: input.workspace } : {}),
        createdAt,
      });
      summary = Object.freeze({ id: digest.id });
    } catch (err) {
      partial.push(
        Object.freeze({
          kind: "summary",
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  let diaryWritten = false;
  if (input.diary?.trim()) {
    try {
      input.policy.appendBrainNote({
        platformDirsEnv: input.platformDirsEnv,
        vault,
        text: input.diary,
        agent: input.agent,
        ...(input.origin !== undefined ? { origin: input.origin } : {}),
      });
      diaryWritten = true;
    } catch (err) {
      partial.push(
        Object.freeze({
          kind: "diary",
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  const board = runBoardStep(input);

  const status =
    partial.length === 0 ? SESSION_CHECKPOINT_STATUS.ok : SESSION_CHECKPOINT_STATUS.mixed;

  // Record the session key ONLY on a clean checkpoint. A mixed result
  // leaves the key unset so a corrected retry re-attempts the items that
  // needed review; the items that already landed dedupe via their own
  // per-item keys.
  if (status === SESSION_CHECKPOINT_STATUS.ok) {
    rememberKey(vault, {
      key,
      contentHash,
      createdAt,
      ref: { signals: signalResults, summary, diaryWritten },
    });
  }

  return Object.freeze({
    status,
    sessionId,
    deduped: false,
    signals: Object.freeze(signalResults),
    summary,
    diaryWritten,
    partial: Object.freeze(partial),
    ...(board !== undefined ? { board } : {}),
  });
}

/**
 * The board step of a checkpoint that was not answered early (design
 * D6.5): its answer, or `undefined` when no step was given. A step that
 * throws is reported in the answer and never fails the checkpoint, but for
 * a missing operation of its caller, which is thrown on.
 */
function runBoardStep(
  input: SessionCheckpointInput,
): Readonly<Record<string, unknown>> | undefined {
  if (input.boardStep === undefined) return undefined;
  const steps = input.nextSteps ?? [];
  if (steps.length === 0) return Object.freeze({ results: [] });
  try {
    return input.boardStep(steps);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return Object.freeze({ failed: err instanceof Error ? err.message : String(err) });
  }
}
