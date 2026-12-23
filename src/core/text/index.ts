export { normalizeCitationName, parseCitations } from "./citation-markers.ts";
export type { CitationMarker, CitationParseResult, MalformedCitation } from "./citation-markers.ts";
export { closedFencedSpans, endsInsideOpenFence, fencedLineMask } from "./fenced-lines.ts";
export type { FrontmatterMap, FrontmatterValue } from "./frontmatter.ts";
export { nearestName } from "./nearest-name.ts";
export {
  QUOTE_VARIANT_FOLD_TARGET,
  QUOTE_VARIANT_FOLD_TARGET_DOUBLE,
  foldQuoteVariants,
  foldQuoteVariantsByClass,
  normalizeEntityShape,
  normalizeForDedup,
  topicKey,
} from "./normalize.ts";
export { ISO_DATE_ONLY_RE, isValidIsoInstant, parseIsoUtc } from "./iso-time.ts";
export { SCOPE_MAX_LEN, SCOPED_RULE_KEY_MAX_CHARS, scopedRuleKey } from "./scoped-key.ts";
export {
  SLUG_FALLBACK_HASH_LEN,
  SLUG_FALLBACK_PREFIX,
  SLUG_MAX_LEN,
  hasTitleWords,
  slugify,
  titleKeySlug,
  titleSlug,
} from "./slug.ts";
export {
  CODEC_ESC,
  CODEC_ESC_LITERAL,
  CODEC_VERSION,
  HYGIENE_ALLOW_MARKER,
  WIKI_LINK_FORMATS,
  compress,
  expand,
  isWikiLinkFormat,
  plainText,
  scanHardcodedPaths,
  describe,
} from "./plain-text.ts";
export type { HardcodedPathDetector, HardcodedPathFinding, WikiLinkFormat } from "./plain-text.ts";
export {
  CLAUDE_CODE_SESSION_ENV,
  KNOWLEDGE_PACK_FIELD,
  SESSION_ENV,
  SESSION_FIELD,
  parseKnowledgePackStamp,
  recordSessionOf,
  sessionKey,
  sessionStamp,
  writerSessionKey,
} from "./session-stamp.ts";
export type { KnowledgePackStamp } from "./session-stamp.ts";
export {
  SESSION_SCOPE_MAX_LENGTH,
  SessionScopeError,
  resolveSessionScope,
} from "./session-scope.ts";
export { TAG_RE, extractTagValues, isObsidianTagValue, readLabels, stripCode } from "./tags.ts";
export { TAG_VALUE_RULE_TEXT, TagSyntaxError, requireObsidianTagValue } from "./tag-value.ts";
export { chunkTokenStarts, countChunkTokens } from "./chunk-tokens.ts";
export { compareVersions, parseVersion } from "./semver.ts";
export type { SemVer } from "./semver.ts";
export {
  INTAKE_TRUST,
  SOURCE_CONTENT_HASH_FRONTMATTER_KEY,
  UNTRUSTED_SOURCE_FRONTMATTER_KEY,
  UNTRUSTED_SOURCE_TAG,
  escapeAttribute,
  fenceUntrustedContent,
  sourceContentHashFrontmatter,
  untrustedSourceFrontmatter,
  ENTITY_CONTAMINATION_FRONTMATTER_KEY,
  hasEntityContaminationMarker,
  PROVENANCE_LEVELS,
  asProvenanceLevel,
  provenanceLevelOf,
  provenanceTrustRank,
  sortByProvenanceTrust,
  CONTEXT_GUARD_PLACEHOLDER,
  maskPromptInjection,
} from "./untrusted-source.ts";
export type {
  ContextGuardSource,
  ContextSafetyReason,
  ContextSafetyReasonCode,
  IntakeTrust,
  ProvenanceLevel,
} from "./untrusted-source.ts";
export { normalizeSchemaToken, splitCompoundSchemaKey } from "./schema-token.ts";
export { brainSettingKey } from "./setting-key.ts";
export { ENTITY_QUOTE_VARIANT_COLLISION_COMMAND } from "./entity-commands.ts";
export {
  DECISION_SIMILARITY_THRESHOLD,
  findSimilarPairs,
  jaccard,
  tokenise,
} from "./similarity.ts";
export type { FindSimilarPairsOptions, SimilarPair, SimilarityEntry } from "./similarity.ts";
export {
  neutralizeSingleLine,
  neutralizeUntrustedText,
  stripInjectionControls,
} from "./neutralize-untrusted.ts";
export { WRITE_REFUSAL_NEXT_COMMAND } from "./write-refusal-exit.ts";
