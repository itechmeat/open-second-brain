/**
 * Owner-scoped fact visibility (Knowledge Provenance suite).
 *
 * A preference may declare an `owner:` token. When several agents write to one
 * brain, owner-scoped recall keeps each owner's facts separate while shared
 * (ownerless) facts stay visible to all. This module is the fact-layer
 * application of the v1.6 owner-visibility model - it REUSES
 * `src/core/graph/agent-scope.ts` (pageOwner / isOwnerVisible) rather than
 * reimplementing the rule, so the fact layer and the v1.6 search agent-scope
 * share one visibility definition. It is wired into `brain_query` (the
 * per-request fact-recall surface); only preferences carry an `owner`.
 *
 * The default is byte-identical: when no scope is requested (null), every fact
 * is visible exactly as today. The paths kernel declares both functions; this
 * file keeps its exports by name.
 *
 * It is also the one file through which the claims door forwards the other
 * pure facts lowered to the kernel: the memory lifecycle state with the
 * tombstone predicate and the serve-with-correction verdict from the paths
 * kernel, and the provenance trust ordering from the text kernel.
 */

export { isPreferenceVisible, preferenceOwner } from "../paths/index.ts";
export {
  LIFECYCLE_STATUS_KEY,
  LIFECYCLE_STATUS_KEY_NORMALIZED,
  TOMBSTONED_AT_KEY,
  TOMBSTONE_REASON_KEY,
  chainVerdict,
  couplingVerdict,
  isTombstoned,
  readLifecycleState,
} from "../paths/index.ts";
export type {
  ChainResolution,
  CouplingInput,
  CouplingVerdict,
  LifecycleState,
} from "../paths/index.ts";
export { provenanceLevelOf, sortByProvenanceTrust } from "../text/index.ts";
