/**
 * The host operations of the lifecycle writes, bound the way the
 * lifecycle command and the lifecycle tool bind them: the configuration's
 * agent resolver, the decision-change receipt append and the wikilink
 * retarget pass with the operations it reads.
 */

import { resolveAgentName } from "../../src/core/config.ts";
import { appendDecisionChangeReceipt } from "../../src/core/commitments/decisions/receipts.ts";
import { retargetWikilinks } from "../../src/core/upkeep/page-dedup.ts";
import { testRulePolicy } from "./rule-policy.ts";

export const LIFECYCLE_HOST = Object.freeze({
  resolveAgentName: (configPath?: string) => resolveAgentName(configPath),
  appendDecisionChangeReceipt,
  retargetWikilinks: (
    vault: string,
    configPath: string,
    retargets: Parameters<typeof retargetWikilinks>[2],
    options?: Omit<Parameters<typeof retargetWikilinks>[3], "policy">,
  ) => retargetWikilinks(vault, configPath, retargets, { ...options, policy: testRulePolicy }),
});
