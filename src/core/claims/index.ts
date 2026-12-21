export {
  anchorEntityForms,
  decomposeAtomicFacts,
  entityNameEqualsAnchorForm,
} from "./atomic-facts.ts";

export type { AtomicEntityLike } from "./atomic-facts.ts";

export {
  AttributeVocabularyError,
  assignNoteAttribute,
  readAttributes,
  removeNoteAttribute,
  validateAttributeAssignment,
} from "./attributes.ts";

export {
  BELIEF_VECTORS_BACKFILL_COMMAND,
  isBeliefPath,
  scoreBeliefsByVector,
} from "./belief-semantic.ts";

export type { BeliefVectorScores, StoredBeliefVector } from "./belief-semantic.ts";

export {
  allClaims,
  buildClaimGraph,
  currentTruth,
  loadClaimGraph,
  rebuildClaimGraph,
  truthAt,
  whatContests,
  whatReplaced,
} from "./claim-graph.ts";

export type { ClaimGraph, ClaimGraphStorePages, ClaimNode } from "./claim-graph.ts";

export { DEAD_END_MAX_ACTIVE, listDeadEnds, recordDeadEnd } from "./dead-ends.ts";

export type { DeadEndEntry } from "./dead-ends.ts";

export { DeriveFactError, deriveFact, parseDeriveFactInput } from "./derived-fact.ts";

export type { DeriveFactInput } from "./derived-fact.ts";

export { DesignNoteError, commitDesignNote, planDesignNote } from "./design-note.ts";

export type { DesignNoteReads } from "./design-note.ts";

export {
  ENTITY_QUOTE_VARIANT_CAUSE,
  InvalidEntityLabelError,
  MIN_ANCHOR_FORM_LENGTH,
  QUOTE_VARIANT_FOLD_TARGET,
  QUOTE_VARIANT_FOLD_TARGET_DOUBLE,
  anyDiffersOnlyByQuoteVariant,
  entityIdentityKey,
  entityMatchForms,
  foldQuoteVariantsByClass,
  matchFormVariants,
  matchVariantsOccurIn,
  normalizeEntityName,
  validateEntityCategory,
} from "./entities/canonical.ts";

export type { EntityLexiconHandle, ValidateEntityLabelOptions } from "./entities/canonical.ts";

export {
  DEFAULT_TIER_MAP,
  FrontmatterTierConflictError,
  mergeFrontmatterTiered,
  resolveFieldTier,
  tieredFieldsForKind,
} from "./entities/frontmatter-tier-merge.ts";

export type { MergeFrontmatterTieredOptions } from "./entities/frontmatter-tier-merge.ts";

export {
  ENTITY_CONFLICT_KIND,
  buildEntityIndex,
  conflictClaimants,
} from "./entities/index-builder.ts";

export type { EntityIndex } from "./entities/index-builder.ts";

export { findMalformedEntityLabels, pruneEntityLabels } from "./entities/label-hygiene.ts";

export {
  ENTITY_LEXICON_ARTIFACT_REL,
  deriveEntityLexicon,
  resolveEntityLexicon,
  writeEntityLexicon,
} from "./entities/lexicon.ts";

export {
  EntityMergeError,
  applyEntityMerge,
  entityMergePlanHash,
  planEntityMerge,
} from "./entities/page-merge.ts";

export type { EntityMergePlan } from "./entities/page-merge.ts";

export { vaultPageInStatusScope } from "./entities/page-scope.ts";

export {
  PERSON_NICKNAMES_ARTIFACT_REL,
  PersonNicknameConfigError,
  resolvePersonNicknameMap,
} from "./entities/person-nicknames.ts";

export {
  derivePersonNameVariants,
  isPersonCategory,
  personNameComparisonForm,
} from "./entities/person-variants.ts";

export {
  EntityAmbiguityError,
  archiveEntity,
  assertUpsertsAtReach,
  getEntity,
  listEntities,
  relateEntities,
  resolvePersonDerivedIndex,
  resolveWriteTarget,
  upsertEntity,
} from "./entities/registry.ts";

export type { PersonDerivedIndex } from "./entities/registry.ts";

export {
  entityLexicalAliasCandidates,
  resolveEntitySemanticDedupConfig,
} from "./entities/semantic-dedup.ts";

export type { EntityAliasCandidate } from "./entities/semantic-dedup.ts";

export { ENTITY_STATUS_SCOPE, entityStatusInScope } from "./entities/status-scope.ts";

export { topicKey } from "./entities/topic-key.ts";

export {
  BRAIN_ENTITY_KIND,
  BRAIN_ENTITY_STATUS,
  BRAIN_ENTITY_STATUS_VALUES,
  isBrainEntityStatus,
} from "./entities/types.ts";

export type { BrainEntity, EntityConflict, EntityRef } from "./entities/types.ts";

export { buildAnchorables, extractFacts, routeExtractedFacts } from "./fact-extract.ts";

export type { AnchorableEntity } from "./fact-extract.ts";

export { LabelSuggestPrivateNoteError, suggestNoteLabels } from "./label-suggest.ts";

export { LabelVocabularyError, assignNoteLabel, readLabels, removeNoteLabel } from "./labels.ts";

export { isPreferenceVisible, preferenceOwner } from "./owner-scoped-facts.ts";

