/**
 * Recoverability vocabulary and classification. The pure facts live in the
 * paths kernel; this file keeps its historical path as a named re-export.
 */
export {
  classifyRecoverability,
  DEFAULT_DESTRUCTIVE_BLAST_RADIUS,
  isRecoverabilityBlocker,
  isRecoverabilityState,
  isRecoveryCoverage,
  RECOVERABILITY_BLOCKER,
  RECOVERABILITY_BLOCKERS,
  RECOVERABILITY_STATE,
  RECOVERABILITY_STATES,
  RECOVERY_COVERAGE,
  RECOVERY_COVERAGES,
} from "../../paths/index.ts";
export type {
  DestructiveBlastRadius,
  RecoverabilityBlocker,
  RecoverabilityFacts,
  RecoverabilityState,
  RecoverabilityVerdict,
  RecoveryCoverage,
} from "../../paths/index.ts";
