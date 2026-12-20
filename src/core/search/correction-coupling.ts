/**
 * Serve-with-correction coupling predicate (truth-correctable-time-aware,
 * contract item 3, Task 15).
 *
 * The predicate is a pure fact of the claims truth, an earlier module that
 * every serving surface may import; this module re-exports it by name so
 * the search callers keep their path.
 */

export {
  chainVerdict,
  couplingVerdict,
  type ChainResolution,
  type CouplingInput,
  type CouplingVerdict,
} from "../claims/truth/correction-coupling.ts";
