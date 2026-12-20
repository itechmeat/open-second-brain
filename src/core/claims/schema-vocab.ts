/**
 * The schema vocabulary of the brain settings. The bodies are facts of
 * the policy module (`brain/policy/schema-vocab.ts`), re-exported here
 * by name so every importer keeps its path. The docblocks live with the
 * bodies there.
 */

export {
  DEFAULT_SCHEMA_VOCAB,
  isKnownSchemaToken,
  normalizeSchemaToken,
  resolveSchemaVocabulary,
  SCHEMA_VOCAB_CATEGORIES,
  SchemaVocabularyError,
  splitCompoundSchemaKey,
  validateSchemaDeclarations,
  validateSchemaToken,
} from "../brain/policy/schema-vocab.ts";
export type {
  BrainSchemaDeclarations,
  BrainSchemaVocabulary,
  SchemaVocabularyCategory,
} from "../brain/policy/schema-vocab.ts";
