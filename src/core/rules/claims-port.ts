/**
 * The claims operations the rule writers use, received from their caller
 * on the same object as the policy operations. The writers read each
 * member from the `policy` they already take, so no file of this module
 * imports the claims door by value and loading the rules door loads no
 * claims code.
 */

import type { RulePolicyPort } from "../brain/policy/index.ts";
import type {
  ClaimWindowRefusal,
  FrontmatterTierConflictError,
  appendClaimEvent,
  buildClaimGraph,
  buildEntityIndex,
  correctionEndState,
  guardEntityMerge,
  isValidityPoint,
  listDeadEnds,
  loadSchemaPack,
  mergeFrontmatterTiered,
  readClaimEvents,
  whatContests,
  whatReplaced,
} from "../claims/index.ts";

/** The claims operations a rule writer reads from its caller. */
export interface RuleClaimsPort {
  readonly loadSchemaPack: typeof loadSchemaPack;
  readonly listDeadEnds: typeof listDeadEnds;
  readonly buildEntityIndex: typeof buildEntityIndex;
  readonly guardEntityMerge: typeof guardEntityMerge;
  readonly mergeFrontmatterTiered: typeof mergeFrontmatterTiered;
  readonly FrontmatterTierConflictError: typeof FrontmatterTierConflictError;
  readonly buildClaimGraph: typeof buildClaimGraph;
  readonly whatContests: typeof whatContests;
  readonly whatReplaced: typeof whatReplaced;
  readonly readClaimEvents: typeof readClaimEvents;
  readonly appendClaimEvent: typeof appendClaimEvent;
  readonly ClaimWindowRefusal: typeof ClaimWindowRefusal;
  readonly correctionEndState: typeof correctionEndState;
  readonly isValidityPoint: typeof isValidityPoint;
}

/** The policy operations and the claims operations a rule writer's caller supplies. */
export type RuleCallerPort = RulePolicyPort & RuleClaimsPort;
