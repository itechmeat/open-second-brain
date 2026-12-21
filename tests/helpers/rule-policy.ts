/**
 * The policy operations the rules module takes from its caller, for tests:
 * taken once from the rulePolicy method of one policy handle, which stays
 * open for the test process.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import type { RulePolicyPort } from "../../src/core/brain/policy/index.ts";
import { refuseDocumentDeny } from "../../src/core/rules/write-disposition.ts";

const policy = openPolicy({ vault: null, configPath: "unused" });

/** The policy operations through the policy handle, as a caller passes them. */
export const testRulePolicy: RulePolicyPort = await policy.rulePolicy();

/** The deny consult with the test policy bound at the fourth parameter. */
export function refuseDocumentDenyWithTestPolicy(
  vault: string,
  lane: Parameters<typeof refuseDocumentDeny>[1],
  platformDirsEnv: Parameters<typeof refuseDocumentDeny>[2],
  subject?: Parameters<typeof refuseDocumentDeny>[4],
  opts?: Parameters<typeof refuseDocumentDeny>[5],
): void {
  refuseDocumentDeny(vault, lane, platformDirsEnv, testRulePolicy, subject, opts);
}
