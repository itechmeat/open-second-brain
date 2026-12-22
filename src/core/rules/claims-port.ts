/**
 * The claims operations the rule writers use, received from their caller
 * on the same object as the policy operations. The writers read each
 * member from the `policy` they already take, so no file of this module
 * imports the claims door by value and loading the rules door loads no
 * claims code.
 */

import type { RulePolicyPort } from "../brain/policy/index.ts";
import type {
  ClaimsClaimGraphGroup,
  ClaimsDeadEndsGroup,
  ClaimsEntityIndexGroup,
  ClaimsGuardsGroup,
  ClaimsLedgerGroup,
  ClaimsSchemaPackGroup,
} from "../claims/index.ts";

/** The claims operations a rule writer reads from its caller. */
export interface RuleClaimsPort {
  readonly loadSchemaPack: ClaimsSchemaPackGroup["loadSchemaPack"];
  readonly listDeadEnds: ClaimsDeadEndsGroup["listDeadEnds"];
  readonly buildEntityIndex: ClaimsEntityIndexGroup["buildEntityIndex"];
  readonly guardEntityMerge: ClaimsGuardsGroup["guardEntityMerge"];
  readonly mergeFrontmatterTiered: ClaimsGuardsGroup["mergeFrontmatterTiered"];
  readonly FrontmatterTierConflictError: ClaimsGuardsGroup["FrontmatterTierConflictError"];
  readonly buildClaimGraph: ClaimsClaimGraphGroup["buildClaimGraph"];
  readonly whatContests: ClaimsClaimGraphGroup["whatContests"];
  readonly whatReplaced: ClaimsClaimGraphGroup["whatReplaced"];
  readonly readClaimEvents: ClaimsLedgerGroup["readClaimEvents"];
  readonly appendClaimEvent: ClaimsLedgerGroup["appendClaimEvent"];
  readonly ClaimWindowRefusal: ClaimsLedgerGroup["ClaimWindowRefusal"];
  readonly correctionEndState: ClaimsGuardsGroup["correctionEndState"];
  readonly isValidityPoint: ClaimsGuardsGroup["isValidityPoint"];
}

/** The policy operations and the claims operations a rule writer's caller supplies. */
export type RuleCallerPort = RulePolicyPort & RuleClaimsPort;
