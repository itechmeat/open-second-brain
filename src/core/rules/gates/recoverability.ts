/**
 * Recoverability vocabulary and classification. The bodies are facts of
 * the policy vocabulary (`paths/policy-vocabulary.ts`), re-exported here
 * by name so every importer keeps its path. The docblocks of the
 * classification live with the bodies there.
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
