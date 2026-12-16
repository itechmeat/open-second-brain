/**
 * The index-freshness evidence a note write reports, and the post-write
 * refresh claim it starts.
 *
 * This is `notes/lifecycle.ts`'s refresh half, lifted into a module of
 * its own so a SECOND write surface can claim the same detached refresh:
 * note creation and content edits go through writers that cannot import
 * the lifecycle module without a cycle (the lifecycle already imports
 * their path envelope), and the claim - the vocabulary, the evidence
 * read, the deferred search imports, the refusal reason - is one thing
 * that must not come to mean two.
 *
 * The search imports are deferred for the reason
 * `notes/lifecycle.ts` documents: the search barrel reaches back into
 * the Brain tree, and a static edge from a Brain note writer into it is
 * the shape the acyclic-import ratchet exists to keep out.
 */

import type { OwnerProtection } from "../secrets/owner-protection.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";

// ----- How stale the derived index is ---------------------------------------

/**
 * The state of the search index at the moment a write call finished.
 *
 * There is no `current` member and that is a result, not an omission:
 * the refresh an applied write claims is detached, so at the instant
 * this evidence is read no run has landed yet - an index that exists is
 * stale with respect to a write that just happened, every time.
 * Declaring a member nothing can produce would be inviting a reader to
 * believe a write might have refreshed the index; the claim that a run
 * is IN FLIGHT travels on the report beside this evidence, never inside
 * it.
 *
 * `unchanged` is the plan-only counterpart, and it exists because that
 * argument has a premise: an index goes stale with respect to a write
 * THAT HAPPENED. A plan moved no byte and rewrote no spelling, so the
 * index describes the vault exactly as well after the call as before it,
 * and reporting `stale` there was a false statement about the one field
 * this vocabulary's honesty rests on. It is deliberately not named
 * `current`: the claim is only that THIS call did not age the index,
 * never that some earlier write did not.
 */
export const INDEX_EVIDENCE = Object.freeze({
  /** An index exists; its last pass predates this call and names the old path. */
  stale: "stale",
  /** An index exists and this call wrote nothing, so it is no staler. */
  unchanged: "unchanged",
  /** No index at the configured path, so it held no evidence either way. */
  absent: "absent",
  /** An index exists and could not be opened, or records no run instant. */
  unreadable: "unreadable",
} as const);

/** Closed union over {@link INDEX_EVIDENCE}. */
export type IndexEvidenceState = (typeof INDEX_EVIDENCE)[keyof typeof INDEX_EVIDENCE];

/** Membership list, in declaration order. */
export const INDEX_EVIDENCE_STATES: ReadonlyArray<IndexEvidenceState> = Object.freeze(
  Object.values(INDEX_EVIDENCE),
);

/** The parameter is `unknown`: the value arrives as an untyped payload. */
export function isIndexEvidenceState(value: unknown): value is IndexEvidenceState {
  return (
    typeof value === "string" && (INDEX_EVIDENCE_STATES as ReadonlyArray<string>).includes(value)
  );
}

// ----- What a write did about a detached refresh -----------------------------

/**
 * What a write did about a detached refresh of the derived index.
 *
 * Two tokens, and the difference between them is the honesty claim. A
 * write that CLAIMED a refresh has started the same claim-guarded
 * detached run the freshen-on-read path starts, and that run - not this
 * call - will bring the index around. `not_claimed` covers every case
 * where nothing was started; WHY nothing was started travels beside it
 * as {@link PostWriteRefreshClaim.refreshReason}, so a deliberate
 * config-off is never indistinguishable from a broken spawn. In every
 * refusal case the index evidence's next command remains the way the
 * index actually gets reconciled, which is exactly why the claim must
 * never read as a guarantee.
 */
export const INDEX_REFRESH = Object.freeze({
  /** A detached refresh run was started for this write and holds the freshen claim. */
  claimed: "claimed",
  /** No refresh was started; the reason is on `refresh_reason` beside this token. */
  notClaimed: "not_claimed",
} as const);

/** Closed union over {@link INDEX_REFRESH}. */
export type IndexRefresh = (typeof INDEX_REFRESH)[keyof typeof INDEX_REFRESH];

/** Membership list, in declaration order. */
export const INDEX_REFRESHES: ReadonlyArray<IndexRefresh> = Object.freeze(
  Object.values(INDEX_REFRESH),
);

/** The parameter is `unknown`: the value arrives as an untyped payload. */
export function isIndexRefresh(value: unknown): value is IndexRefresh {
  return typeof value === "string" && (INDEX_REFRESHES as ReadonlyArray<string>).includes(value);
}

/** What the derived index knows, and how old that knowledge is. */
export interface IndexEvidence {
  readonly state: IndexEvidenceState;
  /**
   * ISO instant of the index's last pass; `null` unless the index
   * reported one, which is the `stale` and `unchanged` states.
   */
  readonly lastIndexedAt: string | null;
  /** The registered command that makes the index agree with the vault again. */
  readonly nextCommand: string;
}

/** What a write's refresh claim did, and - refused - why. */
export interface PostWriteRefreshClaim {
  /** `claimed` says a run is IN FLIGHT, never that it has landed. */
  readonly refresh: IndexRefresh;
  /**
   * Why nothing was started: the freshen machinery's own skip token
   * (`off`, `backoff`, `writer_lock`, `claimed`, `no_index`,
   * `spawn_failed`), or the message of an error it raised. `null` when a
   * run was started, and when no claim was attempted at all (a plan-only
   * run refused nothing). Read from THIS call's own decision object -
   * never from state another call or another vault could have written.
   */
  readonly refreshReason: string | null;
}

/** The index-refresh operations a write path receives from its caller. */
export interface NoteRefreshOperations {
  readIndexEvidence: (
    vault: string,
    wrote: boolean,
    configPath: string | undefined,
    protectToOwner: OwnerProtection,
    platformDirsEnv: PlatformDirsEnv,
  ) => Promise<IndexEvidence>;
  claimPostWriteRefresh: (
    vault: string,
    index: IndexEvidence,
    protectToOwner: OwnerProtection,
    platformDirsEnv: PlatformDirsEnv,
    spawn?: (argv: string[]) => void,
    now?: Date,
    configPath?: string,
  ) => Promise<PostWriteRefreshClaim>;
}

/**
 * Return `ops` itself, or refuse by name when a caller omitted the index
 * refresh operations. A write path checks them before any move or link
 * rewrite, so an omission is refused rather than reported after the
 * mutation landed.
 */
export function requireNoteRefreshOperations(
  ops: NoteRefreshOperations | undefined,
  consumer: string,
): NoteRefreshOperations {
  if (
    typeof ops?.readIndexEvidence !== "function" ||
    typeof ops?.claimPostWriteRefresh !== "function"
  ) {
    throw new TypeError(
      `${consumer} requires the index refresh operations from host or entry code`,
    );
  }
  return ops;
}
