/**
 * The schema vocabulary of the brain settings. The bodies are pure facts
 * of the paths kernel (`paths/schema-vocab.ts`) and the token grammar of
 * the text kernel, re-exported here by name so every importer keeps its
 * path. The docblocks live with the bodies there.
 */

export {
  DEFAULT_SCHEMA_VOCAB,
  isKnownSchemaToken,
  resolveSchemaVocabulary,
  SCHEMA_VOCAB_CATEGORIES,
  SchemaVocabularyError,
  validateSchemaDeclarations,
  validateSchemaToken,
} from "../paths/index.ts";
export { normalizeSchemaToken, splitCompoundSchemaKey } from "../text/index.ts";
export type {
  BrainSchemaDeclarations,
  BrainSchemaVocabulary,
  SchemaVocabularyCategory,
} from "../paths/index.ts";
