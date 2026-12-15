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

import type { DestructiveBlastRadius, RecoverabilityVerdict } from "../gates/recoverability.ts";
import type { BrainSnapshotReason } from "../types.ts";

/** What a destructive operation asks of the recovery point it runs behind. */
export interface DestructiveSnapshotRequest {
  /** Injected clock for the run id and the audit line. */
  readonly now?: Date;
  /** What the operation is about to destroy. */
  readonly blastRadius?: DestructiveBlastRadius;
}

/** The recovery point taken, the operation's result and what the point is worth. */
export interface DestructiveSnapshotRun<T> {
  readonly snapshot: { readonly runId: string; readonly path: string };
  readonly result: T;
  readonly recoverability: RecoverabilityVerdict;
}

/**
 * Take a recovery point of `vault`, then run `op`. A snapshot that cannot
 * be written throws before `op` runs; an `op` that throws leaves the
 * recovery point on disk. `withDestructiveSnapshot` is the one gate.
 */
export type DestructiveSnapshotGate = <T>(
  vault: string,
  reason: BrainSnapshotReason,
  op: () => T,
  opts?: DestructiveSnapshotRequest,
) => DestructiveSnapshotRun<T>;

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
}

/** Every Brain page tracing back to the note at `notePath`, read-only. */
export type TraceNoteDerivations = (
  vault: string,
  notePath: string,
) => ReadonlyArray<NoteDerivationTrace>;

/** The effects of a note lifecycle run. */
export interface NoteLifecycleEffects {
  readonly snapshotGate: DestructiveSnapshotGate;
  readonly traceNoteDerivations: TraceNoteDerivations;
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
