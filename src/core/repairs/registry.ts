/**
 * The registry of content repair rules. Order is the order of a pass;
 * `after` names a rule that must converge first where one depends on
 * another (no global sequence by version number).
 *
 * To add a repair: a module under `rules/`, an entry here, a golden
 * fixture under `tests/core/repairs/fixtures/` named by the rule id; the
 * conformance suite runs over it by itself. The checklist is in
 * `docs/updating.md`, "How to add a repair".
 */

import { leakedTestSamplesRule } from "./rules/leaked-test-samples.ts";
import { obsoleteLocalFilesRule } from "./rules/obsolete-local-files.ts";
import { ruleStatesFollowRulesRule } from "./rules/rule-states-follow-rules.ts";
import { ruleSubjectsFollowRulesRule } from "./rules/rule-subjects-follow-rules.ts";
import { rulesWithoutSubjectRule } from "./rules/rules-without-subject.ts";
import { topicsByProjectRule } from "./rules/topics-by-project.ts";
import type { RepairRule } from "./types.ts";

export const REPAIR_RULES: ReadonlyArray<RepairRule> = Object.freeze([
  obsoleteLocalFilesRule,
  leakedTestSamplesRule,
  rulesWithoutSubjectRule,
  ruleSubjectsFollowRulesRule,
  ruleStatesFollowRulesRule,
  topicsByProjectRule,
]);

/** The rule with `id`, or `undefined`. */
export function repairRule(id: string): RepairRule | undefined {
  return REPAIR_RULES.find((r) => r.id === id);
}
