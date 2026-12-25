/**
 * The effects the command line and the transport hand to the destructive
 * note, pack and source operations, for tests that call those operations
 * directly: the real snapshot gate, the real derivation trace and the real
 * read of the unreachable store, as the entries supply them.
 */

import { withDestructiveSnapshot } from "./snapshot-gate.ts";
import { testRulePolicy } from "./rule-policy.ts";
import { removeDerivedPage, traceNoteDerivations } from "../../src/core/sources/source-cleanup.ts";
import { storeUnreachable } from "../../src/core/upkeep/governance/store-unreachable.ts";
import type { DestructiveSnapshotGate } from "../../src/core/brain/types.ts";
import type {
  NoteLifecycleEffects,
  SourceCleanupEffects,
} from "../../src/core/brain/notes/destructive-effects.ts";

/** The snapshot gate the entries hand over. */
export const SNAPSHOT_GATE: DestructiveSnapshotGate = withDestructiveSnapshot;

/** The note lifecycle effects the entries hand over. */
export const NOTE_LIFECYCLE_EFFECTS: NoteLifecycleEffects = Object.freeze({
  snapshotGate: withDestructiveSnapshot,
  traceNoteDerivations,
  removeDerived: removeDerivedPage,
});

/** The source cleanup effects the entries hand over. */
export const SOURCE_CLEANUP_EFFECTS: SourceCleanupEffects = Object.freeze({
  snapshotGate: withDestructiveSnapshot,
  storeUnreachable: (vault: string) => storeUnreachable(vault, testRulePolicy),
});
