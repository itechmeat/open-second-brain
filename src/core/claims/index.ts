/**
 * The door of `core/claims`: the opener of the claims handle, the types of
 * its groups and the type inventory. Every operation is a member of a
 * group the handle loads on demand.
 */
export { openClaims } from "./open.ts";
export type {
  ClaimsGroupName,
  ClaimsGroups,
  ClaimsGroupsOf,
  ClaimsHandle,
  ClaimsUpkeepScanGroup,
  ClaimsUpkeepReadsGroup,
  ClaimsDiagnosticReadsGroup,
  ClaimsAttributesGroup,
  ClaimsBeliefsGroup,
  ClaimsEntityReadsGroup,
  ClaimsClaimGraphGroup,
  ClaimsDeadEndsGroup,
  ClaimsDecompositionGroup,
  ClaimsDerivedFactsGroup,
  ClaimsDesignNotesGroup,
  ClaimsEntitiesGroup,
  ClaimsEntityIndexGroup,
  ClaimsEntityLexiconGroup,
  ClaimsEntityMergeGroup,
  ClaimsEntityNamesGroup,
  ClaimsEntityPairsGroup,
  ClaimsEntityScopeGroup,
  ClaimsExtractionGroup,
  ClaimsGuardsGroup,
  ClaimsLabelSuggestGroup,
  ClaimsLabelsGroup,
  ClaimsLedgerGroup,
  ClaimsSchemaAdminGroup,
  ClaimsSchemaPackGroup,
  ClaimsTensionVerdictsGroup,
  ClaimsTensionsGroup,
  ClaimsTruthGroup,
} from "./open.ts";
export type { AtomicEntityLike } from "./atomic-facts.ts";
export type { BeliefVectorScores, StoredBeliefVector } from "./belief-semantic.ts";
export type { ClaimGraph, ClaimGraphStorePages, ClaimNode } from "./claim-graph.ts";
export type { DeadEndEntry } from "./dead-ends.ts";
export type { DeriveFactInput } from "./derived-fact.ts";
export type { DesignNoteReads } from "./design-note.ts";
export type { EntityLexiconHandle, ValidateEntityLabelOptions } from "./entities/canonical.ts";
export type { MergeFrontmatterTieredOptions } from "./entities/frontmatter-tier-merge.ts";
export type { EntityIndex } from "./entities/index-builder.ts";
export type { EntityMergePlan } from "./entities/page-merge.ts";
export type { PersonDerivedIndex } from "./entities/registry.ts";
export type { EntityAliasCandidate } from "./entities/semantic-dedup.ts";
export type { BrainEntity, EntityConflict, EntityRef } from "./entities/types.ts";
export type { AnchorableEntity } from "./fact-extract.ts";
export type { SchemaPackIntegrity } from "./schema-integrity.ts";
export type { SchemaMutation, SchemaMutationHost } from "./schema-mutate.ts";
export type { BlockedRelationRow, LinkConstraintMap, SchemaPack } from "./schema-pack.ts";
export type { BrainSchemaReport, SchemaReportFinding, SchemaReportReads } from "./schema-report.ts";
export type { TensionNoteWalk, TensionRecord } from "./tensions.ts";
export type { ContaminationEntityLike } from "./truth/contamination.ts";
export type { CorrectionEndState } from "./truth/correction-policy.ts";
export type { GuardEntityLike } from "./truth/merge-guard.ts";
export type { StatedClaim } from "./truth/stated-claims.ts";
export type { ResolveClaimDeviceId } from "./truth/store.ts";
export type { ClaimEvent } from "./truth/types.ts";
