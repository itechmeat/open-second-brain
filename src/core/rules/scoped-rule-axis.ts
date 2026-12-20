/**
 * The scope axes a scoped operator rule file is keyed on. The bodies are
 * facts of the kernel paths module (`core/paths/scoped-rule-axis.ts`),
 * re-exported here by name so every importer keeps its path.
 */

export { SCOPED_RULE_AXES, SCOPED_RULE_AXIS, isScopedRuleAxis } from "../paths/index.ts";
export type { ScopedRuleAxis } from "../paths/index.ts";
