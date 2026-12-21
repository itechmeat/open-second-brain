/**
 * The claims operations the rule writers take from a tool of this server,
 * composed at the demand point: the claims door loads when a rule tool
 * opens its policy, and no tool registry imports this file. The policy
 * groups a notes tool hands over load here the same way.
 */

import type { PolicyGroupName, PolicyGroupsOf } from "../core/brain/policy/index.ts";
import type { RuleClaimsPort } from "../core/rules/index.ts";

/** The claims door's operations, as the rule writers read them from their caller. */
export async function ruleClaimsOperations(): Promise<RuleClaimsPort> {
  const claims = await import("../core/claims/index.ts");
  return {
    loadSchemaPack: claims.loadSchemaPack,
    listDeadEnds: claims.listDeadEnds,
    buildEntityIndex: claims.buildEntityIndex,
    guardEntityMerge: claims.guardEntityMerge,
    mergeFrontmatterTiered: claims.mergeFrontmatterTiered,
    FrontmatterTierConflictError: claims.FrontmatterTierConflictError,
    buildClaimGraph: claims.buildClaimGraph,
    whatContests: claims.whatContests,
    whatReplaced: claims.whatReplaced,
    readClaimEvents: claims.readClaimEvents,
    appendClaimEvent: claims.appendClaimEvent,
    ClaimWindowRefusal: claims.ClaimWindowRefusal,
    correctionEndState: claims.correctionEndState,
    isValidityPoint: claims.isValidityPoint,
  };
}

/**
 * The members of the named policy operation groups a notes tool hands
 * over, loaded at the demand point.
 */
export async function policyGroups<K extends PolicyGroupName>(
  ...names: K[]
): Promise<PolicyGroupsOf<K>> {
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).groups(...names);
}
