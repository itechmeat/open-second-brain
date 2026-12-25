/**
 * The effects a destructive note, pack or source operation receives from
 * its entry instead of importing them.
 *
 * The recovery point is taken by the snapshot gate of `core/snapshots`
 * (`snapshot-gate.ts`, `withDestructiveSnapshot`), and the trace of what
 * derives from a note or a source is a read of `core/sources`
 * (`source-cleanup.ts`); both modules come later in the planned order
 * than the operations that use them. So the operation names the shape of
 * what it calls here, and the command line and the transport hand over
 * the real gate and trace at the call. No operation behind the gate runs
 * without it: the input is required, never defaulted.
 */

import type { DestructiveSnapshotGate } from "../types.ts";

export type {
  DestructiveSnapshotGate,
  DestructiveSnapshotRequest,
  DestructiveSnapshotRun,
} from "../types.ts";

/**
 * The vault-relative root the derived-set fold walks, and the whole of
 * it: `Brain/`.
 *
 * Named rather than implied because a caller reporting an empty derived
 * set has to be able to say whether that is a measurement or a scope
 * boundary. Only `Brain/` holds per-item derivation pages, so a user note
 * outside it is never a candidate for auto-deletion however tightly it
 * references the subject - it is somebody's prose, and this fold does not
 * reach it.
 */
export const DERIVATION_SCAN_SCOPE = "Brain/";

/** One Brain page tracing back to a note, as the note lifecycle reads it. */
export interface NoteDerivationTrace {
  readonly path: string;
  /** The page traces solely to the note. */
  readonly deletable: boolean;
  /** The page names the note in structured provenance, not only in prose. */
  readonly structuredProvenance: boolean;
  /** The traced signals a rule rests on, by path: it stays where one of them does. */
  readonly evidence: ReadonlyArray<string>;
}

/** Every Brain page tracing back to the note at `notePath`, read-only. */
export type TraceNoteDerivations = (
  vault: string,
  notePath: string,
  /** Whether the caller may read the page: a rule stays with a signal it cannot remove. */
  include?: (rel: string) => boolean,
) => ReadonlyArray<NoteDerivationTrace>;

/** The effects of a note lifecycle run. */
export interface NoteLifecycleEffects {
  readonly snapshotGate: DestructiveSnapshotGate;
  readonly traceNoteDerivations: TraceNoteDerivations;
  /**
   * Removes one page derived from the note, by what holds it: the file, or
   * the records of the brain store. `false` when it was gone already; a
   * page that stays throws.
   */
  readonly removeDerived: (
    vault: string,
    relPath: string,
    snapshotGate: DestructiveSnapshotGate,
  ) => boolean;
}

/** The effects of a source cleanup. */
export interface SourceCleanupEffects {
  readonly snapshotGate: DestructiveSnapshotGate;
  /**
   * What of the brain store a read on a switched machine could not reach
   * (`governance/store-unreachable.ts`, `storeUnreachable`).
   */
  readonly storeUnreachable: (vault: string) => string[];
}
