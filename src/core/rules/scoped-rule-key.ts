/**
 * The key of one scope value of the scoped operator rules (`scoped-rules.ts`):
 * the rule a project, harness or host value is keyed by, and the rule a
 * record's stamped project is read back by (`record-origin.ts`, the topic
 * scopes). A leaf module, so the topic records and the record readers can
 * key a value without importing the scoped-rules reader and what it reads.
 *
 * The rule itself is the key grammar of the brain store's settings
 * (`../store/setting-grammar.ts`, design Decision 2 of the change
 * `decouple-storage-and-diagnostics`), which the settings fold enforces;
 * this module takes it from there.
 */

export { SCOPED_RULE_KEY_MAX_CHARS, scopedRuleKey } from "../store/setting-grammar.ts";
