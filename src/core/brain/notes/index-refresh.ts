/**
 * The vocabulary of the index-freshness evidence a note write reports and
 * of the post-write refresh claim it starts, and the operations a write
 * path receives to read the one and start the other.
 *
 * The operations live in the search module (`search/post-write-refresh.ts`,
 * `NOTE_REFRESH_OPERATIONS`); host or entry code hands them to every note
 * write path, which checks them before it writes
 * ({@link requireNoteRefreshOperations}).
 */

import type { OwnerProtection } from "../secrets/index.ts";
import type { PlatformDirsEnv, IndexEvidenceState, IndexRefresh } from "../../paths/index.ts";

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
    configPath: string,
    protectToOwner: OwnerProtection,
    platformDirsEnv: PlatformDirsEnv,
  ) => Promise<IndexEvidence>;
  claimPostWriteRefresh: (
    vault: string,
    index: IndexEvidence,
    protectToOwner: OwnerProtection,
    platformDirsEnv: PlatformDirsEnv,
    spawn: (argv: string[]) => void,
    configPath: string,
    now?: Date,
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