export {
  applySchemaAdminMutations,
  buildSchemaGraph,
  buildSchemaLint,
  buildSchemaStats,
  buildSchemaSyncResult,
  coerceSchemaMutations,
  explainSchemaToken,
  getActiveSchemaPack,
  listSchemaPacks,
  parseSchemaMutationPayloads,
  reviewSchemaOrphans,
} from "./schema-admin.ts";

export {
  SCHEMA_DECIDED_RECORDS_FIELD,
  SCHEMA_IMPORT_BASELINE_ACTION,
  SCHEMA_MUTATION_AUDIT_DIR,
  SCHEMA_PACK_INTEGRITY,
  assessSchemaPackIntegrity,
  schemaMutationAuditDir,
} from "./schema-integrity.ts";

export type { SchemaPackIntegrity } from "./schema-integrity.ts";

export {
  BRAIN_CONFIG_TARGET,
  SCHEMA_ADOPT_ONLY_UNSWITCHED,
  previewSchemaMutations,
} from "./schema-mutate.ts";

export type { SchemaMutation, SchemaMutationHost } from "./schema-mutate.ts";

export { STORE_SCHEMA_PACK_SOURCE, schemaRecordAttestation } from "./schema-pack-store.ts";

export {
  FRONTMATTER_TIERS,
  declaredPageTypes,
  linkConstraintAllows,
  loadSchemaPack,
} from "./schema-pack.ts";

export type {
  BlockedRelationRow,
  FrontmatterTier,
  LinkConstraintMap,
  SchemaPack,
} from "./schema-pack.ts";

export { buildSchemaReport } from "./schema-report.ts";

export type { BrainSchemaReport, SchemaReportFinding, SchemaReportReads } from "./schema-report.ts";

export {
  SCHEMA_VOCAB_CATEGORIES,
  isKnownSchemaToken,
  normalizeSchemaToken,
} from "./schema-vocab.ts";

export type { BrainSchemaVocabulary } from "./schema-vocab.ts";

export { verifyTensions } from "./tension-verdicts.ts";

export {
  TensionError,
  confirmTension,
  detectTensionsInVault,
  dismissTension,
  listTensions,
  listUnresolvedTensions,
  resolveTension,
  showTension,
  tensionWarningsForContextItems,
} from "./tensions.ts";

export type { TensionNoteWalk, TensionRecord } from "./tensions.ts";

export { aggregateQuantities } from "./truth/aggregate.ts";

export { claimEventsReport, statedClaimEntities } from "./truth/claim-events-report.ts";

export { collisionCandidates, detectAgentCollisions } from "./truth/collision.ts";

export { computeTruthStateWithConflicts } from "./truth/conflicts.ts";

export { checkEntityContamination, hasEntityContaminationMarker } from "./truth/contamination.ts";

export type { ContaminationEntityLike } from "./truth/contamination.ts";

export { chainVerdict, couplingVerdict } from "./truth/correction-coupling.ts";

export type {
  ChainResolution,
  CouplingInput,
  CouplingVerdict,
} from "./truth/correction-coupling.ts";

export { correctionEndState } from "./truth/correction-policy.ts";

export type { CorrectionEndState } from "./truth/correction-policy.ts";

export { claimEventLimit } from "./truth/events-window.ts";

export {
  VALID_FROM_KEY,
  VALID_UNTIL_KEY,
  boundaryToMs,
  isValidAt,
} from "./truth/frontmatter-validity.ts";

export type { ValidityBounds } from "./truth/frontmatter-validity.ts";

export { claimsFromAssertion } from "./truth/ingest.ts";

export { guardEntityMerge } from "./truth/merge-guard.ts";

export type { GuardEntityLike } from "./truth/merge-guard.ts";

export {
  PROVENANCE_LEVELS,
  asProvenanceLevel,
  provenanceTrustRank,
} from "./truth/provenance-level.ts";

export type { ProvenanceLevel } from "./truth/provenance-level.ts";

export { StatedClaimsRefusal, appendStatedClaims } from "./truth/stated-claims.ts";

export type { StatedClaim } from "./truth/stated-claims.ts";

export {
  LIFECYCLE_STATUS_KEY,
  LIFECYCLE_STATUS_KEY_NORMALIZED,
  MAX_CHAIN_DEPTH,
  SUPERSEDED_BY_KEY,
  TOMBSTONED_AT_KEY,
  TOMBSTONE_REASON_KEY,
  isTombstoned,
  normalizeChainLink,
  readLifecycleState,
  readScalar,
  resolveChainTip,
} from "./truth/memory-lifecycle-state.ts";

export type {
  ChainLookup,
  ChainLookupEntry,
  LifecycleState,
  ResolveChainTipResult,
} from "./truth/memory-lifecycle-state.ts";

export {
  CLAIMS_GRAMMAR,
  CLAIM_EVENT_MAX_COUNT,
  ClaimWindowRefusal,
  appendClaimEvent,
  readClaimEvents,
  sweepClaimEvents,
  truthDir,
} from "./truth/store.ts";

export type { ResolveClaimDeviceId } from "./truth/store.ts";

export { provenanceLevelOf, sortByProvenanceTrust } from "./truth/trust-order.ts";

export type { ClaimEvent } from "./truth/types.ts";

export { isValidityPoint } from "./truth/validity.ts";
