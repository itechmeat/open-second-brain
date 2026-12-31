export { normalizeCitationName, parseCitations } from "./citation-markers.ts";
export type { CitationMarker, CitationParseResult, MalformedCitation } from "./citation-markers.ts";
export {
  closedFencedSpans,
  endsInsideOpenFence,
  fencedLineMask,
  HEADING_LINE_RE,
  headingBreadcrumb,
  headingMark,
  headingsAt,
  headingSections,
  nonProseSpans,
  noteSections,
  sectionsNamed,
} from "./fenced-lines.ts";
export type { HeadingMark, HeadingSection } from "./fenced-lines.ts";
export type { FrontmatterMap, FrontmatterValue } from "./frontmatter.ts";
export { editDistance, nearestName } from "./nearest-name.ts";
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
export {
  SCOPED_RULE_KEY_MAX_CHARS,
  SCOPE_MAX_LEN,
  SLUG_FALLBACK_HASH_LEN,
  SLUG_FALLBACK_PREFIX,
  SLUG_MAX_LEN,
  hasTitleWords,
  scopedRuleKey,
  slugify,
  titleKeySlug,
  titleSlug,
} from "./slug.ts";
export {
  cmdWord,
  shellQuote,
  shellWord,
  vaultCommand,
  windowsShellWords,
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
  SESSION_SCOPE_MAX_LENGTH,
  SessionScopeError,
  parseKnowledgePackStamp,
  recordSessionOf,
  resolveSessionScope,
  sessionKey,
  sessionStamp,
  writerSessionKey,
} from "./session-stamp.ts";
export type { KnowledgePackStamp } from "./session-stamp.ts";
export {
  TAG_RE,
  TAG_VALUE_RULE_TEXT,
  TagSyntaxError,
  extractTagValues,
  isObsidianTagValue,
  readLabels,
  requireObsidianTagValue,
  stripCode,
} from "./tags.ts";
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
  isCodexGoalContext,
  personWords,
} from "./untrusted-source.ts";
export type {
  ContextGuardSource,
  ContextSafetyReason,
  ContextSafetyReasonCode,
  IntakeTrust,
  ProvenanceLevel,
} from "./untrusted-source.ts";
export {
  ENTITY_QUOTE_VARIANT_COLLISION_COMMAND,
  MCP_SHARED_SERVER,
  MCP_SHARED_SERVER_ENV,
  WRITE_REFUSAL_NEXT_COMMAND,
  automatedRun,
  brainSettingKey,
  mcpSharedServerWanted,
  normalizeSchemaToken,
  onOffWord,
  sharedForwarderPath,
  sharedWatchWanted,
  splitCompoundSchemaKey,
  toolProfilePrice,
} from "./shared-names.ts";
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
